import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Modal, useDismiss } from "../src/parts.tsx";
import { typeAsTyped } from "../src/prefs.ts";

afterEach(cleanup);

function Popup() {
  const [open, setOpen] = useState(false);
  const box = useDismiss<HTMLDivElement>(open, () => setOpen(false));
  return (
    <>
      <p>elsewhere</p>
      <div ref={box}>
        <button type="button" onClick={() => setOpen(!open)}>
          menu
        </button>
        {open && <p>inside</p>}
      </div>
    </>
  );
}

describe("popups", () => {
  it("close on a press outside, not inside, and their own button still toggles them", async () => {
    const me = userEvent.setup();
    render(<Popup />);
    const button = screen.getByRole("button", { name: "menu" });
    await me.click(button);
    await me.click(screen.getByText("inside"));
    expect(screen.queryByText("inside")).not.toBeNull();
    await me.click(screen.getByText("elsewhere"));
    expect(screen.queryByText("inside")).toBeNull();
    await me.click(button);
    await me.click(button);
    expect(screen.queryByText("inside")).toBeNull();
  });
});

describe("form dialogs", () => {
  it("close on a press on the shade until something is typed", async () => {
    const me = userEvent.setup();
    const onClose = vi.fn();
    const { container } = render(
      <Modal onClose={onClose}>
        <form>
          <input aria-label="name" />
        </form>
      </Modal>,
    );
    const shade = container.firstElementChild!;
    await me.click(screen.getByRole("textbox"));
    expect(onClose).not.toHaveBeenCalled();
    await me.click(shade);
    expect(onClose).toHaveBeenCalledTimes(1);
    await me.type(screen.getByRole("textbox"), "x");
    await me.click(shade);
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});

describe("typing", () => {
  it("turns correction off on the box being typed in", async () => {
    const stop = typeAsTyped();
    render(<textarea aria-label="message" />);
    const box = screen.getByRole("textbox");
    await userEvent.setup().click(box);
    expect(["spellcheck", "autocorrect", "autocapitalize"].map((name) => box.getAttribute(name))).toEqual(["false", "off", "off"]);
    window.dispatchEvent(new FocusEvent("focusin"));
    document.dispatchEvent(new FocusEvent("focusin"));
    stop();
  });
});
