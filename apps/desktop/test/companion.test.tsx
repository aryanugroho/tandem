// @vitest-environment happy-dom
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it } from "vitest";
import { Companion, CompanionSettings } from "../src/Companion.tsx";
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
