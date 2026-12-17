import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import type { AgentEvent, ModelEvent, ModelProvider } from "@tandem/core";
import { ensureStorage, openStore } from "@tandem/store";
import { afterAll, describe, expect, it } from "vitest";
import { runTurn, type TurnOptions } from "../src/index.ts";
import { callTool, fakeProvider, say } from "./fake.ts";

const root = realpathSync(mkdtempSync(path.join(tmpdir(), "tandem-turn-")));
const project = path.join(root, "app");
for (const dir of ["app/pkg/a/b/c/d", "app/node_modules", "app/keys"]) mkdirSync(path.join(root, dir), { recursive: true });
for (const dir of ["app", "app/pkg", "app/pkg/a/b/c/d", "app/node_modules", "app/keys"]) {
  writeFileSync(path.join(root, dir, "AGENTS.md"), `rules of ${dir}`);
}
const storageRoot = ensureStorage(path.join(root, "Tandem"));
afterAll(() => rmSync(root, { recursive: true, force: true }));

function setup(provider: ModelProvider, projectless = false) {
  const store = openStore(":memory:");
  const id = projectless ? null : store.createProject("app", [{ path: project, access: "rw", trusted: true }]).id;
  const session = store.createSession(id);
  const events: { threadId: string | null; event: AgentEvent }[] = [];
  const options: TurnOptions = {
    store,
    provider,
    storageRoot,
    sessionId: session.id,
    text: "look around",
    signal: new AbortController().signal,
    approvePlan: async () => true,
    emit: (threadId, event) => events.push({ threadId, event }),
  };
  return { store, session, events, options };
}
const plan = (count: number): ModelEvent[] =>
  callTool("start_threads", { tasks: Array.from({ length: count }, (_, i) => ({ title: `t${i}`, brief: "b" })) });
const toolOutputs = (store: ReturnType<typeof openStore>, sessionId: string) =>
  store.messages(sessionId).flatMap((message) => (message.role === "tool" ? [message.output] : []));

describe("runTurn", () => {
  it("loads root and nested instructions, answers directly and persists the conversation", async () => {
    const fake = fakeProvider([say("hello")]);
    const { store, session, events, options } = setup(fake.provider);
    await runTurn(options);
    expect(events[0]!.event).toEqual({ type: "user", text: "look around" });
    const context = events[1]!.event as Extract<AgentEvent, { type: "context" }>;
    expect(context.files).toEqual([path.join(project, "AGENTS.md"), path.join(project, "pkg", "AGENTS.md")]);
    expect(fake.requests[0]!.system).toContain("rules of app/pkg");
    expect(store.messages(session.id).map((message) => message.role)).toEqual(["user", "assistant"]);
    expect(store.threads(session.id)).toEqual([]);
  });

  it("works for a chat without a project", async () => {
    const fake = fakeProvider([say("hello")]);
    const { options } = setup(fake.provider, true);
    await runTurn(options);
    expect(fake.requests[0]!.system).toContain(storageRoot);
    expect(fake.requests[0]!.system).not.toContain("instruction files");
  });

  it("runs an approved plan with at most three threads at once", async () => {
    let active = 0;
    let peak = 0;
    let turn = 0;
    const provider: ModelProvider = {
      async *stream(request) {
        if (request.system.startsWith("You are the coordinator")) {
          yield* turn++ === 0 ? plan(5) : say("summary");
          return;
        }
        peak = Math.max(peak, ++active);
        await new Promise((resolve) => setTimeout(resolve, 5));
        active--;
        yield* say("found");
      },
    };
    const { store, session, events, options } = setup(provider);
    await runTurn(options);
    expect(peak).toBe(3);
    expect(store.threads(session.id).map((thread) => [thread.title, thread.status])).toEqual(
      [0, 1, 2, 3, 4].map((i) => [`t${i}`, "completed"]),
    );
    expect(events.filter((entry) => entry.threadId !== null)).toHaveLength(20);
    expect(events.filter((entry) => entry.event.type === "thread-start")[0]!.event).toEqual({ type: "thread-start", title: "t0", brief: "b" });
    expect(events.filter((entry) => entry.event.type === "thread-end")).toHaveLength(5);
    expect(events.find((entry) => entry.event.type === "plan-answer")!.event).toMatchObject({ approved: true });
    expect(toolOutputs(store, session.id)[0]).toContain("## t4 (completed)");
  });

  it("starts nothing when the plan is rejected or malformed", async () => {
    const fake = fakeProvider([plan(1), plan(6), callTool("start_threads", null), callTool("start_threads", { tasks: [null] }), say("ok")]);
    const { store, session, events, options } = setup(fake.provider);
    await runTurn({ ...options, approvePlan: async () => false });
    expect(events.find((entry) => entry.event.type === "plan-answer")!.event).toMatchObject({ approved: false });
    expect(store.threads(session.id)).toEqual([]);
    const outputs = toolOutputs(store, session.id);
    expect(outputs[0]).toContain("rejected");
    for (const output of outputs.slice(1)) expect(output).toContain('"tasks" must be');
  });

  it("records failed and cancelled threads as such", async () => {
    const failing = fakeProvider([plan(1), new Error("quota"), say("ok")]);
    const first = setup(failing.provider);
    await runTurn(first.options);
    expect(first.store.threads(first.session.id)[0]).toMatchObject({ status: "failed", result: "quota" });

    const controller = new AbortController();
    const provider: ModelProvider = {
      async *stream(request) {
        if (request.system.startsWith("You are the coordinator")) yield* plan(5);
        else controller.abort();
      },
    };
    const second = setup(provider);
    await runTurn({ ...second.options, signal: controller.signal });
    const threads = second.store.threads(second.session.id);
    expect(threads.length).toBeLessThanOrEqual(3);
    expect(threads.every((thread) => thread.status === "cancelled")).toBe(true);
    expect(second.events.at(-1)!.event).toEqual({ type: "cancelled" });
  });

  it("rejects an unknown session", async () => {
    const { options } = setup(fakeProvider([]).provider);
    await expect(runTurn({ ...options, sessionId: "nope" })).rejects.toThrow("unknown session");
  });
});
