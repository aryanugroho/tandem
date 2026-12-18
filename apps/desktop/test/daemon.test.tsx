// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Client } from "../src/api.ts";
import { shellFor } from "../src/connect.ts";
import { DaemonFailed, DaemonStatus } from "../src/Daemon.tsx";

const shell = () => ({
  reconnect: vi.fn(async () => {}),
  restart: vi.fn(async () => {}),
  alive: vi.fn(async () => false),
  log: vi.fn(async () => "Error: listen EADDRINUSE"),
  openLog: vi.fn(async () => {}),
});
const daemon = () => {
  const health = vi.fn(async () => ({ ok: true as const }));
  return { health, client: { health } as unknown as Client };
};
const pass = (seconds: number) => act(() => vi.advanceTimersByTimeAsync(seconds * 1000));
const lost = () => screen.queryByText(/Lost the connection/);

beforeEach(() => void vi.useFakeTimers());
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("a daemon that stops answering", () => {
  it("is tried again, and says when it is back", async () => {
    const { health, client } = daemon();
    const helper = shell();
    const back = vi.fn();
    render(<DaemonStatus client={client} shell={helper} onBack={back} />);
    await pass(5);
    expect(lost()).toBeNull();

    health.mockRejectedValueOnce(new Error("Failed to fetch"));
    await pass(5);
    expect(lost()!.textContent).toContain("Reconnecting in 1 s");
    helper.reconnect.mockRejectedValueOnce(new Error("no daemon"));
    await pass(1);
    expect(screen.getByText(/Attempt 2 of 5/)).toBeTruthy();
    expect(lost()!.textContent).toContain("Reconnecting in 2 s");
    await pass(1);
    expect(lost()!.textContent).toContain("Reconnecting in 1 s");
    await pass(1);
    expect(screen.getByText("Back online")).toBeTruthy();
    expect(back).toHaveBeenCalledTimes(1);
    await pass(6);
    expect(screen.queryByText("Back online")).toBeNull();
  });

  it("can be tried at once, one try at a time, and the notice can be closed", async () => {
    const { health, client } = daemon();
    const helper = shell();
    render(<DaemonStatus client={client} shell={helper} onBack={() => {}} />);
    health.mockRejectedValueOnce(new Error("Failed to fetch"));
    await pass(5);
    let found!: () => void;
    helper.reconnect.mockReturnValueOnce(new Promise<void>((done) => (found = done)));
    fireEvent.click(screen.getByRole("button", { name: "Retry now" }));
    fireEvent.click(screen.getByRole("button", { name: "Retry now" }));
    await act(async () => found());
    expect(helper.reconnect).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole("button", { name: "Dismiss" }));
    expect(screen.queryByRole("status")).toBeNull();
  });

  it("gives up after five tries, shows why, and restarts on request", async () => {
    const { health, client } = daemon();
    const helper = shell();
    helper.reconnect.mockRejectedValue("the daemon stopped before it was ready");
    const back = vi.fn();
    render(<DaemonStatus client={client} shell={helper} onBack={back} />);
    health.mockRejectedValueOnce(new Error("Failed to fetch"));
    await pass(5);
    for (const seconds of [1, 2, 3, 5, 8]) for (let second = 0; second < seconds; second++) await pass(1);
    expect(screen.getByRole("alertdialog").textContent).toContain("the daemon stopped before it was ready");
    expect(screen.getByText("Error: listen EADDRINUSE")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Restart" }));
    await pass(0);
    expect(helper.restart).toHaveBeenCalled();
    expect(back).toHaveBeenCalled();
    expect(screen.getByText("Back online")).toBeTruthy();
  });

  it("does not call one that is running dead, and restarts it only when asked", async () => {
    const { health, client } = daemon();
    const helper = shell();
    helper.alive.mockResolvedValue(true);
    render(<DaemonStatus client={client} shell={helper} onBack={() => {}} />);
    health.mockRejectedValue(new Error("timed out"));
    await pass(5);
    for (const seconds of [1, 2, 3, 5, 8]) for (let second = 0; second < seconds; second++) await pass(1);
    expect(screen.getByText(/is not answering/).textContent).toContain("in 8 s");
    expect(screen.queryByRole("alertdialog")).toBeNull();
    expect(helper.restart).not.toHaveBeenCalled();

    helper.restart.mockRejectedValueOnce("would not stop");
    fireEvent.click(screen.getByRole("button", { name: "Restart" }));
    await pass(0);
    expect(screen.getByRole("alertdialog").textContent).toContain("would not stop");
    fireEvent.click(screen.getByRole("button", { name: "Restart" }));
    await pass(0);
    expect(screen.getByText("Back online")).toBeTruthy();
    // Silent again, with a shell that cannot say whether it runs: that counts as gone.
    helper.alive.mockRejectedValue(new Error("no shell"));
    await pass(6);
    await pass(5);
    for (const seconds of [1, 2, 3, 5, 8]) for (let second = 0; second < seconds; second++) await pass(1);
    expect(screen.getByRole("alertdialog")).toBeTruthy();
  });

  it("restarts a busy one from the banner", async () => {
    const { health, client } = daemon();
    const helper = shell();
    helper.alive.mockResolvedValue(true);
    render(<DaemonStatus client={client} shell={helper} onBack={() => {}} />);
    health.mockRejectedValue(new Error("timed out"));
    await pass(5);
    for (const seconds of [1, 2, 3, 5, 8]) for (let second = 0; second < seconds; second++) await pass(1);
    health.mockResolvedValue({ ok: true });
    fireEvent.click(screen.getByRole("button", { name: "Restart" }));
    fireEvent.click(screen.getByRole("button", { name: "Restart" }));
    await pass(0);
    expect(helper.restart).toHaveBeenCalledTimes(1);
    expect(screen.getByText("Back online")).toBeTruthy();
  });

  it("stops reviving one that keeps stopping", async () => {
    const { health, client } = daemon();
    render(<DaemonStatus client={client} shell={shell()} onBack={() => {}} />);
    for (let time = 0; time < 4; time++) {
      health.mockRejectedValueOnce(new Error("Failed to fetch"));
      await pass(5);
      await pass(1);
    }
    expect(screen.getByRole("alertdialog").textContent).toContain("keeps stopping");
  });

  it("ignores an answer that arrives after it moved on", async () => {
    const { health, client } = daemon();
    render(<DaemonStatus client={client} shell={shell()} onBack={() => {}} />);
    let late!: (cause: Error) => void;
    health.mockReturnValueOnce(new Promise((_, fail) => (late = fail)));
    health.mockRejectedValueOnce(new Error("Failed to fetch"));
    await pass(10);
    await pass(1);
    await act(async () => late(new Error("timed out")));
    expect(lost()).toBeNull();
    expect(screen.getByText("Back online")).toBeTruthy();
  });

  it("offers the log and the details, and keeps the reason when a restart fails", async () => {
    const helper = shell();
    helper.log.mockRejectedValueOnce(new Error("no log"));
    helper.restart.mockRejectedValueOnce("still no");
    const copy = vi.fn(async () => {});
    vi.spyOn(navigator.clipboard, "writeText").mockImplementation(copy);
    const restarted = vi.fn();
    render(<DaemonFailed error="it would not start" shell={helper} onRestarted={restarted} />);
    await pass(0);
    fireEvent.click(screen.getByRole("button", { name: "Copy diagnostics" }));
    expect(copy).toHaveBeenCalledWith("it would not start\n\n");
    fireEvent.click(screen.getByRole("button", { name: "Open logs" }));
    expect(helper.openLog).toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Restart" }));
    await pass(0);
    expect(screen.getByText("still no")).toBeTruthy();
    expect(restarted).not.toHaveBeenCalled();
    expect(screen.getByRole("button", { name: "Restart" }).hasAttribute("disabled")).toBe(false);
  });
});

describe("the desktop shell", () => {
  it("writes a new address where the client reads it", async () => {
    const invoke = vi.fn(async (command: string) => ({ daemon_info: { port: 1, token: "a" }, daemon_restart: { port: 2, token: "b" }, daemon_log: "said", daemon_alive: true })[command]);
    const address = {};
    const helper = shellFor(invoke, address);
    await helper.reconnect();
    expect(address).toEqual({ port: 1, token: "a" });
    await helper.restart();
    expect(address).toEqual({ port: 2, token: "b" });
    expect(await helper.log()).toBe("said");
    expect(await helper.alive()).toBe(true);
    await helper.openLog();
    expect(invoke).toHaveBeenLastCalledWith("daemon_open_log");
  });
});
