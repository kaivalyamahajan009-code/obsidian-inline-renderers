export type TypesetLanguage = "typst" | "tikz";

export const MAX_SOURCE_BYTES = 256 * 1024;
export const MAX_OUTPUT_SVGS = 32;
export const MAX_TOTAL_SVG_BYTES = 16 * 1024 * 1024;
export const MAX_QUEUE_LENGTH = 16;

export const TYPST_TIMEOUT_MS = 15_000;
export const TIKZ_TIMEOUT_MS = 25_000;
export const IDLE_TERMINATE_MS = 60_000;

export const WORKER_FILENAME = "typeset-worker.cjs";
export const ASSETS_DIRNAME = "typeset-assets";

export interface TypesetWorkerRequest {
  packages?: Record<string,string>;
  id: number;
  language: TypesetLanguage;
  source: string;
  assetDir: string;
}

export type TypesetWorkerResponse =
  | { id: number; ok: true; svgs: string[] }
  | { id: number; ok: false; error: string };

export function createAbortError(message = "Typeset rendering was aborted."): Error {
  const err = new Error(message);
  err.name = "AbortError";
  return err;
}

export function normalizeLanguage(language: string): TypesetLanguage {
  if (typeof language !== "string") {
    throw new Error('Unsupported typeset language. Expected "typst" or "tikz".');
  }
  const normalized = language.trim().toLowerCase();
  if (normalized === "typst" || normalized === "tikz") {
    return normalized;
  }
  throw new Error(
    `Unsupported typeset language "${language}". Expected "typst" or "tikz".`,
  );
}

export function validateSource(source: string): string {
  if (typeof source !== "string") {
    throw new Error("Typeset source must be a string.");
  }
  const trimmed = source.replace(/^\uFEFF/, "");
  if (trimmed.trim().length === 0) {
    throw new Error("Typeset source is empty.");
  }
  const bytes = Buffer.byteLength(trimmed, "utf8");
  if (bytes > MAX_SOURCE_BYTES) {
    throw new Error(
      `Typeset source exceeds maximum size (${bytes} > ${MAX_SOURCE_BYTES} bytes).`,
    );
  }
  return trimmed;
}

export function stripActiveSvgContent(svg: string): string {
  return svg
    .replace(/<script\b[\s\S]*?<\/script>/gi, "")
    .replace(/<script\b[^>]*\/>/gi, "")
    .replace(/<foreignObject\b[\s\S]*?<\/foreignObject>/gi, "")
    .replace(/<foreignObject\b[^>]*\/>/gi, "")
    .replace(/@import\s+(?:url\s*\([^)]*\)|["'][^"']*["'])\s*;?/gi, "")
    .replace(/\burl\(\s*["']?https?:\/\/[^"')]*["']?\s*\)/gi, "none")
    .replace(/\s(?:xlink:)?href\s*=\s*["']\s*https?:\/\/[^"']*["']/gi, "")
    .replace(/\s(?:xlink:)?href\s*=\s*["']\s*javascript:[^"']*["']/gi, "");
}

export function validateSvgOutput(svgs: string[]): string[] {
  if (!Array.isArray(svgs) || svgs.length === 0) {
    throw new Error("Typeset renderer produced no SVG output.");
  }
  if (svgs.length > MAX_OUTPUT_SVGS) {
    throw new Error(
      `Typeset output exceeds maximum page count (${svgs.length} > ${MAX_OUTPUT_SVGS}).`,
    );
  }
  let totalBytes = 0;
  const cleaned: string[] = [];
  for (let i = 0; i < svgs.length; i++) {
    const raw = svgs[i];
    if (typeof raw !== "string") {
      throw new Error(`Typeset output item ${i} is not a string.`);
    }
    const safe = stripActiveSvgContent(raw.trim());
    if (!safe.startsWith("<svg") || !safe.endsWith("</svg>")) {
      throw new Error(`Typeset output item ${i} is not a complete standalone SVG.`);
    }
    totalBytes += Buffer.byteLength(safe, "utf8");
    if (totalBytes > MAX_TOTAL_SVG_BYTES) {
      throw new Error(
        `Typeset SVG output exceeds maximum size (${totalBytes} > ${MAX_TOTAL_SVG_BYTES} bytes).`,
      );
    }
    cleaned.push(safe);
  }
  return cleaned;
}

export function formatError(err: unknown): string {
  if (err instanceof Error) {
    return err.message || err.name;
  }
  if (Array.isArray(err)) {
    return err.map((item) => formatError(item)).join("\n");
  }
  if (err && typeof err === "object") {
    const obj = err as Record<string, unknown>;
    if (typeof obj.message === "string") {
      const hints = Array.isArray(obj.hints) && obj.hints.length > 0
        ? ` (hint: ${obj.hints.map(String).join("; ")})`
        : "";
      return `${obj.message}${hints}`;
    }
    try {
      return JSON.stringify(err);
    } catch {
      return String(err);
    }
  }
  return String(err);
}
