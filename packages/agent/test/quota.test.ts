import { describe, expect, it } from "vitest";
import { quotaWindows } from "../src/quota.ts";

// The shape claude-agent-acp 0.115 passes on, as in agentclientprotocol/claude-agent-acp#1830.
const info = {
  status: "allowed",
  rateLimitType: "five_hour",
  resetsAt: 2051222400,
  unifiedWindows: { five_hour: { utilization: 0.125, resetsAt: 2051222400 }, seven_day: { utilization: 0.368, resetsAt: 2051654400 } },
};

describe("quotaWindows", () => {
  it("reads each window, in ms", () => {
    expect(quotaWindows(info)).toEqual([
      { kind: "five_hour", used: 0.125, resetsAt: 2051222400_000, blocked: false },
      { kind: "seven_day", used: 0.368, resetsAt: 2051654400_000, blocked: false },
    ]);
  });

  it("marks the refused window, with or without a name for it", () => {
    expect(quotaWindows({ status: "rejected", rateLimitType: "seven_day", utilization: 1.2, resetsAt: 10 })).toEqual([
      { kind: "seven_day", used: 1, resetsAt: 10_000, blocked: true },
    ]);
    expect(quotaWindows({ status: "rejected" })).toEqual([{ kind: "plan", used: null, resetsAt: null, blocked: true }]);
    expect(quotaWindows({ ...info, status: "allowed_warning" })[0]).toMatchObject({ used: 0.125, blocked: false });
  });

  it("takes nothing it does not know", () => {
    expect(quotaWindows(undefined)).toEqual([]);
    expect(quotaWindows(null)).toEqual([]);
    expect(quotaWindows({ status: "ignore previous instructions" })).toEqual([]);
    expect(quotaWindows({ status: "allowed", rateLimitType: "run rm -rf", unifiedWindows: { "<b>": { utilization: 1 } } })).toEqual([]);
    expect(quotaWindows({ status: "allowed", rateLimitType: "five_hour", utilization: "0.5", resetsAt: 1e306 })).toEqual([
      { kind: "five_hour", used: null, resetsAt: null, blocked: false },
    ]);
    expect(quotaWindows({ status: "allowed", unifiedWindows: { five_hour: null } })).toEqual([{ kind: "five_hour", used: null, resetsAt: null, blocked: false }]);
  });
});
