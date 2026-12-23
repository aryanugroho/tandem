// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { Home, Quota } from "@tandem/core";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Client } from "../src/api.ts";
import { type Inbound, type MenuShell, menuShellFor } from "../src/connect.ts";
import { General } from "../src/General.tsx";
import { MenuBar, MenuBarHost, trayText } from "../src/MenuBar.tsx";
import { followTheme, saveMenuBar } from "../src/prefs.ts";

const there = async () => {};

afterEach(() => {
  cleanup();
  localStorage.clear();
});

const nothing: Home = { name: "", needs: [], running: [], finished: [], ended: [], plans: [], chats: [], threads: [] };
const quiet: Quota = { warnAt: 80, atLimit: "pause", windows: [] };
const window5 = (used: number, over: object = {}) => ({ agent: "Claude Code", kind: "five_hour", used, resetsAt: Date.now() + 60_000, blocked: false, at: Date.now(), passed: false, ...over });
const need = (over: Partial<Home["needs"][number]>): Home["needs"][number] => ({ id: "a", kind: "approval", sessionId: "s", projectId: "p", threadId: "t", title: "Trace wants to run a command", reason: "Outside the repo · app", command: "git status", question: "", at: 1, ...over });
const busy: Home = {
  ...nothing,
  needs: [need({}), need({ id: "q", kind: "question", threadId: "t2", title: "Tests asks you a question", command: "", question: "Where should the test go?" }), need({ id: "w", kind: "plan", threadId: null, title: "Coordinator wants to start 2 threads", command: "" })],
  running: [
    { sessionId: "s", projectId: "p", threadId: "t", title: "Trace", step: "waiting on you", startedAt: 1, waiting: true, task: { n: 2, total: 3 } },
    { sessionId: "s", projectId: "p", threadId: "t3", title: "Copy path", step: "read file a.ts", startedAt: 1, waiting: false, task: { n: 1, total: 2 } },
  ],
  plans: [{ sessionId: "s", projectId: "p", done: 2, total: 6 }],
};

function shell(shortcut = true) {
  let heard: (target: Inbound) => void = () => {};
  const menu = {
    tray: vi.fn(async (_text: string | null) => {}),
    open: vi.fn(async (_target: Inbound) => {}),
    listen: vi.fn((next: (target: Inbound) => void) => ((heard = next), () => {})),
    resize: vi.fn(async (_height: number) => {}),
    hide: vi.fn(async () => {}),
    shortcut: vi.fn(async () => shortcut),
    notchShow: vi.fn(async (_width: number, _height: number): Promise<unknown> => false),
    notchHide: vi.fn(async () => {}),
    tucked: vi.fn((_heard: () => void) => () => {}),
  } satisfies MenuShell;
  return { menu, say: (target: Inbound) => heard(target) };
}

function daemon(home: Home, quota: Quota = quiet) {
  return {
    home: vi.fn(async () => home),
    quota: vi.fn(async () => quota),
    projects: vi.fn(async () => [{ id: "p", name: "app" }, { id: "p2", name: "site" }]),
    runtimes: vi.fn(async () => [{ id: "claude", name: "Claude Code" }, { id: "codex", name: "Codex CLI" }]),
    approve: vi.fn(async () => ({})),
    answerAsk: vi.fn(async () => ({})),
  };
}

describe("what the menu bar says", () => {
  it("shows one thing at a time, the first that applies", () => {
    const low: Quota = { ...quiet, windows: [window5(0.85), window5(0.99, { resetsAt: Date.now() - 1 })] };
    expect(trayText(busy, low)).toBe("3 !");
    expect(trayText({ ...busy, needs: [] }, low)).toBe("85%");
    expect(trayText({ ...busy, needs: [] }, quiet)).toBe("2/6");
    expect(trayText({ ...busy, needs: [], finished: [], plans: [] }, quiet)).toBe("…");
    expect(trayText(nothing, quiet)).toBe("");
  });

  it("is kept current by the main window, taken away when turned off, and passes on what the panel asks", async () => {
    const { menu, say } = shell();
    const client = daemon(busy);
    const seen = vi.fn();
    render(
      <MenuBarHost client={client as unknown as Client} menu={menu}>
        {(inbound) => (seen(inbound), (<General />))}
      </MenuBarHost>,
    );
    await waitFor(() => expect(menu.tray).toHaveBeenCalledWith("3 !"));
    act(() => say({ projectId: null, ask: "hi" }));
    expect(seen).toHaveBeenLastCalledWith({ projectId: null, ask: "hi" });
    fireEvent.click(screen.getByRole("switch", { name: "Show Tandem in the menu bar" }));
    expect(menu.tray).toHaveBeenLastCalledWith(null);
  });

  it("leaves the last words while the daemon is away", async () => {
    const { menu } = shell();
    const client = { home: vi.fn(async () => Promise.reject(new Error("away"))), quota: vi.fn(async () => quiet) };
    render(
      <MenuBarHost client={client as unknown as Client} menu={menu}>
        {() => null}
      </MenuBarHost>,
    );
    await waitFor(() => expect(client.quota).toHaveBeenCalled());
    expect(menu.tray).not.toHaveBeenCalled();
  });
});

describe("the menu bar panel", () => {
  const show = async (home: Home, quota: Quota = quiet, shortcut = true) => {
    const { menu } = shell(shortcut);
    const client = daemon(home, quota);
    render(<MenuBar client={client as unknown as Client} menu={menu} reconnect={there} />);
    await screen.findByRole("option", { name: "app" });
    await waitFor(() => expect(client.home).toHaveBeenCalled());
    return { menu, client };
  };
  const press = (name: string, within = document.body) => fireEvent.click([...within.querySelectorAll("button")].find((each) => each.textContent === name || each.getAttribute("aria-label") === name)!);

  it("answers what waits, allowing only a command it shows in full", async () => {
    const { menu, client } = await show(busy, { ...quiet, windows: [window5(0.9)] });
    const [command, question, plan] = await screen.findAllByRole("article");
    expect(command!.textContent).toContain("task 2 of 3");
    expect(command!.textContent).toContain("git status");
    expect(question!.textContent).toContain("Where should the test go?");
    expect(plan!.textContent).not.toContain("Allow once");

    press("Allow once", command);
    expect(client.approve).toHaveBeenLastCalledWith("a", true);
    press("Deny", plan);
    expect(client.approve).toHaveBeenLastCalledWith("w", false);
    const answer = screen.getByRole("textbox", { name: "Answer Tests asks you a question" }) as HTMLInputElement;
    fireEvent.submit(answer.closest("form")!);
    expect(client.answerAsk).not.toHaveBeenCalled();
    fireEvent.change(answer, { target: { value: " a new case " } });
    fireEvent.submit(answer.closest("form")!);
    expect(client.answerAsk).toHaveBeenLastCalledWith("q", "a new case");
    press("Let it decide", question);
    expect(client.answerAsk).toHaveBeenLastCalledWith("q", null);
    press("Open in Tandem", command);
    expect(menu.open).toHaveBeenLastCalledWith({ sessionId: "s", projectId: "p", threadId: "t" });

    // Progress, the thread that is not waiting, and the fullest window.
    expect(screen.getByRole("region", { name: "Working" }).textContent).toContain("Plan in app2 of 6 done");
    fireEvent.click(screen.getByText("Copy path"));
    expect(menu.open).toHaveBeenLastCalledWith({ sessionId: "s", projectId: "p", threadId: "t3" });
    expect(screen.getByRole("region", { name: "Quota" }).textContent).toContain("90% used");
    const reads = client.quota.mock.calls.length;
    press("Refresh quota");
    expect(client.quota.mock.calls.length).toBe(reads + 1);
    expect(menu.resize).toHaveBeenCalled();
    expect(screen.getByText("⌥ Space")).toBeTruthy();
  });

  it("starts a chat in the project picked, and remembers it", async () => {
    const { menu } = await show({ ...nothing, running: [busy.running[1]!] }, quiet, false);
    expect(await screen.findByText("Working")).toBeTruthy();
    expect(screen.queryByText("⌥ Space")).toBeNull();
    const box = screen.getByRole("textbox", { name: "Ask Tandem" }) as HTMLInputElement;
    fireEvent.change(box, { target: { value: "Fix restore" } });
    fireEvent.submit(box.closest("form")!);
    expect(menu.open).toHaveBeenLastCalledWith({ projectId: "p", ask: "Fix restore" });
    expect(box.value).toBe("");
    const project = screen.getByRole("combobox", { name: "Start in" });
    fireEvent.change(project, { target: { value: "" } });
    fireEvent.change(box, { target: { value: "No folder" } });
    fireEvent.submit(box.closest("form")!);
    expect(menu.open).toHaveBeenLastCalledWith({ projectId: null, ask: "No folder" });
    expect(localStorage.getItem("tandem.menuBar.project")).toBe("");
    fireEvent.keyDown(window, { key: "a" });
    expect(menu.hide).not.toHaveBeenCalled();
    fireEvent.keyDown(window, { key: "Escape" });
    expect(menu.hide).toHaveBeenCalled();
  });

  it("reads again while it is open, and not while it is out of sight", async () => {
    vi.useFakeTimers();
    const { menu } = shell();
    const client = daemon({ ...nothing, plans: [{ sessionId: "s", projectId: null, done: 0, total: 1 }] });
    render(<MenuBar client={client as unknown as Client} menu={menu} reconnect={there} />);
    await act(() => vi.advanceTimersByTimeAsync(3000));
    expect(client.home).toHaveBeenCalledTimes(2);
    expect(screen.getByRole("region", { name: "Working" }).textContent).toBe("Plan0 of 1 done");
    const seen = vi.spyOn(document, "visibilityState", "get").mockReturnValue("hidden");
    await act(() => vi.advanceTimersByTimeAsync(3000));
    expect(client.home).toHaveBeenCalledTimes(2);
    seen.mockRestore();
    vi.useRealTimers();
  });

  it("finds a daemon that was started again, and says when there is none", async () => {
    vi.useFakeTimers();
    const { menu } = shell();
    let at = "old";
    const client = { ...daemon(nothing), home: vi.fn(async () => (at === "old" ? Promise.reject(new Error("The daemon is away")) : nothing)) };
    const reconnect = vi.fn(async (): Promise<void> => Promise.reject(new Error("It could not be started")));
    render(<MenuBar client={client as unknown as Client} menu={menu} reconnect={reconnect} />);
    await act(() => vi.advanceTimersByTimeAsync(0));
    expect(screen.getByRole("alert").textContent).toBe("It could not be started");
    reconnect.mockImplementation(async () => void (at = "new"));
    await act(() => vi.advanceTimersByTimeAsync(6000));
    expect(screen.queryByRole("alert")).toBeNull();
    vi.useRealTimers();
  });
});

describe("the menu bar's shell", () => {
  it("asks the desktop app, and hears it until told to stop", async () => {
    const invoke = vi.fn(async () => true);
    const stop = vi.fn();
    let event: (value: { payload: unknown }) => void = () => {};
    const menu = menuShellFor(invoke, async (_name, heard) => ((event = heard), stop));
    await menu.tray("2/6");
    await menu.open({ projectId: null });
    await menu.resize(10);
    await menu.hide();
    expect(await menu.shortcut()).toBe(true);
    expect(invoke.mock.calls).toEqual([["menubar_tray", { text: "2/6" }], ["menubar_open", { target: { projectId: null } }], ["menubar_resize", { height: 10 }], ["menubar_hide"], ["menubar_shortcut"]]);
    const heard = vi.fn();
    const off = menu.listen(heard);
    event({ payload: { projectId: "p" } });
    expect(heard).toHaveBeenCalledWith({ projectId: "p" });
    off();
    await waitFor(() => expect(stop).toHaveBeenCalled());
  });

  it("repaints for a theme picked in another window, and keeps the choice to show it", () => {
    const stop = followTheme();
    localStorage.setItem("tandem.theme", "dark");
    window.dispatchEvent(new Event("storage"));
    expect(document.documentElement.dataset["theme"]).toBe("dark");
    stop();
    saveMenuBar(false);
    render(<General />);
    expect(screen.getByRole("switch", { name: "Show Tandem in the menu bar" }).getAttribute("aria-checked")).toBe("false");
    fireEvent.click(screen.getByRole("switch", { name: "Show Tandem in the menu bar" }));
    expect(localStorage.getItem("tandem.menuBar")).toBe("on");
  });
});
