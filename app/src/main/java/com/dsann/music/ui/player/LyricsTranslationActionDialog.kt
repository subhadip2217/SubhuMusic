package com.dsann.music.ui.player

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.unit.dp
import androidx.compose.ui.platform.LocalContext
import com.dsann.music.data.features.AiLyricsTranslationCatalog
import com.dsann.music.data.features.AiLyricsTranslationService
import com.dsann.music.data.features.AiLyricsTranslationSettings
import com.dsann.music.data.features.AiLyricsTranslationSettingsStore
import com.dsann.music.util.EncryptedFeatureSecretStore
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

@Composable
internal fun LyricsTranslationActionDialog(
    source: String,
    onTranslated: (String) -> Unit,
    onDismiss: () -> Unit
) {
    val context = LocalContext.current
    val settingsStore = remember(context) { AiLyricsTranslationSettingsStore(context) }
    val secretStore = remember(context) { EncryptedFeatureSecretStore(context) }
    val scope = rememberCoroutineScope()

    var settings by remember(settingsStore) { mutableStateOf(AiLyricsTranslationSettings()) }
    var apiKey by remember { mutableStateOf("") }
    var providerMenuExpanded by remember { mutableStateOf(false) }
    var translatedText by remember { mutableStateOf("") }
    var statusMessage by remember { mutableStateOf("Choose a provider and target language.") }
    var isBusy by remember { mutableStateOf(false) }

    LaunchedEffect(settingsStore) {
        settings = withContext(Dispatchers.IO) { settingsStore.load() }
    }

    fun translateLyrics() {
        if (isBusy) return
        isBusy = true
        statusMessage = "Translating lyrics…"
        translatedText = ""
        scope.launch {
            try {
                val activeSettings = settings.copy(enabled = true)
                val secretName = AiLyricsTranslationCatalog.secretNameFor(activeSettings.provider)
                val activeKey = if (apiKey.isNotBlank()) {
                    apiKey.trim()
                } else {
                    withContext(Dispatchers.IO) { secretStore.read(secretName) }.orEmpty()
                }
                require(activeKey.isNotBlank()) {
                    "Enter the API key for " + activeSettings.provider + "."
                }
                withContext(Dispatchers.IO) {
                    settingsStore.save(activeSettings)
                    if (apiKey.isNotBlank()) {
                        check(secretStore.save(secretName, activeKey)) {
                            "The API key could not be saved securely on this device."
                        }
                    }
                }
                val translated = AiLyricsTranslationService.translate(
                    lyrics = source,
                    settings = activeSettings,
                    apiKey = activeKey
                )
                settings = activeSettings
                translatedText = translated
                onTranslated(translated)
                statusMessage = "Translation complete."
                apiKey = ""
            } catch (cancelled: kotlinx.coroutines.CancellationException) {
                throw cancelled
            } catch (error: Exception) {
                statusMessage = error.message ?: "Lyrics translation failed."
            } finally {
                isBusy = false
            }
        }
    }

    AlertDialog(
        onDismissRequest = { if (!isBusy) onDismiss() },
        title = { Text("Translate lyrics") },
        text = {
            Column(
                modifier = Modifier
                    .fillMaxWidth()
                    .heightIn(max = 520.dp)
                    .verticalScroll(rememberScrollState()),
                verticalArrangement = Arrangement.spacedBy(9.dp)
            ) {
                Text(
                    "Lyrics are sent to the selected translation provider. Your API key is stored encrypted on this device.",
                    style = MaterialTheme.typography.bodySmall
                )
                Box {
                    OutlinedButton(onClick = { providerMenuExpanded = true }) {
                        Text("Provider: " + settings.provider)
                    }
                    DropdownMenu(
                        expanded = providerMenuExpanded,
                        onDismissRequest = { providerMenuExpanded = false }
                    ) {
                        AiLyricsTranslationCatalog.providers.forEach { provider ->
                            DropdownMenuItem(
                                text = { Text(provider) },
                                onClick = {
                                    settings = settings.copy(
                                        provider = provider,
                                        model = AiLyricsTranslationCatalog.defaultModelFor(provider)
                                    )
                                    providerMenuExpanded = false
                                    translatedText = ""
                                }
                            )
                        }
                    }
                }
                if (settings.provider != "DeepL") {
                    OutlinedTextField(
                        value = settings.model,
                        onValueChange = { settings = settings.copy(model = it) },
                        label = { Text("Model ID") },
                        modifier = Modifier.fillMaxWidth(),
                        singleLine = true
                    )
                }
                OutlinedTextField(
                    value = settings.targetLanguage,
                    onValueChange = { settings = settings.copy(targetLanguage = it) },
                    label = { Text("Target language") },
                    modifier = Modifier.fillMaxWidth(),
                    singleLine = true
                )
                if (settings.provider == "Custom") {
                    OutlinedTextField(
                        value = settings.customEndpoint,
                        onValueChange = { settings = settings.copy(customEndpoint = it) },
                        label = { Text("API endpoint (HTTPS)") },
                        modifier = Modifier.fillMaxWidth(),
                        singleLine = true
                    )
                }
                OutlinedTextField(
                    value = apiKey,
                    onValueChange = { apiKey = it },
                    label = { Text("API key") },
                    placeholder = { Text("Paste a key, or leave blank to use the saved key") },
                    modifier = Modifier.fillMaxWidth(),
                    singleLine = true,
                    visualTransformation = PasswordVisualTransformation()
                )
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    TextButton(onClick = { settings = settings.copy(mode = "Literal") }) {
                        Text(if (settings.mode == "Literal") "✓ Translate" else "Translate")
                    }
                    TextButton(onClick = { settings = settings.copy(mode = "Transcribed") }) {
                        Text(if (settings.mode == "Transcribed") "✓ Transliterate" else "Transliterate")
                    }
                }
                Text(
                    statusMessage,
                    style = MaterialTheme.typography.bodySmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant
                )
                if (translatedText.isNotBlank()) {
                    Spacer(Modifier.height(2.dp))
                    Text("TRANSLATED LYRICS", fontWeight = FontWeight.Bold)
                    Text(translatedText, style = MaterialTheme.typography.bodyMedium)
                }
            }
        },
        confirmButton = {
            TextButton(onClick = { translateLyrics() }, enabled = !isBusy) {
                Text(if (isBusy) "Translating…" else "Translate")
            }
        },
        dismissButton = {
            TextButton(onClick = onDismiss, enabled = !isBusy) {
                Text("Close")
            }
        }
    )
}
