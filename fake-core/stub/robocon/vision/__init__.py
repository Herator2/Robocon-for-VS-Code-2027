"""A fake camera that never sees a marker."""
import abc
import logging
import time
from collections import namedtuple
from datetime import datetime
from typing import Any, NamedTuple

Coords = namedtuple("Coords", ("x", "y", "z"))


class NoCameraPresent(Exception):
    def __str__(self):
        return "No camera found."


class Capture(NamedTuple):
    grey_frame: Any
    colour_frame: Any
    colour_type: Any
    time: Any


class Detections(list):
    def __str__(self):
        return "[" + "\n".join(str(m) for m in self) + "]"


class PhyCamera(abc.ABC):
    params = None

    @property
    @abc.abstractmethod
    def res(self):
        """(width, height)"""

    @abc.abstractmethod
    def capture(self):
        """A frame from the camera."""

    @abc.abstractmethod
    def close(self):
        """Release the camera."""


class _FakeCamera(PhyCamera):
    def __init__(self, start_res, focal_lengths):
        self.focal_lengths = dict(focal_lengths or {start_res: (1, 1)})
        self._res = start_res

    @property
    def res(self):
        return self._res

    @res.setter
    def res(self, new_res):
        if new_res not in self.focal_lengths:
            raise KeyError(new_res)
        self._res = tuple(new_res)
        print(f"[robocon] camera res = {self._res!r}", flush=True)

    def capture(self):
        return Capture(grey_frame=None, colour_frame=None, colour_type="RGB888", time=datetime.now())

    def close(self):
        pass


_PI_FOCAL_LENGTHS = {res: (1, 1) for res in [(640, 480), (1296, 736), (1296, 976), (1640, 1232), (1920, 1088), (1920, 1440), (1296, 972), (1920, 1080), (2592, 1944), (1280, 720), (1280, 800)]}


class RoboConPiCamera(_FakeCamera):
    def __init__(self, start_res=None, focal_lengths=None):
        self.camera_model = "imx219"
        super().__init__(start_res or (1640, 1232), focal_lengths or _PI_FOCAL_LENGTHS)


class RoboConUSBCamera(_FakeCamera):
    def __init__(self, start_res=(1296, 736), focal_lengths=None):
        super().__init__(start_res, focal_lengths or {res: (1, 1) for res in [(640, 480), (1296, 736), (1296, 976), (1920, 1088), (1920, 1440)]})


class Camera:
    _initialised = False

    def __init__(self, phy=None, log_level=logging.INFO):
        if type(self)._initialised:
            raise RuntimeError("Camera object can only be initialised once")
        self.phy = RoboConPiCamera() if phy is None else phy()
        if not isinstance(self.phy, PhyCamera):
            raise ValueError("phy must inherit from vision.PhyCamera")
        self.res = self.phy.res
        print("[robocon] Camera()", flush=True)
        type(self)._initialised = True

    def capture(self):
        """Takes as long as a real capture, and sees nothing."""
        time.sleep(0.1)
        print("[robocon] capture() -> []", flush=True)
        return Detections()


__all__ = ("Camera", "NoCameraPresent", "RoboConUSBCamera", "PhyCamera")
