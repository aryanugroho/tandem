import { type ChildProcess, execFileSync, spawn } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { chromium, type Browser, type Page } from "playwright-core";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { start } from "../../apps/daemon/src/start.ts";
import type { ModelEvent, ModelRequest } from "../../packages/core/src/index.ts";

// The real UI in a real browser against a real daemon; only the model is a stand-in.
import { fakeKeychain } from "../../packages/providers/test/fake-keychain.ts";

const root = realpathSync(mkdtempSync(path.join(tmpdir(), "tandem-desktop-")));
const project = path.join(root, "restore-app");
mkdirSync(project);
writeFileSync(path.join(project, "restore.ts"), "export const restore = () => checkout();");
const git = (...args: string[]) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.com", ...args], { cwd: project });
// What Claude Code would have left in this user's home; made up, and the only home the daemon looks in.
const transcripts = path.join(root, ".claude", "projects", "restore-app");
mkdirSync(transcripts, { recursive: true });
const said = (role: string, content: string) => JSON.stringify({ type: role, cwd: project, message: { role, content } });
writeFileSync(path.join(transcripts, "one.jsonl"), `${said("user", "Why does restore overwrite my changes?")}\n${said("assistant", "It runs checkout.")}\n`);
git("init", "-q", "-b", "main");
git("add", "restore.ts");
git("commit", "-qm", "restore");
const address = "http://localhost:1420";
const shots = process.env["TANDEM_SHOTS"];
let browserApproval: { resolve: (token: string) => void; reject: (error: Error) => void };
// The app follows the system theme: "dark" walks the same screens in it.
const colorScheme = process.env["TANDEM_SCHEME"] === "dark" ? "dark" : "light";

const call = (id: string, name: string, input: unknown): ModelEvent => ({ type: "tool-call", call: { id, name, input } });
function reply(request: ModelRequest): ModelEvent[] {
  const results = request.messages.filter((message) => message.role === "tool").length;
  const usage: ModelEvent = { type: "usage", inputTokens: 900, outputTokens: 100 };
  // Threads run on after the turn: the coordinator says so once, and the answer comes with their reports.
  const last = request.messages.at(-1)!;
  if (last.role === "tool" && last.name === "start_threads" && last.output.startsWith("Started ")) return [{ type: "text", text: "Started. I will report when they are back." }, usage];
  if (request.messages.findLast((message) => message.role === "user")!.text === "Write down the rule") {
    if (request.messages.at(-1)!.role === "tool") return [{ type: "text", text: "Left it as it was." }, usage];
    return [call("rule", "write_file", { path: "AGENTS.md", content: "Never restore over uncommitted changes." }), usage];
  }
  if (request.messages.findLast((message) => message.role === "user")!.text === "Draw a harbour") {
    if (request.messages.at(-1)!.role === "tool") return [{ type: "text", text: "Made it." }, usage];
    return [call("draw", "generate_images", { prompt: "A quiet harbour at dawn", count: 2, size: "1536x1024", quality: "low" }), usage];
  }
  if (request.messages.findLast((message) => message.role === "user")!.text === "Cut the demo") {
    if (request.messages.at(-1)!.role === "tool") return [{ type: "text", text: "Trimmed." }, usage];
    return [call("cut", "trim_video", { path: "demo.mov", start: 2, duration: 3 }), usage];
  }
  if (request.messages.findLast((message) => message.role === "user")!.text === "Read it aloud") {
    if (request.messages.at(-1)!.role === "tool") return [{ type: "text", text: "Recorded." }, usage];
    return [call("say", "generate_voice", { text: "Restore stops when the tree is dirty. It says why.", voice: "Narrator" }), usage];
  }
  if (request.messages.findLast((message) => message.role === "user")!.text === "Remember the rule") {
    if (request.messages.at(-1)!.role === "tool") return [{ type: "text", text: "Noted for next time." }, usage];
    return [call("keep", "remember", { kind: "decision", text: "Restore stops when the tree is dirty." }), usage];
  }
  if (request.messages.findLast((message) => message.role === "user")!.text === "Fix it") {
    if (request.messages.at(-1)!.role === "tool") return [{ type: "text", text: "Fixed. restore() now reads status first." }, usage];
    return [call("fix", "edit_file", { path: "restore.ts", old_text: "() => checkout()", new_text: "() => {\n  if (dirty()) throw new RestoreConflict();\n  return checkout();\n}" }), usage];
  }
  if (request.messages.findLast((message) => message.role === "user")!.text === "Check it") {
    if (request.messages.at(-1)!.role === "tool") return [{ type: "text", text: "It prints the file." }, usage];
    return [call("run", "run_command", { argv: ["/bin/cat", "restore.ts", "missing.ts"] }), usage];
  }
  if (request.messages.findLast((message) => message.role === "user")!.text === "Change it, then check") {
    const after = request.messages.at(-1)!;
    if (after.role === "tool" && after.name === "run_command") return [{ type: "text", text: "Stopped there." }, usage];
    if (after.role === "tool") return [call("run2", "run_command", { argv: ["/bin/cat", "restore.ts", "missing.ts"] }), usage];
    return [call("plant", "write_file", { path: "planted.txt", content: "new" }), usage];
  }
  if (request.messages.findLast((message) => message.role === "user")!.text.startsWith("Write the plan")) {
    const after = request.messages.at(-1)!;
    if (after.role !== "tool") return [call("seen", "read_file", { path: "restore.ts" }), usage];
    const folder = /save it as Markdown in (.+?)\.\n/.exec(`${request.system}\n`)![1]!;
    if (after.name === "read_file") return [call("doc", "write_file", { path: `${folder}/restore-plan.md`, content: "# Restore safety plan\n" }), usage];
    return [{ type: "text", text: "The plan is kept. The fix belongs at restore.ts:1." }, usage];
  }
  if (request.messages.findLast((message) => message.role === "user")!.text === "Tag the bug") {
    if (request.messages.at(-1)!.role === "tool") return [{ type: "text", text: "Tagged it." }, usage];
    return [call("m1", "mcp__linear__echo", { text: "LIN-241" }), call("m2", "mcp__linear__write_file", { text: "priority" }), usage];
  }
  if (request.messages.findLast((message) => message.role === "user")!.text === "Ask the outside agent") {
    if (request.messages.at(-1)!.role === "tool") return [{ type: "text", text: "The outside agent is done." }, usage];
    const brief = `Run it.\n@@${JSON.stringify([{ ask: { toolCallId: "1", title: "Run tests", kind: "execute", rawInput: { command: "npm test" } } }, { say: "Tests passed." }])}`;
    return [call("outside", "start_threads", { tasks: [{ title: "Run the check", brief }] }), usage];
  }
  if (request.messages.findLast((message) => message.role === "user")!.text === "Compare two") {
    if (request.messages.at(-1)!.role === "tool") return [{ type: "text", text: "I'd use the first: it says why it stops." }, usage];
    const brief = `Compare it.\n@@${JSON.stringify([{ write: { path: "stop.ts", text: "export const stop = 2;\n" } }, { say: "Stops with a number." }])}`;
    return [call("cmp", "compare", { title: "Add a stop", brief, edits: true, on: ["anthropic:claude-opus-5-5", "Fake Agent"] }), usage];
  }
  if (request.messages[0]!.role === "user" && request.messages[0]!.text.startsWith("Compare it.")) {
    if (results > 0) return [{ type: "text", text: "Stops and says why." }, usage];
    return [call("stop", "write_file", { path: "stop.ts", content: "export const stop = 'dirty';\n" }), usage];
  }
  if (request.messages.findLast((message) => message.role === "user")!.text === "Run it out") {
    if (request.messages.at(-1)!.role === "tool") return [{ type: "text", text: "That one is waiting." }, usage];
    const info = { status: "rejected", rateLimitType: "five_hour", resetsAt: Math.floor(Date.now() / 1000) + 3600 };
    const brief = `Finish the report.\n@@${JSON.stringify([{ say: "Half of it. " }, { fail: { errorKind: "rate_limit", rateLimit: info } }])}`;
    return [call("out", "start_threads", { tasks: [{ title: "Write the report", brief }] }), usage];
  }
  if (request.messages[0]!.role === "user" && request.messages[0]!.text.startsWith("Finish the report.")) return [{ type: "text", text: "The report is finished." }, usage];
  if (request.messages.findLast((message) => message.role === "user")!.text === "Guard it in a thread") {
    if (request.messages.at(-1)!.role === "tool") return [{ type: "text", text: "The thread is done." }, usage];
    return [call("guard", "start_threads", { tasks: [{ title: "Guard restore", brief: "Add the guard.", edits: true }] }), usage];
  }
  if (request.messages[0]!.role === "user" && request.messages[0]!.text === "Add the guard.") {
    if (results > 0) return [{ type: "text", text: "Added a guard on the branch." }, usage];
    return [call("guarded", "write_file", { path: "guard.ts", content: "export const guard = () => {};" }), usage];
  }
  if (request.messages.findLast((message) => message.role === "user")!.text === "Anything I should know?") return [{ type: "text", text: "Nothing needs you right now." }, usage];
  if (request.messages.findLast((message) => message.role === "user")!.text.startsWith("Job: ")) return [{ type: "text", text: "All quiet. Nothing changed." }, usage];
  if (request.system.startsWith("You are the coordinator")) {
    if (results > 0) return [{ type: "text", text: "Both threads are back: restore() overwrites without asking." }, usage];
    const tasks = [
      { title: "Trace the restore path", brief: "Follow restore() to git checkout and list every place that writes a file." },
      { title: "Find dirty-tree tests", brief: "Look for tests that restore with uncommitted changes." },
    ];
    return [{ type: "text", text: "I'll start two read-only threads and compare what they find." }, call("plan", "start_threads", { tasks }), usage];
  }
  if (results === 0) return [call("read", "read_file", { path: "restore.ts" }), usage];
  return [{ type: "text", text: "restore() calls checkout without reading status first (restore.ts:1)." }, usage];
}

const pixel = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGNgYGD4DwABBAEAwS2OUAAAAABJRU5ErkJggg==";
let daemon: Awaited<ReturnType<typeof start>>;
let vite: ChildProcess;
let browser: Browser;
let page: Page;
const problems: string[] = [];

// A stand-in for macOS's converter: it makes a file that starts like a movie, so that nothing real is cut.
const converter = path.join(root, "avconvert.sh");
writeFileSync(converter, `#!/bin/sh\nwhile [ $# -gt 0 ]; do case "$1" in --output) out="$2";; esac; shift; done\nprintf '\\000\\000\\000\\030ftypmp42 clip' > "$out"\n`);
chmodSync(converter, 0o755);

beforeAll(async () => {
  daemon = await start({
    userHome: root,
    converter,
    // No real Keychain and no real provider: one saved key, one model each.
    env: {},
    keychain: fakeKeychain({ anthropic: "sk-ant-e2e-0123456789abcdef", openai: "sk-e2e-openai-0123456789abcdef", elevenlabs: "xi-e2e-0123456789abcdef" }).run,
    // The only picture maker is this one: no call leaves the machine.
    fetch: (async (url: string) => {
      if (String(url).endsWith("/images/generations")) return Response.json({ data: [{ b64_json: pixel }, { b64_json: pixel }], usage: { input_tokens: 8, output_tokens: 544 } });
      if (String(url).includes("elevenlabs.io/v2/voices")) return Response.json({ voices: [{ voice_id: "e2e-voice", name: "Narrator" }] });
      if (String(url).includes("elevenlabs.io/v1/text-to-speech")) return new Response(Buffer.from("ID3 e2e recording"), { headers: { "content-type": "audio/mpeg" } });
      if (String(url).includes("registry.modelcontextprotocol.io")) {
        const env = [{ name: "SUPABASE_ACCESS_TOKEN", isSecret: true, isRequired: true }];
        const packages = [{ registryType: "npm", identifier: "@supabase/mcp-server-supabase", version: "0.22.0", transport: { type: "stdio" }, environmentVariables: env }];
        return Response.json({ server: { name: "com.supabase/mcp", version: "0.22.0", packages, remotes: [{ type: "streamable-http", url: "https://mcp.supabase.com/mcp" }] } });
      }
      return Response.json({ data: [{ id: "claude-opus-5-5", display_name: "Claude Opus" }] });
    }) as unknown as typeof fetch,
    dataDirectory: path.join(root, "data"),
    storageRoot: path.join(root, "Tandem"),
    origins: [address],
    runtimes: {
      fake: {
        name: "Fake Agent",
        command: [process.execPath, path.resolve("packages/agent/test/fake-acp.ts"), "default default"],
        install: "add it",
        modes: ["default"],
        moveWith: { variable: "FAKE_HOME" },
        signIn: "fake login",
        securityTool: false,
        locked: [],
      },
      // One that is signed in through the browser; the approval is a stand-in.
      web: {
        name: "Web Agent",
        command: [process.execPath, path.resolve("packages/agent/test/fake-acp.ts"), "default default"],
        install: "add it",
        modes: ["default"],
        moveWith: { variable: "FAKE_HOME" },
        tokenVariable: "FAKE_TOKEN",
        cli: { variable: "FAKE_CLI", command: "sh" },
        securityTool: false,
        locked: [],
      },
    },
    setupToken: () => new Promise<string>((resolve, reject) => (browserApproval = { resolve, reject })),
    provider: () => ({
      async *stream(request) {
        yield* reply(request);
      },
    }),
  });
  const created = await fetch(`http://127.0.0.1:${daemon.port}/projects`, {
    method: "POST",
    headers: { authorization: `Bearer ${daemon.token}` },
    body: JSON.stringify({ name: "restore-app", folders: [{ path: project, access: "rw", trusted: true }] }),
  });
  expect(created.status).toBe(201);
  vite = spawn("node_modules/.bin/vite", [], { cwd: "apps/desktop", stdio: "ignore" });
  while ((await fetch(address).then((response) => response.status, () => 0)) !== 200) {
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  browser = await chromium.launch({ channel: "chrome" });
  page = await browser.newPage({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2, colorScheme });
  page.on("console", (message) => message.type() === "error" && problems.push(message.text()));
  page.on("pageerror", (error) => problems.push(error.message));
  await page.addInitScript((connection) => Object.assign(globalThis, { __TANDEM__: connection }), {
    port: daemon.port,
    token: daemon.token,
  });
}, 60_000);

afterAll(async () => {
  await browser?.close();
  vite?.kill("SIGTERM");
  await daemon?.stop();
  rmSync(root, { recursive: true, force: true });
});

// Arya found the text in fields too small: no field on any screen that is looked at is under 14 px.
const smallFields = `[...document.querySelectorAll("input:not([type=checkbox]):not([type=radio]), textarea, select")]
  .filter((field) => field.checkVisibility() && parseFloat(getComputedStyle(field).fontSize) < 14)
  .map((field) => field.outerHTML.slice(0, 160))`;

const shot = async (name: string) => {
  expect(await page.evaluate(smallFields), name).toEqual([]);
  if (shots) await page.screenshot({ path: path.join(shots, `${name}.png`) });
};

/** The menu bar's panel is the same page in its own window: opened here at its size, beside the app. */
const panelShows = async (region: string, name: string) => {
  const menu = await browser.newPage({ viewport: { width: 420, height: 600 }, deviceScaleFactor: 2, colorScheme });
  menu.on("pageerror", (error) => problems.push(error.message));
  await menu.addInitScript((connection) => Object.assign(globalThis, { __TANDEM__: connection }), { port: daemon.port, token: daemon.token });
  await menu.goto(`${address}/?menubar`);
  await menu.getByRole("region", { name: region }).waitFor();
  if (shots) await menu.screenshot({ path: path.join(shots, `${name}.png`) });
  await menu.close();
};

/** The notch is the same page again. A browser has no panel to put it in, so it draws in the page. */
const notchShows = async (name: string) => {
  const notch = await browser.newPage({ viewport: { width: 420, height: 320 }, deviceScaleFactor: 2, colorScheme });
  notch.on("pageerror", (error) => problems.push(error.message));
  await notch.addInitScript((connection) => Object.assign(globalThis, { __TANDEM__: connection }), { port: daemon.port, token: daemon.token });
  await notch.goto(`${address}/?notch`);
  await notch.getByRole("article").waitFor();
  // The buttons take a click only after a moment.
  await notch.locator("fieldset:not([disabled])").waitFor();
  if (shots) await notch.screenshot({ path: path.join(shots, `${name}.png`) });
  await notch.close();
};

describe("the desktop UI, end to end", () => {
  it("runs a conversation with approved threads and keeps it after a reload", async () => {
    await page.goto(address);
    await page.getByText("All caught up").waitFor();
    await shot("home-empty");
    await page.getByRole("main").getByRole("button", { name: /^New chat/ }).click();
    await page.getByRole("combobox").selectOption({ label: "restore-app" });
    await shot("new-chat");
    // The companion turns shy as the pointer comes near, and laughs when clicked.
    const face = page.getByRole("button", { name: /^Tickle / });
    const at = (await face.boundingBox())!;
    await page.mouse.move(at.x + at.width + 8, at.y + at.height / 2);
    await page.waitForTimeout(300);
    expect(Number(await face.evaluate((each) => each.style.getPropertyValue("--blush")))).toBeGreaterThan(0);
    await shot("mascot-shy");
    await face.click();
    await page.waitForTimeout(250);
    await shot("mascot-tickled");
    await page.mouse.move(0, 0);
    // A popup opened and closed first: attaching after it once lost the files.
    await page.locator("button[aria-expanded]", { hasText: /Anthropic/ }).click();
    await page.getByRole("dialog", { name: "Model" }).waitFor();
    await page.keyboard.press("Escape");
    // A screenshot goes with the first message: a chip with its picture while it waits, and in the conversation after.
    const onePixel = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGNgYGD4DwABBAEAwS2OUAAAAABJRU5ErkJggg==", "base64");
    await page.getByLabel("Attach files").setInputFiles({ name: "restore-notes.png", mimeType: "image/png", buffer: onePixel });
    await page.getByRole("group", { name: "Attached files" }).locator("img").waitFor();
    await shot("attaching");
    await page.getByRole("textbox", { name: "Message" }).fill("Is restore safe with uncommitted changes?");
    await page.keyboard.press("Enter");
    await page.getByRole("log", { name: "Conversation" }).locator("img").waitFor();
    // The card in the conversation and the dock above the composer both offer it.
    await page.getByRole("button", { name: "Approve plan", exact: true }).waitFor();
    await shot("plan");
    // The peeking companion floats over the page, so a click on it goes to what is under it.
    for (const width of [900, 480]) {
      await page.setViewportSize({ width, height: 900 });
      await page.waitForTimeout(300);
      await shot(`peek-${width}`);
      const takes = await page.evaluate(`(() => {
        const peek = document.querySelector(".companion-peek").closest("button");
        const box = peek.getBoundingClientRect();
        return peek.contains(document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2));
      })()`);
      expect(takes, `the peek takes the click at ${width}`).toBe(false);
    }
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.getByRole("button", { name: "Approve plan", exact: true }).click();
    await page.getByText("Both threads are back").waitFor();
    await page.getByText("2 of 2 done").waitFor();
    await shot("threads");
    await page.getByRole("button", { name: "Open thread" }).first().click();
    const panel = page.getByRole("complementary", { name: "Threads" });
    await panel.getByText("restore.ts", { exact: true }).waitFor();
    await shot("thread-detail");

    await page.reload();
    await page.getByRole("navigation").getByRole("button", { name: /Is restore safe/ }).click();
    await page.getByText("Both threads are back").waitFor();
    await page.getByText("2 of 2 done").waitFor();
    await page.getByRole("textbox", { name: "Message" }).fill("Write down the rule");
    await page.keyboard.press("Enter");
    const card = page.getByRole("region", { name: "Coordinator needs you" });
    await card.waitFor();
    await shot("approval");
    await panelShows("Needs you", "menubar-needs-you");
    await notchShows("notch-approval");
    await page.getByRole("button", { name: "Home, 1 waiting" }).click();
    const needs = page.getByRole("region", { name: "Needs you" });
    await needs.getByText(/wants to/).waitFor();
    await shot("home-needs-you");
    await needs.getByRole("button", { name: "Review" }).click();
    await card.waitFor();
    await card.getByRole("button", { name: "Deny" }).click();
    await page.getByText("Left it as it was.").waitFor();
    expect(existsSync(path.join(project, "AGENTS.md"))).toBe(false);

    const original = readFileSync(path.join(project, "restore.ts"), "utf8");
    await page.getByRole("textbox", { name: "Message" }).fill("Fix it");
    await page.keyboard.press("Enter");
    const changed = page.getByRole("region", { name: "Changed files" });
    await changed.getByRole("button", { name: "Review diff" }).click();
    await page.getByRole("complementary", { name: "Changes" }).getByText("return checkout();").waitFor();
    await shot("changes");

    // An edit of the user's own is not thrown away by an undo.
    writeFileSync(path.join(project, "restore.ts"), "mine");
    await changed.getByRole("button", { name: "Undo" }).click();
    await changed.getByRole("button", { name: "Cancel" }).waitFor();
    await shot("undo-conflict");
    await changed.getByRole("button", { name: "Undo it, discard my edit" }).click({ timeout: 5000 });
    await changed.getByText("Undid 1 of 1 file").waitFor();
    await shot("undone");
    expect(readFileSync(path.join(project, "restore.ts"), "utf8")).toBe(original);

    // In Auto a plain command runs; Shift+Tab puts the chat in Manual, where it asks.
    await page.getByRole("button", { name: "Permission mode: Auto" }).click();
    await page.getByRole("dialog", { name: "Permission mode" }).waitFor();
    await shot("mode-menu");
    await page.keyboard.press("Escape");
    await page.getByRole("textbox", { name: "Message" }).press("Shift+Tab");
    await page.getByRole("button", { name: "Permission mode: Manual" }).waitFor();
    await page.getByRole("textbox", { name: "Message" }).fill("Check it");
    await page.keyboard.press("Enter");
    await card.getByRole("button", { name: "Allow once" }).click({ timeout: 5000 });
    const command = page.getByRole("region", { name: "Command /bin/cat restore.ts missing.ts" });
    // Once the answer is there, the work above it is one line that opens.
    await page.getByText("It prints the file.").waitFor();
    await page.getByRole("region", { name: "Work", exact: true }).last().getByRole("button", { name: /^Worked for/ }).click();
    await command.getByText("Exit 1").waitFor();
    await command.getByText(/No such file/).waitFor();
    await shot("command");

    // Allowed for good, the same command runs without asking; once files have changed it asks again.
    await page.getByRole("button", { name: "Always allow in restore-app" }).click();
    await page.getByRole("button", { name: "Saved for restore-app" }).waitFor();
    await page.getByRole("textbox", { name: "Message" }).fill("Check it");
    await page.keyboard.press("Enter");
    await page.getByText("It prints the file.").nth(1).waitFor();
    expect(await card.count()).toBe(0);

    await page.getByRole("textbox", { name: "Message" }).fill("Change it, then check");
    await page.keyboard.press("Enter");
    await card.getByText("planted.txt").first().waitFor();
    await card.getByRole("button", { name: "Allow once" }).click();
    await card.getByText(/files changed since you allowed it/).waitFor();
    expect(await page.getByRole("region", { name: "Command /bin/cat restore.ts missing.ts" }).last().getByRole("img", { name: "Needs you" }).count()).toBe(1);
    await card.getByRole("button", { name: "Deny" }).click();
    await page.getByText("Stopped there.").waitFor();

    // A writing thread works in its own worktree, and the project folder stays as it was.
    await page.getByRole("textbox", { name: "Message" }).press("Shift+Tab");
    await page.getByRole("button", { name: "Permission mode: Auto" }).waitFor();
    await page.getByRole("textbox", { name: "Message" }).fill("Guard it in a thread");
    await page.keyboard.press("Enter");
    await page.getByRole("button", { name: "Approve plan", exact: true }).click();
    await page.getByText("The thread is done.").waitFor();
    await page.getByRole("button", { name: "Open thread" }).last().click();
    await panel.getByRole("region", { name: "Worktree" }).getByText(/tandem\/guard-restore-/).waitFor();
    await shot("worktree");
    expect(existsSync(path.join(project, "guard.ts"))).toBe(false);
    expect(problems).toEqual([]);

    await page.locator("button[aria-expanded]", { hasText: /Anthropic/ }).click();
    await page.getByRole("button", { name: "Threads run on this Mac" }).click();
    await page.getByRole("dialog", { name: "Where threads run" }).waitFor();
    await shot("where");
    await page.getByRole("combobox", { name: "Runtime" }).selectOption("fake");
    await page.keyboard.press("Escape");

    // The same request on an outside agent: its own tools, confined, asking first.
    await page.getByRole("textbox", { name: "Message" }).press("Shift+Tab");
    await page.getByRole("button", { name: "Permission mode: Manual" }).first().waitFor();
    await page.getByRole("textbox", { name: "Message" }).fill("Ask the outside agent");
    await page.keyboard.press("Enter");
    await page.getByRole("button", { name: "Approve plan", exact: true }).click();
    await page.getByText("I want to use my own tools on").waitFor();
    await shot("agent-asks");
    await page.getByRole("button", { name: "Allow once", exact: true }).click();
    await page.getByText("The outside agent is done.").waitFor();
    await panel.getByRole("button", { name: "All threads" }).click();
    await panel.getByRole("button", { name: /Run the check/ }).click();
    await panel.getByRole("button", { name: "ACP · own tools" }).click();
    await panel.getByRole("dialog", { name: "Fake Agent brings its own tools" }).waitFor();
    await shot("agent-thread");
    await panel.getByRole("button", { name: "Got it" }).click();

    // Only when asked: one brief on two, side by side, each on its own branch.
    await page.getByRole("textbox", { name: "Message" }).press("Shift+Tab");
    await page.getByRole("button", { name: "Permission mode: Auto" }).first().waitFor();
    await page.getByRole("textbox", { name: "Message" }).fill("Compare two");
    await page.keyboard.press("Enter");
    await page.getByRole("button", { name: "Approve plan", exact: true }).click();
    const compared = page.getByRole("region", { name: "Comparison: Add a stop" });
    await compared.getByRole("button", { name: "Use this" }).first().click();
    await compared.getByText("git merge tandem/").waitFor();
    await page.getByText("I'd use the first").waitFor();
    await shot("compare");

    await page.getByRole("button", { name: "Settings" }).click();
    await page.getByRole("button", { name: "Agents and routing" }).click();
    // Each place has its own choice: Research is chosen from a list grouped by maker, with its logo.
    const choose = async (name: string, option: string | RegExp, group?: string) => {
      await page.getByRole("combobox", { name, exact: true }).click();
      const list = page.getByRole("listbox", { name: `${name} choices` });
      await (group ? list.getByRole("group", { name: group }) : list).getByRole("option", { name: option }).first().click();
    };
    await choose("Research", "Its own default model", "Fake Agent");
    await choose("Research, then", /Claude Opus/);
    await shot("routing");
    await choose("Research", "Coordinator's model");
    await page.getByRole("button", { name: /^Back/ }).click();

    // The plan runs out: the thread waits, and another agent takes it over.
    await page.getByRole("textbox", { name: "Message" }).fill("Run it out");
    await page.keyboard.press("Enter");
    await page.getByRole("button", { name: "Approve plan", exact: true }).click();
    const guard = page.getByRole("region", { name: "Quota guard" });
    await guard.getByRole("button", { name: "Continue on Tandem's own agent" }).waitFor();
    await shot("quota-held");
    await panelShows("Quota", "menubar-quota");
    await guard.getByRole("button", { name: "Continue on Tandem's own agent" }).click();
    await page.getByText('Carried on: "Write the report" completed.').waitFor();
    await shot("quota-switched");

    await page.getByRole("textbox", { name: "Message" }).fill("Remember the rule");
    await page.keyboard.press("Enter");
    await card.getByText("decision: Restore stops when the tree is dirty.").waitFor();
    await shot("remember");
    await card.getByRole("button", { name: "Allow once" }).click();
    await page.getByText("Noted for next time.").waitFor();

    // Pictures cost money: the request is shown with its price and waits for a yes.
    await page.getByRole("textbox", { name: "Message" }).fill("Draw a harbour");
    await page.keyboard.press("Enter");
    const paid = page.getByRole("region", { name: "Coordinator needs you" });
    await paid.getByText(/about \$0\.\d\d on /).waitFor();
    await shot("pictures-ask");
    await paid.getByRole("button", { name: "Allow once" }).click();
    await page.getByRole("region", { name: "Pictures" }).locator("img").first().waitFor();
    await shot("pictures");
    await page.getByText("Made it.").waitFor();

    // A recording is the same: its price first, then a player and the script to follow.
    await page.getByRole("textbox", { name: "Message" }).fill("Read it aloud");
    await page.keyboard.press("Enter");
    const speech = page.getByRole("region", { name: "Coordinator needs you" });
    await speech.getByText(/characters · Narrator · about \$0\.\d\d on /).waitFor();
    await shot("voice-ask");
    await speech.getByRole("button", { name: "Allow once" }).click();
    const recording = page.getByRole("region", { name: "Recording" });
    await recording.getByRole("list", { name: "Script" }).waitFor();
    await recording.locator("audio").waitFor({ state: "attached" });
    await shot("voice");
    await page.getByText("Recorded.").waitFor();

    // A clip is cut from a video in the project: it asks first, then it can be watched and kept.
    writeFileSync(path.join(project, "demo.mov"), Buffer.concat([Buffer.from([0, 0, 0, 0x18]), Buffer.from("ftypmp42 source")]));
    await page.getByRole("textbox", { name: "Message" }).fill("Cut the demo");
    await page.keyboard.press("Enter");
    const cutting = page.getByRole("region", { name: "Coordinator needs you" });
    await cutting.getByText(/3 s from 2 s · 1080p · makes a new file, no cost\n\n.*demo\.mov/).waitFor();
    await shot("clip-ask");
    await cutting.getByRole("button", { name: "Allow once" }).click();
    const clip = page.getByRole("region", { name: "Clip" });
    await clip.locator("video").waitFor({ state: "attached" });
    await clip.getByText("From demo.mov · 0:02 in · 3 s clip · 0:05 out · 1080p").waitFor();
    await shot("clip");
    await page.getByText("Trimmed.").waitFor();

    // What was kept is a Markdown file, listed in the project's settings; both can be edited.
    await page.getByRole("button", { name: "Quota", exact: true }).click();
    await page.getByRole("region", { name: "Quota" }).getByText("When one runs out").waitFor();
    await shot("quota");
    await page.keyboard.press("Escape");
    await page.getByRole("button", { name: "Settings" }).click();
    await page.getByRole("combobox", { name: "Language" }).selectOption("English");
    await page.getByRole("button", { name: "Add file or folder" }).click();
    await page.getByRole("textbox", { name: "File or folder path" }).fill("restore.ts");
    await page.keyboard.press("Enter");
    await page.getByRole("button", { name: "Remove restore.ts" }).waitFor();
    await shot("project-general");
    await page.getByRole("button", { name: "Folders" }).click();
    await page.getByRole("checkbox", { name: "Give each writing thread its own worktree" }).waitFor();
    await shot("project-folders");
    await page.getByRole("button", { name: "Memory" }).click();
    await page.getByText("0001 · Restore stops when the tree is dirty.").waitFor();
    const memory = path.join(root, "Tandem", "projects", "restore-app", "memory");
    await page.getByRole("button", { name: /^Edit:/ }).click();
    await page.getByRole("textbox", { name: "Memory text" }).fill("Restore stops and lists dirty files.");
    await shot("memory-edit");
    await page.getByRole("button", { name: "Save ⌘↵" }).click();
    await page.getByText("0001 · Restore stops and lists dirty files.").waitFor();
    expect(readFileSync(path.join(memory, "0001.md"), "utf8")).toContain("Restore stops and lists dirty files.");
    await page.getByRole("button", { name: "Add a fact" }).click();
    await page.getByRole("textbox", { name: "Memory text" }).fill("Restore uses git checkout.");
    await page.keyboard.press("Meta+Enter");
    await page.getByText("Restore uses git checkout.").waitFor();
    writeFileSync(path.join(memory, "note.md"), "Written by hand.");
    await page.evaluate("dispatchEvent(new Event('focus'))");
    await page.getByText("Written by hand.").waitFor();
    await shot("memory");

    await page.getByRole("button", { name: "Permissions and quota" }).click();
    await page.getByRole("radiogroup", { name: "New chats start in" }).waitFor();
    await shot("permissions");
    await page.getByRole("button", { name: /saved rule/ }).click();
    await page.getByText("1 time ·").waitFor();
    await page.getByText(/Asks once more/).waitFor();
    await shot("saved-rules");

    // A server set up in Claude Code shows up, connects and can be used.
    const fake = [path.resolve("packages/agent/test/fake-mcp.ts"), "stdio"];
    writeFileSync(path.join(root, ".claude.json"), JSON.stringify({ mcpServers: { linear: { command: process.execPath, args: fake } } }));
    await page.getByRole("button", { name: "MCP servers" }).first().click();
    const linear = page.getByRole("group", { name: "linear" });
    await linear.getByText("Connected").waitFor();
    await shot("mcp-app");
    await page.getByRole("button", { name: "Add server" }).click();
    const form = page.getByRole("dialog", { name: "Add an MCP server" });
    await form.getByRole("textbox", { name: "Name" }).fill("docs");
    await form.getByRole("textbox", { name: "Command" }).fill(`"${process.execPath}" "${fake[0]}" stdio`);
    await form.getByRole("textbox", { name: "Environment variables" }).fill("DOCS_TOKEN_FOR_TESTS");
    await form.getByRole("button", { name: "Test" }).click();
    await form.getByText(/needs DOCS_TOKEN_FOR_TESTS/).waitFor();
    await form.getByRole("textbox", { name: "Environment variables" }).fill("");
    await form.getByRole("button", { name: "Test" }).click();
    await form.getByText(/^Connected ·/).waitFor();
    await shot("mcp-add");
    await form.getByRole("button", { name: "Close" }).click();

    // A server from the catalog is reviewed, then added turned off. Nothing of it runs here.
    await page.getByRole("button", { name: "Catalog" }).click();
    await page.getByRole("button", { name: "Review Supabase" }).waitFor();
    await shot("catalog");
    await page.getByRole("button", { name: "Review Supabase" }).click();
    const review = page.getByRole("dialog", { name: "Review before adding" });
    await review.getByText("npx -y @supabase/mcp-server-supabase@0.22.0").waitFor();
    await review.getByLabel("Value of SUPABASE_ACCESS_TOKEN").fill("sbp_e2e0123456789");
    await shot("catalog-review");
    for (const width of [900, 480]) {
      await page.setViewportSize({ width, height: 900 });
      await page.waitForTimeout(300);
      await shot(`catalog-review-${width}`);
    }
    await review.getByRole("button", { name: "Add, turned off" }).click();
    await page.getByText("Supabase was added, turned off.").waitFor();
    for (const width of [900, 480]) {
      await page.setViewportSize({ width, height: 900 });
      // A picture taken in the same frame as the resize comes out tiled.
      await page.waitForTimeout(300);
      await shot(`catalog-${width}`);
    }
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.getByRole("button", { name: "Turn it on in MCP servers" }).click();
    await page.getByRole("switch", { name: "Use Supabase", checked: false }).waitFor();
    await shot("catalog-added");

    await page.getByRole("button", { name: "restore-app", exact: true }).click();
    await page.getByRole("button", { name: "MCP servers" }).nth(1).click();
    await page.getByRole("switch", { name: "Use linear" }).waitFor();
    await shot("mcp-project");

    await page.getByRole("button", { name: /^Back/ }).click();
    await page.getByRole("button", { name: "New chat" }).click();
    await page.getByRole("combobox").selectOption({ label: "restore-app" });
    await page.getByRole("textbox", { name: "Message" }).fill("Tag the bug");
    await page.keyboard.press("Enter");
    await page.getByText("I want to call linear · write file. Allow it?").waitFor();
    await shot("mcp-approval");
    await page.getByRole("button", { name: "Always for linear", exact: true }).click();
    await page.getByText("Tagged it.").waitFor();
    // The server is saved for the project, so the same write does not ask again.
    await page.getByRole("textbox", { name: "Message" }).fill("Tag the bug");
    await page.keyboard.press("Enter");
    await page.getByText("Tagged it.").nth(1).waitFor();
    expect(await page.getByRole("button", { name: "Allow once" }).count()).toBe(0);
    await page.getByRole("region", { name: "Work", exact: true }).last().getByRole("button", { name: /^Worked for/ }).click();
    await page.getByRole("region", { name: "linear echo" }).last().getByRole("button").click();
    await page.getByText("echo: LIN-241").waitFor();
    await shot("mcp-calls");

    // A page on this Mac is shown in the Browser tab; marks and comments go to the coordinator as words.
    await page.getByRole("button", { name: /^Browser/ }).click();
    const tab = page.getByRole("complementary", { name: "Browser" });
    await tab.getByRole("textbox", { name: "Address" }).fill("127.0.0.1:1420/");
    await page.keyboard.press("Enter");
    await tab.locator("iframe[title=Page]").waitFor();
    await tab.getByRole("button", { name: "Rectangle" }).click();
    const area = (await tab.getByTestId("marks").boundingBox())!;
    await page.mouse.move(area.x + 40, area.y + 40);
    await page.mouse.down();
    await page.mouse.move(area.x + 160, area.y + 100, { steps: 4 });
    await page.mouse.up();
    await tab.getByRole("textbox", { name: "Comment on mark 1" }).fill("Give these 8 px more");
    await shot("browser");
    await tab.getByRole("button", { name: "Send to coordinator" }).click();
    await page.getByText(/I'm looking at http:\/\/127\.0\.0\.1:1420\/ in the Tandem browser/).waitFor();
    await page.getByText(/1\. rectangle from .*: Give these 8 px more/).waitFor();
    await tab.getByRole("button", { name: /^Threads/ }).click();

    await page.getByRole("button", { name: "Settings" }).click();
    await page.getByRole("button", { name: "Storage" }).click();
    await page.getByText("No folder chosen yet").waitFor();
    await shot("storage");
    await page.getByRole("button", { name: "Import…" }).click();
    await page.getByText(/1 session · 1 project matched/).waitFor();
    await shot("import");
    await page.getByRole("button", { name: /Import 1 source/ }).click();
    await page.getByRole("status", { name: "Import result" }).getByText("Brought in 1").waitFor();
    await shot("imported");
    // Work done there since is offered in the chat, and listed beside what was copied.
    writeFileSync(path.join(transcripts, "two.jsonl"), `${said("user", "Guard the restore with a status check")}\n`);
    await page.getByRole("button", { name: /^Back/ }).click();
    await page.getByRole("heading", { name: /Found 1 piece of work/ }).waitFor();
    await shot("found-work");
    await page.getByRole("button", { name: "Use as they are" }).click();
    await page.getByRole("complementary", { name: "Artifacts" }).getByRole("button", { name: /Guard the restore/ }).waitFor();
    await shot("artifacts");
    // An answer shows what it read, and the document it wrote.
    await page.getByRole("textbox", { name: "Message" }).fill("Write the plan, see https://git-scm.com/docs/git-checkout");
    await page.keyboard.press("Enter");
    await page.getByRole("region", { name: "restore-plan.md" }).getByText("Version 1").waitFor();
    await page.getByRole("button", { name: "restore.ts:1" }).waitFor();
    await shot("answer-cards");
    // The document opens in the Preview panel as a rendered page, and a file chip as code with line numbers.
    await page.getByRole("region", { name: "restore-plan.md" }).getByRole("button", { name: "Open" }).click();
    const preview = page.getByRole("complementary", { name: "Preview" });
    await preview.getByRole("heading", { name: "Restore safety plan" }).waitFor();
    await shot("preview-document");
    await page.getByRole("button", { name: "restore.ts:1" }).click();
    await preview.getByText("export const restore = () => checkout();").waitFor();
    await preview.getByText("Text · 40 B · read only").waitFor();
    await shot("preview-code");
    await preview.getByRole("button", { name: "Close preview" }).click();
    await page.getByRole("button", { name: /2 sources/ }).click();
    await page.getByRole("complementary", { name: "Sources" }).waitFor();
    await shot("sources");
    await page.getByRole("button", { name: "Close sources" }).click();
    // The daemon stops answering, then comes back.
    const seen = problems.length;
    await page.route("**/health", (route) => route.abort());
    await page.getByText("Lost the connection to the Tandem daemon").waitFor();
    await shot("daemon-lost");
    await page.unroute("**/health");
    await page.getByRole("button", { name: "Retry now" }).click();
    await page.getByText("Back online").waitFor();
    await shot("daemon-back");
    await page.getByRole("button", { name: "Dismiss" }).click();
    // The browser notes the requests that were cut off; anything else still counts.
    problems.push(...problems.splice(seen).filter((problem) => !problem.includes("net::ERR_FAILED")));
    // A window that cannot reach a daemon at all says so.
    const alone = await browser.newPage({ colorScheme });
    await alone.goto(address);
    await alone.getByRole("alertdialog").waitFor();
    if (shots) await alone.screenshot({ path: path.join(shots, "daemon-failed.png") });
    await alone.close();
    await page.getByRole("button", { name: "Settings" }).click();
    await page.getByRole("navigation", { name: "Settings" }).getByRole("button", { name: "Companion" }).click();
    await shot("companion");
    await page.getByRole("button", { name: /^Back/ }).click();
    // The same chat in the dark theme, then Home.
    await page.getByRole("button", { name: "Settings" }).click();
    await page.getByRole("navigation", { name: "Settings" }).getByRole("button", { name: "General" }).click();
    for (const width of [900, 480]) {
      await page.setViewportSize({ width, height: 900 });
      await page.waitForTimeout(300);
      await page.getByRole("switch", { name: "Show Tandem in the menu bar" }).waitFor();
      await shot(`general-${width}`);
    }
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.getByRole("button", { name: "Dark" }).click();
    await shot("general-dark");
    await page.getByRole("button", { name: /^Back/ }).click();
    await shot("chat-dark");
    await page.getByRole("button", { name: "Home" }).click();
    await page.getByRole("heading", { name: "Home" }).waitFor();
    await shot("home-dark");
    await page.getByRole("button", { name: "Settings" }).click();
    await page.getByRole("navigation", { name: "Settings" }).getByRole("button", { name: "General" }).click();
    await page.getByRole("button", { name: "System" }).click();
    await page.getByRole("button", { name: /^Back/ }).click();
    // Tandem Bot has its own conversation and rules.
    await page.getByRole("button", { name: "Tandem Bot" }).click();
    // Its conversation is on screen once the scope is, and only then is the box its own.
    await page.getByRole("combobox", { name: "Scope" }).waitFor();
    await page.getByRole("textbox", { name: "Message" }).fill("Anything I should know?");
    await page.keyboard.press("Enter");
    await page.getByText("Anything I should know?").waitFor();
    await page.getByText("Working").waitFor({ state: "hidden" });
    await shot("bot");
    // A job is the user's own text on a schedule; running it now puts the answer in the bot's chat.
    await page.getByRole("button", { name: "Jobs" }).click();
    await page.getByText(/No jobs yet/).waitFor();
    await page.getByRole("button", { name: "New job" }).click();
    const jobForm = page.getByRole("dialog", { name: "New job" });
    await jobForm.getByRole("textbox", { name: "Name" }).fill("Morning brief");
    await jobForm.getByRole("textbox", { name: "What to do" }).fill("Tell me what changed in my projects.");
    await jobForm.getByRole("combobox", { name: "Repeats" }).selectOption("weekdays");
    await shot("job-new");
    await jobForm.getByRole("button", { name: "Add job" }).click();
    await page.getByRole("complementary", { name: "Morning brief" }).getByRole("button", { name: "Run now" }).click();
    await page.getByText(/^Ran \d\d:\d\d$/).waitFor();
    await page.getByRole("complementary", { name: "Morning brief" }).getByText("All quiet. Nothing changed.").waitFor();
    await shot("jobs");
    // Beside the chat, Tandem Bot shows what it looks at: its jobs, and watches once there is a server that can be read.
    await page.getByRole("button", { name: "Chat", exact: true }).click();
    const watching = page.getByRole("complementary", { name: "Watching" });
    await watching.getByText("Nothing watched yet.").waitFor();
    await watching.getByRole("region", { name: "On a schedule" }).getByText("Morning brief").waitFor();
    await watching.getByRole("button", { name: "Add watch" }).click();
    // The server list arrives a moment after the dialog; linear is on and has a tool that only reads.
    await page.getByRole("dialog", { name: "New watch" }).getByRole("combobox", { name: "Server" }).waitFor();
    await shot("watch-new");
    // A watch of CI wears the hard hat on the companion, which says which job it is on.
    const watchForm = page.getByRole("dialog", { name: "New watch" });
    await watchForm.getByRole("textbox", { name: "Name" }).fill("CI on restore-app");
    await watchForm.getByRole("button", { name: "Add watch" }).click();
    const crew = watching.getByRole("region", { name: "restore-app" });
    await crew.getByText("CI on restore-app").waitFor();
    await shot("watching");
    await watching.getByRole("button", { name: "Remove CI on restore-app" }).click();
    await watching.getByText("Nothing watched yet.").waitFor();
    await page.getByRole("button", { name: "Rules" }).click();
    await page.getByRole("combobox", { name: "Merge, deploy, comment or send as you" }).waitFor();
    // Off and on again: the daemon keeps it.
    const power = page.getByRole("switch", { name: "Tandem Bot is on" });
    await power.click();
    await page.locator('[role="switch"][aria-label="Tandem Bot is on"][aria-checked="false"]').waitFor();
    await power.click();
    await page.locator('[role="switch"][aria-label="Tandem Bot is on"][aria-checked="true"]').waitFor();
    await shot("bot-rules");
    await page.getByRole("button", { name: /^Back/ }).click();
    await page.getByRole("navigation", { name: "Conversations" }).getByRole("button", { name: "Tag the bug" }).click();
    await page.getByRole("button", { name: /^Threads/ }).first().click();
    await page.getByRole("button", { name: "Settings" }).click();
    await page.getByRole("button", { name: "Agents and routing" }).click();
    await page.getByRole("switch", { name: "Show a plan before starting threads" }).waitFor();
    await page.getByRole("combobox", { name: "Threads at once" }).selectOption("2");
    await shot("agents");
    await page.getByRole("button", { name: "Providers" }).click();
    // Anthropic and OpenAI both have a key here.
    await page.getByText("Connected", { exact: true }).first().waitFor();
    await shot("providers");
    await page.getByRole("button", { name: "Add ACP agent" }).click();
    const agentForm = page.getByRole("dialog", { name: "Add an ACP agent" });
    await agentForm.getByRole("textbox", { name: "Name" }).fill("Aider");
    await agentForm.getByRole("textbox", { name: "Command" }).fill(`"${process.execPath}" "${path.resolve("packages/agent/test/fake-acp.ts")}" "default default"`);
    await agentForm.getByRole("button", { name: "Test" }).click();
    await agentForm.getByText("asks before it acts").waitFor();
    await shot("add-agent");
    await agentForm.getByRole("button", { name: "Add agent" }).click();
    await page.getByRole("button", { name: "Remove Aider" }).click();
    await page.getByRole("button", { name: "Remove Aider" }).waitFor({ state: "detached" });
    await page.getByRole("button", { name: "Add key for Google" }).click();
    await page.getByRole("dialog", { name: "Google API key" }).waitFor();
    await shot("key-sheet");
    await page.getByRole("button", { name: "Cancel" }).click();
    // One click, the browser, done: waiting, not finished, and signed in, at both narrow widths.
    const full = page.viewportSize()!;
    const signInShots = async (state: string) => {
      for (const width of [900, 480]) {
        await page.setViewportSize({ width, height: 900 });
        await page.getByText("Web Agent", { exact: true }).scrollIntoViewIfNeeded();
        await shot(`sign-in-${state}-${width}`);
      }
      await page.setViewportSize(full);
    };
    await page.getByRole("button", { name: "Sign in Web Agent" }).click();
    await page.getByText("Waiting for your browser…").waitFor();
    await signInShots("waiting");
    browserApproval.reject(new Error("the browser sign-in was not finished"));
    await page.getByText("the browser sign-in was not finished").waitFor();
    await signInShots("failed");
    await page.getByRole("button", { name: "Sign in Web Agent" }).click();
    await page.getByText("Waiting for your browser…").waitFor();
    browserApproval.resolve(`sk-ant-oat01-${"e2e".repeat(10)}`);
    await page.getByRole("button", { name: "Disconnect Web Agent" }).waitFor();
    await signInShots("done");
    await page.getByRole("button", { name: /^Back/ }).click();
    await page.getByRole("button", { name: /Anthropic$/ }).click();
    await page.getByRole("dialog", { name: "Model" }).getByRole("button", { name: /Claude Opus/ }).waitFor();
    await shot("model-chooser");

    await page.keyboard.press("Escape");
    // The sidebar is dragged wider, stops at its limit, gives way in a small window, and folds.
    const conversations = page.getByRole("navigation", { name: "Conversations" });
    const handle = page.getByRole("separator", { name: "Sidebar width" });
    const wide = async () => Math.round((await conversations.boundingBox())!.width);
    const edge = (await handle.boundingBox())!;
    await page.mouse.move(edge.x + 3, 400);
    await page.mouse.down();
    await page.mouse.move(edge.x + 600, 400, { steps: 5 });
    await page.mouse.up();
    expect(await wide()).toBe(420);
    await shot("sidebar-wide");
    await page.setViewportSize({ width: 900, height: 900 });
    expect(await wide()).toBe(270);
    // A picture taken in the same frame as the resize comes out tiled.
    await page.waitForTimeout(300);
    await shot("sidebar-wide-900");
    // Kept at 420 but showing 270: dragging left moves it at once.
    const narrowed = (await handle.boundingBox())!;
    await page.mouse.move(narrowed.x + 3, 400);
    await page.mouse.down();
    await page.mouse.move(narrowed.x - 47, 400, { steps: 5 });
    await page.mouse.up();
    expect(await wide()).toBe(220);
    await page.setViewportSize({ width: 1440, height: 900 });
    await handle.dblclick();
    expect(await wide()).toBe(248);
    await conversations.getByRole("button", { name: "Chats of restore-app" }).click();
    await shot("sidebar-folded");
    await conversations.getByRole("button", { name: "Chats of restore-app" }).click();
    expect(await page.evaluate(`getComputedStyle(document.querySelector("textarea")).fontSize`)).toBe("14px");
    await page.keyboard.press("Meta+k");
    const palette = page.getByRole("dialog", { name: "Search" });
    await palette.getByRole("group", { name: /^Recent|^Chats in/ }).first().waitFor();
    await shot("jump-to");
    await palette.getByRole("combobox").fill("restore");
    await palette.getByRole("group", { name: "Files" }).getByRole("option", { name: /restore\.ts/ }).waitFor();
    await shot("search");
    await palette.getByRole("group", { name: "Threads" }).getByRole("option").first().click();
    await page.getByRole("complementary", { name: "Threads" }).getByRole("button", { name: "Back" }).or(page.getByRole("complementary", { name: "Threads" })).first().waitFor();
    await shot("search-opened");
    // The panel beside the chat is dragged from its left edge, and leaves the chat room to read in.
    const threadsWide = async () => Math.round((await page.getByRole("complementary", { name: "Threads" }).boundingBox())!.width);
    const panelEdge = page.getByRole("separator", { name: "Side panel width" });
    const pull = async (to: number) => {
      const from = (await panelEdge.boundingBox())!;
      await page.mouse.move(from.x + 3, 400);
      await page.mouse.down();
      await page.mouse.move(from.x + 3 + to, 400, { steps: 5 });
      await page.mouse.up();
    };
    expect(await threadsWide()).toBe(400);
    await pull(-150);
    expect(await threadsWide()).toBe(550);
    await shot("panel-wide");
    await pull(-900);
    expect((await page.getByRole("log").boundingBox())!.width).toBeGreaterThan(250);
    await panelEdge.dblclick();
    expect(await threadsWide()).toBe(400);

    await page.getByRole("button", { name: "Minimize sidebar" }).click();
    await page.getByRole("navigation", { name: "Conversations" }).getByRole("button", { name: "restore-app" }).waitFor();
    await shot("rail");
    await page.getByRole("button", { name: "Expand sidebar" }).click();

    // A small window: the sidebar slides over, and threads are a tab beside the chat.
    const size = page.viewportSize()!;
    await page.setViewportSize({ width: 480, height: 860 });
    await page.getByRole("button", { name: /^Show sidebar/ }).waitFor();
    await page.getByRole("navigation", { name: "Views" }).getByRole("button", { name: "Chat" }).click();
    await shot("small-chat");
    await page.getByRole("navigation", { name: "Views" }).getByRole("button", { name: /^Threads/ }).click();
    await shot("small-threads");
    await page.getByRole("button", { name: /^Show sidebar/ }).click();
    await shot("small-sidebar");
    const drawer = page.getByRole("dialog", { name: "Navigation" });
    await drawer.getByRole("button", { name: /^Settings/ }).click();
    await drawer.getByRole("button", { name: "Permissions and quota" }).click();
    await shot("small-settings");
    await page.getByRole("button", { name: "Back to Home" }).click();
    await shot("small-home");
    // Nothing may push the page wider than the window.
    if ((await page.evaluate<number>("document.documentElement.scrollWidth")) > 480) throw new Error("the small window scrolls sideways");
    await page.setViewportSize(size);
    await page.getByRole("button", { name: /^Show sidebar/ }).waitFor({ state: "detached" });
    expect(problems).toEqual([]);
  }, 90_000);

  it("welcomes a first run and leads into the app", async () => {
    const fresh = await start({
      userHome: root,
      env: {},
      keychain: fakeKeychain({}).run,
      fetch: (async () => Response.json({ data: [] })) as typeof fetch,
      dataDirectory: path.join(root, "first-data"),
      storageRoot: path.join(root, "First"),
      origins: [address],
      runtimes: {},
    });
    const first = await browser.newPage({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2, colorScheme });
    const failed: string[] = [];
    first.on("console", (message) => message.type() === "error" && failed.push(message.text()));
    first.on("pageerror", (error) => failed.push(error.message));
    await first.addInitScript((connection) => Object.assign(globalThis, { __TANDEM__: connection }), { port: fresh.port, token: fresh.token });
    const step = async (name: string) => {
      if (shots) await first.screenshot({ path: path.join(shots, `${name}.png`) });
    };
    try {
      await first.goto(address);
      await step("welcome");
      await first.getByRole("button", { name: "Pick your companion" }).click();
      await first.getByRole("button", { name: "Miko" }).click();
      await step("pick-companion");
      await first.getByRole("button", { name: "Continue with Miko" }).click();
      await first.getByText("No folder chosen yet").waitFor();
      await step("storage-folder");
      await first.getByRole("button", { name: "Continue" }).click();
      await first.getByRole("button", { name: "Anthropic" }).waitFor();
      await step("first-agents");
      await first.getByRole("button", { name: "Start with Miko" }).click();
      await first.getByText("All caught up").waitFor();
      // Once through is once: a reload goes straight to the app.
      await first.reload();
      await first.getByText("All caught up").waitFor();
      expect(failed).toEqual([]);
    } finally {
      await first.close();
      await fresh.stop();
    }
  }, 60_000);
});
