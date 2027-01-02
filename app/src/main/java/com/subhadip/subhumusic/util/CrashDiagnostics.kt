package com.subhadip.subhumusic.util

import android.app.ActivityManager
import android.app.ApplicationExitInfo
import android.content.Context
import android.os.Build
import android.os.Process
import android.util.Log
import com.subhadip.subhumusic.BuildConfig
import java.io.File
import java.io.FileOutputStream
import java.io.PrintWriter
import java.io.StringWriter
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale
import java.util.TimeZone
import kotlin.system.exitProcess

/**
 * Device-local crash diagnostics.
 *
 * Nothing is uploaded. Fatal stack traces, a short action breadcrumb trail, and selected
 * non-fatal stack frames stay in app-private storage until the user explicitly shares them.
 */
object CrashDiagnostics {
    private const val TAG = "CrashDiagnostics"
    private const val PREFS_NAME = "crash_diagnostics"
    private const val KEY_ENABLED = "capture_enabled"
    private const val KEY_EVENTS = "recent_events"
    private const val KEY_ERRORS = "recent_errors"
    private const val MAX_EVENTS = 80
    private const val MAX_ERRORS = 6
    private const val MAX_FATAL_CHARS = 120_000

    private val lock = Any()
    private var initialized = false
    private var events = mutableListOf<String>()
    private var errors = mutableListOf<String>()
    private var previousHandler: Thread.UncaughtExceptionHandler? = null

    private fun prefs(context: Context) =
        context.applicationContext.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)

    fun initialize(context: Context) {
        val appContext = context.applicationContext
        synchronized(lock) {
            if (initialized) return
            val preferences = prefs(appContext)
            events = preferences.getString(KEY_EVENTS, null)
                .orEmpty().lines().filter { it.isNotBlank() }.takeLast(MAX_EVENTS).toMutableList()
            errors = preferences.getString(KEY_ERRORS, null)
                .orEmpty().split("\n\n---\n\n").filter { it.isNotBlank() }
                .takeLast(MAX_ERRORS).toMutableList()
            initialized = true

            previousHandler = Thread.getDefaultUncaughtExceptionHandler()
            Thread.setDefaultUncaughtExceptionHandler { thread, throwable ->
                try {
                    persistFatalCrash(appContext, thread, throwable)
                } catch (writeError: Throwable) {
                    Log.e(TAG, "Could not persist crash report", writeError)
                }

                val delegate = previousHandler
                if (delegate != null) {
                    delegate.uncaughtException(thread, throwable)
                } else {
                    Process.killProcess(Process.myPid())
                    exitProcess(10)
                }
            }
        }
        recordEvent(appContext, "app.started")
    }

    fun isCollectionEnabled(context: Context): Boolean =
        prefs(context).getBoolean(KEY_ENABLED, true)

    fun setCollectionEnabled(context: Context, enabled: Boolean) {
        prefs(context).edit().putBoolean(KEY_ENABLED, enabled).apply()
        if (enabled) recordEvent(context, "diagnostics.enabled")
    }

    /** Record a safe, fixed-name breadcrumb. Do not pass queries, titles, URLs, or cookies. */
    fun recordEvent(context: Context, label: String) {
        if (!isCollectionEnabled(context)) return
        val safeLabel = label.replace(Regex("[^A-Za-z0-9_.:-]"), "_").take(100)
        synchronized(lock) {
            val entry = "${timestamp()} | $safeLabel"
            events.add(entry)
            while (events.size > MAX_EVENTS) events.removeAt(0)
            prefs(context).edit().putString(KEY_EVENTS, events.joinToString("\n")).apply()
        }
    }

    /** Store class names and stack frames for handled search/playback errors, excluding messages. */
    fun recordNonFatal(context: Context, area: String, error: Throwable) {
        if (!isCollectionEnabled(context)) return
        val safeArea = area.replace(Regex("[^A-Za-z0-9_.:-]"), "_").take(40)
        val frames = buildString {
            append("${timestamp()} | $safeArea | ${error.javaClass.name}")
            error.stackTrace.take(18).forEach { frame ->
                append("\n  at ${frame.className}.${frame.methodName}(${frame.fileName ?: "Unknown"}:${frame.lineNumber})")
            }
            var cause = error.cause
            var depth = 0
            while (cause != null && cause !== error && depth < 3) {
                append("\n  caused by ${cause.javaClass.name}")
                cause.stackTrace.take(6).forEach { frame ->
                    append("\n    at ${frame.className}.${frame.methodName}(${frame.fileName ?: "Unknown"}:${frame.lineNumber})")
                }
                cause = cause.cause
                depth++
            }
        }
        synchronized(lock) {
            errors.add(frames)
            while (errors.size > MAX_ERRORS) errors.removeAt(0)
            prefs(context).edit().putString(KEY_ERRORS, errors.joinToString("\n\n---\n\n")).apply()
        }
    }

    fun lastCrashSummary(context: Context): String {
        val file = crashFile(context)
        if (!file.isFile) {
            return historicalExitSummary(context)
                ?: "No fatal crash or Android-reported process exit has been captured on this install yet."
        }
        return runCatching {
            file.useLines { lines ->
                val captured = lines.firstOrNull { it.startsWith("Captured:") }
                captured ?: "A crash report is saved on this device."
            }
        }.getOrDefault("A crash report is saved, but its summary could not be read.")
    }

    /** Create the report file shared by the Settings screen via the app's FileProvider. */
    fun createExportFile(context: Context, debugInfo: String): File {
        val appContext = context.applicationContext
        val directory = diagnosticsDirectory(appContext).apply { mkdirs() }
        val report = buildString {
            appendLine("SubhuMusic diagnostic export")
            appendLine("Generated: ${timestamp()}")
            appendLine()
            appendLine("=== Device and app ===")
            appendLine(debugInfo)
            appendLine()
            appendLine("=== Last fatal crash ===")
            val savedCrash = crashFile(appContext)
            if (savedCrash.isFile) {
                appendLine(savedCrash.readText().take(MAX_FATAL_CHARS))
            } else {
                appendLine("No fatal crash has been captured on this install.")
            }
            appendLine()
            appendLine("=== Android historical process exits (may include normal exits) ===")
            appendLine(historicalProcessExitDiagnostics(appContext))
            appendLine()
            appendLine("=== Recent handled errors (messages omitted) ===")
            val savedErrors = synchronized(lock) { errors.toList() }
            if (savedErrors.isEmpty()) appendLine("None captured.")
            else savedErrors.forEach { appendLine(it) }
            appendLine()
            appendLine("=== Recent app actions ===")
            val savedEvents = synchronized(lock) { events.toList() }
            if (savedEvents.isEmpty()) appendLine("None captured.")
            else savedEvents.forEach { appendLine(it) }
            appendLine()
            appendLine("Privacy: this file is created locally and is not uploaded automatically.")
            appendLine("Review the contents before sharing.")
        }

        val output = File(directory, "subhumusic-diagnostics-export.txt")
        FileOutputStream(output, false).use { stream ->
            stream.write(report.toByteArray(Charsets.UTF_8))
            stream.fd.sync()
        }
        return output
    }

    fun clear(context: Context) {
        synchronized(lock) {
            events.clear()
            errors.clear()
            prefs(context).edit().remove(KEY_EVENTS).remove(KEY_ERRORS).apply()
            crashFile(context).delete()
            File(diagnosticsDirectory(context), "subhumusic-diagnostics-export.txt").delete()
        }
    }

    private fun historicalExitSummary(context: Context): String? {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.R) return null
        return runCatching {
            val manager = context.getSystemService(Context.ACTIVITY_SERVICE) as? ActivityManager
                ?: return@runCatching null
            val latest = manager.getHistoricalProcessExitReasons(context.packageName, 0, 1).firstOrNull()
                ?: return@runCatching null
            "Most recent Android process exit: ${exitReasonName(latest.reason)} at ${formatTimestamp(latest.timestamp)}."
        }.getOrNull()
    }

    private fun historicalProcessExitDiagnostics(context: Context): String {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.R) {
            return "Android historical process-exit records require Android 11 (API 30) or later."
        }
        return runCatching {
            val manager = context.getSystemService(Context.ACTIVITY_SERVICE) as? ActivityManager
                ?: return@runCatching "Activity manager is unavailable."
            val exits = manager.getHistoricalProcessExitReasons(context.packageName, 0, 5)
            if (exits.isEmpty()) return@runCatching "No historical process exits are available."

            buildString {
                exits.forEachIndexed { index, exit ->
                    appendLine("#${index + 1}: ${exitReasonName(exit.reason)}")
                    appendLine("Time: ${formatTimestamp(exit.timestamp)}")
                    appendLine("Process: ${exit.processName}")
                    appendLine("Status: ${exit.status}; importance: ${exit.importance}")
                    appendLine("Memory: PSS ${exit.pss} KB; RSS ${exit.rss} KB")
                    if (!exit.description.isNullOrBlank()) appendLine("Description: ${exit.description}")
                    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                        val trace = runCatching {
                            exit.traceInputStream?.bufferedReader(Charsets.UTF_8)?.use {
                                it.readText().take(40_000)
                            }
                        }.getOrNull()
                        if (!trace.isNullOrBlank()) {
                            appendLine("System trace:")
                            appendLine(trace)
                        }
                    }
                    appendLine()
                }
            }
        }.getOrElse {
            "Could not read Android process-exit history: ${it.javaClass.simpleName}"
        }
    }

    private fun exitReasonName(reason: Int): String = when (reason) {
        ApplicationExitInfo.REASON_ANR -> "ANR"
        ApplicationExitInfo.REASON_CRASH -> "Java crash"
        ApplicationExitInfo.REASON_CRASH_NATIVE -> "Native crash"
        ApplicationExitInfo.REASON_LOW_MEMORY -> "Low memory"
        ApplicationExitInfo.REASON_SIGNALED -> "Signal termination"
        ApplicationExitInfo.REASON_EXIT_SELF -> "Normal app exit"
        else -> "Other exit (reason $reason)"
    }

    private fun formatTimestamp(millis: Long): String =
        SimpleDateFormat("yyyy-MM-dd HH:mm:ss.SSS 'UTC'", Locale.US).apply {
            timeZone = TimeZone.getTimeZone("UTC")
        }.format(Date(millis))

    private fun persistFatalCrash(context: Context, thread: Thread, throwable: Throwable) {
        if (!isCollectionEnabled(context)) return
        val stack = StringWriter().also { writer ->
            throwable.printStackTrace(PrintWriter(writer))
        }.toString().take(MAX_FATAL_CHARS)
        val safeStack = redactPotentialSecrets(stack)
        val directory = diagnosticsDirectory(context).apply { mkdirs() }
        val destination = crashFile(context)
        val temporary = File(directory, "last-crash.tmp")
        val report = buildString {
            appendLine("SubhuMusic fatal crash report")
            appendLine("Captured: ${timestamp()}")
            appendLine("App version: ${BuildConfig.VERSION_NAME} (${BuildConfig.VERSION_CODE})")
            appendLine("Android: ${Build.VERSION.RELEASE} (API ${Build.VERSION.SDK_INT})")
            appendLine("Device: ${Build.MANUFACTURER} ${Build.MODEL} [${Build.DEVICE}]")
            appendLine("Thread: ${thread.name}")
            appendLine()
            appendLine("=== Exception stack trace ===")
            appendLine(safeStack)
            appendLine()
            appendLine("=== Recent app actions ===")
            synchronized(lock) {
                events.forEach { appendLine(it) }
                prefs(context).edit().putString(KEY_EVENTS, events.joinToString("\n")).commit()
            }
            appendLine()
            appendLine("=== Recent handled errors (messages omitted) ===")
            synchronized(lock) { errors.forEach { appendLine(it) } }
        }

        FileOutputStream(temporary, false).use { stream ->
            stream.write(report.toByteArray(Charsets.UTF_8))
            stream.fd.sync()
        }
        if (destination.exists() && !destination.delete()) {
            throw IllegalStateException("Unable to replace previous crash report")
        }
        if (!temporary.renameTo(destination)) {
            temporary.copyTo(destination, overwrite = true)
            temporary.delete()
        }
    }

    private fun diagnosticsDirectory(context: Context) =
        File(context.applicationContext.filesDir, "diagnostics")

    private fun crashFile(context: Context) =
        File(diagnosticsDirectory(context), "last-crash.txt")

    private fun timestamp(): String = formatTimestamp(System.currentTimeMillis())

    private fun redactPotentialSecrets(value: String): String =
        value.replace(
            Regex("(?i)(cookie|authorization|sapisid|access[_-]?token|refresh[_-]?token)(\\s*[:=]\\s*)[^\\s,;]+"),
            "$1$2<redacted>"
        )
}
