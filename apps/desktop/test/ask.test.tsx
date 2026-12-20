// @vitest-environment happy-dom
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Ask } from "../src/Ask.tsx";
import type { AskItem } from "../src/view.ts";

afterEach(() => cleanup());

const item = (change: Partial<AskItem> = {}): AskItem => ({ kind: "ask", seq: 1, at: 1_000, threadId: "t1", askId: "q1", question: "Mark the two failing tests?", escalated: true, answer: null, source: null, ...change });
const show = (change: Partial<AskItem>, running = true) => {
  const onAnswer = vi.fn();
  render(<Ask item={item(change)} who="Dirty-tree tests" running={running} onAnswer={onAnswer} />);
  return onAnswer;
};

describe("a thread's question", () => {
  it("is a card for the user only when the coordinator could not answer it", async () => {
    const onAnswer = show({});
    screen.getByRole("region", { name: "Dirty-tree tests asks you" });
    screen.getByText("Mark the two failing tests?");
    const me = userEvent.setup();
    // Nothing is sent empty.
    await me.click(screen.getByRole("button", { name: "Answer" }));
    expect(onAnswer).not.toHaveBeenCalled();
    await me.type(screen.getByRole("textbox", { name: "Your answer" }), "  Mark them.  ");
    await me.click(screen.getByRole("button", { name: "Answer" }));
    expect(onAnswer).toHaveBeenCalledWith("q1", "Mark them.");
    await me.click(screen.getByRole("button", { name: "Let the coordinator decide" }));
    expect(onAnswer).toHaveBeenCalledWith("q1", null);
  });

  it("is a line while the coordinator thinks, once answered, and when nobody is left to answer", () => {
    show({ escalated: false });
    screen.getByText(/Dirty-tree tests asked me: Mark the two failing tests\?/);
    screen.getByText(/^waiting · /);
    cleanup();
    show({ answer: "Mark them.", source: "you" });
    screen.getByText(/^answered · /);
    cleanup();
    show({ answer: "", source: "none" });
    screen.getByText(/^not answered · /);
    cleanup();
    show({}, false);
    screen.getByText(/^not answered · /);
    expect(screen.queryByRole("region")).toBeNull();
  });
});
