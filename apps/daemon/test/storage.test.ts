import { chmodSync, mkdirSync, mkdtempSync, readdirSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { ensureStorage } from "@tandem/store";
import { describe, expect, it } from "vitest";
import { chooseStorage, chosenStorage, storageUse } from "../src/storage.ts";

describe("storage use", () => {
  it("measures the folders that are there, once at a time, and says where Tandem's own files are", async () => {
    const root = ensureStorage(mkdtempSync(path.join(tmpdir(), "tandem-use-")));
    expect((await storageUse(root, "/own")).folders).toEqual([]);
    expect(await storageUse(undefined, "/own")).toEqual({ root: null, own: "/own", folders: [], used: 0, free: 0 });
    // A folder that has gone since it was chosen is shown as none chosen, not as an error.
    expect(await storageUse(path.join(root, "gone"), "/own")).toMatchObject({ root: null });
    for (const name of ["notes", "Cowork", "threads", ".worktrees", "projects", "memory", ".git"]) mkdirSync(path.join(root, name));
    writeFileSync(path.join(root, "projects", "a"), "x".repeat(10_000));
    writeFileSync(path.join(root, "loose.txt"), "not a folder");
    symlinkSync(root, path.join(root, "alias"));
    mkdirSync(path.join(root, "threads", "closed"));
    chmodSync(path.join(root, "threads", "closed"), 0o000);
    const first = storageUse(root, "/own");
    expect(storageUse(root, "/own")).toBe(first);
    const use = await first;
    // Real folders as they are, hidden ones left out, and nothing is added to the folder.
    expect(use.folders.map((folder) => folder.name)).toEqual(["Cowork", "memory", "notes", "projects", "threads"]);
    expect(use.used).toBeGreaterThanOrEqual(10_000);
    const again = storageUse(root, "/own");
    expect(again).not.toBe(first);
    await again;
    chmodSync(path.join(root, "threads", "closed"), 0o700);
    rmSync(root, { recursive: true, force: true });
  });
});

describe("choosing where storage goes", () => {
  it("takes a folder as it is, and never one that overlaps what is denied", () => {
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
    expect(chooseStorage(data, empty, denied)).toBe(empty);
    expect(chosenStorage(data)).toBe(empty);

    // A folder the user already keeps things in is used as it is: no folder is added to it.
    const used = make("used");
    writeFileSync(path.join(used, "notes.txt"), "mine");
    make("used", "Cowork");
    expect(chooseStorage(data, used, denied)).toBe(used);
    expect(readdirSync(used).sort()).toEqual(["Cowork", "notes.txt"]);

    const ours = ensureStorage(make("ours"));
    expect(chooseStorage(data, ours, denied)).toBe(ours);
    const locked = make("locked");
    chmodSync(locked, 0o500);
    const unreadable = make("unreadable");
    chmodSync(unreadable, 0o000);

    for (const refused of ["relative", path.join(root, "missing"), path.join(used, "notes.txt"), "/", data, make("data", "inner"), make(".ssh"), make(".tandem"), make("kept", ".tandem", "inner"), "/usr", "/Library", locked, unreadable]) {
      expect(chooseStorage(data, refused, denied)).toBeUndefined();
    }
    expect(chosenStorage(data)).toBe(ours);
    chmodSync(locked, 0o700);
    chmodSync(unreadable, 0o700);

    // A picked folder that has gone is not used, and a blank file means none.
    writeFileSync(path.join(data, "storage-folder"), path.join(root, "gone"));
    expect(chosenStorage(data)).toBeUndefined();
    writeFileSync(path.join(data, "storage-folder"), "\n");
    expect(chosenStorage(data)).toBeUndefined();
    rmSync(root, { recursive: true, force: true });
  });
});
