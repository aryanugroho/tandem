import { execFile } from "node:child_process";
import { accessSync, constants, copyFileSync, existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { statfs } from "node:fs/promises";
import { homedir } from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import type { StorageUse } from "@tandem/core";
import { ensureStorage } from "@tandem/store";
import { canonicalPath, isNeverRead } from "@tandem/tools";

/** What du could measure: a folder it cannot read, or one that is gone, does not spoil the rest. */
async function measure(folders: string[]): Promise<string> {
  try {
    // du counts what is on disk and does not follow links.
    return (await promisify(execFile)("/usr/bin/du", ["-sk", ...folders], { timeout: 60_000 })).stdout;
  } catch (error) {
    return (error as { stdout: string }).stdout;
  }
}

const running = new Map<string, Promise<StorageUse>>();

/** The folders that are really there, as they are. */
function foldersIn(root: string): string[] {
  // shortcut: a dozen folders is what a folder like this holds; the page shows the first 40 and does not say more exist.
  return readdirSync(root, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && !entry.name.startsWith("."))
    .map((entry) => entry.name)
    .sort()
    .slice(0, 40);
}

async function read(root: string, own: string): Promise<StorageUse> {
  const names = foldersIn(root);
  // du prints in the order it was asked, and leaves out a folder that went away meanwhile.
  const folders = (names.length ? await measure(names.map((name) => path.join(root, name))) : "")
    .split("\n")
    .filter(Boolean)
    .map((line) => {
      const [kilobytes, folder] = line.split("\t");
      return { name: path.basename(folder!), bytes: Number(kilobytes) * 1024 };
    });
  const disk = await statfs(root);
  return { root, own, folders, used: folders.reduce((sum, folder) => sum + folder.bytes, 0), free: disk.bavail * disk.bsize };
}

/** How much the folder holds, folder by folder, and how much room its disk has left. `own` is where Tandem keeps its own files. */
export function storageUse(root: string | undefined, own: string): Promise<StorageUse> {
  const none = { root: null, own, folders: [], used: 0, free: 0 };
  if (!root) return Promise.resolve(none);
  // Coming back to the page while it is still being measured does not measure twice.
  let use = running.get(root);
  if (!use) running.set(root, (use = read(root, own).catch(() => none).finally(() => running.delete(root))));
  return use;
}

const chosenIn = (dataDirectory: string) => path.join(dataDirectory, "storage-folder");

/** The storage folder the user picked, if they picked one. */
export function chosenStorage(dataDirectory: string): string | undefined {
  const file = chosenIn(dataDirectory);
  const folder = existsSync(file) ? readFileSync(file, "utf8").trim() : "";
  // A folder that has gone is not used: nothing of Tandem's lives there.
  return folder && existsSync(folder) ? folder : undefined;
}

/** Where programs live: a folder agents may write must not be one of these, or a command could replace a tool the daemon runs. */
const systemFolders = ["/usr", "/opt", "/bin", "/sbin", "/etc", "/System", "/Library", "/Applications"];

const within = (folder: string, other: string) => folder === other || folder.startsWith(other + path.sep);

/**
 * Remembers which folder the user keeps their work in, from the next start on. It is used as it is: Tandem adds
 * nothing to it, agents read all of it, and they change something only in a project's own folders. Nothing of
 * Tandem's own, of the user's secrets or their whole home may overlap it.
 */
export function chooseStorage(dataDirectory: string, folder: string, denied: string[]): string | undefined {
  if (!path.isAbsolute(folder)) return undefined;
  try {
    // Followed through links, so what is checked is what agents would get.
    const root = canonicalPath(folder);
    if (within(canonicalPath(homedir()), root) || isNeverRead(root) || systemFolders.some((each) => within(root, each))) return undefined;
    if (denied.map((each) => canonicalPath(each)).some((each) => within(root, each) || within(each, root))) return undefined;
    // Readable and writable, and a folder: a file or a locked folder throws here and is refused.
    readdirSync(root);
    accessSync(root, constants.W_OK);
    // The settings go along, so a move to another folder keeps what was set.
    const before = chosenStorage(dataDirectory);
    adoptSettings(before ? path.join(before, ".tandem") : dataDirectory, path.join(root, ".tandem"), dataDirectory);
    writeFileSync(chosenIn(dataDirectory), root, { mode: 0o600 });
    return root;
  } catch {
    // Not there, not a folder, or not ours to read or write.
    return undefined;
  }
}

/** Tandem's own files, away from the user's folders. */
export function openStorage(root: string): string {
  return ensureStorage(root);
}

const settingFiles = ["agents.json", "permissions.json", "mcp.json", "custom-agents.json", "housekeeping.json"];

/**
 * The folder for the user's own settings, a hidden one inside theirs, with what is missing copied in from `from` (the
 * folder they were in before). It is kept out of git, and a link, a folder that is not the user's, a link inside it, or
 * one that cannot be written is not trusted: the data folder is used instead.
 */
export function adoptSettings(from: string, folder: string, dataDirectory = from): string {
  try {
    const found = lstatSync(folder, { throwIfNoEntry: false });
    if (found && (!found.isDirectory() || found.uid !== process.getuid!())) return dataDirectory;
    mkdirSync(folder, { recursive: true, mode: 0o700 });
    if (readdirSync(folder, { withFileTypes: true }).some((entry) => entry.isSymbolicLink())) return dataDirectory;
    for (const name of settingFiles) {
      const source = path.join(from, name);
      const target = path.join(folder, name);
      if (from !== folder && existsSync(source) && !existsSync(target)) copyFileSync(source, target, constants.COPYFILE_EXCL);
    }
    // A workspace that is a git repository never commits the settings.
    writeFileSync(path.join(folder, ".gitignore"), "*\n", { flag: "a" });
    return folder;
  } catch {
    return dataDirectory;
  }
}
