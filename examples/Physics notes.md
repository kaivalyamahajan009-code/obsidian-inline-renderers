# Charging a capacitor

A 5 V supply charges a 100 µF capacitor through a 1 kΩ resistor. How long until it is nearly full?

```circuitikz
\draw (0,0) to[V,l=$5\,\mathrm{V}$] (0,2.4) to[R,l=$1\,\mathrm{k}\Omega$] (4,2.4) to[C,l=$100\,\mu\mathrm{F}$] (4,0) -- (0,0);
```

```latex
\label{charge}
\tau &= RC = 10^3 \cdot 10^{-4} = 0.1\ \text{s} \\
V(t) &= 5\left(1 - e^{-t/\tau}\right)
```

The dashed line marks one time constant, where the voltage reaches 3.16 V.

```pgfplots
\begin{axis}[width=11cm,height=6cm,grid=major,xlabel={$t$ (s)},ylabel={$V$ (V)},ymin=0,ymax=5.5,xmin=0,xmax=0.5,xtick={0,0.1,0.2,0.3,0.4,0.5}]
\addplot[blue,very thick,domain=0:0.5,samples=100] {5*(1-exp(-x/0.1))};
\addplot[red,dashed,thick] coordinates {(0.1,0) (0.1,3.16) (0,3.16)};
\end{axis}
```

Solve `eq:charge` for the time to reach 99% of the supply voltage.

```sympy
T = symbols('T', positive=True)
N(solve(Eq(1 - exp(-10*T), Rational(99, 100)), T)[0], 3)
```

The capacitor is nearly full after about 0.46 s.
