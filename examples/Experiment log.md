# Pendulum experiment

Goal: estimate *g* from the period of a pendulum at five lengths. The readings below are sample data for this example.

## Readings

```csv
Length (m),Period (s),Swings timed
0.20,0.90,20
0.40,1.27,20
0.60,1.55,20
0.80,1.80,10
1.00,2.00,10
```

## Fit

For small swings, $T^2 = \frac{4\pi^2}{g}L$. The slope of $T^2$ against $L$ gives *g*.

```python
import numpy as np
import matplotlib.pyplot as plt

L = np.array([0.20, 0.40, 0.60, 0.80, 1.00])
T = np.array([0.90, 1.27, 1.55, 1.80, 2.00])
slope, offset = np.polyfit(L, T**2, 1)
print(f"g = {4 * np.pi**2 / slope:.2f} m/s²")

plt.figure(figsize=(7, 3.4))
plt.plot(L, T**2, "o", label="readings")
plt.plot(L, slope * L + offset, label="fit")
plt.xlabel("Length (m)")
plt.ylabel("Period² (s²)")
plt.legend()
plt.tight_layout()
plt.show()
```

## Settings used

```yaml
apparatus:
  bob: 50 g brass
  release angle: 8°
timer:
  type: phone stopwatch
  resolution: 0.01 s
```
