# Math and documents

Paste any example into a note on a blank line. Use **Insert a math template** in the command palette to start a new plot, circuit, or symbolic calculation.

## Equations

The inline Typst expression `typ: sqrt(3^2 + 4^2) = 5` sits inside this sentence. Move the cursor into the inline code to edit it.

```latex
\label{energy}
E &= \tfrac12 m v^2 \\
  &= \tfrac12 \cdot 2 \cdot 3^2 = 9
```

Equation `eq:energy` uses the same number as the reference below.

```latex
\text{From } \eqref{energy},\quad v=\sqrt{2E/m}
```

Edit this equation visually and use the checkmark to save it.

```mathlive
\frac{1}{\sqrt{2\pi}}e^{-x^2/2}
```

Run the following cell to differentiate a Gaussian.

```sympy
diff(exp(-x**2), x)
```

## Plot and circuit

```pgfplots
\addplot[blue,thick,domain=-3:3,samples=100] {exp(-x^2)};
```

```circuitikz
\draw (0,0) to[V,l=$V$] (0,2) to[R,l=$R$] (3,2) to[C,l=$C$] (3,0) -- (0,0);
```

## Interactive graphs

Drag the slider after pressing play.

```jsxgraph
const a = board.create('slider', [[-4,4],[2,4],[-2,1,2]]);
board.create('functiongraph', [x => a.Value() * x * x]);
```

This block connects to GeoGebra only when you press play.

```geogebra
geometry
```

## Documents

```asciidoc
= Experiment

== Method
Measure the *initial velocity* three times.

* Record the mean.
* Estimate uncertainty.
```

```rst
Experiment
==========

A **repeated measurement** reduces random error.

- First reading
- Second reading
```

```mdx
export const Energy = ({m,v}) => <strong>{m*v*v/2} J</strong>

# Kinetic energy

For this example the result is <Energy m={2} v={3} />.
```

```qmd
---
title: Energy conservation
format: html
---

::: {.callout-note}
The total energy stays constant in an isolated system.
:::
```

## Drawing

You can also use **Embed a vault file** with an exported .excalidraw file.

```excalidraw
{"type":"excalidraw","version":2,"elements":[{"type":"rectangle","id":"a","x":0,"y":0,"width":140,"height":50,"strokeWidth":1,"angle":0,"strokeColor":"#147d73","backgroundColor":"transparent","fillStyle":"solid","roughness":1,"opacity":100,"seed":1,"groupIds":[],"boundElements":[]}]}
```
