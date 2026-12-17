import { execFile } from "node:child_process";
import { statfs } from "node:fs/promises";
import path from "node:path";
import { promisify } from "node:util";
import type { StorageUse } from "@tandem/core";
import { storageDirectories } from "@tandem/store";

/** How much the storage folder holds, folder by folder, and how much room its disk has left. */
export async function storageUse(root: string): Promise<StorageUse> {
  // du counts what is on disk and does not follow links.
  const { stdout } = await promisify(execFile)("/usr/bin/du", ["-sk", ...storageDirectories.map((name) => path.join(root, name))], { timeout: 60_000 });
  const folders = stdout
    .trim()
    .split("\n")
    .map((line) => {
      const [kilobytes, folder] = line.split("\t");
      return { name: path.basename(folder!), bytes: Number(kilobytes) * 1024 };
    });
  const disk = await statfs(root);
  return { root, folders, used: folders.reduce((sum, folder) => sum + folder.bytes, 0), free: disk.bavail * disk.bsize };
}
