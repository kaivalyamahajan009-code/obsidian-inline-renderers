import fs from "node:fs";
import path from "node:path";
import initRenderer, {
  TypstRenderer,
} from "@myriaddreamin/typst-ts-renderer";
import initCompiler, {
  TypstCompilerBuilder,
  type TypstCompiler,
} from "@myriaddreamin/typst-ts-web-compiler";
import {
  ASSETS_DIRNAME,
  MAX_OUTPUT_SVGS,
  formatError,
  validateSvgOutput,
} from "./typeset-shared";

interface TypstCache {
  assetDir: string;
  compiler: TypstCompiler;
  renderer: TypstRenderer;
}

const MAIN_PATH = "/main.typ";
// Typst SVG parts bitmask: 1=page content, 2=glyph/clip-path defs, 4=interactive viewer CSS, 8=interactive script.
const SVG_PARTS_STATIC = 3;

let cachedTypst: TypstCache | null = null;

async function loadTypst(assetDir: string): Promise<TypstCache> {
  const resolvedAssetDir = path.resolve(assetDir);
  if (cachedTypst && cachedTypst.assetDir === resolvedAssetDir) {
    return cachedTypst;
  }

  const typstAssetDir = path.join(resolvedAssetDir, ASSETS_DIRNAME, "typst");
  const compilerWasmPath = path.join(typstAssetDir, "typst_ts_web_compiler_bg.wasm");
  const rendererWasmPath = path.join(typstAssetDir, "typst_ts_renderer_bg.wasm");
  const fontsDir = path.join(typstAssetDir, "fonts");

  for (const required of [compilerWasmPath, rendererWasmPath]) {
    if (!fs.existsSync(required)) {
      throw new Error(
        `Missing Typst asset "${required}". Run "node typeset-build.mjs" to prepare dist/ assets.`,
      );
    }
  }

  const compilerWasm = fs.readFileSync(compilerWasmPath);
  const rendererWasm = fs.readFileSync(rendererWasmPath);
  await initCompiler({ module_or_path: compilerWasm });
  await initRenderer({ module_or_path: rendererWasm });

  const builder = new TypstCompilerBuilder();
  // Deny all host filesystem and package-registry/network access from user Typst code.
  builder.set_dummy_access_model();

  if (fs.existsSync(fontsDir)) {
    const fontFiles = fs
      .readdirSync(fontsDir)
      .filter((name) => /\.(?:otf|ttf)$/i.test(name))
      .sort();
    for (const file of fontFiles) {
      const fontBytes = fs.readFileSync(path.join(fontsDir, file));
      await builder.add_raw_font(new Uint8Array(fontBytes));
    }
  }

  const compiler = await builder.build();
  const renderer = new TypstRenderer();

  cachedTypst = { assetDir: resolvedAssetDir, compiler, renderer };
  return cachedTypst;
}

function splitTypstPages(svg: string, pageSizes: Array<{ width: number; height: number }>): string[] {
  const pageTag = '<g class="typst-page"';
  const firstPageIdx = svg.indexOf(pageTag);
  if (firstPageIdx === -1) {
    return [svg];
  }

  const openRootEnd = svg.indexOf(">");
  if (openRootEnd === -1) {
    return [svg];
  }
  const sharedHeader = svg.slice(openRootEnd + 1, firstPageIdx);

  const pages: string[] = [];
  let cursor = firstPageIdx;
  while (cursor < svg.length) {
    const start = svg.indexOf(pageTag, cursor);
    if (start === -1) break;

    let depth = 0;
    let pos = start;
    let end = -1;
    while (pos < svg.length) {
      const nextOpen = svg.indexOf("<g", pos);
      const nextClose = svg.indexOf("</g>", pos);
      if (nextClose === -1) break;

      if (nextOpen !== -1 && nextOpen < nextClose) {
        const after = svg[nextOpen + 2];
        if (after === " " || after === ">" || after === "\t" || after === "\n" || after === "\r") {
          depth++;
        }
        pos = nextOpen + 2;
      } else {
        depth--;
        pos = nextClose + 4;
        if (depth === 0) {
          end = pos;
          break;
        }
      }
    }

    if (end === -1) {
      return [svg];
    }

    const idx = pages.length;
    const size = pageSizes[idx];
    const width = size ? size.width : 0;
    const height = size ? size.height : 0;
    let pageGroup = svg.slice(start, end);
    // Reset vertical stacking offset so each standalone page SVG starts at (0, 0).
    pageGroup = pageGroup.replace(
      /^(<g class="typst-page"[^>]*?)transform="translate\([^"]*\)"/,
      '$1transform="translate(0, 0)"',
    );

    const wAttr = width > 0 ? width.toFixed(3) : "";
    const hAttr = height > 0 ? height.toFixed(3) : "";
    const openSvg =
      wAttr && hAttr
        ? `<svg class="typst-doc" viewBox="0 0 ${wAttr} ${hAttr}" width="${wAttr}" height="${hAttr}" data-width="${wAttr}" data-height="${hAttr}" xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink">`
        : svg.slice(0, openRootEnd + 1);

    pages.push(`${openSvg}${sharedHeader}${pageGroup}</svg>`);
    cursor = end;
  }

  return pages.length > 0 ? pages : [svg];
}

function ensureStandaloneTypstSvg(svg: string): string {
  // Drop unused `style="overflow: visible;"` on root SVG and keep self-contained clipping inside <img>.
  return svg.replace(
    /^<svg\s+style="overflow:\s*visible;"\s+/,
    "<svg ",
  );
}

export async function renderTypst(source: string, assetDir: string, packages:Record<string,string>={}): Promise<string[]> {
  const { compiler, renderer } = await loadTypst(assetDir);

  compiler.reset();
  compiler.reset_shadow();
  for(const [name,code] of Object.entries(packages)){
    if(!/^@[a-zA-Z0-9_-]+\/[a-zA-Z0-9_-]+:\d+\.\d+\.\d+$/.test(name)||typeof code!=="string")
      throw new Error("Expected a package name like @local/example:1.0.0 and Typst source.");
    const file="/"+name.slice(1).replace(/[\/:]/g,"_")+".typ";
    compiler.add_source(file,code);
    source=source.replaceAll('"'+name+'"','"'+file+'"');
  }
  compiler.add_source(MAIN_PATH, source);

  let artifact: Uint8Array | undefined;
  try {
    const compiled = compiler.compile(MAIN_PATH, [], "vector", 1) as {
      result?: Uint8Array;
      diagnostics?: unknown[];
    };
    if (compiled?.diagnostics && compiled.diagnostics.length > 0 && !compiled.result) {
      throw new Error(`Typst compilation failed:\n${formatError(compiled.diagnostics)}`);
    }
    artifact = compiled?.result;
  } catch (err) {
    throw new Error(`Typst compilation failed:\n${formatError(err)}`);
  }

  if (!(artifact instanceof Uint8Array) || artifact.length === 0) {
    throw new Error("Typst compilation produced no vector artifact.");
  }

  const session = renderer.session_from_artifact(artifact, "vector");
  try {
    const pagesInfo = session.pages_info;
    const pageCount = pagesInfo.page_count;
    if (pageCount <= 0) {
      throw new Error("Typst compilation produced zero pages.");
    }
    if (pageCount > MAX_OUTPUT_SVGS) {
      throw new Error(
        `Typst output exceeds maximum page count (${pageCount} > ${MAX_OUTPUT_SVGS}).`,
      );
    }

    const pageSizes: Array<{ width: number; height: number }> = [];
    for (let i = 0; i < pageCount; i++) {
      const page = pagesInfo.page(i);
      try {
        pageSizes.push({ width: page.width_pt, height: page.height_pt });
      } finally {
        page.free();
      }
    }
    pagesInfo.free();

    const combined = renderer.svg_data(session, SVG_PARTS_STATIC);
    const rawPages = pageCount > 1 ? splitTypstPages(combined, pageSizes) : [combined];
    const finalized = rawPages.map(ensureStandaloneTypstSvg);
    return validateSvgOutput(finalized);
  } finally {
    session.free();
  }
}
