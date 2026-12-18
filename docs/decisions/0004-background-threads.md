# 0004: Threads run in the background

Status: accepted and built, 2026-12-18 (G4 slice 2a). Goes with [0003](0003-threads-hold-tasks.md). Frames: pa0j2X (Running N of M, Waiting, Start now), p0nuhc (stop one, others keep going). Adding a task to a running thread (QCov5d, "Message this thread") is slice 2b, not built.

## Why

`start_threads` used to wait for every thread, so the user could not talk to the coordinator, stop one thread or start a waiting one while threads ran.

## What changed

Only an interactive desktop turn gets this: the chat route runs in the background when the body has `background: true` and the session is not the Bot, not a resume and has no hat. Jobs, Tandem Bot, `compare`, resume of held threads and the CLI keep the blocking `start_threads`.

1. **`TurnOptions.background`.** After the plan is approved, `start_threads` hands `BackgroundJob`s (`title`, `edits`, `run(signal, thread)`) to `background.start(planId, jobs)` and returns at once ("Started N threads in the background... Do not wait for them"). Each job is the existing `delegate`, so held threads, switching agent and worktrees behave as before. The `thread` callback reports every thread id a job creates, including the second one made by a hand-off.
2. **`apps/daemon/src/background.ts`.** Per conversation: slots from `agents.threads`, a plan with any editing task runs its threads one at a time (FIFO), and only one writing thread runs per conversation. Stop one thread (`POST threads/:id/stop`), start a waiting one (`POST sessions/:id/start-waiting`, ignores the slot cap, not the writer lock: 409 `busy`), cancel everything, stop with the daemon. When the last thread of a plan ends, the host hands the joined reports (plan order) to the daemon exactly once, unless the conversation was cancelled or the daemon is stopping.
3. **Reports turn.** A turn with no HTTP stream and no user message. It stores a synthetic assistant call `thread_reports` (input: the plan id only) and its tool result (the reports, wrapped as untrusted), emits `{type:"reports", planId}`, and lets the coordinator answer. If the conversation is mid-turn, the reports wait and run when that turn ends. Thread output never becomes user text.
4. **Questions after the turn.** A thread may ask for approval after its turn ended. The daemon remembers who asked (`askedBy`) and answers `deny` for a stopped thread's questions and for every question of a cancelled conversation, so nothing waits forever. A plan the coordinator proposes inside a reports turn always asks, so report text cannot chain thread starts unattended.
5. **State.** `GET sessions/:id` also returns `working` (turn or any thread) and `background` (`running` with thread ids, `waiting`, `slots`). The desktop polls while `running || working`, marks a thread interrupted only when neither is true, and keeps approval cards live while threads work. Home, jobs `busy`, the project-folder check and activity use `working`. The conversation's MCP servers stay open until its last thread ends.

## Restart

A daemon restart interrupts running threads (the store marks them `interrupted`). Waiting jobs and a pending reports turn are lost; the plan card shows them as not started.

## Not in this slice

Adding a task to a running thread (2b). Ask or note to the coordinator (3). Steer, pause, shared findings (4). Writing threads in parallel. A slot cap across conversations. Notes for 2b: single-task threads run through `once`, so added tasks need the in-order path; set a closed flag before `done`; hand-off must carry added tasks; waiting jobs have no thread row; cap tasks at `maxTasksPerThread` and text size; 409 for threads the host does not own.
