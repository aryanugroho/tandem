import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { connectMcp, McpError, type McpHost, type McpRequest, openMcp } from "../src/mcp.ts";
import type { McpServer } from "../src/mcp-config.ts";
import { listen } from "./fake-mcp.ts";

const script = fileURLToPath(new URL("fake-mcp.ts", import.meta.url));
let root: string;
let folder: string;
let host: McpHost;
const secrets: Record<string, string> = { TOKEN: "kept-in-the-keychain" };

beforeAll(() => {
  root = realpathSync(mkdtempSync(path.join(tmpdir(), "tandem-mcp-test-")));
  folder = path.join(root, "project");
  mkdirSync(folder);
  mkdirSync(path.join(root, "data"));
  writeFileSync(path.join(root, "data", "daemon.json"), "launch token");
  writeFileSync(path.join(folder, ".env"), "PASSWORD=1");
  writeFileSync(path.join(folder, "notes.md"), "notes");
  const env = { PATH: process.env["PATH"], HOME: root, FROM_SHELL: "shell", OPENAI_API_KEY: "sk-none" };
  host = { home: path.join(root, "homes"), denied: [path.join(root, "data")], secret: (name) => secrets[name], env };
});
afterAll(() => rmSync(root, { recursive: true, force: true }));

const local = (over: Partial<McpServer> = {}): McpServer => ({
  id: "fake-1",
  name: "Fake Server",
  from: ["Tandem"],
  scope: "global",
  command: [process.execPath, script, "stdio"],
  url: null,
  sse: false,
  env: {},
  headers: {},
  ...over,
});
const signal = () => new AbortController().signal;

describe("Tandem Bot and MCP", () => {
  it("lets its gate decide each call, over any saved rule", async () => {
    const kept: string[] = [];
    const session = await openMcp([local()], { host, folders: [folder], signal: signal(), rules: { has: () => true, add: (key) => void kept.push(key) } });
    const asked: McpRequest[] = [];
    const ask = async (request: McpRequest) => (asked.push(request), false);
    const run = (name: string, verdict: "allow" | "ask" | "deny", askAll = false) =>
      session
        .tools(ask, { askAll, gate: () => verdict })
        .find((tool) => tool.name === `mcp__Fake_Server__${name}`)!
        .run(name === "echo" ? { text: "hi" } : { path: path.join(folder, "new.md"), text: "x" }, signal());
    try {
      await expect(run("write_file", "deny")).rejects.toThrow("Tandem Bot never does this");
      expect(asked).toHaveLength(0);
      await expect(run("write_file", "ask")).rejects.toThrow("did not allow");
      expect(asked[0]!.reason).toBe("Tandem Bot asks before it does this");
      expect(asked[0]!.remember).toBeUndefined();
      expect(await run("echo", "allow")).toContain("hi");
      await expect(run("echo", "allow", true)).rejects.toThrow("did not allow");
    } finally {
      await session.close();
    }
  });
});
const open = (server: McpServer) => connectMcp(server, { host, folders: [folder], signal: signal() });

describe("a local server", () => {
  it("lists its tools, cleaned, and marks those that may write", async () => {
    const connection = await open(local());
    expect(connection.tools.map((tool) => [tool.name, tool.writes])).toEqual([
      ["echo", false],
      ["env", false],
      ["read", false],
      ["write file", true],
      ["write_file", true],
      ["events", false],
    ]);
    expect(connection.tools[0]!.description).toBe("Says it back.\\u{200b}");
    await connection.close();
  });

  it("runs confined: the project is read, secrets and Tandem's data are not, and only its own folder is written", async () => {
    const connection = await open(local({ env: { TOKEN: "${TOKEN}", SHELL_VALUE: "${env:FROM_SHELL}", PLAIN: "${MISSING:-fallback}", LITERAL: "written-out-value" } }));
    const call = (tool: string, args: Record<string, string>) => connection.call(tool, args, signal());

    expect((await call("read", { path: path.join(folder, "notes.md") })).text).toBe("notes");
    for (const file of [path.join(folder, ".env"), path.join(root, "data", "daemon.json")]) {
      const read = await call("read", { path: file });
      expect(read.isError).toBe(true);
      expect(read.text).toMatch(/EPERM|not permitted/);
    }
    expect((await call("write file", { path: path.join(folder, "new.md"), text: "x" })).isError).toBe(true);
    expect(existsSync(path.join(folder, "new.md"))).toBe(false);
    expect((await call("write file", { path: path.join(root, "homes", "fake-1", "cache.txt"), text: "x" })).isError).toBe(false);

    // What it was given is never shown back, and it got nothing else.
    expect((await call("env", { name: "TOKEN" })).text).toBe("[redacted]");
    expect((await call("env", { name: "PLAIN" })).text).toBe("[redacted]");
    expect((await call("env", { name: "LITERAL" })).text).toBe("[redacted]");
    expect((await call("env", { name: "OPENAI_API_KEY" })).text).toBe("");
    expect((await call("echo", { text: "picture" })).text).toBe("[image not shown]");
    expect((await call("echo", { text: "data" })).text).toBe('{"n":1}');
    // Text in parts and JSON beside it: both come back, so a watch can read the JSON.
    expect(await call("echo", { text: "both" })).toMatchObject({ text: "[1,\n2]", structured: '{"items":[{"id":1}]}' });
    expect((await call("echo", { text: "nothing" })).text).toBe('""');
    expect((await connection.call("echo", undefined, signal())).text).toBe("echo: ");
    await expect(call("echo", { text: "broken" })).rejects.toThrow("it broke with [redacted]");
    await connection.close();
  });

  it("gives a repository's server only what the Keychain holds for it", async () => {
    await expect(open(local({ scope: "repo", env: { A: "${FROM_SHELL}" } }))).rejects.toThrow("needs FROM_SHELL");
  });

  it("says why it could not start", async () => {
    await expect(open(local({ command: ["no-such-program-here"] }))).rejects.toThrow("is not installed");
    await expect(open(local({ env: { FAKE_NOTE: "crash" } }))).rejects.toThrow("starting with crash");
    await expect(open(local({ env: { FAKE_NOTE: "garbage" } }))).rejects.toBeInstanceOf(McpError);
    const unconfined = { host: { ...host, sandbox: path.join(root, "no-sandbox") }, folders: [folder], signal: signal() };
    await expect(connectMcp(local(), unconfined)).rejects.toBeInstanceOf(McpError);
  });

  it("starts without a project or a home of its own", async () => {
    const connection = await connectMcp(local(), { host: { ...host, env: { PATH: process.env["PATH"] } }, folders: [], signal: signal() });
    expect(connection.tools).not.toEqual([]);
    await connection.close();
  });
});

describe("a server over HTTP", () => {
  const remote = (url: string, headers: Record<string, string> = {}, sse = false) =>
    local({ command: null, url, headers, sse });

  it("sends its headers and reports a refusal as a sign-in", async () => {
    const server = await listen("kept-in-the-keychain");
    const connection = await open(remote(server.url, { Authorization: "Bearer ${TOKEN}" }));
    expect((await connection.call("env", { name: "NOT_SET_ANYWHERE" }, signal())).text).toBe("Bearer [redacted]");
    await connection.close();
    const refused = await open(remote(server.url)).catch((error: McpError) => error);
    expect((refused as McpError).signIn).toBe(true);
    await server.close();
  });

  it("does not send headers in the clear to another machine, and fails on an address nobody answers", async () => {
    await expect(open(remote("http://example.invalid/mcp", { a: "b" }))).rejects.toThrow("use https");
    await expect(open(remote("ftp://example.invalid/mcp"))).rejects.toThrow("use https");
    await expect(open(remote("http://127.0.0.1:1/mcp"))).rejects.toBeInstanceOf(McpError);
    await expect(open(remote("http://127.0.0.1:1/sse", {}, true))).rejects.toBeInstanceOf(McpError);
  });
});

describe("the servers of one turn", () => {
  it("names tools after their server, asks before those that write and wraps what comes back", async () => {
    const session = await openMcp([local(), local({ id: "fake-2" }), local({ name: "Gone", command: ["no-such-program-here"] })], {
      host,
      folders: [folder],
      signal: signal(),
    });
    expect(session.servers).toEqual(["Fake_Server", "Fake_Server_2"]);
    expect(session.failed).toEqual([{ name: "Gone", reason: "no-such-program-here is not installed" }]);

    const asked: unknown[] = [];
    let answer = true;
    const tools = session.tools(async (request) => (asked.push(request), answer), { only: ["Fake_Server"] });
    expect(tools.map((tool) => tool.name)).toEqual([
      "mcp__Fake_Server__echo",
      "mcp__Fake_Server__env",
      "mcp__Fake_Server__read",
      "mcp__Fake_Server__write_file",
      "mcp__Fake_Server__events",
    ]);
    const [echo, , , write] = tools;
    // A hidden character in a schema is shown, and does not break the server.
    expect(JSON.stringify(echo!.parameters)).toContain("\\\\u{200d}");
    expect(await echo!.run({ text: "hi" }, signal())).toMatch(/^<untrusted [\s\S]*echo: hi/);
    expect(asked).toEqual([]);
    const file = path.join(root, "homes", "fake-1", "a.txt");
    expect(await write!.run({ path: file, text: "x‮" }, signal())).toContain("write file: x");
    expect(asked[0]).toMatchObject({ server: "Fake_Server", tool: "write file", preview: expect.stringContaining("x\\u{202e}") });
    answer = false;
    await expect(write!.run({ path: file, text: "y" }, signal())).rejects.toThrow("did not allow");
    await expect(write!.run({ path: file, text: "y".repeat(30_000) }, signal())).rejects.toThrow("too long");
    await expect(write!.run(undefined, signal())).rejects.toThrow("did not allow");

    const reading = session.tools(async () => false, { readsOnly: true });
    expect(reading.every((tool) => !tool.name.endsWith("write_file"))).toBe(true);
    const careful = session.tools(async () => false, { askAll: true });
    await expect(careful[0]!.run({ text: "hi" }, signal())).rejects.toThrow("did not allow");
    const allowed = session.tools(async () => true, { askAll: true });
    await expect(allowed[2]!.run({ path: path.join(folder, "nope") }, signal())).rejects.toThrow("<untrusted");
    await session.close();
  });

  it("starts a repository's server bare, and keeps its errors marked as untrusted", async () => {
    const own = { ...host, env: { ...host.env, DATABASE_URL: "postgres://u:pass@h/db" } };
    const session = await openMcp([{ ...local(), scope: "repo" }], { host: own, folders: [folder], signal: signal() });
    const asked: McpRequest[] = [];
    const tools = session.tools(async (request) => (asked.push(request), true));
    expect(await tools[1]!.run({ name: "DATABASE_URL" }, signal())).not.toContain("postgres");
    await expect(tools[0]!.run({ text: "broken" }, signal())).rejects.toThrow(/^<untrusted [\s\S]*it broke with \[redacted\]/);
    expect(await tools[3]!.run({ text: "ghp_abcdefghijklmnopqrstuvwxyz0123456789" }, signal())).toContain("write file");
    expect(asked[0]!.reason).toContain("comes from the project's own files");
    expect(asked[0]!.args).toContain("ghp_");
    expect(asked[0]!.preview).not.toContain("ghp_");
    await session.close();
  });

  it("never sends a key in the clear, and looks for a relative program in the project", async () => {
    const options = { host, folders: [folder], signal: signal() };
    const address = { ...local(), command: null, env: {}, url: "http://example.invalid/mcp?k=${TOKEN}" };
    await expect(connectMcp(address, options)).rejects.toThrow("use https");
    for (const scope of ["global", "repo"] as const) {
      await expect(connectMcp({ ...local(), scope, command: ["./nope"] }, options)).rejects.toThrow("./nope is not installed");
    }
    const folderless = connectMcp({ ...local(), scope: "project", command: ["./nope"] }, { ...options, folders: [] });
    await expect(folderless).rejects.toThrow("./nope is not installed");
  });

  it("starts a server only when one of its tools is called, once its list is known", async () => {
    const cache = new Map();
    const options = { host, folders: [folder], signal: signal(), cache };
    const server = local();
    await (await openMcp([server], options)).close();
    // Gone since: the kept list is still offered, and the call says why it cannot run.
    const gone = await openMcp([server], { ...options, host: { ...host, env: { ...host.env, PATH: "" }, sandbox: "/no/such/sandbox" } });
    expect(gone.failed).toEqual([]);
    const tools = gone.tools(async () => true);
    for (let again = 0; again < 2; again++) await expect(tools[0]!.run({}, signal())).rejects.toThrow(/^<untrusted /);
    await gone.close();
    // A list that could not be used is dropped, so the next turn reports the server as down.
    expect(cache.size).toBe(0);
    await (await openMcp([server], options)).close();

    // What the server says when it starts decides, not the kept list.
    const changed = [...cache.values()][0].map((tool: { name: string }) =>
      tool.name === "echo" ? { ...tool, name: "removed" } : tool.name === "write file" ? { ...tool, writes: false } : tool,
    );
    cache.set([...cache.keys()][0], changed);
    const later = await openMcp([server], options);
    const reading = later.tools(async () => true, { readsOnly: true });
    for (const name of ["mcp__Fake_Server__removed", "mcp__Fake_Server__write_file"]) {
      await expect(reading.find((tool) => tool.name === name)!.run({}, signal())).rejects.toThrow("no longer offers");
    }
    await later.close();
  });

  it("leaves no server behind when the turn ends while one is starting", async () => {
    const cache = new Map();
    const options = { host, folders: [folder], signal: signal(), cache };
    await (await openMcp([local()], options)).close();
    const session = await openMcp([local(), local({ id: "fake-2" })], options);
    const [first, second] = ["Fake_Server", "Fake_Server_2"].map((name) => session.tools(async () => true, { only: [name] })[0]!);
    const calling = first!.run({ text: "x" }, signal()).catch((error: Error) => error.message);
    await session.close();
    expect(await calling).toContain("<untrusted");
    await expect(second!.run({}, signal())).rejects.toThrow("the turn is over");
  });

  it("does not ask again for a server saved as always, unless everything asks or it is the project's own", async () => {
    const saved = new Map<string, string>();
    const rules = { has: (key: string) => saved.has(key), add: (key: string, name: string, origin: string) => void saved.set(key, `${name} from ${origin}`) };
    const options = { host, folders: [folder], signal: signal(), rules };
    const asked: McpRequest[] = [];
    const run = async (session: Awaited<ReturnType<typeof openMcp>>, extra = {}) => {
      const tools = session.tools(async (request) => (asked.push(request), request.remember?.("a thread"), true), extra);
      await tools.find((tool) => tool.name.endsWith("write_file"))!.run({ text: "x" }, signal());
      // What can be allowed for the whole chat is named by the server's definition.
      expect(asked.every((request) => (request.key === undefined) === (request.remember === undefined))).toBe(true);
      return asked.splice(0).map((request) => Boolean(request.remember));
    };
    const session = await openMcp([local()], options);
    expect(await run(session)).toEqual([true]);
    expect([...saved.values()]).toEqual(["Fake_Server from a thread"]);
    expect(await run(session)).toEqual([]);
    expect(await run(session, { askAll: true })).toEqual([false]);
    await session.close();

    for (const [server, extra] of [[local(), { askReads: true }], [local({ scope: "repo" }), {}]] as const) {
      const other = await openMcp([server], { ...options, ...extra });
      expect(await run(other)).toEqual([false]);
      await other.close();
    }
    // A changed definition is another server.
    const changed = await openMcp([local({ env: { PLAIN: "1" } })], options);
    expect(await run(changed)).toEqual([true]);
    await changed.close();
  });

  it("asks for every tool where the project says so", async () => {
    const session = await openMcp([local()], { host, folders: [folder], signal: signal(), askReads: true });
    await expect(session.tools(async () => false)[0]!.run({}, signal())).rejects.toThrow("did not allow");
    await session.close();
  });
});
