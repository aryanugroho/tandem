import { describe, expect, it } from "vitest";
import { describeMarks, type Mark, parseAddress } from "../src/browser.ts";

describe("parseAddress", () => {
  it("makes what was typed into an address, and says which pages are on this Mac", () => {
    expect(parseAddress("localhost:5173/settings")).toEqual({ url: "http://localhost:5173/settings", local: true });
    expect(parseAddress("  127.0.0.1:3000 ")).toEqual({ url: "http://127.0.0.1:3000/", local: true });
    expect(parseAddress("2130706433:5173")).toEqual({ url: "http://127.0.0.1:5173/", local: true });
    expect(parseAddress("localhost.:3000")).toEqual({ url: "http://localhost.:3000/", local: true });
    // The CSP cannot name an IPv6 literal, so it is not shown here.
    expect(parseAddress("http://[::1]:8080/")).toEqual({ url: "http://[::1]:8080/", local: false });
    expect(parseAddress("http://localhost@evil.com/")).toEqual({ url: "http://localhost@evil.com/", local: false });
    // A name under .localhost could be the app's own address on another system, so it is not shown here.
    expect(parseAddress("http://app.localhost:1234")).toEqual({ url: "http://app.localhost:1234/", local: false });
    expect(parseAddress("localhost")).toEqual({ url: "http://localhost/", local: true });
    expect(parseAddress("example.com/docs")).toEqual({ url: "https://example.com/docs", local: false });
    expect(parseAddress("HTTP://Example.com")).toEqual({ url: "http://example.com/", local: false });
    // Only a name that is the machine itself counts: not one that merely starts or ends like it.
    expect(parseAddress("http://localhost.evil.com")).toEqual({ url: "http://localhost.evil.com/", local: false });
    expect(parseAddress("http://evil-localhost.com")).toEqual({ url: "http://evil-localhost.com/", local: false });
  });

  it("refuses anything that is not an http or https address", () => {
    for (const bad of ["file:///etc/passwd", "ftp://host/x", "javascript:alert(1)", "data:text/html,hi", "blob:x", "about:blank", "mailto:a@b.c", "JAVASCRIPT:1"]) {
      expect(parseAddress(bad)).toEqual({ error: "Only http and https addresses." });
    }
    expect(parseAddress("   ")).toEqual({ error: "Type an address." });
    expect(parseAddress("http://exa mple.com")).toEqual({ error: "That is not an address." });
  });
});

describe("describeMarks", () => {
  const marks: Mark[] = [
    { kind: "rect", points: [{ x: 0.123, y: 0.4 }, { x: 0.3, y: 0.48 }], comment: "  Save and Cancel are too close.  " },
    { kind: "arrow", points: [{ x: 0.1, y: 0.1 }, { x: 0.5, y: 0.5 }], comment: "" },
    { kind: "pen", points: [{ x: 0.2, y: 0.3 }, { x: 0.25, y: 0.35 }, { x: 0.3, y: 0.3 }], comment: "this whole card" },
    { kind: "pin", points: [{ x: 0.5, y: 0.5 }], comment: "Field labels are missing." },
    { kind: "text", points: [{ x: 0.9, y: 0.95 }], comment: "ship it" },
  ];

  it("says what each mark is and where, with what the user said, and that no screenshot goes with it", () => {
    const text = describeMarks("http://localhost:5173/settings", marks);
    expect(text.split("\n")).toEqual([
      "I'm looking at http://localhost:5173/settings in the Tandem browser and marked it up. Positions are percent of the page's width and height, from its top left.",
      "1. rectangle from 12%,40% to 30%,48%: Save and Cancel are too close.",
      "2. arrow from 10%,10% to 50%,50%",
      "3. pen stroke starting at 20%,30%: this whole card",
      "4. pin at 50%,50%: Field labels are missing.",
      "5. note at 90%,95%: ship it",
      "I did not attach a screenshot. If the page is served from a folder in this project, find its source with your own tools.",
    ]);
  });
});
