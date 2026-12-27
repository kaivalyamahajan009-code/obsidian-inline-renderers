import {
  buildLiveHtmlDocument,
  buildLiveScriptDocument,
  buildStaticHtmlDocument,
  buildStaticSvgDocument,
} from "./web-document";
import {
  DEFAULT_LIVE_HTML_HEIGHT,
  DEFAULT_STATIC_HEIGHT,
  MAX_CONSOLE_LINES,
  MAX_CONSOLE_TEXT_LENGTH,
  MAX_ERRORS_PER_RENDER,
  MAX_LIVE_HEIGHT,
  MAX_STATIC_HEIGHT,
  MESSAGE_CHANNEL,
  isActiveHtml,
  isStaticWebLanguage,
  normalizeWebLanguage,
  type WebLanguage,
} from "./web-policy";
import { sanitizeStaticHtml, sanitizeStaticSvg } from "./web-sanitize";
import { captureHostTheme } from "./web-theme";
import { transpileWebScript } from "./web-transpile";

export { isActiveHtml, type WebLanguage };

const VALID_CONSOLE_LEVELS = new Set(["log", "info", "warn", "error", "debug"]);

function toError(value: unknown): Error {
  if (value instanceof Error) return value;
  if (typeof value === "string") return new Error(value);
  return new Error(String(value));
}

function createRenderToken(win: Window | null): string {
  const cryptoObj = win?.crypto ?? globalThis.crypto;
  if (cryptoObj && typeof cryptoObj.randomUUID === "function") {
    return cryptoObj.randomUUID();
  }
  if (cryptoObj && typeof cryptoObj.getRandomValues === "function") {
    const bytes = new Uint8Array(16);
    cryptoObj.getRandomValues(bytes);
    return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
  }
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
}

function createIframe(
  doc: Document,
  mode: "static" | "live",
  colorScheme: "dark" | "light",
): HTMLIFrameElement {
  const iframe = doc.createElement("iframe");
  iframe.className = "ir-web-frame";
  iframe.setAttribute("sandbox", mode === "static" ? "" : "allow-scripts");
  iframe.setAttribute("referrerpolicy", "no-referrer");
  iframe.setAttribute("allow", "");
  iframe.style.display = "block";
  iframe.style.width = "100%";
  iframe.style.border = "0";
  iframe.style.background = "transparent";
  iframe.style.colorScheme = colorScheme;
  return iframe;
}

function postThemeUpdate(
  iframe: HTMLIFrameElement,
  token: string,
  host: HTMLElement,
): void {
  const target = iframe.contentWindow;
  if (!target) return;
  const theme = captureHostTheme(host);
  iframe.style.colorScheme = theme.colorScheme;
  try {
    target.postMessage(
      {
        channel: MESSAGE_CHANNEL,
        token,
        type: "ir-theme",
        colorScheme: theme.colorScheme,
        color: theme.color,
        fontFamily: theme.fontFamily,
        fontSize: theme.fontSize,
        lineHeight: theme.lineHeight,
        vars: theme.variables,
      },
      "*",
    );
  } catch {
    // Ignore errors when iframe is not yet ready or torn down
  }
}

export function renderWeb(
  host: HTMLElement,
  language: string,
  source: string,
  signal: AbortSignal,
  onError: (error: Error) => void,
  livePolicy?: string,
): void {
  if (signal.aborted) return;

  const doc = host.ownerDocument;
  const win = doc.defaultView;
  let disposed = false;
  let errorCount = 0;

  let wrapper: HTMLDivElement | null = null;
  let iframe: HTMLIFrameElement | null = null;
  let consoleEl: HTMLDivElement | null = null;
  let messageListener: ((event: MessageEvent) => void) | null = null;
  let themeObserver: MutationObserver | null = null;

  const cleanup = (): void => {
    if (disposed) return;
    disposed = true;
    signal.removeEventListener("abort", cleanup);
    if (messageListener && win) {
      win.removeEventListener("message", messageListener);
      messageListener = null;
    }
    if (themeObserver) {
      themeObserver.disconnect();
      themeObserver = null;
    }
    if (iframe) {
      iframe.removeAttribute("srcdoc");
      iframe = null;
    }
    if (wrapper) {
      wrapper.remove();
      wrapper = null;
    }
    consoleEl = null;
    host.replaceChildren();
  };

  const reportError = (err: unknown): void => {
    if (disposed || signal.aborted) return;
    if (errorCount >= MAX_ERRORS_PER_RENDER) return;
    errorCount++;
    onError(toError(err));
  };

  signal.addEventListener("abort", cleanup, { once: true });
  host.replaceChildren();

  const normalized = normalizeWebLanguage(language);
  if (!normalized) {
    reportError(new Error(`Unsupported web language: ${language}`));
    return;
  }

  try {
    const theme = captureHostTheme(host);
    const mode = isStaticWebLanguage(normalized) ? "static" : "live";

    wrapper = doc.createElement("div");
    wrapper.className = "ir-web-root";
    wrapper.setAttribute("data-ir-web-language", normalized);
    wrapper.setAttribute("data-ir-web-mode", mode);

    if (normalized === "svg") {
      const sanitized = sanitizeStaticSvg(source, win);
      const hasResponsiveAspect =
        sanitized.aspectRatio !== null &&
        Number.isFinite(sanitized.aspectRatio) &&
        sanitized.aspectRatio > 0;
      iframe = createIframe(doc, "static", theme.colorScheme);
      if (hasResponsiveAspect) {
        if (sanitized.width !== null && sanitized.height !== null && sanitized.hasExplicitWidth) {
          iframe.style.maxWidth = `${Math.ceil(sanitized.width)}px`;
          iframe.style.aspectRatio = `${sanitized.width} / ${sanitized.height}`;
        } else {
          iframe.style.aspectRatio = `1 / ${sanitized.aspectRatio}`;
        }
        iframe.style.height = "auto";
        iframe.style.maxHeight = `${MAX_STATIC_HEIGHT}px`;
      } else {
        iframe.style.height = `${Math.min(
          MAX_STATIC_HEIGHT,
          Math.ceil(sanitized.height ?? DEFAULT_STATIC_HEIGHT),
        )}px`;
      }
      iframe.setAttribute(
        "srcdoc",
        buildStaticSvgDocument(sanitized.svgHtml, theme, hasResponsiveAspect),
      );
      wrapper.appendChild(iframe);
      host.appendChild(wrapper);

      if (win && typeof win.MutationObserver === "function" && doc.body) {
        const activeSvg = sanitized.svgHtml;
        themeObserver = new win.MutationObserver(() => {
          if (disposed || !iframe) return;
          const nextTheme = captureHostTheme(host);
          iframe.style.colorScheme = nextTheme.colorScheme;
          iframe.setAttribute(
            "srcdoc",
            buildStaticSvgDocument(activeSvg, nextTheme, hasResponsiveAspect),
          );
        });
        themeObserver.observe(doc.body, {
          attributes: true,
          attributeFilter: ["class", "style"],
        });
      }
      return;
    }

    if (normalized === "html") {
      const sanitized = sanitizeStaticHtml(source, win);
      iframe = createIframe(doc, "static", theme.colorScheme);
      iframe.style.height = `${sanitized.estimatedHeight}px`;
      iframe.setAttribute(
        "srcdoc",
        buildStaticHtmlDocument(sanitized.headStyles, sanitized.bodyHtml, theme),
      );
      wrapper.appendChild(iframe);
      host.appendChild(wrapper);

      if (win && typeof win.MutationObserver === "function" && doc.body) {
        const { headStyles, bodyHtml } = sanitized;
        themeObserver = new win.MutationObserver(() => {
          if (disposed || !iframe) return;
          const nextTheme = captureHostTheme(host);
          iframe.style.colorScheme = nextTheme.colorScheme;
          iframe.setAttribute(
            "srcdoc",
            buildStaticHtmlDocument(headStyles, bodyHtml, nextTheme),
          );
        });
        themeObserver.observe(doc.body, {
          attributes: true,
          attributeFilter: ["class", "style"],
        });
      }
      return;
    }

    // Live execution path: html-live, js, ts, jsx, tsx, react
    const token = createRenderToken(win);
    let srcdoc: string;
    if (normalized === "html-live") {
      srcdoc = buildLiveHtmlDocument(source, theme, token, livePolicy);
    } else {
      const transpiled = transpileWebScript(normalized, source);
      srcdoc = buildLiveScriptDocument(
        transpiled.code,
        transpiled.isReactLanguage,
        theme,
        token,
      );
    }

    iframe = createIframe(doc, "live", theme.colorScheme);
    iframe.style.height =
      normalized === "html-live" ? `${DEFAULT_LIVE_HTML_HEIGHT}px` : "0px";

    const ensureConsoleEl = (): HTMLDivElement => {
      if (!consoleEl) {
        consoleEl = doc.createElement("div");
        consoleEl.className = "ir-web-console";
        wrapper?.appendChild(consoleEl);
      }
      return consoleEl;
    };

    const appendConsoleLine = (level: string, text: string): void => {
      const container = ensureConsoleEl();
      while (container.childElementCount >= MAX_CONSOLE_LINES) {
        container.firstElementChild?.remove();
      }
      const line = doc.createElement("div");
      line.className = "ir-web-console-line";
      line.setAttribute(
        "data-level",
        VALID_CONSOLE_LEVELS.has(level) ? level : "log",
      );
      line.textContent = text.slice(0, MAX_CONSOLE_TEXT_LENGTH);
      container.appendChild(line);
    };

    if (win) {
      messageListener = (event: MessageEvent) => {
        if (disposed || signal.aborted || !iframe) return;
        if (event.source !== iframe.contentWindow) return;
        if (event.origin !== "null") return;
        const data = event.data;
        if (typeof data !== "object" || data === null) return;
        if (
          data.channel !== MESSAGE_CHANNEL ||
          data.token !== token ||
          typeof data.type !== "string"
        ) {
          return;
        }

        if (data.type === "resize") {
          const rawHeight = data.height;
          if (typeof rawHeight !== "number" || !Number.isFinite(rawHeight)) {
            return;
          }
          const clamped = Math.max(
            0,
            Math.min(MAX_LIVE_HEIGHT, Math.ceil(rawHeight)),
          );
          iframe.style.height = `${clamped}px`;
          return;
        }

        if (data.type === "console") {
          const level = typeof data.level === "string" ? data.level : "log";
          const text = typeof data.text === "string" ? data.text : "";
          if (level === "error") {
            reportError(new Error(text || "Console error"));
            return;
          }
          appendConsoleLine(level, text);
          return;
        }

        if (data.type === "console-clear") {
          if (consoleEl) {
            consoleEl.replaceChildren();
            consoleEl.remove();
            consoleEl = null;
          }
          return;
        }

        if (data.type === "error") {
          const name = typeof data.name === "string" ? data.name : "Error";
          const message =
            typeof data.message === "string"
              ? data.message
              : "Runtime error";
          const err = new Error(message);
          err.name = name;
          if (typeof data.stack === "string" && data.stack) {
            err.stack = data.stack;
          }
          reportError(err);
        }
      };
      win.addEventListener("message", messageListener);
    }

    iframe.setAttribute("srcdoc", srcdoc);
    wrapper.appendChild(iframe);
    host.appendChild(wrapper);

    if (win && typeof win.MutationObserver === "function" && doc.body) {
      themeObserver = new win.MutationObserver(() => {
        if (disposed || !iframe) return;
        postThemeUpdate(iframe, token, host);
      });
      themeObserver.observe(doc.body, {
        attributes: true,
        attributeFilter: ["class", "style"],
      });
    }
  } catch (err) {
    if (wrapper) {
      wrapper.remove();
      wrapper = null;
    }
    iframe = null;
    reportError(err);
  }
}
