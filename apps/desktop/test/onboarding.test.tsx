// @vitest-environment happy-dom
import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Client } from "../src/api.ts";
import type { Shell } from "../src/connect.ts";
import { agentName, FirstRun, needsOnboarding } from "../src/Onboarding.tsx";

const runtime = (id: string, name: string, installed: boolean, signIn = "") => ({ id, name, installed, signIn, install: `npm install -g ${id}`, installable: true });
const provider = (id: string, name: string, extra: object = {}) => ({ id, name, key: null, fromEnv: false, local: false, check: null, ...extra });

function fake(found = [runtime("claude", "Claude Code", true, "claude"), { ...runtime("codex", "Codex CLI", true), browserSignIn: true }, runtime("gemini", "Gemini CLI", false), runtime("aider", "Aider", false)]) {
  let root = "/Users/someone/Tandem";
  return {
    projects: vi.fn(async () => [] as unknown[]),
    sessions: vi.fn(async () => [] as unknown[]),
    storage: vi.fn(async () => ({ root, own: "/own", used: 0, free: 0, folders: [] })),
    chooseStorage: vi.fn(async (folder: string) => ({ root: (root = folder) })),
    runtimes: vi.fn(async () => found),
    addAgent: vi.fn(async (_agent: unknown) => ({ ok: true })),
    providers: vi.fn(async () => [provider("anthropic", "Anthropic"), provider("openai", "OpenAI", { key: "…abcd" }), provider("openai-compatible", "Ollama", { local: true })]),
    checkProvider: vi.fn(async () => ({ status: "ok", models: [] })),
    saveKey: vi.fn(async () => ({ status: "ok", models: [] })),
  };
}

const show = (client: ReturnType<typeof fake>, shell?: Shell, pickFolder: () => Promise<string | null> = async () => null) =>
  render(
    <FirstRun client={client as unknown as Client} {...(shell ? { shell } : {})} pickFolder={pickFolder}>
      <p>the app</p>
    </FirstRun>,
  );
const button = (name: string | RegExp) => screen.getByRole("button", { name });

afterEach(() => {
  cleanup();
  localStorage.clear();
});

describe("the first run", () => {
  it("is only for someone who has made nothing and never finished it", async () => {
    const client = fake();
    const needed = () => needsOnboarding(client as unknown as Client);
    expect(await needed()).toBe(true);
    client.sessions.mockResolvedValueOnce([{}]);
    expect(await needed()).toBe(false);
    client.projects.mockResolvedValueOnce([{}]);
    expect(await needed()).toBe(false);
    client.projects.mockRejectedValueOnce(new Error("no daemon"));
    expect(await needed()).toBe(false);
    localStorage.setItem("tandem.onboarded", "yes");
    expect(await needed()).toBe(false);
    // Asked for from Settings, it comes back whatever was made since.
    localStorage.setItem("tandem.setupAgain", "yes");
    expect(await needed()).toBe(true);
  });

  it("cannot be skipped but can be closed, and closing finishes it", async () => {
    const me = userEvent.setup();
    localStorage.clear();
    localStorage.setItem("tandem.setupAgain", "yes");
    show(fake(), {} as Shell, async () => null);
    expect(screen.queryByRole("button", { name: /skip/i })).toBeNull();
    await me.click(button("Close setup"));
    expect(screen.getByText("the app")).toBeTruthy();
    expect(localStorage.getItem("tandem.onboarded")).toBe("yes");
    expect(localStorage.getItem("tandem.setupAgain")).toBeNull();
  });

  it("walks from the welcome through companion, storage and agents to the app", async () => {
    const me = userEvent.setup();
    const client = fake();
    let back = () => {};
    const restart = vi.fn(() => new Promise<void>((resolve) => (back = resolve)));
    const picks = [null, "/Volumes/work"];
    show(client, { restart } as unknown as Shell, async () => picks.shift()!);
    await me.click(button("Pick your companion"));

    const name = () => screen.getByRole<HTMLInputElement>("textbox", { name: "Give it a name" });
    await me.click(button("Miko"));
    expect(name().value).toBe("Miko");
    await me.clear(name());
    await me.type(name(), "Momo");
    await me.click(button("Kite"));
    expect(name().value).toBe("Momo");
    await me.click(button("Continue with Momo"));

    expect(await screen.findByText("~/Tandem")).toBeTruthy();
    expect(screen.getByText(/I'm Momo/)).toBeTruthy();
    // Nothing picked changes nothing.
    await me.click(button("Choose…"));
    expect(client.chooseStorage).not.toHaveBeenCalled();
    await me.click(button("Choose…"));
    // Nothing moves on while the daemon starts again.
    expect(button("Moving…")).toHaveProperty("disabled", true);
    expect(button("Continue")).toHaveProperty("disabled", true);
    back();
    expect(await screen.findByText("/Volumes/work")).toBeTruthy();
    expect(restart).toHaveBeenCalled();
    await me.click(button("Back"));
    expect(name().value).toBe("Momo");
    await me.click(button("Continue with Momo"));
    await me.click(button("Continue"));

    expect(await screen.findByText(/Claude Code and Codex CLI are already here. I can use them./)).toBeTruthy();
    const agents = screen.getByRole("region", { name: "Bring your own agent" });
    expect(within(agents).getByText("Installed. Sign in with: claude")).toBeTruthy();
    expect(within(agents).getByText("Installed. Sign in under Settings > Providers.")).toBeTruthy();
    expect(within(agents).getByText("Not installed. npm install -g gemini")).toBeTruthy();
    const command = screen.getByRole("textbox", { name: "Command" });
    expect(button("Add")).toHaveProperty("disabled", true);
    client.addAgent.mockRejectedValueOnce(new Error("there is already an agent with this name"));
    await me.type(command, "npx my-agent --acp{Enter}");
    expect((await screen.findByRole("alert")).textContent).toContain("already an agent");
    await me.click(button("Add"));
    expect(client.addAgent).toHaveBeenLastCalledWith({ name: "my-agent", command: "npx my-agent --acp", env: [] });
    expect((command as HTMLInputElement).value).toBe("");

    expect(button("Ollama")).toHaveProperty("disabled", true);
    await me.click(button("Anthropic"));
    await me.click(button("Close"));
    await me.click(button("Anthropic"));
    await me.type(screen.getByPlaceholderText("Paste the key"), "sk-test{Enter}");
    expect(client.saveKey).toHaveBeenCalledWith("anthropic", "sk-test");

    await me.click(button("Back"));
    await me.click(button("Continue"));
    await me.click(await screen.findByRole("button", { name: "Start with Momo" }));
    expect(screen.getByText("the app")).toBeTruthy();
    expect(localStorage.getItem("tandem.onboarded")).toBe("yes");
  });

  it("keeps quiet with a plain icon, and says what went wrong", async () => {
    const me = userEvent.setup();
    const client = fake([]);
    client.storage.mockResolvedValueOnce({ root: null as never, own: "/own", used: 0, free: 0, folders: [] });
    client.chooseStorage.mockRejectedValueOnce(new Error("this folder cannot hold the storage"));
    show(client, { restart: vi.fn() } as unknown as Shell, async () => "/");
    await me.click(button("Pick your companion"));
    await me.clear(screen.getByRole("textbox", { name: "Give it a name" }));
    await me.click(button("Use a plain icon"));
    expect(screen.queryByText(/Nice to meet you/)).toBeNull();
    await screen.findByText("No folder chosen yet");
    await me.click(button("Choose…"));
    expect((await screen.findByRole("alert")).textContent).toBe("this folder cannot hold the storage");
    await me.click(button("Continue"));
    expect(screen.queryByText(/I looked around/)).toBeNull();
    await me.click(button("Start"));
    expect(screen.getByText("the app")).toBeTruthy();
  });

  it("says when there is one agent or none, and offers no move outside the app", async () => {
    const me = userEvent.setup();
    for (const [found, said] of [[[runtime("claude", "Claude Code", true)], /Claude Code is already here. I can use it./], [[], /found no agent yet/]] as const) {
      show(fake([...found]));
      await me.click(button("Pick your companion"));
      await me.click(button("Continue with Duo"));
      expect(screen.queryByRole("button", { name: "Choose…" })).toBeNull();
      await me.click(button("Continue"));
      expect(await screen.findByText(said)).toBeTruthy();
      cleanup();
    }
  });

  it("names an ACP agent from its command", () => {
    expect(agentName("aider --acp")).toBe("aider");
    expect(agentName("npx -y my-agent")).toBe("my-agent");
    expect(agentName("/usr/local/bin/goose acp")).toBe("goose");
    expect(agentName("  --acp ")).toBe("");
    expect(agentName("env KEY=1 python3 -m aider")).toBe("aider");
  });
});
