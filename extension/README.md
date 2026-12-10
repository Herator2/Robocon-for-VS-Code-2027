# Robocon for VS Code

VS Code extension for running and monitoring a Robocon robot (Shepherd v5) from the editor.

> [!NOTE]
> This is an unofficial, community-made tool. It is not affiliated with or endorsed by the RoboCon organisers or systemetric.

## Commands

- **Robocon: Add Robot** – register a robot.
- **Robocon: Run / Stop / Restart** – control the robot's code run.
- **Robocon: Select Zone and Mode** – choose the arena zone and mode.
- **Robocon: Show Log** – open the run log terminal and saved logs.

## Settings

- `robocon.host` – robot hostname or IP (default `robot.local`).

## Install

Download `robocon-vscode-<version>.vsix` from the
[releases page](https://github.com/Herator2/Robocon-for-VS-Code-2027/releases), then run:

```
code --install-extension robocon-vscode-<version>.vsix
```

or use Extensions → ⋯ → Install from VSIX….
