const fs = require("node:fs");
const path = require("node:path");
const { execFileSync } = require("node:child_process");

const root = __dirname;
const chunks = Array.from({ length: 10 }, (_, i) =>
  path.join(root, `cinema-source.part${String(i).padStart(2, "0")}`)
);
const missing = chunks.filter((file) => !fs.existsSync(file));
if (missing.length) {
  throw new Error(`Missing cinematic source chunks: ${missing.map(path.basename).join(", ")}`);
}

const encoded = chunks.map((file) => fs.readFileSync(file, "utf8").trim()).join("");
const archive = path.join(root, ".cinematic-source.tar.gz");
const bytes = Buffer.from(encoded, "base64");
if (bytes.length < 20000) throw new Error("Cinematic source archive looks incomplete.");

fs.writeFileSync(archive, bytes);
execFileSync("tar", ["-xzf", archive, "-C", root], { stdio: "inherit" });
fs.unlinkSync(archive);
for (const file of chunks) fs.unlinkSync(file);

for (const required of [
  "src/app/page.tsx",
  "src/app/layout.tsx",
  "src/components/cinema/Cinema.tsx",
  "src/components/cinema/SoundUniverse.tsx",
  "src/components/cinema/BeatCanvas.tsx",
]) {
  if (!fs.existsSync(path.join(root, required))) {
    throw new Error(`Extracted cinema source is missing ${required}`);
  }
}
console.log("Original SubhuMusic cinematic reference source extracted successfully.");

// Apply a lightweight global motion and scrolling layer after extracting the
// cinematic source. Keep the original GSAP/Three.js scenes and visual design.
const appDir = path.join(root, "src", "app");
const layoutFile = path.join(appDir, "layout.tsx");
const smoothnessFile = path.join(appDir, "smoothness.css");

if (!fs.existsSync(layoutFile)) {
  throw new Error("Cannot apply SubhuMusic smoothness layer: src/app/layout.tsx is missing.");
}

const smoothnessCss = `/* SubhuMusic global smoothness and accessibility layer */
:root {
  scroll-behavior: smooth;
  scroll-padding-top: clamp(1rem, 4vh, 3rem);
  scrollbar-gutter: stable;
}

html,
body {
  min-height: 100%;
  max-width: 100%;
  overscroll-behavior-x: none;
}

body {
  overflow-x: clip;
  -webkit-font-smoothing: antialiased;
}

a,
button,
[role="button"] {
  -webkit-tap-highlight-color: transparent;
  transition-timing-function: cubic-bezier(0.22, 1, 0.36, 1);
}

:focus-visible {
  scroll-margin-block: 1rem;
}

@media (prefers-reduced-motion: reduce) {
  html,
  html:focus-within {
    scroll-behavior: auto !important;
  }

  *,
  *::before,
  *::after {
    animation-duration: 0.01ms !important;
    animation-iteration-count: 1 !important;
    transition-duration: 0.01ms !important;
    scroll-behavior: auto !important;
  }
}
`;

fs.writeFileSync(smoothnessFile, smoothnessCss, "utf8");

const smoothnessImport = 'import "./smoothness.css";';
let layoutSource = fs.readFileSync(layoutFile, "utf8");
if (!layoutSource.includes(smoothnessImport)) {
  layoutSource = smoothnessImport + "\\n" + layoutSource;
  fs.writeFileSync(layoutFile, layoutSource, "utf8");
}
console.log("SubhuMusic smooth scrolling, interaction easing, and reduced-motion support applied.");

