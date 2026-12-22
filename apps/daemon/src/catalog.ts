import { createHash } from "node:crypto";
import { type McpServer, slug } from "@tandem/agent";
import { redact } from "@tandem/tools";
import { HttpError } from "./server.ts";

const registry = "https://registry.modelcontextprotocol.io/v0.1/servers";

/** A server Tandem picked, from a publisher whose name the registry verified. */
type Pick = {
  name: string;
  title: string;
  about: string;
  category: string;
  brand: string | null;
  /** The npm package and the hosted address to use. A record offering others is not followed to them. */
  package?: string;
  url?: string;
  /** Overrides what the record says about a token. */
  token?: "required" | "optional";
};

const developer = "Developer tools";
const data = "Data and hosting";
const work = "Work and design";
const payments = "Payments";

export const picks: Pick[] = [
  // GitHub registers no new apps for a sign-in, so only a token works.
  { name: "io.github.github/github-mcp-server", title: "GitHub", about: "Repos, issues and pull requests", category: developer, brand: "github", url: "https://api.githubcopilot.com/mcp/", token: "required" },
  { name: "io.github.getsentry/sentry-mcp", title: "Sentry", about: "Errors, issues and releases", category: developer, brand: "sentry", package: "@sentry/mcp-server", url: "https://mcp.sentry.dev/mcp" },
  { name: "io.github.microsoft/playwright-mcp", title: "Playwright", about: "Drive a browser to test a web app", category: developer, brand: null, package: "@playwright/mcp" },
  { name: "io.github.upstash/context7", title: "Context7", about: "Up-to-date docs for libraries", category: developer, brand: null, package: "@upstash/context7-mcp", url: "https://mcp.context7.com/mcp" },
  { name: "com.supabase/mcp", title: "Supabase", about: "Database, auth and storage", category: data, brand: "supabase", package: "@supabase/mcp-server-supabase", url: "https://mcp.supabase.com/mcp" },
  { name: "com.vercel/vercel-mcp", title: "Vercel", about: "Projects, deployments and logs", category: data, brand: "vercel", url: "https://mcp.vercel.com" },
  { name: "com.cloudflare.mcp/mcp", title: "Cloudflare", about: "Workers and storage", category: data, brand: "cloudflare", url: "https://bindings.mcp.cloudflare.com/mcp" },
  { name: "io.github.grafana/mcp-grafana", title: "Grafana", about: "Dashboards, metrics and alerts", category: data, brand: null, url: "https://mcp.grafana.com/mcp" },
  { name: "app.linear/linear", title: "Linear", about: "Issues, projects and documents", category: work, brand: "linear", url: "https://mcp.linear.app/mcp" },
  { name: "com.notion/mcp", title: "Notion", about: "Search and edit your workspace", category: work, brand: "notion", url: "https://mcp.notion.com/mcp" },
  { name: "com.atlassian/atlassian-mcp-server", title: "Atlassian", about: "Jira, Confluence and Loom", category: work, brand: null, url: "https://mcp.atlassian.com/v2/mcp" },
  { name: "com.figma.mcp/mcp", title: "Figma", about: "Read designs while you build", category: work, brand: "figma", url: "https://mcp.figma.com/mcp" },
  { name: "com.stripe/mcp", title: "Stripe", about: "Customers, products and payments", category: payments, brand: "stripe", url: "https://mcp.stripe.com" },
  // The record asks for a token, but its sign-in works too and does not expire within the day.
  { name: "com.paypal.mcp/mcp", title: "PayPal", about: "Payments and invoices", category: payments, brand: "paypal", url: "https://mcp.paypal.com/mcp", token: "optional" },
];

export type CatalogOption = {
  kind: "local" | "hosted";
  command: string[];
  url: string | null;
  /** `name` is the Keychain name the value is kept under. */
  keys: { env: string; name: string; required: boolean }[];
};

export type CatalogEntry = {
  name: string;
  /** What the server is called once added. */
  title: string;
  brand: string | null;
  about: string;
  version: string;
  options: CatalogOption[];
};

type Raw = Record<string, unknown>;
const object = (value: unknown): Raw => (typeof value === "object" && value !== null ? (value as Raw) : {});
const objects = (value: unknown): Raw[] => (Array.isArray(value) ? value.map(object) : []);
const shortText = (value: unknown, length: number) => (typeof value === "string" ? value.replace(/\s+/g, " ").trim().slice(0, length) : "");

// Everything a record says is checked before it can become part of a command: `${NAME}` in one would be filled from the Keychain.
const serverName = /^[A-Za-z0-9][A-Za-z0-9.-]{0,99}\/[A-Za-z0-9._-]{1,100}$/;
const versionName = /^[\w.+-]{1,40}$/;
const npmName = /^(@[a-z0-9][a-z0-9._-]*\/)?[a-z0-9][a-z0-9._-]*$/;
const exactVersion = /^\d+\.\d+\.\d+(-[0-9A-Za-z.-]+)?(\+[0-9A-Za-z.-]+)?$/;
const envName = /^[A-Za-z_]\w{0,47}$/;

/** The Keychain name of one value. Only picked publishers may name a key another server could also read. */
function keyName(entry: string, pick: Pick | undefined, env: string | null): string {
  if (!pick) return `R${createHash("sha256").update(entry).digest("hex").slice(0, 8)}_${env ?? "TOKEN"}`;
  return env ?? `${slug(pick.title).toUpperCase().replaceAll("-", "_")}_MCP_TOKEN`;
}

const asksForMore = (args: unknown) => objects(args).some((argument) => argument["isRequired"] === true);

function localOption(entry: string, pick: Pick | undefined, raw: Raw): CatalogOption | null {
  const { identifier, version } = raw;
  if (raw["registryType"] !== "npm" || object(raw["transport"])["type"] !== "stdio") return null;
  if (typeof identifier !== "string" || identifier.length > 214 || !npmName.test(identifier)) return null;
  if (typeof version !== "string" || !exactVersion.test(version)) return null;
  if (pick?.package && identifier !== pick.package) return null;
  if ((raw["registryBaseUrl"] ?? "https://registry.npmjs.org") !== "https://registry.npmjs.org") return null;
  if ((raw["runtimeHint"] ?? "npx") !== "npx") return null;
  if (asksForMore(raw["packageArguments"]) || asksForMore(raw["runtimeArguments"])) return null;
  const wanted = objects(raw["environmentVariables"]).filter((variable) => variable["isRequired"] === true || variable["isSecret"] === true);
  if (!wanted.every((variable) => typeof variable["name"] === "string" && envName.test(variable["name"]))) return null;
  return {
    kind: "local",
    command: ["npx", "-y", `${identifier}@${version}`],
    url: null,
    keys: wanted.map((variable) => {
      const env = variable["name"] as string;
      return { env, name: keyName(entry, pick, env), required: variable["isRequired"] === true };
    }),
  };
}

function hostedOption(entry: string, pick: Pick | undefined, raw: Raw): CatalogOption | null {
  const url = raw["url"];
  if (raw["type"] !== "streamable-http" || typeof url !== "string" || !url.startsWith("https://")) return null;
  if (/[{}$\s]/.test(url) || !URL.canParse(url) || redact(url) !== url) return null;
  if (new URL(url).username || new URL(url).password) return null;
  if (pick && url !== pick.url) return null;
  const headers = objects(raw["headers"]);
  const bearer = headers.find((header) => String(header["name"]).toLowerCase() === "authorization");
  // Tandem sends a token and nothing else.
  if (headers.some((header) => header !== bearer && header["isRequired"] === true)) return null;
  const token = pick?.token ?? (bearer ? (bearer["isRequired"] === true ? "required" : "optional") : null);
  const keys = token ? [{ env: "Authorization", name: keyName(entry, pick, null), required: token === "required" }] : [];
  return { kind: "hosted", command: [], url, keys };
}

/** One record of the registry as Tandem can use it, or null for one that is gone or malformed. */
function entryOf(answer: unknown): CatalogEntry | null {
  const server = object(object(answer)["server"]);
  const status = object(object(object(answer)["_meta"])["io.modelcontextprotocol.registry/official"])["status"];
  const { name, version } = server;
  if (typeof name !== "string" || !serverName.test(name)) return null;
  if (typeof version !== "string" || !versionName.test(version) || (status ?? "active") !== "active") return null;
  const pick = picks.find((candidate) => candidate.name === name);
  const first = (raw: unknown, build: typeof localOption) => objects(raw).map((each) => build(name, pick, each)).find(Boolean);
  const options = [first(server["packages"], localOption), first(server["remotes"], hostedOption)].filter((option): option is CatalogOption => Boolean(option));
  return {
    name,
    // Anyone can give their server another's title, so only a picked one goes by a title.
    title: pick?.title ?? name.slice(-60),
    brand: pick?.brand ?? null,
    about: shortText(server["description"], 200),
    version,
    options,
  };
}

/** What tells that a server is already set up: its address, or its package. */
export type Identity = { url?: string | null | undefined; package?: string | undefined };

export const identityOf = (option: CatalogOption): Identity =>
  option.url ? { url: option.url } : { package: option.command[2]!.slice(0, option.command[2]!.lastIndexOf("@")) };

const bare = (url: string) => url.replace(/\/+$/, "");

export const isSetUp = (servers: McpServer[], { url, package: name }: Identity) =>
  servers.some(
    (server) =>
      (url && server.url !== null && bare(server.url) === bare(url)) ||
      (name && server.command?.some((part) => part === name || part.startsWith(`${name}@`))),
  );

/** Reads the MCP Registry. What it says is untrusted and never reaches an agent. */
export function createCatalog(send: typeof fetch) {
  async function read(address: string, signal: AbortSignal): Promise<unknown> {
    const answer = await send(`${registry}${address}`, {
      redirect: "error",
      headers: { accept: "application/json" },
      signal: AbortSignal.any([signal, AbortSignal.timeout(10_000)]),
    })
      .then(async (response) => (response.ok ? await response.text() : null))
      .catch(() => null);
    if (answer === null || answer.length > 2_000_000) throw new HttpError(502, "could not read the MCP Registry");
    try {
      return JSON.parse(answer) as unknown;
    } catch {
      throw new HttpError(502, "could not read the MCP Registry");
    }
  }

  return {
    async search(query: string, signal: AbortSignal): Promise<CatalogEntry[]> {
      const answer = await read(`?version=latest&limit=30&search=${encodeURIComponent(query)}`, signal);
      return objects(object(answer)["servers"]).map(entryOf).filter((entry): entry is CatalogEntry => entry !== null);
    },

    async entry(name: string, version: string, signal: AbortSignal): Promise<CatalogEntry> {
      if (!serverName.test(name) || !versionName.test(version)) throw new HttpError(400, "not a registry entry");
      const entry = entryOf(await read(`/${encodeURIComponent(name)}/versions/${encodeURIComponent(version)}`, signal));
      if (entry?.name !== name) throw new HttpError(404, "the registry has no such server");
      return entry;
    },
  };
}
