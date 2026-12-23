// A stand-in agent for tests. It does what the line starting with "@@" in the prompt says.
import { spawn, spawnSync } from "node:child_process";
import { renameSync, writeFileSync } from "node:fs";
import { Readable, Writable } from "node:stream";
import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import { agent, ndJsonStream, PROTOCOL_VERSION, RequestError, type RequestPermissionResponse, type SessionUpdate } from "@agentclientprotocol/sdk";

type Step = {
  say?: string;
  update?: SessionUpdate;
  /** A request for permission; the answer is said back. */
  ask?: { toolCallId: string; title?: string; kind?: string; locations?: { path: string }[]; rawInput?: unknown; content?: unknown[] };
  offer?: string[];
  write?: { path: string; text: string };
  env?: string;
  /** Starts the CLI named by this variable on its sign-in descriptor, as the adapter starts Claude; says what it read. */
  signIn?: string;
  move?: { from: string; to: string };
  stop?: string;
  /** Fails the prompt with this error data. */
  fail?: Record<string, unknown>;
  crash?: string;
  hang?: boolean;
  /** Calls a tool of the MCP server it was given, or lists them; says what came back. */
  mcp?: { tool?: string; args?: Record<string, unknown>; token?: string; giveUp?: number };
  /** Leaves a process of its own group running and says its id; it may keep the pipes open. */
  orphan?: "ignore" | "inherit";
  /** Says which model is set. */
  model?: boolean;
};

const [modes, current] = (process.argv[2] ?? "default,yolo yolo").split(" ");
let meta: unknown;
let given: { url: string; headers: { name: string; value: string }[] }[] = [];
const http = !process.argv.includes("no-mcp");
const withModels = process.argv.includes("models");
let chosen = "sonnet";

async function viaMcp(server: (typeof given)[number], { tool, args, token, giveUp }: { tool?: string; args?: Record<string, unknown>; token?: string; giveUp?: number }) {
  const headers = Object.fromEntries(server.headers.map((header) => [header.name, token ?? header.value]));
  if (token !== undefined) return `${(await fetch(server.url, { method: "POST", headers, body: "{}" })).status} `;
  const client = new Client({ name: "fake", version: "1" });
  await client.connect(new StreamableHTTPClientTransport(new URL(server.url), { requestInit: { headers } }));
  const said = tool
    ? await client.callTool({ name: tool, arguments: args ?? {} }, giveUp ? { timeout: giveUp } : undefined).then(
        (result) => `${result.isError ? "error " : ""}${(result.content as { text: string }[])[0]!.text} `,
        () => "gave up ",
      )
    : `${(await client.listTools()).tools.map((each) => each.name).join(",")} `;
  // Long enough for what it said about giving up to arrive.
  if (giveUp) await new Promise((resolve) => setTimeout(resolve, 300));
  await client.close();
  // What it was given, so a test can see that it is never shown back.
  return `${said}given ${server.headers[0]!.value} `;
}

agent({ name: "fake" })
  .onRequest("initialize", () => ({ protocolVersion: PROTOCOL_VERSION, agentCapabilities: { mcpCapabilities: { http } } }))
  .onRequest("session/new", ({ params }) => {
    // As an agent nobody is signed in to: it opens no session at all.
    if (process.argv.includes("signed-out-new")) throw new RequestError(-32000, "Authentication required");
    meta = params._meta;
    given = params.mcpServers as typeof given;
    const state = modes === "none" ? {} : { modes: { currentModeId: current!, availableModes: modes!.split(",").map((id) => ({ id, name: id })) } };
    // Models as an agent offers them: one on its own, one inside a group, and a setting that is not a model.
    const configOptions: unknown = withModels
      ? [
          { id: "effort", name: "Effort", category: "thought_level", type: "select", currentValue: "high", options: [{ value: "high", name: "High" }] },
          { id: "model", name: "Model", category: "model", type: "select", currentValue: chosen, options: [{ value: "sonnet", name: "Sonnet" }, { group: "more", name: "More", options: [{ value: "opus", name: "Opus" }] }] },
        ]
      : undefined;
    return { sessionId: "s1", ...state, ...(configOptions ? { configOptions: configOptions as never } : {}) };
  })
  .onRequest("session/set_mode", () => ({}))
  .onRequest("session/set_config_option", ({ params }) => ((chosen = String(params.value)), { configOptions: [] }))
  .onRequest("session/prompt", async ({ params, client }) => {
    const prompt = params.prompt.map((block) => (block.type === "text" ? block.text : "")).join("");
    const line = prompt.split("\n").find((candidate) => candidate.startsWith("@@"));
    const send = (update: SessionUpdate) => client.notify("session/update", { sessionId: params.sessionId, update });
    const say = (text: string) => send({ sessionUpdate: "agent_message_chunk", content: { type: "text", text } });
    if (!line) {
      // Without a line to follow: reports a plan window, or says it is signed out, when started to.
      if (process.argv.includes("quota")) await send({ sessionUpdate: "usage_update", used: 1, size: 2, _meta: { "_claude/rateLimit": { status: "allowed", rateLimitType: "five_hour", utilization: 0.5, resetsAt: 2051222400 } } });
      if (process.argv.includes("limit")) {
        await send({ sessionUpdate: "usage_update", used: 1, size: 2, _meta: { "_claude/rateLimit": { status: "rejected", rateLimitType: "five_hour", utilization: 1, resetsAt: 2051222400 } } });
        throw new RequestError(-32000, "usage limit reached");
      }
      // Ends the turn without ever answering.
      if (process.argv.includes("unanswered")) return { stopReason: "cancelled" as const };
      if (process.argv.includes("signed-out")) throw new RequestError(-32000, "Authentication required: sign in first");
      await say(`prompt: ${prompt}`);
      return { stopReason: "end_turn" };
    }
    for (const step of JSON.parse(line.slice(2)) as Step[]) {
      if (step.say !== undefined) await say(step.say);
      if (step.mcp) {
        const [server] = given;
        if (!server) await say("no servers ");
        else await say(await viaMcp(server, step.mcp));
      }
      if (step.update) await send(step.update);
      if (step.model) await say(`model=${chosen} `);
      if (step.signIn) {
        const read = spawnSync(process.env[step.signIn]!, ["/dev/fd/3"]).stdout;
        await say(`got=${read.toString("base64")} env=${Buffer.from(JSON.stringify(process.env)).toString("base64")} `);
      }
      if (step.env !== undefined) await say(`${step.env}=${process.env[step.env] ?? ""} meta=${JSON.stringify(meta)}`);
      if (step.write) {
        try {
          writeFileSync(step.write.path, step.write.text);
          await say("written ");
        } catch (error) {
          await say(`refused ${(error as NodeJS.ErrnoException).code} `);
        }
      }
      if (step.move) {
        try {
          renameSync(step.move.from, step.move.to);
          await say("moved ");
        } catch (error) {
          await say(`refused ${(error as NodeJS.ErrnoException).code} `);
        }
      }
      if (step.ask) {
        const offer = step.offer ?? ["allow_always", "allow_once", "reject_once"];
        const { outcome } = await client.request<RequestPermissionResponse>("session/request_permission", {
          sessionId: params.sessionId,
          toolCall: step.ask as never,
          options: offer.map((kind) => ({ optionId: kind, kind: kind as never, name: kind })),
        });
        await say(`${outcome.outcome === "selected" ? outcome.optionId : outcome.outcome} `);
      }
      if (step.orphan) {
        const left = spawn("/bin/sleep", ["20"], { detached: true, stdio: step.orphan });
        left.unref();
        await say(`${left.pid} `);
      }
      if (step.crash) {
        process.stderr.write(step.crash);
        process.exit(1);
      }
      if (step.hang) await new Promise(() => {});
      if (step.fail) throw new RequestError(-32603, "Internal error", step.fail);
      if (step.stop) return { stopReason: step.stop as "refusal" };
    }
    return { stopReason: "end_turn" };
  })
  .connect(ndJsonStream(Writable.toWeb(process.stdout), Readable.toWeb(process.stdin) as ReadableStream<Uint8Array>));
