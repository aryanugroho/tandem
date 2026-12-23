// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactElement } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Companion, CompanionSettings, Face } from "../src/Companion.tsx";
import { cast } from "../src/companion-art.ts";
import { saveCompanion } from "../src/prefs.ts";

const faces = () => [...document.querySelectorAll("[data-companion]")].map((face) => face.getAttribute("data-companion"));

afterEach(() => {
  cleanup();
  localStorage.clear();
});

describe("the companion", () => {
  it("is Duo until another is picked, and every one is drawn in each mood", () => {
    render(<Companion size={56} />);
    expect(faces()).toEqual(["duo idle"]);
    for (const member of Object.values(cast)) {
      expect(member.body).toContain("<");
      for (const mood of Object.values(member.moods)) expect(mood).toContain("<");
    }
  });

  it("turns shy as the pointer comes near and laughs when clicked", () => {
    vi.useFakeTimers();
    render(<Companion size={56} playful />);
    const face = screen.getByRole("button", { name: "Tickle Duo" });
    face.getBoundingClientRect = () => ({ left: 100, top: 100, width: 56, height: 56 }) as DOMRect;
    const blush = () => Number(face.style.getPropertyValue("--blush"));
    fireEvent.pointerMove(window, { clientX: 160, clientY: 128 });
    expect(blush()).toBeGreaterThan(0.5);
    // It looks and leans away from a pointer on its right.
    expect(face.style.getPropertyValue("--ex").startsWith("-")).toBe(true);
    fireEvent.pointerMove(window, { clientX: 900, clientY: 128 });
    expect(blush()).toBe(0);
    // Right on top of it there is no direction to look away in.
    fireEvent.pointerMove(window, { clientX: 128, clientY: 128 });
    expect(blush()).toBe(0.85);
    fireEvent.pointerLeave(document);
    expect(blush()).toBe(0);

    fireEvent.click(face);
    expect(face.classList.contains("tickled")).toBe(true);
    expect(face.textContent).toBe("hehe");
    // A second click while laughing starts it over.
    act(() => vi.advanceTimersByTime(600));
    fireEvent.click(face);
    act(() => vi.advanceTimersByTime(600));
    expect(face.classList.contains("tickled")).toBe(true);
    act(() => vi.advanceTimersByTime(300));
    expect(face.classList.contains("tickled")).toBe(false);
    expect(face.textContent).toBe("");

    // Peeking, it floats over the page: a click through it tickles, unless it was on a control under it.
    cleanup();
    render(
      <>
        <button type="button">under</button>
        <Companion size={56} motion="peek" playful />
      </>,
    );
    const peek = screen.getByRole("button", { name: "Tickle Duo" });
    peek.getBoundingClientRect = () => ({ left: 100, right: 156, top: 100, bottom: 134, width: 56, height: 34 }) as DOMRect;
    fireEvent.click(screen.getByRole("button", { name: "under" }), { clientX: 128, clientY: 110 });
    for (const [clientX, clientY] of [[90, 110], [200, 110], [128, 90], [128, 140]]) fireEvent.click(document.body, { clientX, clientY });
    expect(peek.classList.contains("tickled")).toBe(false);
    fireEvent.click(document.body, { clientX: 128, clientY: 110 });
    expect(peek.classList.contains("tickled")).toBe(true);
    vi.useRealTimers();
  });

  it("keeps the same drawing while the screen around it renders again", () => {
    const view = render(<Companion size={56} playful />);
    const drawn = () => document.querySelector(".companion-all");
    const before = drawn();
    view.rerender(<Companion size={56} playful />);
    expect(drawn()).toBe(before);
    fireEvent.click(screen.getByRole("button"));
    view.rerender(<Companion size={56} playful />);
    expect(drawn()).toBe(before);
  });

  it("has cheeks and a laugh for every character, hat and all", () => {
    for (const id of Object.keys(cast) as (keyof typeof cast)[]) {
      const { container } = render(<Face id={id} size={56} hat="CI Watch" reacts />);
      expect(container.querySelectorAll(".companion-blush ellipse")).toHaveLength(2);
      expect(container.querySelector(".companion-laugh path")).toBeTruthy();
      expect(container.innerHTML).not.toContain("NaN");
      cleanup();
    }
  });

  it("can be picked, renamed, quieted and stopped from peeking", async () => {
    const me = userEvent.setup();
    render(<CompanionSettings />);
    const name = () => screen.getByRole<HTMLInputElement>("textbox", { name: "Name" }).value;
    expect(name()).toBe("Duo");

    // A name never given follows the character.
    await me.click(screen.getByRole("button", { name: "Miko" }));
    expect(name()).toBe("Miko");
    await me.clear(screen.getByRole("textbox", { name: "Name" }));
    await me.type(screen.getByRole("textbox", { name: "Name" }), " Momo ");
    await me.click(screen.getByRole("button", { name: "Rename" }));
    expect(name()).toBe("Momo");
    await me.click(screen.getByRole("button", { name: "Rename" }));
    expect(name()).toBe("Momo");
    // What was typed and not saved goes when another is picked.
    await me.type(screen.getByRole("textbox", { name: "Name" }), "x");
    await me.click(screen.getByRole("button", { name: "Kite" }));
    expect(name()).toBe("Momo");
    expect(faces()).toContain("kite sleep");
    // Nothing typed gives the character its own name back.
    await me.clear(screen.getByRole("textbox", { name: "Name" }));
    await me.click(screen.getByRole("button", { name: "Rename" }));
    expect(name()).toBe("Kite");

    await me.click(screen.getByRole("switch", { name: "Peeks over the composer" }));
    await me.click(screen.getByRole("switch", { name: "Quiet mode" }));
    expect(JSON.parse(localStorage.getItem("tandem.companion")!)).toEqual({ id: "kite", name: "Kite", quiet: true, peeks: false });
    cleanup();
    const plain = render(<Companion size={56} />);
    expect(plain.container.innerHTML).toBe("");
    render(<Companion size={24} mark />);
    expect(faces()).toEqual([]);
    expect(document.querySelector("svg")!.getAttribute("width")).toBe("16");
  });

  it("puts the accessory of a job on the crew, and only there", () => {
    const markup = (node: ReactElement) => {
      const { container, unmount } = render(node);
      const html = container.querySelector("svg")!.innerHTML;
      unmount();
      return html;
    };
    for (const id of ["duo", "miko", "kura"] as const) {
      const plain = markup(<Face id={id} size={24} />);
      for (const hat of ["CI Watch", "Review", "Sentry Watch", "Planner"] as const) {
        const worn = markup(<Face id={id} size={24} hat={hat} />);
        expect(worn.startsWith(plain), `${id} ${hat}`).toBe(true);
        expect(worn.length, `${id} ${hat}`).toBeGreaterThan(plain.length);
      }
    }
    // Only Duo, Miko and Kura have a crew drawn; the others stay as they are.
    expect(markup(<Face id="kite" size={24} hat="CI Watch" />)).toBe(markup(<Face id="kite" size={24} />));
  });

  it("falls back to its defaults when what is stored makes no sense", () => {
    for (const stored of ["{", "null", '{"id":"toString","name":"  "}']) {
      localStorage.setItem("tandem.companion", stored);
      render(<Companion size={16} />);
      expect(faces()).toEqual(["duo idle"]);
      cleanup();
    }
    saveCompanion({ quiet: false });
    expect(JSON.parse(localStorage.getItem("tandem.companion")!)).toEqual({ id: "duo", name: "Duo", quiet: false, peeks: true });
  });
});
