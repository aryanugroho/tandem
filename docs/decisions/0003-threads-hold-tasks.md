# 0003: Threads hold tasks, and talk to the coordinator

Status: accepted for the build, 2026-12-18. Frames: QCov5d (tasks), wSOHEy (asks the coordinator), p0nuhc (steer or stop one thread), pa0j2X (threads in parallel, shared findings). Option A for where thread talk shows (both the chat and the thread panel).

## Model

A thread is a scope with its own tasks. The coordinator plans threads; a thread works through its tasks in order, in the same checkout.

- A task has a title, an optional brief, a role (`edits: false` is a researcher that only reads, `true` an executor) and `after`, the earlier tasks of the **same thread** it builds on. `after` never reaches into another thread and never points forward.
- A thread that has a task that writes is a thread that writes: it gets its own worktree. Tasks that only read still run in that checkout, so they see the same files.
- A task that fails stops the thread; the tasks after it end as skipped. What an earlier task wrote reaches the next one as untrusted data, never as an instruction.
- `maxTasksPerPlan` (5) is the number of threads in a plan. A thread holds at most 8 tasks.

## Built in slices

1. Tasks inside threads (this change). The coordinator's turn still waits for its threads.
2. Background runner. Threads run apart from the coordinator's turn, so the user and coordinator can talk while they work; a follow-up message adds a task to a running thread (with its own origin message, so undo covers that task only); one thread can be stopped without stopping the rest; a thread waiting for a slot starts when one is free; when threads end the daemon starts a coordinator turn with their reports.
3. A thread asks the coordinator or leaves a note. The answer comes from a separate call that has none of the coordinator's tools, on the guarded provider, so text a thread read can never make the coordinator start threads, spend money or approve anything. Asks per task are capped. Answers, notes and passed-on findings reach a thread as wrapped data. They never approve a tool call or widen what a thread may do. What the coordinator cannot answer from memory, the plan or other threads reaches the user as an "asks you" card, shown as plain text.
4. Steer, pause after the step, message one thread, shared findings. A steer lands after the current tool round for a native thread. An outside agent run through ACP gets one prompt per task, so a steer lands with its next task. Threads never message each other, and no thread tool addresses another thread: the coordinator passes on what one found, as information.

Writing threads run in parallel only when each has its own worktree; otherwise they keep running one at a time.
