import { WEB_REACT_RUNTIME_SOURCE } from "../.generated/web-react-runtime";
import {
  LIVE_CSP,
  MAX_CONSOLE_LINES,
  MAX_CONSOLE_TEXT_LENGTH,
  MAX_ERRORS_PER_RENDER,
  MAX_LIVE_HEIGHT,
  MESSAGE_CHANNEL,
  STATIC_CSP,
  escapeHtmlAttr,
  escapeInlineScript,
  escapeInlineStyle,
} from "./web-policy";
import { formatThemeCss, type WebThemeSnapshot } from "./web-theme";

export interface BridgeScriptOptions {
  blockExternalLinks: boolean;
  maxHeight?: number;
  maxConsoleLines?: number;
  maxConsoleChars?: number;
  maxErrors?: number;
}

export function buildBridgeScriptSource(
  token: string,
  options: BridgeScriptOptions,
): string {
  const config = {
    channel: MESSAGE_CHANNEL,
    token,
    blockExternalLinks: options.blockExternalLinks,
    maxHeight: options.maxHeight ?? MAX_LIVE_HEIGHT,
    maxConsoleLines: options.maxConsoleLines ?? MAX_CONSOLE_LINES,
    maxConsoleChars: options.maxConsoleChars ?? MAX_CONSOLE_TEXT_LENGTH,
    maxErrors: options.maxErrors ?? MAX_ERRORS_PER_RENDER,
  };

  return escapeInlineScript(`(function () {
  var CFG = ${JSON.stringify(config)};
  var consoleCount = 0;
  var errorCount = 0;
  var lastHeight = -1;
  var resizeRaf = 0;
  var origConsole = window.console || {};

  function post(payload) {
    if (!window.parent || window.parent === window) return;
    payload.channel = CFG.channel;
    payload.token = CFG.token;
    try {
      window.parent.postMessage(payload, "*");
    } catch (_err) {
      // Ignore postMessage failures during teardown
    }
  }

  function truncate(text, maxLen) {
    if (text.length <= maxLen) return text;
    return text.slice(0, maxLen) + "\\u2026";
  }

  function formatValue(val, depth, seen) {
    if (val === null) return "null";
    var t = typeof val;
    if (t === "undefined") return "undefined";
    if (t === "string") return depth === 0 ? val : JSON.stringify(val);
    if (t === "number" || t === "boolean" || t === "bigint") return String(val);
    if (t === "symbol") return val.toString();
    if (t === "function") return "[Function " + (val.name || "anonymous") + "]";
    if (val instanceof Error) {
      return val.name + ": " + val.message + (val.stack ? "\\n" + val.stack : "");
    }
    if (depth >= 3) {
      return Array.isArray(val) ? "[Array(" + val.length + ")]" : "[Object]";
    }
    if (!seen) seen = new WeakSet();
    if (seen.has(val)) return "[Circular]";
    seen.add(val);
    try {
      if (typeof Node !== "undefined" && val instanceof Node) {
        return val.nodeName + (val.id ? "#" + val.id : "");
      }
      if (Array.isArray(val)) {
        var items = [];
        var lim = Math.min(val.length, 50);
        for (var i = 0; i < lim; i++) items.push(formatValue(val[i], depth + 1, seen));
        if (val.length > lim) items.push("\\u2026");
        return "[" + items.join(", ") + "]";
      }
      if (val instanceof Map) {
        var entries = [];
        val.forEach(function (v, k) {
          if (entries.length < 30) {
            entries.push(formatValue(k, depth + 1, seen) + " => " + formatValue(v, depth + 1, seen));
          }
        });
        return "Map(" + val.size + ") {" + entries.join(", ") + "}";
      }
      if (val instanceof Set) {
        var values = [];
        val.forEach(function (v) {
          if (values.length < 30) values.push(formatValue(v, depth + 1, seen));
        });
        return "Set(" + val.size + ") {" + values.join(", ") + "}";
      }
      var keys = Object.keys(val);
      var pairs = [];
      var kLim = Math.min(keys.length, 30);
      for (var j = 0; j < kLim; j++) {
        var k = keys[j];
        pairs.push(k + ": " + formatValue(val[k], depth + 1, seen));
      }
      if (keys.length > kLim) pairs.push("\\u2026");
      return "{" + pairs.join(", ") + "}";
    } catch (_e) {
      return Object.prototype.toString.call(val);
    } finally {
      seen.delete(val);
    }
  }

  function postConsole(level, args) {
    if (consoleCount >= CFG.maxConsoleLines + 50) return;
    consoleCount++;
    var parts = [];
    for (var i = 0; i < args.length; i++) {
      parts.push(formatValue(args[i], 0, null));
    }
    post({
      type: "console",
      level: level,
      text: truncate(parts.join(" "), CFG.maxConsoleChars),
    });
  }

  function reportError(err, fallbackMessage) {
    if (errorCount >= CFG.maxErrors) return;
    errorCount++;
    var name = "Error";
    var message = fallbackMessage || "Unknown error";
    var stack = "";
    if (err instanceof Error) {
      name = err.name || "Error";
      message = err.message || fallbackMessage || "Error";
      stack = typeof err.stack === "string" ? err.stack : "";
    } else if (typeof err === "object" && err !== null) {
      if (typeof err.name === "string") name = err.name;
      if (typeof err.message === "string") message = err.message;
      if (typeof err.stack === "string") stack = err.stack;
    } else if (err !== undefined) {
      message = String(err);
    }
    post({
      type: "error",
      name: truncate(name, 200),
      message: truncate(message, CFG.maxConsoleChars),
      stack: truncate(stack, CFG.maxConsoleChars),
    });
  }

  var levels = ["log", "info", "warn", "error", "debug"];
  if (window.console) {
    for (var li = 0; li < levels.length; li++) {
      (function (level) {
        var orig = typeof origConsole[level] === "function" ? origConsole[level].bind(origConsole) : null;
        try {
          window.console[level] = function () {
            postConsole(level, arguments);
            if (orig) {
              try { orig.apply(origConsole, arguments); } catch (_ignore) {}
            }
          };
        } catch (_ignore) {}
      })(levels[li]);
    }
    var origClear = typeof origConsole.clear === "function" ? origConsole.clear.bind(origConsole) : null;
    try {
      window.console.clear = function () {
        consoleCount = 0;
        post({ type: "console-clear" });
        if (origClear) {
          try { origClear(); } catch (_ignore) {}
        }
      };
    } catch (_ignore) {}
  }

  window.addEventListener("error", function (event) {
    if (event.error) {
      reportError(event.error, event.message);
      return;
    }
    if (typeof event.message === "string" && event.message) {
      var loc = event.lineno ? " (line " + event.lineno + (event.colno ? ":" + event.colno : "") + ")" : "";
      reportError(null, event.message + loc);
    }
  });

  window.addEventListener("unhandledrejection", function (event) {
    reportError(event.reason, "Unhandled promise rejection");
  });

  document.addEventListener("securitypolicyviolation", function (event) {
    var directive = event.violatedDirective || event.effectiveDirective || "policy";
    var blocked = event.blockedURI || "blocked";
    postConsole("warn", ["[CSP] " + directive + ": " + blocked]);
  });

  if (CFG.blockExternalLinks) {
    document.addEventListener("click", function (event) {
      var target = event.target;
      while (target && target !== document) {
        if (target.tagName && (target.tagName.toLowerCase() === "a" || target.tagName.toLowerCase() === "area")) {
          var href = target.getAttribute && target.getAttribute("href");
          if (href && href.trim() && !href.trim().startsWith("#")) {
            event.preventDefault();
          }
          return;
        }
        target = target.parentNode;
      }
    }, true);
  }

  window.addEventListener("message", function (event) {
    if (event.source !== window.parent) return;
    var data = event.data;
    if (!data || typeof data !== "object") return;
    if (data.channel !== CFG.channel || data.token !== CFG.token) return;
    if (data.type !== "ir-theme") return;
    var root = document.documentElement;
    if (!root) return;
    if (data.colorScheme === "dark" || data.colorScheme === "light") {
      root.style.colorScheme = data.colorScheme;
    }
    if (typeof data.color === "string" && document.body) {
      document.body.style.color = data.color;
    }
    if (typeof data.fontFamily === "string" && document.body) {
      document.body.style.fontFamily = data.fontFamily;
    }
    if (typeof data.fontSize === "string" && document.body) {
      document.body.style.fontSize = data.fontSize;
    }
    if (typeof data.lineHeight === "string" && document.body) {
      document.body.style.lineHeight = data.lineHeight;
    }
    if (data.vars && typeof data.vars === "object") {
      var varKeys = Object.keys(data.vars);
      for (var i = 0; i < varKeys.length; i++) {
        var name = varKeys[i];
        var val = data.vars[name];
        if (/^--[a-z0-9-]+$/i.test(name) && typeof val === "string") {
          root.style.setProperty(name, val);
        }
      }
    }
  });

  function measureHeight() {
    var body = document.body;
    if (!body) return 0;
    var rect = body.getBoundingClientRect ? body.getBoundingClientRect().height : 0;
    var raw = Math.max(body.scrollHeight || 0, body.offsetHeight || 0, rect || 0);
    if (!Number.isFinite(raw) || raw < 0) return 0;
    return Math.min(CFG.maxHeight, Math.ceil(raw));
  }

  function flushHeight() {
    resizeRaf = 0;
    var next = measureHeight();
    if (next !== lastHeight) {
      lastHeight = next;
      post({ type: "resize", height: next });
    }
  }

  function scheduleResize() {
    if (resizeRaf) return;
    if (typeof window.requestAnimationFrame === "function") {
      resizeRaf = window.requestAnimationFrame(flushHeight);
    } else {
      resizeRaf = setTimeout(flushHeight, 0);
    }
  }

  function startObservers() {
    scheduleResize();
    if (document.body) {
      if (typeof window.ResizeObserver === "function") {
        var ro = new window.ResizeObserver(scheduleResize);
        ro.observe(document.body);
      }
      if (typeof window.MutationObserver === "function") {
        var mo = new window.MutationObserver(scheduleResize);
        mo.observe(document.body, {
          childList: true,
          subtree: true,
          attributes: true,
          characterData: true,
        });
      }
    }
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", startObservers, { once: true });
  } else {
    startObservers();
  }
  window.addEventListener("load", scheduleResize);

  Object.defineProperty(window, "__IR_BRIDGE__", {
    configurable: true,
    enumerable: false,
    value: {
      reportError: reportError,
      scheduleResize: scheduleResize,
    },
  });
})();`);
}

function cspMetaTag(policy: string): string {
  return `<meta http-equiv="Content-Security-Policy" content="${escapeHtmlAttr(policy)}">`;
}

export function buildStaticSvgDocument(
  svgHtml: string,
  theme: WebThemeSnapshot,
  fillViewport: boolean,
): string {
  const svgSizing = fillViewport
    ? "svg { display: block; width: 100%; height: 100%; }"
    : "svg { display: block; max-width: 100%; height: auto; }";
  const themeStyle = formatThemeCss(
    theme,
    `html, body { overflow: hidden; }\n${svgSizing}`,
  );
  return [
    "<!DOCTYPE html>",
    "<html>",
    "<head>",
    cspMetaTag(STATIC_CSP),
    '<meta charset="utf-8">',
    `<style>${themeStyle}</style>`,
    "</head>",
    `<body>${svgHtml}</body>`,
    "</html>",
  ].join("");
}

export function buildStaticHtmlDocument(
  headStyles: string,
  bodyHtml: string,
  theme: WebThemeSnapshot,
): string {
  const themeStyle = formatThemeCss(theme, "html, body { overflow: auto; }");
  const authorStyle = headStyles
    ? `<style>${escapeInlineStyle(headStyles)}</style>`
    : "";
  return [
    "<!DOCTYPE html>",
    "<html>",
    "<head>",
    cspMetaTag(STATIC_CSP),
    '<meta charset="utf-8">',
    `<style>${themeStyle}</style>`,
    authorStyle,
    "</head>",
    `<body>${bodyHtml}</body>`,
    "</html>",
  ].join("");
}

function skipDocumentPreamble(source: string, startPos: number): number {
  let pos = startPos;
  while (pos < source.length) {
    const rest = source.slice(pos);
    const ws = rest.match(/^\s+/);
    if (ws) {
      pos += ws[0].length;
      continue;
    }
    if (rest.startsWith("<!--")) {
      const end = rest.indexOf("-->");
      if (end === -1) break;
      pos += end + 3;
      continue;
    }
    break;
  }
  return pos;
}

function injectIntoHead(source: string, injection: string): string {
  let pos = skipDocumentPreamble(source, 0);
  const doctype = source.slice(pos).match(/^<!doctype\b[^>]*>/i);
  if (doctype) {
    pos = skipDocumentPreamble(source, pos + doctype[0].length);
  }

  const headAtPos = source.slice(pos).match(/^<head(?:\s[^>]*)?>/i);
  if (headAtPos) {
    const insertAt = pos + headAtPos[0].length;
    return source.slice(0, insertAt) + injection + source.slice(insertAt);
  }

  const htmlAtPos = source.slice(pos).match(/^<html(?:\s[^>]*)?>/i);
  if (htmlAtPos) {
    const afterHtml = pos + htmlAtPos[0].length;
    const headSearchPos = skipDocumentPreamble(source, afterHtml);
    const nestedHead = source.slice(headSearchPos).match(/^<head(?:\s[^>]*)?>/i);
    if (nestedHead) {
      const insertAt = headSearchPos + nestedHead[0].length;
      return source.slice(0, insertAt) + injection + source.slice(insertAt);
    }
    return (
      source.slice(0, afterHtml) +
      `<head>${injection}</head>` +
      source.slice(afterHtml)
    );
  }

  return `<!DOCTYPE html><html><head>${injection}</head><body>${source}</body></html>`;
}

export function buildLiveHtmlDocument(
  source: string,
  theme: WebThemeSnapshot,
  token: string,
  policy = LIVE_CSP,
): string {
  const themeStyle = formatThemeCss(theme);
  const bridge = buildBridgeScriptSource(token, { blockExternalLinks: true });
  const injection = [
    cspMetaTag(policy),
    '<meta charset="utf-8">',
    `<style>${themeStyle}</style>`,
    `<script>${bridge}</script>`,
  ].join("");

  return injectIntoHead(source, injection);
}

export function buildScriptRunnerSource(
  transpiledCode: string,
  isReactLanguage: boolean,
): string {
  return escapeInlineScript(`(function () {
  var bridge = window.__IR_BRIDGE__;
  try { delete window.__IR_BRIDGE__; } catch (_e) { window.__IR_BRIDGE__ = undefined; }
  var reportError = bridge && bridge.reportError ? bridge.reportError : function () {};
  var scheduleResize = bridge && bridge.scheduleResize ? bridge.scheduleResize : function () {};

  var rawModules = globalThis.__IR_WEB_MODULES__;
  try { delete globalThis.__IR_WEB_MODULES__; } catch (_e) { globalThis.__IR_WEB_MODULES__ = undefined; }

  if (!rawModules || !rawModules["react"] || !rawModules["react-dom/client"]) {
    reportError(new Error("Local React runtime is not loaded. Run node web-build.mjs to generate .generated/web-react-runtime.ts."));
    return;
  }

  var ReactNS = rawModules["react"];
  var React = ReactNS.default || ReactNS;
  var ReactDOMClientNS = rawModules["react-dom/client"];
  var mountedContainers = new WeakSet();
  var activeRoots = [];

  var wrappedClient = Object.assign({}, ReactDOMClientNS, {
    createRoot: function (container, options) {
      if (container && typeof container === "object") {
        mountedContainers.add(container);
      }
      var root = ReactDOMClientNS.createRoot(container, options);
      activeRoots.push(root);
      return root;
    },
  });
  Object.defineProperty(wrappedClient, "default", {
    enumerable: true,
    value: wrappedClient,
  });
  Object.defineProperty(wrappedClient, "__esModule", {
    enumerable: false,
    value: true,
  });

  function createErrorBoundary() {
    class IrErrorBoundary extends React.Component {
      constructor(props) {
        super(props);
        this.state = { hasError: false };
      }
      static getDerivedStateFromError() {
        return { hasError: true };
      }
      componentDidCatch(err) {
        reportError(err, "React render error");
      }
      render() {
        return this.state.hasError ? null : this.props.children;
      }
    }
    return IrErrorBoundary;
  }

  function isReactComponentObject(val) {
    if (!val || typeof val !== "object") return false;
    var tag = val.$$typeof;
    if (typeof tag !== "symbol") return false;
    var desc = tag.description || tag.toString();
    return desc.indexOf("react.memo") !== -1 || desc.indexOf("react.forward_ref") !== -1;
  }

  function irRequire(specifier) {
    if (specifier === "react-dom/client") return wrappedClient;
    if (Object.prototype.hasOwnProperty.call(rawModules, specifier)) {
      return rawModules[specifier];
    }
    throw new Error(
      'Unsupported module import: "' +
        specifier +
        '". Only bundled React modules (react, react-dom, react-dom/client, react/jsx-runtime, react/jsx-dev-runtime) are available in this offline sandbox.'
    );
  }

  var irModule = { exports: {} };
  var irExports = irModule.exports;

  try {
    (function (require, exports, module) {
      "use strict";
${transpiledCode}
    })(irRequire, irModule.exports, irModule);
  } catch (err) {
    reportError(err, "Script execution error");
    scheduleResize();
    return;
  }

  var finalExports = irModule.exports || irExports;
  var rootEl = document.getElementById("root");
  var candidate = undefined;
  if (finalExports && typeof finalExports === "object" && "default" in finalExports && finalExports.default !== undefined) {
    candidate = finalExports.default;
  } else if (${isReactLanguage ? "true" : "false"} && finalExports && typeof finalExports === "object" && finalExports.App !== undefined) {
    candidate = finalExports.App;
  } else if (React.isValidElement(finalExports)) {
    candidate = finalExports;
  }

  if (rootEl && !mountedContainers.has(rootEl) && rootEl.childNodes.length === 0 && candidate !== undefined) {
    var element = null;
    if (React.isValidElement(candidate)) {
      element = candidate;
    } else if (
      typeof candidate === "function" &&
      (${isReactLanguage ? "true" : "false"} || (candidate.prototype && candidate.prototype.isReactComponent))
    ) {
      element = React.createElement(candidate);
    } else if (isReactComponentObject(candidate)) {
      element = React.createElement(candidate);
    }

    if (element !== null) {
      try {
        var Boundary = createErrorBoundary();
        var root = wrappedClient.createRoot(rootEl);
        root.render(React.createElement(Boundary, null, element));
      } catch (err) {
        reportError(err, "React mount error");
      }
    }
  }

  window.addEventListener("pagehide", function () {
    for (var i = 0; i < activeRoots.length; i++) {
      try { activeRoots[i].unmount(); } catch (_ignore) {}
    }
    activeRoots.length = 0;
  }, { once: true });

  scheduleResize();
  setTimeout(scheduleResize, 0);
})();`);
}

export function buildLiveScriptDocument(
  transpiledCode: string,
  isReactLanguage: boolean,
  theme: WebThemeSnapshot,
  token: string,
): string {
  const themeStyle = formatThemeCss(theme);
  const bridge = buildBridgeScriptSource(token, { blockExternalLinks: true });
  const runtime = escapeInlineScript(WEB_REACT_RUNTIME_SOURCE);
  const runner = buildScriptRunnerSource(transpiledCode, isReactLanguage);

  return [
    "<!DOCTYPE html>",
    "<html>",
    "<head>",
    cspMetaTag(LIVE_CSP),
    '<meta charset="utf-8">',
    `<style>${themeStyle}</style>`,
    `<script>${bridge}</script>`,
    "</head>",
    "<body>",
    '<div id="root"></div>',
    `<script>${runtime}</script>`,
    `<script>${runner}</script>`,
    "</body>",
    "</html>",
  ].join("");
}
