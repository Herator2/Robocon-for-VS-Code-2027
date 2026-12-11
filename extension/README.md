# Robocon for VS Code

VS Code extension for running and monitoring a Robocon robot (Shepherd v5) from the editor.

> [!NOTE]
> This is an unofficial, community-made tool. It is not affiliated with or endorsed by the RoboCon organisers or systemetric.

## Commands

- **Robocon: Add Robot** – register a robot.
- **Robocon: Run / Stop / Restart** – control the robot's code run.
- **Robocon: Select Zone and Mode** – choose the arena zone and mode.
- **Robocon: Show Log** – open the run log terminal and saved logs.
- **Robocon: Turn On / Turn Off Code Completion for robocon** – completions, hover docs and type checking for the `robocon` library.
- **Robocon: Set Up for AI Agents** – lets coding agents (Claude Code, Gemini CLI, Codex) run and measure your code; see below.

## Coding agents

**Robocon: Set Up for AI Agents** writes `.robocon/bin/robocon`, a command that runs your code on a fake robot on this computer using VS Code's own Node, so nothing else needs installing (Python 3 is needed for the fake robot). It also writes an `AGENTS.md` explaining it, imported by `CLAUDE.md` and `GEMINI.md`.

- `robocon run --json` runs `main.py` and prints the outcome, any traceback, `@@plot` values and timings.
- `robocon compare --base HEAD --json` runs the committed code and your changes with the same sensor readings, and reports whether what the robot does changed and whether it got faster.
- `--target robot.local` uses the real robot instead, when it is reachable. Agents take turns on it.

On the fake robot, `time.sleep` takes no real time, so a 3-minute comp run takes about a second, and sensors follow `.robocon/scenarios/default.json`.

## Writing robot code

With Microsoft's Python extension (Pylance) installed, the extension can add type hints for the `robocon` library, so `I.motors`, `I.gpio[0].mode` and `C.capture()` complete and show their docs on hover. It asks once per workspace, then adds its hints to `python.analysis.extraPaths` in `.vscode/settings.json`. Turning it off removes them again.

Snippets: `rc-init` (imports, `IO()` and `Camera()`), `rc-markers`, `rc-zone`, `rc-ultrasound`, `rc-encoder` and `rc-plot` (live dashboard plots), plus `sheep-name`, `sheep-12v`, `sheep-5v` and `sheep-servo` for the `#::sheep:` header, whose keys and values also complete as you type.

The robot has fixed versions of its libraries, such as numpy 1.23 and scipy 1.9 (see [Libraries](https://docs.robocon.uk/programming/libraries/)). Code that runs on a newer version on your computer may not run on the robot, so to test locally, install the same versions in a virtual environment.

Robot code is also checked for mistakes that would only show up on the robot, each with a link to the docs: the old `robot` library (with a quick fix to update it), a second `IO()` or `Camera()`, motor and pin numbers out of range, servos moved before their mode is set, and imports of packages the robot doesn't have.

## Settings

- `robocon.host` – robot hostname or IP (default `robot.local`).
- `robocon.typeHints` – `ask` (default), `on` or `off`: whether to add the `robocon` type hints to `python.analysis.extraPaths`.

## Install

Download `robocon-vscode-<version>.vsix` from the
[releases page](https://github.com/Herator2/Robocon-for-VS-Code-2027/releases), then run:

```
code --install-extension robocon-vscode-<version>.vsix
```

or use Extensions → ⋯ → Install from VSIX….
