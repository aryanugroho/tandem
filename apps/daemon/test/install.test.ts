import { describe, expect, it } from "vitest";
import { isNewer, parseVersions } from "../src/install.ts";

describe("isNewer", () => {
  it("compares releases by number, not by text, and is false when either is unknown", () => {
    expect(isNewer("1.10.0", "1.9.9")).toBe(true);
    expect(isNewer("2.0.0", "1.99.99")).toBe(true);
    expect(isNewer("1.2.3", "1.2.3")).toBe(false);
    expect(isNewer("1.2.3", "1.3.0")).toBe(false);
    expect(isNewer("1.0.1", "1.0.0")).toBe(true);
    expect(isNewer(null, "1.0.0")).toBe(false);
    expect(isNewer("1.0.0", null)).toBe(false);
  });
});

describe("parseVersions", () => {
  it("takes the versions npm named, and null for what it did not say", () => {
    const listed = JSON.stringify({ dependencies: { "@x/a": { version: "1.2.3" } } });
    expect(parseVersions("@x/a", listed, "1.3.0\n")).toEqual({ installed: "1.2.3", latest: "1.3.0" });
    expect(parseVersions("@x/a", "{}", "")).toEqual({ installed: null, latest: null });
    expect(parseVersions("@x/a", "not json", "npm ERR! 404")).toEqual({ installed: null, latest: null });
    expect(parseVersions("@x/a", JSON.stringify({ dependencies: { "@x/a": { version: "next" } } }), "1.0.0-beta")).toEqual({ installed: null, latest: "1.0.0-beta" });
  });
});
