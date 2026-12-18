// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Client } from "../src/api.ts";
import { shellFor } from "../src/connect.ts";
import { DaemonFailed, DaemonStatus } from "../src/Daemon.tsx";

const shell = () => ({
  reconnect: vi.fn(async () => {}),
  restart: vi.fn(async () => {}),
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
    const invoke = vi.fn(async (command: string) => ({ daemon_info: { port: 1, token: "a" }, daemon_restart: { port: 2, token: "b" }, daemon_log: "said" })[command]);
    const address = {};
    const helper = shellFor(invoke, address);
    await helper.reconnect();
    expect(address).toEqual({ port: 1, token: "a" });
    await helper.restart();
    expect(address).toEqual({ port: 2, token: "b" });
    expect(await helper.log()).toBe("said");
    await helper.openLog();
    expect(invoke).toHaveBeenLastCalledWith("daemon_open_log");
  });
});
