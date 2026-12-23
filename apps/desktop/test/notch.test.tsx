// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { Home, Quota } from "@tandem/core";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Client } from "../src/api.ts";
import { menuShellFor } from "../src/connect.ts";
import { General } from "../src/General.tsx";
import { alertFor, Notch } from "../src/Notch.tsx";
import { alerts } from "../src/prefs.ts";

beforeEach(() => void vi.useFakeTimers());
afterEach(() => {
  cleanup();
  localStorage.clear();
  vi.useRealTimers();
});

const nothing: Home = { name: "", needs: [], running: [], finished: [], ended: [], plans: [], chats: [], threads: [] };
const quiet: Quota = { warnAt: 80, atLimit: "pause", windows: [] };
const low = (over: object = {}) => ({ agent: "Claude Code", kind: "five_hour", used: 0.85, resetsAt: Date.now() + 60_000, blocked: false, at: Date.now(), passed: false, ...over });
const need = (over: Partial<Home["needs"][number]> = {}): Home["needs"][number] => ({ id: "a", kind: "approval", sessionId: "s", projectId: "p", threadId: "t", title: "Trace wants to run a command", reason: "Outside the repo · app", command: "git status", question: "", at: 2, ...over });
const question = need({ id: "q", kind: "question", threadId: null, title: "Tests asks you a question", command: "", question: "Where should the test go?", at: 3 });
const finished = (at: number) => ({ sessionId: "s", name: "app", done: 6, total: 6, at });
const all = { needs: true, plans: true, quota: true };

describe("what the notch says", () => {
  it("says one thing at a time, and only what is new", () => {
    const home: Home = { ...nothing, needs: [question, need()], finished: [finished(5), finished(20)] };
    const quota = { ...quiet, windows: [low({ used: 0.79 }), low({ resetsAt: 1 }), low()] };
    const say = (on = all, seen: string[] = []) => alertFor(home, quota, on, new Set(seen), 10)?.key;
    expect(say()).toBe("a");
    expect(say(all, ["a"])).toBe("q");
    expect(say(all, ["a", "q"])).toBe("s:20");
    expect(say({ ...all, needs: false })).toBe("s:20");
    expect(say({ needs: false, plans: false, quota: true })).toBe("quota:Claude Code:five_hour");
    expect(say({ needs: false, plans: false, quota: false })).toBeUndefined();
  });
});

function setup(home: Home, quota: Quota = quiet, taken: unknown = 38) {
  const now = { home, quota };
  let tuck = () => {};
  const menu = {
    notchShow: vi.fn(async (_width: number, _height: number) => taken),
    notchHide: vi.fn(async () => {}),
    tucked: vi.fn((heard: () => void) => ((tuck = heard), () => {})),
    open: vi.fn(async () => {}),
  };
  const client = {
    home: vi.fn(async () => now.home),
    quota: vi.fn(async () => now.quota),
    approve: vi.fn(async () => ({})),
    answerAsk: vi.fn(async () => ({})),
  };
  const notify = vi.fn();
  const reconnect = vi.fn(async () => {});
  render(<Notch client={client as unknown as Client} menu={menu as never} reconnect={reconnect} notify={notify} />);
  return { menu, client, notify, reconnect, now, tuck: () => act(() => tuck()) };
}
const wait = (milliseconds = 0) => act(() => vi.advanceTimersByTimeAsync(milliseconds));
const button = (name: string) => screen.getByRole("button", { name }) as HTMLButtonElement;
const disabled = () => screen.getByRole("button", { name: "Open in Tandem" }).closest("fieldset")!.disabled;

describe("the notch", () => {
  it("stays out of sight with nothing to say", async () => {
    const { menu, tuck } = setup(nothing);
    // A click before the daemon has answered has nothing to put away.
    tuck();
    await wait(3000);
    expect(menu.notchShow).not.toHaveBeenCalled();
    expect(screen.queryByRole("article")).toBeNull();
  });

  it("comes out for a request, takes no click at once, and goes back when it is answered", async () => {
    const running = [{ sessionId: "s", projectId: "p", threadId: "t", title: "Trace", step: "waiting on you", startedAt: 1, waiting: true, task: { n: 2, total: 3 } }];
    const { menu, client, now } = setup({ ...nothing, needs: [need(), question], running });
    await wait();
    expect(menu.notchShow).toHaveBeenCalledWith(420, expect.any(Number));
    const card = screen.getByRole("article");
    expect(card.textContent).toContain("task 2 of 3");
    expect(card.textContent).toContain("git status");
    expect((card.closest(".notch-in") as HTMLElement).style.paddingTop).toBe("38px");
    expect(disabled()).toBe(true);
    await wait(500);
    expect(disabled()).toBe(false);
    fireEvent.click(button("Allow once"));
    expect(client.approve).toHaveBeenLastCalledWith("a", true);

    // Answered: the next request takes its place, with its own half second.
    now.home = { ...nothing, needs: [question] };
    await wait(3000);
    expect(screen.getByRole("article").textContent).toContain("Where should the test go?");
    // The notch has no keyboard.
    expect(screen.queryByRole("textbox")).toBeNull();
    expect(disabled()).toBe(true);
    await wait(500);
    fireEvent.click(button("Let it decide"));
    expect(client.answerAsk).toHaveBeenLastCalledWith("q", null);

    now.home = nothing;
    await wait(2500);
    expect(menu.notchHide).not.toHaveBeenCalled();
    expect(disabled()).toBe(true);
    await wait(200);
    expect(menu.notchHide).toHaveBeenCalled();
    expect(screen.queryByRole("article")).toBeNull();
  });

  const plan = need({ id: "b", at: 4, command: "", kind: "plan", title: "Coordinator wants to start 2 threads" });

  it("puts everything away at a click elsewhere, and only brings out what is new after it", async () => {
    const { menu, now, tuck } = setup({ ...nothing, needs: [need(), question] }, quiet, 0);
    await wait();
    expect((screen.getByRole("article").closest(".notch-in") as HTMLElement).className).toContain("rounded-[20px]");
    tuck();
    await wait(200);
    expect(menu.notchHide).toHaveBeenCalled();
    await wait(3000);
    expect(screen.queryByRole("article")).toBeNull();
    now.home = { ...nothing, needs: [need(), question, plan] };
    await wait(3000);
    expect(screen.getByRole("article").textContent).toContain("2 threads");
  });

  it("denies, or opens Tandem, on a request with no command to allow", async () => {
    const { menu, client } = setup({ ...nothing, needs: [plan] });
    await wait(500);
    expect(screen.queryByRole("button", { name: "Allow once" })).toBeNull();
    fireEvent.click(button("Deny"));
    expect(client.approve).toHaveBeenLastCalledWith("b", false);
    fireEvent.click(button("Open in Tandem"));
    expect(menu.open).toHaveBeenLastCalledWith({ sessionId: "s", projectId: "p", threadId: "t" });
    await wait(200);
    expect(menu.notchHide).toHaveBeenCalled();
  });

  it("says a quota again only after it had room in between", async () => {
    const { now } = setup(nothing, { ...quiet, windows: [low()] });
    await wait();
    expect(screen.getByRole("status")).toBeTruthy();
    // The reset time moving is not news.
    now.quota = { ...quiet, windows: [low({ resetsAt: Date.now() + 120_000 })] };
    // In two steps: the page draws between them, so the way out gets its own clock.
    await wait(4000);
    await wait(200);
    await wait(3000);
    expect(screen.queryByRole("status")).toBeNull();
    now.quota = { ...quiet, windows: [low({ used: 0.1, resetsAt: Date.now() + 120_000 })] };
    await wait(3000);
    now.quota = { ...quiet, windows: [low({ resetsAt: Date.now() + 120_000 })] };
    await wait(3000);
    expect(screen.getByRole("status")).toBeTruthy();
  });

  it("says a finished plan and a low quota for four seconds each", async () => {
    const { menu, now, tuck } = setup(nothing);
    await wait();
    now.home = { ...nothing, finished: [finished(Date.now())] };
    now.quota = { ...quiet, windows: [low()] };
    await wait(3000);
    expect(menu.notchShow).toHaveBeenLastCalledWith(320, expect.any(Number));
    expect(screen.getByRole("status").textContent).toBe("Plan finishedapp · 6 of 6 steps");
    await wait(4000);
    expect(screen.getByRole("status").textContent).toContain("Claude Code: 15% left");
    tuck();
    await wait(200);
    expect(screen.queryByRole("status")).toBeNull();
    // A tuck with nothing out changes nothing.
    tuck();
  });

  it("uses a banner where it cannot be seen", async () => {
    const { notify, menu } = setup({ ...nothing, needs: [need()] }, quiet, null);
    await wait();
    expect(notify).toHaveBeenCalledWith("Trace wants to run a command", "Outside the repo · app");
    await wait(200);
    expect(menu.notchHide).toHaveBeenCalled();
  });

  it("draws in the page where there is no panel to fill, as a browser has none", async () => {
    const { notify } = setup({ ...nothing, needs: [need()] }, quiet, false);
    await wait();
    expect((screen.getByRole("article").closest(".notch-in") as HTMLElement).style.paddingTop).toBe("0px");
    expect(notify).not.toHaveBeenCalled();
  });

  it("looks again for a daemon that moved, and says when an answer did not get there", async () => {
    const { client, reconnect } = setup({ ...nothing, needs: [need()] });
    await wait(500);
    client.approve.mockRejectedValueOnce(new Error("The daemon is away"));
    fireEvent.click(button("Allow once"));
    await wait();
    expect(screen.getByRole("alert").textContent).toBe("The daemon is away");
    client.home.mockRejectedValue(new Error("away"));
    reconnect.mockRejectedValueOnce(new Error("It could not be started"));
    await wait(3000);
    expect(reconnect).toHaveBeenCalled();
    expect(screen.getByRole("alert").textContent).toBe("It could not be started");
  });
});

describe("the notch's shell and settings", () => {
  it("asks the desktop app for the panel, and hears a click elsewhere", async () => {
    const invoke = vi.fn(async () => 38);
    let event: (value: { payload: unknown }) => void = () => {};
    const stop = vi.fn();
    const menu = menuShellFor(invoke, async (_name, heard) => ((event = heard), stop));
    await expect(menu.notchShow(420, 160)).resolves.toBe(38);
    expect(invoke).toHaveBeenLastCalledWith("notch_show", { width: 420, height: 160 });
    await menu.notchHide();
    expect(invoke).toHaveBeenLastCalledWith("notch_hide");
    const heard = vi.fn();
    const off = menu.tucked(heard);
    event({ payload: null });
    expect(heard).toHaveBeenCalled();
    off();
    await wait();
    expect(stop).toHaveBeenCalled();
  });

  it("is told in Settings what to come out for", () => {
    render(<General />);
    fireEvent.click(screen.getByRole("switch", { name: "A plan finishes" }));
    expect(alerts()).toEqual({ needs: true, plans: false, quota: true });
    localStorage.setItem("tandem.alerts", "not json");
    expect(alerts()).toEqual(all);
    localStorage.setItem("tandem.alerts", "null");
    expect(alerts()).toEqual(all);
  });
});
