"""The examples from docs.robocon.uk, in one file.

Two checks use it:
- `npm run test:stubs` type-checks it against extension/typings with pyright,
  so the stubs accept everything the docs teach.
- fake-core/src/stub.test.ts runs it with the fake robocon library, so the
  fake core runs everything the docs teach.
"""

import time

import robocon
from robocon.brain import INPUT, INPUT_ANALOG, INPUT_PULLUP, INPUT_QUADRATURE, INPUT_ULTRASOUND, IO, OUTPUT, PWM_SERVO
from robocon.game import MARKER_TYPE, TARGET_TYPE, TEAM
from robocon.vision import Camera, RoboConUSBCamera

I = IO(max_motor_voltage=9, enable_12v=True, enable_5v=True)

# Motors
I.motors[0] = 60
I.motors[1] = -60
power: float = I.motors[0]
I.motors[0] = 0
I.motors[1] = 0

# Servos
I.servos[0].mode = PWM_SERVO
I.servos[0] = 50
I.servos[0] = -100

# GPIO
I.gpio[0].mode = OUTPUT
I.gpio[0].digital = True
I.gpio[1].mode = INPUT
pressed: bool = I.gpio[1].digital
I.gpio[2].mode = INPUT_ANALOG
volts: float = I.gpio[2].analog
I.gpio[3].mode = INPUT_PULLUP
print(I.gpio[3].digital)

# Quadrature encoder
I.gpio[0].mode = INPUT_QUADRATURE
I.gpio[1].mode = INPUT_PULLUP
I.gpio[0].qe_value = 0
count: int = I.gpio[0].qe_value

# Ultrasound
I.gpio[0].mode = OUTPUT
I.gpio[1].mode = INPUT_ULTRASOUND
I.gpio[0].digital = True
I.gpio[1].ultrasound_reset()
time.sleep(0.001)
I.gpio[0].digital = False
distance: float = I.gpio[1].ultrasound_read()

# Power
I.enable_12v = False
I.enable_5v = True
print(I.enable_12v, I.enable_5v)
I.set_user_led(True)

# Zones and modes
if robocon.zone == robocon.TEAM.RED or robocon.zone == TEAM.T0:
    print("red zone")
if robocon.mode == robocon.MODE.DEV:
    print("Running in development mode")

# Vision, with a USB camera
C = Camera(phy=RoboConUSBCamera)
C.phy.focal_lengths[(800, 600)] = (600, 600)
C.phy.res = (800, 600)
print(f"The current res is set to {C.phy.res}")
for marker in C.capture():
    print(marker.dist, marker.bearing.y, marker.bearing.x, marker.rotation.z)
    print(marker.info.id, marker.info.size, marker.info.bounding_box_color, marker.detection.tag_id)
    if marker.info.type == MARKER_TYPE.REFUEL_STATION and marker.info.owning_team == robocon.zone:
        print(f"Marker {marker.info.id} is our refuel station")
    elif marker.info.target_type == TARGET_TYPE.REFUEL_STATION:
        print("Someone else's refuel station")
    elif marker.info.type == MARKER_TYPE.POWER_STATION:
        print(f"Marker {marker.info.id} is a power station")
else:
    print("The robot didn't see any markers")

image = C.phy.capture()
print(image.colour_type, image.time.isoformat())

I.stop()
print("docs examples done")
