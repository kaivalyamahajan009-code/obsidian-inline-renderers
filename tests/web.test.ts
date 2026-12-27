import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { JSDOM, type DOMWindow } from "jsdom";
import { isActiveHtml, renderWeb } from "../src/web";
import {
  buildBridgeScriptSource,
  buildScriptRunnerSource,
} from "../src/web-document";
import {
  GRAPH_CSP,
  LIVE_CSP,
  MAX_CONSOLE_LINES,
  MESSAGE_CHANNEL,
  STATIC_CSP,
  escapeInlineScript,
  sanitizeCssText,
} from "../src/web-policy";
import { transpileWebScript } from "../src/web-transpile";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const RUNTIME_MODULE_PATH = path.resolve(
  __dirname,
  "../.generated/web-react-runtime.ts",
);

function createHostEnv(bodyClass = "theme-dark") {
  const dom = new JSDOM(
    `<!DOCTYPE html><html><head></head><body class="${bodyClass}" style="--text-normal: #e0e0e0; --interactive-accent: #7f6df2; color: rgb(224, 224, 224); font-family: Inter, sans-serif; font-size: 15px;"><div id="host"></div></body></html>`,
    { url: "https://obsidian.local/" },
  );
  const host = dom.window.document.getElementById("host") as HTMLElement;
  return { dom, win: dom.window, doc: dom.window.document, host };
}

function getIframe(host: HTMLElement): HTMLIFrameElement {
  const iframe = host.querySelector("iframe");
  assert.ok(iframe, "Expected an iframe to be mounted inside host");
  return iframe;
}

function getSrcdoc(iframe: HTMLIFrameElement): string {
  const srcdoc = iframe.getAttribute("srcdoc");
  assert.ok(srcdoc, "Expected iframe srcdoc attribute to be populated");
  return srcdoc;
}

function dispatchIframeMessage(
  win: DOMWindow,
  iframe: HTMLIFrameElement,
  data: Record<string, unknown>,
  overrides?: { origin?: string; source?: MessageEventSource | null },
) {
  const event = new win.MessageEvent("message", {
    data,
    origin: overrides?.origin ?? "null",
    source:
      overrides && "source" in overrides
        ? overrides.source
        : (iframe.contentWindow as unknown as MessageEventSource),
  });
  win.dispatchEvent(event);
}

function extractToken(srcdoc: string): string {
  const match = srcdoc.match(/"token":"([^"]+)"/);
  assert.ok(match, "Expected bridge config token in srcdoc");
  return match[1];
}

async function runInSandboxedJsdom(
  language: "js" | "ts" | "jsx" | "tsx" | "react",
  source: string,
) {
  const { WEB_REACT_RUNTIME_SOURCE } = await import(
    "../.generated/web-react-runtime"
  );
  const dom = new JSDOM(
    '<!DOCTYPE html><html><head></head><body><div id="root"></div></body></html>',
    {
      runScripts: "outside-only",
      url: "https://sandbox.invalid/",
    },
  );
  const posted: Array<Record<string, unknown>> = [];
  const fakeParent = {
    postMessage(payload: Record<string, unknown>) {
      posted.push(payload);
    },
  };
  Object.defineProperty(dom.window, "parent", {
    configurable: true,
    value: fakeParent,
  });
  // Silence stdout noise from forwarded console calls while still exercising forwarding
  const noop = () => {};
  const stubConsole = {
    log: noop,
    info: noop,
    warn: noop,
    error: noop,
    debug: noop,
    clear: noop,
  };
  Object.defineProperty(dom.window, "console", {
    configurable: true,
    writable: true,
    value: stubConsole,
  });

  const transpiled = transpileWebScript(language, source);
  const bridge = buildBridgeScriptSource("test-token", {
    blockExternalLinks: true,
  });
  const runner = buildScriptRunnerSource(
    transpiled.code,
    transpiled.isReactLanguage,
  );

  dom.window.eval(bridge);
  dom.window.eval(WEB_REACT_RUNTIME_SOURCE);
  dom.window.eval(runner);

  // Flush React 18 concurrent commit microtasks/timers
  for(let i=0;i<100 && transpiled.isReactLanguage && !dom.window.document.querySelector("#root > *")
      && !posted.some(m=>m.type==="error");i++) await new Promise(resolve=>setTimeout(resolve,20));
  await new Promise((resolve) => setTimeout(resolve, 60));

  return { dom, posted };
}

test("isActiveHtml distinguishes static markup from active HTML", () => {
  const { dom } = createHostEnv();
  const prevDOMParser = globalThis.DOMParser;
  globalThis.DOMParser = dom.window.DOMParser;
  try {
    // Static snippets
    assert.equal(isActiveHtml(""), false);
    assert.equal(isActiveHtml("<p>Hello <strong>world</strong></p>"), false);
    assert.equal(
      isActiveHtml("<style>.card { padding: 8px; }</style><div class='card'>Ok</div>"),
      false,
    );
    assert.equal(
      isActiveHtml("<!-- <script>alert(1)</script> --><div>Commented out</div>"),
      false,
    );
    assert.equal(
      isActiveHtml("<p>Literal &lt;script&gt;onclick='x()'&lt;/script&gt; text</p>"),
      false,
    );
    assert.equal(
      isActiveHtml("<pre><code>const x = 'javascript:alert(1)';</code></pre>"),
      false,
    );
    assert.equal(
      isActiveHtml("<svg viewBox='0 0 10 10'><circle cx='5' cy='5' r='4'/></svg>"),
      false,
    );

    // Active snippets
    assert.equal(isActiveHtml("<script>console.log(1)</script>"), true);
    assert.equal(isActiveHtml("<script src='https://example.com/a.js'></script>"), true);
    assert.equal(isActiveHtml("<img src=x onerror=alert(1)>"), true);
    assert.equal(isActiveHtml("<button onclick='doThing()'>Go</button>"), true);
    assert.equal(isActiveHtml("<a href='javascript:alert(1)'>Bad</a>"), true);
    assert.equal(isActiveHtml("<a href='java&#x09;script:alert(1)'>Bad</a>"), true);
    assert.equal(isActiveHtml("<a href='data:text/html,<script>1</script>'>Bad</a>"), true);
    assert.equal(isActiveHtml("<iframe src='https://example.com'></iframe>"), true);
    assert.equal(isActiveHtml("<object data='x.swf'></object>"), true);
    assert.equal(isActiveHtml("<embed src='x.pdf'>"), true);
    assert.equal(isActiveHtml("<base href='https://evil.example/'>"), true);
    assert.equal(
      isActiveHtml("<meta http-equiv='refresh' content='0;url=https://evil.example'>"),
      true,
    );
    assert.equal(
      isActiveHtml("<svg><foreignObject><div>hi</div></foreignObject></svg>"),
      true,
    );
    assert.equal(
      isActiveHtml("<svg><animate attributeName='href' to='javascript:alert(1)'/></svg>"),
      true,
    );
    assert.equal(
      isActiveHtml("<template><script>alert(1)</script></template>"),
      true,
    );
    assert.equal(isActiveHtml("<div style='width: expression(alert(1))'>x</div>"), true);
    assert.equal(isActiveHtml("<form action='https://evil.example'></form>"), true);
    assert.equal(isActiveHtml("<button formaction='https://evil.example'>x</button>"), true);
    assert.equal(isActiveHtml("<div srcdoc='<p>x</p>'></div>"), true);
  } finally {
    globalThis.DOMParser = prevDOMParser;
    dom.window.close();
  }
});

test("isActiveHtml fallback scanner works without DOMParser", () => {
  const prevDOMParser = globalThis.DOMParser;
  // @ts-expect-error simulating environment without DOMParser
  globalThis.DOMParser = undefined;
  try {
    assert.equal(isActiveHtml("<!-- <script>x</script> --><p>Safe</p>"), false);
    assert.equal(isActiveHtml("<p>&lt;script&gt;text&lt;/script&gt;</p>"), false);
    assert.equal(isActiveHtml("<script>alert(1)</script>"), true);
    assert.equal(isActiveHtml("<img src=x onerror='alert(1)'>"), true);
    assert.equal(isActiveHtml("<a href='java&#x09;script:alert(1)'>x</a>"), true);
    assert.equal(
      isActiveHtml("<svg><set attributeName='onmouseover' to='alert(1)'/></svg>"),
      true,
    );
  } finally {
    globalThis.DOMParser = prevDOMParser;
  }
});

test("renderWeb sanitizes static SVG into an opaque sandboxed iframe with responsive sizing", () => {
  const { dom, host } = createHostEnv("theme-dark");
  const controller = new AbortController();
  const errors: Error[] = [];

  try {
    const dirtySvg = `
      <svg xmlns="http://www.w3.org/2000/svg" width="400" height="200" viewBox="0 0 400 200" onload="alert(1)">
        <defs>
          <linearGradient id="grad1"><stop offset="0%" stop-color="#7f6df2"/></linearGradient>
        </defs>
        <style>
          @import url("https://evil.example/a.css");
          .box { fill: url(#grad1); background-image: url("https://evil.example/p.png"); }
        </style>
        <script>alert("xss")</script>
        <foreignObject width="10" height="10"><div>bad</div></foreignObject>
        <animate attributeName="x" from="0" to="10" dur="1s"/>
        <a href="https://evil.example"><rect class="box" width="400" height="200"/></a>
        <rect class="box" width="100" height="50"/>
        <image href="https://evil.example/track.png" width="10" height="10"/>
      </svg>
    `;

    renderWeb(host, "svg", dirtySvg, controller.signal, (err) => errors.push(err));

    assert.equal(errors.length, 0);
    // No untrusted SVG inserted directly into parent host
    assert.equal(host.querySelector("svg"), null);

    const iframe = getIframe(host);
    assert.equal(iframe.getAttribute("sandbox"), "");
    assert.equal(iframe.getAttribute("referrerpolicy"), "no-referrer");
    assert.equal(iframe.style.maxWidth, "400px");
    assert.equal(iframe.style.aspectRatio, "400 / 200");
    assert.equal(iframe.style.colorScheme, "dark");

    const srcdoc = getSrcdoc(iframe);
    assert.ok(srcdoc.includes(STATIC_CSP.replace(/"/g, "&quot;")));
    assert.ok(srcdoc.includes("script-src 'none'"));
    assert.ok(srcdoc.includes("url(#grad1)"));
    assert.ok(!/evil\.example/i.test(srcdoc));
    assert.ok(!/<script/i.test(srcdoc));
    assert.ok(!/onload=/i.test(srcdoc));
    assert.ok(!/<foreignObject/i.test(srcdoc));
    assert.ok(!/<animate/i.test(srcdoc));
    assert.ok(!/@import/i.test(srcdoc));
    assert.ok(srcdoc.includes("color-scheme: dark;"));
    assert.ok(srcdoc.includes("--interactive-accent: #7f6df2;"));
  } finally {
    controller.abort();
    dom.window.close();
  }
});

test("renderWeb sanitizes static HTML and never executes scripts even when active HTML is passed as html", () => {
  const { dom, host } = createHostEnv("theme-light");
  const controller = new AbortController();
  const errors: Error[] = [];

  try {
    const dirtyHtml = `
      <!DOCTYPE html>
      <html>
        <head>
          <style>
            @import url("https://evil.example/font.css");
            .card { color: var(--text-normal); background: url("https://evil.example/bg.png"); }
          </style>
          <meta http-equiv="refresh" content="0;url=https://evil.example">
          <base href="https://evil.example/">
        </head>
        <body>
          <div class="card" onclick="alert(1)">Hello</div>
          <script>window.__hacked = true;</script>
          <img src="https://evil.example/pixel.png" onerror="alert(2)">
          <img src="data:image/png;base64,iVBORw0KGgo=" alt="ok">
          <a href="https://evil.example/out">External</a>
          <a href="#section">Internal</a>
          <iframe src="https://evil.example/frame"></iframe>
        </body>
      </html>
    `;

    renderWeb(host, "html", dirtyHtml, controller.signal, (err) => errors.push(err));

    assert.equal(errors.length, 0);
    assert.equal(host.querySelector(".card"), null);

    const iframe = getIframe(host);
    assert.equal(iframe.getAttribute("sandbox"), "");
    assert.equal(iframe.style.colorScheme, "light");

    const srcdoc = getSrcdoc(iframe);
    assert.ok(srcdoc.includes("script-src 'none'"));
    assert.ok(srcdoc.includes(".card"));
    assert.ok(srcdoc.includes("Hello"));
    assert.ok(srcdoc.includes('src="data:image/png;base64,iVBORw0KGgo="'));
    assert.ok(srcdoc.includes('href="#section"'));
    assert.ok(!/<script/i.test(srcdoc));
    assert.ok(!/onclick=/i.test(srcdoc));
    assert.ok(!/onerror=/i.test(srcdoc));
    assert.ok(!/<iframe/i.test(srcdoc));
    assert.ok(!/<meta[^>]+refresh/i.test(srcdoc));
    assert.ok(!/<base/i.test(srcdoc));
    assert.ok(!/evil\.example/i.test(srcdoc));
    assert.ok(!/@import/i.test(srcdoc));
  } finally {
    controller.abort();
    dom.window.close();
  }
});

test("renderWeb handles static HTML fragments with leading style tags", () => {
  const { dom, host } = createHostEnv();
  const controller = new AbortController();
  const errors: Error[] = [];
  try {
    renderWeb(
      host,
      "html",
      `<style>.pill { padding: 4px; }</style><span class="pill">Badge</span>`,
      controller.signal,
      (err) => errors.push(err),
    );
    assert.equal(errors.length, 0);
    const srcdoc = getSrcdoc(getIframe(host));
    assert.ok(srcdoc.includes(".pill { padding: 4px; }"));
    assert.ok(srcdoc.includes("Badge"));
  } finally {
    controller.abort();
    dom.window.close();
  }
});

test("renderWeb configures html-live with opaque allow-scripts sandbox and preserves doctype and inline JS/CSS", () => {
  const { dom, host } = createHostEnv("theme-dark");
  const controller = new AbortController();
  const errors: Error[] = [];
  try {
    const liveHtml = `<!DOCTYPE html><html lang="en"><head><style>.n { color: cyan; }</style></head><body><div class="n" id="out"></div><script>document.getElementById("out").textContent = "live";</script></body></html>`;
    renderWeb(host, "html-live", liveHtml, controller.signal, (err) => errors.push(err));

    assert.equal(errors.length, 0);
    const iframe = getIframe(host);
    assert.equal(iframe.getAttribute("sandbox"), "allow-scripts");
    assert.ok(!iframe.getAttribute("sandbox")?.includes("allow-same-origin"));

    const srcdoc = getSrcdoc(iframe);
    assert.ok(srcdoc.startsWith("<!DOCTYPE html>"));
    assert.ok(srcdoc.includes(LIVE_CSP));
    assert.ok(!LIVE_CSP.includes("unsafe-eval"));
    assert.ok(srcdoc.includes('.n { color: cyan; }'));
    assert.ok(srcdoc.includes('document.getElementById("out").textContent = "live";'));
  } finally {
    controller.abort();
    dom.window.close();
  }
});

test("only an explicit graph policy permits eval, and it stays offline", () => {
  assert.ok(GRAPH_CSP.includes("'unsafe-eval'"));
  assert.ok(GRAPH_CSP.includes("connect-src 'none'"));
  const { dom, host } = createHostEnv();
  const controller = new AbortController();
  try {
    renderWeb(host, "html-live", "<p>Graph</p>", controller.signal, () => {}, GRAPH_CSP);
    const iframe = getIframe(host);
    assert.equal(iframe.getAttribute("sandbox"), "allow-scripts");
    assert.ok(getSrcdoc(iframe).includes(GRAPH_CSP));
  } finally {
    controller.abort();
    dom.window.close();
  }
});

test("renderWeb does not inject live head inside script strings containing <head>", () => {
  const { dom, host } = createHostEnv();
  const controller = new AbortController();
  const errors: Error[] = [];
  try {
    const snippet = `<script>const tpl = "<head><title>x</title></head>"; console.log(tpl);</script>`;
    renderWeb(host, "html-live", snippet, controller.signal, (err) => errors.push(err));
    assert.equal(errors.length, 0);
    const srcdoc = getSrcdoc(getIframe(host));
    assert.ok(srcdoc.includes('const tpl = "<head><title>x</title></head>";'));
    assert.ok(srcdoc.startsWith("<!DOCTYPE html><html><head><meta http-equiv=\"Content-Security-Policy\""));
  } finally {
    controller.abort();
    dom.window.close();
  }
});

test("renderWeb validates postMessage origin, source, and token and renders console without UI labels", () => {
  const { dom, win, host } = createHostEnv();
  const controller = new AbortController();
  const errors: Error[] = [];

  try {
    renderWeb(host, "js", `console.log("hi");`, controller.signal, (err) =>
      errors.push(err),
    );
    const iframe = getIframe(host);
    const token = extractToken(getSrcdoc(iframe));

    // Spoofed origin
    dispatchIframeMessage(
      win,
      iframe,
      { channel: MESSAGE_CHANNEL, token, type: "console", level: "log", text: "bad-origin" },
      { origin: "https://evil.example" },
    );
    // Spoofed source
    dispatchIframeMessage(
      win,
      iframe,
      { channel: MESSAGE_CHANNEL, token, type: "console", level: "log", text: "bad-source" },
      { source: win as unknown as MessageEventSource },
    );
    // Wrong token
    dispatchIframeMessage(win, iframe, {
      channel: MESSAGE_CHANNEL,
      token: "wrong-token",
      type: "console",
      level: "log",
      text: "bad-token",
    });

    assert.equal(host.querySelector(".ir-web-console"), null);

    // Valid resize
    dispatchIframeMessage(win, iframe, {
      channel: MESSAGE_CHANNEL,
      token,
      type: "resize",
      height: 312.4,
    });
    assert.equal(iframe.style.height, "313px");

    // Valid console message containing HTML — must use textContent only
    dispatchIframeMessage(win, iframe, {
      channel: MESSAGE_CHANNEL,
      token,
      type: "console",
      level: "warn",
      text: "<img src=x onerror=alert(1)>",
    });
    const consoleEl = host.querySelector(".ir-web-console");
    assert.ok(consoleEl);
    assert.equal(consoleEl.querySelector("img"), null);
    assert.equal(consoleEl.textContent, "<img src=x onerror=alert(1)>");
    assert.equal(
      consoleEl.firstElementChild?.getAttribute("data-level"),
      "warn",
    );

    // Valid error message forwarded to onError only
    dispatchIframeMessage(win, iframe, {
      channel: MESSAGE_CHANNEL,
      token,
      type: "error",
      name: "TypeError",
      message: "boom",
      stack: "TypeError: boom",
    });
    assert.equal(errors.length, 1);
    assert.equal(errors[0].name, "TypeError");
    assert.equal(errors[0].message, "boom");

    // Console cap
    for (let i = 0; i < MAX_CONSOLE_LINES + 10; i++) {
      dispatchIframeMessage(win, iframe, {
        channel: MESSAGE_CHANNEL,
        token,
        type: "console",
        level: "log",
        text: `line-${i}`,
      });
    }
    assert.equal(consoleEl.childElementCount, MAX_CONSOLE_LINES);

    // console-clear removes output container
    dispatchIframeMessage(win, iframe, {
      channel: MESSAGE_CHANNEL,
      token,
      type: "console-clear",
    });
    assert.equal(host.querySelector(".ir-web-console"), null);
  } finally {
    controller.abort();
    dom.window.close();
  }
});

test("renderWeb reports compile errors and unsupported languages via onError without mounting an iframe", () => {
  const { dom, host } = createHostEnv();
  const controller = new AbortController();
  const errors: Error[] = [];

  try {
    renderWeb(host, "unknown-lang", "x", controller.signal, (err) => errors.push(err));
    assert.equal(errors.length, 1);
    assert.match(errors[0].message, /Unsupported web language/);
    assert.equal(host.querySelector("iframe"), null);

    renderWeb(host, "tsx", "export default function Broken( {", controller.signal, (err) =>
      errors.push(err),
    );
    assert.equal(errors.length, 2);
    assert.equal(host.querySelector("iframe"), null);
  } finally {
    controller.abort();
    dom.window.close();
  }
});

test("renderWeb respects pre-aborted signal and cleans up everything on abort", () => {
  const { dom, win, host } = createHostEnv();
  const preAborted = new AbortController();
  preAborted.abort();
  const errors: Error[] = [];

  renderWeb(host, "html", "<p>no</p>", preAborted.signal, (err) => errors.push(err));
  assert.equal(host.childElementCount, 0);
  assert.equal(errors.length, 0);

  const controller = new AbortController();
  renderWeb(host, "js", "console.log(1)", controller.signal, (err) => errors.push(err));
  const iframe = getIframe(host);
  const token = extractToken(getSrcdoc(iframe));
  const fakeWindow = iframe.contentWindow as unknown as MessageEventSource;

  controller.abort();
  assert.equal(host.childElementCount, 0);
  assert.equal(iframe.hasAttribute("srcdoc"), false);

  // Late messages after abort must not invoke onError or mutate DOM
  dispatchIframeMessage(
    win,
    iframe,
    { channel: MESSAGE_CHANNEL, token, type: "error", name: "Error", message: "late" },
    { source: fakeWindow },
  );
  assert.equal(errors.length, 0);
  assert.equal(host.childElementCount, 0);

  dom.window.close();
});

test("transpileWebScript handles ts angle-bracket assertions, jsx automatic runtime, and script breakout escaping", () => {
  const ts = transpileWebScript("ts", "const x = <string>(\"ok\" as unknown); export { x };");
  assert.equal(ts.isReactLanguage, false);
  assert.ok(ts.code.includes("exports.x = x"));

  const jsx = transpileWebScript("jsx", "export default function A() { return <p>hi</p>; }");
  assert.equal(jsx.isReactLanguage, true);
  assert.ok(jsx.code.includes("react/jsx-runtime"));

  const escaped = escapeInlineScript('const s = "</SCRIPT><!--x-->";');
  assert.ok(!/<\/script>/i.test(escaped));
  assert.ok(!/<!--/.test(escaped));

  const scrubbed = sanitizeCssText(
    "/* c */ .a { background: u/*x*/rl(https://evil.example/x.png); fill: url(#g); width: expression(1); }",
    { allowFragmentUrl: true, allowDataFont: false },
  );
  assert.ok(!/evil\.example/i.test(scrubbed));
  assert.ok(!/expression\s*\(/i.test(scrubbed));
  assert.ok(scrubbed.includes("url(#g)"));
});

test("end-to-end bundled React runtime supports hooks, imports, console capture, error boundary, and module errors", async (t) => {
  if (!fs.existsSync(RUNTIME_MODULE_PATH)) {
    t.skip("Run `node web-build.mjs` first to generate .generated/web-react-runtime.ts");
    return;
  }

  // 1. Default exported React component with hooks and named import
  {
    const { dom, posted } = await runInSandboxedJsdom(
      "tsx",
      `
      import { useState, useEffect } from "react";
      export default function Counter() {
        const [count, setCount] = useState<number>(1);
        useEffect(() => {
          console.log("effect", count, { circular: undefined });
        }, [count]);
        return <button id="btn" onClick={() => setCount((c) => c + 1)}>Count: {count}</button>;
      }
      `,
    );
    try {
      const btn = dom.window.document.getElementById("btn");
      assert.ok(btn);
      assert.equal(btn.textContent, "Count: 1");
      btn.click();
      for(let i=0;i<100 && !posted.some(m=>String(m.text).includes("effect 2"));i++)
        await new Promise(resolve=>setTimeout(resolve,20));
      assert.equal(btn.textContent, "Count: 2");
      assert.ok(
        posted.some((m) => m.type === "console" && m.level === "log" && String(m.text).includes("effect 2")),
      );
      assert.equal(posted.filter((m) => m.type === "error").length, 0);
    } finally {
      dom.window.close();
    }
  }

  // 2. Named export App + React default import + createRoot manual mount does not double-mount
  {
    const { dom, posted } = await runInSandboxedJsdom(
      "react",
      `
      import React from "react";
      import { createRoot } from "react-dom/client";
      export function App() {
        return <div id="manual">{React.version}</div>;
      }
      createRoot(document.getElementById("root")!).render(<App />);
      `,
    );
    try {
      const el = dom.window.document.getElementById("manual");
      assert.ok(el);
      assert.ok(el.textContent?.startsWith("18."));
      assert.equal(posted.filter((m) => m.type === "error").length, 0);
    } finally {
      dom.window.close();
    }
  }

  // 3. Circular object logging and console.clear
  {
    const { dom, posted } = await runInSandboxedJsdom(
      "js",
      `
      const a = { name: "node" };
      a.self = a;
      console.log("circ", a);
      console.warn("warn-msg");
      console.error("err-msg");
      `,
    );
    try {
      assert.ok(
        posted.some(
          (m) =>
            m.type === "console" &&
            m.level === "log" &&
            String(m.text).includes("[Circular]"),
        ),
      );
      assert.ok(posted.some((m) => m.type === "console" && m.level === "warn" && m.text === "warn-msg"));
      assert.ok(posted.some((m) => m.type === "console" && m.level === "error" && m.text === "err-msg"));
      assert.equal(posted.filter((m) => m.type === "error").length, 0);
    } finally {
      dom.window.close();
    }
  }

  // 4. React render error caught by ErrorBoundary and forwarded to onError
  {
    const { dom, posted } = await runInSandboxedJsdom(
      "jsx",
      `
      export default function Boom() {
        throw new Error("render-crash");
      }
      `,
    );
    try {
      const errMsg = posted.find((m) => m.type === "error");
      assert.ok(errMsg, "Expected render error message");
      assert.match(String(errMsg.message), /render-crash/);
    } finally {
      dom.window.close();
    }
  }

  // 5. Unsupported import reported as error
  {
    const { dom, posted } = await runInSandboxedJsdom(
      "js",
      `import foo from "lodash"; console.log(foo);`,
    );
    try {
      const errMsg = posted.find((m) => m.type === "error");
      assert.ok(errMsg, "Expected unsupported import error");
      assert.match(String(errMsg.message), /Unsupported module import.*lodash/);
    } finally {
      dom.window.close();
    }
  }
});
