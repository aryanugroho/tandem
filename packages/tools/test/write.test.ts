import {
  chmodSync,
  existsSync,
  linkSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { type Change, type Policy, undoChanges, type ApprovalRequest, writeTools } from "../src/index.ts";

const root = realpathSync(mkdtempSync(path.join(tmpdir(), "tandem-write-")));
const project = path.join(root, "project");
const outside = path.join(root, "outside");
afterAll(() => rmSync(root, { recursive: true, force: true }));

const at = (name: string) => path.join(project, name);
const read = (name: string) => readFileSync(at(name), "utf8");
const policy: Policy = { folders: [{ path: project, access: "rw", trusted: true }], rules: [], allowedHosts: [] };

let changes: Change[];
let requests: ApprovalRequest[];
let answer: () => boolean;
beforeEach(() => {
  rmSync(project, { recursive: true, force: true });
  rmSync(outside, { recursive: true, force: true });
  mkdirSync(project);
  mkdirSync(outside);
  changes = [];
  requests = [];
  answer = () => true;
});

const run = (name: string, input: unknown, role: "executor" | "reviewer" = "executor") =>
  writeTools(role, policy, project, {
    approve: async (request) => (requests.push(request), answer()),
    record: (change) => {
      changes.push(change);
      return (written) => void (written || changes.pop());
    },
  })
    .find((tool) => tool.name === name)!
    .run(input, new AbortController().signal);
const write = (file: string, content: string) => run("write_file", { path: file, content });
const edit = (file: string, old_text: string, new_text: string) => run("edit_file", { path: file, old_text, new_text });

describe("write_file and edit_file", () => {
  it("creates, replaces and edits, recording what was there before", async () => {
    expect(await write("src/a.sh", "one two")).toBe(`created ${at("src/a.sh")}`);
    chmodSync(at("src/a.sh"), 0o755);
    expect(await edit("src/a.sh", "two", "$& three")).toBe(`changed ${at("src/a.sh")}`);
    expect(read("src/a.sh")).toBe("one $& three");
    await write("src/a.sh", "");
    expect(statSync(at("src/a.sh")).mode & 0o777).toBe(0o755);
    expect(changes.map((change) => change.before)).toEqual([null, "one two", "one $& three"]);
    expect(readdirSync(at("src"))).toEqual(["a.sh"]);
    expect(requests).toEqual([]);
  });

  it("changes nothing it could not put back, or that the input does not pin down", async () => {
    writeFileSync(at("bin"), Buffer.from([0, 1, 2]));
    writeFileSync(at("latin1"), Buffer.from([0x63, 0xe9]));
    writeFileSync(at("twice"), "x x");
    writeFileSync(at("secret"), "key = sk-abcdefghijklmnopqrstuvwxyz");
    writeFileSync(path.join(outside, "linked"), "mine");
    linkSync(path.join(outside, "linked"), at("hard"));
    mkdirSync(at("dir"));
    await expect(write("bin", "x")).rejects.toThrow("not a text file");
    await expect(write("latin1", "x")).rejects.toThrow("not a text file");
    await expect(write("hard", "x")).rejects.toThrow("hard links");
    await expect(write("dir", "x")).rejects.toThrow("not a file");
    await expect(write("twice/below", "x")).rejects.toThrow();
    await expect(write("big", "x".repeat(1024 * 1024 + 1))).rejects.toThrow("larger than 1 MB");
    await expect(write("secret", "key = [redacted]")).rejects.toThrow("holds secrets");
    await expect(edit("twice", "x", "y")).rejects.toThrow("appears 2 times");
    await expect(edit("twice", "z", "y")).rejects.toThrow("appears 0 times");
    await expect(edit("missing", "a", "b")).rejects.toThrow("no such file");
    await expect(run("write_file", { path: "a", content: 1 })).rejects.toThrow('"content" must be a string');
    await expect(run("write_file", { path: "a", content: "x" }, "reviewer")).rejects.toThrow("read-only");
    await expect(write(".env", "x")).rejects.toThrow("never read or changed");
    expect(changes).toEqual([]);
    // A one-line change leaves the secret where it was.
    await edit("secret", "key", "token");
    expect(read("secret")).toContain("sk-abcdefghijklmnopqrstuvwxyz");
  });

  it("keeps no checkpoint for a write that failed", async () => {
    mkdirSync(at("locked"));
    writeFileSync(at("locked/a"), "old");
    chmodSync(at("locked"), 0o555);
    await expect(write("locked/a", "new")).rejects.toThrow("EACCES");
    chmodSync(at("locked"), 0o755);
    expect(changes).toEqual([]);
    expect(read("locked/a")).toBe("old");
  });

  it("asks outside the project, and writes only what was approved", async () => {
    const target = path.join(outside, "o.txt");
    answer = () => false;
    await expect(write(target, "x")).rejects.toThrow("did not allow");
    expect(existsSync(target)).toBe(false);
    expect(requests[0]).toEqual({ tool: "write_file", path: target, reason: "writing outside the project folders", preview: "x" });

    answer = () => true;
    await write(target, `sk-abcdefghijklmnopqrstuvwxyz ${"y".repeat(3000)}`);
    expect(requests[1]!.preview).toHaveLength(2000);
    expect(requests[1]!.preview).toContain("[redacted]");

    // A link swapped in while the user was deciding is not followed.
    writeFileSync(at("CLAUDE.md"), "old");
    answer = () => {
      rmSync(at("CLAUDE.md"));
      symlinkSync(target, at("CLAUDE.md"));
      return true;
    };
    await expect(write("CLAUDE.md", "new")).rejects.toThrow("path changed");
  });
});

describe("undoChanges", () => {
  it("puts everything back in one step", async () => {
    writeFileSync(at("a"), "first");
    await write("a", "second");
    await write("a", "third");
    await write("new", "x");
    expect(undoChanges(changes)).toEqual({ restored: [at("a"), at("new")], conflicts: [] });
    expect(read("a")).toBe("first");
    expect(existsSync(at("new"))).toBe(false);
  });

  it("touches nothing when any file was changed again since", async () => {
    writeFileSync(at("a"), "a1");
    await write("a", "a2");
    await write("edited", "x");
    await write("gone", "x");
    await write("relinked", "same");
    await write("dangling", "x");
    writeFileSync(at("edited"), "my own work");
    rmSync(at("gone"));
    writeFileSync(path.join(outside, "same"), "same");
    rmSync(at("relinked"));
    symlinkSync(path.join(outside, "same"), at("relinked"));
    rmSync(at("dangling"));
    symlinkSync(path.join(outside, "nothing"), at("dangling"));
    const conflicts = ["edited", "gone", "relinked", "dangling"].map(at);
    expect(undoChanges(changes)).toEqual({ restored: [], conflicts });
    expect(read("a")).toBe("a2");
    expect(read("edited")).toBe("my own work");
  });
});
