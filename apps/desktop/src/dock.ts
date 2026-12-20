import type { Answer } from "@tandem/core";
import type { View } from "./view.ts";

/** What a pick sends. The dock only collects these; the callers that already exist answer them. */
export type Value = { type: "approval"; id: string; answer: Answer } | { type: "ask"; id: string; text: string | null } | { type: "plan"; id: string; approved: boolean };
export type Need = {
  id: string;
  kind: "approval" | "ask" | "plan";
  who: string;
  title: string;
  /** What exactly is asked: the command, the question, the threads. Untrusted text; shown as text only. */
  detail: string;
  /** Pick by number. */
  options: { label: string; value: Value }[];
  /** An ask also takes the user's own words. */
  freeText?: { id: string };
};

const media = new Set(["generate_images", "generate_voice", "trim_video"]);

/** Everything that waits for the user in this conversation, oldest first. Nothing that was answered, or has no one left to ask. */
export function needsOf(view: View, live: boolean, speaker: string): Need[] {
  if (!live) return [];
  const needs: Need[] = [];
  for (const item of view.items) {
    if (item.kind === "approval" && item.answer === null) {
      const options: Need["options"] = [{ label: "Allow once", value: { type: "approval", id: item.approvalId, answer: "once" } }];
      if (item.tool !== "remember" && !media.has(item.tool)) options.push({ label: "Allow for this plan", value: { type: "approval", id: item.approvalId, answer: "turn" } });
      if (item.remember) options.push({ label: `Always for ${item.path.split(" · ")[0]}`, value: { type: "approval", id: item.approvalId, answer: "always" } });
      options.push({ label: "Deny", value: { type: "approval", id: item.approvalId, answer: "deny" } });
      const who = item.threadId ? view.threads.get(item.threadId)!.title : speaker;
      // PR autofix: the commits are the whole decision, so they are all there is to answer with.
      const push = item.tool === "git push";
      needs.push({
        id: item.approvalId,
        kind: "approval",
        who,
        title: push ? item.reason : item.tool === "run_command" ? `${who} wants to run a command` : `${who} wants to change ${item.path}`,
        detail: item.preview,
        options: push ? [{ label: "Push", value: { type: "approval", id: item.approvalId, answer: "once" } }, { label: "Don't push", value: { type: "approval", id: item.approvalId, answer: "deny" } }] : options,
      });
    } else if (item.kind === "verify-ask" && item.approved === null) {
      needs.push({
        id: item.verifyId,
        kind: "approval",
        who: "Verifier",
        title: `Check “${item.title}” on ${item.family}?`,
        detail: `Only ${item.family} is connected, so the check runs on the same model family as the thread and may miss the same bugs.`,
        options: [
          { label: `Check on ${item.family} anyway`, value: { type: "approval", id: item.verifyId, answer: "once" } },
          { label: "Wait and connect another provider", value: { type: "approval", id: item.verifyId, answer: "deny" } },
        ],
      });
    } else if (item.kind === "ask" && item.escalated && item.answer === null && view.threads.get(item.threadId)!.status === "running") {
      const who = view.threads.get(item.threadId)!.title;
      needs.push({ id: item.askId, kind: "ask", who, title: `${who} asks you`, detail: item.question, options: [{ label: "Let the coordinator decide", value: { type: "ask", id: item.askId, text: null } }], freeText: { id: item.askId } });
    } else if (item.kind === "plan" && item.approved === null) {
      const many = item.tasks.length === 1 ? "thread" : `${item.tasks.length} threads`;
      needs.push({
        id: item.planId,
        kind: "plan",
        who: speaker,
        title: `Start ${many}?`,
        detail: item.tasks.map((task) => `${task.edits ? "edits" : "reads"} · ${task.title}`).join("\n"),
        options: [
          { label: "Approve plan", value: { type: "plan", id: item.planId, approved: true } },
          { label: "Reject", value: { type: "plan", id: item.planId, approved: false } },
        ],
      });
    }
  }
  return needs;
}
