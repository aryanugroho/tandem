// @vitest-environment happy-dom
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { AgentEvent } from "@tandem/core";
import type { StoredEvent } from "@tandem/store";
import { afterEach, describe, expect, it, vi } from "vitest";
import { needsOf } from "../src/dock.ts";
import { VerifierAsk, VerifierCard } from "../src/Verifier.tsx";
import { deriveView } from "../src/view.ts";

afterEach(() => cleanup());

const log = (...events: AgentEvent[]): StoredEvent[] => events.map((event, index) => ({ seq: index + 1, sessionId: "s", at: 1_000 + index, threadId: null, event }));
const ask: AgentEvent = { type: "verify-ask", verifyId: "v1", title: "Fix restore", family: "anthropic" };

describe("the Verifier in the conversation", () => {
  it("waits for a yes or no, and records what the user said", () => {
    const waiting = deriveView(log(ask), true);
    expect(waiting.items[0]).toMatchObject({ kind: "verify-ask", approved: null });
    expect(deriveView(log(ask, { type: "verify-answer", verifyId: "v1", approved: false }), true).items[0]).toMatchObject({ approved: false });
    // An answer to something else is not this one.
    expect(deriveView(log(ask, { type: "verify-answer", verifyId: "other", approved: true }), true).items[0]).toMatchObject({ approved: null });
    expect(deriveView(log({ type: "verify-answer", verifyId: "none", approved: true }), true).items).toEqual([]);
  });

  it("is a need in the dock until answered, with the same two choices as the card", () => {
    const [need] = needsOf(deriveView(log(ask), true), true, "Coordinator");
    expect(need).toMatchObject({ kind: "approval", who: "Verifier", title: "Check “Fix restore” on anthropic?" });
    expect(need!.options.map((option) => [option.label, option.value])).toEqual([
      ["Check on anthropic anyway", { type: "approval", id: "v1", answer: "once" }],
      ["Wait and connect another provider", { type: "approval", id: "v1", answer: "deny" }],
    ]);
    expect(needsOf(deriveView(log(ask, { type: "verify-answer", verifyId: "v1", approved: true }), true), true, "Coordinator")).toEqual([]);
  });

  it("derives the card of a finished check", () => {
    const view = deriveView(log({ type: "verify", verifyId: "v2", threadId: "t9", title: "Fix restore", agent: "Codex", same: false, findings: [] }), false);
    expect(view.items[0]).toMatchObject({ kind: "verify", threadId: "t9", same: false, findings: [] });
  });
});

describe("the Verifier cards", () => {
  it("offers the two ways on while it waits, and only reports once it was answered or nobody is there", async () => {
    const onAnswer = vi.fn();
    const me = userEvent.setup();
    const { rerender } = render(<VerifierAsk title="Fix restore" family="anthropic" approved={null} live onAnswer={onAnswer} />);
    expect(screen.getByText("Verifier · waiting for you")).toBeTruthy();
    await me.click(screen.getByRole("button", { name: "Check on anthropic anyway" }));
    await me.click(screen.getByRole("button", { name: "Wait and connect another provider" }));
    expect(onAnswer.mock.calls).toEqual([["once"], ["deny"]]);
    rerender(<VerifierAsk title="Fix restore" family="anthropic" approved onAnswer={onAnswer} live />);
    expect(screen.getByText("Checked on anthropic")).toBeTruthy();
    rerender(<VerifierAsk title="Fix restore" family="anthropic" approved={false} onAnswer={onAnswer} live />);
    expect(screen.getByText("Waiting for another provider")).toBeTruthy();
    rerender(<VerifierAsk title="Fix restore" family="anthropic" approved={null} onAnswer={onAnswer} live={false} />);
    expect(screen.getByText("Not answered")).toBeTruthy();
  });

  it("lists each finding as text, says when there are none, and when there was no verdict", async () => {
    const open = vi.fn();
    const found = [{ title: "Files are overwritten", where: "restore.ts:42", detail: "<b>copyFile</b> replaces it" }, { title: "Second", where: "", detail: "d" }];
    const { rerender } = render(<VerifierCard title="Fix restore" agent="Codex" same={false} findings={found} onOpenThread={open} />);
    expect(screen.getByText("Different family")).toBeTruthy();
    expect(screen.getByText("<b>copyFile</b> replaces it")).toBeTruthy();
    expect(screen.getByText("· restore.ts:42")).toBeTruthy();
    await userEvent.setup().click(screen.getByRole("button", { name: "Open the verifier thread" }));
    expect(open).toHaveBeenCalled();
    rerender(<VerifierCard title="Fix restore" agent="Codex" same findings={[]} onOpenThread={open} />);
    expect(screen.getByText("Same family")).toBeTruthy();
    expect(screen.getByText("No findings.")).toBeTruthy();
    rerender(<VerifierCard title="Fix restore" agent="Codex" same findings={null} onOpenThread={open} />);
    expect(screen.getByText(/no verdict/)).toBeTruthy();
  });
});
