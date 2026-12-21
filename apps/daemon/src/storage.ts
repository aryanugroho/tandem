import { execFile } from "node:child_process";
import { accessSync, constants, existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { statfs } from "node:fs/promises";
import { homedir } from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import type { StorageUse } from "@tandem/core";
import { ensureStorage, storageDirectories } from "@tandem/store";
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

/** The folders that are really there: Tandem's own first, then the user's, as they are. */
function foldersIn(root: string): string[] {
  const present = readdirSync(root, { withFileTypes: true }).filter((entry) => entry.isDirectory()).map((entry) => entry.name);
  const own: readonly string[] = storageDirectories;
  // shortcut: a dozen folders is what a storage folder holds; the page shows the first 40 and does not say more exist.
  const others = present.filter((name) => !own.includes(name) && !(name.startsWith(".") && name !== ".worktrees")).sort();
  return [...storageDirectories.filter((name) => present.includes(name)), ...others].slice(0, 40);
}

async function read(root: string): Promise<StorageUse> {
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
  return { root, folders, used: folders.reduce((sum, folder) => sum + folder.bytes, 0), free: disk.bavail * disk.bsize };
}

/** How much the storage folder holds, folder by folder, and how much room its disk has left. */
export function storageUse(root: string): Promise<StorageUse> {
  // Coming back to the page while it is still being measured does not measure twice.
  let use = running.get(root);
  if (!use) running.set(root, (use = read(root).finally(() => running.delete(root))));
  return use;
}

const chosenIn = (dataDirectory: string) => path.join(dataDirectory, "storage-folder");

/** The storage folder the user picked, if they picked one. */
export function chosenStorage(dataDirectory: string): string | undefined {
  const file = chosenIn(dataDirectory);
  return existsSync(file) ? readFileSync(file, "utf8").trim() || undefined : undefined;
}

/** Where programs live: a folder agents may write must not be one of these, or a command could replace a tool the daemon runs. */
const systemFolders = ["/usr", "/opt", "/bin", "/sbin", "/etc", "/System", "/Library", "/Applications"];

const within = (folder: string, other: string) => folder === other || folder.startsWith(other + path.sep);

const contents = (folder: string) => readdirSync(folder).filter((name) => name !== ".DS_Store");

/**
 * Whether anything was put into storage yet, imports and memory included.
 * shortcut: a user folder that already has projects/, memory/ and the like counts as work, so it cannot be moved away from; narrow it when someone hits that.
 */
export function holdsWork(root: string): boolean {
  return storageDirectories.some((name) => existsSync(path.join(root, name)) && contents(path.join(root, name)).length > 0);
}

/**
 * Remembers where to keep storage from the next start on. A folder the user already has is used as it is: nothing is
 * added to it until Tandem needs it, and what was there is read like the rest. Agents ask before they change it
 * (see foreignEntries). Nothing of Tandem's own, of the user's secrets or their whole home may overlap it.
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
    writeFileSync(chosenIn(dataDirectory), root, { mode: 0o600 });
    return root;
  } catch {
    // Not there, not a folder, or not ours to read or write.
    return undefined;
  }
}

/** A picked folder that has gone is said plainly: starting elsewhere would split the user's work in two. */
export function openStorage(dataDirectory: string, root: string): string {
  try {
    return ensureStorage(root);
  } catch (error) {
    if (chosenStorage(dataDirectory) !== root) throw error;
    throw new Error(`The storage folder ${root} cannot be opened. Reconnect its drive, or delete ${chosenIn(dataDirectory)} to go back to ~/Tandem.`);
  }
}
