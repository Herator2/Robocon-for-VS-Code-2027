// Packages the VSIX numbered after the latest v0.Y.X release tag, so local and
// PR builds install as newer than the release they build on. package.json's
// version is a placeholder; git tags are the source of truth.
// Usage: node package.mjs [patch|minor]
import { execFileSync } from "node:child_process";
import { appendFileSync } from "node:fs";
import process from "node:process";

const bump = process.argv[2] ?? "patch";
if (bump !== "patch" && bump !== "minor") {
  throw new Error(`Unknown bump "${bump}", expected patch or minor`);
}

const last = execFileSync("git", ["tag", "--list", "v0.*.*", "--sort=-v:refname"], { encoding: "utf8" })
  .split("\n")[0]
  .trim();
let version = "0.0.1";
if (last) {
  const [, y, x] = last.slice(1).split(".").map(Number);
  version = bump === "minor" ? `0.${y + 1}.0` : `0.${y}.${x + 1}`;
}

execFileSync(
  "vsce",
  [
    "package",
    version,
    "--no-update-package-json",
    "--no-git-tag-version",
    "--no-dependencies",
    "--allow-missing-repository",
    "--out",
    `robocon-vscode-${version}.vsix`,
  ],
  { stdio: "inherit", shell: process.platform === "win32" },
);

if (process.env.GITHUB_ENV) appendFileSync(process.env.GITHUB_ENV, `VERSION=${version}\n`);
