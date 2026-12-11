"""Fake hardware: every write is printed and traced, reads come from the run's
scenario (see `_robocon_sim`) or return quiet defaults.

Errors match the real library: a second IO(), a motor other than 0 or 1, and
using a pin in the wrong mode all raise the same exceptions as on a robot.
"""
import logging

import _robocon_sim as _sim

OUTPUT = "OUTPUT"
INPUT = "INPUT"
INPUT_ANALOG = "INPUT_ANALOG"
INPUT_PULLUP = "INPUT_PULLUP"
PWM_SERVO = "PWM_SERVO"
INPUT_ULTRASOUND = "INPUT_ULTRASOUND"
INPUT_QUADRATURE = "INPUT_QUADRATURE"

_MODES = (OUTPUT, INPUT, INPUT_ANALOG, INPUT_PULLUP, PWM_SERVO, INPUT_ULTRASOUND, INPUT_QUADRATURE)


def _clamp(value, smallest, largest):
    return max(smallest, min(largest, value))


class GreenGiantGPIOPin:
    def __init__(self, name):
        self._name = name
        self._group, self._index = name.rstrip("]").split("[")
        self._mode = INPUT
        self._digital = False
        self._pwm = 0.0
        self._qe = 0

    def _need(self, modes, what):
        if self._mode not in modes:
            raise IOError(f"{what} attempted on pin configured as {self._mode}")

    @property
    def mode(self):
        return self._mode

    @mode.setter
    def mode(self, mode):
        if mode not in _MODES:
            raise KeyError(mode)
        self._mode = mode
        _sim.write(f"{self._name}.mode = {mode}", f"{self._name}.mode", mode)

    @property
    def digital(self):
        self._need((INPUT, INPUT_PULLUP, OUTPUT), "Digital read")
        if self._mode == OUTPUT:
            return _sim.read(self._digital)
        return _sim.read(bool(self._sensor("digital", self._mode == INPUT_PULLUP)))

    @digital.setter
    def digital(self, value):
        self._need((OUTPUT,), "Digital write")
        self._digital = bool(value)
        _sim.write(f"{self._name}.digital = {self._digital!r}", f"{self._name}.digital", self._digital)

    @property
    def analog(self):
        self._need((INPUT_ANALOG, PWM_SERVO), "Analog read")
        return _sim.read(float(self._sensor("analog", 0.0)))

    @property
    def pwm(self):
        self._need((PWM_SERVO,), "PWM read")
        return _sim.read(self._pwm)

    @pwm.setter
    def pwm(self, percent):
        self._need((PWM_SERVO,), "PWM write")
        self._pwm = percent
        _sim.write(f"{self._name} = {percent!r}", self._name, percent)

    @property
    def qe_value(self):
        self._need((INPUT_QUADRATURE,), "Quadrature encoder read")
        # The scenario gives the wheel's count since the start; a write sets where it reads from.
        return _sim.read(int(self._sensor("encoder", 0)) - self._qe)

    @qe_value.setter
    def qe_value(self, value):
        self._need((INPUT_QUADRATURE,), "Quadrature encoder write")
        self._qe = int(self._sensor("encoder", 0)) - value
        _sim.write(f"{self._name}.qe_value = {value!r}", f"{self._name}.qe_value", value)

    def ultrasound_reset(self):
        self._need((INPUT_ULTRASOUND,), "Ultrasound reset")
        _sim.write(f"{self._name}.ultrasound_reset()", f"{self._name}.ultrasound_reset")

    def ultrasound_read(self):
        """The scenario's distance, or 1 m when it gives none."""
        self._need((INPUT_ULTRASOUND,), "Ultrasound read")
        return _sim.read(float(self._sensor("ultrasound", 1.0)))

    def _sensor(self, kind, default):
        return _sim.sensor(self._group, self._index, kind, default)

    def __setitem__(self, value):
        if self._mode == PWM_SERVO:
            self.pwm = value
        elif self._mode == OUTPUT:
            self.digital = value
        elif self._mode == INPUT_QUADRATURE:
            self.qe_value = value
        else:
            raise IOError(f"Attempt to write to a pin configured as {self._mode}")


class GreenGiantGPIOPinList:
    def __init__(self, name):
        self._list = [GreenGiantGPIOPin(f"{name}[{i}]") for i in range(4)]

    def __getitem__(self, index):
        return self._list[index]

    def __setitem__(self, index, value):
        self._list[index].__setitem__(value)

    def off(self):
        for pin in self._list:
            pin._mode = INPUT


class GreenGiantMotors:
    def __init__(self, max_motor_voltage):
        if not 0 <= max_motor_voltage <= 12:
            raise ValueError(f"max_motor_voltage must satisfy 0 <= max_motor_voltage <= 12 but instead is {max_motor_voltage}")
        self._power = [0.0, 0.0]

    def __getitem__(self, index):
        if index not in (0, 1):
            raise IndexError(f"motor index must be in (0,1) but instead got {index}")
        return _sim.read(self._power[index])

    def __setitem__(self, index, percent):
        if index not in (0, 1):
            raise IndexError(f"motor index must be in (0,1) but instead got {index}")
        self._power[index] = _clamp(percent, -100, 100)
        _sim.write(f"motors[{index}] = {percent!r}", f"motors[{index}]", percent)

    def stop(self):
        self._power = [0.0, 0.0]
        _sim.write("motors.stop()", "motors.stop")


class IO:
    _initialised = False

    def __init__(self, max_motor_voltage=6, enable_12v=None, enable_5v=None, log_level=logging.INFO):
        if type(self)._initialised:
            raise RuntimeError("IO object acquires hardware locks for its sole use and so can only be used once.")
        self._12v = False if enable_12v is None else bool(enable_12v)
        self._5v = True if enable_5v is None else bool(enable_5v)
        self.servos = GreenGiantGPIOPinList("servos")
        self.gpio = GreenGiantGPIOPinList("gpio")
        self.motors = GreenGiantMotors(max_motor_voltage)
        _sim.write("IO()", "IO", max_motor_voltage, self._12v, self._5v)
        type(self)._initialised = True

    @property
    def enable_motors(self):
        return True

    @property
    def enable_12v(self):
        return self._12v

    @enable_12v.setter
    def enable_12v(self, on):
        self._12v = bool(on)
        _sim.write(f"enable_12v = {self._12v!r}", "enable_12v", self._12v)

    @property
    def enable_5v(self):
        return self._5v

    @enable_5v.setter
    def enable_5v(self, on):
        self._5v = bool(on)
        _sim.write(f"enable_5v = {self._5v!r}", "enable_5v", self._5v)

    def stop(self):
        self.enable_12v = False
        self.motors.stop()

    def set_user_led(self, val=True):
        _sim.write(f"set_user_led({val!r})", "set_user_led", val)


__all__ = ("IO", "OUTPUT", "INPUT", "INPUT_ANALOG", "INPUT_PULLUP", "PWM_SERVO", "INPUT_ULTRASOUND", "INPUT_QUADRATURE")
