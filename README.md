# Inline Renderers

An **Obsidian desktop plugin** that turns Markdown code blocks into equations, diagrams, sortable tables, interactive graphs and 3D models. You can also run a calculation and see its result in the same note.

[Download the plugin](https://github.com/kaivalyamahajan009-code/obsidian-inline-renderers/releases/latest/download/inline-renderers.zip) · [Renderer reference](docs/renderers.md) · [Example note](Examples.md) · [Math and documents](Math%20and%20documents.md)

![Markdown source beside Obsidian Reading view. A CSV block becomes a table and Python waits for a click on the play icon.](docs/preview.png)

The two blocks above come from the same [gradient clipping example](Examples.md). The CSV table appears as soon as you paste it. The Python calculation waits for you to press **Run**.

## Install

1. Download [inline-renderers.zip](https://github.com/kaivalyamahajan009-code/obsidian-inline-renderers/releases/latest/download/inline-renderers.zip) from the latest release.
2. Extract the entire `inline-renderers` folder into `<your vault>/.obsidian/plugins/`. Check that `inline-renderers/manifest.json` sits alongside `main.js`, `styles.css`, the fonts and the typesetting assets.
3. In Obsidian, open **Settings → Community plugins**, refresh the installed list and enable **Inline Renderers**. If Restricted Mode is on, review the plugin before enabling community plugins.

Use **Live Preview** to edit a note or **Reading view** to read it. Source mode shows the original Markdown.

## Try it in a note

Paste this whole block on a blank line. Click **Norm** to sort the rows. This example needs no external tools.

````markdown
```csv
Stage,x,y,Norm
Original,3,4,5
Clipped,0.6,0.8,1
```
````

For an interactive example, paste the next block, press the small play icon and drag the slider. JSXGraph is bundled with the plugin. It supplies a graph called `board` with axes already drawn.

````markdown
```jsxgraph
const a = board.create('slider', [[-4, 4], [2, 4], [-2, 1, 2]]);
board.create('functiongraph', [x => a.Value() * x * x]);
```
````

To try a full note, copy [Examples.md](Examples.md) or [Math and documents.md](Math%20and%20documents.md) into your vault.

## What runs when?

![Three representative paths from Markdown to output. CSV renders automatically. JSXGraph runs in a sandboxed frame after a click. Python runs in a local process after confirmation.](docs/rendering.svg)

The word after the opening backticks selects the renderer. Unknown languages stay ordinary code blocks. A static HTML block previews automatically, while HTML containing scripts or event handlers waits for **Run**.

> [!WARNING]
> Python, Julia, C, C++, SymPy, Python notebook cells and the Quarto CLI can run with your operating system permissions. Review the source in the confirmation dialog. Local programs can access files and the network.

Web code runs in a sandboxed frame. GeoGebra is a separate online embed that connects to geogebra.org when you press **Run**. Use JSXGraph for offline graphs.

## Pick a renderer

| I want to… | Block names | What I need |
| --- | --- | --- |
| Explore a dataset | `csv`, `tsv`, `json`, `jsonl`, `yaml` | Bundled |
| Write or edit equations | `latex`, `mathlive` | Bundled or built into Obsidian |
| Typeset a document, plot or circuit | `typst`, `tikz`, `pgfplots`, `circuitikz` | Node.js 20+ |
| Draw a diagram | `svg`, `mermaid`, `dot`, `excalidraw` | Bundled or built in. Excalidraw accepts exported scene JSON. |
| Explore a 3D model | `model` | WebGL and a vault path to a GLB, glTF, OBJ, PLY or STL file |
| Preview documents | `markdown`, `asciidoc`, `html` | Bundled or built in |
| Preview reStructuredText or Quarto | `rst`, `qmd` | Pandoc. Use `quarto-cli` with Quarto for a full conversion. |
| Build a web component | `html-live`, `js`, `ts`, `react`, `jsx`, `tsx`, `mdx` | Bundled React 18 and React DOM |
| Explore a function | `jsxgraph`, `geogebra` | JSXGraph works offline. GeoGebra needs internet access. |
| Run a calculation | `python`, `julia`, `c`, `cpp`, `sympy` | The matching interpreter or compiler. Install SymPy or Matplotlib in your Python environment as needed. |
| Read a Jupyter notebook | `ipynb` | Saved text and PNGs display directly. Running a Python cell starts a fresh interpreter and reruns earlier cells. |

See the [renderer reference](docs/renderers.md) for aliases, file formats, math macros, package imports and limitations.

## Working in the editor

- **Edit a block.** Use the edit icon in Live Preview. Move the cursor outside the block to see the preview again.
- **Run or stop.** Click the triangle or press **Shift+Enter** in an executable fence. The square stops an active local job.
- **Read an error.** Hover over the warning icon or click to pin the message. Press **Esc** to dismiss it.
- **Insert existing content.** Open the command palette and choose **Render selection as…**, **Embed a vault file** or **Insert a math template**.
- **Keep an edit.** Runtime results are temporary. MathLive writes LaTeX back to its original block only when you click the checkmark.

If a block stays as text, check the view mode, the closing backticks and whether another plugin owns that block name. If a local tool is missing, set its executable path under **Settings → Inline Renderers**.

## Build from source

Use Node.js 22+ and npm. Run these commands from the repository root.

```sh
npm ci
npm run check
npm run build
```

The deployable plugin is in `dist/`. Copy its entire contents into `.obsidian/plugins/inline-renderers/` in a test vault.

`npm test` rebuilds the plugin and runs the tests. For full coverage, install Python with SymPy and Matplotlib, Pandoc, Julia and C/C++ compilers. On Windows, `npm run test:desktop` launches an isolated Obsidian test vault. Set `OBSIDIAN_EXE` if Obsidian is installed outside its default location.

### Where to start in the code

[formats.ts](src/formats.ts) recognizes fences and pasted documents. [main.ts](src/main.ts) selects the renderer. [block.ts](src/block.ts) owns the controls, error display and cancellation. The [web renderer](src/web.ts), [local runtime](src/native.ts) and [typesetting process](src/typeset.ts) each handle a different execution path.
