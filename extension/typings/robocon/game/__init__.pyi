"""Game-specific constants: teams, marker types and targets.

Docs: https://docs.robocon.uk/programming/vision/#codes
"""

from enum import Enum
from typing import ClassVar, Final

class TEAM(Enum):
    """A team, which is also a starting zone. Compare with `robocon.zone`."""

    RED = "RED"
    YELLOW = "YELLOW"
    GREEN = "GREEN"
    BLUE = "BLUE"
    T0 = "RED"
    """Zone 0, the same as `TEAM.RED`."""
    T1 = "YELLOW"
    """Zone 1, the same as `TEAM.YELLOW`."""
    T2 = "GREEN"
    """Zone 2, the same as `TEAM.GREEN`."""
    T3 = "BLUE"
    """Zone 3, the same as `TEAM.BLUE`."""

class MARKER_TYPE(Enum):
    """What a marker is attached to. Read it from `marker.info.type`."""

    ARENA = ...
    """An arena wall marker (ids 100-123, apart from the refuel stations)."""
    REFUEL_STATION = ...
    """A refuel station (ids 100, 106, 112, 118), owned by a team."""
    POWER_STATION = ...
    """A power station (ids 0-19)."""

class TARGET_TYPE(Enum):
    """The kind of target a marker belongs to. Read it from `marker.info.target_type`."""

    REFUEL_STATION = "REFUEL_STATION"

class BASE_MARKER:
    """What the game says about a marker id. This is `marker.info` on a seen marker."""

    team_marker_colors: ClassVar[dict[TEAM, tuple[int, int, int]]]
    id: int
    """The marker's id number."""
    type: MARKER_TYPE
    """What the marker is attached to."""
    owning_team: TEAM | None
    """The team that owns the marker, or `None`. Only refuel stations are owned."""
    target_type: TARGET_TYPE | None
    """`TARGET_TYPE.REFUEL_STATION` for refuel stations, otherwise `None`."""
    size: float
    """Length of the marker's black edge in metres."""
    def __init__(self, id: int, type: MARKER_TYPE) -> None: ...
    @property
    def bounding_box_color(self) -> tuple[int, int, int]:
        """The colour drawn around this marker in the camera preview."""

class ARENA_MARKER(BASE_MARKER):
    def __init__(self, id: int) -> None: ...

class POWER_STATION_MARKER(BASE_MARKER):
    def __init__(self, id: int) -> None: ...

class REFUEL_STATION_MARKER(BASE_MARKER):
    def __init__(self, id: int, owner: TEAM) -> None: ...

class MARKER(BASE_MARKER):
    @staticmethod
    def by_id(id: int, team: TEAM | None = None) -> BASE_MARKER:
        """What the game says about marker `id`, without seeing it."""

PURPLE: Final[tuple[int, int, int]]
ORANGE: Final[tuple[int, int, int]]
YELLOW: Final[tuple[int, int, int]]
GREEN: Final[tuple[int, int, int]]
RED: Final[tuple[int, int, int]]
BLUE: Final[tuple[int, int, int]]
WHITE: Final[tuple[int, int, int]]
