import { execFile } from "node:child_process";
import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { statfs } from "node:fs/promises";
import path from "node:path";
import { promisify } from "node:util";
import type { StorageUse } from "@tandem/core";
import { storageDirectories } from "@tandem/store";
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

/**
 * Remembers where to keep storage from the next start on. A folder that already holds other things gets
 * a Tandem folder inside it, and nothing of Tandem's own or of the user's secrets may overlap it.
 */
export function chooseStorage(dataDirectory: string, folder: string, denied: string[]): string | undefined {
  if (!path.isAbsolute(folder) || !statSync(folder, { throwIfNoEntry: false })?.isDirectory()) return undefined;
  const picked = canonicalPath(folder);
  const inside = readdirSync(picked).filter((name) => name !== ".DS_Store");
  const ours = inside.length === 0 || storageDirectories.every((name) => inside.includes(name));
  const root = ours ? picked : path.join(picked, "Tandem");
  if (picked === path.sep || isNeverRead(root) || denied.map((each) => canonicalPath(each)).some((each) => within(root, each) || within(each, root))) return undefined;
  writeFileSync(chosenIn(dataDirectory), root, { mode: 0o600 });
  return root;
}
