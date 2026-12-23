import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { agentProfile } from "@tandem/tools";
import { apiKey, setKey } from "@tandem/providers";
import { afterAll, describe, expect, it } from "vitest";
import { fakeKeychain } from "../../../packages/providers/test/fake-keychain.ts";
import { keychainKeep, keychainTokens, mcpSecret, saveMcpSecret } from "../src/mcp-keychain.ts";
import { sealedRun } from "../src/sealed.ts";

const root = realpathSync(mkdtempSync(path.join(tmpdir(), "tandem-sealed-")));
afterAll(() => rmSync(root, { recursive: true, force: true }));
const keyFile = path.join(root, "keychain.key");
const add = (account: string) => ["-s", "dev.tandem.app", "-a", account, "-w"];

describe("sealedRun", () => {
  it("keeps every kind of value so that reading the Keychain alone gives nothing", () => {
    const chain = fakeKeychain();
    const run = sealedRun(chain.run, keyFile, true);
    setKey("anthropic", "sk-ant-api03-secret", run);
    const long = "m".repeat(3000);
    saveMcpSecret(run, "TOKEN", long);
    keychainTokens(run).save("claude", "sk-ant-oat01-secret");
    const oauth = keychainKeep(run, "server");
    const saved = { tokens: { access_token: "a".repeat(5000), token_type: "Bearer" } };
    oauth.write(saved);
    expect(Object.keys(chain.items).length).toBeGreaterThan(4);
    for (const item of Object.values(chain.items)) expect(item).toMatch(/^sealed1\.[\w-]+$/);
    expect(apiKey("anthropic", {}, run)).toBe("sk-ant-api03-secret");
    expect(mcpSecret(run, "TOKEN")).toBe(long);
    expect(keychainTokens(run).get("claude")).toBe("sk-ant-oat01-secret");
    expect(oauth.read()).toEqual(saved);
    expect(statSync(keyFile).mode & 0o777).toBe(0o600);
    // Nothing is handed to `security -i`, whose lines are cut.
    expect(chain.calls.some((call) => call.args[0] === "-i")).toBe(false);
    // Without the key, or moved to another account, an item is no value at all.
    expect(apiKey("anthropic", {}, sealedRun(chain.run, path.join(root, "other.key"), true))).toBeUndefined();
    chain.items["openai"] = chain.items["anthropic"]!;
    expect(apiKey("openai", {}, run)).toBeUndefined();
    keychainTokens(run).drop("claude");
    expect(chain.items["agent:claude"]).toBeUndefined();
  });

  it("seals a value an earlier build or a person left, but never takes a sign-in that way", () => {
    const chain = fakeKeychain({ anthropic: "sk-ant-api03-old", "mcp:HAND": "by-hand", "agent:claude": "sk-ant-oat01-planted" });
    const run = sealedRun(chain.run, keyFile, true);
    expect(apiKey("anthropic", {}, run)).toBe("sk-ant-api03-old");
    expect(chain.items["anthropic"]).toMatch(/^sealed1\./);
    expect(apiKey("anthropic", {}, run)).toBe("sk-ant-api03-old");
    expect(mcpSecret(run, "HAND")).toBe("by-hand");
    expect(chain.items["mcp:HAND"]).toMatch(/^sealed1\./);
    expect(keychainTokens(run).get("claude")).toBeUndefined();
    expect(chain.items["agent:claude"]).toBe("sk-ant-oat01-planted");
  });

  it("only reads where its key is not the real one, or the item cannot be rewritten", () => {
    const chain = fakeKeychain({ anthropic: "sk-ant-api03-old" });
    expect(apiKey("anthropic", {}, sealedRun(chain.run, path.join(root, "dev.key"), false))).toBe("sk-ant-api03-old");
    expect(chain.items).toEqual({ anthropic: "sk-ant-api03-old" });
    const stuck = sealedRun((file, args, input) => {
      if (args[0] === "add-generic-password") throw new Error("locked");
      return chain.run(file, args, input);
    }, keyFile, true);
    expect(apiKey("anthropic", {}, stuck)).toBe("sk-ant-api03-old");
    expect(() => stuck("/usr/bin/security", ["-i"], "delete-keychain\n")).toThrow("does not write that");
  });

  it("keeps its key from an agent that has the Keychain open", () => {
    // As start() lays them out: the data is denied to agents, and the key lies in it.
    const data = path.join(root, "data");
    mkdirSync(data);
    writeFileSync(path.join(data, "keychain.key"), "k");
    const access = { profile: path.join(root, "agents", "agy"), securityTool: true, locked: [] };
    const rules = agentProfile({ folders: [], rules: [], allowedHosts: [], denied: [data] }, path.join(root, "temporary"), access);
    const reads = (file: string) => spawnSync("/usr/bin/sandbox-exec", ["-p", rules, "/bin/cat", file]).status === 0;
    expect(reads(keyFile)).toBe(true);
    expect(reads(path.join(data, "keychain.key"))).toBe(false);
  });
});
