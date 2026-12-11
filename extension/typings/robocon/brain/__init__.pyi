"""Hardware control: motors, servos, GPIO pins and power.

    from robocon.brain import IO
    I = IO()

Docs: https://docs.robocon.uk/programming/motors/
"""

import logging
from typing import Final, Literal

PinMode = Literal["OUTPUT", "INPUT", "INPUT_ANALOG", "INPUT_PULLUP", "PWM_SERVO", "INPUT_ULTRASOUND", "INPUT_QUADRATURE"]
"""A pin mode. Use the constants, like `OUTPUT`, rather than the strings."""

OUTPUT: Final = "OUTPUT"
"""Digital output: write `True` or `False` to `pin.digital`."""
INPUT: Final = "INPUT"
"""Digital input: read `True` or `False` from `pin.digital`."""
INPUT_ANALOG: Final = "INPUT_ANALOG"
"""Analog input: read a voltage from `pin.analog`."""
INPUT_PULLUP: Final = "INPUT_PULLUP"
"""Digital input with a pull-up resistor: `pin.digital` reads `True` while the switch is open, `False` when closed."""
PWM_SERVO: Final = "PWM_SERVO"
"""Servo signal output: set the position in percent, like `I.servos[0] = 50`. Set this mode before moving a servo."""
INPUT_ULTRASOUND: Final = "INPUT_ULTRASOUND"
"""Ultrasound echo input: call `pin.ultrasound_reset()`, pulse the trigger pin, then `pin.ultrasound_read()`."""
INPUT_QUADRATURE: Final = "INPUT_QUADRATURE"
"""Quadrature encoder, signal A. Put signal B on the next pin as `INPUT_PULLUP`, then read `pin.qe_value`."""

class GreenGiantGPIOPin:
    """One GPIO or servo pin. Set `mode` first; it only needs setting once.

    Docs: https://docs.robocon.uk/programming/gpio/
    """

    @property
    def mode(self) -> PinMode:
        """What the pin does. Raises `IOError` if this pin can't use the mode."""
    @mode.setter
    def mode(self, mode: PinMode) -> None: ...
    @property
    def digital(self) -> bool:
        """The pin's digital level. Reading needs `INPUT`, `INPUT_PULLUP` or `OUTPUT`; writing needs `OUTPUT`."""
    @digital.setter
    def digital(self, value: bool) -> None: ...
    @property
    def analog(self) -> float:
        """The voltage on the pin, in volts. Needs `INPUT_ANALOG`."""
    @property
    def pwm(self) -> float:
        """The servo position in percent, normally -100 to 100. Needs `PWM_SERVO`."""
    @pwm.setter
    def pwm(self, percent: float) -> None: ...
    @property
    def qe_value(self) -> int:
        """The quadrature encoder count, 0 to 65535. Write 0 to reset it. Needs `INPUT_QUADRATURE`."""
    @qe_value.setter
    def qe_value(self, value: int) -> None: ...
    def ultrasound_reset(self) -> None:
        """Get ready for a reading. Call it while the trigger pulse is high. Needs `INPUT_ULTRASOUND`."""
    def ultrasound_read(self) -> float:
        """The distance to the nearest object, in metres. Waits up to 1 s for the echo.

        Raises `IOError` if no echo comes back. Needs `INPUT_ULTRASOUND`.
        """

class GreenGiantGPIOPinList:
    """Four pins, numbered 0 to 3.

    `pins[n] = value` writes the pin's main value for its mode: the position for `PWM_SERVO`,
    the level for `OUTPUT`, the count for `INPUT_QUADRATURE`.
    """

    def __getitem__(self, index: int) -> GreenGiantGPIOPin: ...
    def __setitem__(self, index: int, value: float) -> None: ...
    def off(self) -> None:
        """Turn every output off and set every pin back to `INPUT`."""

class GreenGiantMotors:
    """The two motor outputs, numbered 0 and 1.

    Set a motor's power in percent, from -100 (full reverse) to 100 (full forwards):

        I.motors[0] = 60

    Values outside -100 to 100 are limited to that range.
    Docs: https://docs.robocon.uk/programming/motors/
    """

    def __getitem__(self, index: int) -> float: ...
    def __setitem__(self, index: int, percent: float) -> None: ...
    def stop(self) -> None:
        """Stop both motors."""

class IO:
    """The robot's motors, servos, GPIO pins and power outputs.

    Create it once, at the start of your code: a second `IO()` raises `RuntimeError`.

        I = IO()
        I.motors[0] = 60
    """

    motors: GreenGiantMotors
    """The two motors, 0 and 1. Power in percent: `I.motors[0] = 60`.

    Docs: https://docs.robocon.uk/programming/motors/
    """
    servos: GreenGiantGPIOPinList
    """The four servo ports, 0 to 3. Set `I.servos[n].mode = PWM_SERVO`, then `I.servos[n] = 50`.

    Docs: https://docs.robocon.uk/programming/servos/
    """
    gpio: GreenGiantGPIOPinList
    """The four GPIO pins, 0 to 3. Set `I.gpio[n].mode` before using a pin.

    Docs: https://docs.robocon.uk/programming/gpio/
    """
    def __init__(
        self,
        max_motor_voltage: float = 6,
        enable_12v: bool | None = None,
        enable_5v: bool | None = None,
        log_level: int = logging.INFO,
    ) -> None:
        """Take control of the robot's hardware.

        max_motor_voltage: the voltage your motors are rated for, 0 to 12. 100% power gives this voltage.
            The default suits the 6V TT motors in the kit.
        enable_12v, enable_5v: switch the accessory power on or off. `None` leaves it as it is.
        """
    @property
    def enable_motors(self) -> bool:
        """Whether the motors are powered and enabled."""
    @property
    def enable_12v(self) -> bool:
        """The 12V accessory power (the Aux 12v port). Off when your code starts unless a `#::sheep:enable_12v` header says otherwise.

        Docs: https://docs.robocon.uk/programming/enabling-and-disabling-power/
        """
    @enable_12v.setter
    def enable_12v(self, on: bool) -> None: ...
    @property
    def enable_5v(self) -> bool:
        """The 5V power to the servos and the 5V GPIO pin. On when your code starts. Always on with generation 2 BrainBoxes.

        Docs: https://docs.robocon.uk/programming/enabling-and-disabling-power/
        """
    @enable_5v.setter
    def enable_5v(self, on: bool) -> None: ...
    def stop(self) -> None:
        """Stop both motors and turn off the 12V power, for when the robot has finished. Servos stay where they are."""
    def set_user_led(self, val: bool = True) -> None:
        """Turn the blue user LED on or off."""
