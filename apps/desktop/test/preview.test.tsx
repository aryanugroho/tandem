// @vitest-environment happy-dom
import type { Preview } from "@tandem/core";
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Client } from "../src/api.ts";
import { Markdown, Said } from "../src/markdown.tsx";
import { PreviewPanel } from "../src/Preview.tsx";

afterEach(cleanup);

const target = { path: "/work/app/notes.md", projectId: "p1" };
function show(file: Preview | Error, options: { full?: boolean } = {}) {
  const preview = vi.fn(async (_path: string, _projectId: string | null) => {
    if (file instanceof Error) throw file;
    return file;
  });
  const handlers = { onShow: vi.fn(), onLink: vi.fn(), onClose: vi.fn() };
  const view = render(<PreviewPanel client={{ preview } as unknown as Client} target={target} full={options.full ?? false} {...handlers} />);
  return { preview, ...handlers, ...view, panel: () => within(screen.getByRole("complementary", { name: "Preview" })) };
}
const text = (kind: Preview["kind"], body: string, name = "notes.md"): Preview => ({ name, kind, size: body.length, text: body });

describe("Preview panel", () => {
  it("says what it reads, then shows the name, the kind and the size, and shows the file in Finder", async () => {
    const me = userEvent.setup();
    const { panel, preview, onShow, onClose } = show(text("markdown", "# Title\n"));
    expect(preview).toHaveBeenCalledWith("/work/app/notes.md", "p1");
    expect(panel().getByText("Reading notes.md")).toBeTruthy();
    await screen.findByRole("heading", { name: "Title" });
    expect(panel().getByText("Markdown · 8 B · read only")).toBeTruthy();
    await me.click(panel().getByRole("button", { name: "Show in Finder" }));
    expect(onShow).toHaveBeenCalled();
    await me.click(panel().getByRole("button", { name: "Close preview" }));
    expect(onClose).toHaveBeenCalled();
  });

  it("sizes in B, KB and MB, and fills the narrow window with a Back button", async () => {
    const me = userEvent.setup();
    const { panel, onClose } = show({ ...text("text", "x"), size: 2048 }, { full: true });
    await screen.findByText("Text · 2.0 KB · read only");
    expect(panel().queryByRole("button", { name: "Close preview" })).toBeNull();
    await me.click(panel().getByRole("button", { name: "Back" }));
    expect(onClose).toHaveBeenCalled();
    cleanup();
    show({ ...text("text", "x"), size: 3 * 1024 * 1024 });
    await screen.findByText("Text · 3.0 MB · read only");
  });

  it("says why it cannot show a file, and tries again", async () => {
    const me = userEvent.setup();
    const { preview, panel } = show(new Error("Tandem never opens secret files, here or for agents."));
    await screen.findByText("Tandem never opens secret files, here or for agents.");
    preview.mockResolvedValueOnce(text("text", "now fine"));
    await me.click(panel().getByRole("button", { name: "Try again" }));
    await screen.findByText("now fine");
    expect(preview).toHaveBeenCalledTimes(2);
  });

  it("does not show an answer that arrives after the panel moved on", async () => {
    let answer!: (file: Preview) => void;
    const preview = vi.fn(() => new Promise<Preview>((resolve) => (answer = resolve)));
    const view = render(<PreviewPanel client={{ preview } as unknown as Client} target={target} full={false} onShow={() => {}} onLink={() => {}} onClose={() => {}} />);
    view.unmount();
    answer(text("text", "late"));
    await Promise.resolve();
    expect(screen.queryByText("late")).toBeNull();
  });

  it("shows code with line numbers, and only the first lines of a long file", async () => {
    show(text("text", "const a = 1;\nconst b = 2;\n", "a.ts"));
    await screen.findByText("const b = 2;");
    expect(screen.getByText("2")).toBeTruthy();
    cleanup();
    show(text("text", Array.from({ length: 2001 }, (_, line) => `row ${line}`).join("\n")));
    await screen.findByText("First 2000 of 2001 lines");
    expect(screen.queryByText("row 2000")).toBeNull();
  });

  it("shows a table from a CSV, with quotes, escaped quotes and every kind of line end, and only the first rows", async () => {
    show(text("csv", 'name,note\r\n"Doe, J","said ""hi"""\r\nplain,x\rlast,y\n', "t.csv"));
    await screen.findByText("Doe, J");
    screen.getByText('said "hi"');
    expect(screen.getByText("3 rows")).toBeTruthy();
    expect(screen.getAllByRole("columnheader").map((cell) => cell.textContent)).toEqual(["name", "note"]);
    cleanup();
    show(text("csv", `a\n${Array.from({ length: 101 }, (_, row) => `v${row}`).join("\n")}`, "t.csv"));
    await screen.findByText("101 rows · first 100 shown");
    expect(screen.queryByText("v100")).toBeNull();
    cleanup();
    show(text("csv", "only,a,header", "t.csv"));
    await screen.findByText("0 rows");
    cleanup();
    show(text("csv", "a\n1\n", "t.csv"));
    await screen.findByText("1 row");
    cleanup();
    show(text("csv", "", "empty.csv"));
    await screen.findByText("0 rows");
  });

  it("shows JSON as a tree that opens, shows a leaf's value, and cuts a long list", async () => {
    const me = userEvent.setup();
    const long = Array.from({ length: 101 }, (_, index) => index);
    show(text("json", JSON.stringify({ keep: ["untracked"], overwrite: false, none: null, nested: { deep: 1 }, long }), "c.json"));
    await screen.findByText("root");
    screen.getByText("overwrite:");
    expect(screen.getByText("false", { exact: false })).toBeTruthy();
    await me.click(screen.getByText("long"));
    await screen.findByText("and 1 more");
    await me.click(screen.getByText("nested"));
    screen.getByText("deep:");
    // An object and an array show how many they hold.
    screen.getByText("{5}", { exact: false });
    screen.getByText("[1]", { exact: false });
  });

  it("makes a JSON object's children only when it is opened", async () => {
    const me = userEvent.setup();
    show(text("json", JSON.stringify({ outer: { inner: { leaf: 1 } } }), "c.json"));
    await screen.findByText("outer");
    expect(screen.queryByText("inner")).toBeNull();
    await me.click(screen.getByText("outer"));
    await me.click(screen.getByText("inner"));
    screen.getByText("leaf:");
    await me.click(screen.getByText("outer"));
    expect(screen.queryByText("inner")).toBeNull();
  });

  it("shows no more than fifty columns of a table", async () => {
    show(text("csv", `${Array.from({ length: 60 }, (_, column) => `c${column}`).join(",")}\n${Array.from({ length: 60 }, (_, column) => `v${column}`).join(",")}`, "wide.csv"));
    await screen.findByText("c49");
    expect(screen.queryByText("c50")).toBeNull();
    expect(screen.queryByText("v50")).toBeNull();
  });

  it("forgets a link's question when it is asked about another file", async () => {
    const me = userEvent.setup();
    const preview = vi.fn(async (path: string) => text("markdown", path.endsWith("a.md") ? "[docs](https://git-scm.com/docs)" : "plain", path.split("/").at(-1)));
    const props = { client: { preview } as unknown as Client, full: false, onShow: () => {}, onLink: () => {}, onClose: () => {} };
    const view = render(<PreviewPanel {...props} target={{ path: "/w/a.md", projectId: "p1" }} />);
    await me.click(await screen.findByRole("button", { name: "docs" }));
    screen.getByText(/in your browser\?/);
    view.rerender(<PreviewPanel {...props} target={{ path: "/w/b.md", projectId: "p1" }} />);
    await screen.findByText("plain");
    expect(screen.queryByText(/in your browser\?/)).toBeNull();
  });

  it("shows JSON that does not parse as text, and says so", async () => {
    show(text("json", "{ nope", "c.json"));
    await screen.findByText("Not valid JSON, shown as text.");
    screen.getByText("{ nope");
  });

  it("shows an image fitted, and at its own size when asked", async () => {
    const me = userEvent.setup();
    show({ name: "pic.png", kind: "image", size: 4, data: "AAAA", mime: "image/png" });
    const image = await screen.findByRole("img", { name: "pic.png" });
    expect(image.getAttribute("src")).toBe("data:image/png;base64,AAAA");
    expect(image.className).toContain("max-w-full");
    await me.click(screen.getByRole("button", { name: "Fit" }));
    expect(screen.getByRole("img", { name: "pic.png" }).className).toContain("max-w-none");
    screen.getByRole("button", { name: "100%" });
  });

  it("shows a PDF from a local address that is let go when the panel is", async () => {
    const make = vi.fn(() => "blob:made");
    const revoke = vi.fn();
    vi.stubGlobal("URL", Object.assign(URL, { createObjectURL: make, revokeObjectURL: revoke }));
    const { unmount } = show({ name: "spec.pdf", kind: "pdf", size: 5, data: btoa("%PDF-"), mime: "application/pdf" });
    const frame = await screen.findByTitle("spec.pdf");
    expect(frame.getAttribute("src")).toBe("blob:made");
    expect(make).toHaveBeenCalledWith(expect.objectContaining({ type: "application/pdf", size: 5 }));
    unmount();
    expect(revoke).toHaveBeenCalledWith("blob:made");
    vi.unstubAllGlobals();
  });

  it("asks before a link in a document opens, and opens it only on Open", async () => {
    const me = userEvent.setup();
    const { onLink, panel } = show(text("markdown", "[docs](https://git-scm.com/docs)"));
    await me.click(await screen.findByRole("button", { name: "docs" }));
    screen.getByText("Open https://git-scm.com/docs in your browser?");
    await me.click(panel().getByRole("button", { name: "Cancel" }));
    expect(screen.queryByText(/in your browser\?/)).toBeNull();
    expect(onLink).not.toHaveBeenCalled();
    await me.click(panel().getByRole("button", { name: "docs" }));
    await me.click(panel().getByRole("button", { name: "Open" }));
    expect(onLink).toHaveBeenCalledWith("https://git-scm.com/docs");
    expect(screen.queryByText(/in your browser\?/)).toBeNull();
  });

  it("puts an HTML page in a frame with nothing allowed, and drops the page's own refresh", async () => {
    show(text("html", '<meta http-equiv="&#114;efresh" content="0;url=https://evil.example"><META HTTP-EQUIV=Refresh CONTENT="1"><meta http-equiv="Content-Security-Policy" content="default-src *"><meta charset="utf-8"><h1 onclick="x()">Hi</h1><script>alert(1)</script>', "r.html"));
    const frame = await screen.findByTitle("r.html");
    expect(frame.getAttribute("sandbox")).toBe("");
    // The page's own policy comes first and allows nothing; the page's own http-equiv tags are gone; its links open no window.
    expect(frame.getAttribute("srcdoc")).toBe(
      '<meta http-equiv="Content-Security-Policy" content="default-src \'none\'; img-src data:; style-src \'unsafe-inline\'"><base target="_blank"><meta charset="utf-8"><h1 onclick="x()">Hi</h1><script>alert(1)</script>',
    );
    screen.getByText("Shown in a sandbox: scripts and network are off.");
  });
});

describe("Markdown", () => {
  const onLink = vi.fn();
  const view = (body: string) => render(<Markdown text={body} onLink={onLink} />);

  it("renders headings, rules, paragraphs and every inline mark as elements", () => {
    const { container } = view("# One\n## Two\n### Three\n###### Six\n\nSome `code`, **bold** and *italic*\nstill the same paragraph.\n\n---\n\ntail");
    expect([...container.querySelectorAll("h1,h2,h3")].map((each) => `${each.tagName}:${each.textContent}`)).toEqual(["H1:One", "H2:Two", "H3:Three", "H3:Six"]);
    expect(container.querySelector("code")!.textContent).toBe("code");
    expect(container.querySelector("strong")!.textContent).toBe("bold");
    expect(container.querySelector("em")!.textContent).toBe("italic");
    expect(container.querySelectorAll("p")[0]!.textContent).toBe("Some code, bold and italic still the same paragraph.");
    expect(container.querySelector("hr")).not.toBeNull();
  });

  it("renders lists, quotes, fences and tables, and a fence left open runs to the end", () => {
    const { container } = view("- a\n- b **x**\n\n1. one\n2. two\n\n> quoted\n> more\n\n```ts\nlet a = 1;\n```\n\n| h1 | h2 |\n| --- | :-: |\n| c1 | c2 |\n| c3 | c4 |\n\n```\nnever closed");
    expect(container.querySelectorAll("ul li")).toHaveLength(2);
    expect(container.querySelectorAll("ol li")).toHaveLength(2);
    expect(container.querySelector("blockquote")!.textContent).toBe("quoted more");
    const [fenced, open] = container.querySelectorAll("pre");
    expect(fenced!.textContent).toBe("let a = 1;");
    expect(open!.textContent).toBe("never closed");
    expect([...container.querySelectorAll("th")].map((each) => each.textContent)).toEqual(["h1", "h2"]);
    expect(container.querySelectorAll("tbody tr")).toHaveLength(2);
  });

  it("makes only a web address a link, and a link only asks", async () => {
    const me = userEvent.setup();
    const { container } = view("[docs](https://git-scm.com/docs) and [mail](mailto:a@b.c) and [run](javascript:void0) and [file](file:///etc/hosts)");
    expect(container.querySelectorAll("a")).toHaveLength(0);
    expect(container.textContent).toBe("docs and mail and run and file");
    await me.click(screen.getByRole("button", { name: "docs" }));
    expect(onLink).toHaveBeenCalledWith("https://git-scm.com/docs");
  });

  it("shows HTML in a document as text, never as elements", () => {
    const { container } = view('<script>alert(1)</script>\n\n<img src=x onerror="y()">');
    expect(container.querySelector("script,img")).toBeNull();
    expect(container.textContent).toContain("<script>alert(1)</script>");
  });

  it("ends a quote, a list or a table header at the end of the text", () => {
    expect(view("> last").container.querySelector("blockquote")!.textContent).toBe("last");
    cleanup();
    expect(view("- one\n- two").container.querySelectorAll("li")).toHaveLength(2);
    cleanup();
    expect(view("| alone |").container.querySelector("table")).toBeNull();
  });

  it("shows only the first 5000 lines, cut at 2000 characters, so a hostile file cannot freeze it", () => {
    const { container } = view(`${"x".repeat(3000)}\n\n${Array.from({ length: 6000 }, (_, line) => `line ${line}`).join("\n\n")}`);
    expect(container.querySelectorAll("p")[0]!.textContent).toHaveLength(2000);
    expect(container.textContent).toContain("line 2498");
    expect(container.textContent).not.toContain("line 2600");
    // Brackets that never close stay cheap and stay text.
    cleanup();
    expect(view(`${"[".repeat(20000)}`).container.textContent).toHaveLength(2000);
  });

  it("treats a pipe line without a rule under it as a paragraph", () => {
    const { container } = view("| not | a table |\nnext line");
    expect(container.querySelector("table")).toBeNull();
    expect(container.textContent).toBe("| not | a table | next line");
  });

  // Took ten seconds when one pattern read the whole line, longer than a test may run.
  it("does not hang on a long run of spaces under a table header", () => {
    expect(render(<Said text={`| a | b |\n|-${" ".repeat(90_000)}x`} onLink={onLink} />).container.querySelector("table")).toBeNull();
  });

  it("nests what is indented under a list item, and keeps the number a list goes on from", () => {
    const { container } = view("- a\n  - a1\n    more of a1\n  - a2\n\n  under a\n- b\n1. one\n\ntext\n\n2) two\n   ```\n   code\n   ```");
    expect([...container.querySelectorAll("ul ul > li")].map((each) => each.textContent)).toEqual(["a1more of a1", "a2"]);
    expect(container.querySelector("ul > li > p")!.textContent).toBe("under a");
    expect(container.querySelectorAll("div > ul > li")).toHaveLength(2);
    expect([...container.querySelectorAll("ol")].map((each) => each.getAttribute("start"))).toEqual(["1", "2"]);
    expect(container.querySelector("ol pre")!.textContent).toBe("code");
  });

  it("stops nesting lists after 8 levels", () => {
    const { container } = view(Array.from({ length: 12 }, (_, level) => `${"  ".repeat(level)}- level ${level}`).join("\n"));
    expect(container.querySelectorAll("ul")).toHaveLength(8);
    expect(container.textContent).toContain("level 11");
  });

  it("shows code inside bold text, and leaves lone stars alone", () => {
    const { container } = view("**Patch: `restore.ts`** costs 2 * 3 * 4");
    expect(container.querySelector("strong code")!.textContent).toBe("restore.ts");
    expect(container.querySelector("em")).toBeNull();
    expect(container.textContent).toBe("Patch: restore.ts costs 2 * 3 * 4");
  });

  it("never cuts what an agent said, and shows a very long one as plain text", () => {
    const said = (text: string) => render(<Said text={text} onLink={vi.fn()} />).container;
    expect(said("x".repeat(5000)).textContent).toHaveLength(5000);
    expect(said("- a\n".repeat(6000)).querySelectorAll("li")).toHaveLength(6000);
    const long = said(`**a**${"x".repeat(100_000)}`);
    expect(long.querySelector("strong")).toBeNull();
    expect(long.textContent).toHaveLength(100_005);
  });

  it("heads the code of an agent with its file or language, marks a change and copies it", async () => {
    const me = userEvent.setup();
    const copy = vi.fn(async () => {});
    vi.spyOn(navigator.clipboard, "writeText").mockImplementation(copy);
    const said = "```diff src/a.ts\n--- a\n+++ b\n-old\n+new\n+more\n same\n```\n```bash\npnpm test\n```\n```ts\nlet a;\n```\n```\nplain\n```\n| a |\n| - |\n| 1 |";
    const { container } = render(<Said large text={said} onLink={vi.fn()} />);
    expect([...container.querySelectorAll(".truncate")].map((each) => each.textContent)).toEqual(["src/a.ts", "Terminal", "ts", "Code"]);
    expect(screen.getByText("+2")).toBeTruthy();
    expect(screen.getByText("−1")).toBeTruthy();
    expect([...container.querySelectorAll(".bg-ok-bg, .bg-danger-bg")].map((each) => each.textContent)).toEqual(["-old\n", "+new\n", "+more\n"]);
    await me.click(screen.getAllByRole("button", { name: "Copy code" })[1]!);
    expect(copy).toHaveBeenCalledWith("pnpm test");
    expect(container.querySelector("td")!.textContent).toBe("1");
  });

  it("ends a list at an empty last line", () => {
    const { container } = view("- a\n");
    expect(container.querySelectorAll("li")).toHaveLength(1);
    expect(container.querySelector("p")).toBeNull();
  });

  it("keeps the line breaks of what an agent said, and shows an address before it opens", async () => {
    const me = userEvent.setup();
    const open = vi.fn();
    const { container } = render(<Said text={"one\ntwo [docs](https://git-scm.com/docs)"} onLink={open} />);
    expect(container.querySelector("p")!.textContent).toBe("one\ntwo docs");
    await me.click(screen.getByRole("button", { name: "docs" }));
    screen.getByText("Open https://git-scm.com/docs in your browser?");
    expect(open).not.toHaveBeenCalled();
    await me.click(screen.getByRole("button", { name: "Open" }));
    expect(open).toHaveBeenCalledWith("https://git-scm.com/docs");
    expect(screen.queryByText(/in your browser\?/)).toBeNull();
  });
});
