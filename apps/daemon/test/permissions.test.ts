import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { defaultPermissions, heldBack, type ModelProvider } from "@tandem/core";
import { openStore } from "@tandem/store";
import { decide } from "@tandem/tools";
import { afterAll, describe, expect, it, vi } from "vitest";
import { createPermissions } from "../src/permissions.ts";

const root = mkdtempSync(path.join(tmpdir(), "tandem-permissions-"));
afterAll(() => rmSync(root, { recursive: true, force: true }));

let files = 0;
function setup(hasKey = true) {
  const store = openStore(":memory:");
  const session = store.createSession(null);
  const file = path.join(root, `${++files}.json`);
  const service = createPermissions({ file, store, hasKey: () => hasKey });
  const spend = (cost: number) => store.addEvent(session.id, null, { type: "usage", inputTokens: 1, outputTokens: 1, cost });
  const stream = vi.fn(() => [] as never);
  const provider: ModelProvider = { stream };
  const call = (model: string) => service.guard(model, provider).stream({ system: "", messages: [], tools: [], signal: new AbortController().signal });
  return { service, file, spend, stream, call };
}

describe("permissions", () => {
  it("starts strict, with the limit on only once there is a key", () => {
    expect(setup().service.settings()).toEqual({ ...defaultPermissions, limitSpend: true, dailyLimitUsd: 5 });
    expect(setup(false).service.settings().limitSpend).toBe(false);
  });

  it("saves known values and refuses others", () => {
    const { service, file } = setup();
    expect(service.save({ commands: "never", limitSpend: false, dailyLimitUsd: 2.5 })).toMatchObject({ commands: "never", limitSpend: false, dailyLimitUsd: 2.5 });
    expect(service.choices().commands).toBe("never");
    for (const bad of [{ commands: "allow" }, { dailyLimitUsd: -1 }, { dailyLimitUsd: "5" }, { dailyLimitUsd: 1e9 }, { limitSpend: "no" }]) {
      expect(service.save(bad)).toBeNull();
    }
    // A client cannot add to today's allowance by saving it.
    service.save({ extra: { day: new Date().toDateString(), usd: 100 } });
    expect(JSON.parse(readFileSync(file, "utf8"))).not.toHaveProperty("extra");
  });

  it("fails on a broken file rather than falling back to the defaults", () => {
    const { service, file } = setup();
    for (const content of ['{"commands":"always"}', '{"extra":{"day":1,"usd":2}}', '{"extra":null}', "{"]) {
      writeFileSync(file, content);
      expect(() => service.choices()).toThrow("not allowed");
    }
  });

  it("holds priced calls at the limit, until a dollar is allowed for today", () => {
    const { service, spend, stream, call } = setup();
    spend(5.01);
    expect(() => call("anthropic:claude-test")).toThrow(heldBack);
    // Other prices are unknown, so nothing is counted or held there.
    call("openai-compatible:local");
    // Room is a dollar past what was already spent, not past the old limit.
    expect(service.allow()).toEqual({ limited: true, limitUsd: expect.closeTo(6.01), spentUsd: 5.01 });
    call("anthropic:claude-test");
    spend(1.5);
    expect(() => call("anthropic:claude-test")).toThrow(heldBack);
    expect(service.allow().limitUsd).toBeCloseTo(7.51);
    service.save({ dailyLimitUsd: 1 });
    expect(service.spend().limitUsd).toBeCloseTo(3.51);
    service.save({ limitSpend: false });
    call("anthropic:claude-test");
    expect(stream).toHaveBeenCalledTimes(3);
  });

  it("applies a choice made stricter to a turn already running", () => {
    const { service } = setup();
    const running = service.choices();
    service.save({ trustedWrites: "ask" });
    expect(running.trustedWrites).toBe("ask");
  });

  it("forgets yesterday's allowance", () => {
    const { service, file } = setup();
    writeFileSync(file, JSON.stringify({ extra: { day: "Mon Jan 01 2001", usd: 9 } }));
    expect(service.spend().limitUsd).toBe(5);
  });

  it("cannot be loosened by an agent's own write", () => {
    const { file } = setup();
    const policy = { folders: [{ path: root, access: "rw" as const, trusted: true }], rules: [], allowedHosts: [], denied: [root] };
    expect(decide("executor", { type: "write", path: file }, policy).kind).toBe("deny");
  });
});
