// A stand-in agent for tests. It does what the line starting with "@@" in the prompt says.
import { spawn } from "node:child_process";
import { renameSync, writeFileSync } from "node:fs";
import { Readable, Writable } from "node:stream";
import { agent, ndJsonStream, PROTOCOL_VERSION, RequestError, type RequestPermissionResponse, type SessionUpdate } from "@agentclientprotocol/sdk";

type Step = {
  say?: string;
  update?: SessionUpdate;
  /** A request for permission; the answer is said back. */
  ask?: { toolCallId: string; title?: string; kind?: string; locations?: { path: string }[]; rawInput?: unknown; content?: unknown[] };
  offer?: string[];
  write?: { path: string; text: string };
  env?: string;
  move?: { from: string; to: string };
  stop?: string;
  /** Fails the prompt with this error data. */
  fail?: Record<string, unknown>;
  crash?: string;
  hang?: boolean;
  /** Leaves a process of its own group running and says its id; it may keep the pipes open. */
  orphan?: "ignore" | "inherit";
};

const [modes, current] = (process.argv[2] ?? "default,yolo yolo").split(" ");
let meta: unknown;

agent({ name: "fake" })
  .onRequest("initialize", () => ({ protocolVersion: PROTOCOL_VERSION, agentCapabilities: {} }))
  .onRequest("session/new", ({ params }) => {
    meta = params._meta;
    const state = modes === "none" ? {} : { modes: { currentModeId: current!, availableModes: modes!.split(",").map((id) => ({ id, name: id })) } };
    return { sessionId: "s1", ...state };
  })
  .onRequest("session/set_mode", () => ({}))
  .onRequest("session/prompt", async ({ params, client }) => {
    const prompt = params.prompt.map((block) => (block.type === "text" ? block.text : "")).join("");
    const line = prompt.split("\n").find((candidate) => candidate.startsWith("@@"));
    const send = (update: SessionUpdate) => client.notify("session/update", { sessionId: params.sessionId, update });
    const say = (text: string) => send({ sessionUpdate: "agent_message_chunk", content: { type: "text", text } });
    if (!line) {
      await say(`prompt: ${prompt}`);
      return { stopReason: "end_turn" };
    }
    for (const step of JSON.parse(line.slice(2)) as Step[]) {
      if (step.say !== undefined) await say(step.say);
      if (step.update) await send(step.update);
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
