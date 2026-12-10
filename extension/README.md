# Robocon Dashboard

VS Code extension for running and monitoring a Robocon robot (Shepherd v5) from the editor.

## Commands

- **Robocon: Add Robot** – register a robot.
- **Robocon: Run / Stop / Restart** – control the robot's code run.
- **Robocon: Select Zone and Mode** – choose the arena zone and mode.
- **Robocon: Show Log** – open the run log terminal and saved logs.

## Settings

- `robocon.host` – robot hostname or IP (default `robot.local`).

## Install

Download `robocon-dashboard-<version>.vsix` from the
[releases page](https://github.com/Herator2/robocon-dashboard/releases), then run:

```
code --install-extension robocon-dashboard-<version>.vsix
```

or use Extensions → ⋯ → Install from VSIX….
