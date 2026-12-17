import { describe, expect, it } from "vitest";
import { isEditor, openPage, openWith } from "../src/open.ts";

// Stand-ins for /usr/bin/open, so no app is launched.
describe("openPage", () => {
  it("passes the address as one argument", async () => {
    await expect(openPage("https://a.example/?q=a b;c", "/bin/echo")).resolves.toBeUndefined();
    await expect(openPage("https://a.example", "/usr/bin/false")).rejects.toThrow();
  });
});

describe("openWith", () => {
  it("opens only the known apps and reports a failure", async () => {
    await expect(openWith("cursor", "/a folder", "/bin/echo")).resolves.toBeUndefined();
    await expect(openWith("finder", "/a", "/usr/bin/false")).rejects.toThrow();
    expect(["vscode", "terminal", "toString", "vim", 1].map(isEditor)).toEqual([true, true, false, false, false]);
  });
});
