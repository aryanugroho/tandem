/** What Tandem Bot keeps an eye on, and how what it finds is sorted. None of this text is ever a command. */
export const watchKinds = ["ci", "sentry", "review", "issues", "changes"] as const;
export type WatchKind = (typeof watchKinds)[number];

/** The accessories of the crew. The companion is the one talking; the hat says which job it is on. */
export const hatNames = ["CI Watch", "Sentry Watch", "Review", "Planner"] as const;
export type HatName = (typeof hatNames)[number];
export const isHat = (value: unknown): value is HatName => hatNames.includes(value as HatName);
/** The hat the bot wears for a watch. A watch with none is just the companion. */
const hats: Record<WatchKind, HatName | null> = { ci: "CI Watch", sentry: "Sentry Watch", review: "Review", issues: "Planner", changes: null };
export const hatOf = (kind: WatchKind): HatName | null => hats[kind];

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

/** A plain web address without a name or password in it. */
function webLink(value: unknown): string | null {
  const link = URL.parse(String(value ?? ""));
  return link && /^https?:$/.test(link.protocol) && link.username === "" && link.password === "" && link.href.length <= 300 ? link.href : null;
}

const maxEvents = 50;
const maxText = 1_000_000;
const listKeys = ["items", "results", "issues", "workflow_runs", "pull_requests", "check_runs", "data", "nodes"];

/**
 * The events in what an MCP tool returned: JSON with a list in it. Anything else is an error that the watch shows,
 * because prose would be a new event at every look (a clock in a log line is enough).
 */
export function eventsFromResult(result: string): WatchEvent[] {
  const text = result.slice(0, maxText);
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new Error("the tool returned text, not a JSON list (or more than 1 MB); a watch needs a tool that lists items");
  }
  const list = Array.isArray(parsed) ? parsed : listKeys.map((key) => (parsed as Record<string, unknown> | null)?.[key]).find(Array.isArray);
  if (!Array.isArray(list)) throw new Error(`no list in the result; it must be a JSON list or an object with one under ${listKeys.join(", ")}`);
  const seen = new Set<string>();
  const events: WatchEvent[] = [];
  for (const entry of list.slice(0, maxEvents)) {
    const item = (typeof entry === "object" && entry !== null ? entry : { title: entry }) as Record<string, unknown>;
    const id = plain(item["id"] ?? item["number"] ?? item["key"] ?? item["html_url"] ?? item["url"] ?? hash(JSON.stringify(entry)), 200);
    if (seen.has(id)) continue;
    seen.add(id);
    const number = item["number"] ?? item["shortId"] ?? item["identifier"];
    events.push({
      id,
      title: plain(item["title"] ?? item["name"] ?? item["message"] ?? item["summary"], 120),
      url: webLink(item["html_url"] ?? item["url"] ?? item["permalink"]),
      // Only a number or a short code, so that nothing from outside reads as a sentence in a title.
      ref: typeof number === "number" ? `#${number}` : typeof number === "string" && /^[A-Za-z0-9#._-]{1,40}$/.test(number) ? number : "",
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
    // A list in a code fence is still a list.
    parsed = JSON.parse(output.trim().replace(/^```(?:json)?\s*([\s\S]*?)\s*```$/i, "$1"));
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

/** When Tandem Bot may tell the user, and whether it runs at all. Quiet hours with the same two times are off. */
export type BotPrefs = { on: boolean; needsYou: "now" | "brief"; quietFrom: string; quietTo: string };
export const defaultBotPrefs: BotPrefs = { on: true, needsYou: "now", quietFrom: "22:00", quietTo: "07:00" };
const clock = /^([01]\d|2[0-3]):[0-5]\d$/;
export const isClock = (value: unknown): value is string => typeof value === "string" && clock.test(value);

/** Whether a clock time ("HH:MM") falls in the quiet hours, which may cross midnight. */
export function isQuiet(prefs: BotPrefs, hours: number, minutes: number): boolean {
  const now = hours * 60 + minutes;
  const at = (text: string) => Number(text.slice(0, 2)) * 60 + Number(text.slice(3));
  const from = at(prefs.quietFrom);
  const to = at(prefs.quietTo);
  if (from === to) return false;
  return from < to ? now >= from && now < to : now >= from || now < to;
}

/** A card is said out loud only when it needs the user, the user wants that right away, and it is not quiet. */
export function shouldTell(label: TriageLabel, prefs: BotPrefs, hours: number, minutes: number): boolean {
  return prefs.on && prefs.needsYou === "now" && (label === "notify" || label === "act") && !isQuiet(prefs, hours, minutes);
}
