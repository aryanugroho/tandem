import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import type { Run } from "@tandem/providers";

const mark = "sealed1.";

/**
 * `security` with every value Tandem keeps encrypted in its item. An agent that needs the Keychain for its own
 * sign-in can read any item in it, but never `keyFile`, which lies in Tandem's own data, closed to every agent.
 * `reseal` is off where the key is not the one the real items are sealed with, so they are only read.
 */
export function sealedRun(run: Run, keyFile: string, reseal: boolean): Run {
  const key = (): Buffer => {
    try {
      return readFileSync(keyFile);
    } catch {
      const made = randomBytes(32);
      writeFileSync(keyFile, made, { mode: 0o600, flag: "wx" });
      return made;
    }
  };
  // The account is part of what is checked, so one item cannot stand in for another.
  const seal = (account: string, value: string) => {
    const iv = randomBytes(12);
    const cipher = createCipheriv("aes-256-gcm", key(), iv).setAAD(Buffer.from(account));
    return mark + Buffer.concat([iv, cipher.update(value), cipher.final(), cipher.getAuthTag()]).toString("base64url");
  };
  const open = (account: string, sealed: string) => {
    const bytes = Buffer.from(sealed.slice(mark.length), "base64url");
    const decipher = createDecipheriv("aes-256-gcm", key(), bytes.subarray(0, 12), { authTagLength: 16 }).setAAD(Buffer.from(account));
    decipher.setAuthTag(bytes.subarray(-16));
    return Buffer.concat([decipher.update(bytes.subarray(12, -16)), decipher.final()]).toString();
  };
  // Encrypted, the value may be seen in the process list, so it goes as an argument: `security -i` cuts long lines.
  const keep = (file: string, service: string, account: string, value: string) =>
    run(file, ["add-generic-password", "-U", "-s", service, "-a", account, "-w", seal(account, value)]);
  return (file, args, input) => {
    if (args[0] === "-i") {
      const line = /^add-generic-password -U -s (\S+) -a (\S+) -w "([^"\n]*)"\n$/.exec(input!);
      if (!line) throw new Error("Tandem does not write that to the Keychain");
      return keep(file, line[1]!, line[2]!, line[3]!);
    }
    const out = run(file, args, input);
    if (args[0] !== "find-generic-password") return out;
    const account = args[args.indexOf("-a") + 1]!;
    const value = out.trim();
    if (value.startsWith(mark)) return open(account, value);
    // Saved by an earlier build, or by hand. A sign-in is never taken that way: an agent could have put its own there.
    if (account.startsWith("agent:")) throw new Error("that sign-in was not sealed by Tandem");
    if (reseal) {
      try {
        keep(file, args[args.indexOf("-s") + 1]!, account, value);
      } catch {
        // It still works as it is, and is tried again at the next read.
      }
    }
    return value;
  };
}
