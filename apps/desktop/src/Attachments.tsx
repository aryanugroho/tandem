import { type Attachment, attachmentTypes } from "@tandem/core";
import { FileText, X } from "@wonderblok/icons/react";
import { useEffect, useState } from "react";
import type { Client } from "./api.ts";

/** What the file picker offers: the kinds the daemon keeps. */
export const attachable = attachmentTypes.flatMap((type) => type.extensions.map((extension) => `.${extension}`)).join(",");

/** The type of a picked file; some systems give Markdown and logs no type, so the extension decides then. */
export const typeOf = (file: File): string =>
  file.type || attachmentTypes.find((type) => type.extensions.includes(file.name.split(".").pop()!.toLowerCase()))?.mime || "";

function Thumb({ src, name }: { src: string | null; name: string }) {
  return src ? (
    <img src={src} alt={name} className="size-[28px] rounded-radius-sm object-cover" />
  ) : (
    <FileText size={14} className="text-ink-2" aria-hidden="true" />
  );
}

/** A file waiting to be sent: shown from the file itself, with a button to take it out. */
export function PendingChip({ file, onRemove }: { file: File; onRemove(): void }) {
  const [src, setSrc] = useState<string | null>(null);
  useEffect(() => {
    if (!typeOf(file).startsWith("image/")) return;
    const url = URL.createObjectURL(file);
    setSrc(url);
    return () => URL.revokeObjectURL(url);
  }, [file]);
  return (
    <span className="flex h-[32px] items-center gap-space-2 rounded-radius-full border border-line bg-bg pr-space-1 pl-space-2 text-ui-small">
      <Thumb src={src} name={file.name} />
      <span className="max-w-[160px] truncate">{file.name}</span>
      <button type="button" aria-label={`Remove ${file.name}`} onClick={onRemove} className="flex size-[22px] items-center justify-center rounded-radius-full text-ink-2">
        <X size={12} aria-hidden="true" />
      </button>
    </span>
  );
}

/** A file that went with a sent message; an image is read back from the daemon. */
export function SentChip({ client, attachment }: { client: Client; attachment: Attachment }) {
  const [src, setSrc] = useState<string | null>(null);
  useEffect(() => {
    if (!attachment.mime.startsWith("image/")) return;
    let url: string | undefined;
    let gone = false;
    client
      .attachment(attachment.id)
      .then((blob) => {
        if (gone) return;
        url = URL.createObjectURL(blob);
        setSrc(url);
      })
      // The chip keeps its name and icon when the picture cannot be read.
      .catch(() => undefined);
    return () => {
      gone = true;
      if (url) URL.revokeObjectURL(url);
    };
  }, [client, attachment.id, attachment.mime]);
  return (
    <span title={attachment.name} className="flex h-[32px] items-center gap-space-2 rounded-radius-full border border-line bg-bg px-space-2 text-ui-small">
      <Thumb src={src} name={attachment.name} />
      <span className="max-w-[200px] truncate">{attachment.name}</span>
    </span>
  );
}
