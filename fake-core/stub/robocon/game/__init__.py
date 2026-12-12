import enum


class TEAM(enum.Enum):
    RED = "RED"
    YELLOW = "YELLOW"
    GREEN = "GREEN"
    BLUE = "BLUE"

    T0 = "RED"
    T1 = "YELLOW"
    T2 = "GREEN"
    T3 = "BLUE"


class TARGET_TYPE(enum.Enum):
    REFUEL_STATION = "REFUEL_STATION"


class MARKER_TYPE(enum.Enum):
    ARENA = enum.auto()
    REFUEL_STATION = enum.auto()
    POWER_STATION = enum.auto()


class BASE_MARKER:
    team_marker_colors = {
        TEAM.RED: (0, 0, 255),
        TEAM.GREEN: (0, 255, 0),
        TEAM.YELLOW: (0, 255, 255),
        TEAM.BLUE: (255, 0, 0),
    }

    def __init__(self, id, type):
        self.id = id
        self.type = type
        self.owning_team = None
        self.target_type = None
        self.size = 0.2 if type in (MARKER_TYPE.ARENA, MARKER_TYPE.REFUEL_STATION) else 0.08

    @property
    def bounding_box_color(self):
        if self.type == MARKER_TYPE.REFUEL_STATION:
            return tuple(reversed(BASE_MARKER.team_marker_colors[self.owning_team]))
        if self.type == MARKER_TYPE.POWER_STATION:
            return (255, 0, 255)
        return (125, 249, 225)


class ARENA_MARKER(BASE_MARKER):
    def __init__(self, id):
        super().__init__(id, MARKER_TYPE.ARENA)


class POWER_STATION_MARKER(BASE_MARKER):
    def __init__(self, id):
        super().__init__(id, MARKER_TYPE.POWER_STATION)


class REFUEL_STATION_MARKER(BASE_MARKER):
    def __init__(self, id, owner):
        super().__init__(id, MARKER_TYPE.REFUEL_STATION)
        self.owning_team = owner
        self.target_type = TARGET_TYPE.REFUEL_STATION


class MARKER(BASE_MARKER):
    @staticmethod
    def by_id(id, team=None):
        """Power stations are 0-19, refuel stations 100, 106, 112 and 118, the rest arena walls."""
        if id < 20:
            return POWER_STATION_MARKER(id)
        if 100 <= id <= 118 and (id - 100) % 6 == 0:
            return REFUEL_STATION_MARKER(id, TEAM[f"T{(id - 100) // 6}"])
        return ARENA_MARKER(id)


PURPLE = (255, 0, 215)
ORANGE = (0, 128, 255)
YELLOW = (0, 255, 255)
GREEN = (0, 255, 0)
RED = (0, 0, 255)
BLUE = (255, 0, 0)
WHITE = (255, 255, 255)

__all__ = (
    "TEAM",
    "MARKER",
    "MARKER_TYPE",
    "BASE_MARKER",
    "TARGET_TYPE",
    "ARENA_MARKER",
    "POWER_STATION_MARKER",
    "REFUEL_STATION_MARKER",
)
