/** One problem a Verifier found in a change. Model output: shown as text only. */
export type Finding = { title: string; where: string; detail: string };

export const maxFindings = 8;

const families: [string, RegExp][] = [
  ["anthropic", /claude|anthropic/i],
  ["openai", /codex|openai|gpt/i],
  ["google", /gemini|google/i],
];

/** The company behind a model or an outside agent, from its name; null when the name does not say. */
export function modelFamily(name: string): string | null {
  return families.find(([, pattern]) => pattern.test(name))?.[0] ?? null;
}

const cut = (text: string | undefined, max: number) => (text ?? "").replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2066-\u2069]/g, " ").trim().slice(0, max);

/**
 * What a Verifier said: `FINDING: title | where | detail` lines, or `NO FINDINGS`. Null when it said neither,
 * so a thread that rambled is never read as a clean bill of health.
 */
export function parseFindings(text: string): Finding[] | null {
  const found = text
    .split("\n")
    .flatMap((line) => {
      const match = /^\s*FINDING:\s*(.+)$/i.exec(line);
      if (!match) return [];
      const [title, where, ...rest] = match[1]!.split("|");
      return [{ title: cut(title, 120), where: cut(where, 120), detail: cut(rest.join("|"), 400) }];
    })
    .filter((finding) => finding.title !== "")
    .slice(0, maxFindings);
  if (found.length > 0) return found;
  return /^\s*NO FINDINGS\b/im.test(text) ? [] : null;
}
