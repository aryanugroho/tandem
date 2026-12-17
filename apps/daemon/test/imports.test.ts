import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { defaultRoots } from "@tandem/importers";
import { openStore } from "@tandem/store";
import { describe, expect, it } from "vitest";
import { createImports } from "../src/imports.ts";

const secret = `sk-${"b".repeat(24)}`;

function setup() {
  const root = mkdtempSync(path.join(tmpdir(), "tandem-imports-"));
  const code = path.join(root, "code", "app");
  mkdirSync(path.join(code, "packages", "web"), { recursive: true });
  const storage = path.join(root, "Tandem");
  const store = openStore(path.join(root, "data"));
  const project = store.createProject("app", [{ path: code, access: "rw", trusted: true }]);
  const session = (name: string, cwd: string | null, text: string) => {
    const file = path.join(root, "home", ".claude", "projects", "p", `${name}.jsonl`);
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(file, JSON.stringify({ type: "user", ...(cwd ? { cwd } : {}), message: { role: "user", content: text } }));
    return file;
  };
  const imports = createImports(store, storage, defaultRoots(path.join(root, "home")));
  return { root, code, storage, store, project, session, imports };
}

describe("imports", () => {
  it("shows what there is before anything is copied", async () => {
    const { code, storage, session, imports } = setup();
    session("one", path.join(code, "packages", "web"), "Fix it");
    session("two", "/elsewhere", "Other");
    const [found, ...rest] = await imports.found();
    expect(rest).toEqual([]);
    expect(found).toMatchObject({ tool: "claude-code", name: "Claude Code", sessions: 2, plans: 0, artifacts: 0, projects: ["app"], imported: 0, problems: [] });
    expect(found!.bytes).toBeGreaterThan(0);
    expect(existsSync(storage)).toBe(false);
  });

  it("copies readable conversations to their project, without secrets, once", async () => {
    const { code, storage, store, project, session, imports } = setup();
    session("one", code, `Use ${secret} here`);
    session("same", code, `Use ${secret} here`);
    session("relative", "..", "A relative folder");
    session("loose", null, "No folder, no project");
    session("odd", "/dev/null/never", "A folder that cannot be looked at");
    session("blank", code, "<system-reminder>only</system-reminder>");
    const first = await imports.run({ "claude-code": "copy" });
    expect(first).toMatchObject({ imported: 5, unchanged: 0, problems: [] });
    expect(first.secrets.map((each) => each.lines)).toEqual([[1], [1]]);

    const projectFolder = path.join(storage, "projects", "app", "imports", "claude-code");
    const [file, ...others] = readdirSync(projectFolder);
    expect(others).toHaveLength(1);
    const copy = readFileSync(path.join(projectFolder, file!), "utf8");
    expect(copy).toMatch(/^# Use \[redacted\] here\n\nFrom Claude Code · \d{4}-\d\d-\d\d · .*app\n\n## You\n\nUse \[redacted\] here\n$/);
    expect(readdirSync(path.join(storage, "artifacts", "imports", "claude-code"))[0]).toMatch(/^(no-folder-no-project|a-folder-that-cannot|a-relative-folder)/);
    expect(store.imports().map((entry) => entry.projectId).sort()).toEqual([project.id, project.id, null, null, null].sort());

    expect(await imports.run({ "claude-code": "copy" })).toMatchObject({ imported: 0, unchanged: 5 });
    // A conversation that went on replaces its own copy.
    const source = store.imports().find((entry) => entry.copy === path.join(projectFolder, file!))!.source;
    writeFileSync(source, `${readFileSync(source, "utf8")}\n${JSON.stringify({ type: "assistant", message: { content: "Done." } })}`);
    expect(await imports.run({ "claude-code": "copy" })).toMatchObject({ imported: 1 });
    expect(readdirSync(projectFolder)).toHaveLength(2);
    expect(readFileSync(path.join(projectFolder, file!), "utf8")).toContain("Done.");
    expect((await imports.found())[0]!.imported).toBe(5);
  });

  it("keeps one of a conversation found in two of a tool's folders", async () => {
    const { root, store, imports } = setup();
    for (const folder of ["antigravity", "antigravity-cli"]) {
      const file = path.join(root, "home", ".gemini", folder, "brain", "c1", ".system_generated", "logs", "transcript.jsonl");
      mkdirSync(path.dirname(file), { recursive: true });
      writeFileSync(file, JSON.stringify({ type: "USER_INPUT", content: "Hi" }));
    }
    expect(await imports.run({ antigravity: "copy" })).toMatchObject({ imported: 1, unchanged: 1 });
    const [entry] = store.imports();
    // Linking later keeps the copy it already made known.
    expect(await imports.run({ antigravity: "link" })).toMatchObject({ imported: 1 });
    expect(store.imports()[0]).toMatchObject({ mode: "link", copy: entry!.copy });
  });

  it("counts what a project has that is not listed, brings in only that, and lists it with Tandem's own files", async () => {
    const { code, storage, project, session, imports } = setup();
    session("mine", code, "Plan the restore fix");
    session("other", "/elsewhere", "Somewhere else");
    expect(await imports.artifacts()).toEqual([]);
    expect(await imports.discovered(project.id)).toBe(1);
    expect(await imports.run({ "claude-code": "copy" }, project.id)).toMatchObject({ imported: 1 });
    expect(await imports.discovered(project.id)).toBe(0);

    const own = path.join(storage, "artifacts");
    mkdirSync(path.join(own, "app", "deep", "deeper"), { recursive: true });
    writeFileSync(path.join(own, "loose.md"), "x");
    writeFileSync(path.join(own, "app", "report.md"), "x");
    writeFileSync(path.join(own, "app", "deep", "deeper", "too-far.md"), "x");
    writeFileSync(path.join(own, ".hidden"), "x");
    mkdirSync(path.join(own, "imports"), { recursive: true });
    writeFileSync(path.join(own, "imports", "copy.md"), "x");
    symlinkSync("/etc/hosts", path.join(own, "link.md"));
    const listed = await imports.artifacts();
    expect(listed.map((each) => [each.tool, each.title, each.projectId, each.copied]).sort()).toEqual([
      ["claude-code", "Plan the restore fix", project.id, true],
      ["tandem", "loose.md", null, true],
      ["tandem", "report.md", project.id, true],
    ]);
    expect(listed.find((each) => each.tool === "claude-code")!.path).toContain(path.join("projects", "app", "imports"));
    await imports.run({ "claude-code": "link" });
    expect((await imports.artifacts()).filter((each) => !each.copied).map((each) => each.path)).toEqual([expect.stringContaining("other.jsonl")]);
  });

  it("stops offering what failed, and does not undo a copy when linking the rest", async () => {
    const { code, storage, store, project, session, imports } = setup();
    session("one", code, "First");
    expect(await imports.run({ "claude-code": "copy" }, project.id)).toMatchObject({ imported: 1 });
    session("two", code, "Second");
    // Cached for a while, and looked at again after a run.
    expect(await imports.discovered(project.id)).toBe(1);
    session("three", code, "Third");
    expect(await imports.discovered(project.id)).toBe(1);
    expect(await imports.run({ "claude-code": "link" }, project.id)).toMatchObject({ imported: 2 });
    expect(store.imports().map((entry) => entry.mode).sort()).toEqual(["copy", "link", "link"]);

    session("four", code, "Fourth");
    rmSync(path.join(storage, "projects"), { recursive: true });
    writeFileSync(path.join(storage, "projects"), "a file where a folder goes");
    expect((await imports.run({ "claude-code": "copy" }, project.id)).problems).toHaveLength(1);
    expect(await imports.discovered(project.id)).toBe(0);
  });

  it("does not list a linked-away artifacts folder", async () => {
    const { storage, imports } = setup();
    mkdirSync(storage, { recursive: true });
    symlinkSync(path.dirname(storage), path.join(storage, "artifacts"));
    expect(await imports.artifacts()).toEqual([]);
  });

  it("leaves out a file it cannot look at any more", async () => {
    const { storage, imports } = setup();
    const folder = path.join(storage, "artifacts", "app");
    mkdirSync(folder, { recursive: true });
    writeFileSync(path.join(folder, "a.md"), "x");
    // Listable but not enterable, as when the file goes between the two calls.
    chmodSync(folder, 0o600);
    expect(await imports.artifacts()).toEqual([]);
    chmodSync(folder, 0o700);
  });

  it("lists without copying, and leaves out what was not chosen", async () => {
    const { code, storage, store, session, imports } = setup();
    session("one", code, "?!");
    expect(await imports.run({ "claude-code": "skip" })).toMatchObject({ imported: 0 });
    expect(await imports.run({ "claude-code": "link" })).toMatchObject({ imported: 1 });
    expect(store.imports()[0]).toMatchObject({ mode: "link", copy: null, title: "?!" });
    expect(existsSync(storage)).toBe(false);
    // Asked to copy later, it is copied, under a plain name when the title has none.
    expect(await imports.run({ "claude-code": "copy" })).toMatchObject({ imported: 1 });
    expect(path.basename(store.imports()[0]!.copy!)).toMatch(/^untitled-/);
  });

  it("says what could not be imported and runs one at a time", async () => {
    const { code, session, imports } = setup();
    const locked = session("locked", code, "x");
    const running = imports.run({ "claude-code": "copy" });
    await expect(imports.run({ "claude-code": "copy" })).rejects.toThrow("already running");
    await running;
    chmodSync(locked, 0o000);
    const result = await imports.run({ "claude-code": "copy" });
    expect(result.problems.join()).toContain("locked.jsonl");
    chmodSync(locked, 0o600);
  });

  it("puts work with the closest project and reports a copy it cannot write", async () => {
    const { code, storage, store, session, imports } = setup();
    const inner = store.createProject("web", [{ path: path.join(code, "packages", "web"), access: "rw", trusted: true }]);
    session("one", path.join(code, "packages", "web"), "Fix it");
    mkdirSync(storage, { recursive: true });
    writeFileSync(path.join(storage, "projects"), "a file where a folder goes");
    expect((await imports.run({ "claude-code": "copy" })).problems.join()).toContain("could not be imported");
    expect(store.imports()).toEqual([]);
    await imports.run({ "claude-code": "link" });
    expect(store.imports()[0]!.projectId).toBe(inner.id);
  });
});
