import { homedir } from "node:os";
import path from "node:path";
import { canonicalPath, isInside } from "./paths.ts";
import type { Policy } from "./policy.ts";
import { executableFiles, executableFolders, instructionFiles } from "./protected.ts";

/** Where credentials live in a home folder. Commands cannot read or change them. */
const homeSecrets = [
  ".ssh", ".aws", ".gnupg", ".azure", ".kube", ".netrc", ".npmrc", ".git-credentials", ".docker/config.json",
  ".config/gcloud", ".config/gh", ".codex", ".gemini", ".claude/.credentials.json", "Library/Keychains",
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
  `/(${anyCase("keys")}|\\.${anyCase("ssh")}|\\.${anyCase("aws")}|\\.${anyCase("gnupg")})(/|$)`,
  `/(${anyCase("\\.netrc")}|${anyCase("\\.npmrc")}|${anyCase("id_")}[^/]*)$`,
  `\\.(${anyCase("pem")}|${anyCase("key")}|${anyCase("p12")}|${anyCase("pfx")})$`,
];
const templates = `/${anyCase("\\.env")}\\.(${anyCase("example")}|${anyCase("sample")}|${anyCase("template")})$`;

const names = (list: string[]) => list.map((name) => anyCase(name.replaceAll(".", "\\."))).join("|");

/** Never written by a command. */
const protectedFiles = [
  `/(${names(executableFolders)})(/|$)`,
  `/(${names([...executableFiles, ...instructionFiles])})$`,
  // The entry itself: moving it aside, or a "gitdir:" file in its place, would get around the next rule.
  `/${names([".git"])}$`,
  // At any depth: submodules and worktrees keep hooks and config further down.
  `/${names([".git"])}/(.*/)?(${anyCase("hooks")}(/|$)|${anyCase("config")}[^/]*$)`,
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

// What a commit in a worktree writes, and no more: not the user's own branches, hooks or config.
function commits({ common, admin, branch }: NonNullable<Policy["worktree"]>): string[] {
  const refs = ["refs", "logs/refs"].map((kind) => path.join(resolved(common), kind, "heads", branch));
  const files = refs.flatMap((ref) => [ref, `${ref}.lock`]).map((file) => `(literal ${quoted(file)})`);
  const redirects = ["config", "config.worktree", "commondir", "gitdir"].map((name) => `(literal ${quoted(path.join(resolved(admin), name))})`);
  return [
    `(allow file-write* ${under(path.join(common, "objects"))} ${under(admin)} ${files.join(" ")})`,
    `(deny file-write* ${redirects.join(" ")} ${under(path.join(admin, "hooks"))} ${under(path.join(common, "objects", "info"))})`,
  ];
}

/**
 * A macOS Seatbelt profile for one command. It can read the system, write in the writable project
 * folders and its own temporary folder, and reach only this machine unless `network` was approved.
 * Later rules win.
 */
export function sandboxProfile(policy: Policy, temporary: string, network: boolean): string {
  const folders = policy.folders.map((folder) => folder.path);
  const writable = policy.folders.filter((folder) => folder.access === "rw").map((folder) => folder.path);
  const readOnly = policy.folders.filter((folder) => folder.access === "ro").map((folder) => folder.path);
  const secrets = homeSecrets.map((name) => under(path.join(homedir(), name)));
  const closed = (policy.closed ?? []).map(resolved);
  const open = (list: string[]) => list.filter((folder) => closed.some((outer) => isInside(outer, resolved(folder))));
  const rules = [
    ...base,
    `(allow file-write* ${[...writable, temporary].map(under).join(" ")})`,
    '(allow file-write* (literal "/dev/null") (literal "/dev/zero") (literal "/dev/dtracehelper"))',
    ...closed.map((folder) => `(deny file-read* file-write* ${under(folder)})`),
    ...open(folders).map((folder) => `(allow file-read* ${under(folder)})`),
    ...open(writable).map((folder) => `(allow file-write* ${under(folder)})`),
    ...[...readOnly, ...(policy.guarded ?? [])].map((folder) => `(deny file-write* ${under(folder)})`),
    ...writable.flatMap((folder) => protectedFiles.map((pattern) => `(deny file-write* ${matching(folder, pattern)})`)),
    ...folders.flatMap((folder) => [
      ...secretFiles.map((pattern) => `(deny file-read* file-write* ${matching(folder, pattern)})`),
      `(allow file-read* ${matching(folder, templates)})`,
    ]),
    ...(policy.worktree ? commits(policy.worktree) : []),
    // Tandem's own data holds the launch token; with it a command could approve itself.
    `(deny file-read* file-write* ${[...secrets, ...(policy.denied ?? []).map(under)].join(" ")})`,
    ...(network ? fullNetwork : localNetwork),
  ];
  return rules.join("\n");
}
