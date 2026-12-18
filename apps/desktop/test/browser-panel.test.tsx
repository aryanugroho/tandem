// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { afterEach, describe, expect, it, type Mock, vi } from "vitest";
import { BrowserPanel } from "../src/Browser.tsx";
import { type BrowserState, emptyBrowser, type Mark } from "../src/browser.ts";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

type Spies = { onOpen: Mock<(url: string) => void>; onSend: Mock<(text: string) => Promise<boolean>>; onClose: Mock<() => void>; seen: BrowserState[] };

function Harness({ spies, start = emptyBrowser, full = false, running = false }: { spies: Spies; start?: BrowserState; full?: boolean; running?: boolean }) {
  const [state, setState] = useState(start);
  spies.seen.push(state);
  return <BrowserPanel state={state} onChange={setState} tabs={<span>tabs</span>} full={full} running={running} onClose={spies.onClose} onOpen={spies.onOpen} onSend={spies.onSend} />;
}

const show = (props: Partial<Parameters<typeof Harness>[0]> = {}) => {
  const spies: Spies = { onOpen: vi.fn(), onSend: vi.fn(async () => true), onClose: vi.fn(), seen: [] };
  render(<Harness spies={spies} {...props} />);
  return { spies, me: userEvent.setup() };
};
const at = (url: string, marks: Mark[] = []): BrowserState => ({ history: [url], index: 0, marks });
const address = () => screen.getByRole<HTMLInputElement>("textbox", { name: "Address" });
const button = (name: string) => screen.getByRole<HTMLButtonElement>("button", { name });
const marks = () => screen.getByTestId("marks");
const frame = () => screen.getByTitle("Page") as HTMLIFrameElement;
/** The page area is 200 by 100 pixels at the window's top left. */
const sized = () => vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue({ left: 0, top: 0, width: 200, height: 100, right: 200, bottom: 100, x: 0, y: 0, toJSON: () => ({}) });

describe("the Browser tab", () => {
  it("starts empty: it says what to type and nothing can be drawn or sent", () => {
    show();
    expect(screen.getByText(/Type the address of a page on this Mac/)).toBeTruthy();
    for (const name of ["Back", "Forward", "Reload", "Open in browser", "Undo", "Use the page", "Pen", "Rectangle", "Arrow", "Note", "Comment", "Send to coordinator"]) expect(button(name).disabled).toBe(true);
    expect(screen.getByText("0 marks · 0 comments")).toBeTruthy();
    expect(screen.queryByTitle("Page")).toBeNull();
  });

  it("shows a page on this Mac in a sandboxed frame, with no way into the app", async () => {
    const { me, spies } = show();
    await me.type(address(), "localhost:5173/settings{Enter}");
    expect(frame().getAttribute("src")).toBe("http://localhost:5173/settings");
    expect(frame().getAttribute("sandbox")).toBe("allow-scripts allow-same-origin allow-forms");
    expect(frame().getAttribute("referrerpolicy")).toBe("no-referrer");
    expect(spies.onOpen).not.toHaveBeenCalled();
    expect(address().value).toBe("http://localhost:5173/settings");
  });

  it("refuses an address that is not http or https, and clears the complaint once a good one is typed", async () => {
    const { me } = show();
    await me.type(address(), "file:///etc/passwd{Enter}");
    expect(screen.getByRole("alert").textContent).toBe("Only http and https addresses.");
    expect(screen.queryByTitle("Page")).toBeNull();
    await me.clear(address());
    await me.type(address(), "localhost:3001{Enter}");
    expect(screen.queryByRole("alert")).toBeNull();
    expect(frame().getAttribute("src")).toBe("http://localhost:3001/");
  });

  it("opens a page from elsewhere in the user's own browser and does not show it", async () => {
    const { me, spies } = show();
    await me.type(address(), "example.com/docs{Enter}");
    expect(spies.onOpen).toHaveBeenCalledWith("https://example.com/docs");
    expect(screen.queryByTitle("Page")).toBeNull();
    screen.getByText("This page is not on this Mac, so Tandem does not show it here.");
    for (const name of ["Reload", "Pen", "Comment"]) expect(button(name).disabled).toBe(true);
    await me.click(screen.getAllByRole("button", { name: "Open in browser" })[1]!);
    expect(spies.onOpen).toHaveBeenLastCalledWith("https://example.com/docs");
    await me.click(screen.getAllByRole("button", { name: "Open in browser" })[0]!);
    expect(spies.onOpen).toHaveBeenCalledTimes(3);
  });

  it("goes back and forward, and a page starts without the marks of another", async () => {
    const { me } = show({ start: at("http://localhost:1/", [{ kind: "pin", points: [{ x: 0.5, y: 0.5 }], comment: "x" }]) });
    expect(screen.getByText("1 mark · 1 comment")).toBeTruthy();
    await me.clear(address());
    await me.type(address(), "localhost:2{Enter}");
    expect(frame().getAttribute("src")).toBe("http://localhost:2/");
    expect(screen.getByText("0 marks · 0 comments")).toBeTruthy();
    expect(button("Forward").disabled).toBe(true);
    await me.click(button("Back"));
    expect(frame().getAttribute("src")).toBe("http://localhost:1/");
    expect(address().value).toBe("http://localhost:1/");
    expect(button("Back").disabled).toBe(true);
    await me.click(button("Forward"));
    expect(frame().getAttribute("src")).toBe("http://localhost:2/");
    // Going somewhere new after going back drops what was ahead.
    await me.click(button("Back"));
    await me.clear(address());
    await me.type(address(), "localhost:3{Enter}");
    expect(button("Forward").disabled).toBe(true);
  });

  it("reloads a page on this Mac", async () => {
    const { me } = show({ start: at("http://localhost:1/") });
    const before = frame();
    await me.click(button("Reload"));
    expect(frame()).not.toBe(before);
  });

  it("draws a rectangle, an arrow and a pen stroke as fractions of the page", () => {
    const { spies } = show({ start: at("http://localhost:1/") });
    sized();
    for (const [name, moves] of [
      ["Rectangle", [[50, 20]]],
      ["Arrow", [[150, 80]]],
      ["Pen", [[20, 10], [40, 30], [60, 20]]],
    ] as const) {
      fireEvent.click(button(name));
      expect(button(name).getAttribute("aria-pressed")).toBe("true");
      fireEvent.mouseDown(marks(), { clientX: 10, clientY: 10 });
      for (const [x, y] of moves) fireEvent.mouseMove(marks(), { clientX: x, clientY: y });
      fireEvent.mouseUp(marks());
    }
    const drawn = spies.seen.at(-1)!.marks;
    expect(drawn.map((mark) => mark.kind)).toEqual(["rect", "arrow", "pen"]);
    expect(drawn[0]!.points).toEqual([{ x: 0.05, y: 0.1 }, { x: 0.25, y: 0.2 }]);
    expect(drawn[2]!.points).toHaveLength(4);
    expect(marks().querySelectorAll("rect, line, polyline")).toHaveLength(3);
    expect(screen.getByText("3 marks · 0 comments")).toBeTruthy();
  });

  it("keeps a mark inside the page when the mouse goes past its edge, and finishes it when the mouse leaves", () => {
    const { spies } = show({ start: at("http://localhost:1/") });
    sized();
    fireEvent.click(button("Rectangle"));
    fireEvent.mouseDown(marks(), { clientX: -30, clientY: 400 });
    fireEvent.mouseMove(marks(), { clientX: 999, clientY: -5 });
    fireEvent.mouseLeave(marks());
    expect(spies.seen.at(-1)!.marks[0]!.points).toEqual([{ x: 0, y: 1 }, { x: 1, y: 0 }]);
  });

  it("measures against a page with no size as if it were one pixel, and ignores moves and releases with nothing started", () => {
    const { spies } = show({ start: at("http://localhost:1/") });
    fireEvent.click(button("Pen"));
    fireEvent.mouseMove(marks(), { clientX: 5, clientY: 5 });
    fireEvent.mouseUp(marks());
    expect(spies.seen.at(-1)!.marks).toEqual([]);
    fireEvent.mouseDown(marks(), { clientX: 0, clientY: 0 });
    fireEvent.mouseUp(marks());
    // Nothing was dragged, so there is nothing to keep.
    expect(spies.seen.at(-1)!.marks).toEqual([]);
    fireEvent.click(button("Comment"));
    fireEvent.mouseDown(marks(), { clientX: 0, clientY: 0 });
    expect(spies.seen.at(-1)!.marks).toHaveLength(1);
  });

  it("leaves the page alone with the pointer tool, and puts a pin or a note where it was clicked", async () => {
    const { me, spies } = show({ start: at("http://localhost:1/") });
    sized();
    expect(marks().className).toContain("pointer-events-none");
    fireEvent.mouseDown(marks(), { clientX: 100, clientY: 50 });
    expect(spies.seen.at(-1)!.marks).toEqual([]);
    await me.click(button("Comment"));
    expect(marks().className).toContain("cursor-crosshair");
    fireEvent.mouseDown(marks(), { clientX: 100, clientY: 50 });
    await me.click(button("Note"));
    fireEvent.mouseDown(marks(), { clientX: 20, clientY: 10 });
    expect(spies.seen.at(-1)!.marks.map((mark) => [mark.kind, mark.points])).toEqual([
      ["pin", [{ x: 0.5, y: 0.5 }]],
      ["text", [{ x: 0.1, y: 0.1 }]],
    ]);
  });

  it("takes a comment for each mark, shows a note's words on the page, and counts them", async () => {
    const { me } = show({ start: at("http://localhost:1/") });
    sized();
    await me.click(button("Comment"));
    fireEvent.mouseDown(marks(), { clientX: 100, clientY: 50 });
    await me.click(button("Note"));
    fireEvent.mouseDown(marks(), { clientX: 20, clientY: 10 });
    const list = within(screen.getByRole("list", { name: "Comments" }));
    expect(list.getByRole("textbox", { name: "Comment on mark 1" }).getAttribute("placeholder")).toBe("Add a comment…");
    expect(list.getByRole("textbox", { name: "Comment on mark 2" }).getAttribute("placeholder")).toBe("Type the note");
    await me.type(list.getByRole("textbox", { name: "Comment on mark 1" }), "too close");
    await me.type(list.getByRole("textbox", { name: "Comment on mark 2" }), "ship it");
    expect(within(marks()).getByText("ship it")).toBeTruthy();
    expect(within(marks()).queryByText("too close")).toBeNull();
    expect(screen.getByText("2 marks · 2 comments")).toBeTruthy();
    // Blank words are not a comment.
    await me.clear(list.getByRole("textbox", { name: "Comment on mark 1" }));
    await me.type(list.getByRole("textbox", { name: "Comment on mark 1" }), "  ");
    expect(screen.getByText("2 marks · 1 comment")).toBeTruthy();
  });

  it("takes back the last mark", async () => {
    const { me } = show({ start: at("http://localhost:1/", [{ kind: "pin", points: [{ x: 0.1, y: 0.1 }], comment: "" }, { kind: "pin", points: [{ x: 0.2, y: 0.2 }], comment: "" }]) });
    await me.click(button("Undo"));
    expect(screen.getByText("1 mark · 0 comments")).toBeTruthy();
    await me.click(button("Undo"));
    expect(button("Undo").disabled).toBe(true);
  });

  it("sends the marks as words, with no screenshot, and starts over", async () => {
    const { me, spies } = show({ start: at("http://localhost:5173/settings", [{ kind: "rect", points: [{ x: 0.1, y: 0.2 }, { x: 0.3, y: 0.4 }], comment: "Too close" }]) });
    await me.click(button("Send to coordinator"));
    const text = spies.onSend.mock.calls[0]![0] as string;
    expect(text).toContain("I'm looking at http://localhost:5173/settings in the Tandem browser");
    expect(text).toContain("1. rectangle from 10%,20% to 30%,40%: Too close");
    expect(text).toContain("I did not attach a screenshot.");
    await vi.waitFor(() => expect(screen.getByText("0 marks · 0 comments")).toBeTruthy());
  });

  it("keeps the marks when the send did not go", async () => {
    const { me, spies } = show({ start: at("http://localhost:1/", [{ kind: "pin", points: [{ x: 0.1, y: 0.1 }], comment: "" }]) });
    spies.onSend.mockResolvedValueOnce(false);
    await me.click(button("Send to coordinator"));
    await vi.waitFor(() => expect(spies.onSend).toHaveBeenCalled());
    expect(screen.getByText("1 mark · 0 comments")).toBeTruthy();
  });

  it("will not show the app's own address in a frame", async () => {
    const { me } = show();
    const own = location.origin;
    (window as unknown as { happyDOM: { setURL(url: string): void } }).happyDOM.setURL("http://localhost:1420/");
    try {
      await me.type(address(), "localhost:1420/{Enter}");
      expect(screen.getByRole("alert").textContent).toBe("That is this app's own address.");
      expect(screen.queryByTitle("Page")).toBeNull();
    } finally {
      (window as unknown as { happyDOM: { setURL(url: string): void } }).happyDOM.setURL(own === "null" ? "about:blank" : own);
    }
  });

  it("does not send while the coordinator is busy", () => {
    show({ running: true, start: at("http://localhost:1/", [{ kind: "pin", points: [{ x: 0.1, y: 0.1 }], comment: "" }]) });
    expect(button("Send to coordinator").disabled).toBe(true);
  });

  it("shows an address it cannot read as nothing to show, and closes", async () => {
    const { me, spies } = show({ start: at("ftp://nope/") });
    expect(screen.queryByTitle("Page")).toBeNull();
    screen.getByText("This page is not on this Mac, so Tandem does not show it here.");
    await me.click(button("Close browser"));
    expect(spies.onClose).toHaveBeenCalled();
  });

  it("has no close button of its own in a small window, where the tabs are the way back", () => {
    show({ full: true });
    expect(screen.queryByRole("button", { name: "Close browser" })).toBeNull();
  });
});
