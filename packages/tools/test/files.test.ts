import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { readAllowed, readTools } from "../src/index.ts";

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
