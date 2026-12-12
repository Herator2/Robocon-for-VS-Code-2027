"""Stub `robocon` package for the fake core.

It has the same names, enums and errors as the real library, so student code
runs unchanged on a laptop. Hardware calls do nothing except print a
`[robocon] ...` line, and the camera never sees any markers.

The zone and mode of the run come from ROBOCON_ZONE and ROBOCON_MODE, which
the fake core sets.
"""
import os
from enum import Enum

from robocon.game import (
    TEAM,
    TARGET_TYPE,
    MARKER,
    MARKER_TYPE,
    BASE_MARKER,
    ARENA_MARKER,
    POWER_STATION_MARKER,
    REFUEL_STATION_MARKER,
)


class MODE(Enum):
    COMP = "comp"
    DEV = "dev"


zone = TEAM[os.environ.get("ROBOCON_ZONE", "red").upper()]
mode = MODE[os.environ.get("ROBOCON_MODE", "dev").upper()]

__all__ = (
    "TEAM",
    "TARGET_TYPE",
    "MARKER",
    "MARKER_TYPE",
    "BASE_MARKER",
    "ARENA_MARKER",
    "POWER_STATION_MARKER",
    "REFUEL_STATION_MARKER",
)

# The robot imports these before running user code, so `import robocon` alone
# reaches `robocon.brain` and `robocon.vision` there. Do the same here.
from robocon import brain as _brain, vision as _vision  # noqa: E402,F401
