// @vitest-environment node
import { mkdirSync, mkdtempSync, realpathSync, rmSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import path from "node:path";
import { start } from "@tandem/daemon";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { type Client, createClient } from "../src/api.ts";
import { fakeKeychain } from "../../../packages/providers/test/fake-keychain.ts";

const root = realpathSync(mkdtempSync(path.join(tmpdir(), "tandem-ui-")));
mkdirSync(path.join(root, "app"));
let daemon: Awaited<ReturnType<typeof start>>;
let client: Client;

beforeAll(async () => {
  daemon = await start({
    userHome: root,
    env: {},
    // Never asks npm over the network from a test.
    versions: async () => ({ installed: "1.0.0", latest: "1.0.0" }),
    keychain: fakeKeychain().run,
    fetch: (async () => Response.json({ data: [] })) as typeof fetch,
    dataDirectory: path.join(root, "data"),
    storageRoot: path.join(root, "Tandem"),
    provider: () => ({
      async *stream() {
        // Long enough to arrive in more than one chunk, with characters that must not be split.
        yield { type: "text", text: "héllo ".repeat(20_000) };
        yield { type: "usage", inputTokens: 1, outputTokens: 2 };
      },
    }),
  });
  client = createClient(daemon);
});
afterAll(async () => {
  await daemon.stop();
  rmSync(root, { recursive: true, force: true });
});

describe("the desktop client against a real daemon", () => {
  it("lists, converses and replays", async () => {
    expect(await client.health()).toEqual({ ok: true });
    expect((await client.model()).model).toContain(":");
    expect(await client.projects()).toEqual([]);
    const { id } = await client.createSession(null);
    const seen: string[] = [];
    await client.send(id, "hi", (stored) => seen.push(stored.event.type));
    await expect(client.resume(id, () => {})).rejects.toThrow("nothing is waiting");
    expect(seen).toEqual(["user", "context", "text", "usage", "done"]);
    const replay = await client.events(id);
    expect(replay.map((stored) => stored.event.type)).toEqual(seen);
    expect(await client.events(id, replay[0]!.seq)).toHaveLength(seen.length - 1);
    expect((await client.session(id)).running).toBe(false);
    expect(await client.sessions()).toEqual([{ id, projectId: null, title: "hi", mode: "auto" }]);
    await client.cancel(id);
  });
  it("attaches a file, reads it back, and sends its id with a message", async () => {
    const png = new File([new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1])], "shot*é.png", { type: "image/png" });
    const saved = await client.attach(png, "image/png");
    expect(saved).toMatchObject({ name: "shot_é.png", mime: "image/png", size: 9 });
    expect([...new Uint8Array(await (await client.attachment(saved.id)).arrayBuffer())]).toHaveLength(9);
    await expect(client.attach(new File(["x"], "a.png", { type: "image/png" }), "image/png")).rejects.toThrow("is not image/png");
    const { id } = await client.createSession(null);
    const seen: { type: string; attachments?: unknown }[] = [];
    await client.send(id, "look", (stored) => seen.push(stored.event), undefined, undefined, undefined, [saved.id]);
    expect(seen[0]).toMatchObject({ type: "user", attachments: [saved] });
  });
  it("asks for pictures and keeping them by id, and is told when there are none", async () => {
    const none = "00000000-0000-0000-0000-000000000000";
    await expect(client.media(none)).rejects.toThrow("unknown picture");
    await expect(client.useMedia(none, "nope", "hero")).rejects.toThrow("unknown project");
    await expect(client.useMedia(none, "nope")).rejects.toThrow("unknown project");
  });
  it("lists, changes and tests MCP servers", async () => {
    expect((await client.mcp(null)).servers).toEqual([]);
    const { id } = await client.addProject("mcp", path.join(root, "app"));
    expect((await client.mcp(id)).coordinator).toBe(true);
    expect((await client.changeMcp("settings", { coordinator: false })).coordinator).toBe(false);
    await expect(client.testMcp({})).rejects.toThrow("give the server a name");
  });
  it("searches and reveals", async () => {
    expect((await client.home()).needs).toEqual([]);
    expect(await client.imports()).toEqual([]);
    expect((await client.storage()).folders).toBeInstanceOf(Array);
    await client.revealStorage();
    await expect(client.chooseStorage(root)).rejects.toThrow("cannot be used");
    expect(await client.artifacts()).toEqual([]);
    await expect(client.revealArtifact("/etc/hosts")).rejects.toThrow("unknown artifact");
    await expect(client.openLink("file:///etc/hosts")).rejects.toThrow("only web addresses");
    expect(await client.discovered("nothing")).toEqual({ count: 0 });
    expect(await client.runImport({})).toMatchObject({ imported: 0 });
    expect((await client.search("", null)).threads).toEqual([]);
    await expect(client.search("x", null, AbortSignal.abort())).rejects.toThrow();
    await expect(client.revealFile("nope", "/x")).rejects.toThrow("unknown project");
    await expect(client.openFile("nope", "/x", "cursor")).rejects.toThrow("unknown project");
    await expect(client.preview("/etc/hosts", null)).rejects.toThrow("no such file in this project");
    // Never run for real here: an agent with no npm line is refused before anything starts.
    await expect(client.installRuntime("agy", false)).rejects.toThrow("no install command");
    // Nothing is newer, and an agent that does not exist has no models.
    expect(Object.values(await client.runtimeUpdates()).every((newer) => !newer)).toBe(true);
    await expect(client.runtimeModels("nobody")).rejects.toThrow("not found");
    // Never opened for real here: an agent that does not exist is refused before Terminal or the agent starts.
    await expect(client.signInRuntime("nobody")).rejects.toThrow("not found");
    await expect(client.refreshQuota("nobody")).rejects.toThrow("not found");
    await expect(client.runtimeAccount("nobody")).rejects.toThrow("not found");
    await expect(client.signOutRuntime("nobody")).rejects.toThrow("not found");
    await expect(client.cancelSignIn("nobody")).resolves.toEqual({ ok: true });
    // Without a key, ElevenLabs offers no model.
    expect(await client.speechModels()).toEqual({ models: [] });
  });
  it("starts a chat in a mode and changes it", async () => {
    const { id } = await client.createSession(null, "manual");
    await client.setMode(id, "bypass");
    expect((await client.session(id)).mode).toBe("bypass");
  });

  it("reads and changes the coordinator settings", async () => {
    expect((await client.agents()).showPlan).toBe(true);
    expect((await client.saveAgents({ threads: 2 })).threads).toBe(2);
  });
  it("manages provider keys", async () => {
    expect((await client.permissions()).commands).toBe("ask");
    expect((await client.savePermissions({ dailyLimitUsd: 3 })).dailyLimitUsd).toBe(3);
    expect((await client.spend()).limitUsd).toBe(3);
    expect((await client.allowSpend()).limitUsd).toBe(4);
    expect((await client.quota()).windows).toEqual([]);
    expect(await client.botSession(null)).toMatchObject({ projectId: null });
    expect(await client.jobs()).toEqual([]);
    const job = await client.createJob({ name: "Brief", prompt: "Summarize", schedule: { every: "day", at: "08:00" }, projectId: null });
    expect((await client.saveJob(job.id, { enabled: false })).enabled).toBe(false);
    await client.runJob(job.id);
    await client.removeJob(job.id);
    expect(await client.watches()).toEqual([]);
    expect(await client.inbox()).toEqual([]);
    await expect(client.createWatch({ name: "CI", kind: "ci", projectId: "nope", server: "GitHub", tool: "list_runs", args: {}, everyMinutes: 10 })).rejects.toThrow();
    await expect(client.saveWatch("nope", { enabled: false })).rejects.toThrow();
    await expect(client.checkWatch("nope")).rejects.toThrow();
    await expect(client.removeWatch("nope")).rejects.toThrow();
    await expect(client.dismissInbox(1)).rejects.toThrow("nothing to dismiss");
    expect((await client.saveBotRules({ read: "ask" })).read).toBe("ask");
    expect((await client.botRules()).read).toBe("ask");
    expect((await client.saveBotPrefs({ needsYou: "brief" })).needsYou).toBe("brief");
    expect(await client.botPrefs()).toMatchObject({ on: true, needsYou: "brief" });
    expect((await client.continueQuota("Claude Code")).atLimit).toBe("pause");
    expect(await client.housekeeping()).toEqual({ keepMediaDays: 0 });
    expect(await client.saveHousekeeping(90, true)).toEqual({ keepMediaDays: 90, removed: 0 });
    expect(await client.housekeeping()).toEqual({ keepMediaDays: 0 });
    expect(await client.saveHousekeeping(90)).toEqual({ keepMediaDays: 90, removed: 0 });
    expect(await client.housekeeping()).toEqual({ keepMediaDays: 90 });
    await client.saveHousekeeping(0);
    expect((await client.providers()).map((provider) => provider.key)).toEqual([null, null, null, null, null]);
    expect((await client.saveKey("openai", "sk-0123456789abcdefgh")).status).toBe("ok");
    expect((await client.checkProvider("openai")).status).toBe("ok");
    expect((await client.removeKey("openai")).every((provider) => provider.key === null)).toBe(true);
  });
  it("passes the daemon's own message on when it refuses", async () => {
    await expect(client.session("nope")).rejects.toThrow("unknown session");
    await expect(client.approve("nope", true)).rejects.toThrow("nothing is waiting");
  });
  it("sends each kind of answer in the daemon's words", async () => {
    const bodies: unknown[] = [];
    const spy = createClient({ port: 1, token: "t" }, async (_url, init) => (bodies.push(JSON.parse(String(init!.body))), new Response("{}")));
    for (const answer of [true, false, "once", "turn", "deny"] as const) await spy.approve("x", answer);
    expect(bodies).toEqual([true, false, true, "turn", false].map((approved) => ({ approved })));
  });
  it("reads, undoes and redoes a checkpoint", async () => {
    await expect(client.checkpoint(999)).rejects.toThrow("no such checkpoint");
    const asked: string[] = [];
    const spy = createClient({ port: 1, token: "t" }, async (url, init) => {
      asked.push(`${init!.method} ${String(url).split(":1")[1]} ${init!.body ?? ""}`.trim());
      return new Response("{}");
    });
    await spy.checkpoint(7);
    await spy.undo(7, "keep", "/a");
    await spy.redo(7);
    expect(asked).toEqual(['GET /checkpoints/7', 'POST /checkpoints/7/undo {"mode":"keep","path":"/a"}', "POST /checkpoints/7/redo {}"]);
  });
  it("lists, saves and revokes rules", async () => {
    expect(await client.rules()).toEqual([]);
    expect((await client.runtimes()).map((entry) => entry.id)).toContain("claude");
    await expect(client.addAgent({ name: "", command: "x", env: [] })).rejects.toThrow("give the agent a name");
    expect((await client.testAgent({ name: "Gone", command: "/no/such/agent", env: [] })).ok).toBe(false);
    expect(await client.removeAgent("custom-none")).toEqual({ ok: true });
    await expect(client.saveRule("nope", "x")).rejects.toThrow("unknown session");
    await expect(client.revokeRule(9)).rejects.toThrow("no such rule");
    expect(await client.mcpRules()).toEqual([]);
    await expect(client.forgetMcpRule("p", "k")).rejects.toThrow("no such rule");
  });
  it("asks for a worktree to be opened or removed", async () => {
    await expect(client.openWorktree("nope", "cursor")).rejects.toThrow("no worktree");
    await expect(client.removeWorktree("nope")).rejects.toThrow("no worktree");
  });
  it("stops a thread and starts a waiting one, and is told when there is none", async () => {
    await expect(client.stopThread("nope")).rejects.toThrow();
    await expect(client.pauseThread("nope", true)).rejects.toThrow();
    await expect(client.addTask("nope", "more")).rejects.toThrow();
    await expect(client.answerAsk("nope", null)).rejects.toThrow("nothing is waiting");
    await expect(client.answerAsk("nope", "yes")).rejects.toThrow("nothing is waiting");
    const { id } = await client.createSession(null);
    await expect(client.startWaiting(id, "plan", 0)).rejects.toThrow("nothing is waiting");
    await client.send(id, "background", () => {});
    expect((await client.session(id)).background).toEqual({ running: [], waiting: [], slots: expect.any(Number) });
  });
  it("queues a message, and is told when what it changes has gone", async () => {
    const { id } = await client.createSession(null);
    expect((await client.queueMessage(id, "hi")).id).toBeTruthy();
    await expect(client.editQueued(id, "gone", "x")).rejects.toThrow();
    await expect(client.removeQueued(id, "gone")).rejects.toThrow();
    await client.resumeQueue(id);
    await vi.waitFor(async () => expect((await client.session(id)).running).toBe(false));
  });

  it("sets, checks and accepts a goal", async () => {
    const { id } = await client.createSession(null);
    await expect(client.setGoal(id, "")).rejects.toThrow();
    const { goalId } = await client.setGoal(id, "the bug is gone");
    const seen: string[] = [];
    await client.checkGoal(id, goalId, (event) => seen.push(event.event.type));
    expect(seen).toContain("goal-check");
    await client.acceptGoal(id, goalId);
    expect((await client.events(id)).map((entry) => entry.event.type)).toContain("goal-answer");
  });
  it("adds a project from a folder", async () => {
    const added = await client.addProject("app", path.join(root, "app"));
    expect(added.folders).toEqual([{ path: path.join(root, "app"), access: "rw", trusted: true }]);
    await expect(client.addProject("home", homedir())).rejects.toThrow("home directory");
  });
  it("keeps project memory", async () => {
    const [app] = await client.projects();
    const added = await client.addMemory(app!.id, "Uses git.");
    await client.editMemory(app!.id, added.id, "Uses git refs.");
    expect((await client.memory(app!.id)).map((entry) => entry.text)).toEqual(["Uses git refs."]);
    await client.removeMemory(app!.id, added.id);
    expect(await client.memory(app!.id)).toEqual([]);
  });
  it("shows and changes a project", async () => {
    const [app] = await client.projects();
    expect((await client.project(app!.id)).settings.worktrees).toBe(true);
    expect((await client.updateProject(app!.id, { language: "English" })).settings.language).toBe("English");
    expect(await client.autofix(app!.id)).toEqual({ records: [], error: null });
  });
});
