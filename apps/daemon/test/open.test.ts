import { describe, expect, it } from "vitest";
import { isEditor, openWith } from "../src/open.ts";

// Stand-ins for /usr/bin/open, so no app is launched.
describe("openWith", () => {
  it("opens only the known apps and reports a failure", async () => {
    await expect(openWith("cursor", "/a folder", "/bin/echo")).resolves.toBeUndefined();
    await expect(openWith("finder", "/a", "/usr/bin/false")).rejects.toThrow();
    expect(["vscode", "terminal", "toString", "vim", 1].map(isEditor)).toEqual([true, true, false, false, false]);
  });
});
