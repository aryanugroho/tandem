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
import { type Change, describeChanges, type Policy, redoChanges, undoChanges, type ApprovalRequest, writeTools } from "../src/index.ts";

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
    expect(requests[1]!.preview).toContain("[redacted]");
    // What cannot be shown whole is not asked about.
    await expect(write(target, "y".repeat(30_000))).rejects.toThrow("too long to show");
    expect(requests).toHaveLength(2);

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
    expect(undoChanges(changes)).toEqual({
      restored: [{ path: at("a"), replaced: "third" }, { path: at("new"), replaced: "x" }],
      conflicts: [],
    });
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

describe("partial undo, redo and diffs", () => {
  it("keeps later edits, or overwrites them only when told to", async () => {
    writeFileSync(at("a"), "a1");
    await write("a", "a2");
    await write("mine", "x");
    writeFileSync(at("mine"), "my own work");

    const kept = undoChanges(changes, "keep");
    expect(kept).toEqual({ restored: [{ path: at("a"), replaced: "a2" }], conflicts: [at("mine")] });
    expect([read("a"), read("mine")]).toEqual(["a1", "my own work"]);

    const gone = undoChanges(changes.slice(1), "discard");
    expect(gone.restored).toEqual([{ path: at("mine"), replaced: "my own work" }]);
    expect(existsSync(at("mine"))).toBe(false);
  });

  it("never writes through a swapped-in link, even when discarding", async () => {
    writeFileSync(at("a"), "a1");
    await write("a", "a2");
    writeFileSync(path.join(outside, "target"), "safe");
    rmSync(at("a"));
    symlinkSync(path.join(outside, "target"), at("a"));
    expect(undoChanges(changes, "discard")).toEqual({ restored: [], conflicts: [at("a")] });
    expect(undoChanges(changes, "keep")).toEqual({ restored: [], conflicts: [at("a")] });
    expect(readFileSync(path.join(outside, "target"), "utf8")).toBe("safe");
  });

  it("redoes only onto what the undo left", async () => {
    writeFileSync(at("a"), "a1");
    await write("a", "a2");
    await write("new", "x");
    const files = undoChanges(changes).restored.map((file, index) => ({ ...file, before: changes[index]!.before }));
    writeFileSync(at("a"), "other");
    expect(redoChanges(files)).toEqual([at("a")]);
    expect(existsSync(at("new"))).toBe(false);
    writeFileSync(at("a"), "a1");
    expect(redoChanges(files)).toEqual([]);
    expect([read("a"), read("new")]).toEqual(["a2", "x"]);
  });

  it("describes each file once, and says when it was changed since", async () => {
    writeFileSync(at("a"), "one\ntwo\n");
    await write("a", "one\nthree\n");
    await edit("a", "three", "four");
    await write("new", "sk-abcdefghijklmnopqrstuvwxyz");
    const [a, created] = describeChanges(changes.map((change) => ({ ...change, undone: false })));
    expect(a).toMatchObject({ path: at("a"), added: 1, removed: 1, created: false, changedSince: null });
    expect(a!.hunks[0]!.lines).toEqual([" one", "-two", "+four"]);
    expect(created).toMatchObject({ created: true, added: 1 });
    expect(created!.hunks[0]!.lines).toEqual(["+[redacted]"]);

    writeFileSync(at("a"), "later");
    rmSync(at("new"));
    const after = describeChanges(changes.map((change) => ({ ...change, undone: false })));
    expect(after.map((file) => typeof file.changedSince)).toEqual(["number", "number"]);
    expect(describeChanges(changes.map((change) => ({ ...change, undone: true })))[0]!.changedSince).toBeNull();
  });

  it("cuts a very long diff", async () => {
    await write("long", "line\n".repeat(3000));
    const [file] = describeChanges(changes.map((change) => ({ ...change, undone: false })));
    expect(file!.added).toBe(3000);
    expect(file!.hunks[0]!.lines).toHaveLength(2000);
  });
});
