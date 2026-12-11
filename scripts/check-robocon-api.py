#!/usr/bin/env python3
"""Check that our copies of the robocon API still match the real library.

    python3 scripts/check-robocon-api.py <checkout of systemetric/robot>

Compares, by name only:
- extension/typings/robocon: the .pyi stubs behind code completion
- fake-core/stub/robocon:     the fake library the fake core runs code with

For each of robocon, robocon.brain, robocon.vision and robocon.game, every name
the library exports (its __all__, or else its public top-level names) must be in
our copy, and every public name in our copy must exist in the library. The same
goes for the public members of each class our copy defines. Exits 1 on any
difference, listing them all.
"""
import ast
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
MODULES = ["robocon", "robocon.brain", "robocon.vision", "robocon.game"]

# Library names our copies leave out on purpose: internals that student code
# shouldn't touch.
OMITTED_NAMES = {"robocon.game": {"POEM_ON_STARTUP"}}
OMITTED_MEMBERS = {
    "IO": {"bus"},
    "GreenGiantMotors": {"enable_motors", "power_scaling_factor"},
}
# Names that are only ours: a type alias, and focal_lengths, which every
# camera class in the library has but PhyCamera doesn't declare.
OURS_ONLY_NAMES = {"PinMode"}
OURS_ONLY_MEMBERS = {"PhyCamera": {"focal_lengths"}}


def module_file(root: Path, module: str) -> Path:
    base = root.joinpath(*module.split("."))
    for candidate in (base / "__init__.pyi", base / "__init__.py", base.with_suffix(".pyi"), base.with_suffix(".py")):
        if candidate.exists():
            return candidate
    raise FileNotFoundError(f"{module} not found under {root}")


def parse(path: Path) -> ast.Module:
    return ast.parse(path.read_text(encoding="utf-8"), filename=str(path))


def exported(tree: ast.Module) -> set[str] | None:
    for node in tree.body:
        if isinstance(node, ast.Assign) and any(isinstance(t, ast.Name) and t.id == "__all__" for t in node.targets):
            return {elt.value for elt in node.value.elts if isinstance(elt, ast.Constant)}
    return None


def top_level(tree: ast.Module, robocon_imports_only: bool = False) -> set[str]:
    """Public names bound at the top of a module, leaving out imported modules.
    With robocon_imports_only, names imported from other packages (typing, say) are left out too."""
    names: set[str] = set()
    for node in tree.body:
        if isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef, ast.ClassDef)):
            names.add(node.name)
        elif isinstance(node, ast.Assign):
            names.update(t.id for t in node.targets if isinstance(t, ast.Name))
        elif isinstance(node, ast.AnnAssign) and isinstance(node.target, ast.Name):
            names.add(node.target.id)
        elif isinstance(node, ast.ImportFrom):
            if robocon_imports_only and node.level == 0 and not (node.module or "").startswith("robocon"):
                continue
            names.update(a.asname or a.name for a in node.names if a.name != "*")
    return {n for n in names if not n.startswith("_") and n != "__all__"}


def members(cls: ast.ClassDef) -> set[str]:
    """Public members: methods, properties, class attributes and `self.x = ...` in methods."""
    names: set[str] = set()
    for node in cls.body:
        if isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef)):
            names.add(node.name)
            for sub in ast.walk(node):
                targets = sub.targets if isinstance(sub, ast.Assign) else [sub.target] if isinstance(sub, ast.AnnAssign) else []
                for t in targets:
                    if isinstance(t, ast.Attribute) and isinstance(t.value, ast.Name) and t.value.id == "self":
                        names.add(t.attr)
        elif isinstance(node, ast.Assign):
            names.update(t.id for t in node.targets if isinstance(t, ast.Name))
        elif isinstance(node, ast.AnnAssign) and isinstance(node.target, ast.Name):
            names.add(node.target.id)
    return {n for n in names if not n.startswith("_")}


def classes(root: Path) -> dict[str, tuple[set[str], list[str]]]:
    """Every class in a package, by name: its own members and its base classes' names.
    A `namedtuple("X", (...))` assignment counts as a class with those fields."""
    found: dict[str, tuple[set[str], list[str]]] = {}
    for path in sorted(root.rglob("*.py*")):
        if path.suffix not in (".py", ".pyi"):
            continue
        for node in ast.walk(parse(path)):
            if isinstance(node, ast.ClassDef):
                bases = [b.id if isinstance(b, ast.Name) else b.attr for b in node.bases if isinstance(b, (ast.Name, ast.Attribute))]
                found.setdefault(node.name, (members(node), bases))
            elif (
                isinstance(node, ast.Assign)
                and isinstance(node.value, ast.Call)
                and getattr(node.value.func, "id", None) == "namedtuple"
                and len(node.value.args) == 2
                and isinstance(node.value.args[1], (ast.Tuple, ast.List))
            ):
                fields = {e.value for e in node.value.args[1].elts if isinstance(e, ast.Constant)}
                for t in node.targets:
                    if isinstance(t, ast.Name):
                        found.setdefault(t.id, (fields, []))
    return found


def all_members(name: str, table: dict[str, tuple[set[str], list[str]]]) -> set[str]:
    own, bases = table.get(name, (set(), []))
    result = set(own)
    for base in bases:
        result |= all_members(base, table)
    return result


def compare(label: str, ours_root: Path, upstream_root: Path) -> list[str]:
    problems: list[str] = []
    theirs_classes = classes(upstream_root / "robocon")
    # Our copies may define a class in the package that the library keeps in a submodule.
    anywhere = set(theirs_classes) | {n for p in (upstream_root / "robocon").rglob("*.py") for n in top_level(parse(p))}
    for module in MODULES:
        theirs_tree = parse(module_file(upstream_root, module))
        ours_tree = parse(module_file(ours_root, module))
        required = (exported(theirs_tree) or top_level(theirs_tree)) - OMITTED_NAMES.get(module, set())
        ours = top_level(ours_tree, robocon_imports_only=True) | (exported(ours_tree) or set())
        for name in sorted(required - ours):
            problems.append(f"{label}: {module}.{name} is in the library but missing here")
        for name in sorted(ours - anywhere - OURS_ONLY_NAMES):
            problems.append(f"{label}: {module}.{name} is here but not in the library")

    ours_classes = classes(ours_root / "robocon")
    for name in sorted(n for n in ours_classes if not n.startswith("_")):
        if name not in theirs_classes:
            problems.append(f"{label}: class {name} is here but not in the library")
            continue
        theirs = all_members(name, theirs_classes)
        ours = all_members(name, ours_classes)
        for member in sorted(theirs - ours - OMITTED_MEMBERS.get(name, set())):
            problems.append(f"{label}: {name}.{member} is in the library but missing here")
        for member in sorted(ours - theirs - OURS_ONLY_MEMBERS.get(name, set())):
            problems.append(f"{label}: {name}.{member} is here but not in the library")
    return problems


def main() -> int:
    if len(sys.argv) != 2:
        print(__doc__)
        return 2
    upstream = Path(sys.argv[1])
    problems = compare("stubs", ROOT / "extension" / "typings", upstream) + compare("fake core", ROOT / "fake-core" / "stub", upstream)
    for p in problems:
        print(p)
    if problems:
        print(f"\n{len(problems)} difference(s) from the robocon library at {upstream}.")
        return 1
    print("The stubs and the fake core match the robocon library.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
