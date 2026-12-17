import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { canonicalPath, isInside } from "../src/index.ts";

const root = realpathSync(mkdtempSync(path.join(tmpdir(), "tandem-paths-")));
mkdirSync(path.join(root, "project"));
mkdirSync(path.join(root, "outside"));
writeFileSync(path.join(root, "outside", "secret.txt"), "x");
symlinkSync(path.join(root, "outside"), path.join(root, "project", "escape"));
symlinkSync(path.join(root, "outside", "missing"), path.join(root, "project", "dangling"));
symlinkSync(path.join(root, "project", "loop"), path.join(root, "project", "loop"));
afterAll(() => rmSync(root, { recursive: true, force: true }));

describe("canonicalPath", () => {
  it("follows a symlink that leaves the folder", () => {
    const target = canonicalPath(path.join(root, "project", "escape", "secret.txt"));
    expect(target).toBe(path.join(root, "outside", "secret.txt"));
    expect(isInside(path.join(root, "project"), target)).toBe(false);
  });
  it("resolves parents of a file that does not exist yet", () => {
    expect(canonicalPath(path.join(root, "project", "escape", "new", "a.txt"))).toBe(
      path.join(root, "outside", "new", "a.txt"),
    );
  });
  it("refuses dangling links and loops", () => {
    expect(() => canonicalPath(path.join(root, "project", "dangling"))).toThrow("dangling symlink");
    expect(() => canonicalPath(path.join(root, "project", "loop"))).toThrow("ELOOP");
  });
});

describe("isInside", () => {
  it("accepts the root and its children only", () => {
    expect(isInside("/a/b", "/a/b")).toBe(true);
    expect(isInside("/a/b", "/a/b/..c")).toBe(true);
    expect(isInside("/a/b", "/a")).toBe(false);
    expect(isInside("/a/b", "/a/bc")).toBe(false);
  });
});
