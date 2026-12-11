"""A fake camera: it sees the markers the run's scenario lists, or none."""
import abc
import logging
import time
from collections import namedtuple
from datetime import datetime
from typing import Any, NamedTuple

import _robocon_sim as _sim
from robocon.game import MARKER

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


def _coords(value):
    """A scenario angle: a number is the left/right angle (y), a list is [x, y, z]."""
    if isinstance(value, (int, float)):
        return Coords(0.0, float(value), 0.0)
    return Coords(*(float(v) for v in value))


class _Detection:
    tag_family = "tag36h11"
    hamming = 0
    decision_margin = 100.0
    homography = center = corners = pose_R = pose_T = None
    pose_err = 0.0

    def __init__(self, tag_id, dist, bearing, rotation):
        self.tag_id = tag_id
        self.dist = dist
        self.bearing = bearing
        self.rotation = rotation


class _Marker:
    """A marker from the scenario: {"id": 0, "dist": 1.2, "bearing": 10, "rotation": [0, 0, 0]}."""

    def __init__(self, spec):
        self.info = MARKER.by_id(int(spec["id"]))
        self.dist = float(spec.get("dist", 1.0))
        self.bearing = _coords(spec.get("bearing", 0))
        self.rotation = _coords(spec.get("rotation", [0, 0, 0]))
        self.detection = _Detection(self.info.id, self.dist, self.bearing, self.rotation)

    def __str__(self):
        return f"<Marker {self.info.id}: {self.dist:.2f} m, bearing {self.bearing.y:.1f}°>"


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
        _sim.write(f"camera res = {self._res!r}", "camera.res", list(self._res))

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
        _sim.write("Camera()", "Camera")
        type(self)._initialised = True

    def capture(self):
        """Takes as long as a real capture, and sees what the scenario lists at this moment."""
        time.sleep(0.1)
        markers = Detections(_Marker(spec) for spec in _sim.sensor("markers", None, None, []))
        print(f"[robocon] capture() -> {[m.info.id for m in markers]}", flush=True)
        return _sim.read(markers)


__all__ = ("Camera", "NoCameraPresent", "RoboConUSBCamera", "PhyCamera")
