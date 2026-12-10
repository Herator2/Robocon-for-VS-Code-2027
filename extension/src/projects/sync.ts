import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import type { ShepherdClient } from "../shepherd/client";

/** `main.py` is what the robot runs and is never part of its project storage. */
const isProjectName = (name: string) => name.endsWith(".py") && name !== "main.py" && path.basename(name) === name && !name.startsWith(".");

/** Python projects on the robot that can be copied into the workspace. */
export async function robotProjects(client: ShepherdClient): Promise<string[]> {
  return (await client.listProjects()).filter(isProjectName);
}

/** Top-level Python projects in the workspace that can be saved to the robot. */
export function workspaceProjects(root: string): string[] {
  return readdirSync(root, { withFileTypes: true }).flatMap((e) => (e.isFile() && isProjectName(e.name) ? [e.name] : []));
}

export const existsInWorkspace = (root: string, name: string) => existsSync(path.join(root, name));

export async function importProjects(client: ShepherdClient, root: string, names: string[]): Promise<void> {
  for (const name of names) writeFileSync(path.join(root, name), await client.loadProject(name));
}

export async function saveProjects(client: ShepherdClient, root: string, names: string[]): Promise<void> {
  for (const name of names) await client.saveProject(name, readFileSync(path.join(root, name), "utf8"));
}
