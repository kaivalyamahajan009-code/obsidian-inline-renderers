import createDOMPurify from "dompurify";
import {
  DEFAULT_STATIC_HEIGHT,
  MAX_STATIC_HEIGHT,
  isSafeDataImageUrl,
  isSafeFragmentUrl,
  sanitizeCssText,
} from "./web-policy";

type PurifyInstance = ReturnType<typeof createDOMPurify>;

const sanitizerCache = new WeakMap<object, PurifyInstance>();

const SVG_FORBID_TAGS = [
  "script",
  "foreignObject",
  "iframe",
  "frame",
  "frameset",
  "object",
  "embed",
  "applet",
  "portal",
  "animate",
  "animateMotion",
  "animateTransform",
  "set",
  "handler",
  "listener",
  "a",
];

const HTML_FORBID_TAGS = [
  "script",
  "iframe",
  "frame",
  "frameset",
  "object",
  "embed",
  "applet",
  "portal",
  "base",
  "meta",
  "link",
  "noscript",
  "template",
  "foreignObject",
  "handler",
  "listener",
  "animate",
  "animateMotion",
  "animateTransform",
  "set",
];

const COMMON_FORBID_ATTR = [
  "action",
  "formaction",
  "target",
  "srcdoc",
  "ping",
  "autofocus",
  "srcset",
  "imagesrcset",
];

const IMAGE_ATTR_TAGS = new Set(["img", "image"]);

export interface SanitizedSvgResult {
  svgHtml: string;
  width: number | null;
  height: number | null;
  aspectRatio: number | null;
  hasExplicitWidth: boolean;
}

export interface SanitizedHtmlResult {
  headStyles: string;
  bodyHtml: string;
  estimatedHeight: number;
}

function getSanitizer(win: Window | null): PurifyInstance {
  const key = (win ?? globalThis) as unknown as object;
  const cached = sanitizerCache.get(key);
  if (cached) return cached;

  const instance = win
    ? createDOMPurify(win as unknown as Parameters<typeof createDOMPurify>[0])
    : createDOMPurify;
  if (!instance || !instance.isSupported) {
    throw new Error("DOMPurify is not supported in this environment.");
  }
  sanitizerCache.set(key, instance);
  return instance;
}

type WindowWithParsers = Window & {
  DOMParser?: typeof DOMParser;
  XMLSerializer?: typeof XMLSerializer;
};

function getDOMParser(win: Window | null): DOMParser {
  const parserCtor = (win as WindowWithParsers | null)?.DOMParser;
  if (typeof parserCtor === "function") {
    return new parserCtor();
  }
  return new DOMParser();
}

function parseSvgLength(raw: string | null): number | null {
  if (!raw) return null;
  const match = raw
    .trim()
    .match(/^([+-]?(?:\d+\.?\d*|\.\d+))\s*(px|pt|pc|in|cm|mm|)?$/i);
  if (!match) return null;
  const value = Number.parseFloat(match[1]);
  if (!Number.isFinite(value) || value <= 0) return null;
  const unit = (match[2] ?? "").toLowerCase();
  switch (unit) {
    case "":
    case "px":
      return value;
    case "pt":
      return value * (96 / 72);
    case "pc":
      return value * 16;
    case "in":
      return value * 96;
    case "cm":
      return value * (96 / 2.54);
    case "mm":
      return value * (96 / 25.4);
    default:
      return null;
  }
}

function parseViewBox(raw: string | null): [number, number] | null {
  if (!raw) return null;
  const parts = raw
    .trim()
    .split(/[\s,]+/)
    .map((part) => Number.parseFloat(part));
  if (parts.length !== 4 || parts.some((n) => !Number.isFinite(n))) {
    return null;
  }
  const width = parts[2];
  const height = parts[3];
  if (width <= 0 || height <= 0) return null;
  return [width, height];
}

function scrubElementTree(
  root: ParentNode,
  options: { allowDataFont: boolean; extractStyles: boolean },
): string[] {
  const styles: string[] = [];
  const toRemove: Element[] = [];
  const elements = root.querySelectorAll("*");

  for (let i = 0; i < elements.length; i++) {
    const el = elements[i];
    const tag = el.localName.toLowerCase();

    if (tag === "style") {
      const scrubbed = sanitizeCssText(el.textContent ?? "", {
        allowFragmentUrl: true,
        allowDataFont: options.allowDataFont,
      });
      if (options.extractStyles) {
        if (scrubbed.trim()) styles.push(scrubbed);
        toRemove.push(el);
      } else {
        el.textContent = scrubbed;
      }
      continue;
    }

    const attrs = Array.from(el.attributes);
    for (const attr of attrs) {
      const name = attr.name.toLowerCase();
      const value = attr.value;

      if (/^on[a-z]/.test(name) || COMMON_FORBID_ATTR.includes(name)) {
        el.removeAttribute(attr.name);
        continue;
      }

      if (name === "style") {
        const scrubbed = sanitizeCssText(value, {
          allowFragmentUrl: true,
          allowDataFont: options.allowDataFont,
        });
        el.setAttribute("style", scrubbed);
        continue;
      }

      if (
        name === "filter" ||
        name === "clip-path" ||
        name === "mask" ||
        name === "fill" ||
        name === "stroke" ||
        name === "marker-start" ||
        name === "marker-mid" ||
        name === "marker-end"
      ) {
        if (/url\s*\(/i.test(value)) {
          el.setAttribute(
            attr.name,
            sanitizeCssText(value, {
              allowFragmentUrl: true,
              allowDataFont: false,
            }),
          );
        }
        continue;
      }

      if (name === "href" || name === "xlink:href") {
        const ok =
          isSafeFragmentUrl(value) ||
          (IMAGE_ATTR_TAGS.has(tag) && isSafeDataImageUrl(value));
        if (!ok) {
          el.removeAttribute(attr.name);
        }
        continue;
      }

      if (
        name === "src" ||
        name === "poster" ||
        name === "background" ||
        name === "data" ||
        name === "cite"
      ) {
        const ok =
          (name === "src" && IMAGE_ATTR_TAGS.has(tag) && isSafeDataImageUrl(value)) ||
          (name === "background" && isSafeDataImageUrl(value));
        if (!ok) {
          el.removeAttribute(attr.name);
        }
      }
    }
  }

  for (const el of toRemove) {
    el.remove();
  }

  return styles;
}

export function sanitizeStaticSvg(
  source: string,
  win: Window | null,
): SanitizedSvgResult {
  const purify = getSanitizer(win);
  const sanitized = purify.sanitize(source, {
    USE_PROFILES: { svg: true, svgFilters: true },
    ADD_TAGS: ["style"],
    FORBID_TAGS: SVG_FORBID_TAGS,
    FORBID_ATTR: COMMON_FORBID_ATTR,
    RETURN_TRUSTED_TYPE: false,
  });

  if (typeof sanitized !== "string" || !sanitized.trim()) {
    throw new Error("SVG content could not be sanitized into a valid SVG element.");
  }

  const parser = getDOMParser(win);
  let svgEl: Element | null = null;
  const xmlDoc = parser.parseFromString(sanitized, "image/svg+xml");
  const parseError = xmlDoc.querySelector("parsererror");
  if (!parseError && xmlDoc.documentElement?.localName.toLowerCase() === "svg") {
    svgEl = xmlDoc.documentElement;
  } else {
    const htmlDoc = parser.parseFromString(sanitized, "text/html");
    svgEl = htmlDoc.querySelector("svg");
  }

  if (!svgEl) {
    throw new Error("Input did not contain a valid root <svg> element.");
  }

  if (!svgEl.getAttribute("xmlns")) {
    svgEl.setAttribute("xmlns", "http://www.w3.org/2000/svg");
  }

  scrubElementTree(svgEl.parentNode ?? svgEl, {
    allowDataFont: false,
    extractStyles: false,
  });

  const explicitWidth = parseSvgLength(svgEl.getAttribute("width"));
  const explicitHeight = parseSvgLength(svgEl.getAttribute("height"));
  const viewBox = parseViewBox(svgEl.getAttribute("viewBox"));

  let width: number | null = explicitWidth;
  let height: number | null = explicitHeight;
  let aspectRatio: number | null = null;

  if (explicitWidth !== null && explicitHeight !== null) {
    aspectRatio = explicitHeight / explicitWidth;
  } else if (viewBox !== null) {
    aspectRatio = viewBox[1] / viewBox[0];
    if (explicitWidth !== null) {
      height = explicitWidth * aspectRatio;
    } else if (explicitHeight !== null) {
      width = explicitHeight / aspectRatio;
    }
  }

  let svgHtml = typeof svgEl.outerHTML === "string" ? svgEl.outerHTML : "";
  if (!svgHtml) {
    const serializerCtor = (win as WindowWithParsers | null)?.XMLSerializer;
    const Serializer =
      typeof serializerCtor === "function" ? serializerCtor : XMLSerializer;
    svgHtml = new Serializer().serializeToString(svgEl);
  }
  return {
    svgHtml,
    width,
    height,
    aspectRatio,
    hasExplicitWidth: explicitWidth !== null,
  };
}

function estimateStaticHtmlHeight(body: Element): number {
  const textLen = (body.textContent ?? "").trim().length;
  const blocks = body.querySelectorAll(
    "p, div, h1, h2, h3, h4, h5, h6, li, tr, pre, blockquote, hr, section, article, table, figure",
  ).length;
  const images = body.querySelectorAll("img, svg, canvas").length;
  const preLines = Array.from(body.querySelectorAll("pre")).reduce(
    (sum, pre) => sum + (pre.textContent ?? "").split("\n").length,
    0,
  );
  const brCount = body.querySelectorAll("br").length;

  const estimated = Math.ceil(
    48 +
      blocks * 22 +
      brCount * 18 +
      preLines * 18 +
      images * 120 +
      Math.ceil(textLen / 85) * 18,
  );
  if (!Number.isFinite(estimated) || estimated <= 0) {
    return DEFAULT_STATIC_HEIGHT;
  }
  return Math.max(64, Math.min(MAX_STATIC_HEIGHT, Math.min(estimated, 640)));
}

export function sanitizeStaticHtml(
  source: string,
  win: Window | null,
): SanitizedHtmlResult {
  const purify = getSanitizer(win);
  const hasDocumentWrapper = /<\s*(?:!doctype|html|head|body)\b/i.test(source);

  const sanitized = purify.sanitize(source, {
    USE_PROFILES: { html: true, svg: true, svgFilters: true, mathMl: true },
    ADD_TAGS: ["style"],
    WHOLE_DOCUMENT: hasDocumentWrapper,
    FORCE_BODY: !hasDocumentWrapper,
    FORBID_TAGS: HTML_FORBID_TAGS,
    FORBID_ATTR: COMMON_FORBID_ATTR,
    RETURN_TRUSTED_TYPE: false,
  });

  const htmlText = typeof sanitized === "string" ? sanitized : "";
  const parser = getDOMParser(win);
  const doc = parser.parseFromString(htmlText, "text/html");

  const collectedStyles = scrubElementTree(doc, {
    allowDataFont: true,
    extractStyles: true,
  });

  const bodyHtml = doc.body ? doc.body.innerHTML : "";
  const estimatedHeight = doc.body
    ? estimateStaticHtmlHeight(doc.body)
    : DEFAULT_STATIC_HEIGHT;

  return {
    headStyles: collectedStyles.join("\n"),
    bodyHtml,
    estimatedHeight,
  };
}
