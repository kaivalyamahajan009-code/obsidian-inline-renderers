import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { after, before, describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { disposeTypesetWorkers, typeset } from "../src/typeset";
import { normalizeTikzSource } from "../src/typeset-tikz";

const TEST_DIR = path.dirname(fileURLToPath(import.meta.url));
const ASSET_DIR = path.resolve(TEST_DIR, "..", "dist");

function assertStandaloneSvg(svg: string): void {
  assert.ok(svg.startsWith("<svg"), `Expected SVG to start with <svg, got: ${svg.slice(0, 80)}`);
  assert.ok(svg.endsWith("</svg>"), `Expected SVG to end with </svg>, got: ${svg.slice(-80)}`);
  assert.ok(!/<script\b/i.test(svg), "SVG must not contain <script>");
  assert.ok(!/<foreignObject\b/i.test(svg), "SVG must not contain <foreignObject>");
  assert.ok(!/@import\s+/i.test(svg), "SVG must not contain CSS @import");
  assert.ok(!/https?:\/\/cdn\.jsdelivr\.net/i.test(svg), "SVG must not reference CDN URLs");
}

describe("typeset assetDir check", () => {
  before(() => {
    assert.ok(
      fs.existsSync(path.join(ASSET_DIR, "typeset-worker.cjs")),
      `Run "node typeset-build.mjs" before tests (missing ${path.join(ASSET_DIR, "typeset-worker.cjs")})`,
    );
  });

  after(() => {
    disposeTypesetWorkers();
  });

  it("rejects unsupported languages and empty source", async () => {
    const ac = new AbortController();
    await assert.rejects(() => typeset("latex", "\\draw (0,0);", ac.signal, ASSET_DIR), /Unsupported typeset language/);
    await assert.rejects(() => typeset("mermaid", "graph TD; A-->B;", ac.signal, ASSET_DIR), /Unsupported typeset language/);
    await assert.rejects(() => typeset("typst", "   \n\t ", ac.signal, ASSET_DIR), /empty/i);
  });

  it("honors pre-aborted AbortSignal without spawning a render", async () => {
    const ac = new AbortController();
    ac.abort();
    await assert.rejects(
      () => typeset("typst", "Hello", ac.signal, ASSET_DIR),
      (err: unknown) => err instanceof Error && err.name === "AbortError",
    );
  });

  it("normalizes bare tikzpicture, snippets with preamble, and full documentclass inputs", () => {
    const bare = normalizeTikzSource("\\begin{tikzpicture}\n\\draw (0,0) circle (1);\n\\end{tikzpicture}");
    assert.ok(bare.includes("\\begin{document}") && bare.includes("\\end{document}"));

    const withLib = normalizeTikzSource("\\usetikzlibrary{arrows.meta}\n\\begin{tikzpicture}\n\\draw[-{Stealth}] (0,0)--(1,0);\n\\end{tikzpicture}");
    assert.ok(withLib.indexOf("\\usetikzlibrary{arrows.meta}") < withLib.indexOf("\\begin{document}"));

    const full = normalizeTikzSource("\\documentclass[border=2pt]{standalone}\n\\usepackage{tikz}\n\\begin{document}\n\\begin{tikzpicture}\n\\draw (0,0)--(1,1);\n\\end{tikzpicture}\n\\end{document}");
    assert.ok(!full.includes("\\documentclass"));
    assert.ok(full.includes("\\usepackage{tikz}"));
    assert.ok(full.includes("\\begin{document}"));
  });

  it("renders Typst prose, bold, italic, mono, and math offline to standalone SVG", async () => {
    const ac = new AbortController();
    const src = `#set page(width: auto, height: auto, margin: 12pt)
= Typst *bold* _italic_ \`mono\`
$ integral_0^oo e^(-x^2) dif x = sqrt(pi) / 2 $
#rect(width: 40pt, height: 12pt, fill: rgb("#2563eb"))`;

    const svgs = await typeset("typst", src, ac.signal, ASSET_DIR);
    assert.equal(svgs.length, 1);
    assertStandaloneSvg(svgs[0]);
    assert.ok(svgs[0].includes("typst-page"), "Expected typst-page group");
    assert.ok(svgs[0].includes("#2563eb"), "Expected colored rectangle");
    assert.ok(svgs[0].includes("outline_glyph") || svgs[0].includes("<use "), "Expected rendered font glyphs");
  });

  it("splits multi-page Typst documents into one standalone SVG per page", async () => {
    const ac = new AbortController();
    const src = `#set page(width: 100pt, height: 50pt, margin: 8pt)
#rect(width: 30pt, height: 15pt, fill: blue)
#pagebreak()
#circle(radius: 12pt, fill: red)`;

    const svgs = await typeset("typst", src, ac.signal, ASSET_DIR);
    assert.equal(svgs.length, 2);
    for (const svg of svgs) {
      assertStandaloneSvg(svg);
      assert.equal((svg.match(/<g class="typst-page"/g) || []).length, 1);
      assert.ok(svg.includes('transform="translate(0, 0)"'));
    }
  });

  it("blocks filesystem and package/network reads from Typst user code", async () => {
    const ac = new AbortController();
    await assert.rejects(
      () => typeset("typst", '#read("/etc/passwd")', ac.signal, ASSET_DIR),
      /Typst compilation failed/i,
    );
    await assert.rejects(
      () => typeset("typst", '#import "@preview/example:0.1.0": *', ac.signal, ASSET_DIR),
      /Typst compilation failed/i,
    );
  });

  it("reports Typst syntax errors cleanly", async () => {
    const ac = new AbortController();
    await assert.rejects(
      () => typeset("typst", "#let x = (1 + 2", ac.signal, ASSET_DIR),
      /Typst compilation failed/i,
    );
  });

  it("renders bare TikZ picture with math labels and embeds offline BaKoMa fonts", async () => {
    const ac = new AbortController();
    const src = `\\begin{tikzpicture}
\\draw[->, blue] (0,0) -- (2,1) node[above] {$x^2 + \\Omega \\otimes y$};
\\end{tikzpicture}`;

    const svgs = await typeset("tikz", src, ac.signal, ASSET_DIR);
    assert.equal(svgs.length, 1);
    assertStandaloneSvg(svgs[0]);
    assert.ok(svgs[0].includes("data:font/ttf;base64,"), "Expected embedded BaKoMa font data URI");
    assert.ok(svgs[0].includes("cmmi10") || svgs[0].includes("cmr"), "Expected Computer Modern font");
  });

  it("renders complete standalone TikZ snippet with documentclass and usetikzlibrary", async () => {
    const ac = new AbortController();
    const src = `\\documentclass[tikz]{standalone}
\\usepackage{tikz}
\\usetikzlibrary{arrows.meta}
\\begin{document}
\\begin{tikzpicture}
\\draw[-{Stealth}] (0,0) -- (1.5,0) node[right] {$a < b > c$};
\\end{tikzpicture}
\\end{document}`;

    const svgs = await typeset("tikz", src, ac.signal, ASSET_DIR);
    assert.equal(svgs.length, 1);
    assertStandaloneSvg(svgs[0]);
  });

  it("reports TikZ compilation errors with TeX diagnostic context", async () => {
    const ac = new AbortController();
    await assert.rejects(
      () =>
        typeset(
          "tikz",
          "\\begin{tikzpicture}\\draw (0,0) \\noSuchCommand;\\end{tikzpicture}",
          ac.signal,
          ASSET_DIR,
        ),
      /TikZ compilation failed[\s\S]*Undefined control sequence/i,
    );
  });

  it("blocks path traversal via \\input in TikZ", async () => {
    const ac = new AbortController();
    await assert.rejects(
      () =>
        typeset(
          "tikz",
          "\\begin{tikzpicture}\\input{../../../../Windows/win.ini}\\end{tikzpicture}",
          ac.signal,
          ASSET_DIR,
        ),
      /TikZ compilation failed/i,
    );
  });

  it("aborts an in-flight render and recovers cleanly for subsequent renders", async () => {
    const ac = new AbortController();
    // Run a valid diagram then abort a second stuck loop.
    const warmup = await typeset(
      "tikz",
      "\\begin{tikzpicture}\\draw (0,0) circle (0.3);\\end{tikzpicture}",
      new AbortController().signal,
      ASSET_DIR,
    );
    assert.equal(warmup.length, 1);

    const loopPromise = typeset(
      "tikz",
      "\\begin{tikzpicture}\\loop\\iftrue\\repeat\\end{tikzpicture}",
      ac.signal,
      ASSET_DIR,
    );
    setTimeout(() => ac.abort(), 250);
    await assert.rejects(
      () => loopPromise,
      (err: unknown) => err instanceof Error && err.name === "AbortError",
    );

    // Worker must respawn cleanly after abort.
    const afterAbort = await typeset(
      "tikz",
      "\\begin{tikzpicture}\\draw (0,0) -- (1,1);\\end{tikzpicture}",
      new AbortController().signal,
      ASSET_DIR,
    );
    assert.equal(afterAbort.length, 1);
    assertStandaloneSvg(afterAbort[0]);
  });

  it("renders sequential calls rapidly via cached compilers", async () => {
    const ac = new AbortController();
    await typeset("typst", "= Warmup", ac.signal, ASSET_DIR);
    const t0 = Date.now();
    await typeset("typst", "= Second $x + 1$", ac.signal, ASSET_DIR);
    const elapsed = Date.now() - t0;
    assert.ok(elapsed < 5_000, `Expected warm Typst render < 5s, got ${elapsed}ms`);
  });
});
