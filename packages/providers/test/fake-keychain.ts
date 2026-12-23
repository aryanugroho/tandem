import type { Run } from "../src/index.ts";

/** Stands in for `security`: no test reaches the real Keychain. */
export function fakeKeychain(items: Record<string, string> = {}) {
  const calls: { args: string[]; input: string | undefined }[] = [];
  const run: Run = (_file, args, input) => {
    calls.push({ args, input });
    if (args[0] === "-i") {
      const [, account, key] = /-a (\S+) -w "(.*)"\n$/.exec(input!)!;
      items[account!] = key!;
      return "";
    }
    const account = args[args.indexOf("-a") + 1]!;
    if (args[0] === "add-generic-password") {
      items[account] = args[args.indexOf("-w") + 1]!;
      return "";
    }
    if (!(account in items)) throw new Error("not found");
    if (args[0] === "delete-generic-password") delete items[account];
    return `${items[account]}\n`;
  };
  return { run, items, calls };
}
