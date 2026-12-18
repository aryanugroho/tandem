// @vitest-environment happy-dom
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { General } from "../src/General.tsx";
import { type Found, updateMode, UpdatesProvider, type Updater, updaterFor } from "../src/Updates.tsx";

const found = (install: () => Promise<void> = async () => undefined): Found => ({ version: "0.2.0", install: vi.fn(install) });
const updater = (next: Found | null | Error = null): Updater & { check: ReturnType<typeof vi.fn>; relaunch: ReturnType<typeof vi.fn> } => ({
  check: vi.fn(async () => {
    if (next instanceof Error) throw next;
    return next;
  }),
  relaunch: vi.fn(async () => undefined),
});
const show = (shell: Updater) =>
  render(
    <UpdatesProvider updater={shell}>
      <General />
    </UpdatesProvider>,
  );

beforeEach(() => localStorage.clear());
afterEach(() => cleanup());

describe("updates", () => {
  it("fits the shell's plugins: nothing found, or a version that installs", async () => {
    const install = vi.fn(async () => undefined);
    const relaunch = vi.fn(async () => undefined);
    expect(await updaterFor(async () => null, relaunch).check()).toBeNull();
    const one = await updaterFor(async () => ({ version: "1.2.3", downloadAndInstall: install }), relaunch).check();
    expect(one?.version).toBe("1.2.3");
    await one?.install();
    expect(install).toHaveBeenCalledTimes(1);
    await updaterFor(async () => null, relaunch).relaunch();
    expect(relaunch).toHaveBeenCalledTimes(1);
  });

  it("installs by itself by default, and says when to restart", async () => {
    const next = found();
    const shell = updater(next);
    show(shell);
    await screen.findByText("Tandem 0.2.0 is ready. Restart to use it.");
    expect(next.install).toHaveBeenCalledTimes(1);
    expect(updateMode()).toBe("auto");
    await userEvent.setup().click(screen.getByRole("button", { name: "Restart" }));
    expect(shell.relaunch).toHaveBeenCalledTimes(1);
    expect(localStorage.getItem("tandem.updates.checked")).not.toBeNull();
  });

  it("asks first when told to, and Later hides the banner", async () => {
    localStorage.setItem("tandem.updates", "ask");
    const next = found();
    show(updater(next));
    await screen.findByText("Tandem 0.2.0 is available");
    expect(next.install).not.toHaveBeenCalled();
    const me = userEvent.setup();
    await me.click(screen.getByRole("button", { name: "Later" }));
    expect(screen.queryByRole("status")).toBeNull();
    // The settings row still says it.
    screen.getByText("Version 0.2.0 is available.");
    await me.click(screen.getByRole("button", { name: "Check" }));
    await me.click(await screen.findByRole("button", { name: "Install" }));
    await screen.findByText("Tandem 0.2.0 is ready. Restart to use it.");
  });

  it("shows the install while it runs and cannot be checked or dismissed then", async () => {
    localStorage.setItem("tandem.updates", "ask");
    let finish = () => {};
    show(updater(found(() => new Promise<void>((done) => (finish = done)))));
    await userEvent.setup().click(await screen.findByRole("button", { name: "Install" }));
    await screen.findByText("Installing Tandem 0.2.0…");
    expect((screen.getByRole("button", { name: "Check" }) as HTMLButtonElement).disabled).toBe(true);
    expect(screen.queryByRole("button", { name: "Later" })).toBeNull();
    finish();
    await screen.findByText("Tandem 0.2.0 is ready. Restart to use it.");
  });

  it("never checks on its own when told never, but checks when asked", async () => {
    localStorage.setItem("tandem.updates", "never");
    const shell = updater(null);
    show(shell);
    expect(shell.check).not.toHaveBeenCalled();
    await userEvent.setup().click(screen.getByRole("button", { name: "Check" }));
    await screen.findByText("You have the latest version.");
    expect(shell.check).toHaveBeenCalledTimes(1);
  });

  it("does not skip tomorrow after an offline start, and ignores a time in the future", async () => {
    const shell = updater(new Error("offline"));
    show(shell);
    await waitFor(() => expect(shell.check).toHaveBeenCalledTimes(1));
    expect(localStorage.getItem("tandem.updates.checked")).toBeNull();
    cleanup();
    localStorage.setItem("tandem.updates.checked", String(Date.now() + 10 * 86_400_000));
    show(shell);
    await waitFor(() => expect(shell.check).toHaveBeenCalledTimes(2));
  });

  it("looks again every hour it stays open, once a day has passed, and not while ready", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      const shell = updater(null);
      show(shell);
      await vi.waitFor(() => expect(shell.check).toHaveBeenCalledTimes(1));
      await vi.advanceTimersByTimeAsync(2 * 3_600_000);
      expect(shell.check).toHaveBeenCalledTimes(1);
      await vi.advanceTimersByTimeAsync(24 * 3_600_000);
      await vi.waitFor(() => expect(shell.check).toHaveBeenCalledTimes(2));
      cleanup();
      localStorage.clear();
      const ready = updater(found());
      show(ready);
      await screen.findByText("Tandem 0.2.0 is ready. Restart to use it.");
      expect((screen.getByRole("button", { name: "Check" }) as HTMLButtonElement).disabled).toBe(true);
      await vi.advanceTimersByTimeAsync(48 * 3_600_000);
      expect(ready.check).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it("checks once a day at most", async () => {
    localStorage.setItem("tandem.updates.checked", String(Date.now() - 3_600_000));
    const shell = updater(found());
    show(shell);
    expect(shell.check).not.toHaveBeenCalled();
    expect(screen.queryByRole("status")).toBeNull();
    cleanup();
    localStorage.setItem("tandem.updates.checked", String(Date.now() - 25 * 3_600_000));
    show(shell);
    await waitFor(() => expect(shell.check).toHaveBeenCalledTimes(1));
  });

  it("stays quiet when its own check fails, and says so when the user asked", async () => {
    const shell = updater(new Error("offline"));
    show(shell);
    await waitFor(() => expect(shell.check).toHaveBeenCalledTimes(1));
    expect(screen.queryByText(/Could not check/)).toBeNull();
    await userEvent.setup().click(screen.getByRole("button", { name: "Check" }));
    await screen.findByText("Could not check: offline");
  });

  it("says when a version fails to install or the restart fails", async () => {
    show(updater(found(async () => Promise.reject("bad signature"))));
    await screen.findByText("Could not install: bad signature");
    cleanup();
    localStorage.clear();
    const shell = updater(found());
    shell.relaunch.mockRejectedValueOnce(new Error("no restart"));
    show(shell);
    await userEvent.setup().click(await screen.findByRole("button", { name: "Restart" }));
    await screen.findByText("Could not restart: no restart");
  });

  it("keeps the choice, and reads a stored one back", async () => {
    show(updater(null));
    const choice = screen.getByRole("combobox", { name: "Updates" }) as HTMLSelectElement;
    expect(choice.value).toBe("auto");
    await userEvent.setup().selectOptions(choice, "never");
    expect(localStorage.getItem("tandem.updates")).toBe("never");
    expect(updateMode()).toBe("never");
    localStorage.setItem("tandem.updates", "garbage");
    expect(updateMode()).toBe("auto");
  });
});
