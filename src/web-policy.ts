export type StaticWebLanguage = "svg" | "html";
export type LiveHtmlLanguage = "html-live";
export type ScriptWebLanguage = "js" | "ts" | "jsx" | "tsx" | "react";
export type WebLanguage = StaticWebLanguage | LiveHtmlLanguage | ScriptWebLanguage;

export const MAX_STATIC_HEIGHT = 720;
export const DEFAULT_STATIC_HEIGHT = 240;
export const DEFAULT_LIVE_HTML_HEIGHT = 120;
export const MAX_LIVE_HEIGHT = 2400;
export const MAX_CONSOLE_LINES = 200;
export const MAX_CONSOLE_TEXT_LENGTH = 4000;
export const MAX_ERRORS_PER_RENDER = 50;
export const MESSAGE_CHANNEL = "inline-renderers:web:v1";

export const STATIC_CSP = [
  "default-src 'none'",
  "script-src 'none'",
  "style-src 'unsafe-inline'",
  "img-src data:",
  "font-src data:",
  "media-src data:",
  "connect-src 'none'",
  "frame-src 'none'",
  "child-src 'none'",
  "worker-src 'none'",
  "object-src 'none'",
  "manifest-src 'none'",
  "base-uri 'none'",
  "form-action 'none'",
].join("; ");

export const LIVE_CSP = [
  "default-src 'none'",
  "script-src 'unsafe-inline'",
  "style-src 'unsafe-inline'",
  "img-src data: blob:",
  "font-src data:",
  "media-src data: blob:",
  "connect-src 'none'",
  "frame-src 'none'",
  "child-src 'none'",
  "worker-src 'none'",
  "object-src 'none'",
  "manifest-src 'none'",
  "base-uri 'none'",
  "form-action 'none'",
].join("; ");

// JSXGraph compiles its curves and formulas from strings. Its frame already runs
// arbitrary scripts at an opaque origin, so eval grants no additional reach.
export const GRAPH_CSP = LIVE_CSP.replace(
  "script-src 'unsafe-inline'",
  "script-src 'unsafe-inline' 'unsafe-eval'",
);

const LANGUAGE_ALIASES: Record<string, WebLanguage> = {
  svg: "svg",
  "svg-live": "svg",
  html: "html",
  htm: "html",
  "html-live": "html-live",
  "html-js": "html-live",
  js: "js",
  javascript: "js",
  "javascript-live": "js",
  "js-live": "js",
  ts: "ts",
  typescript: "ts",
  "ts-live": "ts",
  jsx: "jsx",
  tsx: "tsx",
  react: "react",
  "react-live": "react",
};

export function normalizeWebLanguage(language: string): WebLanguage | null {
  const key = language.trim().toLowerCase();
  return LANGUAGE_ALIASES[key] ?? null;
}

export function isStaticWebLanguage(
  language: WebLanguage,
): language is StaticWebLanguage {
  return language === "svg" || language === "html";
}

export function isLiveWebLanguage(
  language: WebLanguage,
): language is LiveHtmlLanguage | ScriptWebLanguage {
  return !isStaticWebLanguage(language);
}

export function isReactWebLanguage(language: WebLanguage): boolean {
  return language === "jsx" || language === "tsx" || language === "react";
}

export function escapeInlineScript(code: string): string {
  return code
    .replace(/<\/(script)/gi, "<\\/$1")
    .replace(/<!--/g, "<\\!--");
}

export function escapeInlineStyle(css: string): string {
  return css.replace(/<\/(style)/gi, "<\\/$1");
}

export function escapeHtmlAttr(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/"/g, "&quot;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

function stripControlAndWhitespace(value: string): string {
  return value.replace(/[\u0000-\u0020\u007f]+/g, "");
}

export function isSafeFragmentUrl(value: string): boolean {
  const trimmed = value.trim();
  return /^#[A-Za-z0-9_.:-]+$/.test(trimmed);
}

export function isSafeDataImageUrl(value: string): boolean {
  const trimmed = value.trim();
  return /^data:image\/(?:png|jpeg|jpg|gif|webp|avif);base64,[A-Za-z0-9+/=]+$/i.test(
    trimmed,
  );
}

export function isSafeDataFontUrl(value: string): boolean {
  const trimmed = value.trim();
  return /^data:(?:font\/(?:woff2|woff|ttf|otf)|application\/(?:font-woff2|font-woff|x-font-ttf|x-font-otf));base64,[A-Za-z0-9+/=]+$/i.test(
    trimmed,
  );
}

export interface SanitizeCssOptions {
  allowFragmentUrl: boolean;
  allowDataFont: boolean;
}

function stripCssComments(css: string): string {
  return css.replace(/\/\*[\s\S]*?\*\//g, "");
}

function isAllowedCssUrl(inner: string, options: SanitizeCssOptions): boolean {
  const unquoted = inner.trim().replace(/^(["'])([\s\S]*)\1$/, "$2").trim();
  if (!unquoted) return false;
  if (options.allowFragmentUrl && isSafeFragmentUrl(unquoted)) return true;
  if (isSafeDataImageUrl(unquoted)) return true;
  if (options.allowDataFont && isSafeDataFontUrl(unquoted)) return true;
  return false;
}

export function sanitizeCssText(
  css: string,
  options: SanitizeCssOptions,
): string {
  let out = stripCssComments(css);
  // Strip @import rules (terminated by ; or EOF)
  out = out.replace(/@import\b[^;]*(?:;|$)/gi, "");
  // Strip @namespace rules with external references
  out = out.replace(/@namespace\b[^;]*(?:;|$)/gi, (match) => {
    if (/url\s*\(/i.test(match) && !/http:\/\/www\.w3\.org\/(?:2000\/svg|1999\/xlink|1999\/xhtml)/i.test(match)) {
      return "";
    }
    return match;
  });
  // Rewrite unsafe url(...) references (including unclosed url( at EOF)
  out = out.replace(/url\s*\(([^)]*)(?:\)|$)/gi, (match, inner: string) => {
    return isAllowedCssUrl(inner, options) ? match : "none";
  });
  // Strip image-set(...) functions entirely if they contain non-data URLs
  out = out.replace(/(?:-webkit-)?image-set\s*\([^)]*\)/gi, (match) => {
    const hasUnsafe = /["']\s*(?!data:image\/(?:png|jpeg|jpg|gif|webp|avif);base64,)[^"']+["']/i.test(
      match,
    );
    return hasUnsafe ? "none" : match;
  });
  // Strip legacy executable CSS constructs
  out = out.replace(/\b(?:expression)\s*\([^)]*\)/gi, "none");
  out = out.replace(/(?:-moz-binding|behavior)\s*:[^;}\n]*/gi, "");
  out = out.replace(/(?:java|vb|live)script\s*:[^;}\n]*/gi, "none");
  return escapeInlineStyle(out);
}

const ACTIVE_TAGS = new Set([
  "script",
  "iframe",
  "frame",
  "frameset",
  "object",
  "embed",
  "applet",
  "portal",
  "base",
  "foreignobject",
  "handler",
  "listener",
]);

const SMIL_TAGS = new Set([
  "animate",
  "animatemotion",
  "animatetransform",
  "set",
]);

const URL_ATTRS = new Set([
  "href",
  "xlink:href",
  "src",
  "action",
  "formaction",
  "data",
  "poster",
  "cite",
  "background",
  "dynsrc",
  "lowsrc",
  "ping",
]);

const NAV_DATA_ATTRS = new Set([
  "href",
  "xlink:href",
  "action",
  "formaction",
  "data",
  "cite",
  "srcdoc",
]);

const ACTIVE_CSS_PATTERN =
  /\bexpression\s*\(|-moz-binding\s*:|\bbehavior\s*:|(?:java|vb|live)script\s*:/i;

function isActiveUrlValue(attrName: string, rawValue: string): boolean {
  const normalized = stripControlAndWhitespace(rawValue).toLowerCase();
  if (/^(?:javascript|vbscript|livescript):/.test(normalized)) {
    return true;
  }
  if (
    NAV_DATA_ATTRS.has(attrName) &&
    /^data:(?:text\/html|application\/xhtml\+xml|image\/svg\+xml)/.test(
      normalized,
    )
  ) {
    return true;
  }
  return false;
}

function hasActiveCss(css: string): boolean {
  return ACTIVE_CSS_PATTERN.test(stripCssComments(css));
}

function inspectElementTree(root: ParentNode): boolean {
  const elements = root.querySelectorAll("*");
  for (let i = 0; i < elements.length; i++) {
    const el = elements[i];
    const tag = el.localName.toLowerCase();

    if (ACTIVE_TAGS.has(tag)) {
      return true;
    }

    if (tag === "meta") {
      const httpEquiv = (el.getAttribute("http-equiv") ?? "")
        .trim()
        .toLowerCase();
      if (httpEquiv === "refresh" || httpEquiv === "set-cookie") {
        return true;
      }
    }

    if (tag === "link") {
      const rel = (el.getAttribute("rel") ?? "").trim().toLowerCase();
      if (/\bimport\b/.test(rel)) {
        return true;
      }
    }

    if (tag === "form" && el.hasAttribute("action")) {
      return true;
    }

    if (tag === "style" && hasActiveCss(el.textContent ?? "")) {
      return true;
    }

    const attrs = el.attributes;
    for (let j = 0; j < attrs.length; j++) {
      const attr = attrs[j];
      const name = attr.name.toLowerCase();
      const value = attr.value;

      if (/^on[a-z]/.test(name)) {
        return true;
      }
      if (name === "srcdoc" || name === "formaction" || name === "ping") {
        return true;
      }
      if (URL_ATTRS.has(name) && isActiveUrlValue(name, value)) {
        return true;
      }
      if (name === "style" && hasActiveCss(value)) {
        return true;
      }
    }

    if (SMIL_TAGS.has(tag)) {
      const targetAttr = (el.getAttribute("attributeName") ?? "")
        .trim()
        .toLowerCase();
      if (
        /^on[a-z]/.test(targetAttr) ||
        targetAttr === "href" ||
        targetAttr === "xlink:href" ||
        targetAttr === "src" ||
        targetAttr === "srcdoc"
      ) {
        return true;
      }
      const values = el.getAttribute("values") ?? "";
      const to = el.getAttribute("to") ?? "";
      const from = el.getAttribute("from") ?? "";
      if (
        isActiveUrlValue("href", values) ||
        isActiveUrlValue("href", to) ||
        isActiveUrlValue("href", from)
      ) {
        return true;
      }
    }

    if (tag === "template" && "content" in el) {
      const content = (el as HTMLTemplateElement).content;
      if (content && inspectElementTree(content)) {
        return true;
      }
    }
  }
  return false;
}

function decodeBasicEntities(value: string): string {
  return value
    .replace(/&#x([0-9a-f]+);?/gi, (_, hex: string) =>
      String.fromCodePoint(parseInt(hex, 16)),
    )
    .replace(/&#([0-9]+);?/g, (_, dec: string) =>
      String.fromCodePoint(parseInt(dec, 10)),
    )
    .replace(/&colon;/gi, ":")
    .replace(/&tab;/gi, "\t")
    .replace(/&newline;/gi, "\n");
}

function isActiveHtmlFallback(source: string): boolean {
  const withoutComments = source.replace(/<!--[\s\S]*?-->/g, "");
  const tagPattern = /<\s*([a-zA-Z][a-zA-Z0-9:-]*)((?:\s+(?:"[^"]*"|'[^']*'|[^'">])*)?)\s*\/?>/g;
  let match: RegExpExecArray | null;
  while ((match = tagPattern.exec(withoutComments)) !== null) {
    const tag = match[1].toLowerCase();
    const rawAttrs = match[2] ?? "";

    if (ACTIVE_TAGS.has(tag)) {
      return true;
    }

    const attrPattern =
      /([a-zA-Z_:][a-zA-Z0-9_.:-]*)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g;
    let attrMatch: RegExpExecArray | null;
    while ((attrMatch = attrPattern.exec(rawAttrs)) !== null) {
      const name = attrMatch[1].toLowerCase();
      const value = decodeBasicEntities(
        attrMatch[2] ?? attrMatch[3] ?? attrMatch[4] ?? "",
      );

      if (/^on[a-z]/.test(name)) return true;
      if (name === "srcdoc" || name === "formaction" || name === "ping") {
        return true;
      }
      if (tag === "meta" && name === "http-equiv") {
        const eq = value.trim().toLowerCase();
        if (eq === "refresh" || eq === "set-cookie") return true;
      }
      if (tag === "link" && name === "rel" && /\bimport\b/i.test(value)) {
        return true;
      }
      if (tag === "form" && name === "action") return true;
      if (URL_ATTRS.has(name) && isActiveUrlValue(name, value)) return true;
      if (name === "style" && hasActiveCss(value)) return true;
      if (SMIL_TAGS.has(tag)) {
        const lowerVal = value.trim().toLowerCase();
        if (
          name === "attributename" &&
          (/^on[a-z]/.test(lowerVal) ||
            lowerVal === "href" ||
            lowerVal === "xlink:href" ||
            lowerVal === "src" ||
            lowerVal === "srcdoc")
        ) {
          return true;
        }
        if (
          (name === "values" || name === "to" || name === "from") &&
          isActiveUrlValue("href", value)
        ) {
          return true;
        }
      }
    }
  }

  const stylePattern = /<\s*style\b[^>]*>([\s\S]*?)<\s*\/\s*style\s*>/gi;
  let styleMatch: RegExpExecArray | null;
  while ((styleMatch = stylePattern.exec(withoutComments)) !== null) {
    if (hasActiveCss(styleMatch[1] ?? "")) {
      return true;
    }
  }

  return false;
}

export function isActiveHtml(source: string): boolean {
  if (!source || !source.trim()) return false;
  if (typeof DOMParser !== "undefined") {
    const parser = new DOMParser();
    const doc = parser.parseFromString(source, "text/html");
    return inspectElementTree(doc);
  }
  return isActiveHtmlFallback(source);
}
