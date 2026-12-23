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
    <img src={src} alt="" className="size-[28px] rounded-radius-sm object-cover" />
  ) : (
    <FileText size={14} className="text-ink-2" aria-hidden="true" />
  );
}

/** A file waiting to be sent, as a square: an image shows itself, any other file its extension. The name shows on hover and focus. */
export function PendingTile({ file, onRemove }: { file: File; onRemove(): void }) {
  const [src, setSrc] = useState<string | null>(null);
  useEffect(() => {
    if (!typeOf(file).startsWith("image/")) return;
    const url = URL.createObjectURL(file);
    setSrc(url);
    return () => URL.revokeObjectURL(url);
  }, [file]);
  return (
    <span className="group relative block size-[64px] shrink-0 rounded-radius-md bg-bg @max-[460px]:static">
      <span className="relative block size-full">
        {src ? (
          <img src={src} alt={file.name} className="size-full rounded-radius-md border border-line object-cover" />
        ) : (
          <>
            <FileText size={16} className="absolute top-[8px] left-[8px] text-ink-2" aria-hidden="true" />
            <span className="absolute top-[40px] left-[8px] max-w-[48px] truncate text-ui-label uppercase">{file.name.includes(".") ? file.name.split(".").pop() : "file"}</span>
          </>
        )}
        <button type="button" aria-label={`Remove ${file.name}`} onClick={onRemove} className="peer absolute top-0 right-0 flex size-[28px] items-center justify-center rounded-radius-full outline-none!">
          <span className="flex size-[20px] items-center justify-center rounded-radius-full border border-line bg-surface in-focus-visible:outline-2 in-focus-visible:outline-offset-1 in-focus-visible:outline-accent">
            <X size={12} aria-hidden="true" />
          </span>
        </button>
      </span>
      <span className="pointer-events-none invisible absolute bottom-full left-1/2 z-10 mb-space-2 max-w-[160px] -translate-x-1/2 truncate group-first:left-0 group-first:translate-x-0 @max-[460px]:left-0 @max-[460px]:max-w-full @max-[460px]:translate-x-0 rounded-radius-md bg-surface px-space-2 py-space-1 text-ui-meta shadow-md group-hover:visible group-focus-within:visible">
        {file.name}
      </span>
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
