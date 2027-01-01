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

 
// Publish a crawlable text page that explains the SubhuMusic brand and connects
// the Android app, browser player, and project creator.
const aboutDirectory = path.join(root, "src/app/about");
fs.mkdirSync(aboutDirectory, { recursive: true });

const aboutPage = `import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "About SubhuMusic — Official Music Player Project",
  description:
    "SubhuMusic is an independent Android and web music player project created by Subhadip Tantubay. Explore the official app, browser player, features and downloads.",
  alternates: {
    canonical: "https://subhumusic.vercel.app/about",
  },
  openGraph: {
    type: "website",
    siteName: "SubhuMusic",
    title: "About SubhuMusic — Official Music Player Project",
    description:
      "Learn about SubhuMusic, the independent music player for Android and the web, created by Subhadip Tantubay.",
    url: "https://subhumusic.vercel.app/about",
  },
};

export default function AboutSubhuMusicPage() {
  return (
    <main className="min-h-screen bg-[#04040a] px-5 py-16 text-white sm:px-8 sm:py-24">
      <div className="mx-auto max-w-3xl">
        <a href="/" className="inline-flex items-center gap-2 text-sm text-white/65 transition hover:text-white">
          <span aria-hidden="true">←</span> Official SubhuMusic website
        </a>

        <p className="mt-12 text-xs font-semibold tracking-[0.28em] text-[#18d8ff] uppercase">
          Official project information
        </p>
        <h1 className="mt-4 font-display text-4xl font-bold tracking-tight sm:text-6xl">
          About SubhuMusic
        </h1>
        <p className="mt-6 text-lg leading-8 text-white/75">
          SubhuMusic is an independent music-player project created and
          maintained by Subhadip Tantubay. The official product name is
          <strong className="text-white"> SubhuMusic</strong>, written as one
          word with a capital S and M.
        </p>
        <p className="mt-5 leading-8 text-white/65">
          The project is available in two connected editions: the SubhuMusic
          Android app and the SubhuMusic Web Player. Both are part of the same
          project and share the same name and creator.
        </p>

        <section className="mt-12 rounded-3xl border border-white/10 bg-white/[0.04] p-6 sm:p-8">
          <h2 className="text-2xl font-semibold">SubhuMusic for Android</h2>
          <p className="mt-4 leading-7 text-white/70">
            The Android music player brings music discovery and playback
            together with playlists, a personal music library, synced and
            karaoke lyrics, offline downloads, background playback, widgets,
            and audio controls such as equaliser and bass boost.
          </p>
          <div className="mt-6 flex flex-wrap gap-3">
            <a href="https://github.com/subhadip2217/SubhuMusic/releases/latest" className="rounded-full bg-white px-5 py-3 text-sm font-semibold text-black transition hover:scale-[1.02]">
              Download Android app
            </a>
            <a href="https://github.com/subhadip2217/SubhuMusic" className="rounded-full border border-white/20 px-5 py-3 text-sm font-semibold text-white transition hover:bg-white/10">
              View source code
            </a>
          </div>
        </section>

        <section className="mt-5 rounded-3xl border border-white/10 bg-white/[0.04] p-6 sm:p-8">
          <h2 className="text-2xl font-semibold">SubhuMusic Web Player</h2>
          <p className="mt-4 leading-7 text-white/70">
            The browser edition lets you use SubhuMusic on the web. It includes
            music search and playback, queues and playlists, synced lyrics, and
            an audio visualizer.
          </p>
          <a href="https://subhumusic-web.vercel.app/" className="mt-6 inline-flex rounded-full border border-[#18d8ff]/50 bg-[#18d8ff]/10 px-5 py-3 text-sm font-semibold text-white transition hover:bg-[#18d8ff]/20">
            Open SubhuMusic Web Player <span className="ml-2" aria-hidden="true">↗</span>
          </a>
        </section>

        <section className="mt-5 rounded-3xl border border-white/10 bg-white/[0.04] p-6 sm:p-8">
          <h2 className="text-2xl font-semibold">Creator and maintainer</h2>
          <p className="mt-4 leading-7 text-white/70">
            SubhuMusic is created and maintained by Subhadip Tantubay. The
            project source, Android releases, and issue tracker are published
            on GitHub.
          </p>
          <div className="mt-5 flex flex-wrap gap-x-5 gap-y-3 text-sm">
            <a className="text-[#8ddfff] underline underline-offset-4" href="https://github.com/subhadip2217">GitHub</a>
            <a className="text-[#8ddfff] underline underline-offset-4" href="https://www.instagram.com/subhadip.tantubay/">Instagram</a>
            <a className="text-[#8ddfff] underline underline-offset-4" href="https://www.youtube.com/@subhadip.tantubay">YouTube</a>
          </div>
        </section>

        <p className="mt-10 border-t border-white/10 pt-6 text-sm leading-6 text-white/45">
          SubhuMusic is an independent project and is not affiliated with or
          endorsed by Google, YouTube, YouTube Music, or any music streaming
          service.
        </p>
      </div>
    </main>
  );
}
`;
fs.writeFileSync(path.join(aboutDirectory, "page.tsx"), aboutPage);

// Include the official About page in the sitemap alongside the homepage.
const sitemapFile = path.join(root, "src/app/sitemap.ts");
const sitemapSource = `import type { MetadataRoute } from "next";

export default function sitemap(): MetadataRoute.Sitemap {
  const lastModified = new Date("2027-01-01T00:00:00+05:30");

  return [
    {
      url: "https://subhumusic.vercel.app/",
      lastModified,
      changeFrequency: "weekly",
      priority: 1,
    },
    {
      url: "https://subhumusic.vercel.app/about",
      lastModified,
      changeFrequency: "monthly",
      priority: 0.7,
    },
  ];
}
`;
fs.writeFileSync(sitemapFile, sitemapSource);

// Add crawlable internal links without changing the cinematic navigation or player.
const footerMarker = "SubhuMusic official about-page link";
if (!layoutSource.includes(footerMarker)) {
  const bodyClosing = layoutSource.lastIndexOf("</body>");
  if (bodyClosing < 0) {
    throw new Error("Could not find the closing body element for the SubhuMusic about link.");
  }
  const aboutFooter = `
      {/* ${footerMarker} */}
      <footer className="relative z-[90] border-t border-white/10 bg-[#04040a] px-5 py-5 text-center text-xs leading-6 text-white/55">
        <span>SubhuMusic — independent music player by Subhadip Tantubay</span>
        <span className="mx-2" aria-hidden="true">·</span>
        <a href="/about" className="underline decoration-white/30 underline-offset-4 transition hover:text-white">
          About SubhuMusic
        </a>
        <span className="mx-2" aria-hidden="true">·</span>
        <a href="https://subhumusic-web.vercel.app/" className="underline decoration-white/30 underline-offset-4 transition hover:text-white">
          SubhuMusic Web Player
        </a>
      </footer>
`;
  layoutSource =
    layoutSource.slice(0, bodyClosing) +
    aboutFooter +
    layoutSource.slice(bodyClosing);
  fs.writeFileSync(layoutFile, layoutSource);
}

console.log("Added an indexable SubhuMusic About page, sitemap entry, and internal links.");
