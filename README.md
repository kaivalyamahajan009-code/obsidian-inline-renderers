# Inline Renderers

An **Obsidian desktop plugin** that turns Markdown code blocks into equations, diagrams, sortable tables, interactive graphs and 3D models. You can also run a calculation and see its result in the same note.

[Download the plugin](https://github.com/kaivalyamahajan009-code/obsidian-inline-renderers/releases/latest/download/inline-renderers.zip) · [Gallery](docs/gallery.md) · [Example notes](examples) · [Renderer reference](docs/renderers.md)

![The same physics note twice. Obsidian on its own shows the circuit, equation and plot as code. With the plugin they appear as a circuit diagram, numbered equations and a graph.](docs/images/before-after.png)

Both sides are the same file, [Physics notes.md](examples/Physics%20notes.md). Your notes stay plain Markdown, so they still open anywhere.

**Contents:** [Why use it](#why-use-it) · [What you can make](#what-you-can-make) · [Install](#install) · [Try it](#try-it-in-a-note) · [What you need](#what-you-need) · [Safety](#what-runs-when) · [Pick a renderer](#pick-a-renderer) · [Troubleshooting](#troubleshooting)

## Why use it

![Five separate apps that each export a picture into a note, compared with one note that holds both the source and the result.](docs/images/one-note.svg)

A pasted screenshot goes stale as soon as the numbers change. Here the text that makes the figure lives in the note, so you can edit it, search it and keep it in version control.

## What you can make

Each picture is a real note from the [examples folder](examples), captured in Obsidian. Copy one into your vault to try it.

### Study notes with circuits, equations and plots

For physics, maths and engineering courses. Equations are numbered, and you can refer to them in your text. SymPy solves the last step. [Open the note](examples/Physics%20notes.md)

<img src="docs/images/note-physics-notes.png" width="620" alt="A note about charging a capacitor with a circuit, two aligned equations, a voltage curve and the solved time 0.461">

### Lessons people can play with

For teachers and visual learners. Drag the point and the tangent and slope follow. It works offline. [Open the note](examples/Lesson.md)

<img src="docs/images/drag-tangent.gif" width="620" alt="A point dragged along a parabola while its tangent line and slope value update">

### Lab logs that do the analysis

For researchers and students. Readings, code and the fitted plot stay together, so you can see how you got the number. [Open the note](examples/Experiment%20log.md)

<img src="docs/images/note-experiment-log.png" width="620" alt="A pendulum experiment with a table of readings, a fitted line and an estimate of g">

### Design docs with a working prototype

For developers and designers. Sketch the architecture, show a sample response and try the form without leaving the note. [Open the note](examples/Design%20doc.md)

<img src="docs/images/note-design-doc.png" width="620" alt="A link shortener design with a request diagram, an expandable JSON response and a working form">

### Part reviews in 3D

For makers and engineers. Turn an STL, OBJ, PLY, glTF or GLB file beside its dimensions. [Open the note](examples/3D%20part.md)

<img src="docs/images/orbit-gear.gif" width="620" alt="A spur gear turning as it is dragged">

**[See all 18 blocks in the gallery](docs/gallery.md)**, each with the text to copy and a picture of the result.

<details>
<summary>What it looks like in a dark theme</summary>

![The physics note in a dark theme, with the circuit and plot recoloured to match](docs/images/dark-theme.png)

</details>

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

![A parabola with a slider above it that controls its width.](docs/images/gallery-jsxgraph.png)

> [!NOTE]
> JSXGraph curves do not draw in version 0.2.0. The fix is on `main` and will be in the next release. Until then, [build from source](#build-from-source) to use this block.

To try a full note, copy any file from [examples](examples), [Examples.md](Examples.md) or [Math and documents.md](Math%20and%20documents.md) into your vault.

## What you need

Most blocks work as soon as you enable the plugin. Install another tool only if you want the blocks that use it.

![Tables, equations, diagrams, interactive blocks, 3D models and saved notebooks need nothing extra. Typst, TikZ, PGFPlots and CircuiTikZ need Node.js. Python, C, Julia, Pandoc and Quarto blocks need the matching tool. GeoGebra needs internet.](docs/images/what-you-need.svg)

## What runs when?

![Three representative paths from Markdown to output. CSV renders automatically. JSXGraph runs in a sandboxed frame after a click. Python runs in a local process after confirmation.](docs/rendering.svg)

The word after the opening backticks selects the renderer. Unknown languages stay ordinary code blocks. A static HTML block previews automatically, while HTML containing scripts or event handlers waits for **Run**.

Local code always takes three steps, so opening a note never runs it.

![Press play, check the code in the confirmation dialog, then see the printed value and plot in the note.](docs/images/run-steps.png)

![Previews read only the vault files you name and do not use the network. Web blocks run in a sandbox with no file access and fetch blocked. Local code has the same access as your account.](docs/images/what-code-can-reach.svg)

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

## Troubleshooting

| What you see | What to do |
| --- | --- |
| The block stays as plain text | Switch from Source mode to Live Preview or Reading view. Check that the closing backticks are there. |
| A different plugin draws the block | Use another name for it, such as `python-live` or `mermaid-live`. See the [aliases](docs/renderers.md). |
| A red warning icon | Hover over it to read the message, or click to keep it open. The picture below shows one. |
| A tool is missing | Install it, then set its path under **Settings → Inline Renderers** if it still isn't found. |
| The first run is slow | The first Python, C++ or TikZ block can take much longer than later ones. If it times out, run it again. |

![A JSON block with a typing mistake. The message shows the unexpected character.](docs/images/error.png)

## Questions

**Does it change my notes?** No. Results are drawn on top of the text and are not saved. The exceptions are actions you take yourself: saving a MathLive equation, using an insert command, or pasting a complete SVG, HTML, TikZ or Jupyter document, which gets wrapped in a block. You can turn that last one off in settings.

**What if I remove the plugin?** Your notes stay readable. The blocks go back to being ordinary code blocks, as in the left half of the first picture.

**Does it work on a phone or tablet?** No. It is for Obsidian on desktop only.

**Does it work offline?** Yes, except GeoGebra and any local code that uses the network.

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
