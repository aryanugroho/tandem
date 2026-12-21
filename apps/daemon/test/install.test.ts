import { describe, expect, it } from "vitest";
import { runInstall } from "../src/install.ts";

describe("running an install", () => {
  it("says how it went, with what the command said last", async () => {
    expect(await runInstall(["/usr/bin/true"])).toEqual({ ok: true, message: "" });
    expect(await runInstall(["/bin/sh", "-c", "echo added 3 packages"])).toEqual({ ok: true, message: "added 3 packages" });
    expect(await runInstall(["/bin/sh", "-c", "echo EACCES: permission denied >&2; exit 1"])).toEqual({ ok: false, message: "EACCES: permission denied" });
    expect((await runInstall(["/usr/bin/false"])).ok).toBe(false);
    expect(await runInstall(["tandem-nothing"])).toEqual({ ok: false, message: "tandem-nothing is not installed. Install Node.js first, then try again." });
  });

  it("does not hand its keys to the command", async () => {
    process.env["TANDEM_TEST_API_KEY"] = "sk-secret-value";
    try {
      expect((await runInstall(["/bin/sh", "-c", "echo [$TANDEM_TEST_API_KEY]"])).message).toBe("[]");
    } finally {
      delete process.env["TANDEM_TEST_API_KEY"];
    }
  });
});
