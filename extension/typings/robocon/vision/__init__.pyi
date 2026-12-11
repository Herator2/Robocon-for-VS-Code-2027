"""The camera and marker detection.

    from robocon.vision import Camera
    C = Camera()
    markers = C.capture()

Docs: https://docs.robocon.uk/programming/vision/
"""

import abc
import logging
from datetime import datetime
from typing import Any, NamedTuple

from robocon.game import BASE_MARKER

class Coords(NamedTuple):
    """Three angles or distances, one per axis, relative to the camera."""

    x: float
    y: float
    z: float

class Detection:
    """Technical detail about a detected AprilTag."""

    tag_family: str
    """The AprilTag family. RoboCon uses `tag36h11`."""
    tag_id: int
    """The marker's id number. The same as `marker.info.id`."""
    hamming: int
    """How many bits were corrected. Tags needing more than 2 aren't detected."""
    decision_margin: float
    """How clearly the tag was decoded. Higher is better."""
    homography: Any
    """The 3x3 homography matrix (a numpy array) from an ideal tag to pixels."""
    center: Any
    """The pixel coordinates of the tag's centre (a numpy array)."""
    corners: Any
    """The pixel coordinates of the tag's corners (a numpy array)."""
    pose_R: Any
    """The 3x3 rotation matrix of the tag (a numpy array)."""
    pose_T: Any
    """The tag's translation from the camera in metres (a numpy array)."""
    pose_err: float
    """How uncertain the pose is."""
    dist: float
    """Distance to the marker in metres."""
    bearing: Coords
    """How far the camera would have to turn to face the marker, in degrees."""
    rotation: Coords
    """How far the marker would have to turn to face the camera, in degrees."""

class Marker:
    """A marker the camera saw.

    Docs: https://docs.robocon.uk/programming/vision/#the-marker-object
    """

    info: BASE_MARKER
    """What the marker is: `info.id`, `info.type`, `info.owning_team`, `info.target_type`."""
    detection: Detection
    """Technical detail from the detector."""
    dist: float
    """Distance from the camera to the marker in metres."""
    bearing: Coords
    """How far the camera would have to turn to face the marker, in degrees.

    `bearing.y` is left/right (0 is straight ahead), `bearing.x` is up/down.
    """
    rotation: Coords
    """How far the marker would have to turn to face the camera, in degrees.

    `rotation.x` is roll, `rotation.y` pitch, `rotation.z` yaw.
    """

class Detections(list[Marker]):
    """The markers seen in one photo, as a list. Empty if none were seen."""

class Capture(NamedTuple):
    """One frame straight from the camera."""

    grey_frame: Any
    """The image as a 2D numpy array of uint8."""
    colour_frame: Any
    """The image as a 3D numpy array."""
    colour_type: Any
    """How `colour_frame` is encoded. 8 bit RGB by default."""
    time: datetime
    """When the frame was taken, roughly."""

class PhyCamera(abc.ABC):
    """The camera hardware behind `Camera`. Subclass it to use your own camera."""

    params: tuple[float, float, float, float] | None
    focal_lengths: dict[tuple[int, int], tuple[float, float]]
    """Focal lengths (fx, fy) for each resolution. Calibrate them for a USB camera.

    Docs: https://docs.robocon.uk/programming/vision/#calibrating-the-camera
    """
    @property
    @abc.abstractmethod
    def res(self) -> tuple[int, int]:
        """The resolution as (width, height). Only some resolutions work with each camera.

        Docs: https://docs.robocon.uk/programming/vision/#changing-the-resolution
        """
    @res.setter
    def res(self, res: tuple[int, int]) -> None: ...
    @abc.abstractmethod
    def capture(self) -> Capture:
        """Take a frame, for your own image processing."""
    @abc.abstractmethod
    def close(self) -> None:
        """Release the camera."""

class RoboConPiCamera(PhyCamera):
    """The camera built into the BrainBox. `Camera()` uses it by default."""

    camera_model: str
    """The camera's sensor: `imx219` (generation 2), `ov5647` (generation 3) or `ov9281` (global shutter)."""

    def __init__(self, start_res: tuple[int, int] | None = None, focal_lengths: dict[tuple[int, int], tuple[float, float]] | None = None) -> None: ...
    @property
    def res(self) -> tuple[int, int]: ...
    @res.setter
    def res(self, new_res: tuple[int, int]) -> None: ...
    def capture(self) -> Capture: ...
    def close(self) -> None: ...

class RoboConUSBCamera(PhyCamera):
    """A USB camera. Use it with `Camera(phy=RoboConUSBCamera)`, and calibrate its focal lengths.

    Docs: https://docs.robocon.uk/programming/vision/#using-usb-cameras
    """

    def __init__(self, start_res: tuple[int, int] = (1296, 736), focal_lengths: dict[tuple[int, int], tuple[float, float]] | None = None) -> None: ...
    @property
    def res(self) -> tuple[int, int]: ...
    @res.setter
    def res(self, new_res: tuple[int, int]) -> None: ...
    def capture(self) -> Capture: ...
    def close(self) -> None: ...

class NoCameraPresent(Exception):
    """No camera is connected."""

class Camera:
    """The robot's camera, which finds markers.

    Create it once: a second `Camera()` raises `RuntimeError`.

        C = Camera()
        for marker in C.capture():
            print(marker.dist, marker.bearing.y)
    """

    phy: PhyCamera
    """The camera hardware, for changing the resolution or taking raw frames."""
    res: tuple[int, int]
    """The resolution the camera started with. Change it with `C.phy.res`."""
    def __init__(self, phy: type[PhyCamera] | None = None, log_level: int = logging.INFO) -> None:
        """Start the camera.

        phy: the camera class to use, like `RoboConUSBCamera`. Leave it out for the built-in camera.
        """
    def capture(self) -> Detections:
        """Take a photo and return the markers in it, as a list. The list is empty if none were seen."""
