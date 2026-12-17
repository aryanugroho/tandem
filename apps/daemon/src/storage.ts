import { execFile } from "node:child_process";
import { statfs } from "node:fs/promises";
import path from "node:path";
import { promisify } from "node:util";
import type { StorageUse } from "@tandem/core";
import { storageDirectories } from "@tandem/store";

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
