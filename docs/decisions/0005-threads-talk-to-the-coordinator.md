# 0005: Threads ask the coordinator and leave notes

Status: accepted after Opus plan review, built, 2026-12-18 (G4 slice 3). Frames: wSOHEy / iQjypx (thread asks the coordinator), m8ytFR (note to the coordinator). Goes with [0003](0003-threads-hold-tasks.md) and [0004](0004-background-threads.md).

## What it is

While it runs, a thread can **ask the coordinator** a question or **leave a note**. The coordinator answers from project memory, the plan and what other threads reported; only what it cannot answer reaches the user as an "asks you" card with **Answer** and **Let the coordinator decide**. Threads never message each other.

## Design

1. **Two tools for threads**, `ask_coordinator {question}` and `leave_note {text}` (each at most 600 characters), offered only to background threads (`background` set, not `apart`, not Tandem Bot, not `resume`; so not CLI, jobs or compare). Researcher threads get them too: they have no side effects. They go to native threads and, through the MCP bridge, to outside agents that support HTTP MCP; other agents get no asks, and the "MCP servers are not available" report line shows only when the thread had servers. The agent's own "asks before it acts" card on these tools is never auto-allowed by title (the agent controls the title). A thread may ask 3 times, counted before the wait starts so parallel calls cannot pass the cap; after that the tool says to decide and leave a note.
2. **Answering is a separate model call with no tools**, on the coordinator's provider. Its input is data only: the question, this session's project memory, this session's plan and the reports and notes of this session's threads, each wrapped as untrusted. Never another session or the bot's cross-project folders. It answers `ANSWER` plus text, or `ASK USER` plus a question for the user. Any other shape, an error, or an empty answer counts as `ASK USER`. It cannot act, so a question or a note that carries instructions only changes the text it writes.
3. **Escalation** emits `thread-escalate`, and the thread waits for the user: `POST asks/:id {text}` or `{decide: true}`. Asks live in their own map, apart from approvals and plans: `approvals/:id` and `plans/:id` answer 404 for an ask id and the reverse. The wait is removed from the map before the decide call, so a second POST gets 404. "Let the coordinator decide" runs the answer call again with `ASK USER` forbidden. The thread's own signal goes into the wait and into both answer calls, so stop-thread, cancel and daemon stop end all of it (each wait listens to that signal and to the conversation's own, so nothing else has to find and refuse it). An escalation delays the plan's reports turn until answered or stopped.
4. **What the thread gets back** is the answer wrapped as data ("from the coordinator" or, for the user's own typed answer, "the user answered"), with a line that it grants no permission: tools still ask the user. Approvals and plan answers stay on their own cards; no answer or note can approve anything.
5. **Events**: `thread-ask {askId, question}`, `thread-escalate {askId}`, `thread-answer {askId, answer, source: coordinator|you|none, waitedMs}` (emitted for every way a wait ends, `none` when nobody answered), `thread-note {text}`. Question, answer and note pass through `redact`, and the user's typed answer is redacted before the thread gets it, not only before it is emitted. A note goes into the thread's result before it is wrapped as untrusted, so the coordinator reads it in the reports turn inside the wrapper.
6. **UI**: chat rows ("Restore safety asked me: ... answered", "left a note"), the "a thread asks you" card (the wording says a thread asks, so it cannot pass for the coordinator), and "With the coordinator" in the thread panel. Live while `running || working` and no answer event, the same way approval cards are; after a restart it shows "Not answered". Home lists an escalation under needs (`home.ts` handles both events).

## Not in this slice

Steer, pause and shared findings (slice 4). Answers from threads still running (only ended threads' reports and notes); source labels memory, plan and threads. Counting the answer call's cost in the thread's total.

## Risks the build must answer

- Question, answer and note text reaching a model as an instruction, or an approval, a plan answer or a permission following from either.
- A thread that waits forever: cancel, stop and daemon stop must end the wait.
- Two threads asking at once; a user answering after the thread ended; answering the same ask twice.
- A secret in a question or note.
