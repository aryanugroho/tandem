import { chmodSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { ensureStorage } from "@tandem/store";
import { describe, expect, it } from "vitest";
import { chooseStorage, chosenStorage, storageUse } from "../src/storage.ts";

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

    for (const refused of ["relative", path.join(root, "missing"), path.join(used, "notes.txt"), "/", data, make("data", "inner"), make(".ssh")]) {
      expect(chooseStorage(data, refused, denied)).toBeUndefined();
    }
    expect(chosenStorage(data)).toBe(ours);
    writeFileSync(path.join(data, "storage-folder"), "\n");
    expect(chosenStorage(data)).toBeUndefined();
    rmSync(root, { recursive: true, force: true });
  });
});
