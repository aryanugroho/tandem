import type { Answer } from "@tandem/core";
import { Ban, CircleAlert, CornerDownRight, ShieldCheck } from "@wonderblok/icons/react";
import { type ReactNode, useState } from "react";
import { type ApprovalItem, clock, tilde } from "./view.ts";

type Props = {
  item: ApprovalItem;
  /** The thread that asks, or the coordinator. */
  who: string;
  running: boolean;
  onAnswer(id: string, answer: Answer): void;
  /** The project a rule would be saved in. */
  project: string | undefined;
  onSaveRule(id: string): Promise<boolean>;
  /** In the step it is about, which already says what was asked, or a line between the steps. */
  place?: "step" | "line" | undefined;
};

const outcomes = { once: "Allowed", turn: "Allowed for this plan", always: "Allowed for good", deny: "Denied" };

const outcomeOf = ({ answer, chat }: ApprovalItem) => (!answer ? "Not answered" : chat && answer === "turn" ? "Allowed in this chat" : outcomes[answer]);

/** What the user answered about a step, in few words. */
export function Answered({ approval, children }: { approval: ApprovalItem; children?: ReactNode }) {
  const Sign = approval.answer === "deny" ? Ban : ShieldCheck;
  return (
    <p className="flex items-center gap-space-1 text-ui-meta text-ink-2">
      {approval.answer && <Sign size={14} className="shrink-0" aria-hidden="true" />}
      {outcomeOf(approval)}
      {children}
    </p>
  );
}

export function Approval({ item, who, running, onAnswer, project, onSaveRule, place }: Props) {
  const [saved, setSaved] = useState(false);
  const command = item.tool === "run_command";
  const memory = item.tool === "remember";
  const agent = item.tool === "agent";
  const mcp = item.tool === "mcp";
  const push = item.tool === "git push";
  const media = new Set(["generate_images", "generate_voice", "trim_video"]);
  const pictures = media.has(item.tool);
  const action = command
    ? "run a command in"
    : memory
      ? "save this to memory in"
      : agent
        ? "use my own tools on"
        : push
          ? "push commits to"
          : mcp
          ? "call"
          : pictures
            ? item.tool === "generate_voice"
              ? "record speech with"
              : item.tool === "trim_video"
                ? "trim a video with"
                : "make pictures with"
            : item.tool === "write_file"
            ? "write"
            : "edit";
  if (item.answer || !running) {
    const forGood = item.argv && project && item.answer && item.answer !== "deny" && (
      <button type="button" disabled={saved} onClick={() => void onSaveRule(item.approvalId).then(setSaved)} className={`h-[24px] ${saved ? "" : "font-semibold text-ink"}`}>
        {saved ? `Saved for ${project}` : `Always allow in ${project}`}
      </button>
    );
    if (place === "step") {
      return (
        <Answered approval={item}>
          {forGood && <span className="ml-space-2">{forGood}</span>}
        </Answered>
      );
    }
    return (
      <p className={`flex flex-wrap items-center gap-space-2 text-ui-meta text-ink-2 ${place ? "min-h-[32px]" : "pl-[22px]"}`}>
        <span className="min-w-0 break-words">
          {outcomeOf(item)}: {command ? `run ${item.preview}` : `${action} ${tilde(item.path)}`}
        </span>
        {forGood}
      </p>
    );
  }
  return (
    <section aria-label={`${who} needs you`} className={`flex flex-col gap-space-2 ${place ? "" : "rounded-radius-ml border border-line bg-surface p-space-3 text-ui-body"}`}>
      {!place && (
        <div className="flex items-center gap-space-2">
          <CircleAlert size={14} className="text-warn" aria-hidden="true" />
          <h2 className="text-ui-strong">{who} needs you</h2>
          <p className="text-ui-meta text-ink-2">· {clock(item.at)}</p>
        </div>
      )}
      <p className={`break-words ${place ? "order-1" : ""}`}>
        I want to {action} {tilde(item.path)}. Allow it?
      </p>
      <pre className={`selectable overflow-auto font-mono whitespace-pre-wrap ${place ? "text-ui-code text-ink-2" : "rounded-radius-md border border-line bg-surface p-space-3 text-ui-small"} ${memory || agent || mcp || pictures ? "" : "max-h-[160px]"}`}>
        {item.preview}
      </pre>
      <p className={`flex items-center gap-space-1 text-ui-meta text-ink-2 ${place ? "order-2" : ""}`}>
        <CornerDownRight size={12} aria-hidden="true" />
        {pictures ? "Every media request asks first" : "Your safety rules ask first"}: {item.reason}.
      </p>
      {item.remember && (
        <p className={`text-ui-meta text-ink-2 ${place ? "order-2" : ""}`}>
          "Always" stops asking for every tool of this server in {project}, writes too, until you revoke it in saved rules.
        </p>
      )}
      <div className={`flex items-center gap-space-2 ${place ? "order-3" : ""}`}>
        <button type="button" onClick={() => onAnswer(item.approvalId, "once")} className="h-[28px] rounded-radius-md bg-primary px-space-3 text-ui-strong text-on-primary">
          {push ? "Push" : "Allow once"}
        </button>
        {/* Every memory is asked about on its own; a push is asked about every time. */}
        {!memory && !pictures && !push && (
          <button type="button" onClick={() => onAnswer(item.approvalId, "turn")} className="h-[28px] rounded-radius-md border border-line bg-surface px-space-3">
            {item.chat ? "Allow in this chat" : "Allow for this plan"}
          </button>
        )}
        {item.remember && (
          <button type="button" onClick={() => onAnswer(item.approvalId, "always")} className="h-[28px] rounded-radius-md border border-line bg-surface px-space-3">
            Always for {item.path.split(" · ")[0]}
          </button>
        )}
        <button type="button" onClick={() => onAnswer(item.approvalId, "deny")} className="h-[28px] rounded-radius-md border border-line bg-surface px-space-3 text-danger">
          {push ? "Don't push" : "Deny"}
        </button>
      </div>
    </section>
  );
}
