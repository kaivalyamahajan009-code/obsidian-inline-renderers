import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import * as esbuild from "esbuild";

const PLUGIN_DIR = path.dirname(fileURLToPath(import.meta.url));
export const DEFAULT_OUT_DIR = path.join(PLUGIN_DIR, "dist");
export const ASSETS_DIRNAME = "typeset-assets";
export const WORKER_FILENAME = "typeset-worker.cjs";

const TYPST_FONT_BASE_URL =
  "https://cdn.jsdelivr.net/gh/typst/typst-assets@v0.13.1/files/fonts/";

const TYPST_FONT_FILES = [
  "LibertinusSerif-Regular.otf",
  "LibertinusSerif-Bold.otf",
  "LibertinusSerif-Italic.otf",
  "LibertinusSerif-BoldItalic.otf",
  "NewCMMath-Regular.otf",
  "NewCMMath-Bold.otf",
  "NewCM10-Regular.otf",
  "DejaVuSansMono.ttf",
  "DejaVuSansMono-Bold.ttf",
];

function copyFile(src, dest) {
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  fs.copyFileSync(src, dest);
}

function copyDirFiles(srcDir, destDir, filterFn = () => true) {
  fs.mkdirSync(destDir, { recursive: true });
  let count = 0;
  let bytes = 0;
  for (const entry of fs.readdirSync(srcDir, { withFileTypes: true })) {
    const srcPath = path.join(srcDir, entry.name);
    const destPath = path.join(destDir, entry.name);
    if (entry.isDirectory()) {
      const sub = copyDirFiles(srcPath, destPath, filterFn);
      count += sub.count;
      bytes += sub.bytes;
    } else if (filterFn(entry.name)) {
      copyFile(srcPath, destPath);
      count++;
      bytes += fs.statSync(srcPath).size;
    }
  }
  return { count, bytes };
}

async function fetchMissingTypstFonts(fontSrcDir) {
  fs.mkdirSync(fontSrcDir, { recursive: true });
  for (const name of TYPST_FONT_FILES) {
    const dest = path.join(fontSrcDir, name);
    if (fs.existsSync(dest)) continue;
    const res = await fetch(`${TYPST_FONT_BASE_URL}${name}`);
    if (!res.ok) {
      throw new Error(`Failed to download ${name} from ${TYPST_FONT_BASE_URL}: HTTP ${res.status}`);
    }
    fs.writeFileSync(dest, Buffer.from(await res.arrayBuffer()));
  }
}

function writeThirdPartyNotices(licensesDir) {
  const notices = [
    "Third-Party Notices for obsidian-inline-renderers Typst & TikZ offline rendering",
    "===============================================================================",
    "",
    "1. @myriaddreamin/typst.ts, @myriaddreamin/typst-ts-web-compiler, @myriaddreamin/typst-ts-renderer",
    "   License: Apache-2.0 (see typst-ts-Apache-2.0.txt)",
    "   Source:  https://github.com/Myriad-Dreamin/typst.ts",
    "",
    "2. Typst bundled offline fonts (typst-assets v0.13.1)",
    "   - Libertinus Serif (SIL Open Font License 1.1; see Libertinus-OFL.txt)",
    "   - New Computer Modern / NewCMMath (GUST Font License; see NewCM-GUST-FONT-LICENSE.txt)",
    "   - DejaVu Sans Mono (Bitstream Vera / DejaVu License; see DejaVu-LICENSE.txt)",
    "   Source: https://github.com/typst/typst-assets",
    "",
    "3. node-tikzjax",
    "   License: LaTeX Project Public License v1.3c (LPPL-1.3c; see node-tikzjax-LPPL-1.3c.txt)",
    "   Source:  https://github.com/prinsss/node-tikzjax",
    "",
    "4. @prinsss/dvi2html",
    "   License: See dvi2html-LICENSE.txt",
    "",
    "5. BaKoMa Computer Modern & AMS Fonts (baked into typeset-assets/tikz/bakoma/ttf)",
    "   Copyright (C) 1994, 1995, Basil K. Malyshev. All Rights Reserved.",
    "   License: BaKoMa Fonts Licence (see bakoma-LICENCE.txt)",
    "   Original archive: http://www.ctan.org/tex-archive/fonts/cm/ps-type1/bakoma",
    "",
    "6. Bundled worker libraries (svgo, memfs, tar-fs)",
    "   See respective LICENSE files copied into this directory.",
    "",
  ].join("\n");
  fs.writeFileSync(path.join(licensesDir, "THIRD_PARTY_NOTICES.txt"), notices, "utf8");
}

function copyLicenseIfExists(srcPath, destPath) {
  if (fs.existsSync(srcPath)) {
    copyFile(srcPath, destPath);
    return true;
  }
  return false;
}

export async function buildTypesetAssets(options = {}) {
  const pluginDir = options.pluginDir ?? PLUGIN_DIR;
  const outDir = options.outDir ?? DEFAULT_OUT_DIR;
  const fetchFonts = options.fetchFonts ?? false;

  const nodeModules = path.join(pluginDir, "node_modules");
  const assetsOut = path.join(outDir, ASSETS_DIRNAME);
  const typstOut = path.join(assetsOut, "typst");
  const typstFontsOut = path.join(typstOut, "fonts");
  const tikzOut = path.join(assetsOut, "tikz");
  const licensesOut = path.join(assetsOut, "licenses");

  fs.mkdirSync(outDir, { recursive: true });
  fs.rmSync(assetsOut, { recursive: true, force: true });

  // 1. Copy Typst WASM binaries.
  const typstCompilerWasm = path.join(
    nodeModules,
    "@myriaddreamin",
    "typst-ts-web-compiler",
    "pkg",
    "typst_ts_web_compiler_bg.wasm",
  );
  const typstRendererWasm = path.join(
    nodeModules,
    "@myriaddreamin",
    "typst-ts-renderer",
    "pkg",
    "typst_ts_renderer_bg.wasm",
  );
  for (const p of [typstCompilerWasm, typstRendererWasm]) {
    if (!fs.existsSync(p)) {
      throw new Error(`Missing required Typst WASM asset: ${p}`);
    }
  }
  copyFile(typstCompilerWasm, path.join(typstOut, "typst_ts_web_compiler_bg.wasm"));
  copyFile(typstRendererWasm, path.join(typstOut, "typst_ts_renderer_bg.wasm"));

  // 2. Copy offline Typst fonts.
  const typstFontsSrc = path.join(pluginDir, ASSETS_DIRNAME, "typst-fonts");
  if (fetchFonts) {
    await fetchMissingTypstFonts(typstFontsSrc);
  }
  if (!fs.existsSync(typstFontsSrc)) {
    throw new Error(
      `Missing offline Typst fonts directory "${typstFontsSrc}". Run "node typeset-build.mjs --fetch-fonts" once while online.`,
    );
  }
  for (const file of TYPST_FONT_FILES) {
    const src = path.join(typstFontsSrc, file);
    if (!fs.existsSync(src)) {
      throw new Error(
        `Missing offline Typst font "${src}". Run "node typeset-build.mjs --fetch-fonts" once while online.`,
      );
    }
  }
  const copiedTypstFonts = copyDirFiles(
    typstFontsSrc,
    typstFontsOut,
    (name) => /\.(?:otf|ttf)$/i.test(name),
  );

  // 3. Copy TikZ WASM, format dump, TeX macro tarball, and BaKoMa fonts.
  const tikzPkgDir = path.join(nodeModules, "node-tikzjax");
  for (const file of ["core.dump.gz", "tex.wasm.gz", "tex_files.tar.gz"]) {
    const src = path.join(tikzPkgDir, "tex", file);
    if (!fs.existsSync(src)) {
      throw new Error(`Missing required TikZ asset: ${src}`);
    }
    copyFile(src, path.join(tikzOut, file));
  }
  copyFile(path.join(tikzPkgDir, "css", "fonts.css"), path.join(tikzOut, "bakoma", "fonts.css"));
  const copiedBakoma = copyDirFiles(
    path.join(tikzPkgDir, "css", "bakoma", "ttf"),
    path.join(tikzOut, "bakoma", "ttf"),
    (name) => /\.ttf$/i.test(name),
  );

  // 4. Copy license files and third-party notices.
  fs.mkdirSync(licensesOut, { recursive: true });
  const localLicensesSrc = path.join(pluginDir, ASSETS_DIRNAME, "licenses");
  if (fs.existsSync(localLicensesSrc)) {
    copyDirFiles(localLicensesSrc, licensesOut);
  }
  copyLicenseIfExists(
    path.join(tikzPkgDir, "LICENSE"),
    path.join(licensesOut, "node-tikzjax-LPPL-1.3c.txt"),
  );
  copyLicenseIfExists(
    path.join(tikzPkgDir, "css", "bakoma", "LICENCE"),
    path.join(licensesOut, "bakoma-LICENCE.txt"),
  );
  copyLicenseIfExists(
    path.join(nodeModules, "@prinsss", "dvi2html", "LICENSE"),
    path.join(licensesOut, "dvi2html-LICENSE.txt"),
  );
  copyLicenseIfExists(
    path.join(nodeModules, "svgo", "LICENSE"),
    path.join(licensesOut, "svgo-LICENSE.txt"),
  );
  copyLicenseIfExists(
    path.join(nodeModules, "memfs", "LICENSE"),
    path.join(licensesOut, "memfs-LICENSE.txt"),
  );
  copyLicenseIfExists(
    path.join(nodeModules, "tar-fs", "LICENSE"),
    path.join(licensesOut, "tar-fs-LICENSE.txt"),
  );
  writeThirdPartyNotices(licensesOut);

  // 5. Bundle worker script with esbuild (pure CJS for Node worker_threads in Electron/Node).
  const workerEntry = path.join(pluginDir, "src", "typeset-worker.ts");
  const workerOut = path.join(outDir, WORKER_FILENAME);
  await esbuild.build({
    entryPoints: [workerEntry],
    outfile: workerOut,
    bundle: true,
    platform: "node",
    format: "cjs",
    target: ["node20"],
    minify: false,
    legalComments: "linked",
    logLevel: "warning",
    // Keep Node built-ins external; all pure-JS deps (svgo, memfs, tar-fs, dvi2html, typst glue)
    // are bundled directly for portable deployment with zero node_modules needed at runtime.
    external: ["node:*", "fs", "path", "zlib", "crypto", "stream", "buffer", "events", "util", "os", "worker_threads", "constants", "assert", "string_decoder", "url"],
  });

  const workerBytes = fs.statSync(workerOut).size;
  return {
    outDir,
    workerOut,
    workerBytes,
    typstFontCount: copiedTypstFonts.count,
    bakomaFontCount: copiedBakoma.count,
  };
}

const isMain =
  typeof process.argv[1] === "string" &&
  pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url;

if (isMain) {
  const fetchFonts = process.argv.includes("--fetch-fonts");
  buildTypesetAssets({ fetchFonts }).then(
    (result) => {
      console.log(
        `Built ${result.workerOut} (${result.workerBytes} B), copied ${result.typstFontCount} Typst fonts and ${result.bakomaFontCount} BaKoMa fonts into ${path.join(result.outDir, ASSETS_DIRNAME)}.`,
      );
    },
    (error) => {
      console.error(error instanceof Error ? error.message : String(error));
      process.exitCode = 1;
    },
  );
}
