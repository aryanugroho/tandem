import { chmodSync, mkdirSync, mkdtempSync, symlinkSync, truncateSync, unlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { describe, expect, it } from "vitest";
import { defaultRoots, type Item, read, scan, scrub } from "../src/index.ts";

const home = () => mkdtempSync(path.join(tmpdir(), "tandem-import-"));
const put = (file: string, content: string) => {
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, content);
  return file;
};
const jsonl = (...records: unknown[]) => records.map((record) => (typeof record === "string" ? record : JSON.stringify(record))).join("\n");
const secret = `sk-${"a".repeat(24)}`;

const claude = (role: "user" | "assistant", content: unknown, more: object = {}) => ({ type: role, cwd: "/code/app", message: { role, content }, ...more });

describe("scrub", () => {
  it("also removes what transcripts quote from files and shells", () => {
    expect(scrub("postgres://app:p4ssw0rd@db:5432/x")).toBe("postgres://app:[redacted]@db:5432/x");
    expect(scrub('AWS_SECRET_ACCESS_KEY="wJalrXUtnFEMI/K7MDENG"')).toBe('AWS_SECRET_ACCESS_KEY="[redacted]"');
    expect(scrub("aws_secret_access_key = abcdefgh1234")).toBe("aws_secret_access_key = [redacted]");
    expect(scrub("DB_PASSWORD=correcthorse")).toBe("DB_PASSWORD=[redacted]");
    // Ordinary code that only mentions such a name is left alone.
    for (const code of ["const token = next();", "if (TOKEN == expected)", "https://example.com:8080/a@b"]) expect(scrub(code)).toBe(code);
  });
});

describe("claude code", () => {
  it("lists sessions and plans, and reads what was said without the rest", async () => {
    const root = home();
    const session = put(
      path.join(root, ".claude", "projects", "-code-app", "a.jsonl"),
      jsonl(
        "not json",
        "12",
        { type: "queue-operation" },
        claude("user", "<system-reminder>\nnot mine\n</system-reminder>"),
        claude("user", `Why does restore overwrite? token ${secret}`),
        claude("assistant", [{ type: "thinking", thinking: "hmm" }, { type: "text", text: "It runs checkout." }, { type: "tool_use", name: "Bash" }]),
        claude("user", [{ type: "tool_result", content: "PASSWORD=hunter2" }]),
        claude("user", "from a hook", { isMeta: true }),
        claude("user", { shape: "new" }),
        claude("assistant", "a subagent", { isSidechain: true }),
        { type: "custom-title", customTitle: "Fix restore" },
      ),
    );
    put(path.join(root, ".claude", "plans", "plan-restore.md"), `# Plan\n\nUse ${secret}\n`);
    put(path.join(root, ".claude", "projects", "-code-app", "tool-results", "x.jsonl"), "{}");
    put(path.join(root, ".claude", "projects", "-code-app", "other.jsonl"), jsonl({ shape: "new" }));
    put(path.join(root, ".claude", "projects", "-code-app", "empty.jsonl"), "");

    const found = (await scan("claude-code", defaultRoots(root)))!;
    expect(found.items.map((item) => [item.kind, item.title, item.cwd])).toEqual([
      ["session", "Fix restore", "/code/app"],
      ["plan", "plan-restore.md", null],
    ]);
    expect(found.problems).toEqual([`${path.join(path.dirname(session), "other.jsonl")} is in a form Tandem does not know.`]);
    expect(found.items[0]!.bytes).toBeGreaterThan(0);

    const said = await read(found.items[0]!);
    expect(said.text).toBe("## You\n\nWhy does restore overwrite? token [redacted]\n\n## Claude Code\n\nIt runs checkout.\n");
    expect(said).toMatchObject({ messages: 2, secrets: [5] });
    const plan = await read(found.items[1]!);
    expect(plan).toEqual({ text: "# Plan\n\nUse [redacted]\n", messages: 0, secrets: [3] });
  });

  it("does not read through a folder or file that became a link", async () => {
    const root = home();
    const secretFolder = home();
    put(path.join(secretFolder, "private.md"), "private");
    mkdirSync(path.join(root, ".claude"), { recursive: true });
    symlinkSync(secretFolder, path.join(root, ".claude", "plans"));
    expect((await scan("claude-code", defaultRoots(root)))!.items).toEqual([]);

    // The tool's own folder may be a link.
    const linked = home();
    put(path.join(secretFolder, "plans", "p.md"), "a plan");
    symlinkSync(secretFolder, path.join(linked, ".claude"));
    const [item] = (await scan("claude-code", defaultRoots(linked)))!.items;
    expect((await read(item!)).text).toBe("a plan");
    // Swapped after it was listed.
    unlinkSync(path.join(secretFolder, "plans", "p.md"));
    symlinkSync(path.join(secretFolder, "private.md"), path.join(secretFolder, "plans", "p.md"));
    await expect(read(item!)).rejects.toThrow("may not be read");
  });

  it("follows no link out of its folders and reads nothing that may not be read", async () => {
    const root = home();
    const outside = put(path.join(home(), "elsewhere", "private.jsonl"), jsonl(claude("user", "private")));
    mkdirSync(path.join(root, ".claude", "projects", "p"), { recursive: true });
    symlinkSync(outside, path.join(root, ".claude", "projects", "p", "link.jsonl"));
    symlinkSync(path.dirname(outside), path.join(root, ".claude", "projects", "linked"));
    put(path.join(root, ".claude", "plans", "id_notes.md"), "key");
    expect((await scan("claude-code", defaultRoots(root)))!.items).toEqual([]);
    await expect(read({ tool: "claude-code", path: "/x/.env" } as Item)).rejects.toThrow("may not be read");
  });

  it("cuts very long conversations and skips files too large to read", async () => {
    const root = home();
    const folder = path.join(root, ".claude", "projects", "p");
    const long = "x".repeat(400_000);
    put(path.join(folder, "long.jsonl"), jsonl(...Array.from({ length: 4 }, () => claude("user", long))));
    chmodSync(put(path.join(folder, "locked.jsonl"), "{}"), 0o000);
    put(path.join(folder, "late.jsonl"), jsonl(claude("assistant", "hello"), ...Array.from({ length: 250 }, () => ({ type: "x" }))));
    put(path.join(folder, "early.jsonl"), jsonl(claude("user", "Asked first"), ...Array.from({ length: 250 }, () => ({ type: "x" }))));
    truncateSync(put(path.join(folder, "huge.jsonl"), ""), 2 * 1024 ** 3 + 1);
    const found = (await scan("claude-code", defaultRoots(root)))!;
    expect(found.problems.join("\n")).toContain(`${path.join(folder, "huge.jsonl")} is too large to read.`);
    expect(found.problems.join("\n")).toContain("locked.jsonl could not be read: ");
    const said = await read(found.items.find((item) => item.path.endsWith("long.jsonl"))!);
    expect(said.messages).toBe(4);
    expect(said.text.length).toBeLessThan(1_300_000);
    expect(said.text).toContain("the conversation is very long");
    // No one asked anything in it, so it is named after its file.
    expect(found.items.find((item) => item.path.endsWith("late.jsonl"))!.title).toBe("late.jsonl");
  });
});

describe("antigravity", () => {
  const transcript = jsonl(
    { type: "USER_INPUT", content: "<USER_REQUEST>\nPlan the restore fix\n</USER_REQUEST>\n<meta/>" },
    { type: "PLANNER_RESPONSE", content: "", tool_calls: [] },
    { type: "GENERIC", content: "tool output" },
    { type: "PLANNER_RESPONSE", content: "Read status first." },
    { type: "USER_INPUT", content: "and plain text" },
    { type: "USER_INPUT", content: "<USER_REQUEST></USER_REQUEST>" },
  );
  const brain = (root: string, conversation: string) => {
    const folder = path.join(root, ".gemini", "antigravity-cli", "brain", conversation);
    put(path.join(folder, ".system_generated", "logs", "transcript.jsonl"), transcript);
    put(path.join(folder, ".system_generated", "logs", "transcript_full.jsonl"), transcript);
    put(path.join(folder, "implementation_plan.md"), "# Plan");
    put(path.join(folder, "notes.txt"), "no");
    return folder;
  };

  it("takes title and workspace from its index", async () => {
    const root = home();
    brain(root, "c1");
    brain(root, "c2");
    put(path.join(root, ".gemini", "antigravity-cli", "brain", "stray.md"), "no");
    mkdirSync(path.join(root, ".gemini", "antigravity"), { recursive: true });
    const database = new DatabaseSync(path.join(root, ".gemini", "antigravity-cli", "conversation_summaries.db"));
    database.exec("CREATE TABLE conversation_summaries (conversation_id TEXT, title TEXT, workspace_uris TEXT)");
    database.prepare("INSERT INTO conversation_summaries VALUES (?, ?, ?)").run("c1", "Restore plan", '["file:///code/my%20app"]');
    database.prepare("INSERT INTO conversation_summaries VALUES (?, ?, ?)").run("c2", "", '["file://elsewhere/%E0"]');
    database.prepare("INSERT INTO conversation_summaries VALUES (?, ?, ?)").run("c3", "No workspace", null);
    database.close();

    const found = (await scan("antigravity", defaultRoots(root)))!;
    expect(found.problems).toEqual([]);
    expect(found.items.map((item) => [item.kind, item.title, item.cwd])).toEqual([
      ["session", "Restore plan", "/code/my app"],
      ["artifact", "implementation_plan.md", "/code/my app"],
      ["session", "Plan the restore fix", null],
      ["artifact", "implementation_plan.md", null],
    ]);
    expect((await read(found.items[0]!)).text).toBe(
      "## You\n\nPlan the restore fix\n\n## Antigravity\n\nRead status first.\n\n## You\n\nand plain text\n",
    );
  });

  it("goes on without an index it cannot use", async () => {
    const root = home();
    brain(root, "c1");
    put(path.join(root, ".gemini", "antigravity-cli", "conversation_summaries.db"), "not a database".repeat(100));
    const found = (await scan("antigravity", defaultRoots(root)))!;
    expect(found.items).toHaveLength(2);
    expect(found.problems[0]).toContain("in a form Tandem does not know");
  });
});

describe("codex", () => {
  it("reads sessions by day and leaves out the context it gave itself", async () => {
    const root = home();
    const message = (role: string, text: string) => ({ type: "response_item", payload: { type: "message", role, content: [{ type: "input_text", text }] } });
    put(
      path.join(root, ".codex", "sessions", "2026", "12", "01", "rollout.jsonl"),
      jsonl({ type: "session_meta", payload: { cwd: "/code/app" } }, message("user", "<environment_context/>"), message("developer", "rules"), message("user", "Add a guard"), message("assistant", "Done."), { type: "event_msg" }),
    );
    const found = (await scan("codex", defaultRoots(root)))!;
    expect(found.items.map((item) => [item.title, item.cwd])).toEqual([["Add a guard", "/code/app"]]);
    expect((await read(found.items[0]!)).text).toBe("## You\n\nAdd a guard\n\n## Codex CLI\n\nDone.\n");
  });

  it("is not there when the tool is not installed", async () => {
    expect(await scan("codex", defaultRoots(home()))).toBeNull();
    const root = home();
    put(path.join(root, ".codex"), "a file, not a folder");
    expect(await scan("codex", defaultRoots(root))).toBeNull();
  });
});
