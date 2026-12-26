# Renderer reference

| Fence | Behavior |
| --- | --- |
| `asciidoc`, `adoc` | Bundled Asciidoctor in secure mode |
| `rst`, `restructuredtext` | Pandoc reStructuredText in sandbox mode |
| `quarto`, `qmd` | Pandoc preview of Markdown, document title, callouts and code listings. No execution, project configuration or filters. |
| `quarto-cli` | Full local Quarto CLI after confirmation, with --no-execute and sanitized HTML output. Only use trusted documents because filters can still run. |
| `mdx` | Compile MDX and run the result in the React sandbox with the play button. Use local components or bundled React imports. |
| `excalidraw` | Static preview of exported JSON scenes including embedded raster images. Compressed Markdown vault files require the separate Excalidraw plugin. |
| `geogebra` | Press play to open the online calculator. Use graphing, geometry, classic, cas, 3d or a public material ID. |
| `jsxgraph`, `jxg` | Offline JavaScript graph with a preconfigured board. Press play to run. |
| `sympy` | Confirm Python execution to typeset the last expression. Predefined symbols are x, y, z, t, a, b, c and n. |
| `mathlive` | Edit a formula visually and click the checkmark to save the LaTeX inside its original note block. |
| `pgfplots`, `circuitikz` | Plot or circuit commands with a built-in wrapper. Use the math template command for examples. |
| `markdown`, `md` | Obsidian Markdown, including callouts and math |
| `svg`, `html` | Sanitized static preview. HTML with scripts or event handlers waits for Run. |
| `latex`, `tex`, `math` | Display equations using Obsidian MathJax. Use dollar delimiters for ordinary inline math. Full TeX documents are outside this renderer's scope. |
| `typst`, `typ` | Local Typst compiler with bundled fonts. Snippets fit their content, explicit page layouts are respected. The compiler has no access to host files, remote packages or system fonts. See Math shortcuts for local modules. |
| `tikz` | TikZ pictures and supported package preambles, including PGFPlots, through an offline single-page TeX engine. |
| `mermaid`, `mermaid-live` | Existing Mermaid blocks keep the core renderer. New standalone pastes use mermaid-live for plugin error handling. |
| `dot`, `graphviz` | Local Graphviz graphs |
| `csv`, `tsv` | First row as column names. Click a heading to sort. |
| `json`, `jsonl`, `yaml`, `yml` | Expandable data trees |
| `html-live`, `js`, `ts` | Explicit Run in a sandboxed frame with console output |
| `react`, `jsx`, `tsx` | Bundled React 18. Export a default component or named App. Only React and React DOM modules are bundled. |
| `python`, `py`, `python-live` | Local Python, text and Matplotlib plots |
| `c`, `cpp`, `julia` | Local native code with text output. For C++ type cpp. Pasting a complete c++ fence on a blank line normalizes its name. |
| `ipynb`, `jupyter` | Notebook v4 JSON or a vault path. Preview Markdown, code, saved text and PNG outputs. The play button on a Python cell reruns all code through that cell in a fresh interpreter and shows the last result. IPython magics, rich widgets and persistent kernels are unsupported. |
| `model`, `glb`, `gltf`, `obj`, `ply`, `stl` | Put a vault path in the block. Drag to orbit and scroll to zoom. Use self-contained glTF or GLB files with embedded assets. Requires WebGL. |

For example, put a model at **assets/part.stl** inside the vault and insert

```model
assets/part.stl
```

## Math shortcuts

See [Math and documents.md](../Math%20and%20documents.md) for complete examples. Enter inline code such as `typ: sqrt(2)` for an inline Typst expression. Put `\label{energy}` inside a latex fence. The plugin numbers labelled fences in note order. Refer to it with inline code `eq:energy` or with `\eqref{energy}` in a latex fence. Use a unique label per equation block. Multiple rows separated by `\\` are aligned automatically.

The **Insert a math template** command supplies editable snippets. Under **Settings → Inline Renderers**, set a Typst preamble, TikZ commands and styles, or MathJax macros. Reopen the note to refresh existing blocks. The last 32 small compilations are cached in memory. Typst packages are offline single-file modules. For example, put the following JSON in **Typst packages**.

```json
{"@local/tools:1.0.0":"#let twice(x) = x * 2"}
```

Then use `#import "@local/tools:1.0.0": twice` and `#twice(5)` in a Typst block. This does not download remote packages.

## Runtime requirements and trust

Use Pandoc for RST and QMD previews, Quarto for the optional full CLI renderer, and SymPy in the selected Python environment. The Windows build also detects Pandoc in %LOCALAPPDATA%/InlineRenderers. The plugin ZIP excludes these external executables. GeoGebra contacts geogebra.org after you click Run and may be blocked by an offline or restricted network.

Typst and TikZ use a local Node.js 20+ executable to host the bundled WebAssembly compilers. Python, Julia, C and C++ use installed runtimes or toolchains. Set executable paths under **Settings → Inline Renderers** if discovery fails. Install Matplotlib in the interpreter you select for plots.

Local programs run **with your OS account's permissions** after you confirm the source. They can modify files and access the network. The temporary working directory, output caps and time limits do not sandbox them. Review code before running it. The plugin never auto-runs Python, Julia, C, C++, notebook cells or web scripts on paste. Live web previews run in a separate opaque-origin iframe with a restrictive content policy. Do not execute untrusted scripts. Other community plugins may independently handle Markdown, including nested blocks.

Runtime output is transient. The plugin does not save code results in your notes or update notebook files. An existing plugin may already own a fence name. Use a different alias or disable the conflicting processor.
