# Gradient clipping

What happens to a gradient of length **5** when the maximum norm is **1**? The update keeps its direction and shrinks to one fifth of its original length.

```typst
$ g' = ((3, 4)) / sqrt(3^2 + 4^2) = (0.6, 0.8) $
```

## Check the numbers

```csv
Stage,x,y,Norm
Original,3,4,5
Clipped,0.6,0.8,1
```

```python
from math import hypot
x, y = 3, 4
scale = min(1, 1 / hypot(x, y))
print((round(x * scale, 2), round(y * scale, 2)))
```

## One scale factor for every component

```svg
<svg viewBox="0 0 360 110" xmlns="http://www.w3.org/2000/svg">
  <path d="M30 85H330 M30 85V12" stroke="#a0a0a0" fill="none"/>
  <path d="M30 85L270 20" stroke="#8470c8" stroke-width="3"/>
  <path d="M30 85L78 72" stroke="#239987" stroke-width="5"/>
  <text x="274" y="23" fill="#8470c8">5</text>
  <text x="75" y="63" fill="#239987">1</text>
</svg>
```

```latex
\hat{g} = g \cdot \min\left(1, \frac{1}{\lVert g\rVert_2}\right)
```

```tikz
\begin{tikzpicture}
  \draw[->] (0,0) -- (5,0);
  \draw[->,thick] (0,0) -- (4,2) node[right] {$g$};
  \draw[->,very thick,teal] (0,0) -- (0.8,0.4) node[above] {$g'$};
\end{tikzpicture}
```

```mermaid
flowchart LR
  A["(3, 4)"] --> B["Divide by 5"] --> C["(0.6, 0.8)"]
```

```dot
digraph { rankdir=LR; gradient -> norm -> scale -> update; }
```

## Vary the threshold

```html
<strong>Norm after clipping</strong> <meter min="0" max="5" value="1">1</meter>
```

```html-live
<label>Maximum norm <input type="range" min="0" max="5" step="0.1" value="1" oninput="this.nextElementSibling.value=this.value"><output>1</output></label>
```

```tsx
import React, { useState } from "react";
export default function App() {
  const [n, setN] = useState(1);
  return <label>Max norm <input type="range" min="0" max="5" value={n}
    step=".1" onChange={e => setN(+e.target.value)} /> {n.toFixed(1)}</label>;
}
```

## Inspect the configuration

```json
{"optimizer":{"type":"AdamW","clip_norm":1.0},"gradient":[3,4]}
```

```yaml
optimizer:
  type: AdamW
  clip_norm: 1
```

## Compare runtimes

```cpp
#include <iostream>
#include <cmath>
int main() { std::cout << std::hypot(3, 4); }
```

```julia
println(hypot(3, 4))
```

```ipynb
{"nbformat":4,"nbformat_minor":5,"metadata":{"kernelspec":{"language":"python","name":"python3","display_name":"Python 3"}},"cells":[{"cell_type":"code","metadata":{},"execution_count":null,"outputs":[],"source":"x, y = 3, 4"},{"cell_type":"code","metadata":{},"execution_count":null,"outputs":[],"source":"(x*x + y*y)**0.5"}]}
```
| Category | Formats |
| --- | --- |
| Documents | Markdown, HTML, SVG |
| Mathematics | Typst, LaTeX, TikZ |
| Diagrams | Mermaid, Graphviz |
| Data | CSV, TSV, JSON, JSONL, YAML |
| Interactive | JavaScript, TypeScript, React, JSX, TSX |
| Execution | Python, C, C++, Julia |
| Notebooks | Jupyter |
| 3D | GLB, glTF, OBJ, STL, PLY |


doc:
AsciiDoc
reStructuredText
mdx
quarto
Excalidraw
geogebra or desmos whatver you feel better
[JSXGraph
sympy
mathlive
