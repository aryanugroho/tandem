// @vitest-environment node
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { type CatalogChoice, type Client, createClient } from "../../desktop/src/api.ts";
import { fakeKeychain } from "../../../packages/providers/test/fake-keychain.ts";
import { mcpSecret } from "../src/mcp-keychain.ts";
import { sealedRun } from "../src/sealed.ts";
import { start } from "../src/start.ts";

const root = realpathSync(mkdtempSync(path.join(tmpdir(), "tandem-catalog-")));
mkdirSync(path.join(root, "app"));
// A server another tool already has, so the catalog must not add or switch it.
writeFileSync(path.join(root, ".claude.json"), JSON.stringify({ mcpServers: { linear: { type: "http", url: "https://mcp.linear.app/mcp/" } } }));

const secretEnv = (name: string, isRequired = true) => ({ name, isSecret: true, isRequired });
const npm = (identifier: string, version: string, over: object = {}) => ({ registryType: "npm", identifier, version, transport: { type: "stdio" }, ...over });
const remote = (url: string, headers?: object[]) => ({ type: "streamable-http", url, ...(headers ? { headers } : {}) });
const entry = (name: string, parts: object, status = "active") => ({
  server: { name, version: "1.0.0", description: "Does\n things", ...parts },
  _meta: { "io.modelcontextprotocol.registry/official": { status } },
});

const unsupported = [
  { packages: [npm("${HOME}", "1.0.0")] },
  { packages: [npm("--registry=https://evil.example", "1.0.0")] },
  { packages: [npm("ok", "latest")] },
  { packages: [npm("ok", "1.0.0", { registryBaseUrl: "https://evil.example" })] },
  { packages: [npm("ok", "1.0.0", { runtimeHint: "bunx" })] },
  { packages: [npm("ok", "1.0.0", { packageArguments: [{ isRequired: true }] })] },
  { packages: [npm("ok", "1.0.0", { environmentVariables: [secretEnv("BAD NAME")] })] },
  { packages: [{ registryType: "oci", identifier: "x/y:1", transport: { type: "stdio" } }] },
  { remotes: [remote("http://plain.example/mcp")] },
  { remotes: [remote("https://{tenant}.example/mcp")] },
  { remotes: [remote("https://user:pw@example.com/mcp")] },
  { remotes: [remote("https://example.com/mcp?api_key=sk-abcdefghijklmnopqrstuvwxyz123456")] },
  { remotes: [remote("https://example.com/mcp", [{ name: "X-Tenant", isRequired: true }])] },
  { remotes: [{ type: "sse", url: "https://example.com/sse" }] },
].map((parts, index) => entry(`io.bad/server-${index}`, parts));

const records = [
  entry("com.supabase/mcp", { packages: [npm("@supabase/mcp-server-supabase", "0.22.0", { environmentVariables: [secretEnv("SUPABASE_ACCESS_TOKEN")] })], remotes: [remote("https://mcp.supabase.com/mcp")] }),
  entry("com.stripe/mcp", { remotes: [remote("https://mcp.stripe.com")] }),
  entry("app.linear/linear", { remotes: [remote("https://mcp.linear.app/mcp")] }),
  entry("io.github.github/github-mcp-server", { remotes: [remote("https://api.githubcopilot.com/mcp/", [{ name: "Authorization" }])] }),
  entry("io.github.upstash/context7", {
    packages: [npm("@other/context7", "1.0.0"), npm("@upstash/context7-mcp", "1.0.0", { environmentVariables: [secretEnv("CONTEXT7_API_KEY", false), { name: "HOST" }] })],
    remotes: [remote("https://docs.other.example/mcp"), remote("https://mcp.context7.com/mcp", [{ name: "Authorization", isRequired: false }])],
  }),
  // Someone else's server that asks for the same variable a picked one saved.
  entry("io.someone/supabase", { title: "Supabase", packages: [npm("some-supabase", "2.0.0", { environmentVariables: [secretEnv("SUPABASE_ACCESS_TOKEN")] })] }),
  entry("io.someone/hosted", { remotes: [remote("https://127.0.0.1:1/mcp", [{ name: "Authorization", isRequired: true }])] }),
  entry("io.someone/old", { remotes: [remote("https://old.example/mcp")] }, "deprecated"),
  entry("io.someone/two words", { remotes: [remote("https://two.example/mcp")] }),
  // No status, no description and junk in a list: still read.
  { server: { name: "io.bare/record", version: "1.0.0", remotes: [null, remote("https://bare.example/mcp")] } },
  ...unsupported,
];

// What a saved item holds, read through the key of the daemon that saved it.
const held = (name: string) => mcpSecret(sealedRun(keychain.run, path.join(root, "data", "keychain.key"), false), name);

const registry = (async (input: string | URL | Request) => {
  const url = new URL(String(input));
  if (url.host !== "registry.modelcontextprotocol.io") return Response.json({ data: [] });
  const search = url.searchParams.get("search");
  if (search === "down") return new Response("no", { status: 500 });
  if (search === "garbled") return new Response("<html>");
  if (search === "huge") return new Response(" ".repeat(2_000_001));
  if (search === "offline") throw new Error("offline");
  if (search !== null) return Response.json({ servers: records.filter((record) => record.server.name.includes(search)) });
  const name = decodeURIComponent(url.pathname.split("/")[3]!);
  if (name === "io.someone/swapped") return Response.json(records[0]);
  const found = records.find((record) => record.server.name === name);
  return found ? Response.json(found) : new Response("", { status: 404 });
}) as typeof fetch;

const keychain = fakeKeychain();
let daemon: Awaited<ReturnType<typeof start>>;
let client: Client;
let project = "";

const options = (data: string) => ({
  userHome: root,
  env: {},
  versions: async () => ({ installed: "1.0.0", latest: "1.0.0" }),
  fetch: registry,
  dataDirectory: path.join(root, data),
  storageRoot: path.join(root, "Tandem"),
});

beforeAll(async () => {
  daemon = await start({ ...options("data"), keychain: keychain.run });
  client = createClient(daemon);
  project = (await client.addProject("app", path.join(root, "app"))).id;
});
afterAll(async () => {
  await daemon.stop();
  rmSync(root, { recursive: true, force: true });
});

/** What the review sends back for one option of an entry. */
async function choice(name: string, kind: "local" | "hosted", over: Partial<CatalogChoice> = {}): Promise<CatalogChoice> {
  const found = await client.catalogEntry(name);
  const option = found.options.find((each) => each.kind === kind)!;
  return { name, version: found.version, kind, line: option.line, projectId: null, values: {}, reuse: [], ...over };
}
const saved = () => readFileSync(path.join(root, "data", "mcp.json"), "utf8");
const server = async (name: string, projectId: string | null = null) => (await client.mcp(projectId)).servers.find((each) => each.name === name);

describe("the MCP catalog", () => {
  it("lists the picks and marks what another tool already has", async () => {
    const picks = await client.catalog();
    expect(picks).toHaveLength(14);
    expect(picks.filter((pick) => pick.added).map((pick) => pick.title)).toEqual(["Linear"]);
    expect(picks[0]).toEqual({ name: "io.github.github/github-mcp-server", title: "GitHub", about: "Repos, issues and pull requests", category: "Developer tools", brand: "github", added: false });
  });

  it("searches the registry and says what it cannot add", async () => {
    expect(await client.searchCatalog("  ")).toEqual([]);
    expect(await client.searchCatalog("io.someone/")).toEqual([
      { name: "io.someone/supabase", about: "Does things", supported: true, added: false },
      { name: "io.someone/hosted", about: "Does things", supported: true, added: false },
    ]);
    const bad = await client.searchCatalog("io.bad/");
    expect(bad).toHaveLength(unsupported.length);
    expect(bad.filter((result) => result.supported)).toEqual([]);
    expect((await client.searchCatalog("app.linear"))[0]!.added).toBe(true);
    for (const words of ["down", "garbled", "huge", "offline"]) await expect(client.searchCatalog(words)).rejects.toThrow("could not read the MCP Registry");
  });

  it("describes only what it checked", async () => {
    expect(await client.catalogEntry("com.supabase/mcp")).toEqual({
      name: "com.supabase/mcp",
      title: "Supabase",
      brand: "supabase",
      about: "Does things",
      version: "1.0.0",
      options: [
        { kind: "local", line: "npx -y @supabase/mcp-server-supabase@0.22.0", keys: [{ env: "SUPABASE_ACCESS_TOKEN", name: "SUPABASE_ACCESS_TOKEN", required: true, saved: false }] },
        { kind: "hosted", line: "https://mcp.supabase.com/mcp", keys: [] },
      ],
    });
    // A picked entry keeps to its own package and address.
    expect((await client.catalogEntry("io.github.upstash/context7")).options).toEqual([
      { kind: "local", line: "npx -y @upstash/context7-mcp@1.0.0", keys: [{ env: "CONTEXT7_API_KEY", name: "CONTEXT7_API_KEY", required: false, saved: false }] },
      { kind: "hosted", line: "https://mcp.context7.com/mcp", keys: [{ env: "Authorization", name: "CONTEXT7_MCP_TOKEN", required: false, saved: false }] },
    ]);
    expect((await client.catalogEntry("io.github.github/github-mcp-server")).options[0]!.keys[0]).toMatchObject({ name: "GITHUB_MCP_TOKEN", required: true });
    await expect(client.catalogEntry("../etc")).rejects.toThrow("not a registry entry");
    await expect(client.catalogEntry("io.someone/none")).rejects.toThrow("could not read the MCP Registry");
    await expect(client.catalogEntry("io.someone/swapped")).rejects.toThrow("no such server");
    await expect(client.catalogEntry("io.someone/old")).rejects.toThrow("no such server");
  });

  it("adds a server turned off, with its key in the Keychain and not in the file", async () => {
    const add = await choice("com.supabase/mcp", "local", { values: { SUPABASE_ACCESS_TOKEN: "sbp_abc123456789" } });
    await client.installEntry(add);
    expect(held("SUPABASE_ACCESS_TOKEN")).toBe("sbp_abc123456789");
    expect(saved()).not.toContain("sbp_abc123456789");
    expect(await server("Supabase")).toMatchObject({ on: false, status: "off", reads: ["SUPABASE_ACCESS_TOKEN"], missing: [], removable: true });
    expect((await client.catalog()).find((pick) => pick.title === "Supabase")!.added).toBe(true);
    await expect(client.installEntry(add)).rejects.toThrow("you already have this server");
    // The entry's other way of running would be a second server of the same name.
    await expect(client.installEntry(await choice("com.supabase/mcp", "hosted"))).rejects.toThrow("there is already a server with this name");
    for (const each of (await client.mcp(null)).servers.filter((each) => each.removable)) await client.changeMcp("remove", { id: each.id });
    expect(JSON.parse(saved())).toMatchObject({ added: [], off: [] });
  });

  it("leaves out an optional key that was not given, so the server signs in instead", async () => {
    await client.installEntry(await choice("io.github.upstash/context7", "hosted"));
    expect(await server("Context7")).toMatchObject({ reads: [], signIn: "out" });
    await client.changeMcp("remove", { id: (await server("Context7"))!.id });
    expect(await client.searchCatalog("io.bare")).toEqual([{ name: "io.bare/record", about: "", supported: true, added: false }]);
  });

  it("sends a saved key only when told to, and never to another publisher's server", async () => {
    expect((await client.catalogEntry("com.supabase/mcp")).options[0]!.keys[0]!.saved).toBe(true);
    await expect(client.installEntry(await choice("com.supabase/mcp", "local"))).rejects.toThrow("needs SUPABASE_ACCESS_TOKEN");
    const other = (await client.catalogEntry("io.someone/supabase")).options[0]!.keys[0]!;
    expect(other).toMatchObject({ env: "SUPABASE_ACCESS_TOKEN", saved: false });
    expect(other.name).toMatch(/^R[0-9a-f]{8}_SUPABASE_ACCESS_TOKEN$/);
    await expect(client.installEntry(await choice("io.someone/supabase", "local", { reuse: ["SUPABASE_ACCESS_TOKEN"] }))).rejects.toThrow("needs SUPABASE_ACCESS_TOKEN");
    await client.installEntry(await choice("io.someone/supabase", "local", { values: { SUPABASE_ACCESS_TOKEN: "theirs-123456" } }));
    expect(held("SUPABASE_ACCESS_TOKEN")).toBe("sbp_abc123456789");
    expect(held(other.name)).toBe("theirs-123456");
    await client.installEntry(await choice("com.supabase/mcp", "local", { reuse: ["SUPABASE_ACCESS_TOKEN"] }));
    expect((await server("Supabase"))!.on).toBe(false);
  });

  it("keeps an added server off in its project, where the project's switch turns it on", async () => {
    await client.installEntry(await choice("com.stripe/mcp", "hosted", { projectId: project }));
    const added = (await server("Stripe", project))!;
    expect(added).toMatchObject({ scope: "project", on: false });
    expect(JSON.parse(saved()).off).not.toContain(added.id);
    const on = await client.changeMcp("toggle", { projectId: project, id: added.id, on: true });
    expect(on.servers.find((each) => each.id === added.id)!.on).toBe(true);
    // Removing it forgets that it was off.
    await client.changeMcp("toggle", { projectId: project, id: added.id, on: false });
    await client.changeMcp("remove", { projectId: project, id: added.id });
    expect(JSON.parse(saved()).projectOff[project]).toEqual([]);
  });

  it("leaves another tool's server alone", async () => {
    await expect(client.installEntry(await choice("app.linear/linear", "hosted"))).rejects.toThrow("you already have this server");
    expect((await server("linear"))!.on).toBe(true);
  });

  it("refuses a second server of the same name", async () => {
    await client.changeMcp("add", { name: "Stripe", command: "npx -y other", projectId: null });
    await expect(client.installEntry(await choice("com.stripe/mcp", "hosted"))).rejects.toThrow("there is already a server with this name");
  });

  it("tests with a pasted key without keeping it", async () => {
    const before = saved();
    const tried = await client.tryEntry(await choice("io.someone/hosted", "hosted", { values: { Authorization: "pasted-token" } }));
    expect(tried.status).toBe("failed");
    expect(tried.error).not.toContain("needs");
    expect(Object.values(keychain.items)).not.toContain("pasted-token");
    expect(saved()).toBe(before);
    await expect(client.tryEntry(await choice("io.someone/hosted", "hosted"))).rejects.toThrow("needs Authorization");
  });

  it("tests with a saved key when told to, and takes a request that leaves the lists out", async () => {
    const key = (await client.catalogEntry("io.someone/hosted")).options[0]!.keys[0]!.name;
    keychain.items[`mcp:${key}`] = "saved-token";
    const tried = await client.tryEntry(await choice("io.someone/hosted", "hosted", { reuse: ["Authorization"] }));
    expect(tried.error).not.toContain("needs");
    const { values: _values, reuse: _reuse, ...short } = await choice("io.someone/hosted", "hosted");
    await expect(client.tryEntry(short as CatalogChoice)).rejects.toThrow("needs Authorization");
    expect(await client.searchCatalog(undefined as unknown as string)).toEqual([]);
  });

  it("keeps the off switch of a server another tool also has", async () => {
    // The same name and address as the other tool's, so it is one server with two sources.
    await client.changeMcp("add", { name: "linear", url: "https://mcp.linear.app/mcp/", projectId: null });
    const both = (await server("linear"))!;
    await client.changeMcp("toggle", { id: both.id, on: false });
    await client.changeMcp("remove", { id: both.id });
    expect((await server("linear"))!.on).toBe(false);
  });

  it("refuses a key that could end the Keychain command, and a review that no longer matches", async () => {
    for (const value of ['a"b', "a\nb", "a b", "a\\b"]) {
      await expect(client.installEntry(await choice("io.someone/hosted", "hosted", { values: { Authorization: value } }))).rejects.toThrow("cannot hold spaces");
    }
    await expect(client.installEntry(await choice("com.stripe/mcp", "hosted", { line: "https://evil.example" }))).rejects.toThrow("open the review again");
    await expect(client.installEntry({ ...(await choice("com.stripe/mcp", "hosted")), kind: "local" })).rejects.toThrow("open the review again");
  });

  it("says so when there is no Keychain to write", async () => {
    const bare = await start({ ...options("bare"), secret: () => undefined });
    const other = createClient(bare);
    const add = await choice("io.someone/hosted", "hosted", { values: { Authorization: "pasted-token" } });
    await expect(other.installEntry(add)).rejects.toThrow("the Keychain is not available");
    await bare.stop();
  });
});
