import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { ensureStorage } from "@tandem/store";
import { describe, expect, it } from "vitest";
import { storageUse } from "../src/storage.ts";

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
