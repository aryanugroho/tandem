import { chmodSync, mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { ensureStorage } from "@tandem/store";
import { describe, expect, it } from "vitest";
import { chooseStorage, chosenStorage, openStorage, storageUse } from "../src/storage.ts";

describe("storage use", () => {
  it("measures what it can, once at a time", async () => {
    const root = ensureStorage(mkdtempSync(path.join(tmpdir(), "tandem-use-")));
    writeFileSync(path.join(root, "projects", "a"), "x".repeat(10_000));
    mkdirSync(path.join(root, "threads", "closed"));
    chmodSync(path.join(root, "threads", "closed"), 0o000);
    rmSync(path.join(root, "logs"), { recursive: true });
    const first = storageUse(root);
    expect(storageUse(root)).toBe(first);
    const use = await first;
    expect(use.folders.map((folder) => folder.name)).toEqual(["projects", "memory", "artifacts", "threads", ".worktrees"]);
    expect(use.used).toBeGreaterThanOrEqual(10_000);
    const again = storageUse(root);
    expect(again).not.toBe(first);
    await again;
    chmodSync(path.join(root, "threads", "closed"), 0o700);
    rmSync(root, { recursive: true, force: true });
  });
});

describe("choosing where storage goes", () => {
  it("keeps to an empty folder or one of its own, and never overlaps what is denied", () => {
    const root = realpathSync(mkdtempSync(path.join(tmpdir(), "tandem-choose-")));
    const make = (...parts: string[]) => {
      const folder = path.join(root, ...parts);
      mkdirSync(folder, { recursive: true });
      return folder;
    };
    const data = make("data");
    const denied = [data, path.join(root, "agents")];
    expect(chosenStorage(data)).toBeUndefined();

    const empty = make("empty");
    writeFileSync(path.join(empty, ".DS_Store"), "");
    expect(chooseStorage(data, empty, denied)).toBe(empty);
    expect(chosenStorage(data)).toBe(empty);

    const used = make("used");
    writeFileSync(path.join(used, "notes.txt"), "mine");
    expect(chooseStorage(data, used, denied)).toBe(path.join(used, "Tandem"));

    const ours = ensureStorage(make("ours"));
    expect(chooseStorage(data, ours, denied)).toBe(ours);

    // A Tandem folder that already holds other things, or leads elsewhere, is not taken.
    const full = make("full", "Tandem");
    writeFileSync(path.join(full, "export.txt"), "mine");
    const linked = make("linked");
    writeFileSync(path.join(linked, "notes.txt"), "mine");
    symlinkSync(used, path.join(linked, "Tandem"));
    // All of Tandem's folders among other things is still someone's folder.
    const mixed = ensureStorage(make("mixed"));
    writeFileSync(path.join(mixed, "notes.txt"), "mine");
    expect(chooseStorage(data, mixed, denied)).toBe(path.join(mixed, "Tandem"));
    const locked = make("locked");
    chmodSync(locked, 0o500);
    const unreadable = make("unreadable");
    chmodSync(unreadable, 0o000);
    expect(chooseStorage(data, ours, denied)).toBe(ours);

    for (const refused of ["relative", path.join(root, "missing"), path.join(used, "notes.txt"), "/", data, make("data", "inner"), make(".ssh"), path.join(root, "full"), linked, locked, unreadable]) {
      expect(chooseStorage(data, refused, denied)).toBeUndefined();
    }
    expect(chosenStorage(data)).toBe(ours);
    chmodSync(locked, 0o700);
    chmodSync(unreadable, 0o700);

    // A picked folder that cannot be opened any more is named, and no other one is used instead.
    const blocked = path.join(used, "notes.txt", "gone");
    writeFileSync(path.join(data, "storage-folder"), blocked);
    expect(() => openStorage(data, blocked)).toThrow(`delete ${path.join(data, "storage-folder")}`);
    expect(() => openStorage(make("other"), blocked)).toThrow("ENOTDIR");
    writeFileSync(path.join(data, "storage-folder"), "\n");
    expect(chosenStorage(data)).toBeUndefined();
    rmSync(root, { recursive: true, force: true });
  });
});
