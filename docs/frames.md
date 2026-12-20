# Frame ledger

Every frame of the `Mvp desktop` group on the Wonderblok canvas. Done means built as drawn and covered by a test.
Milestones here are a plan, not the PRD's contract.

| Frame | Name | Milestone | Status | Still missing |
| --- | --- | --- | --- | --- |
| XCRqmt | New chat | M1 | partial | Suggestion chips, model chooser, attach, voice |
| y2pKOn | Threads per message | M1 | partial | Talking while threads run, Context/Artifacts/Browser tabs, search, memory sources, plan progress in the status chip, friendly model names |
| m8ytFR | Thread detail | M1 | partial | Message a thread, Open in editor, cost |
| uatn0d | Decision card from a thread | M2 | partial | Only its style, for plan approval; thread decisions not built |
| X5En1Z | Thread needs you | M2 | partial | Ask why, ⌘↵, the pill above the composer, "Needs you" group in the panel |
| NWbdTr | Open a thread worktree in your editor | M2 | partial | Diff size and Review diff on the card, pausing the thread while you edit, keyboard shortcuts, worktree settings, parallel writers. Failed and cancelled threads are committed too, so their work can be reviewed |
| vyPCkF | Changes, review diff | M2 | partial | Open in, per-file diff in the panel only for one checkpoint at a time |
| bbBCYr | Undo, a file changed since | M2 | partial | Who changed it and which lines, the banner in the panel |
| BUpqp6 | Undo done, redo | M2 | built |  |
| pS5j4z | Where threads run | M2 | partial | Runtime chooser and outside agents built. No MCP line yet. Cloud sandbox is out of the MVP |
| 7EUauw | Message hover actions | M2 | partial | Reactions, edit, forward, the more menu |
| 1q0hy6 | Scrolled up, jump to latest | M2 | partial | Day and time separators |
| DMPnAm | Attachments become mentions | M2 | partial | Paperclip, paste and drop attach up to 8 files (images, PDF, text) shown as chips above the text, not at the caret; sent chips stay in the conversation with a picture for images. Missing: inline mention at the caret, the @ menu (threads, artifacts, earlier files), PDF page ranges; the native coordinator gets the file path, not the pixels. |
| S2v7Se | Project memory | M3 | done | "Add a fact" also on the filled tab. No "Edits in files stay live": the files are read on each request. |
| EymOCM | Project settings, Folders | M3 | partial | No "Start from" or editable worktree folder and branch name |
| mkbx9Z | Project settings, General | M3 | partial | No coordinator model, Quota guard, "After merge" or Tandem Bot yet (later milestones) |
| a7W8lf | Settings, Agents | M4 | partial | Routing and fallback for Code and Research. Images, Voice and Video are listed with their one maker each and whether its key is saved; there is nothing to choose or fall back to yet (no Google Imagen or Veo). Compare is always on request only, so it has no toggle |
| 31yDbz | Tools and MCP in chat | M4 | partial | Server logos, one-line arguments, approval inside the call row, the "Using tools" pill. Lists from a server show as text |
| iJBWlK | Settings, MCP servers | M4 | partial | Sign in and Sign out (added to the frame) built for HTTP servers; no real provider signed in to yet. Server logos |
| 73AgqY | Project settings, MCP servers | M4 | partial | Server logos, the tool names under "Tools that write" and choosing other than "Ask each time" for them |
| CytXTS | Add an MCP server | M4 | partial | "On in" (a server added from a project belongs to it), a value field per variable |
| LzVLYQ | Settings, Permissions and quota | M5 | partial | Choices are only as strict as the default or stricter, bar the thread question. Project pages have no permissions of their own |
| CgAfo7 | Quota guard | M5 | partial | Card, composer chip and waiting work for outside agents that report a plan window (Claude Code). No Context panel section |
| Cl4IVF | Quota monitor | M5 | partial | Windows as agents report them, today's estimated API spend for Claude. No menu bar item; other providers' usage is not known |
| fTetsr | Chat, held back by the spend limit | M5 | partial | Claude chat calls are held once the limit is reached, not when a call would cross it (picture requests are checked against their estimate first); no composer chip or threads panel count yet |
| 0ACYb1 | Out of quota, switch and continue | M5 | partial | Switches between outside agents or to Tandem's own agent, in a new session with the brief, notes and branch. No per-model choices, no rejected-key row, no "N threads waiting" chip |
| Gn1UMp | Model chooser | M5 | partial | No context size. Notes only for Claude models |
| UiEjLh | Settings, Providers | M5 | partial | No usage bars (quota) or "Add provider". ElevenLabs is listed (key and test only). "Add ACP agent" (kWvqLL) is built: variables are named, not given values in the form, and Test reports only the asking mode. Ollama's "Models" is in the chooser |
| RItons | Compare on request | M5 | partial | No Tests row (Tandem runs none, and a thread's own claim is not one) or Recommended badge. Cost only where a price is known. "Use this" shows the branch to merge; it merges nothing and is not remembered |
| WF59LK | Settings, Providers, API key states | M5 | partial | No last-worked time, rejected-at time or "Open billing" |
| B3fUFh | Home | M6 | partial | Greeting with what happened since the window was left, Needs you (only a short plain command can be allowed from here), Recent chats, Timeline and Running now, with the all-caught-up state. From Tandem Bot (3 newest, plain text) and Jobs today. Missing: media in Recent (a picture, recording or clip is not tied to the chat that made it yet, so there is nothing to open from a card), profile row in the sidebar (M8) |
| eKpP69 | Global search | M6 | partial | ⌘K search over chats, threads, files and memory with filters, keyboard and "Start threads on". A file result is shown in Finder, not opened. Missing: artifacts (M7), "Switch model" ⌘M, agent mark on thread rows |
| 36iAmp | Sidebar minimized | M6 | partial | Icon rail with Home, search, new chat, project tiles with waiting counts, plain chats with a hover card, expand, quota and settings; stays minimized. Missing: profile (M8), model and date on the card |
| RwSKJo | Small window, Chat | M6 | partial | Under 900px: compact header, tabs, sidebar slides over, diffs take the window; minimum width 480. Missing: Artifacts and Browser tabs (M7, M10) |
| bGpqtB | Small window, Jump to | M6 | partial | The list itself (empty search) with ⌘1 to ⌘9. Missing: ⌃Tab, ⌘[ ⌘] back and forward, agent mark on thread rows |
| AHbBZU | Small window, Threads | M6 | partial | Threads tab at full width with Back to the chat. Missing: Artifacts and Browser tabs (M7, M10), Other work group, the ⌘1 hint (⌘1 opens the first project) |
| uc7gAt | Links, sources and artifact in chat | M7 | partial | Link cards show the address only: no fetched title or icon until the browser (M10). Sources are the files read and addresses named, without excerpts. A file chip shows the file in Finder. Documents are files under `artifacts/`; Open shows them in Finder. Versions count the writes in this chat only, and a card appears when the turn ends. Files outside the project folders, such as a thread's own checkout, are listed but not opened. |
| KewX1Q | Artifacts from other tools | M7 | partial | Artifacts tab by tool and project, with the found-work card. Opening one shows it in Finder: no preview. No Context or Browser tabs yet, no Cursor. ⌘K finds them by title. |
| Sfbgke | Import into storage | M7 | partial | Claude Code, Antigravity and Codex; copy, link or skip. Projects are matched by folder, not chosen per tool. No Move, no time estimate, no Cursor. Codex format unverified on a real install. |
| 0RoTag | Settings, Storage | M7 | partial | No Change… (moving the folder), no adding never-read rules, no switching access off (both are always on). Housekeeping: "Keep large media" removes pictures, recordings and clips older than 30 days, 90 days or 1 year from storage (copies saved to a project stay); it defaults to Forever, not the 90 days the frame shows, because it deletes what you paid for. "Back up: With Time Machine" is not built. |
| svhmuv | Onboarding 0, Welcome | M8 | done | ElevenLabs is on the list as a voice provider (key only, never a chat model). |
| Ns5u3u | Onboarding 1, Companion | M8 | done |  |
| mkKbxQ | Onboarding 2, Storage folder | M8 | done | Choose… saves the folder and restarts the daemon; only before there is any work. |
| EKXjly | Onboarding 3, Agents and providers | M8 | partial | Installed and missing agents with their sign-in or install line, ACP command, API keys. Missing: the on/off switch per agent, version and signed-in account, an Install button. |
| ZLMPlO | Settings, Companion | M8 | partial | Pick, rename, moods, peeking and quiet mode. No Dock or notification switches until those exist. |
| hBJmRf | Companion in the app | M8 | partial | Blink, the hop on Home and the pop on news, off with Reduce motion. A system banner "Duo from CI Watch" when a card needs you (text is the card's template title; the companion image is not in the banner, macOS shows the app icon). Missing: Dock icon, banner for other moments. |
| HwLEQN | Companion, paper style options | M8 | done | All ten, four moods each, written from the canvas by scripts/companion.py. |
| eqF1CM | Where the companion shows up | M8 | partial | Home greeting, empty chat, coordinator avatar, empty search, daemon states, peeking over the composer, quiet mode. Missing: Dock, menu bar, notifications, cards for quota, plan done and stuck threads, habits, rest mode and milestones. |
| GjfYZD | Dark mode, Home, Duo | M8 | done | Dark theme for every screen, chosen in Settings, General, with the companion. |
| YnmqCb | Dark mode, Home, Miko | M8 | todo |  |
| cQT3TE | Dark mode, Home, Kura | M8 | todo |  |
| 4zUb1w | Dark mode tokens | M8 | partial | Ground, island, primary, ink, status and brand colours. Duo's menu colour only until the companion is built. |
| UAHfYE | Motion | M8 | todo |  |
| Lwqmi9 | Settings, General | M8 | partial | Theme and Open to (Home or the last chat). Updates: Install automatically, Ask me first or Never check, with a Check now row (a banner says when a version is ready; a daily check). No density, open at login, menu bar quota, notifications, crash reports or export. |
| VlNpOw | Daemon, Reconnecting | M8 | done | Thread counts are not claimed. |
| tdakOc | Daemon, Failed to start | M8 | done | Shows the real error and the end of the daemon's log. Restart closes the old daemon and starts one; the port is new each time, so there is no held-port case. |
| POKRmn | Daemon, Back online | M8 | done | Does not count resumed threads. |
| PJF0k5 | Tandem Bot | M9 | partial | Its own conversation for all projects or one, with the normal composer, approvals and threads (on tandem-bot/ branches). Jobs tab done. Watching panel (watches by project with the crew hat, toggles, look now, add watch; jobs under On a schedule), brief card with Show me, Fix it (sends the card title with its hat) and dismiss, answers signed "Duo · CI Watch". On switch (the daemon skips its watches and jobs by the clock when off), system banner for cards that need you. Missing: Watching panel in the small window, click on a banner opening the bot chat |
| Sa8CCv | Tandem Bot, Jobs | M9 | partial | List, detail, new job, run now, last runs, schedule (daily, weekdays, weekly) and project. "If it needs me" and "If quota runs low" are fixed text, not choices. No per-job model picker. |
| EeATGB | Settings, Tandem Bot | M9 | partial | What it can do, enforced in the broker; runs on this Mac on the native runtime only (outside agents have tools the rules cannot see). When it messages you: On, Something needs you (right away or in the next brief), quiet hours (may cross midnight; same two times mean none). Missing: morning brief schedule row, scope, the half-window rule |
| JaYCzK | Tandem Bot crew | M9 | done | Hats for Duo, Miko and Kura generated from the frame by scripts/companion.py (crew-art.ts); the other companions stay plain |
| VwymfW | Browser with annotate and comment | M10 | partial | Browser tab (also in the small window): address bar, back, forward, reload, pages on this Mac shown in a sandboxed frame, other pages opened in the user's browser; pen, rectangle, arrow, note and comment pins; comments listed under the page (the frame has them beside it); Send to coordinator sends the marks as words with positions. Missing: no screenshot goes with it (WKWebView snapshot unproven), no page source or DOM, and no engine check on the real Mac. Browser automation stays a non-goal. |
| tP2TNy | Image generation | M11 | partial | Coordinator tool asks first with the price, then a grid you pick from, More like N, Use N (copies to assets/), spend limit checked before the call; no right-hand detail panel, Warmer light, Crop for mobile, Change prompt, Download all, elapsed time, or inline timing; pictures are not listed in the Artifacts tab yet |
| WXCiJO | Voice-over | M11 | partial | Built: the coordinator records a script on your ElevenLabs key (price card first), a player, the script as lines with the current one highlighted, Redo line N, Another voice, Save to assets. Not built: the waveform, the speed control, Save as ⌘↵, and the Artifacts-tab listing. The highlighted line follows the share of characters, since ElevenLabs sends no timings. |
| O3UBLs | Video clip | M11 | partial | Built: the coordinator cuts a clip (start, length, 720p or 1080p) from a .mov, .mp4 or .m4v in the project with macOS's own converter after you allow it, a player, Change the range, Save to assets. Not built: the 8-frame timeline with draggable in and out points, the live progress and its Cancel (Stop ends it), captions, and the "Coordinating 1 thread" chip. |
| vWRl7T | Terminal output block | M2 | partial | Panel with Find and Open in Terminal, live output and Stop, Run again, saved rule line, working directory |
| z2cI0b | Plan marks threads that edit | M2 | partial | Where each step writes, Reading and Will edit files groups in the panel, worktrees |
| l1ETM0 | Compaction notice | M2 | partial | Time range, share of the model window, originals collapsed with Show originals, token readout in the header |
| IuaQ2K | Settings, saved rules | M2 | partial | Add rule, rules for one MCP tool, saved network hosts, the rest of Settings |
| QCov5d | Thread holds tasks | G4 | partial | A thread has its own tasks in order (role, "after", current one, skipped after a failure), shown in the thread panel and as "N tasks" on the plan. "Message this thread" adds a task to a running thread (0004). Not built: "waits for a slot" on an added task. See docs/decisions/0003-threads-hold-tasks.md |
| wSOHEy | Thread asks the coordinator | G4 | partial | A background thread can ask the coordinator (answers from this conversation's memory and ended threads, with no tools) or leave a note; what it cannot answer is a "asks you" card with Answer and "Let the coordinator decide"; chat rows, "With the coordinator" in the thread panel. Not built: the answer's source line (memory, plan, other thread) and wait time on the card, answers from threads still running. See docs/decisions/0005-threads-talk-to-the-coordinator.md |
| p0nuhc | Steer or stop one thread | G4 | partial | Stop, steer through the coordinator (card, chat row, ACP note), pause after this step and ask what it is doing built (slice 4); the steer card has no timestamp of landing |
| pa0j2X | Threads in parallel, sharing findings | G4 | partial | Running N of M, Waiting, Start now (slice 2); thread menu, "Shared between threads" (finding, from → to) and "Passed a finding" chat rows (slice 4); the menu is a simple popover, not the canvas icons |
| 4hcEGf | v3 · Needs you dock | M2 | partial | Dock above the composer built (keyboard pick, Save & next sends several at once, skip, dismiss, undo, reopen; ⌘J jumps to it). Missing: Home opens the same card instead of the thread |
| QV7Vxd | v3 · Plan card before it starts | M3 | partial | Card shows goal, threads with role and agent, how many at a time, Verifier on or off, open windows of the agents used (share always "unknown": no usage history yet, never invented); Approve plan, Edit plan (rejects, then sends the change), Reject. Missing: estimated shares, dollars for per-use keys, "Always allow plans like this", single read-only thread still asks (the Show a plan toggle turns all cards off) |
| YcZYvY | v3 · Goal and progress | M3 | partial | `/goal` (checks split on lines or `;`, `$ ` runs a command in the thread checkout), strip with "N of M checks", goal check card (Keep going, Accept as unmet). Missing: the plan strip does not yet show the goal bar inside the plan card |
| 17ogXN | v3 · Verifier on another model family | M5 | partial | Setting "Check changes with a Verifier"; read-only thread gets the diff and the goal, never the worker reasoning; another family when one is connected, else the Same family card (check anyway / wait) in chat and dock; findings card. Missing: "Send to the fix thread", "Open the diff", "Ignore" buttons; the verifier is native model or outside agent chosen automatically (first of another family) |
| Bw8lt2 | v3 · Tandem Bot · PR autofix | M9 | todo | PR autofix job, push approval card |

The notice that older messages were summarized is a plain line until it has a design.

## Screens the canvas does not have yet

Dark variants of the frames drawn for changes, rules, terminal and compaction, and of the later ones (context tab, restart recovery, moved folder, ACP, API keys, spend limit, jobs, MCP, empty states).
