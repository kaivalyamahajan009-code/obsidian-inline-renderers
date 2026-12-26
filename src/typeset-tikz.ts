import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import { dvi2html } from "@prinsss/dvi2html";
import { Volume, createFsFromVolume, type IFs } from "memfs";
import * as library from "node-tikzjax/dist/library";
import { optimize } from "svgo";
import { extract as tarExtract } from "tar-fs";
import { ASSETS_DIRNAME, validateSvgOutput } from "./typeset-shared";

interface TikzCache {
  assetDir: string;
  tikzAssetDir: string;
  coredump: Buffer;
  bytecode: Buffer;
  memfs: IFs;
  fontDataUriCache: Map<string, string | null>;
}

const TEX_FILES_ROOT = "/tex_files";
const SAFE_FONT_NAME = /^[a-z0-9_-]+$/i;
const MAX_TEX_LOG_LINES = 80;

let cachedTikz: TikzCache | null = null;

function gunzipFile(filePath: string): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    const stream = fs.createReadStream(filePath).pipe(zlib.createGunzip());
    stream.on("data", (chunk: Buffer) => chunks.push(chunk));
    stream.on("end", () => resolve(Buffer.concat(chunks)));
    stream.on("error", reject);
  });
}

async function extractTexFilesToMemory(tarGzPath: string): Promise<IFs> {
  const volume = new Volume();
  const mem = createFsFromVolume(volume);
  mem.mkdirSync("/lib", { recursive: true });
  mem.mkdirSync(TEX_FILES_ROOT, { recursive: true });

  await new Promise<void>((resolve, reject) => {
    const stream = fs
      .createReadStream(tarGzPath)
      .pipe(zlib.createGunzip())
      .pipe(tarExtract(TEX_FILES_ROOT, { fs: mem as unknown as typeof fs }));
    stream.on("finish", resolve);
    stream.on("error", reject);
  });
  return mem;
}

function resolveSafeMemfsPath(requestedName: string): string {
  if (!requestedName || requestedName.includes("\0") || requestedName.includes("\\") || requestedName.includes(":")) {
    throw new Error(`Blocked invalid TeX resource path: ${requestedName}`);
  }
  const normalized = path.posix.normalize(requestedName);
  if (!normalized.startsWith(`${TEX_FILES_ROOT}/`)) {
    throw new Error(`Blocked out-of-root TeX resource path: ${requestedName}`);
  }
  return normalized;
}

async function loadTikz(assetDir: string): Promise<TikzCache> {
  const resolvedAssetDir = path.resolve(assetDir);
  if (cachedTikz && cachedTikz.assetDir === resolvedAssetDir) {
    return cachedTikz;
  }
  const tikzAssetDir = path.join(resolvedAssetDir, ASSETS_DIRNAME, "tikz");
  const coreDumpPath = path.join(tikzAssetDir, "core.dump.gz");
  const texWasmPath = path.join(tikzAssetDir, "tex.wasm.gz");
  const texFilesPath = path.join(tikzAssetDir, "tex_files.tar.gz");

  for (const required of [coreDumpPath, texWasmPath, texFilesPath]) {
    if (!fs.existsSync(required)) {
      throw new Error(
        `Missing TikZ asset "${required}". Run "node typeset-build.mjs" to prepare dist/ assets.`,
      );
    }
  }

  const [coredump, bytecode, memfs] = await Promise.all([
    gunzipFile(coreDumpPath),
    gunzipFile(texWasmPath),
    extractTexFilesToMemory(texFilesPath),
  ]);

  cachedTikz = {
    assetDir: resolvedAssetDir,
    tikzAssetDir,
    coredump,
    bytecode,
    memfs,
    fontDataUriCache: new Map(),
  };
  return cachedTikz;
}

function stripDocumentClass(input: string): string {
  // Remove \documentclass[...]{...} because core.dump already preloads standalone + tikz.
  let out = "";
  let i = 0;
  while (i < input.length) {
    const idx = input.indexOf("\\documentclass", i);
    if (idx === -1) {
      out += input.slice(i);
      break;
    }
    const prev = idx > 0 ? input[idx - 1] : "";
    if (prev === "\\" || isInsideLineComment(input, idx)) {
      out += input.slice(i, idx + "\\documentclass".length);
      i = idx + "\\documentclass".length;
      continue;
    }
    const afterCmd = idx + "\\documentclass".length;
    if (afterCmd < input.length && /[a-zA-Z]/.test(input[afterCmd])) {
      out += input.slice(i, afterCmd);
      i = afterCmd;
      continue;
    }
    out += input.slice(i, idx);
    let cursor = skipWhitespace(input, afterCmd);
    if (input[cursor] === "[") {
      const endOpt = findBalanced(input, cursor, "[", "]");
      cursor = endOpt === -1 ? cursor : skipWhitespace(input, endOpt + 1);
    }
    if (input[cursor] === "{") {
      const endArg = findBalanced(input, cursor, "{", "}");
      cursor = endArg === -1 ? cursor : endArg + 1;
    }
    i = cursor;
  }
  return out;
}

function skipWhitespace(text: string, pos: number): number {
  let i = pos;
  while (i < text.length && /\s/.test(text[i])) i++;
  return i;
}

function findBalanced(text: string, start: number, open: string, close: string): number {
  let depth = 0;
  for (let i = start; i < text.length; i++) {
    const ch = text[i];
    if (ch === "\\") {
      i++;
      continue;
    }
    if (ch === open) depth++;
    else if (ch === close) {
      depth--;
      if (depth === 0) return i;
    }
  }
  return -1;
}

function isInsideLineComment(text: string, index: number): boolean {
  const lineStart = text.lastIndexOf("\n", index - 1) + 1;
  for (let i = lineStart; i < index; i++) {
    if (text[i] === "\\") {
      i++;
      continue;
    }
    if (text[i] === "%") return true;
  }
  return false;
}

function findUncommentedToken(text: string, pattern: RegExp): number {
  const global = new RegExp(pattern.source, pattern.flags.includes("g") ? pattern.flags : `${pattern.flags}g`);
  let match: RegExpExecArray | null;
  while ((match = global.exec(text)) !== null) {
    if (!isInsideLineComment(text, match.index)) {
      return match.index;
    }
  }
  return -1;
}

function stripEmptyDocumentTail(text: string): string {
  return text.replace(/\\end\{document\}\s*$/m, (m) => m);
}

export function normalizeTikzSource(source: string): string {
  const withoutDocClass = stripDocumentClass(source.trim());

  const beginDocIdx = findUncommentedToken(withoutDocClass, /\\begin\s*\{document\}/);
  if (beginDocIdx !== -1) {
    const hasEndDoc = findUncommentedToken(withoutDocClass.slice(beginDocIdx), /\\end\s*\{document\}/) !== -1;
    const normalized = hasEndDoc
      ? stripEmptyDocumentTail(withoutDocClass)
      : `${withoutDocClass}\n\\end{document}`;
    return `\n${normalized}\n`;
  }

  // Split optional preamble directives (\usepackage, \usetikzlibrary, \pgfplotsset, etc.)
  // from the first environment block (\begin{tikzpicture}, \begin{tikzcd}, \begin{circuitikz}, ...).
  const firstEnvIdx = findUncommentedToken(
    withoutDocClass,
    /\\begin\s*\{(?:tikzpicture|tikzcd|circuitikz|pgfpicture|axis|semilogxaxis|semilogyaxis|loglogaxis|polaraxis|groupplot|scope|center|minipage|align\*?|equation\*?)\}/,
  );
  if (firstEnvIdx !== -1) {
    const preamble = withoutDocClass.slice(0, firstEnvIdx).trim();
    const body = withoutDocClass.slice(firstEnvIdx).trim();
    return preamble
      ? `${preamble}\n\\begin{document}\n${body}\n\\end{document}\n`
      : `\n\\begin{document}\n${body}\n\\end{document}\n`;
  }

  // Fallback for bare commands like \chemfig{...} optionally preceded by \usepackage{...}.
  const lines = withoutDocClass.split(/\r?\n/);
  const preambleLines: string[] = [];
  const bodyLines: string[] = [];
  let inBody = false;
  for (const line of lines) {
    const t = line.trim();
    if (!inBody && (t === "" || t.startsWith("%") || /^\\(?:usepackage|usetikzlibrary|usepgfplotslibrary|pgfplotsset|tikzset|definecolor|colorlet|newcommand|renewcommand|providecommand)\b/.test(t))) {
      preambleLines.push(line);
    } else {
      inBody = true;
      bodyLines.push(line);
    }
  }
  const preamble = preambleLines.join("\n").trim();
  const body = bodyLines.join("\n").trim();
  if (!body) {
    throw new Error("TikZ source contains no diagram body.");
  }
  return preamble
    ? `${preamble}\n\\begin{document}\n${body}\n\\end{document}\n`
    : `\n\\begin{document}\n${body}\n\\end{document}\n`;
}

function summarizeTexError(logs: string[]): string {
  const errIdx = logs.findIndex((line) => line.trimStart().startsWith("!"));
  if (errIdx !== -1) {
    const snippet = logs
      .slice(errIdx, errIdx + 6)
      .filter((line) => !line.startsWith("? Type <return>") && line.trim() !== "?")
      .join("\n")
      .trim();
    return `TikZ compilation failed:\n${snippet}`;
  }
  const tail = logs.slice(-8).join("\n").trim();
  return tail
    ? `TikZ compilation failed:\n${tail}`
    : "TikZ compilation failed without producing a DVI file.";
}

async function compileTexToDvi(texInput: string, cache: TikzCache): Promise<Buffer> {
  const capturedLogs: string[] = [];
  const originalLog = console.log;
  const originalError = console.error;
  console.log = (...args: unknown[]) => {
    if (capturedLogs.length < MAX_TEX_LOG_LINES) {
      capturedLogs.push(args.map(String).join(" "));
    }
  };
  console.error = (...args: unknown[]) => {
    if (capturedLogs.length < MAX_TEX_LOG_LINES) {
      capturedLogs.push(args.map(String).join(" "));
    }
  };

  try {
    library.setShowConsole();
    library.writeFileSync("input.tex", Buffer.from(texInput, "utf8"));

    const memory = new WebAssembly.Memory({
      initial: library.pages,
      maximum: library.pages,
    });
    const memView = new Uint8Array(memory.buffer, 0, library.pages * 65536);
    memView.set(cache.coredump);
    library.setMemory(memory.buffer);
    library.setInput(" input.tex \n\\end\n", () => {});
    library.setFileLoader(async (name: string) => {
      const safePath = resolveSafeMemfsPath(name);
      return cache.memfs.readFileSync(safePath) as Buffer;
    });

    const wasmBytes = new Uint8Array(cache.bytecode);
    const instantiated = await WebAssembly.instantiate(wasmBytes, {
      library: library as unknown as WebAssembly.ModuleImports,
      env: { memory },
    });
    await library.executeAsync(instantiated.instance.exports as Record<string, unknown>);

    const dvi = Buffer.from(library.readFileSync("input.dvi"));
    if (dvi.length === 0) {
      throw new Error(summarizeTexError(capturedLogs));
    }
    return dvi;
  } catch (err) {
    if (err instanceof Error && err.message.startsWith("TikZ compilation failed")) {
      throw err;
    }
    if (capturedLogs.length > 0) {
      throw new Error(summarizeTexError(capturedLogs));
    }
    throw err;
  } finally {
    library.deleteEverything();
    console.log = originalLog;
    console.error = originalError;
  }
}

function fixRawTikzSvg(rawHtml: string): string {
  // Match node-tikzjax soft-hyphen patch for symbols like \Omega and \otimes.
  let html = rawHtml.replaceAll("&#173;", "&#172;");

  const openIdx = html.indexOf("<svg");
  if (openIdx === -1) {
    throw new Error(
      "TikZ compilation produced no SVG picture (wrap drawing commands in \\begin{tikzpicture}...\\end{tikzpicture}).",
    );
  }
  let svg = html.slice(openIdx);

  // Deduplicate pgf* IDs so multiple embedded diagrams never collide.
  const ids = svg.match(/\bid="pgf[^"]*"/g);
  if (ids) {
    ids.sort((a, b) => b.length - a.length);
    const hash = createHash("sha256").update(svg).digest("hex").slice(0, 12);
    for (const idAttr of ids) {
      const suffix = idAttr.replace(/id="pgf(.*)"/, "$1");
      svg = svg.replaceAll(`pgf${suffix}`, `pgf${hash}${suffix}`);
    }
  }

  // @prinsss/dvi2html drops the closing </svg> tag because it checks svgDepth before decrementing.
  const openCount = (svg.match(/<svg\b/g) || []).length;
  const closeCount = (svg.match(/<\/svg>/g) || []).length;
  for (let i = closeCount; i < openCount; i++) {
    svg += "</svg>";
  }

  // Trim anything after the matching root </svg>.
  const lastClose = svg.lastIndexOf("</svg>");
  if (lastClose !== -1) {
    svg = svg.slice(0, lastClose + "</svg>".length);
  }

  // Escape raw XML special chars inside <text>...</text> while preserving numeric/named entities.
  svg = svg.replace(/(<text\b[^>]*>)([\s\S]*?)(<\/text>)/g, (_, open: string, body: string, close: string) => {
    const safe = body
      .replace(/&(?!(?:#\d+|#x[0-9a-fA-F]+|amp|lt|gt|quot|apos);)/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;");
    return open + safe + close;
  });

  return svg;
}

function getFontDataUri(fontName: string, cache: TikzCache): string | null {
  if (!SAFE_FONT_NAME.test(fontName)) {
    return null;
  }
  const key = fontName.toLowerCase();
  if (cache.fontDataUriCache.has(key)) {
    return cache.fontDataUriCache.get(key) ?? null;
  }
  const ttfPath = path.join(cache.tikzAssetDir, "bakoma", "ttf", `${key}.ttf`);
  if (!fs.existsSync(ttfPath)) {
    cache.fontDataUriCache.set(key, null);
    return null;
  }
  const base64 = fs.readFileSync(ttfPath).toString("base64");
  const uri = `data:font/ttf;base64,${base64}`;
  cache.fontDataUriCache.set(key, uri);
  return uri;
}

function embedBakomaFonts(svg: string, cache: TikzCache): string {
  const families = new Set<string>();
  for (const m of svg.matchAll(/font-family="([^"]+)"/g)) {
    families.add(m[1].trim().replace(/^['"]|['"]$/g, ""));
  }
  for (const m of svg.matchAll(/font-family:\s*([^;}"]+)/g)) {
    families.add(m[1].trim().replace(/^['"]|['"]$/g, ""));
  }
  if (families.size === 0) {
    return svg;
  }

  const rules: string[] = [];
  for (const family of families) {
    const uri = getFontDataUri(family, cache);
    if (uri) {
      rules.push(`@font-face{font-family:'${family}';src:url(${uri}) format('truetype');}`);
    }
  }
  if (rules.length === 0) {
    return svg;
  }

  const defsBlock = `<defs><style type="text/css">${rules.join("")}</style></defs>`;
  return svg.replace(/(<svg\b[^>]*>)/, `$1${defsBlock}`);
}

export async function renderTikz(source: string, assetDir: string): Promise<string[]> {
  const cache = await loadTikz(assetDir);
  const normalized = normalizeTikzSource(source);
  const dvi = await compileTexToDvi(normalized, cache);

  let rawHtml = "";
  async function* streamBuffer(): AsyncGenerator<Buffer, void, unknown> {
    yield dvi;
  }
  await dvi2html(streamBuffer(), {
    write(chunk: string | Buffer) {
      rawHtml += chunk.toString();
    },
  });

  const fixed = fixRawTikzSvg(rawHtml);
  const optimized = optimize(fixed, {
    plugins: [
      {
        name: "preset-default",
        params: {
          overrides: {
            cleanupIds: false,
            removeViewBox: false,
          },
        },
      },
    ],
  });

  const withFonts = embedBakomaFonts(optimized.data, cache);
  return validateSvgOutput([withFonts]);
}
