"""Instrumentation for the fake robot: makes runs measurable and repeatable.

Never on a robot. The fake core turns each part on with an environment variable:

- ROBOCON_TRACE=<file>: every robocon call that drives the robot (motors,
  servos, pins, power, camera setup) is appended as a JSON line
  {"t": seconds, "call": "motors[0]", "args": [60]}.
- ROBOCON_STATS=<file>: written at exit: robocon calls made, wall, CPU and
  virtual seconds, peak memory, and which clock was used.
- ROBOCON_SCENARIO=<file>: sensor readings over time (see `sensor`), so code
  takes the same branches on every run.
- ROBOCON_SEED=<n>: seeds `random` (the fake core also sets PYTHONHASHSEED).
- ROBOCON_FAST=1: a virtual clock. `time.sleep` returns at once and moves the
  clock on, and so does each call that drives the robot. Reads only move it
  when there are many in a row with no sleep or write (a busy loop), so
  caching a reading doesn't change timing. A 180 s comp run takes about a
  second. In comp mode the run ends at ROBOCON_COMP_LIMIT virtual seconds, as on
  a robot; otherwise it is cut off at ROBOCON_TIME_LIMIT, like a timeout.
  Code that starts threads switches back to real time, and says so.
- ROBOCON_PROFILE=<file>: the top functions by cumulative time, from cProfile.

`sitecustomize.py` imports this before the student's code runs.
"""
import atexit
import json
import os
import random
import signal
import sys
import threading
import time

_real_sleep = time.sleep
_real_monotonic = time.monotonic
_real_process_time = time.process_time

# How far each call moves the virtual clock on, so loops that never sleep still end.
ROBOCON_CALL_SECONDS = 0.001
# A busy loop of reads moves the clock on by BUSY_READS calls' worth every BUSY_READS reads.
BUSY_READS = 100
CLOCK_READ_SECONDS = 0.00001
REAL_TIME_NOTICE = "[robocon] this code starts threads, so the fake robot runs it in real time"
COMP_LIMIT_NOTICE = "[robocon] comp time limit reached"
TIME_LIMIT_NOTICE = "[robocon] time limit reached"

_env = os.environ.get
_trace_file = None
_scenario = {}
_calls = 0
_reads_in_a_row = 0
_writes = 0
_installed = False
_ended = False
_profiler = None


class _Clock:
    """Seconds since the program started: virtual while fast, real otherwise."""

    def __init__(self, fast, limit=None, notice=None):
        self.fast = fast
        self.limit = limit
        self.notice = notice
        self.virtual = 0.0
        self.real_start = _real_monotonic()
        self.cpu_start = _real_process_time()
        self.wall_epoch = time.time()
        self.offset = 0.0

    def elapsed(self):
        return self.virtual if self.fast else _real_monotonic() - self.real_start + self.offset

    def advance(self, seconds):
        """Move the virtual clock on. Real time needs no help, and nor does a run that is ending."""
        if not self.fast or _ended:
            return
        target = self.virtual + seconds
        if self.limit is not None and target >= self.limit:
            self.virtual = self.limit
            self.limit = None
            end_run(self.notice)
        self.virtual = target

    def to_real_time(self):
        if self.fast:
            self.offset = self.virtual - (_real_monotonic() - self.real_start)
            self.fast = False


_clock = _Clock(False)


def now():
    """Seconds since the program started, on the clock the run uses."""
    return _clock.elapsed()


def _install_virtual_clock():
    def read():
        _clock.advance(CLOCK_READ_SECONDS)
        return _clock.elapsed()

    def sleep(seconds):
        if seconds < 0:
            raise ValueError("sleep length must be non-negative")
        if _clock.fast:
            _progress()
            _clock.advance(seconds)
        else:
            _real_sleep(seconds)

    mono_base = _real_monotonic()
    perf_base = time.perf_counter()
    time.sleep = sleep
    time.time = lambda: _clock.wall_epoch + read()
    time.monotonic = lambda: mono_base + read()
    time.perf_counter = lambda: perf_base + read()
    time.time_ns = lambda: int(time.time() * 1e9)
    time.monotonic_ns = lambda: int(time.monotonic() * 1e9)
    time.perf_counter_ns = lambda: int(time.perf_counter() * 1e9)

    real_start = threading.Thread.start

    def start(self):
        if _clock.fast:
            print(REAL_TIME_NOTICE, flush=True)
            _clock.to_real_time()
            time.sleep = _real_sleep
        return real_start(self)

    threading.Thread.start = start


def write(log_text, call, *args):
    """A call that drives the robot: logged, traced and counted."""
    global _calls, _writes
    _progress()
    print(f"[robocon] {log_text}", flush=True)
    _calls += 1
    _writes += 1
    if _trace_file:
        _trace_file.write(json.dumps({"t": round(_clock.elapsed(), 6), "call": call, "args": list(args)}, default=repr) + "\n")
    _clock.advance(ROBOCON_CALL_SECONDS)


def _progress():
    global _reads_in_a_row
    _reads_in_a_row = 0


def read(value):
    """A call that reads the robot: counted. Only a busy loop of reads moves the clock on."""
    global _calls, _reads_in_a_row
    _calls += 1
    _reads_in_a_row += 1
    if _reads_in_a_row >= BUSY_READS:
        _reads_in_a_row = 0
        _clock.advance(BUSY_READS * ROBOCON_CALL_SECONDS)
    return value


def sensor(group, key, kind, default):
    """The scenario's reading now, for e.g. ("gpio", 0, "ultrasound").

    A scenario looks like:
        {"gpio": {"0": {"ultrasound": [[0, 1.0], [2.5, 0.3]], "digital": true}},
         "markers": [[0, []], [1.5, [{"id": 0, "dist": 1.2, "bearing": 10}]]]}
    A series is a constant, or [time, value] steps: the last step at or before now wins.
    """
    series = _scenario.get(group, {})
    if key is not None:
        series = series.get(str(key), {}) if isinstance(series, dict) else {}
    if kind is not None:
        series = series.get(kind, default) if isinstance(series, dict) else default
    return value_at(series, now(), default)


def value_at(series, t, default):
    if not isinstance(series, list):
        return series
    value = default
    for step in series:
        if step[0] > t:
            break
        value = step[1]
    return value


def _stats():
    peak = None
    try:
        import resource

        peak = resource.getrusage(resource.RUSAGE_SELF).ru_maxrss
        if sys.platform == "darwin":
            peak //= 1024
    except ImportError:
        pass
    return {
        "calls": _calls,
        "writes": _writes,
        "wallSeconds": round(_real_monotonic() - _clock.real_start, 6),
        "cpuSeconds": round(_real_process_time() - _clock.cpu_start, 6),
        "virtualSeconds": round(_clock.elapsed(), 6),
        "peakMemoryKb": peak,
        "clock": "virtual" if _clock.fast else "real",
    }


def _profile_top(count=25):
    import pstats

    _profiler.disable()
    cwd = os.getcwd() + os.sep
    rows = []
    for (file, line, name), (_, calls, total, cumulative, _) in pstats.Stats(_profiler).stats.items():
        if file == __file__:
            continue
        where = file[len(cwd):] if file.startswith(cwd) else file
        rows.append({"function": f"{where}:{line}({name})", "calls": calls, "totalSeconds": round(total, 6), "cumulativeSeconds": round(cumulative, 6)})
    rows.sort(key=lambda r: r["cumulativeSeconds"], reverse=True)
    return rows[:count]


def _finish():
    global _ended
    if _ended:
        return
    _ended = True
    if _trace_file:
        _trace_file.close()
    if _env("ROBOCON_PROFILE") and _profiler:
        with open(_env("ROBOCON_PROFILE"), "w", encoding="utf-8") as f:
            json.dump(_profile_top(), f, indent=1)
    if _env("ROBOCON_STATS"):
        with open(_env("ROBOCON_STATS"), "w", encoding="utf-8") as f:
            json.dump(_stats(), f)


def end_run(notice):
    """End the run as the robot would at its time limit."""
    print(notice, flush=True)
    _finish()
    sys.stdout.flush()
    os._exit(0)


def install():
    global _installed, _trace_file, _scenario, _clock, _profiler
    if _installed or not any(_env(k) for k in ("ROBOCON_TRACE", "ROBOCON_STATS", "ROBOCON_SCENARIO", "ROBOCON_SEED", "ROBOCON_FAST", "ROBOCON_PROFILE")):
        return
    _installed = True
    if _env("ROBOCON_SEED"):
        random.seed(int(_env("ROBOCON_SEED")))
    if _env("ROBOCON_SCENARIO"):
        with open(_env("ROBOCON_SCENARIO"), encoding="utf-8") as f:
            _scenario = json.load(f)
    if _env("ROBOCON_TRACE"):
        _trace_file = open(_env("ROBOCON_TRACE"), "w", encoding="utf-8", buffering=1)
    fast = _env("ROBOCON_FAST") == "1"
    limits = [(float(_env("ROBOCON_TIME_LIMIT")), TIME_LIMIT_NOTICE)] if _env("ROBOCON_TIME_LIMIT") else []
    if _env("ROBOCON_MODE") == "comp":
        limits.append((float(_env("ROBOCON_COMP_LIMIT", "180")), COMP_LIMIT_NOTICE))
    limit, notice = min(limits) if fast and limits else (None, None)
    _clock = _Clock(fast, limit, notice)
    if fast:
        _install_virtual_clock()
    atexit.register(_finish)
    # The fake core stops a run with SIGTERM before SIGKILL, so the stats still get written.
    if hasattr(signal, "SIGTERM"):
        signal.signal(signal.SIGTERM, lambda *_: end_run("[robocon] stopped"))
    if _env("ROBOCON_PROFILE"):
        import cProfile

        _profiler = cProfile.Profile()
        _profiler.enable()


install()
