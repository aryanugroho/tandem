import { execFile } from "node:child_process";
import { promisify } from "node:util";

const applications = {
  cursor: ["-a", "Cursor"],
  vscode: ["-a", "Visual Studio Code"],
  terminal: ["-a", "Terminal"],
  finder: [],
};

export type Editor = keyof typeof applications;

export const isEditor = (value: unknown): value is Editor => typeof value === "string" && Object.hasOwn(applications, value);

/** Opens a web page in the user's browser. */
export async function openPage(url: string, opener = "/usr/bin/open"): Promise<void> {
  await promisify(execFile)(opener, [url], { timeout: 30_000 });
}

/** Shows a file in Finder. It is only pointed at: opening it could run it. */
export async function reveal(file: string, opener = "/usr/bin/open"): Promise<void> {
  await promisify(execFile)(opener, ["-R", file], { timeout: 30_000 });
}

/** Opens a folder, or a file in an editor, in one of the apps above. Only the user asks for this; it is not an agent's tool. */
export async function openWith(app: Editor, target: string, opener = "/usr/bin/open"): Promise<void> {
  await promisify(execFile)(opener, [...applications[app], target], { timeout: 30_000 });
}
