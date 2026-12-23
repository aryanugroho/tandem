import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { type ModeProps, ModePicker, nextMode } from "../src/Mode.tsx";

afterEach(cleanup);

describe("the permission mode button", () => {
  const open = async (props: Partial<ModeProps> = {}) => {
    const me = userEvent.setup();
    const onMode = vi.fn();
    render(<ModePicker mode="auto" usual="manual" onMode={onMode} {...props} />);
    await me.click(screen.getByRole("button", { name: /^Permission mode/ }));
    return { me, onMode };
  };
  const dialog = () => screen.queryByRole("dialog", { name: "Permission mode" });

  it("marks the mode in use, and closes on a pick, on Escape and on a second click", async () => {
    const { me, onMode } = await open();
    expect(screen.getByRole("button", { name: /^Auto/, pressed: true })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Settings" })).toBeNull();
    await me.click(screen.getByRole("button", { name: /^Manual/ }));
    expect(onMode).toHaveBeenCalledWith("manual");
    expect(dialog()).toBeNull();
    const button = screen.getByRole("button", { name: "Permission mode: Auto" });
    await me.click(button);
    await me.keyboard("{Escape}");
    expect(dialog()).toBeNull();
    await me.click(button);
    await me.click(button);
    expect(dialog()).toBeNull();
  });

  it("says what Bypass does before it is turned on, and not again while it is on", async () => {
    const { me, onMode } = await open();
    await me.click(screen.getByRole("button", { name: /^Bypass permissions/ }));
    expect(screen.getByText(/^This chat and its threads will write, run commands and use the network/)).toBeTruthy();
    await me.click(screen.getByRole("button", { name: "Cancel" }));
    expect(onMode).not.toHaveBeenCalled();
    await me.click(screen.getByRole("button", { name: /^Bypass permissions/ }));
    await me.click(screen.getByRole("button", { name: "Turn on" }));
    expect(onMode).toHaveBeenCalledWith("bypass");
    cleanup();
    const on = await open({ mode: "bypass" });
    expect(screen.getByRole("button", { name: "Permission mode: Bypass permissions" }).textContent).toBe("Bypass");
    await on.me.click(screen.getByRole("button", { name: /^Bypass permissions/ }));
    expect(on.onMode).toHaveBeenCalledWith("bypass");
  });

  it("lets a thread follow its chat", async () => {
    const onFollow = vi.fn();
    const { me } = await open({ thread: { own: false, onFollow } });
    expect(screen.getByRole("button", { name: /^Same as the chat/, pressed: true })).toBeTruthy();
    expect(screen.getByRole("button", { name: /^Auto/, pressed: false })).toBeTruthy();
    expect(screen.queryByText(/to switch/)).toBeNull();
    await me.click(screen.getByRole("button", { name: /^Bypass permissions/ }));
    expect(screen.getByText(/^This thread will write/)).toBeTruthy();
    cleanup();
    const own = await open({ thread: { own: true, onFollow } });
    await own.me.click(screen.getByRole("button", { name: /^Same as the chat/ }));
    expect(onFollow).toHaveBeenCalledOnce();
  });

  it("goes between the modes that ask with the keyboard, never into Bypass", () => {
    expect([nextMode("manual"), nextMode("auto"), nextMode("bypass")]).toEqual(["auto", "manual", "manual"]);
  });
});
