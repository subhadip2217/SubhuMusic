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
