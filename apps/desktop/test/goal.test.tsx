// @vitest-environment happy-dom
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { GoalState } from "@tandem/core";
import { afterEach, describe, expect, it, vi } from "vitest";
import { GoalCard, GoalStrip, goalProgress } from "../src/Goal.tsx";

afterEach(() => cleanup());

const goal = (over: Partial<GoalState> = {}): GoalState => ({
  goalId: "g",
  text: "it works",
  planId: undefined,
  checks: [{ kind: "claim", text: "it works" }, { kind: "command", argv: ["pnpm", "test"] }],
  results: null,
  accepted: false,
  ...over,
});
const pass = { passed: true, note: "fine" };
const fail = { passed: false, note: "exit code 1" };

describe("goal progress and card", () => {
  it("says how far a goal is in each state", () => {
    expect(goalProgress(goal())).toBe("not checked yet");
    expect(goalProgress(goal({ results: [pass, fail] }))).toBe("1 of 2 checks");
    expect(goalProgress(goal({ results: [pass, pass] }))).toBe("met");
    expect(goalProgress(goal({ results: [pass, fail], accepted: true }))).toBe("accepted as unmet");
  });

  it("offers a check only while the goal is open", async () => {
    const onCheck = vi.fn();
    const { rerender } = render(<GoalStrip goal={goal()} busy={false} onCheck={onCheck} />);
    await userEvent.setup().click(screen.getByRole("button", { name: "Check now" }));
    expect(onCheck).toHaveBeenCalledWith("g");
    rerender(<GoalStrip goal={goal()} busy onCheck={onCheck} />);
    expect((screen.getByRole("button", { name: "Check now" }) as HTMLButtonElement).disabled).toBe(true);
    rerender(<GoalStrip goal={goal({ results: [pass, pass] })} busy={false} onCheck={onCheck} />);
    expect(screen.queryByRole("button", { name: "Check now" })).toBeNull();
    expect(screen.getByText("met")).toBeTruthy();
  });

  it("lists each check with what it said, and the two ways on", async () => {
    const onKeepGoing = vi.fn();
    const onAccept = vi.fn();
    const open = goal({ results: [pass, fail] });
    render(<GoalCard goal={open} onKeepGoing={onKeepGoing} onAccept={onAccept} />);
    expect(screen.getByText("exit code 1")).toBeTruthy();
    expect(screen.getByText("fine")).toBeTruthy();
    const me = userEvent.setup();
    await me.click(screen.getByRole("button", { name: "Keep going" }));
    await me.click(screen.getByRole("button", { name: "Accept as unmet" }));
    expect(onKeepGoing).toHaveBeenCalledWith(open);
    expect(onAccept).toHaveBeenCalledWith("g");
  });
});
