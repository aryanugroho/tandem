import { homedir } from "node:os";
import path from "node:path";
import { canonicalPath, isInside } from "./paths.ts";
import type { Policy } from "./policy.ts";
import { executableFiles, executableFolders, instructionFiles } from "./protected.ts";

/** Where credentials live in a home folder. Commands cannot read or change them. */
const homeSecrets = [
  ".ssh", ".aws", ".gnupg", ".azure", ".kube", ".netrc", ".npmrc", ".git-credentials", ".docker/config.json",
  ".config/gcloud", ".config/gh", ".codex", ".gemini", ".claude/.credentials.json", ".claude/ide", "Library/Keychains",
  ".pypirc", ".cargo/credentials", ".cargo/credentials.toml", ".vault-token", ".terraform.d", ".okta", ".config/op",
  ".config/configstore", ".supabase", ".local/share/com.vercel.cli", "Library/Application Support/com.vercel.cli",
  "Library/Application Support/Tandem Agents",
  // Other tools' MCP settings, which can hold tokens written out.
  ".cursor/mcp.json", ".codeium", "Library/Application Support/Claude", "Library/Application Support/Code/User/mcp.json",
];

const quoted = (value: string) => JSON.stringify(value);
// Inside another sandbox some folders cannot even be resolved; the path as given still names them.
function resolved(folder: string): string {
  try {
    return canonicalPath(folder);
  } catch {
    return folder;
  }
}
const under = (folder: string) => `(subpath ${quoted(resolved(folder))})`;
// The sandbox matches case exactly while macOS volumes do not, so every letter matches both.
const anyCase = (text: string) => text.replace(/[a-z]/g, (letter) => `[${letter}${letter.toUpperCase()}]`);
const matching = (folder: string, pattern: string) => `(require-all ${under(folder)} (regex #"${pattern}"))`;

/** Never read inside a project, the same files the read tools refuse. */
const secretFiles = [
  `/${anyCase("\\.env")}(\\.[^/]*)?$`,
  `/(${anyCase("keys")}|\\.${anyCase("ssh")}|\\.${anyCase("aws")}|\\.${anyCase("gnupg")}|\\.${anyCase("tandem")})(/|$)`,
  `/(${anyCase("\\.netrc")}|${anyCase("\\.npmrc")}|${anyCase("\\.git-credentials")}|${anyCase("\\.pgpass")}|${anyCase("\\.dev\\.vars")}|${anyCase("credentials\\.json")}|${anyCase("service-account")}[^/]*\\.${anyCase("json")}|${anyCase("id_")}[^/]*)$`,
  `\\.(${anyCase("pem")}|${anyCase("key")}|${anyCase("p12")}|${anyCase("pfx")}|${anyCase("tfstate")})$`,
];
const templates = `/${anyCase("\\.env")}\\.(${anyCase("example")}|${anyCase("sample")}|${anyCase("template")})$`;

const names = (list: string[]) => list.map((name) => anyCase(name.replaceAll(".", "\\."))).join("|");

/** Never written by a command. */
const protectedFiles = [
  `/(${names(executableFolders)})(/|$)`,
  `/(${names([...executableFiles, ...instructionFiles])})$`,
  // The entry itself: moving it aside, or a "gitdir:" file in its place, would get around the next rule.
  `/${names([".git"])}$`,
  // At any depth: submodules and worktrees keep hooks and config further down. `commondir` and
  // `gitdir` send git, the user's own included, somewhere else for its config.
  `/${names([".git"])}/(.*/)?(${anyCase("hooks")}(/|$)|(${anyCase("config")}[^/]*|${anyCase("commondir")}|${anyCase("gitdir")})$)`,
];

// Closed by default, after the Codex CLI and Claude Code sandboxes: no job creation, Apple events,
// app launching or system services beyond these.
const base = [
  "(version 1)",
  "(deny default)",
  "(allow process-exec)",
  "(allow process-fork)",
  "(allow signal (target same-sandbox))",
  "(allow process-info* (target same-sandbox))",
  "(allow sysctl-read)",
  '(allow iokit-open (iokit-registry-entry-class "RootDomainUserClient"))',
  "(allow ipc-posix-sem)",
  `(allow mach-lookup ${["system.opendirectoryd.libinfo", "system.opendirectoryd.membership", "bsd.dirhelper", "system.logger", "logd", "system.notification_center", "PowerManagement.control"].map((name) => `(global-name "com.apple.${name}")`).join(" ")})`,
  "(allow file-read*)",
];

// Listening and connecting are allowed separately: a local address filter would match outbound too.
const localNetwork = [
  '(allow network-bind network-inbound (local ip "localhost:*"))',
  '(allow network-outbound (remote ip "localhost:*"))',
];
// The one Unix socket is name lookup; others, such as Docker's, stay closed.
const fullNetwork = [
  '(allow network-bind network-inbound (local ip "*:*"))',
  '(allow network-outbound (remote ip "*:*") (literal "/private/var/run/mDNSResponder"))',
  '(allow system-socket (require-all (socket-domain AF_SYSTEM) (socket-protocol 2)))',
  `(allow mach-lookup ${["trustd.agent", "TrustEvaluationAgent", "networkd", "SystemConfiguration.DNSConfiguration", "SystemConfiguration.configd"].map((name) => `(global-name "com.apple.${name}")`).join(" ")})`,
];

/** Who may write what inside the project: the rules commands and agent processes share. */
function folderRules(policy: Policy, extra: string[]): string[] {
  const folders = policy.folders.map((folder) => folder.path);
  const filesOnly = policy.fileToolsOnly ?? [];
  const writable = policy.folders.filter((folder) => folder.access === "rw" && !filesOnly.includes(folder.path)).map((folder) => folder.path);
  const readOnly = policy.folders.filter((folder) => folder.access === "ro" || filesOnly.includes(folder.path)).map((folder) => folder.path);
  const closed = (policy.closed ?? []).map(resolved);
  const open = (list: string[]) => list.filter((folder) => closed.some((outer) => isInside(outer, resolved(folder))));
  return [
    `(allow file-write* ${[...writable.map(under), ...extra].join(" ")})`,
    '(allow file-write* (literal "/dev/null") (literal "/dev/zero") (literal "/dev/dtracehelper"))',
    ...closed.map((folder) => `(deny file-read* file-write* ${under(folder)})`),
    ...open(folders).map((folder) => `(allow file-read* ${under(folder)})`),
    ...open(writable).map((folder) => `(allow file-write* ${under(folder)})`),
    ...readOnly.map((folder) => `(deny file-write* ${under(folder)})`),
    // A writable folder inside a read-only one (a project in the folder the user keeps their work in) stays writable.
    ...writable.filter((folder) => readOnly.some((outer) => isInside(resolved(outer), resolved(folder)))).map((folder) => `(allow file-write* ${under(folder)})`),
    ...(policy.guarded ?? []).map((folder) => `(deny file-write* ${under(folder)})`),
    ...writable.flatMap((folder) => protectedFiles.map((pattern) => `(deny file-write* ${matching(folder, pattern)})`)),
    ...folders.flatMap((folder) => [
      ...secretFiles.map((pattern) => `(deny file-read* file-write* ${matching(folder, pattern)})`),
      `(allow file-read* ${matching(folder, templates)})`,
    ]),
  ];
}

/**
 * A macOS Seatbelt profile for one command. It can read the system, write in the writable project
 * folders and its own temporary folder, and reach only this machine unless `network` was approved.
 * Later rules win.
 */
export function sandboxProfile(policy: Policy, temporary: string, network: boolean): string {
  const secrets = homeSecrets.map((name) => under(path.join(homedir(), name)));
  const rules = [
    ...base,
    ...folderRules(policy, [under(temporary)]),
    // Tandem's own data holds the launch token; with it a command could approve itself.
    `(deny file-read* file-write* ${[...secrets, ...(policy.denied ?? []).map(under)].join(" ")})`,
    ...(network ? fullNetwork : localNetwork),
  ];
  return rules.join("\n");
}

/** What an agent's own process needs outside the project. */
export type AgentAccess = {
  /** A folder of Tandem's own for its sign-in, sessions and settings. Nothing there steers the user's own CLI. */
  profile: string;
  /** Whether it reads its sign-in from the Keychain, which can give it other items too. */
  securityTool: boolean;
  /** Settings, hooks and instructions in the profile: what one thread wrote there would steer later ones. */
  locked: string[];
  /** A folder elsewhere it may only read: what Tandem hands this one run. */
  readable?: string;
};

// Without these no Keychain item can be looked up, whichever program asks.
const noKeychain = [
  '(deny mach-lookup (global-name "com.apple.SecurityServer") (global-name "com.apple.securityd.xpc"))',
  '(deny process-exec (literal "/usr/bin/security"))',
];

/** A profile that closes only the Keychain, for a sign-in that has to be saved to a file the sandboxed agent can read and renew. */
export const keychainClosed = ["(version 1)", "(allow default)", ...noKeychain].join("");

/**
 * The profile an agent with its own tools runs under, together with everything it starts. It needs the
 * network and its own sign-in, so unlike a command's it is open except for writes, secrets and ways out
 * of the sandbox. This is the only limit on what such an agent does without asking.
 */
export function agentProfile(policy: Policy, temporary: string, access: AgentAccess, home = homedir()): string {
  const own = resolved(access.profile);
  const locked = access.locked.map((name) => path.join(own, name));
  // The folders around them, which could otherwise be moved aside and replaced.
  const around = new Set([own]);
  for (const entry of locked) {
    for (let folder = path.dirname(entry); folder.startsWith(`${own}${path.sep}`); folder = path.dirname(folder)) around.add(folder);
  }
  const above = [path.dirname(own)];
  while (above.at(-1) !== "/") above.push(path.dirname(above.at(-1)!));
  const secrets = [...homeSecrets, ".claude", ".claude.json"]
    .filter((name) => name !== "Library/Keychains" || !access.securityTool)
    .map((name) => under(path.join(home, name)));
  const rules = [
    "(version 1)",
    "(allow default)",
    // Ways to have something outside the sandbox act for it.
    "(deny appleevent-send)",
    "(deny lsopen)",
    "(deny job-creation)",
    "(deny signal (target others))",
    "(deny network-outbound (remote unix-socket))",
    '(allow network-outbound (literal "/private/var/run/mDNSResponder"))',
    ...(access.securityTool ? [] : noKeychain),
    "(deny file-write*)",
    ...folderRules(policy, [under(temporary)]),
    '(allow file-write* (regex #"^/dev/(tty|fd/)"))',
    `(deny file-read* file-write* ${[...secrets, ...(policy.denied ?? []).map(under)].join(" ")})`,
    // Its own profile, which sits among the folders just denied.
    `(allow file-read* file-write* ${under(own)})`,
    ...(access.readable ? [`(allow file-read* ${under(access.readable)})`] : []),
    ...locked.map((entry) => `(deny file-write* (subpath ${quoted(entry)}))`),
    ...[...around].map((folder) => `(deny file-write-unlink (literal ${quoted(folder)}))`),
    // Finding its own folder reads each one above it (realpath, stat), among them the one that holds the other profiles. Only that they exist, never what is in them.
    `(allow file-read-metadata ${above.map((folder) => `(literal ${quoted(folder)})`).join(" ")})`,
  ];
  return rules.join("\n");
}
