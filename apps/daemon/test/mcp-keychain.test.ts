import type { Run } from "@tandem/providers";
import { describe, expect, it } from "vitest";
import { keychainKeep, mcpSecret, saveMcpSecret, secretShape } from "../src/mcp-keychain.ts";
import { fakeKeychain } from "../../../packages/providers/test/fake-keychain.ts";

describe("a sign-in in the Keychain", () => {
  it("is split into lines `security -i` can read, as letters and digits only", () => {
    const { run, items, calls } = fakeKeychain();
    const count = () => Object.keys(items).length;
    const keep = keychainKeep(run, "server:abc");
    expect(keep.read()).toEqual({});
    const long = { tokens: { access_token: `a"b\n${"x".repeat(5_000)}`, token_type: "Bearer" } };
    keep.write(long);
    expect(count()).toBeGreaterThan(1);
    expect(keep.read()).toEqual(long);
    for (const { input } of calls.filter((call) => call.args[0] === "-i")) {
      expect(input).toMatch(/^add-generic-password -U -s dev\.tandem\.app -a mcp-oauth:[0-9a-f]{64}:\d -w "[\w-]{1,3000}"\n$/);
    }
    // A shorter one leaves nothing of the longer behind.
    keep.write({ client: { client_id: "c" } });
    expect(count()).toBe(1);
    expect(keychainKeep(run, "server:changed").read()).toEqual({});
    keep.clear();
    expect(count()).toBe(0);
  });

  it("says when nothing was saved, and reads a broken item as signed out", () => {
    const nothing: Run = () => {
      throw new Error("not found");
    };
    const lost: Run = (_file, args) => (args[0] === "-i" ? "" : nothing("", []));
    expect(() => keychainKeep(lost, "k").write({ client: { client_id: "c" } })).toThrow("did not save");
    expect(() => keychainKeep(lost, "k").write({ client: { client_id: "x".repeat(60_000) } })).toThrow("too large");
    // Always there and never readable: the reading and the clearing still end.
    const stuck = keychainKeep(() => "%%%", "k");
    expect(stuck.read()).toEqual({});
    stuck.clear();
  });

  it("saves a server's key on stdin, and says when it did not stick", () => {
    const { run, items, calls } = fakeKeychain();
    expect(mcpSecret(run, "ACME_TOKEN")).toBeUndefined();
    saveMcpSecret(run, "ACME_TOKEN", "abc-123");
    expect(items["mcp:ACME_TOKEN"]).toBe("abc-123");
    expect(mcpSecret(run, "ACME_TOKEN")).toBe("abc-123");
    expect(calls.flatMap((call) => call.args)).not.toContain("abc-123");
    expect(() => saveMcpSecret(() => "", "ACME_TOKEN", "abc-123")).toThrow("did not save");
    expect(['a"b', "a'b", "a b", "a\\b", "a\nb", ""].filter((value) => secretShape.test(value))).toEqual([]);
  });
});
