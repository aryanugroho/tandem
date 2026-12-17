import { homedir } from "node:os";
import path from "node:path";
import { canonicalPath } from "./paths.ts";
import type { Policy } from "./policy.ts";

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

/** Never written by a command: they run code later, or steer agents. */
const protectedFiles = [
  `/\\.(${["husky", "vscode", "claude", "cursor", "codex", "gemini", "agents"].map(anyCase).join("|")})(/|$)`,
  // At any depth: submodules and worktrees keep hooks and config further down.
  `/\\.${anyCase("git")}/(.*/)?(${anyCase("hooks")}(/|$)|${anyCase("config")}[^/]*$)`,
  `/(\\.${anyCase("mcp")}\\.${anyCase("json")}|${anyCase("agents")}\\.${anyCase("md")}|${anyCase("claude")}\\.${anyCase("md")}|${anyCase("gemini")}\\.${anyCase("md")})$`,
];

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
  const rules = [
    "(version 1)",
    "(allow default)",
    "(deny file-write*)",
    `(allow file-write* ${[...writable, temporary].map(under).join(" ")})`,
    '(allow file-write* (literal "/dev/null") (literal "/dev/zero") (regex #"^/dev/tty") (literal "/dev/dtracehelper"))',
    ...[...readOnly, ...(policy.guarded ?? [])].map((folder) => `(deny file-write* ${under(folder)})`),
    ...writable.flatMap((folder) => protectedFiles.map((pattern) => `(deny file-write* ${matching(folder, pattern)})`)),
    ...folders.flatMap((folder) => [
      ...secretFiles.map((pattern) => `(deny file-read* file-write* ${matching(folder, pattern)})`),
      `(allow file-read* ${matching(folder, templates)})`,
    ]),
    // Tandem's own data holds the launch token; with it a command could approve itself.
    `(deny file-read* file-write* ${[...secrets, ...(policy.denied ?? []).map(under)].join(" ")})`,
    // The Keychain, other apps and other processes are ways out of the sandbox.
    '(deny mach-lookup (global-name "com.apple.SecurityServer") (global-name "com.apple.securityd"))',
    // Programs that hand work to something running outside the sandbox.
    `(deny process-exec ${["/bin/launchctl", "/usr/bin/crontab", "/usr/bin/at", "/usr/bin/batch", "/usr/bin/osascript", "/usr/bin/open"].map((program) => `(literal ${quoted(program)})`).join(" ")})`,
    "(deny appleevent-send)",
    "(deny lsopen)",
    "(deny signal)",
    "(allow signal (target same-sandbox))",
    // Listening and connecting are allowed separately: a local address filter would match outbound too.
    ...(network
      ? []
      : [
          "(deny network*)",
          '(allow network-bind network-inbound (local ip "localhost:*"))',
          '(allow network-outbound (remote ip "localhost:*"))',
        ]),
  ];
  return rules.join("\n");
}
