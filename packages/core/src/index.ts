import type { FixKind, FixState } from "./autofix.ts";
import type { GoalCheck, GoalResult } from "./goal.ts";
import type { Finding } from "./verify.ts";
import type { HatName } from "./watch.ts";
export type FileTouch = { path: string; access: "read" | "write" };

export type ToolCall = { id: string; name: string; input: unknown };

/** Provider-neutral history, so a conversation can continue on another model. */
export type Message =
  | { role: "user"; text: string }
  | { role: "assistant"; text: string; toolCalls: ToolCall[] }
  | { role: "tool"; callId: string; name: string; output: string; isError: boolean };

export type ToolSpec = { name: string; description: string; parameters: Record<string, unknown> };

/** `cost` is in US dollars, absent where the price of the model is not known. */
export type Usage = { inputTokens: number; outputTokens: number; cost?: number };

export type ModelEvent =
  | { type: "text"; text: string }
  | { type: "tool-call"; call: ToolCall }
  | ({ type: "usage" } & Usage);

export type ModelRequest = { system: string; messages: Message[]; tools: ToolSpec[]; signal: AbortSignal };

export interface ModelProvider {
  stream(request: ModelRequest): AsyncIterable<ModelEvent>;
}

export type Tool = ToolSpec & { run(input: unknown, signal: AbortSignal): Promise<string> };

/** `edits` lets the thread change files. `servers` are the MCP servers its task needs. */
/** `on` names who it is routed to, when that is not the coordinator's model. */
export type PlanTask = { title: string; brief: string; edits?: boolean; servers?: string[]; on?: string; tasks?: ThreadTask[] };
/**
 * What the plan card says beyond the threads. A share of a plan window is `estimated` only when Tandem has a basis for it and
 * `unknown` otherwise; nothing is made up, and dollars are shown only for keys that are billed per use.
 */
export type PlanCard = {
  /** What the user said they want, while a goal is open. */
  goal?: string;
  /** How many threads run at once. */
  concurrency: number;
  /** A Verifier checks changes after the threads end. */
  verifier: boolean;
  /** The windows of the outside agents the plan uses, as last read, and what this plan adds to them. */
  quota: { agent: string; kind: string; used: number | null; resetsAt: number | null; share: "estimated" | "unknown"; percent?: number }[];
};
/**
 * One piece of a thread's own work. Its role follows `edits`: false is a researcher that only reads, true an executor.
 * `after` names earlier tasks of the same thread, counted from 1. Tasks run in the order given; one that fails stops the thread.
 */
export type ThreadTask = { title: string; brief?: string; edits?: boolean; after?: number[] };
/** How many tasks one thread may hold. `maxTasksPerPlan` is about threads. */
export const maxTasksPerThread = 8;
export type TaskStatus = "completed" | "failed" | "cancelled" | "skipped";

/** `turn` also allows later changes to the same file until the run ends. */
export type Answer = "once" | "turn" | "always" | "deny";

/** The checkout a thread made its changes in. */
export type ThreadWorktree = { path: string; branch: string; commit: string };

/** A file the user attached to a message. It is kept by the daemon; the id is all the UI needs. */
export type Attachment = { id: string; name: string; mime: string; size: number };
export const maxAttachmentBytes = 10 * 1024 * 1024;
export const maxAttachmentsPerMessage = 8;
/** What can be attached: images, PDFs and plain text. Each has the extensions its file may carry. */
export const attachmentTypes: readonly { mime: string; extensions: readonly string[] }[] = [
  { mime: "image/png", extensions: ["png"] },
  { mime: "image/jpeg", extensions: ["jpg", "jpeg"] },
  { mime: "image/gif", extensions: ["gif"] },
  { mime: "image/webp", extensions: ["webp"] },
  { mime: "application/pdf", extensions: ["pdf"] },
  { mime: "text/plain", extensions: ["txt", "log"] },
  { mime: "text/markdown", extensions: ["md"] },
  { mime: "text/csv", extensions: ["csv"] },
  { mime: "application/json", extensions: ["json"] },
];

/** Days that pictures, recordings and clips stay in storage before they are removed; 0 is for ever. */
export const mediaKeepDays = [0, 30, 90, 365] as const;
export const mediaKinds = ["image", "voice", "video"] as const;
export type MediaKind = (typeof mediaKinds)[number];
/** One file Tandem made, kept in storage and shown by id. */
export type MediaItem = { id: string; name: string; mime: string; size: number };
/** What a media request made: the words it was given, what made it, and what it cost in US dollars. */
export type MediaSet = { kind: MediaKind; prompt: string; model: string; size: string; costUsd: number; items: MediaItem[]; /** Who speaks, for a recording. */ voice?: string };

export type AgentEvent =
  | { type: "user"; text: string; /** The job a watch's bot was on, when a card sent it. */ hat?: HatName; attachments?: Attachment[] }
  | { type: "context"; files: string[] }
  /** Older messages were replaced by a summary in what the model sees. */
  | { type: "compacted"; count: number; tokensBefore: number; tokensAfter: number; summary: string }
  | { type: "plan"; planId: string; tasks: PlanTask[]; card?: PlanCard }
  | { type: "plan-answer"; planId: string; approved: boolean }
  /** What the work is for, checked when it ends. `planId`: the plan whose threads it waits for; without one it is the conversation's. */
  | { type: "goal"; goalId: string; text: string; checks: GoalCheck[]; planId?: string }
  /** The outcome of every check, in order; each check run replaces the one before. */
  | { type: "goal-check"; goalId: string; results: GoalResult[] }
  /** The user takes the goal as unmet and lets the run end. */
  | { type: "goal-answer"; goalId: string }
  /** No connected agent is of another family than the one that did the work: the user decides whether the same family checks it. */
  | { type: "verify-ask"; verifyId: string; title: string; family: string }
  | { type: "verify-answer"; verifyId: string; approved: boolean }
  /** What a Verifier said of a thread's change. `findings` is null when it gave no verdict. */
  | { type: "verify"; verifyId: string; threadId: string; title: string; agent: string; same: boolean; findings: Finding[] | null }
  /** What PR autofix did with one thing to fix on a pull request. */
  | { type: "autofix"; key: string; pr: number; kind: FixKind; title: string; state: FixState; note: string; commits: string[] }
  /** An action the policy will not take on its own; the run waits for the user. */
  | { type: "approval"; approvalId: string; tool: string; path: string; reason: string; preview: string; argv?: string[]; /** An outside agent's shell command. It can be allowed once, never saved as a rule, which takes `argv`. */ command?: string; /** `always` can be answered: the server gets a saved rule. */ remember?: boolean; /** `turn` covers this tool, whatever it is given, for the rest of the chat. */ chat?: true }
  /** `revision` is the project's state when it was answered; a rule saved from it goes stale after that. */
  | { type: "approval-answer"; approvalId: string; answer: Answer; revision?: number }
  /** A file was changed. The checkpoint id undoes everything one user message changed. */
  | { type: "changed"; checkpoint: number; path: string }
  | { type: "undone"; checkpoint: number; restored: string[]; kept: string[] }
  | { type: "redone"; checkpoint: number; restored: string[] }
  | { type: "thread-start"; title: string; brief: string; edits?: boolean; servers?: string[]; tasks?: ThreadTask[]; worktree?: ThreadWorktree; inPlace?: string; runtime?: string; /** The model it was routed to, when not the coordinator's. */ model?: string; /** Who stopped, and in which thread, when this one takes over. */ from?: string; fromThread?: string }
  | { type: "worktree-removed"; branchKept: boolean }
  /** For a thread with its own checkout: the commit made of its changes, or why there is none. */
  /** Task `n` (from 1) of the thread begins, or ends; the ones after a failure end as skipped without beginning. */
  /** The threads of a plan ended in the background and their reports were handed to the coordinator. */
  | { type: "reports"; planId: string }
  | { type: "task-added"; n: number; title: string; brief: string; edits: boolean }
  /** A thread asks the coordinator. The question is the thread's, already redacted. */
  | { type: "thread-ask"; askId: string; question: string }
  /** The coordinator could not answer it, so the user is asked. */
  | { type: "thread-escalate"; askId: string }
  /** However the wait ended. `none`: nobody answered (stopped, cancelled, daemon stopping). */
  | { type: "thread-answer"; askId: string; answer: string; source: "coordinator" | "you" | "none"; waitedMs: number }
  /** The coordinator passes the user's words to a running thread. `landed` once the thread has taken them in (or turned them into a task). */
  | { type: "thread-steer"; steerId: string; text: string; landed: boolean }
  /** The user asked a running thread to pause after its current step (`requested`), it did (`paused`), or it goes on (`resumed`). */
  | { type: "thread-pause"; state: "requested" | "paused" | "resumed" }
  /** The coordinator passed what one thread found to another. Shown in the conversation, not in either thread. */
  | { type: "finding"; from: string; to: string; text: string }
  /** A thread leaves a note; the coordinator reads it in the thread's report. */
  | { type: "thread-note"; text: string }
  | { type: "task-start"; n: number }
  | { type: "task-end"; n: number; status: TaskStatus }
  | { type: "thread-end"; status: "completed" | "failed" | "cancelled" | "held"; commit?: string; uncommitted?: string }
  /** The same brief done by more than one, side by side. */
  | { type: "comparison"; title: string; variants: Variant[] }
  | { type: "text"; text: string }
  /** Pictures, a recording or a clip the coordinator made, shown where it was asked for. */
  | { type: "media"; set: MediaSet }
  /** `kind` is what an outside agent says the step does: "read", "edit", "execute" and so on. */
  | { type: "tool-start"; call: ToolCall; kind?: string }
  /** `output` is kept for commands and MCP tools, whose result the app shows. */
  /** `files` is what an outside agent says the step read or wrote; Tandem's own tools say it in their input. */
  /** `input` and `kind` are here when an outside agent said them, or changed them, after the step had started. */
  | { type: "tool-end"; callId: string; name: string; isError: boolean; durationMs: number; output?: string; files?: FileTouch[]; input?: unknown; kind?: string }
  | { type: "quota"; agent: string; windows: QuotaWindow[] }
  /** Tokens an outside agent says are in its context window, and the window's size. No event means it has not said. */
  | { type: "context-use"; agent: string; used: number; size: number }
  | ({ type: "usage" } & Usage)
  | { type: "done"; text: string }
  | { type: "cancelled" }
  | { type: "failed"; reason: string; quota?: string };

/** One side of a comparison. Everything here is measured except `summary`, which the thread wrote. */
export type Variant = {
  threadId: string;
  name: string;
  status: "completed" | "failed" | "cancelled" | "held";
  summary: string;
  ms: number;
  /** In US dollars; absent where the cost is not known. */
  cost?: number;
  /** For a thread that committed its changes. */
  diff?: { added: number; removed: number; files: number; snippet: string };
  branch?: string;
};

/** One part of a file's diff. Each line starts with " ", "-" or "+". */
export type Hunk = { oldStart: number; newStart: number; lines: string[] };

/** What one checkpoint did to one file. */
export type CheckpointFile = {
  path: string;
  added: number;
  removed: number;
  created: boolean;
  undone: boolean;
  /** When the file was changed again after Tandem wrote it, the time it was last saved. */
  changedSince: number | null;
  hunks: Hunk[];
};

/** `safe` touches nothing when any file was changed again since; `keep` skips those; `discard` overwrites them. */
export type UndoMode = "safe" | "keep" | "discard";

/** The reply languages a project can ask for. None means "answer in the language of the message". */
export const replyLanguages = ["English", "Bahasa Indonesia", "Bahasa Indonesia, casual"] as const;

export type ProjectSettings = {
  language: (typeof replyLanguages)[number] | null;
  /** Writing threads get their own git worktree. */
  worktrees: boolean;
  /** PR autofix: off unless the user turned it on for this project. */
  autofix?: boolean;
  /** Files and folders you pinned: read into every chat, or named so they are read when a task needs them. */
  context: { path: string; mode: "always" | "relevant" }[];
};


/** The app's coordinator settings. */
export type AgentSettings = {
  /** Off: threads start without waiting for a yes to the plan. */
  showPlan: boolean;
  /** How many threads that only read run together. */
  threads: number;
  /** The coordinator's model, as "provider:id". */
  model?: string;
  /** An outside agent, by id, that is the coordinator instead of a model. Absent: the model, or the first agent found when no model has a key. */
  coordinator?: string;
  /** Who gets a thread when the message did not choose: by whether it edits. */
  routing?: Partial<Record<TaskKind, Route>>;
  /** On: a thread that changed files is checked by a Verifier, on another model family when one is connected. */
  verify?: boolean;
  /** Off: a route's second choice is left unused when the first is out of its plan window. */
  useFallback?: boolean;
  /** The model the coordinator runs on when it is an outside agent, from what the agent itself offers. Absent: the agent's own default. */
  coordinatorModel?: string;
  /** What makes pictures, speech and clips. Absent: the recommended one. */
  media?: MediaChoices;
};
export type MediaChoices = { image?: string; voice?: string; video?: "720p" | "1080p" };
/** What is recommended for each kind of media; used while the user has chosen nothing. */
export const recommendedMedia = { image: "gpt-image-2.6-flare", voice: "eleven_multilingual_v2", video: "1080p" } as const;
export type TaskKind = "code" | "research";
/** An outside agent's name or a "provider:model", and who to use instead. */
/** Who a kind of task goes to: a model "provider:id", an outside agent by name, or an agent and one of its models as "Agent|model". */
export type Route = { to: string; then?: string };
export const defaultAgentSettings: AgentSettings = { showPlan: true, threads: 3 };
export const maxThreadsAtOnce = 5;

export type ModelInfo = { id: string; name: string };
/** `unreachable` covers anything else that went wrong, said in `message`. */
export type ProviderCheck = { status: "ok" | "rejected" | "no-credit" | "unreachable"; message?: string; models: ModelInfo[] };
/** A provider as the app may see it: `key` is masked, never the key itself. */
/** `voice` marks a provider of speech: it takes a key like the others but is never offered as a chat model. */
export type ProviderInfo = { id: string; name: string; local: boolean; key: string | null; fromEnv: boolean; voice?: true };

/**
 * How much agents do before they ask, per chat or thread. `manual`: every write, command and change asks. `auto`: ordinary work in
 * trusted folders runs and what is risky asks. `bypass`: nothing asks. What is refused stays refused in all three.
 */
export const permissionModes = ["manual", "auto", "bypass"] as const;
export type PermissionMode = (typeof permissionModes)[number];

/** What agents may do without asking. `never` holds in every mode. */
export type Permissions = {
  /** What a new chat starts in. */
  mode: PermissionMode;
  outsideWrites: "ask" | "never";
  commands: "ask" | "never";
  /** A command reaching another machine. */
  network: "ask" | "never";
  /** More than three threads running at once, also when plans are not shown. */
  manyThreads: "ask" | "allow";
};
export const defaultPermissions: Permissions = { mode: "auto", outsideWrites: "ask", commands: "ask", network: "ask", manyThreads: "ask" };
/** At `warnAt` percent of a plan window the user is told; near the end a thread waits, unless told to go on. */
export type QuotaGuard = {
  warnAt: 70 | 80 | 90;
  atLimit: "pause" | "continue" | "switch";
  /** Which agents, by id, to switch to, the first with room left. Absent, and for agents not in it: the one with the most left. */
  order?: string[];
};
export const defaultGuard: QuotaGuard = { warnAt: 80, atLimit: "pause" };
export type PermissionSettings = Permissions & QuotaGuard & { limitSpend: boolean; dailyLimitUsd: number };
/** Today's spend on priced API calls. `limitUsd` includes what was allowed on top for today. */
export type Spend = { limited: boolean; limitUsd: number; spentUsd: number };
/** Why a run stopped at the daily limit. */
export const heldBack = "held back by the spend limit";

/** One plan window as an agent reported it. `used` is 0 to 1, `resetsAt` in ms; null when it did not say. */
export type QuotaWindow = { kind: string; used: number | null; resetsAt: number | null; blocked: boolean };
/** The last reading of a window. `passed`: the user chose to go on until it resets. */
export type QuotaReading = QuotaWindow & { agent: string; at: number; passed: boolean };
export type Quota = QuotaGuard & { windows: QuotaReading[] };

/** What the search box finds. `line` 0 is a file found by its name. */
export type SearchResults = {
  chats: { sessionId: string; projectId: string | null; title: string; at: number }[];
  threads: { id: string; sessionId: string; projectId: string | null; title: string; status: string; at: number }[];
  files: { projectId: string; root: string; path: string; line: number; text: string }[];
  memory: { projectId: string; text: string; at: number }[];
};

/** What Home shows. */
export type Home = {
  /** The first name on this Mac's account, or nothing. */
  name: string;
  needs: {
    /** The approval or plan that is waiting. */
    id: string;
    kind: "approval" | "plan" | "question";
    sessionId: string;
    projectId: string | null;
    threadId: string | null;
    title: string;
    reason: string;
    /** What a thread asks, when `kind` is "question". */
    question: string;
    /** A command in full, only when it is short and plain enough to be allowed from here. */
    command: string;
    at: number;
  }[];
  running: { sessionId: string; projectId: string | null; threadId: string | null; title: string; step: string; startedAt: number; waiting: boolean; /** Which of the thread's tasks it is on. */ task?: { n: number; total: number } }[];
  /** Plans whose threads have all ended, in the last few minutes. `name` is the project's, or the chat's. */
  finished: { sessionId: string; name: string; done: number; total: number; at: number }[];
  /** Chats in which everything has ended by itself since Tandem started, and when. Not the ones the user stopped. */
  ended: { sessionId: string; at: number; failed: boolean }[];
  /** How far each running plan is. */
  plans: { sessionId: string; projectId: string | null; done: number; total: number }[];
  chats: SearchResults["chats"];
  /** Finished threads, newest first. */
  threads: SearchResults["threads"];
};

/** What one other tool has on this machine, before anything is brought over. */
export type ImportFound = {
  tool: string;
  name: string;
  root: string;
  sessions: number;
  plans: number;
  artifacts: number;
  bytes: number;
  /** Projects whose folder some of the work was done in. */
  projects: string[];
  /** Pieces already listed by Tandem. */
  imported: number;
  problems: string[];
};
export type ImportMode = "copy" | "link" | "skip";
export type ImportResult = {
  imported: number;
  /** Already there with the same content. */
  unchanged: number;
  /** Where secrets were left out of what was read. */
  secrets: { path: string; lines: number[] }[];
  problems: string[];
};

/** What the folder the user keeps their work in holds (`root` is null until they choose one), and where Tandem keeps its own files. */
export type StorageUse = { root: string | null; own: string; used: number; free: number; folders: { name: string; bytes: number }[] };

/** A file as the Preview panel shows it: text kinds carry `text`, the others `data` (base64) and its `mime`. */
export type Preview = {
  name: string;
  kind: "markdown" | "html" | "image" | "pdf" | "json" | "csv" | "text";
  size: number;
  text?: string;
  data?: string;
  mime?: string;
};

/** Something worth coming back to: made in Tandem, or by another tool and listed here. */
export type Artifact = {
  /** The file that can be shown: Tandem's copy, or the tool's own when only linked. */
  path: string;
  /** "tandem" or the tool that made it. */
  tool: string;
  kind: string;
  title: string;
  at: number;
  messages: number;
  /** Where the original is. */
  source: string;
  projectId: string | null;
  copied: boolean;
};

/** What Tandem Bot may do without asking. What it never does is not a setting. */
export type BotRules = {
  read: "own" | "ask";
  /** Pushing to its own branches and opening draft pull requests from them. */
  ownBranches: "own" | "ask";
  /** Merge, deploy, comment or send as you. */
  outward: "ask" | "never";
};

export const defaultBotRules: BotRules = { read: "own", ownBranches: "own", outward: "ask" };
export * from "./autofix.ts";
export * from "./goal.ts";
export * from "./verify.ts";
export * from "./schedule.ts";
export * from "./watch.ts";
