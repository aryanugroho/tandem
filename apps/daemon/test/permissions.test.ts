import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { defaultGuard, defaultPermissions, heldBack, type ModelProvider } from "@tandem/core";
import { openStore } from "@tandem/store";
import { decide } from "@tandem/tools";
import { afterAll, describe, expect, it, vi } from "vitest";
import { createPermissions } from "../src/permissions.ts";
import { createQuota } from "../src/quota.ts";

const root = mkdtempSync(path.join(tmpdir(), "tandem-permissions-"));
afterAll(() => rmSync(root, { recursive: true, force: true }));

let files = 0;
function setup(limited = true) {
  const store = openStore(":memory:");
  const session = store.createSession(null);
  const file = path.join(root, `${++files}.json`);
  const service = createPermissions({ file, store });
  // The user names the amount and turns the limit on; nothing does it for them.
  if (limited) service.save({ limitSpend: true, dailyLimitUsd: 5 });
  const spend = (cost: number) => store.addEvent(session.id, null, { type: "usage", inputTokens: 1, outputTokens: 1, cost });
  const stream = vi.fn(() => [] as never);
  const provider: ModelProvider = { stream };
  const call = (model: string) => service.guard(model, provider).stream({ system: "", messages: [], tools: [], signal: new AbortController().signal });
  return { service, file, spend, stream, call, store, session };
}

describe("permissions", () => {
  it("starts strict, with the limit off until the user sets an amount and turns it on", () => {
    const { service, spend, call } = setup(false);
    expect(service.settings()).toEqual({ ...defaultPermissions, ...defaultGuard, limitSpend: false, dailyLimitUsd: 0 });
    // A key and spend change nothing by themselves.
    spend(50);
    call("anthropic:claude-test");
    expect(service.save({ limitSpend: true })).toBeNull();
    expect(service.save({ limitSpend: true, dailyLimitUsd: 0 })).toBeNull();
    expect(service.save({ dailyLimitUsd: 5 })).toMatchObject({ limitSpend: false, dailyLimitUsd: 5 });
    expect(service.save({ limitSpend: true })).toMatchObject({ limitSpend: true });
    expect(() => call("anthropic:claude-test")).toThrow(heldBack);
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

  it("says whether the limit leaves room for more, counting a dollar allowed for today", () => {
    expect(setup(false).service.room(1000)).toBe(true);
    const { service, spend } = setup();
    spend(4);
    expect(service.room(1)).toBe(true);
    expect(service.room(1.01)).toBe(false);
    service.allow();
    expect(service.room(2)).toBe(true);
    service.save({ limitSpend: false });
    expect(service.room(1000)).toBe(true);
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

  it("does not hold every call for a saved limit that is on with no amount", () => {
    const { file, call, stream, spend } = setup(false);
    spend(1);
    writeFileSync(file, JSON.stringify({ limitSpend: true, dailyLimitUsd: 0 }));
    call("anthropic:claude-test");
    expect(stream).toHaveBeenCalledTimes(1);
  });

  it("applies a choice made stricter to a turn already running", () => {
    const { service } = setup();
    const running = service.choices();
    service.save({ mode: "manual" });
    expect(running.mode).toBe("manual");
    // A copy keeps the choices: a missing one would fall back to allowing.
    expect({ ...running }).toEqual({ ...defaultPermissions, mode: "manual" });
  });

  it("starts new chats in Auto, and in Manual for a user who had asked for every write", () => {
    const { service, file } = setup(false);
    expect(service.settings().mode).toBe("auto");
    writeFileSync(file, JSON.stringify({ trustedWrites: "ask" }));
    expect(service.settings().mode).toBe("manual");
    expect(service.save({ mode: "bypass" })!.mode).toBe("bypass");
    expect(service.settings().mode).toBe("bypass");
    expect(service.save({ mode: "yolo" })).toBeNull();
  });

  it("forgets yesterday's allowance", () => {
    const { service, file } = setup();
    writeFileSync(file, JSON.stringify({ dailyLimitUsd: 5, extra: { day: "Mon Jan 01 2001", usd: 9 } }));
    expect(service.spend().limitUsd).toBe(5);
  });

  it("cannot be loosened by an agent's own write", () => {
    const { file } = setup();
    const policy = { folders: [{ path: root, access: "rw" as const, trusted: true }], rules: [], allowedHosts: [], denied: [root] };
    expect(decide("executor", { type: "write", path: file }, policy).kind).toBe("deny");
  });
});

describe("the quota guard", () => {
  const hour = 3_600_000;
  function guarded(window: { used: number | null; resetsAt?: number | null; blocked?: boolean }) {
    const made = setup();
    const { resetsAt = Date.now() + hour, blocked = false, used } = window;
    made.store.addEvent(made.session.id, null, { type: "quota", agent: "Claude Code", windows: [{ kind: "five_hour", used, resetsAt, blocked }] });
    return { ...made, quota: createQuota(made.store, made.service) };
  }

  it("holds a thread on a window that is almost out, until the user goes on", () => {
    const { quota, store } = guarded({ used: 0.95 });
    expect(quota.held("Claude Code")).toContain("held back");
    expect(quota.held("Codex CLI")).toBeNull();
    store.passQuota("Claude Code");
    expect(quota.held("Claude Code")).toBeNull();
    expect(quota.read()).toMatchObject({ ...defaultGuard, windows: [{ passed: true }] });
  });

  it("lets it run below the line, after the reset, or when told to keep going", () => {
    expect(guarded({ used: 0.9 }).quota.held("Claude Code")).toBeNull();
    expect(guarded({ used: null }).quota.held("Claude Code")).toBeNull();
    expect(guarded({ used: 1, resetsAt: Date.now() - 1 }).quota.held("Claude Code")).toBeNull();
    expect(guarded({ used: 1, resetsAt: null }).quota.held("Claude Code")).toBeNull();
    const { quota, service } = guarded({ used: 0.99 });
    expect(service.save({ atLimit: "continue", warnAt: 90 })).toMatchObject({ atLimit: "continue", warnAt: 90 });
    expect(quota.held("Claude Code")).toBeNull();
    expect(service.save({ warnAt: 85 })).toBeNull();
    // The order to switch in is kept until it is emptied.
    expect(service.save({ order: ["codex", "claude"] })).toMatchObject({ order: ["codex", "claude"] });
    expect(quota.read().order).toEqual(["codex", "claude"]);
    for (const order of ["codex", [1], ["../x"]]) expect(service.save({ order })).toBeNull();
    expect(service.save({ order: [] })).not.toHaveProperty("order");
  });

  it("holds a refused plan until told to try, and again after the next refusal", () => {
    const { quota, service, store, session } = guarded({ used: null, blocked: true });
    service.save({ atLimit: "continue" });
    expect(quota.held("Claude Code")).toContain("held back");
    store.passQuota("Claude Code");
    expect(quota.held("Claude Code")).toBeNull();
    const [window] = store.quota();
    const report = (blocked: boolean) =>
      store.addEvent(session.id, null, { type: "quota", agent: "Claude Code", windows: [{ kind: "five_hour", used: null, resetsAt: window!.resetsAt, blocked }] });
    report(false);
    report(true);
    expect(quota.held("Claude Code")).toContain("held back");
  });
});
