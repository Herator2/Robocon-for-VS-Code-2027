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

/** How a project in the workspace or on the robot compares with the other side. */
export type ProjectSync = "same" | "different" | "local" | "robot";
export interface ProjectStatus {
  name: string;
  sync: ProjectSync;
}

/** Every project in the workspace or on the robot, sorted by name, with whether the two copies match. */
export async function compareProjects(client: ShepherdClient, root: string): Promise<ProjectStatus[]> {
  const onRobot = new Set(await robotProjects(client));
  const here = new Set(workspaceProjects(root));
  const names = [...new Set([...here, ...onRobot])].sort();
  return Promise.all(
    names.map(async (name): Promise<ProjectStatus> => {
      if (!onRobot.has(name)) return { name, sync: "local" };
      if (!here.has(name)) return { name, sync: "robot" };
      const same = (await client.loadProject(name)) === readFileSync(path.join(root, name), "utf8");
      return { name, sync: same ? "same" : "different" };
    }),
  );
}

export async function importProjects(client: ShepherdClient, root: string, names: string[]): Promise<void> {
  for (const name of names) writeFileSync(path.join(root, name), await client.loadProject(name));
}

export async function saveProjects(client: ShepherdClient, root: string, names: string[]): Promise<void> {
  for (const name of names) await client.saveProject(name, readFileSync(path.join(root, name), "utf8"));
}
