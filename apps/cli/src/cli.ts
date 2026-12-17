import { readFileSync } from "node:fs";
import path from "node:path";
import type { AgentEvent } from "@tandem/core";
import { keychainService, type ProviderName, providerNames } from "@tandem/providers";

export type Terminal = {
  write(text: string): void;
  confirm(question: string): Promise<boolean>;
  /** Runs a program attached to the user's terminal, so secrets are typed into it, not passed as arguments. */
  run(file: string, args: string[]): void;
};

export const usage = `tandem projects
tandem project add <name> <folder>...
tandem chat <project|-> <message>
tandem undo <checkpoint>
tandem key set <${providerNames.join("|")}>
`;

function client(dataDirectory: string) {
  let info: { port: number; token: string };
  try {
    info = JSON.parse(readFileSync(path.join(dataDirectory, "daemon.json"), "utf8"));
  } catch {
    throw new Error("the daemon is not running");
  }
  return async (route: string, body?: unknown): Promise<Response> => {
    const response = await fetch(`http://127.0.0.1:${info.port}${route}`, {
      headers: { authorization: `Bearer ${info.token}` },
      ...(body === undefined ? {} : { method: "POST", body: JSON.stringify(body) }),
    });
    if (!response.ok) throw new Error(((await response.json()) as { error: string }).error);
    return response;
  };
}

async function* lines(stream: ReadableStream<Uint8Array>): AsyncGenerator<string> {
  const decoder = new TextDecoder();
  let buffered = "";
  for await (const chunk of stream as unknown as AsyncIterable<Uint8Array>) {
    const parts = (buffered + decoder.decode(chunk, { stream: true })).split("\n");
    buffered = parts.pop()!;
    yield* parts;
  }
}

type Project = { id: string; name: string; folders: { path: string }[] };

export async function runCli(argv: string[], terminal: Terminal, dataDirectory: string): Promise<void> {
  const [command, first, ...rest] = argv;

  if (command === "key" && first === "set" && providerNames.includes(rest[0] as ProviderName)) {
    // `-w` last makes `security` prompt for the key.
    terminal.run("/usr/bin/security", ["add-generic-password", "-U", "-s", keychainService, "-a", rest[0]!, "-w"]);
    return;
  }

  const addProject = command === "project" && first === "add" && rest.length >= 2;
  const chat = command === "chat" && first !== undefined && rest.length > 0;
  const undo = command === "undo" && first !== undefined;
  if (command !== "projects" && !addProject && !chat && !undo) {
    terminal.write(usage);
    return;
  }

  const call = client(dataDirectory);
  if (undo) {
    const { restored } = (await (await call(`/checkpoints/${encodeURIComponent(first)}/undo`, {})).json()) as {
      restored: string[];
    };
    terminal.write(`restored ${restored.join(", ")}\n`);
    return;
  }
  if (addProject) {
    const [name, ...folders] = rest;
    // Adding a folder by hand is the act of trusting it.
    await call("/projects", { name, folders: folders.map((folder) => ({ path: path.resolve(folder), trusted: true })) });
    terminal.write(`added ${name}\n`);
    return;
  }

  const projects = (await (await call("/projects")).json()) as Project[];
  if (command === "projects") {
    for (const project of projects) {
      terminal.write(`${project.name}  ${project.folders.map((folder) => folder.path).join(", ")}\n`);
    }
    return;
  }

  const project = projects.find((candidate) => candidate.name === first);
  if (first !== "-" && !project) throw new Error(`no project called ${first}`);
  const session = (await (await call("/sessions", { projectId: project?.id ?? null })).json()) as { id: string };
  const response = await call(`/sessions/${session.id}/messages`, { text: rest.join(" ") });
  let checkpoint: number | undefined;
  for await (const line of lines(response.body!)) {
    const { threadId, event } = JSON.parse(line) as { threadId: string | null; event: AgentEvent };
    if (event.type === "plan") {
      for (const task of event.tasks) terminal.write(`  - ${task.title}: ${task.brief}\n`);
      const approved = await terminal.confirm(`Start ${event.tasks.length} thread(s)?`);
      await call(`/approvals/${event.planId}`, { approved });
      continue;
    }
    const who = threadId ? `[${threadId.slice(0, 4)}] ` : "";
    if (event.type === "approval") {
      terminal.write(`\n${who}${event.path}: ${event.reason}\n${event.preview}\n`);
      const approved = await terminal.confirm(`Allow ${event.tool}?`);
      await call(`/approvals/${event.approvalId}`, { approved });
    }
    if (event.type === "changed") checkpoint = event.checkpoint;
    if (event.type === "context" && event.files.length) terminal.write(`instructions: ${event.files.join(", ")}\n`);
    if (event.type === "compacted") terminal.write("earlier messages were summarized to save context\n");
    if (event.type === "text" && !threadId) terminal.write(event.text);
    if (event.type === "tool-end") {
      terminal.write(`${who}< ${event.name} ${event.isError ? "failed" : "ok"} ${event.durationMs} ms\n`);
    }
    if (event.type === "tool-start") terminal.write(`\n${who}> ${event.call.name} ${JSON.stringify(event.call.input)}\n`);
    if (event.type === "failed") terminal.write(`\n${who}failed: ${event.reason}\n`);
    if (event.type === "done" && threadId) terminal.write(`${who}done\n`);
    if (event.type === "cancelled") terminal.write(`\n${who}cancelled\n`);
  }
  terminal.write("\n");
  if (checkpoint !== undefined) terminal.write(`files changed. To undo: tandem undo ${checkpoint}\n`);
}
