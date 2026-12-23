import { act, cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { App } from "../src/App.tsx";
import type { Client } from "../src/api.ts";

const wide = window.innerWidth;
const resize = (width: number) =>
  act(() => {
    window.innerWidth = width;
    window.dispatchEvent(new Event("resize"));
  });

beforeEach(() => {
  localStorage.clear();
  window.innerWidth = 1200;
});
afterEach(() => {
  cleanup();
  window.innerWidth = wide;
});

const project = { id: "p1", name: "tandem", folders: [{ path: "/code/tandem", access: "rw", trusted: true }] };
const chats = [
  { id: "s1", projectId: "p1", title: "Safe restore" },
  { id: "s2", projectId: null, title: "Explain the ACP spec" },
];

/** Only what the shell reads; everything else answers with an empty list. */
function client(overrides: Partial<Record<keyof Client, unknown>> = {}) {
  const known: Record<string, unknown> = {
    model: async () => ({ model: "anthropic:claude-test" }),
    projects: async () => [project],
    sessions: async () => chats,
    permissions: async () => ({ mode: "auto" }),
    session: vi.fn(async (id: string) => ({ mode: "auto", threads: [], running: false, messages: [], bot: id.startsWith("bot"), queue: { held: false, items: [] } })),
    botSession: async (projectId: string | null) => ({ id: "bot-all", projectId }),
    quota: async () => ({ warnAt: 80, atLimit: "pause", windows: [] }),
    discovered: async () => ({ count: 0 }),
    home: async () => ({ name: "", needs: [], running: [], finished: [], ended: [], plans: [], chats: [], threads: [] }),
    search: vi.fn(async () => ({ chats: chats.map((chat) => ({ sessionId: chat.id, projectId: chat.projectId, title: chat.title, at: 1 })), threads: [], files: [], memory: [] })),
    ...overrides,
  };
  return new Proxy(known, { get: (all, name: string) => all[name] ?? (async () => []) }) as unknown as Client & { search: ReturnType<typeof vi.fn>; session: ReturnType<typeof vi.fn> };
}

const start = async (overrides?: Parameters<typeof client>[0]) => {
  const fake = client(overrides);
  render(<App start="home" client={fake} pickFolder={async () => null} />);
  await within(screen.getByRole("navigation")).findByRole("button", { name: "Safe restore" });
  return { me: userEvent.setup(), fake };
};
const button = (name: string) => screen.getByRole<HTMLButtonElement>("button", { name });
const side = (name: string) => within(screen.getByRole("navigation")).getByRole("button", { name });
const title = () => screen.getByRole("heading", { level: 1 }).textContent;
const go = (me: ReturnType<typeof userEvent.setup>, name: "back" | "forward") => me.click(button(`Go ${name}`));

describe("the title bar", () => {
  it("goes back and forward through every kind of screen", async () => {
    const { me, fake } = await start();
    expect([button("Go back").disabled, button("Go forward").disabled]).toEqual([true, true]);
    await me.keyboard("{Meta>}[[{/Meta}");
    expect(title()).toBe("Home");

    await me.click(side("Safe restore"));
    expect(title()).toBe("tandem/Safe restore");
    await me.click(side("New chat"));
    await me.click(side("Tandem Bot"));
    await waitFor(() => expect(title()).toBe("Tandem Bot"));
    await me.click(button("Jobs"));
    await me.click(side("Settings"));
    expect(title()).toBe("Settings");

    await go(me, "back");
    expect(title()).toBe("Tandem Bot");
    expect(button("Jobs").getAttribute("aria-current")).toBe("page");
    await go(me, "back");
    expect(button("Chat").getAttribute("aria-current")).toBe("page");
    await go(me, "back");
    expect(title()).toBe("New chat");
    fake.session.mockClear();
    await me.keyboard("{Meta>}[[{/Meta}");
    expect(title()).toBe("tandem/Safe restore");
    await waitFor(() => expect(fake.session).toHaveBeenCalledWith("s1"));
    await go(me, "back");
    expect(title()).toBe("Home");
    expect(button("Go back").disabled).toBe(true);

    for (const next of ["tandem/Safe restore", "New chat", "Tandem Bot", "Tandem Bot", "Settings"]) {
      await me.keyboard("{Meta>}]{/Meta}");
      expect(title()).toBe(next);
    }
    expect(button("Go forward").disabled).toBe(true);
    await me.keyboard("{Meta>}]{/Meta}");
    expect(title()).toBe("Settings");
  });

  it("drops what was ahead when it goes somewhere new", async () => {
    const { me } = await start();
    await me.click(side("Safe restore"));
    await go(me, "back");
    expect(button("Go forward").disabled).toBe(false);
    await me.click(side("Explain the ACP spec"));
    expect(title()).toBe("Explain the ACP spec");
    expect(button("Go forward").disabled).toBe(true);
    await go(me, "back");
    expect(title()).toBe("Home");
  });

  it("lists the chats last active and opens one", async () => {
    const { me, fake } = await start();
    const list = () => screen.queryByRole("region", { name: "Recent chats" });
    await me.click(button("Recent chats"));
    expect(fake.search).toHaveBeenCalledWith("", null);
    await me.click(await within((await screen.findByRole("region", { name: "Recent chats" }))).findByRole("button", { name: /Safe restore/ }));
    expect(list()).toBeNull();
    expect(title()).toBe("tandem/Safe restore");

    await me.click(button("Recent chats"));
    await waitFor(() => expect(within(list()!).getByRole("button", { name: "Safe restore tandem" }).getAttribute("aria-current")).toBe("page"));
    await me.keyboard("{Escape}");
    expect(list()).toBeNull();
    await me.click(button("Recent chats"));
    await waitFor(() => expect(list()).not.toBeNull());
    await me.click(button("Recent chats"));
    expect(list()).toBeNull();
    await me.click(button("Recent chats"));
    await waitFor(() => expect(list()).not.toBeNull());
    await me.click(document.querySelector("main")!);
    expect(list()).toBeNull();

    fake.search.mockResolvedValueOnce({ chats: [], threads: [], files: [], memory: [] });
    await me.click(button("Recent chats"));
    await screen.findByText("No chats yet");
  });

  it("folds the sidebar with ⌘B, but not in Settings", async () => {
    const { me } = await start();
    await me.keyboard("{Meta>}b{/Meta}");
    expect(localStorage.getItem("tandem.miniSidebar")).toBe("1");
    await me.keyboard("{Meta>}b{/Meta}");
    button("Minimize sidebar");
    await me.keyboard("{Meta>},{/Meta}");
    expect(button("Minimize sidebar").disabled).toBe(true);
    await me.keyboard("{Meta>}b{/Meta}");
    expect(localStorage.getItem("tandem.miniSidebar")).toBe("");

    resize(480);
    await me.keyboard("{Meta>}b{/Meta}");
    within(screen.getByRole("dialog", { name: "Navigation" })).getByRole("navigation", { name: "Settings" });
    await me.keyboard("{Meta>}b{/Meta}");
    expect(screen.queryByRole("dialog", { name: "Navigation" })).toBeNull();
  });

  it("shows and hides what is beside the chat", async () => {
    const { me } = await start();
    expect(screen.queryByRole("button", { name: "Side panel" })).toBeNull();
    await me.click(side("Safe restore"));
    expect(button("Side panel").getAttribute("aria-pressed")).toBe("true");
    screen.getByRole("complementary", { name: "Threads" });
    await me.click(button("Side panel"));
    expect(screen.queryByRole("complementary")).toBeNull();
    expect(button("Side panel").getAttribute("aria-pressed")).toBe("false");
    await me.click(button("Side panel"));
    screen.getByRole("complementary", { name: "Threads" });
  });
});
