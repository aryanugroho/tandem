/** What Tandem Bot keeps an eye on, and how what it finds is sorted. None of this text is ever a command. */
export const watchKinds = ["ci", "sentry", "review", "issues", "changes"] as const;
export type WatchKind = (typeof watchKinds)[number];

/** The hat the bot wears for a watch. A watch with none is just Duo. */
const hats: Record<WatchKind, string | null> = { ci: "CI Watch", sentry: "Sentry Watch", review: "Review", issues: "Planner", changes: null };
export const hatOf = (kind: WatchKind): string | null => hats[kind];

/** What a poll found. Everything here came from outside: it is shown, never obeyed. */
export type WatchEvent = { id: string; title: string; url: string | null; ref: string };

/** `ignore` is kept so it is not looked at twice. `digest` waits for the brief, `notify` is said now, `act` offers to fix it. */
export const triageLabels = ["ignore", "digest", "notify", "act"] as const;
export type TriageLabel = (typeof triageLabels)[number];

/** One line, no control characters, no longer than `max`. */
export const plain = (value: unknown, max: number): string =>
  String(value ?? "")
    .replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]+/gu, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, max);

const hash = (text: string) => {
  let value = 0x811c9dc5;
  for (let index = 0; index < text.length; index++) value = Math.imul(value ^ text.charCodeAt(index), 0x01000193) >>> 0;
  return value.toString(36);
};

const maxEvents = 50;
const listKeys = ["items", "results", "issues", "workflow_runs", "pull_requests", "check_runs", "data", "nodes"];

/** The events in what an MCP tool returned: JSON with a list in it, or else its text as one event. */
export function eventsFromResult(text: string): WatchEvent[] {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    const title = plain(text.split("\n").find((line) => line.trim() !== ""), 120);
    return title === "" ? [] : [{ id: hash(text), title, url: null, ref: "" }];
  }
  const list = Array.isArray(parsed) ? parsed : listKeys.map((key) => (parsed as Record<string, unknown> | null)?.[key]).find(Array.isArray);
  if (!Array.isArray(list)) return [];
  const seen = new Set<string>();
  const events: WatchEvent[] = [];
  for (const entry of list.slice(0, maxEvents)) {
    const item = (typeof entry === "object" && entry !== null ? entry : { title: entry }) as Record<string, unknown>;
    const id = plain(item["id"] ?? item["number"] ?? item["key"] ?? item["html_url"] ?? item["url"] ?? hash(JSON.stringify(entry)), 200);
    if (seen.has(id)) continue;
    seen.add(id);
    const link = String(item["html_url"] ?? item["url"] ?? item["permalink"] ?? "");
    const number = item["number"] ?? item["shortId"] ?? item["identifier"];
    events.push({
      id,
      title: plain(item["title"] ?? item["name"] ?? item["message"] ?? item["summary"], 120),
      url: /^https?:\/\//.test(link) ? plain(link, 300) : null,
      ref: number === undefined ? "" : plain(typeof number === "number" ? `#${number}` : number, 40),
    });
  }
  return events;
}

/**
 * Reads a sorter's answer. It must be a JSON list of `{ id, label }` with a label from the fixed set and the id of an
 * event that was asked about; anything else is not believed, and an event not sorted is a `digest`: seen in the brief,
 * never an interruption and never an action.
 */
export function parseTriage(output: string, events: WatchEvent[]): Map<string, TriageLabel> {
  const labels = new Map<string, TriageLabel>(events.map((event) => [event.id, "digest"]));
  let parsed: unknown;
  try {
    parsed = JSON.parse(output.trim());
  } catch {
    return labels;
  }
  if (!Array.isArray(parsed)) return labels;
  const given = new Set<string>();
  for (const entry of parsed) {
    const { id, label } = (typeof entry === "object" && entry !== null ? entry : {}) as { id?: unknown; label?: unknown };
    if (typeof id !== "string" || !labels.has(id) || given.has(id)) continue;
    if (!triageLabels.includes(label as TriageLabel)) continue;
    given.add(id);
    labels.set(id, label as TriageLabel);
  }
  return labels;
}

const verbs: Record<WatchKind, string> = { ci: "CI result", sentry: "Sentry issue", review: "Review needed", issues: "Issue assigned", changes: "File changed" };

/** A card's words come from this template and the event's fields as plain text, never from a model. */
export function cardOf(kind: WatchKind, project: string, event: WatchEvent): { title: string; detail: string; url: string | null } {
  return { title: `${verbs[kind]}${event.ref === "" ? "" : ` ${event.ref}`} in ${plain(project, 60)}`, detail: event.title, url: event.url };
}
