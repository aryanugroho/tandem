import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import type { ModelEvent } from "@tandem/core";
import { start } from "@tandem/daemon";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { runCli, usage } from "../src/cli.ts";

const root = realpathSync(mkdtempSync(path.join(tmpdir(), "tandem-cli-")));
const project = path.join(root, "app");
const data = path.join(root, "data");
mkdirSync(project);
writeFileSync(path.join(project, "a.txt"), "x");

const turns: (ModelEvent[] | "fail" | "hang")[] = [];
let daemon: Awaited<ReturnType<typeof start>>;
beforeAll(async () => {
  daemon = await start({
    userHome: root,
    dataDirectory: data,
    storageRoot: path.join(root, "Tandem"),
    provider: () => ({
      async *stream() {
        const turn = turns.shift()!;
        if (turn === "fail") throw new Error("rate limited");
        if (turn === "hang") {
          await fetch(`http://127.0.0.1:${daemon.port}/health`);
          return;
        }
        yield* turn;
      },
    }),
  });
});
afterAll(async () => {
  await daemon.stop();
  rmSync(root, { recursive: true, force: true });
});

function terminal(approve = true) {
  const output: string[] = [];
  const commands: string[][] = [];
  return {
    output,
    commands,
    text: () => output.join(""),
    write: (text: string) => void output.push(text),
    confirm: async () => approve,
    run: (file: string, args: string[]) => void commands.push([file, ...args]),
  };
}
const cli = async (argv: string[], io = terminal()) => {
  await runCli(argv, io, data);
  return io;
};
const toolCall = (name: string, input: unknown): ModelEvent[] => [{ type: "tool-call", call: { id: "1", name, input } }];
const say = (text: string): ModelEvent[] => [{ type: "text", text }];

describe("tandem", () => {
  it("prints usage for anything it does not know", async () => {
    for (const argv of [[], ["nope"], ["project", "add", "x"], ["chat", "app"], ["key", "set", "nope"]]) {
      expect((await cli(argv)).text()).toBe(usage);
    }
  });
  it("stores a key without ever seeing it", async () => {
    const io = await cli(["key", "set", "anthropic"]);
    expect(io.commands).toEqual([["/usr/bin/security", "add-generic-password", "-U", "-s", "dev.tandem.app", "-a", "anthropic", "-w"]]);
  });
  it("adds and lists projects, and shows daemon errors", async () => {
    expect((await cli(["project", "add", "app", project])).text()).toBe("added app\n");
    expect((await cli(["projects"])).text()).toBe(`app  ${project}\n`);
    await expect(cli(["project", "add", "app", project])).rejects.toThrow("UNIQUE");
    await expect(cli(["chat", "missing", "hi"])).rejects.toThrow("no project called missing");
    await expect(runCli(["projects"], terminal(), path.join(root, "nowhere"))).rejects.toThrow("not running");
  });
  it("drives a whole run: plan approval, threads, tools and the answer", async () => {
    const plan = toolCall("start_threads", { tasks: [{ title: "look", brief: "find a.txt" }] });
    turns.push(plan, toolCall("read_file", { path: "a.txt" }), say("thread notes"), say("The answer."));
    const text = (await cli(["chat", "app", "what", "is", "here"])).text();
    expect(text).toContain("- look: find a.txt");
    expect(text).toContain("> start_threads");
    expect(text).toMatch(/\[\w{4}\] > read_file/);
    expect(text).toMatch(/\[\w{4}\] < read_file (ok|failed) \d+ ms/);
    expect(text).toMatch(/\[\w{4}\] done/);
    expect(text).toContain("The answer.");
    expect(text).not.toContain("thread notes");
  });
  it("shows the instruction files it loaded and how each tool call went", async () => {
    writeFileSync(path.join(project, "AGENTS.md"), "be brief");
    turns.push(toolCall("read_file", { path: "AGENTS.md" }), toolCall("read_file", { path: "missing" }), say("ok"));
    const text = (await cli(["chat", "app", "look"])).text();
    expect(text).toContain(`instructions: ${path.join(project, "AGENTS.md")}`);
    expect(text).toMatch(/< read_file ok \d+ ms/);
    expect(text).toMatch(/< read_file failed \d+ ms/);
  });
  it("asks on the terminal before a risky write, and undoes it", async () => {
    turns.push(toolCall("write_file", { path: "CLAUDE.md", content: "rules" }), say("ok"));
    const io = await cli(["chat", "app", "write it"]);
    expect(io.text()).toContain("this file tells agents how to behave\nrules");
    const checkpoint = /tandem undo (\d+)/.exec(io.text())![1]!;
    expect((await cli(["undo", checkpoint])).text()).toBe(`restored ${path.join(project, "CLAUDE.md")}\n`);
    await expect(cli(["undo", checkpoint])).rejects.toThrow("nothing to undo");
  });
  it("says when a long conversation was summarized", async () => {
    // Each chat command starts its own conversation, so one is kept by answering every message in it.
    const original = globalThis.fetch;
    let session: string | undefined;
    globalThis.fetch = async (input, init) => {
      if (String(input).endsWith("/sessions") && init?.method === "POST" && session) return new Response(session, { status: 201 });
      const response = await original(input, init);
      if (String(input).endsWith("/sessions") && init?.method === "POST") session = await response.clone().text();
      return response;
    };
    try {
      turns.push(say("one"), say("two"), say("the summary"), say("three"));
      await cli(["chat", "-", "x".repeat(500_000)]);
      await cli(["chat", "-", "again"]);
      expect((await cli(["chat", "-", "and again"])).text()).toContain("earlier messages were summarized");
    } finally {
      globalThis.fetch = original;
    }
  });
  it("shows failures and cancellation", async () => {
    turns.push("fail");
    expect((await cli(["chat", "-", "hi"])).text()).toContain("failed: rate limited");

    turns.push("hang");
    const io = terminal();
    const sessions: string[] = [];
    const original = globalThis.fetch;
    globalThis.fetch = async (input, init) => {
      const url = String(input);
      const match = /sessions\/([^/]+)\/messages/.exec(url);
      if (match) sessions.push(match[1]!);
      if (url.endsWith("/health")) {
        await original(url.replace("/health", `/sessions/${sessions[0]}/cancel`), {
          method: "POST",
          headers: { authorization: `Bearer ${daemon.token}` },
        });
      }
      return original(input, init);
    };
    try {
      await runCli(["chat", "-", "hi"], io, data);
    } finally {
      globalThis.fetch = original;
    }
    expect(io.text()).toContain("cancelled");
  });
});
