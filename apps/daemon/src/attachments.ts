import { randomUUID } from "node:crypto";
import { chmodSync, closeSync, constants, existsSync, fstatSync, lstatSync, mkdirSync, openSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { type Attachment, attachmentTypes, maxAttachmentBytes } from "@tandem/core";

export class AttachmentError extends Error {}

/** The first bytes each kind of file must start with, so a type name cannot lie about what is inside. */
const signatures: Record<string, (bytes: Buffer) => boolean> = {
  "image/png": (bytes) => bytes.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])),
  "image/jpeg": (bytes) => bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff,
  "image/gif": (bytes) => ["GIF87a", "GIF89a"].includes(bytes.subarray(0, 6).toString("latin1")),
  "image/webp": (bytes) => bytes.subarray(0, 4).toString("latin1") === "RIFF" && bytes.subarray(8, 12).toString("latin1") === "WEBP",
  "application/pdf": (bytes) => bytes.subarray(0, 5).toString("latin1") === "%PDF-",
};
// Text has no NUL and is valid UTF-8 (an invalid byte would not survive being decoded and encoded again).
const textual = (bytes: Buffer) => !bytes.includes(0) && Buffer.from(bytes.toString("utf8"), "utf8").equals(bytes);

/** A name that is safe in a path and in a prompt: no folders, no control characters, no markup. */
export function safeName(name: string): string {
  const base = name.split(/[\\/]/).pop()!;
  const clean = base.replace(/[^\p{L}\p{N}._ ()+-]/gu, "_").replace(/^\.+/, "").trim();
  // By characters, not code units, so that nothing is cut in half.
  const short = [...clean].slice(0, 80).join("").trim();
  return short === "" ? "file" : short;
}

/** Files the user attached, kept as `<storage>/attachments/<id>-<name>`, so the agents' own tools can read them. */
export function createAttachments(storageRoot: string) {
  const folder = path.join(storageRoot, "attachments");
  const idPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
  const mimeOf = (file: string) => attachmentTypes.find((type) => type.extensions.includes(path.extname(file).slice(1).toLowerCase()))?.mime;

  /**
   * The attachment, opened without following a link and without waiting on a pipe: what an agent put in the file's
   * place is not the file that was attached.
   */
  function open(id: string, withBytes: boolean): { attachment: Attachment; path: string; bytes: Buffer } | null {
    if (!idPattern.test(id) || !existsSync(folder)) return null;
    const file = readdirSync(folder).find((entry) => entry.startsWith(`${id}-`));
    const mime = file && mimeOf(file);
    if (!file || !mime) return null;
    const full = path.join(folder, file);
    let handle: number;
    try {
      handle = openSync(full, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    } catch {
      return null;
    }
    try {
      const stats = fstatSync(handle);
      if (!stats.isFile() || stats.size > maxAttachmentBytes) return null;
      return { attachment: { id, name: file.slice(id.length + 1), mime, size: stats.size }, path: full, bytes: withBytes ? readFileSync(handle) : Buffer.alloc(0) };
    } finally {
      closeSync(handle);
    }
  }
  const find = (id: string) => {
    const opened = open(id, false);
    return opened && { attachment: opened.attachment, path: opened.path };
  };

  return {
    folder,
    /** Stores a file after checking its size, its type and that it really is that type. */
    save(name: string, mime: string, bytes: Buffer): Attachment {
      const type = attachmentTypes.find((each) => each.mime === mime);
      if (!type) throw new AttachmentError(`${mime || "that type"} cannot be attached`);
      if (bytes.length === 0) throw new AttachmentError("the file is empty");
      if (bytes.length > maxAttachmentBytes) throw new AttachmentError(`the file is larger than ${maxAttachmentBytes / 1024 / 1024} MB`);
      if (!(signatures[mime] ?? textual)(bytes)) throw new AttachmentError(`the file is not ${mime}`);
      // The name carries the extension of its type, whatever the user's file was called.
      const clean = safeName(name);
      const named = type.extensions.includes(path.extname(clean).slice(1).toLowerCase()) ? clean : `${clean}.${type.extensions[0]}`;
      const id = randomUUID();
      mkdirSync(folder, { recursive: true });
      const full = path.join(folder, `${id}-${named}`);
      writeFileSync(full, bytes, { mode: 0o600 });
      // A file left by a crash keeps its old mode otherwise.
      chmodSync(full, 0o600);
      return { id, name: named, mime, size: bytes.length };
    },
    find,
    read: (id: string): { attachment: Attachment; bytes: Buffer } | null => {
      const opened = open(id, true);
      return opened && { attachment: opened.attachment, bytes: opened.bytes };
    },
    /**
     * Removes files older than `maxAgeMs` that no message names, such as ones attached and never sent.
     * shortcut: run once at start, which is every launch; a daemon left running for days would keep them until then.
     */
    sweep(used: (id: string) => boolean, now: number, maxAgeMs: number): number {
      if (!existsSync(folder)) return 0;
      let removed = 0;
      for (const entry of readdirSync(folder)) {
        const id = entry.slice(0, 36);
        const full = path.join(folder, entry);
        if (!idPattern.test(id) || now - lstatSync(full).mtimeMs < maxAgeMs || used(id)) continue;
        rmSync(full, { force: true });
        removed++;
      }
      return removed;
    },
  };
}
export type AttachmentService = ReturnType<typeof createAttachments>;
