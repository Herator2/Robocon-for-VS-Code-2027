# Robocon for VS Code: plan

A VS Code extension that replaces the in-browser Sheep editor for RoboCon Gen 2
BrainBoxes. Students edit in VS Code, push the code to the robot, run it and
watch the logs, with or without a second Wi-Fi adapter.

## Constraints
- **Nothing changes on the Pi.** The extension is only a client of what Shepherd
  v5 already exposes (github.com/systemetric/shepherd, master).
- **The Shepherd v5 API is the only target.** The older v4 (Python) API is not
  supported.
- **No Blockly.** `blocks.json` is never read, written or deleted, and Blockly
  projects are left out of listings and imports.
- **It must be fully testable without a BrainBox**, using the fake core below.
- **Platforms:** Ubuntu is the main one; macOS and Windows are supported.

## What the extension builds on (Shepherd v5, checked against its source)
| Surface | Use |
|---|---|
| `POST /upload/file` (multipart zip, `main.py` at the root) | Push code. Always send a zip, which replaces the robot's code folder. |
| `POST /control/start` JSON `{zone: red\|yellow\|green\|blue, mode: dev\|comp}`; `POST /control/stop`; `POST /control/reset` | Run, Stop and Restart |
| WS `:5001/user/state` → `{"state": init\|ready\|running\|post_run\|patch}` | Run state. The docs wrongly name this `robot/status`. |
| WS `:5001/robot/log` (replays the current run's log on connect, clears with `\x1b[2J`) | Log terminal, saved logs, reattaching after a disconnect |
| WS `:5001/camera` (base64 frames) | Camera panel |
| WS `:10100` status summary, plus `{service}/status` messages | Robot health |
| `/files/{list,load,save,delete}` | Import from and sync with the robot's project storage, Python files only |
| `/upload/team-image`, `/patch/upload` | Team image and patch commands |
| `/docs/`, `/docs/assets/Rulebook.pdf` | Offline copy of the docs, used while the robot's Wi-Fi is the only network |
| `#::sheep:KEY:VAL` header lines in `main.py` | Editor support for `project_name`, `enable_12v`, `enable_5v`, `servoN_pos` |
| HARDWARE REPORT printed at the start of each run | Hardware panel (battery, board version, motor driver, warnings) |

v5 has no CORS, which is fine because the extension makes all its requests from Node.

## Repository layout
```
extension/            VS Code extension (TypeScript)
  src/shepherd/       HTTP client and WebSocket topic subscriptions (the only code that knows the API)
  src/network/        reachability check plus OS backends: nmcli (Linux), netsh (Windows), networksetup (macOS)
  src/run/            run session: zip → upload → wait for ready → start → stream → stop
  src/ui/             sidebar (the main way in), status bar, log terminal, dashboard webview
fake-core/            fake Shepherd v5 server (Node) and stub `robocon` Python package
test/contract/        API contract tests that run against any Shepherd URL (the fake, or a real brain)
```
Runtime dependencies stay minimal: `ws` for WebSockets and `fflate` for zips.
HTTP uses Node's built-in `fetch` and `FormData`.

## Networking
The extension never touches the network if `robot.local` is already reachable.
Otherwise it uses one of two modes, set per robot:

- **Dongle (optional):** join the robot's network on a named second adapter and
  stay connected. On Linux, also set `ipv4.never-default` so internet traffic
  stays on the main Wi-Fi.
- **Switch (default):** remember the current network, join the robot's network,
  wait until `robot.local` resolves and the API answers, upload and start, then
  return to the original network. The return happens either immediately ("push
  and go") or when the user clicks Disconnect ("push and watch"). Because v5
  replays the current run's log, "Reattach" after returning still shows the
  whole run.

Each robot is set up with an "Add Robot" command: SSID (`RoboConYYYY-XXXX`), a
password kept in VS Code's secret storage, the mode, and the dongle interface if
there is one.

Known OS risks:
- **macOS:** newer versions make reading the current SSID unreliable, so fall back
  to a saved "home network" setting.
- **macOS:** most USB Wi-Fi dongles have no driver, so Mac users will usually
  need switch mode.
- **Windows:** a profile has to be created from generated XML before connecting.

## Testing without a board
1. **Unit tests:**
   - the API client, against recorded payloads
   - zip building
   - log parsing (hardware report, tracebacks, `@@plot` telemetry)
   - `#::sheep:` header parsing
   - the network backends: commands are built and real `nmcli`, `netsh` and
     `networksetup` output parsed from fixtures, through an injected command
     runner
2. **The fake core** is a Node implementation of the v5 HTTP and WebSocket API:
   - HTTP on 127.0.0.1:8080, WebSockets on 5001 and 10100.
   - It follows the real run states: upload or reset → `ready` → start →
     `running` → `post_run` → `ready`.
   - It runs the uploaded `main.py` with local `python3`, using a stub
     `robocon` package whose calls are no-ops that get logged. Prints and
     exceptions are therefore real, and traceback paths are rewritten to
     `/var/shepherd/usercode/current/`.
   - It prints a fake HARDWARE REPORT and enforces the comp-mode timeout, which
     can be shortened for tests.
   - Fault injection through `/__fake/*`: low battery, a service going offline,
     a dropped WebSocket, HTTP 500s, slow uploads, a physical start-button
     press.
3. **Contract tests** run against the fake core in CI. Pointed at
   `ROBOT_URL=http://robot.local`, they run against a real brain once boards
   are available.
4. **Extension end-to-end tests** use `@vscode/test-electron` against the fake
   core: Add Robot → Run → logs appear → Stop.
5. **Manual Wi-Fi test without a board:** make a hotspot named
   `RoboCon2027-TEST` on a spare dongle or a phone. Run the fake core behind it
   and publish `robot.local` with `avahi-publish`. Then test both modes for
   real.
6. **Optional, later:** a Docker conformance target running the real Shepherd v5
   (`shepherd-app`, `shepherd-ws`, `shepherd-run`, plus hopper and mosquitto).
   GPIO is skipped and a stub usercode script is used. The same contract tests
   run against it, which keeps the fake core honest.

## Milestones
1. **M0 Scaffold:** npm workspaces, TypeScript, lint, and CI for unit and contract tests.
2. **M1 Fake core:** server, run states, the stub `robocon` package, fault injection, and passing contract tests.
3. **M2 Core loop:**
   - Add Robot and the reachability check
   - Run, Stop and Restart, with a "save all files before running" checkbox (`robocon.saveBeforeRun`), since Run zips the files on disk
   - a zone and mode picker
   - a log terminal that saves each run's log to `.robocon/logs/`
   - a status bar showing run state, the comp countdown and health

   Tested end to end against the fake core.
4. **M3 Networking:** dongle and switch modes, the three OS backends, return to the original network, Reattach.
5. **M4 Debugging (done):** clickable tracebacks mapped to workspace files, the hardware/battery panel, the camera panel with snapshots and recording, live `@@plot` telemetry.
6. **M5 Workflow (done):**
   - import from and optionally sync with the robot's project storage (Python only)
   - `#::sheep:` header snippets, hover help and validation
   - docs and rulebook (online, or the robot's copy while on its Wi-Fi only)
   - team image upload
   - patch upload, behind a confirmation dialog
7. **M6 Hardware session:** run the contract tests on a real Gen 2 brain and check what couldn't be checked without one:
   - whether the robot's DHCP pushes a default route
   - how long mDNS takes to resolve
   - how log replay behaves
   - the timing of `user/state` changes
   - macOS dongle drivers

   Found on 2026-12-11 (Gen 2 brain, Linux, USB dongle), with all contract tests passing on it:
   - The robot's DHCP **does** push a default route (`via 192.168.4.1`), so dongle mode needs never-default.
     Dongle mode now keeps its own NetworkManager connection, `<ssid> (Robocon dongle)`, set up before it
     connects; reusing the SSID's name changed the user's own profile for it instead.
   - `robot.local` resolves in under 0.1 s once joined; the API answers about 0.5 s after `nmcli` starts.
   - The run state after a run is `postrun`, not `post_run`.
   - A client connecting after a run gets the log replayed.
   - Still to check: macOS dongle drivers, and the hardware report's wording when something is wrong.

## M4 formats
- **Tracebacks:** `File "/var/shepherd/usercode/current/x.py", line N` in the log terminal opens the workspace's `x.py` at line N. Paths that would leave the workspace are ignored.
- **Plots:** student code prints `@@plot <series> <number>` on its own line. The dashboard draws the last 1000 values per series and clears them when the robot clears its log.
- **Hardware panel:** the `Key: value` lines of the HARDWARE REPORT (the Gen 2 layout, checked in M6: `------HARDWARE REPORT------`, `Battery Voltage: 11.95v`, then a verdict line under the closing rule). Any verdict but `Hardware looks good` is shown as a warning; the wording of a bad verdict is still unconfirmed. The last report is kept after the log clears.
- **Camera:** the `camera` topic's base64 frames. Snapshots go to `.robocon/snapshots/`. Recordings are numbered images in `.robocon/recordings/<time>/`, since an encoder would be a heavy dependency. The extension only connects to the camera while the dashboard is open.

## M7 Editor support for the robocon library
- **Stubs:** `extension/typings/robocon/` holds `.pyi` stubs for the student-facing API of `systemetric/robot` master (`robocon`, `robocon.brain`, `robocon.vision`, `robocon.game`), with docstrings and links taken from docs.robocon.uk. They are copied to the extension's global storage (a path that stays the same across updates) and added to the workspace's `python.analysis.extraPaths`, after asking once (`robocon.typeHints`). Like plain Python, the stubs don't let `import robocon` reach `robocon.brain`.
- **Checks** (`src/editor/robotLint.ts`, line-based with comments and strings blanked out): the old `robot` module, with a quick fix that rewrites to `IO`/`Camera`; `robocon.brain`/`robocon.vision` used after only `import robocon` (works on the robot only because `usercode.py` preloads them; quick fix adds the import); a second `IO()`/`Camera()`; literal motor numbers other than 0 and 1, pin numbers outside 0-3, motor powers outside -100..100 or between -1 and 1; a servo moved with no `PWM_SERVO` mode set in the file; imports that are neither stdlib, installed on the robot, nor in the project.
- **Snippets and completion:** `rc-init`, `rc-markers`, `rc-zone`, `rc-ultrasound`, `rc-encoder`, `rc-plot`; `#::sheep:` keys and `true`/`false` values complete inside the header. Hover docs for `robocon` come from the stubs' docstrings, which link to docs.robocon.uk.
- **Keeping it honest:** the fake core's `robocon` is a real package with the library's enums, constants and errors (`IndexError`, `IOError`, `RuntimeError`), so `from robocon.brain import IO` and `robocon.zone == robocon.TEAM.RED` behave as on a robot. Like the robot, `import robocon` reaches `robocon.brain` because it is preloaded. `test/stubs/docs_examples.py` holds the docs' examples: pyright checks it against the stubs (`npm run test:stubs`, with `mistakes.py` holding errors it must catch) and a unit test runs it on the fake. `scripts/check-robocon-api.py` compares the names in the stubs and the fake with `systemetric/robot`: CI uses the commit in `scripts/robocon-library.ref`, and a weekly workflow uses master, failing when the library moves on.
- **Docs vs code:** the docs call it `detection.id`; the library has `detection.tag_id`. The stubs follow the code.

## M5 notes
- **Projects:** `/files/list` never includes `main.py`, so import and save skip it. Only top-level `.py` files are touched, and both commands ask before overwriting. Syncing is manual (two commands), not automatic.
- **Headers:** only the unbroken run of `#::sheep:` lines at the top of a file counts. A line the robot would ignore or misread gets a warning marker. Snippets are `sheep-name`, `sheep-12v`, `sheep-5v` and `sheep-servo`.
- **Docs and rulebook** always open from docs.robocon.uk, except while the robot's Wi-Fi is this computer's only network (switch mode has borrowed the adapter, or the current Wi-Fi is the robot's): then they open the robot's copy. A dongle keeps the main Wi-Fi, so it doesn't count. **Team image** and **patch** are uploaded as multipart `file`; a patch asks for confirmation first.

## Non-goals
- Blockly
- Shepherd v4
- SSH, or any change on the brain
- running several robots at once from one window
