# What does a derivative measure?

Press play, then drag the point along the curve. The dashed line is the tangent. Watch its slope change sign at the bottom of the curve.

```jsxgraph
const f = x => x * x / 4 - 1;
const curve = board.create('functiongraph', [f], { strokeWidth: 3 });
const p = board.create('glider', [-3, f(-3), curve], { name: 'drag me', size: 5 });
board.create('tangent', [p], { dash: 2, strokeColor: '#c2410c' });
board.create('text', [-4.6, 3.4, () => 'slope = ' + (p.X() / 2).toFixed(2)], { fontSize: 18 });
```

The slope at any point is

```latex
f(x) = \frac{x^2}{4} - 1 \quad\Rightarrow\quad f'(x) = \frac{x}{2}
```

**Question.** Where is the slope exactly 1? Drag the point to check your answer.
