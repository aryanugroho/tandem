import { randomUUID } from "node:crypto";
import { chmodSync, existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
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
  const clean = base.replace(/[^\p{L}\p{N}._ ()+-]/gu, "_").replace(/^\.+/, "").trim().slice(0, 80);
  return clean === "" ? "file" : clean;
}

/** Files the user attached, kept as `<storage>/attachments/<id>-<name>`, so the agents' own tools can read them. */
export function createAttachments(storageRoot: string) {
  const folder = path.join(storageRoot, "attachments");
  const idPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
  const mimeOf = (file: string) => attachmentTypes.find((type) => type.extensions.includes(path.extname(file).slice(1).toLowerCase()))?.mime;

  function find(id: string): { attachment: Attachment; path: string } | null {
    if (!idPattern.test(id) || !existsSync(folder)) return null;
    const file = readdirSync(folder).find((entry) => entry.startsWith(`${id}-`));
    if (!file) return null;
    // Only what this code stored: a file of another kind put there by hand is not an attachment.
    const mime = mimeOf(file);
    if (!mime) return null;
    const full = path.join(folder, file);
    return { attachment: { id, name: file.slice(id.length + 1), mime, size: statSync(full).size }, path: full };
  }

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
      const found = find(id);
      return found && { attachment: found.attachment, bytes: readFileSync(found.path) };
    },
  };
}
export type AttachmentService = ReturnType<typeof createAttachments>;
