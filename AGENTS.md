# Working on Robocon for VS Code

A VS Code extension for RoboCon Gen 2 BrainBoxes (Shepherd v5), plus a fake robot to test it against. [PLAN.md](PLAN.md) is the design: read the section for the part you are changing first, and keep it up to date.

## Check your work

```sh
npm install
npm run check   # lint, build, unit tests, contract tests against the fake core, and pyright on the robocon stubs
```

Run it before every commit. It needs Node 22 and `python3`; no BrainBox is needed.

## Layout

- `extension/src/shepherd/`: the only code that knows the Shepherd v5 API.
- `extension/src/run/`: the run session, zipping, log parsing. No `vscode` imports here, so the CLI can reuse it.
- `extension/src/agent/` and `extension/src/cli.ts`: the `robocon` command line for coding agents (M8).
- `extension/src/ui/`, `extension/src/extension.ts`: everything that needs VS Code.
- `extension/typings/robocon/`: `.pyi` stubs for the student-facing `robocon` library.
- `fake-core/`: the fake Shepherd server, and in `stub/` the fake `robocon` library it runs student code with (`_robocon_sim.py` adds tracing, scenarios and the virtual clock).
- `test/contract/`: API tests that also run against a real brain (`ROBOT_URL=http://robot.local`).

## Rules

- Nothing changes on the Pi, and only the v5 API is supported. Never read, write or delete `blocks.json`.
- Keep the stubs, the fake library and `systemetric/robot` in step: `scripts/check-robocon-api.py` checks the names.
- Runtime dependencies stay `ws` and `fflate`.
