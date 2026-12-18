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

async function read(root: string): Promise<StorageUse> {
  const sizes = new Map(
    (await measure(storageDirectories.map((name) => path.join(root, name))))
      .split("\n")
      .filter(Boolean)
      .map((line) => {
        const [kilobytes, folder] = line.split("\t");
        return [path.basename(folder!), Number(kilobytes) * 1024];
      }),
  );
  const folders = storageDirectories.flatMap((name) => (sizes.has(name) ? [{ name: name as string, bytes: sizes.get(name)! }] : []));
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

const within = (folder: string, other: string) => folder === other || folder.startsWith(other + path.sep);

const contents = (folder: string) => readdirSync(folder).filter((name) => name !== ".DS_Store");

/** Empty, or holding nothing but Tandem's own folders. */
const onlyOurs = (folder: string) => contents(folder).every((name) => (storageDirectories as readonly string[]).includes(name));

/** Whether anything was put into storage yet, imports and memory included. */
export function holdsWork(root: string): boolean {
  return storageDirectories.some((name) => existsSync(path.join(root, name)) && contents(path.join(root, name)).length > 0);
}

/**
 * Remembers where to keep storage from the next start on. Agents may read and write all of it, so it is a folder
 * with nothing else in it: a folder with other things gets a Tandem folder inside, and nothing of Tandem's own,
 * of the user's secrets or their whole home may overlap it. It is made now, so a start cannot find it unusable.
 */
export function chooseStorage(dataDirectory: string, folder: string, denied: string[]): string | undefined {
  if (!path.isAbsolute(folder)) return undefined;
  try {
    const picked = canonicalPath(folder);
    // Followed through links, so what is checked is what agents would get.
    const root = onlyOurs(picked) ? picked : canonicalPath(path.join(picked, "Tandem"));
    if (within(canonicalPath(homedir()), root) || isNeverRead(root)) return undefined;
    if (denied.map((each) => canonicalPath(each)).some((each) => within(root, each) || within(each, root))) return undefined;
    if (existsSync(root) && !onlyOurs(root)) return undefined;
    ensureStorage(root);
    for (const name of storageDirectories) accessSync(path.join(root, name), constants.W_OK);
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
