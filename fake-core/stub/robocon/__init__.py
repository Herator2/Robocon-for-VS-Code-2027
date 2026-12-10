"""Stub `robocon` package for the fake core.

Every attribute, call, item access and assignment is accepted and logged to
stdout, so student code runs unchanged on a laptop with no hardware.
The zone and mode of the run are exposed as `zone` and `mode`.
"""
import os

zone = os.environ.get("ROBOCON_ZONE", "red")
mode = os.environ.get("ROBOCON_MODE", "dev")


class _Stub:
    def __init__(self, path):
        object.__setattr__(self, "_path", path)

    def __getattr__(self, name):
        if name.startswith("__"):
            raise AttributeError(name)
        return _Stub(f"{self._path}.{name}")

    def __setattr__(self, name, value):
        print(f"[robocon] {self._path}.{name} = {value!r}", flush=True)

    def __getitem__(self, key):
        return _Stub(f"{self._path}[{key!r}]")

    def __setitem__(self, key, value):
        print(f"[robocon] {self._path}[{key!r}] = {value!r}", flush=True)

    def __iter__(self):
        return iter(())

    def __call__(self, *args, **kwargs):
        shown = [repr(a) for a in args] + [f"{k}={v!r}" for k, v in kwargs.items()]
        print(f"[robocon] {self._path}({', '.join(shown)})", flush=True)
        return _Stub(f"{self._path}()")

    def __repr__(self):
        return f"<robocon stub {self._path}>"


def __getattr__(name):
    if name.startswith("__"):
        raise AttributeError(name)
    return _Stub(name)
