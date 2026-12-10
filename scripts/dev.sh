#!/usr/bin/env bash
# Build, open VS Code with the extension loaded on a sample robot folder, and run the fake core.
# The fake core runs in the foreground: stop this script to stop it. The extension reconnects on its own.
set -euo pipefail

root="$(cd "$(dirname "$0")/.." && pwd)"
port="${FAKE_CORE_HTTP_PORT:-8090}"
sample="$root/.dev/robot-code"

cd "$root"
npm run build

# A robot code folder pointed at the fake core, so the sidebar shows a configured robot.
mkdir -p "$sample/.vscode"
[ -f "$sample/main.py" ] || cp examples/plotting.py "$sample/main.py"
printf '{\n  "robocon.host": "127.0.0.1:%s",\n  "robocon.ssid": ""\n}\n' "$port" > "$sample/.vscode/settings.json"

code --new-window --extensionDevelopmentPath="$root/extension" "$sample"
FAKE_CORE_HTTP_PORT="$port" exec node fake-core/out/cli.js
