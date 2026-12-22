import { execFileSync } from "node:child_process";
import { expect, it } from "vitest";
import { runFile } from "../src/index.ts";

it("never reaches the developer's own Keychain from a test", () => {
  expect(() => runFile("/usr/bin/security", ["find-generic-password", "-s", "dev.tandem.test-guard"])).toThrow("real Keychain");
  expect(execFileSync("/bin/echo", ["ok"], { encoding: "utf8" })).toBe("ok\n");
});
