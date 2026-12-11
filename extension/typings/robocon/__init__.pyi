"""The RoboCon robot library.

`import robocon` only loads `robocon.game`. Import the other parts directly:

    from robocon.brain import IO      # motors, servos, GPIO, power
    from robocon.vision import Camera # markers

Docs: https://docs.robocon.uk/programming/init-robot/
"""

from enum import Enum

from robocon.game import (
    ARENA_MARKER as ARENA_MARKER,
    BASE_MARKER as BASE_MARKER,
    MARKER as MARKER,
    MARKER_TYPE as MARKER_TYPE,
    POWER_STATION_MARKER as POWER_STATION_MARKER,
    REFUEL_STATION_MARKER as REFUEL_STATION_MARKER,
    TARGET_TYPE as TARGET_TYPE,
    TEAM as TEAM,
)

class MODE(Enum):
    """The mode the code was started in, chosen when you press Run."""

    COMP = "comp"
    """Competition: the robot stops the run after the match time."""
    DEV = "dev"
    """Development: the run goes on until you stop it."""

zone: TEAM
"""The zone the robot starts in, which is also your team colour in the arena.

Set by the robot when the run starts. Docs: https://docs.robocon.uk/programming/zones/
"""

mode: MODE
"""`MODE.COMP` or `MODE.DEV`, set by the robot when the run starts.

Docs: https://docs.robocon.uk/programming/zones/#mode
"""
