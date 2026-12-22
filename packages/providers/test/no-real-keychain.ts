import { vi } from "vitest";

// Set up for every test file: a test that forgets its fake Keychain must not read or write the developer's own.
vi.mock("node:child_process", async (original) => {
  const real = await original<typeof import("node:child_process")>();
  const execFileSync = (file: string, ...rest: []) => {
    if (file === "/usr/bin/security") throw new Error("a test reached the real Keychain: pass a fake one");
    return real.execFileSync(file, ...rest);
  };
  return { ...real, execFileSync };
});
