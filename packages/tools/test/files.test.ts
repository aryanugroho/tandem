import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { readText } from "../src/files.ts";
import { findInFiles, readAllowed, readTools } from "../src/index.ts";

const root = realpathSync(mkdtempSync(path.join(tmpdir(), "tandem-files-")));
const project = path.join(root, "project");
for (const dir of ["project/src", "project/node_modules", "project/keys", "outside"]) {
  mkdirSync(path.join(root, dir), { recursive: true });
}
writeFileSync(path.join(project, "src", "a.ts"), "const Token = 1;\nnothing");
writeFileSync(path.join(project, "many.txt"), "needle\n".repeat(300));
writeFileSync(path.join(project, "node_modules", "dep.js"), "token");
writeFileSync(path.join(project, "keys", "k.txt"), "token");
writeFileSync(path.join(project, ".env"), "TOKEN=secret");
writeFileSync(path.join(project, "big.bin"), Buffer.alloc(1024 * 1024 + 1));
writeFileSync(path.join(root, "outside", "o.txt"), "token outside");
symlinkSync(path.join(root, "outside"), path.join(project, "link"));
afterAll(() => rmSync(root, { recursive: true, force: true }));

const policy = { folders: [{ path: project, access: "ro" as const, trusted: true }], rules: [], allowedHosts: [] };
const tools = readTools("researcher", policy, project);
const run = (name: string, input: unknown, signal = new AbortController().signal) =>
  tools.find((tool) => tool.name === name)!.run(input, signal);

describe("read_file", () => {
  it("returns file text marked as untrusted data", async () => {
    const output = await run("read_file", { path: "src/a.ts" });
    expect(output).toMatch(/^<untrusted /);
    expect(output).toContain("const Token = 1;");
  });
  it("refuses secrets, outside paths, links out, folders, big files and bad input", async () => {
    await expect(run("read_file", { path: ".env" })).rejects.toThrow("never read");
    await expect(run("read_file", { path: "../outside/o.txt" })).rejects.toThrow("outside");
    await expect(run("read_file", { path: "link/o.txt" })).rejects.toThrow("outside");
    await expect(run("read_file", { path: "src" })).rejects.toThrow("not a file");
    await expect(run("read_file", { path: "big.bin" })).rejects.toThrow("larger");
    await expect(run("read_file", null)).rejects.toThrow('"path"');
    await expect(run("read_file", { path: "" })).rejects.toThrow('"path"');
  });
});

describe("readAllowed", () => {
  it("applies the same policy to direct reads", () => {
    expect(readAllowed("coordinator", policy, path.join(project, "src", "a.ts"))).toContain("const Token");
    expect(() => readAllowed("coordinator", policy, path.join(project, ".env"))).toThrow("never read");
  });
});

describe("list_directory", () => {
  it("hides secrets", async () => {
    const output = await run("list_directory", { path: "." });
    expect(output).toContain("src/\n");
    expect(output).not.toContain(".env");
    expect(output).not.toContain("keys");
  });
});

describe("search_files", () => {
  it("skips Tandem's own data", async () => {
    const [, , search] = readTools("researcher", { ...policy, denied: [path.join(project, "src")] }, project);
    expect(await search!.run({ path: ".", text: "const Token" }, new AbortController().signal)).toContain("no matches");
  });
  it("skips secrets, links, dependencies and big files", async () => {
    const output = await run("search_files", { path: ".", text: "TOKEN" });
    expect(output).toContain("src/a.ts:1: const Token = 1;");
    for (const hidden of ["secret", "outside", "dep.js", "k.txt"]) expect(output).not.toContain(hidden);
  });
  it("caps results, reports none and can be cancelled", async () => {
    expect((await run("search_files", { path: ".", text: "needle" })).match(/needle/g)).toHaveLength(200);
    expect(await run("search_files", { path: "src", text: "absent" })).toContain("no matches");
    await expect(run("search_files", { path: ".", text: "a" }, AbortSignal.abort())).rejects.toThrow();
  });
});

describe("findInFiles", () => {
  it("is not held up by a pipe in a file's place", () => {
    const pipe = path.join(root, "outside", "pipe");
    execFileSync("mkfifo", [pipe]);
    expect(() => readText(pipe)).toThrow("not a file");
  });

  const find = (text: string, over: { limit?: number; signal?: AbortSignal; denied?: string[] } = {}) =>
    findInFiles(project, text, { denied: [], limit: 20, signal: new AbortController().signal, ...over });

  it("finds by name and by the first line, leaving out what agents may not read", async () => {
    expect(await find("token")).toEqual([{ path: path.join("src", "a.ts"), line: 1, text: "const Token = 1;" }]);
    expect(await find("MANY")).toEqual([{ path: "many.txt", line: 0, text: "" }]);
    expect(await find("big.b")).toEqual([{ path: "big.bin", line: 0, text: "" }]);
    expect(await find("a.ts")).toEqual([{ path: path.join("src", "a.ts"), line: 0, text: "" }]);
    expect(await find("secret")).toEqual([]);
    expect(await find("token", { denied: [path.join(project, "src")] })).toEqual([]);
  });

  it("cuts secrets, stops at the limit and when told to", async () => {
    writeFileSync(path.join(project, "src", "needle.txt"), `key needle sk-${"a".repeat(30)}`);
    writeFileSync(path.join(project, "src", "zz.bin"), "needle\0");
    const found = await find("needle");
    expect(found.find((each) => each.path.endsWith("needle.txt") && each.line === 1)?.text).toBe("key needle [redacted]");
    expect(found.some((each) => each.path.endsWith("zz.bin"))).toBe(false);
    expect(await find("needle", { limit: 1 })).toHaveLength(1);
    expect(await find("needle", { signal: AbortSignal.abort() })).toEqual([]);
    for (let index = 0; index < 60; index++) writeFileSync(path.join(project, "src", `n${index}`), "");
    expect(await find("nowhere at all")).toEqual([]);
  });
});
