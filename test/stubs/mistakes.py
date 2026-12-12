"""Mistakes the stubs must catch. Each `type: ignore` is an expected error:
pyright fails if one of these lines stops being an error."""

import robocon
from robocon.brain import IO, OUTPUT
from robocon.vision import Camera

I = IO()
C = Camera()

I.gpio[0].mode = "OUTPT"  # type: ignore  (not a pin mode)
I.gpio[0].mode = OUTPUT
I.gpio[0].digital = "yes"  # type: ignore  (not a bool)
I.motors.speed = 3  # type: ignore  (no such attribute)
I.servo[0] = 50  # type: ignore  (it's servos)
C.see()  # type: ignore  (the old R.see() is C.capture())
robocon.brain.IO()  # type: ignore  (import robocon doesn't load robocon.brain)
print(C.capture()[0].detection.id)  # type: ignore  (the docs' name; the library has tag_id)
I.enable_motors = True  # type: ignore  (read-only)
