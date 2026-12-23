import { createHash } from "node:crypto";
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

/** The sign-in tokens of agents that are handed one, each under its own account. */
export function keychainTokens(run: Run) {
  const item = (id: string) => ["-s", keychainService, "-a", `agent:${id}`];
  const get = (id: string): string | undefined => {
    try {
      return run("/usr/bin/security", ["find-generic-password", ...item(id), "-w"]).trim();
    } catch {
      return undefined;
    }
  };
  return {
    get,
    save(id: string, token: string): void {
      // The token's shape has nothing `security -i` reads as syntax; on stdin, it is never in the process list.
      run("/usr/bin/security", ["-i"], `add-generic-password -U -s ${keychainService} -a agent:${id} -w "${token}"\n`);
      if (get(id) !== token) throw new Error("the Keychain did not save the sign-in");
    },
    drop(id: string): void {
      try {
        run("/usr/bin/security", ["delete-generic-password", ...item(id)]);
      } catch {
        // Not there to delete.
      }
      if (get(id) !== undefined) throw new Error("the Keychain did not remove the sign-in");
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
