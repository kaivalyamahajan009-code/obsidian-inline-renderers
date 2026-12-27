# Gallery

Each block below is followed by what Obsidian shows in Reading view. Copy a whole block, including the backticks, and paste it on a blank line in your note.

**Jump to:** [Math](#math) · [Diagrams](#diagrams) · [Data](#data) · [Interactive](#interactive) · [Code and notebooks](#code-and-notebooks) · [Documents](#documents)

## Math

### Numbered, aligned equations

Works right after install. Put `\\` between lines and `&` where they should line up. A `\label` adds the number.

````markdown
```latex
\label{energy}
E &= \tfrac12 m v^2 \\
  &= \tfrac12 \cdot 2 \cdot 3^2 = 9
```
````

![Two equation lines aligned at the equals sign and numbered (1)](images/gallery-latex.png)

### Typst

Needs Node.js 20 or later.

````markdown
```typst
$ integral_0^oo e^(-x^2) dif x = sqrt(pi) / 2 $
```
````

![The Gaussian integral typeset by Typst](images/gallery-typst.png)

### Function plot

Needs Node.js 20 or later.

````markdown
```pgfplots
\addplot[blue,thick,domain=-3:3,samples=100] {exp(-x^2)};
\addplot[red,thick,domain=-3:3,samples=100] {exp(-x^2/4)};
```
````

![Two bell curves on a grid](images/gallery-pgfplots.png)

### Symbolic math

Needs Python with SymPy. Press **Run** and confirm. The last line is typeset.

````markdown
```sympy
integrate(x**2 * exp(-x), x)
```
````

![The antiderivative of x squared times e to the minus x](images/gallery-sympy.png)

## Diagrams

### Circuit

Needs Node.js 20 or later.

````markdown
```circuitikz
\draw (0,0) to[V,l=$V$] (0,2) to[R,l=$R$] (3,2) to[C,l=$C$] (3,0) -- (0,0);
```
````

![A voltage source, resistor and capacitor in a loop](images/gallery-circuitikz.png)

### TikZ drawing

Needs Node.js 20 or later.

````markdown
```tikz
\begin{tikzpicture}
  \draw[->] (0,0) -- (5,0) node[right] {$x$};
  \draw[->] (0,0) -- (0,3) node[above] {$y$};
  \draw[->,very thick,teal] (0,0) -- (4,2) node[right] {$\vec v$};
  \draw[dashed] (4,0) -- (4,2) -- (0,2);
\end{tikzpicture}
```
````

![A vector on x and y axes with its components dashed](images/gallery-tikz.png)

### Graph

Works right after install. Graphviz places the boxes for you.

````markdown
```dot
digraph {
  rankdir=LR; node [shape=box, style=rounded]
  Idea -> Draft -> Review -> Publish
  Review -> Draft [label="changes", style=dashed]
}
```
````

![Four boxes from Idea to Publish with a dashed arrow back from Review to Draft](images/gallery-dot.png)

### SVG

Works right after install.

````markdown
```svg
<svg viewBox="0 0 300 90" xmlns="http://www.w3.org/2000/svg">
  <circle cx="50" cy="45" r="32" fill="#7c5cc4"/>
  <rect x="115" y="13" width="64" height="64" rx="8" fill="#0f8a75"/>
  <path d="M245 13l37 64h-74z" fill="#d9822b"/>
</svg>
```
````

![A purple circle, green square and orange triangle](images/gallery-svg.png)

## Data

### Sortable table

Works right after install. Click a heading to sort by it. Click again to reverse.

````markdown
```csv
Planet,Radius (km),Moons
Earth,6371,1
Mars,3390,2
Venus,6052,0
Mercury,2440,0
```
````

![A table of four planets](images/gallery-csv.png)

### Expandable tree

Works right after install. YAML and JSON Lines work the same way.

````markdown
```json
{"name":"sensor-7","online":true,"readings":[21.4,21.9,22.3],"location":{"room":"Lab 2","shelf":3}}
```
````

![A JSON object with the readings and location rows collapsed](images/gallery-json.png)

## Interactive

### React component

Works right after install. Press **Run**.

````markdown
```tsx
import React, { useState } from "react";
export default function App() {
  const [kg, setKg] = useState(20);
  return <label>{kg} kg = {(kg * 2.2046).toFixed(1)} lb<br/>
    <input type="range" min="0" max="100" value={kg}
      onChange={e => setKg(+e.target.value)} /></label>;
}
```
````

![A slider converting 20 kilograms to 44.1 pounds](images/gallery-tsx.png)

### Draggable graph

Works right after install, with no internet connection. Press **Run**, then drag the slider.

````markdown
```jsxgraph
const a = board.create('slider', [[-4, 4], [2, 4], [-2, 1, 2]], { name: 'a' });
board.create('functiongraph', [x => a.Value() * x * x], { strokeWidth: 3 });
```
````

![A parabola with a slider that controls its width](images/gallery-jsxgraph.png)

### 3D model

Works right after install. Put a vault path to a GLB, glTF, OBJ, PLY or STL file in the block. This one uses [gear.stl](../examples/gear.stl).

````markdown
```model
gear.stl
```
````

![A grey spur gear with a round bore](images/gallery-model.png)

## Code and notebooks

### Python with a plot

Needs Python with Matplotlib and NumPy. Press **Run** and confirm.

````markdown
```python
import numpy as np, matplotlib.pyplot as plt
x = np.linspace(0, 10, 300)
plt.figure(figsize=(7, 2.6))
plt.plot(x, np.exp(-x / 4) * np.cos(3 * x))
plt.title("Damped oscillation")
plt.show()
```
````

![A line plot of an oscillation that fades out](images/gallery-python.png)

### C++

Needs a C++ compiler such as g++. Press **Run** and confirm.

````markdown
```cpp
#include <iostream>
int main() {
  for (int n = 1; n <= 5; n++) std::cout << n << " squared is " << n * n << "\n";
}
```
````

![Five lines of program output](images/gallery-cpp.png)

### Jupyter notebook

Saved text and PNG output shows right after install. Put a vault path to an `.ipynb` file in the block, or paste the notebook JSON. Running a cell needs Python.

````markdown
```ipynb
{"nbformat":4,"nbformat_minor":5,"metadata":{"kernelspec":{"language":"python","name":"python3","display_name":"Python 3"}},"cells":[{"cell_type":"markdown","metadata":{},"source":"**Mean of three readings**"},{"cell_type":"code","metadata":{},"execution_count":1,"source":"readings = [21.4, 21.9, 22.3]\nround(sum(readings) / 3, 2)","outputs":[{"output_type":"execute_result","execution_count":1,"metadata":{},"data":{"text/plain":"21.87"}}]}]}
```
````

![A notebook heading, a code cell and its saved result 21.87](images/gallery-ipynb.png)

## Documents

### AsciiDoc

Works right after install.

````markdown
```asciidoc
= Site visit

.Before you leave
* Charge the *camera*
* Print the `floor plan`

NOTE: The gate closes at 17:00.
```
````

![A formatted heading, checklist and note](images/gallery-asciidoc.png)

### MDX

Works right after install. Press **Run** to see Markdown and React components together.

````markdown
```mdx
export const Energy = ({ m, v }) => <strong>{m * v * v / 2} J</strong>

# Kinetic energy

A 2 kg ball at 3 m/s carries <Energy m={2} v={3} />.
```
````

![A heading and a sentence ending in 9 J, calculated by a component](images/gallery-mdx.png)

---

For aliases, limits and the remaining formats, see the [renderer reference](renderers.md). For complete notes, see the [examples folder](../examples).
