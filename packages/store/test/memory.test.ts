import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { addMemory, editMemory, listMemory, maxMemoryText, memoryFolder, removeMemory } from "../src/index.ts";

const root = mkdtempSync(path.join(tmpdir(), "tandem-memory-"));
afterAll(() => rmSync(root, { recursive: true, force: true }));
const file = (project: string, name: string) => path.join(memoryFolder(root, project), name);

describe("project memory", () => {
  it("is empty until something is added, then numbers and keeps each entry", () => {
    expect(listMemory(root, "app")).toEqual([]);
    const first = addMemory(root, "app", { kind: "decision", source: 'a "thread"\nkind: preference', text: "  Restore stops.  " });
    const second = addMemory(root, "app", { kind: "fact", source: "you", text: "Uses git." });
    expect([first.id, second.id, first.text]).toEqual(["0001", "0002", "Restore stops."]);
    // A source chosen by a model cannot add fields of its own.
    expect(listMemory(root, "app").find((entry) => entry.id === "0001")).toMatchObject({ kind: "decision", source: 'a "thread"\nkind: preference' });
    expect(listMemory(root, "app").map((entry) => entry.id)).toEqual(["0002", "0001"]);
  });

  it("changes the text of an entry and keeps the rest", () => {
    expect(editMemory(root, "app", "0001", "Restore stops and lists files.")).toBe(true);
    expect(listMemory(root, "app").find((entry) => entry.id === "0001")).toMatchObject({ kind: "decision", text: "Restore stops and lists files." });
    expect(readFileSync(file("app", "0001.md"), "utf8")).toContain('kind: "decision"');
    expect(editMemory(root, "app", "0009", "no")).toBe(false);
  });

  it("moves a removed entry aside", () => {
    expect(removeMemory(root, "app", "0002")).toBe(true);
    expect(removeMemory(root, "app", "0002")).toBe(false);
    expect(listMemory(root, "app").map((entry) => entry.id)).toEqual(["0001"]);
    expect(readdirSync(file("app", ".removed"))).toHaveLength(1);
  });

  it("reads files written by hand", () => {
    mkdirSync(memoryFolder(root, "hand"), { recursive: true });
    writeFileSync(file("hand", "note.md"), "Reply in casual Indonesian.\n");
    writeFileSync(file("hand", "pref.md"), "---\r\nkind: Preference\r\nat: 2026-12-02\r\nsource: me\r\n---\r\nNo em dashes.");
    writeFileSync(file("hand", "odd.md"), "---\nkind: mood\nat: someday\n---\nStill a fact.");
    writeFileSync(file("hand", "empty.md"), "---\nkind: fact\n---\n\n");
    const read = new Map(listMemory(root, "hand").map((entry) => [entry.id, entry]));
    expect(read.get("note")).toMatchObject({ kind: "fact", source: "", text: "Reply in casual Indonesian." });
    expect(read.get("pref")).toMatchObject({ kind: "preference", source: "me", at: Date.parse("2026-12-02"), text: "No em dashes." });
    expect(read.get("odd")).toMatchObject({ kind: "fact", text: "Still a fact." });
    expect(read.get("odd")!.at).toBeGreaterThan(0);
    expect(read.has("empty")).toBe(false);
    // Same date: ordered by id.
    writeFileSync(file("hand", "a.md"), "---\nat: 2026-12-02\n---\nA");
    expect(listMemory(root, "hand").filter((entry) => entry.at === Date.parse("2026-12-02")).map((entry) => entry.id)).toEqual(["pref", "a"]);
  });

  it("only reads plain files of a sensible size inside the folder", () => {
    mkdirSync(memoryFolder(root, "odd"), { recursive: true });
    writeFileSync(path.join(root, "secret"), "key");
    symlinkSync(path.join(root, "secret"), file("odd", "0001.md"));
    writeFileSync(file("odd", "big.md"), "x".repeat(20_000));
    expect(listMemory(root, "odd")).toEqual([]);
    for (const id of ["../../app/memory/0001", ".hidden", "a/b", "0001", "big"]) {
      expect(removeMemory(root, "odd", id), id).toBe(false);
      expect(editMemory(root, "odd", id, "changed"), id).toBe(false);
    }
    expect(readFileSync(path.join(root, "secret"), "utf8")).toBe("key");
    // The number taken by the link is not reused.
    expect(addMemory(root, "odd", { kind: "fact", source: "you", text: "ok" }).id).toBe("0002");
  });

  it("refuses text that is empty or too long, and never overwrites a file", () => {
    for (const text of [" ", "x".repeat(maxMemoryText + 1)]) {
      expect(() => addMemory(root, "app", { kind: "fact", source: "you", text })).toThrow("a memory");
      expect(() => editMemory(root, "app", "0001", text)).toThrow("a memory");
    }
    // macOS treats both names as one file, so the first number is taken.
    mkdirSync(memoryFolder(root, "case"), { recursive: true });
    writeFileSync(file("case", "0001.MD"), "kept");
    const added = addMemory(root, "case", { kind: "fact", source: "you", text: "new" });
    expect(readFileSync(file("case", "0001.MD"), "utf8")).toContain(process.platform === "darwin" ? "kept" : "kept");
    expect(existsSync(file("case", `${added.id}.md`))).toBe(true);
  });

  it("passes on what goes wrong with the disk", () => {
    mkdirSync(path.join(root, "projects", "broken"), { recursive: true });
    writeFileSync(memoryFolder(root, "broken"), "a file where the folder should be");
    expect(() => listMemory(root, "broken")).toThrow("ENOTDIR");
    mkdirSync(memoryFolder(root, "locked"), { recursive: true });
    chmodSync(memoryFolder(root, "locked"), 0o500);
    expect(() => addMemory(root, "locked", { kind: "fact", source: "you", text: "no" })).toThrow("EACCES");
    chmodSync(memoryFolder(root, "locked"), 0o700);
  });
});
