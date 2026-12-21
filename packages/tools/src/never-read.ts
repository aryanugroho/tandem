// Compared in lower case: macOS volumes are case-insensitive, so `.ENV` opens `.env`.
const secretDirectories = new Set(["keys", ".ssh", ".aws", ".gnupg", ".tandem"]);
const secretNames = new Set([".env", ".netrc", ".npmrc", ".git-credentials", ".pgpass", ".dev.vars", "credentials.json"]);
const templates = new Set([".env.example", ".env.sample", ".env.template"]);
const secretExtensions = [".pem", ".key", ".p12", ".pfx", ".tfstate"];

/** Files no agent, import or browser attachment may read or change. */
export function isNeverRead(filePath: string): boolean {
  const segments = filePath.toLowerCase().split(/[\\/]+/).filter(Boolean);
  const name = segments.at(-1) ?? "";
  if (segments.some((segment) => secretDirectories.has(segment))) return true;
  if (templates.has(name)) return false;
  return (
    secretNames.has(name) ||
    name.startsWith(".env.") ||
    name.startsWith("id_") ||
    (name.startsWith("service-account") && name.endsWith(".json")) ||
    secretExtensions.some((extension) => name.endsWith(extension))
  );
}
