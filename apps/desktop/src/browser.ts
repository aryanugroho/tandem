export type Tool = "select" | "pen" | "rect" | "arrow" | "text" | "pin";
export type Point = { x: number; y: number };
/** A mark on the page. Points are fractions (0 to 1) of the page's width and height from its top left. */
export type Mark = { kind: Exclude<Tool, "select">; points: Point[]; comment: string };
export type BrowserState = { history: string[]; index: number; marks: Mark[] };
export const emptyBrowser: BrowserState = { history: [], index: -1, marks: [] };

const isLocal = (host: string) => ["localhost", "127.0.0.1"].includes(host.replace(/\.$/, ""));

/**
 * An address the user typed, as one the panel may show. Only http and https; a scheme-less one is http for this Mac
 * and https for anything else. `local` pages are shown in the panel, the rest are opened in the user's browser.
 */
export function parseAddress(input: string): { url: string; local: boolean } | { error: string } {
  const typed = input.trim();
  if (typed === "") return { error: "Type an address." };
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(typed) ? !/^https?:\/\//i.test(typed) : /^(javascript|data|file|blob|about|mailto):/i.test(typed)) {
    return { error: "Only http and https addresses." };
  }
  const schemed = /^https?:\/\//i.test(typed);
  let url: URL;
  try {
    // Without a scheme, the Mac itself is http and anything else https; the parsed host decides, so 2130706433 and localhost. count.
    url = new URL(schemed ? typed : `http://${typed}`);
    if (!schemed && !isLocal(url.hostname)) url = new URL(`https://${typed}`);
  } catch {
    return { error: "That is not an address." };
  }
  return { url: url.href, local: isLocal(url.hostname) };
}

const percent = (point: Point) => `${Math.round(point.x * 100)}%,${Math.round(point.y * 100)}%`;
const named: Record<Mark["kind"], string> = { pen: "pen stroke", rect: "rectangle", arrow: "arrow", text: "note", pin: "pin" };

/** The marks as a message: what each one is, where on the page, and what the user said about it. */
export function describeMarks(url: string, marks: Mark[]): string {
  const lines = marks.map((mark, index) => {
    const first = mark.points[0]!;
    const where = mark.kind === "rect" || mark.kind === "arrow" ? `from ${percent(first)} to ${percent(mark.points.at(-1)!)}` : mark.kind === "pen" ? `starting at ${percent(first)}` : `at ${percent(first)}`;
    return `${index + 1}. ${named[mark.kind]} ${where}${mark.comment.trim() ? `: ${mark.comment.trim()}` : ""}`;
  });
  return [
    `I'm looking at ${url} in the Tandem browser and marked it up. Positions are percent of the page's width and height, from its top left.`,
    ...lines,
    "I did not attach a screenshot. If the page is served from a folder in this project, find its source with your own tools.",
  ].join("\n");
}
