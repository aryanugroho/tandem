import { chmodSync, mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { request } from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { fakeProvider } from "../../../packages/agent/test/fake.ts";
import { fakeKeychain } from "../../../packages/providers/test/fake-keychain.ts";
import { start } from "../src/start.ts";

const root = realpathSync(mkdtempSync(path.join(tmpdir(), "tandem-preview-")));
let daemon: Awaited<ReturnType<typeof start>>;
beforeAll(async () => {
  daemon = await start({
    dataDirectory: path.join(root, "data"),
    storageRoot: path.join(root, "Tandem"),
    userHome: root,
    provider: () => fakeProvider([]).provider,
    open: async () => {},
    show: async () => {},
    browse: () => {},
    keychain: fakeKeychain().run,
    fetch: (async () => Response.json({ data: [] })) as typeof fetch,
    env: {},
  });
});
afterAll(async () => {
  await daemon.stop();
  rmSync(root, { recursive: true, force: true });
});

function call(route: string, options: { body?: unknown } = {}) {
  return new Promise<{ status: number; body: any }>((resolve, reject) => {
    const outgoing = request({ host: "127.0.0.1", port: daemon.port, path: route, method: options.body === undefined ? "GET" : "POST", headers: { authorization: `Bearer ${daemon.token}` } }, (response) => {
      let text = "";
      response.on("data", (chunk) => (text += chunk));
      response.on("end", () => resolve({ status: response.statusCode!, body: JSON.parse(text) }));
    });
    outgoing.on("error", reject);
    outgoing.end(options.body === undefined ? undefined : JSON.stringify(options.body));
  });
}

describe("Preview", () => {
  it("previews a listed artifact or a file in a project's folders, and nothing else", async () => {
    const folder = path.join(root, "previews");
    mkdirSync(folder, { recursive: true });
    mkdirSync(path.join(root, "Tandem", "artifacts"), { recursive: true });
    const made = path.join(root, "Tandem", "artifacts", "plan.md");
    writeFileSync(made, "# Plan\n");
    const listed = (await call("/artifacts")).body.find((each: { path: string }) => each.path === made);
    expect((await call("/preview", { body: { path: made } })).body).toEqual({ name: "plan.md", kind: "markdown", size: 7, text: "# Plan\n" });
    expect((await call("/preview", { body: { path: listed.path } })).status).toBe(200);
    const id = (await call("/projects", { body: { name: "previews", folders: [{ path: folder, trusted: true }] } })).body.id;
    const put = (name: string, content: string | Buffer) => writeFileSync(path.join(folder, name), content);
    const preview = (name: string, projectId: string | undefined = id) => call("/preview", { body: { path: path.isAbsolute(name) ? name : path.join(folder, name), projectId } });
    put("page.html", "<h1>Hi</h1>");
    put("data.csv", "a,b\n1,2\n");
    put("config.json", '{"a":1}');
    put("main.ts", "const a = 1;\n");
    put("notes", "plain\n");
    put("pic.png", Buffer.from([137, 80, 78, 71]));
    put("old.PDF", Buffer.from("%PDF-1.4"));
    put("fake.pdf", "<html><script>alert(1)</script>");
    for (const [name, kind] of [["page.html", "html"], ["data.csv", "csv"], ["config.json", "json"], ["main.ts", "text"], ["notes", "text"]] as const) {
      expect((await preview(name)).body).toMatchObject({ name, kind });
    }
    expect((await preview("pic.png")).body).toEqual({ name: "pic.png", kind: "image", size: 4, data: Buffer.from([137, 80, 78, 71]).toString("base64"), mime: "image/png" });
    expect((await preview("old.PDF")).body).toMatchObject({ kind: "pdf", mime: "application/pdf" });
    // Secrets are never shown, not even in a project's own folder.
    put(".env", "TOKEN=1");
    expect(await preview(".env")).toMatchObject({ status: 403, body: { error: "Tandem never opens secret files, here or for agents." } });
    // A file that is gone, a folder, a file too big, and one that is not text.
    expect((await preview("missing.md")).status).toBe(404);
    expect((await preview(folder)).status).toBe(404);
    put("big.txt", Buffer.alloc(5 * 1024 * 1024 + 1, 97));
    expect(await preview("big.txt")).toMatchObject({ status: 413, body: { error: "5.0 MB is over the 5 MB Preview limit. Show it in Finder instead." } });
    put("locked.txt", "x");
    chmodSync(path.join(folder, "locked.txt"), 0o000);
    expect(await preview("locked.txt")).toMatchObject({ status: 403, body: { error: "Tandem cannot read this file." } });
    put("blob.bin", Buffer.from([1, 0, 2]));
    put("latin.txt", Buffer.from([0xff, 0xfe, 0x41]));
    expect(await preview("fake.pdf")).toMatchObject({ status: 415, body: { error: "This is not a PDF file." } });
    expect((await preview("blob.bin")).status).toBe(415);
    expect((await preview("latin.txt")).status).toBe(415);
    // Outside the folders, by a path, by `..`, or by a link inside them; and a path with no project that is not an artifact.
    expect((await preview("/etc/hosts")).status).toBe(404);
    expect((await preview(`${folder}/../app/x`)).status).toBe(404);
    symlinkSync("/etc/hosts", path.join(folder, "link.txt"));
    expect((await preview("link.txt")).status).toBe(404);
    symlinkSync("/nowhere/at/all", path.join(folder, "dangling.txt"));
    expect((await preview("dangling.txt")).status).toBe(404);
    expect((await preview("page.html", "nothing")).status).toBe(404);
    expect((await call("/preview", { body: { path: path.join(folder, "page.html") } })).status).toBe(404);
    expect((await call("/preview", { body: { path: path.join(folder, "gone", "x.md"), projectId: id } })).status).toBe(404);
    expect((await call("/preview", { body: {} })).status).toBe(400);
  });

});
