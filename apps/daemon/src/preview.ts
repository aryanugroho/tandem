import { closeSync, constants, fstatSync, openSync, readSync } from "node:fs";
import path from "node:path";
import type { Preview } from "@tandem/core";
import { isNeverRead } from "@tandem/tools";

/** A reason a file is not shown, with the HTTP status the daemon answers it with. */
export class PreviewError extends Error {
  readonly status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

export const maxPreviewBytes = 5 * 1024 * 1024;

const images: Record<string, string> = { ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".gif": "image/gif", ".webp": "image/webp", ".svg": "image/svg+xml" };
const kinds: Record<string, Preview["kind"]> = { ".md": "markdown", ".markdown": "markdown", ".html": "html", ".htm": "html", ".json": "json", ".csv": "csv", ".pdf": "pdf" };

/** One file, read for the Preview panel. `real` is already canonical and inside a place the user may look at. */
export function readPreview(real: string): Preview {
  // The same files no agent may read are never shown either.
  if (isNeverRead(real)) throw new PreviewError(403, "Tandem never opens secret files, here or for agents.");
  const extension = path.extname(real).toLowerCase();
  const name = path.basename(real);
  // One open file is checked and read, so the file cannot grow or change kind between the check and the read. Not blocking, so a pipe cannot hang it.
  let fd: number;
  try {
    fd = openSync(real, constants.O_RDONLY | constants.O_NONBLOCK);
  } catch (error) {
    throw new PreviewError((error as NodeJS.ErrnoException).code === "ENOENT" ? 404 : 403, (error as NodeJS.ErrnoException).code === "ENOENT" ? "The file is gone or moved." : "Tandem cannot read this file.");
  }
  let bytes: Buffer;
  try {
    const stats = fstatSync(fd);
    if (!stats.isFile()) throw new PreviewError(404, "The file is gone or moved.");
    if (stats.size > maxPreviewBytes) throw new PreviewError(413, `${(stats.size / 1024 / 1024).toFixed(1)} MB is over the 5 MB Preview limit. Show it in Finder instead.`);
    bytes = Buffer.alloc(stats.size);
    readSync(fd, bytes, 0, stats.size, 0);
  } finally {
    closeSync(fd);
  }
  const size = bytes.length;
  const mime = images[extension];
  // A PDF is shown by the system viewer, so a file only called one is not handed to it.
  if (extension === ".pdf" && bytes.subarray(0, 5).toString("latin1") !== "%PDF-") throw new PreviewError(415, "This is not a PDF file.");
  if (mime || extension === ".pdf") return { name, kind: mime ? "image" : "pdf", size, data: bytes.toString("base64"), mime: mime ?? "application/pdf" };
  // Anything else must read as UTF-8 text: a binary file is not shown as noise.
  if (bytes.subarray(0, 8000).includes(0)) throw new PreviewError(415, "Preview cannot show this kind of file.");
  try {
    return { name, kind: kinds[extension] ?? "text", size, text: new TextDecoder("utf-8", { fatal: true }).decode(bytes) };
  } catch {
    throw new PreviewError(415, "Preview cannot show this kind of file.");
  }
}
