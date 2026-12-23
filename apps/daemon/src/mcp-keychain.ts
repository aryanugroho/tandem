import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import type { OAuthKeep, OAuthSaved } from "@tandem/agent";
import { keychainService, type Run } from "@tandem/providers";

// Printable ASCII without spaces, quotes and backslash, which `security -i` would read as syntax.
export const secretShape = /^[!#-&(-[\]-~]{1,3000}$/;

/** A value a server reads, saved under an MCP account of its name. */
export function mcpSecret(run: Run, name: string): string | undefined {
  try {
    return run("/usr/bin/security", ["find-generic-password", "-s", keychainService, "-a", `mcp:${name}`, "-w"]).trim();
  } catch {
    return undefined;
  }
}

/** The caller has checked `name` as a variable name and `value` against `secretShape`. */
export function saveMcpSecret(run: Run, name: string, value: string): void {
  // On stdin, so it is never in the process list.
  run("/usr/bin/security", ["-i"], `add-generic-password -U -s ${keychainService} -a mcp:${name} -w "${value}"\n`);
  if (mcpSecret(run, name) !== value) throw new Error("the Keychain did not save the key");
}

/**
 * The sign-in tokens of agents that are handed one, each under its own account. They are encrypted there: an agent
 * that needs the Keychain for its own sign-in can read any item in it, but never `keyFile`, which lies in Tandem's
 * own data, closed to every agent.
 */
export function keychainTokens(run: Run, keyFile: string) {
  const item = (id: string) => ["-s", keychainService, "-a", `agent:${id}`];
  const held = (id: string): string | undefined => {
    try {
      return run("/usr/bin/security", ["find-generic-password", ...item(id), "-w"]).trim();
    } catch {
      return undefined;
    }
  };
  const key = (): Buffer => {
    try {
      return readFileSync(keyFile);
    } catch {
      const made = randomBytes(32);
      writeFileSync(keyFile, made, { mode: 0o600, flag: "wx" });
      return made;
    }
  };
  // The account is part of what is checked, so one agent's item cannot stand in for another's.
  const seal = (id: string, token: string) => {
    const iv = randomBytes(12);
    const cipher = createCipheriv("aes-256-gcm", key(), iv).setAAD(Buffer.from(id));
    return Buffer.concat([iv, cipher.update(token), cipher.final(), cipher.getAuthTag()]).toString("base64url");
  };
  return {
    /** Nothing, so it asks for a new sign-in, when the item was not sealed with this Tandem's key. */
    get(id: string): string | undefined {
      const sealed = held(id);
      if (sealed === undefined) return undefined;
      try {
        const bytes = Buffer.from(sealed, "base64url");
        const decipher = createDecipheriv("aes-256-gcm", key(), bytes.subarray(0, 12), { authTagLength: 16 }).setAAD(Buffer.from(id));
        decipher.setAuthTag(bytes.subarray(-16));
        return Buffer.concat([decipher.update(bytes.subarray(12, -16)), decipher.final()]).toString();
      } catch {
        return undefined;
      }
    },
    save(id: string, token: string): void {
      const sealed = seal(id, token);
      // Only letters, digits, "-" and "_", which `security -i` reads as nothing else; on stdin, it is never in the process list.
      run("/usr/bin/security", ["-i"], `add-generic-password -U -s ${keychainService} -a agent:${id} -w "${sealed}"\n`);
      if (held(id) !== sealed) throw new Error("the Keychain did not save the sign-in");
    },
    drop(id: string): void {
      try {
        run("/usr/bin/security", ["delete-generic-password", ...item(id)]);
      } catch {
        // Not there to delete.
      }
      if (held(id) !== undefined) throw new Error("the Keychain did not remove the sign-in");
    },
  };
}
export type AgentTokens = ReturnType<typeof keychainTokens>;

// `security -i` reads lines of limited length, and tokens can be longer than one.
const piece = 3_000;
const pieces = 16;

/** One server definition's sign-in, in the Keychain. A changed definition is another one and starts signed out. */
export function keychainKeep(run: Run, definition: string): OAuthKeep {
  // shortcut: the sign-in of a definition that changed stays in the Keychain unused; clear it when lists are pruned.
  const account = `mcp-oauth:${createHash("sha256").update(definition).digest("hex")}`;
  const item = (index: number) => ["-s", keychainService, "-a", `${account}:${index}`];

  const text = () => {
    let found = "";
    for (let index = 0; index < pieces; index++) {
      try {
        found += run("/usr/bin/security", ["find-generic-password", ...item(index), "-w"]).trim();
      } catch {
        break;
      }
    }
    return found;
  };
  const clear = () => {
    for (let index = 0; index < pieces; index++) {
      try {
        run("/usr/bin/security", ["delete-generic-password", ...item(index)]);
      } catch {
        break;
      }
    }
  };

  return {
    read(): OAuthSaved {
      try {
        return JSON.parse(Buffer.from(text(), "base64url").toString()) as OAuthSaved;
      } catch {
        return {};
      }
    },
    write(saved) {
      // Only letters, digits, "-" and "_": nothing a server said can end the command or start another.
      const value = Buffer.from(JSON.stringify(saved)).toString("base64url");
      if (value.length > piece * pieces) throw new Error("this sign-in is too large to keep");
      clear();
      for (let index = 0; index * piece < value.length; index++) {
        const part = value.slice(index * piece, (index + 1) * piece);
        // On stdin, so it is never in the process list.
        run("/usr/bin/security", ["-i"], `add-generic-password -U -s ${keychainService} -a ${account}:${index} -w "${part}"\n`);
      }
      if (text() !== value) throw new Error("the Keychain did not save the sign-in");
    },
    clear,
  };
}
