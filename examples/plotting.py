#::sheep:project_name:Plotting demo
"""Live plots on the Robocon dashboard.

Copy this file to your robot code folder as main.py, press Run, then open the
dashboard (Robocon sidebar > Output > Open Dashboard) and watch the Plots card.

Any line your code prints in this form becomes a point on the chart:

    @@plot <series> <number>

- <series> is one word (no spaces): it names the line, e.g. speed or left_motor.
- <number> is an int or a float, e.g. 3, -0.25 or 1.5e-3.
- The line must contain nothing else.
- The dashboard keeps the last 1000 values of each series, draws up to 8 series
  at once, and clears them when the robot clears its log (on Restart or the next Run).

Series share one y-axis, so plot things on a similar scale together (metres with
metres, or values scaled to 0..1). A sensor that reads 0..4000 next to a motor
power of 0..1 squashes the motor line flat.

This demo needs no hardware: it simulates the robot driving towards a wall.
"""

import math
import random
import time


def plot(series, value):
    """Print one point for the dashboard. flush=True sends it straight away."""
    print(f"@@plot {series} {value:.3f}", flush=True)


STEP = 0.1  # seconds between readings
distance = 2.0  # metres to the wall
speed = 0.0  # metres per second

print("Driving towards the wall")
for tick in range(300):  # 30 seconds
    # Slow down as the wall gets closer, and stop 0.3 m away.
    power = max(0.0, min(1.0, (distance - 0.3) / 1.2))
    speed += (power * 0.8 - speed) * 0.2
    distance = max(0.3, distance - speed * STEP)

    # A real distance sensor is noisy; so is this one.
    reading = distance + random.gauss(0, 0.02)

    plot("distance", reading)
    plot("speed", speed)
    plot("power", power)

    if tick % 50 == 0:
        print(f"{tick * STEP:.0f} s: {distance:.2f} m from the wall")
    time.sleep(STEP)

    # Back off and try again once stopped, so the plot keeps moving.
    if speed < 0.01 and distance <= 0.31:
        print("Stopped. Reversing for another go.")
        distance = 2.0 + 0.3 * math.sin(tick)

print("Done")
