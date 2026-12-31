const fs = require("node:fs");
const path = require("node:path");
const { execFileSync } = require("node:child_process");

const root = __dirname;
const chunks = Array.from({ length: 10 }, (_, i) =>
  path.join(root, "cinema-source.part" + String(i).padStart(2, "0"))
);
const missing = chunks.filter((file) => !fs.existsSync(file));
if (missing.length) {
  throw new Error("Missing cinematic source chunks: " + missing.map(path.basename).join(", "));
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
    throw new Error("Extracted cinema source is missing " + required);
  }
}

const navigationFile = path.join(root, "src/components/cinema/Chrome.tsx");
let navigationSource = fs.readFileSync(navigationFile, "utf8");

// Keep the browser player easy to discover from the official website.
const desktopAnchor = [
  '        <div className="flex items-center gap-2">',
  '          <a',
  '            href={apk}',
].join("\n");
const desktopLink = [
  '        <div className="flex items-center gap-2">',
  '          <a',
  '            href="https://subhumusic-web.vercel.app/"',
  '            target="_blank"',
  '            rel="noopener noreferrer"',
  '            className="group hidden items-center gap-2 rounded-full border border-[#18d8ff]/35 bg-[#18d8ff]/10 px-4 py-3 text-[10px] font-semibold tracking-[0.16em] text-white uppercase backdrop-blur-xl transition hover:border-[#18d8ff]/80 hover:bg-[#18d8ff]/20 md:inline-flex"',
  '            aria-label="Try the SubhuMusic Web Player"',
  '          >',
  '            <span>Try Web Player</span>',
  '            <span aria-hidden="true" className="text-[#18d8ff]">↗</span>',
  '          </a>',
  '          <a',
  '            href={apk}',
].join("\n");
if (!navigationSource.includes(desktopAnchor)) {
  throw new Error("Could not find the desktop navigation insertion point.");
}
navigationSource = navigationSource.replace(desktopAnchor, desktopLink);

const mobileAnchor = [
  '      {open && (',
  '        <div className="mx-4 rounded-3xl border border-white/10 bg-black/80 p-3 backdrop-blur-2xl lg:hidden">',
  '          {SCENES.map',
].join("\n");
const mobileLink = [
  '      {open && (',
  '        <div className="mx-4 rounded-3xl border border-white/10 bg-black/80 p-3 backdrop-blur-2xl lg:hidden">',
  '          <a',
  '            href="https://subhumusic-web.vercel.app/"',
  '            target="_blank"',
  '            rel="noopener noreferrer"',
  '            className="mb-2 flex w-full items-center justify-between rounded-2xl border border-[#18d8ff]/35 bg-[#18d8ff]/10 px-4 py-3 text-white transition hover:bg-[#18d8ff]/20"',
  '            aria-label="Try the SubhuMusic Web Player"',
  '          >',
  '            <span>',
  '              <span className="block font-display text-xs tracking-widest">Try the Web Player</span>',
  '              <span className="mt-1 block text-[11px] text-white/55">Listen in your browser</span>',
  '            </span>',
  '            <span aria-hidden="true" className="text-lg text-[#18d8ff]">↗</span>',
  '          </a>',
  '          {SCENES.map',
].join("\n");
if (!navigationSource.includes(mobileAnchor)) {
  throw new Error("Could not find the mobile menu insertion point.");
}
navigationSource = navigationSource.replace(mobileAnchor, mobileLink);
fs.writeFileSync(navigationFile, navigationSource);
console.log("Added the SubhuMusic Web Player link to desktop and mobile navigation.");


// Publish one consistent, first-party brand identity for Google and other crawlers.
const layoutFile = path.join(root, "src/app/layout.tsx");
let layoutSource = fs.readFileSync(layoutFile, "utf8");
if (!layoutSource.includes("SubhuMusic brand entity schema")) {
  const bodyStart = layoutSource.indexOf("<body");
  const bodyEnd = bodyStart >= 0 ? layoutSource.indexOf(">", bodyStart) : -1;
  if (bodyEnd < 0) {
    throw new Error("Could not find the root body element for SubhuMusic brand schema.");
  }
  const brandSchema = `
      {/* SubhuMusic brand entity schema */}
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{
          __html: JSON.stringify({
            "@context": "https://schema.org",
            "@graph": [
              {
                "@type": "Brand",
                "@id": "https://subhumusic.vercel.app/#brand",
                "name": "SubhuMusic",
                "url": "https://subhumusic.vercel.app/",
                "sameAs": [
                  "https://subhumusic-web.vercel.app/",
                  "https://github.com/subhadip2217/SubhuMusic"
                ]
              },
              {
                "@type": "WebSite",
                "@id": "https://subhumusic.vercel.app/#website",
                "url": "https://subhumusic.vercel.app/",
                "name": "SubhuMusic",
                "alternateName": [
                  "SubhuMusic Android Music Player",
                  "SubhuMusic Web Player"
                ],
                "about": { "@id": "https://subhumusic.vercel.app/#brand" },
                "creator": { "@id": "https://subhumusic.vercel.app/#creator" }
              },
              {
                "@type": "SoftwareApplication",
                "@id": "https://subhumusic.vercel.app/#android-app",
                "name": "SubhuMusic",
                "alternateName": "SubhuMusic Android Music Player",
                "applicationCategory": "MultimediaApplication",
                "operatingSystem": "Android",
                "url": "https://subhumusic.vercel.app/",
                "downloadUrl": "https://github.com/subhadip2217/SubhuMusic/releases/latest",
                "brand": { "@id": "https://subhumusic.vercel.app/#brand" },
                "author": { "@id": "https://subhumusic.vercel.app/#creator" },
                "offers": {
                  "@type": "Offer",
                  "price": "0",
                  "priceCurrency": "INR"
                }
              },
              {
                "@type": "Person",
                "@id": "https://subhumusic.vercel.app/#creator",
                "name": "Subhadip Tantubay",
                "url": "https://github.com/subhadip2217",
                "sameAs": [
                  "https://github.com/subhadip2217",
                  "https://www.instagram.com/subhadip.tantubay/",
                  "https://www.youtube.com/@subhadip.tantubay"
                ]
              }
            ]
          })
        }}
      />
`;
  layoutSource = layoutSource.slice(0, bodyEnd + 1) + brandSchema + layoutSource.slice(bodyEnd + 1);
  fs.writeFileSync(layoutFile, layoutSource);
}

console.log("Original SubhuMusic cinematic reference source extracted successfully.");
