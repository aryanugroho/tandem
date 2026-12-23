import { randomUUID } from "node:crypto";
import { DatabaseSync, type SQLInputValue } from "node:sqlite";
import { type AgentEvent, type Message, parseSchedule, type PermissionMode, type ProjectSettings, type QuotaReading, type QuotaWindow, type Schedule, type TriageLabel, type WatchKind } from "@tandem/core";
import { type Worktree, canonicalPath, type Change, type Folder } from "@tandem/tools";

export type Project = { id: string; name: string; folders: Folder[] };
export type Session = { id: string; projectId: string | null; mode: PermissionMode };
export type ThreadStatus = "running" | "completed" | "failed" | "cancelled" | "interrupted" | "held" | "moved";
export type Thread = {
  id: string;
  sessionId: string;
  originMessage: number;
  title: string;
  brief: string;
  status: ThreadStatus;
  result: string;
  /** Null: the same as its chat. */
  mode: PermissionMode | null;
};
export type SessionSummary = Session & { title: string };
export type FoundChat = { sessionId: string; projectId: string | null; title: string; at: number };
export type FoundThread = { id: string; sessionId: string; projectId: string | null; title: string; status: ThreadStatus; at: number };
export type StoredEvent = {
  seq: number;
  sessionId: string;
  threadId: string | null;
  /** When it happened, in milliseconds since 1970. */
  at: number;
  event: AgentEvent;
};

// One entry per schema version. Never edit an entry that has shipped; append.
const migrations = [
  `CREATE TABLE projects (id TEXT PRIMARY KEY, name TEXT NOT NULL UNIQUE);
   CREATE TABLE project_folders (
     project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
     path TEXT NOT NULL, access TEXT NOT NULL, trusted INTEGER NOT NULL,
     PRIMARY KEY (project_id, path));
   CREATE TABLE sessions (id TEXT PRIMARY KEY, project_id TEXT REFERENCES projects(id) ON DELETE CASCADE);
   CREATE TABLE messages (seq INTEGER PRIMARY KEY, session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
     body TEXT NOT NULL);
   CREATE TABLE threads (id TEXT PRIMARY KEY, session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
     origin_message INTEGER NOT NULL, title TEXT NOT NULL, brief TEXT NOT NULL, status TEXT NOT NULL,
     result TEXT NOT NULL DEFAULT '');
   CREATE TABLE events (seq INTEGER PRIMARY KEY, session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
     thread_id TEXT, body TEXT NOT NULL);`,
  `ALTER TABLE events ADD COLUMN at INTEGER NOT NULL DEFAULT 0;`,
  // A checkpoint is the changes one user message led to. The old content lives here, in Tandem's private
  // data, so nothing is added to the user's repository.
  `CREATE TABLE changes (seq INTEGER PRIMARY KEY, session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
     checkpoint INTEGER NOT NULL, path TEXT NOT NULL, before TEXT, after TEXT NOT NULL,
     undone INTEGER NOT NULL DEFAULT 0);`,
  // Older messages stay; the model is given this summary in their place.
  `ALTER TABLE sessions ADD COLUMN summary TEXT;
   ALTER TABLE sessions ADD COLUMN summarized_to INTEGER NOT NULL DEFAULT 0;`,
  // What was written, for the diff, and what undo replaced, for redo.
  `ALTER TABLE changes ADD COLUMN written TEXT NOT NULL DEFAULT '';
   ALTER TABLE changes ADD COLUMN replaced TEXT;`,
  `ALTER TABLE projects ADD COLUMN revision INTEGER NOT NULL DEFAULT 0;
   CREATE TABLE rules (id INTEGER PRIMARY KEY, project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
     argv TEXT NOT NULL, origin TEXT NOT NULL, created_at INTEGER NOT NULL, uses INTEGER NOT NULL DEFAULT 0, used_at INTEGER,
     revision INTEGER NOT NULL, UNIQUE (project_id, argv));`,
  `ALTER TABLE threads ADD COLUMN worktree TEXT;`,
  `ALTER TABLE projects ADD COLUMN settings TEXT NOT NULL DEFAULT '{}';`,
  // Today's spend is summed before every priced model call.
  `CREATE INDEX events_at ON events (at);`,
  `CREATE TABLE quota (agent TEXT NOT NULL, kind TEXT NOT NULL, used REAL, resets_at INTEGER, blocked INTEGER NOT NULL,
     at INTEGER NOT NULL, passed INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (agent, kind));`,
  // Lists ask when each chat and thread last did something, and Home asks every few seconds.
  `CREATE INDEX messages_session ON messages (session_id);
   CREATE INDEX events_session ON events (session_id, at);
   CREATE INDEX events_thread ON events (thread_id, at);`,
  // Work brought over from other tools, or left where it is and only listed.
  `CREATE TABLE imports (source TEXT PRIMARY KEY, tool TEXT NOT NULL, kind TEXT NOT NULL, mode TEXT NOT NULL, copy TEXT,
     hash TEXT NOT NULL, title TEXT NOT NULL, at INTEGER NOT NULL, messages INTEGER NOT NULL,
     project_id TEXT REFERENCES projects(id) ON DELETE SET NULL);
   CREATE INDEX imports_hash ON imports (hash);`,
  // Tandem Bot's own conversations: one for everything, one per project.
  `ALTER TABLE sessions ADD COLUMN bot INTEGER NOT NULL DEFAULT 0;`,
  // Work Tandem Bot starts on a schedule, and how each run ended.
  `CREATE TABLE jobs (id TEXT PRIMARY KEY, name TEXT NOT NULL, prompt TEXT NOT NULL, schedule TEXT NOT NULL,
     project_id TEXT REFERENCES projects(id) ON DELETE CASCADE, model TEXT, enabled INTEGER NOT NULL DEFAULT 1,
     last_due INTEGER NOT NULL, created_at INTEGER NOT NULL);
   CREATE TABLE job_runs (id INTEGER PRIMARY KEY, job_id TEXT NOT NULL REFERENCES jobs(id) ON DELETE CASCADE,
     at INTEGER NOT NULL, status TEXT NOT NULL, summary TEXT NOT NULL DEFAULT '');`,
  `CREATE TABLE watches (id TEXT PRIMARY KEY, name TEXT NOT NULL, kind TEXT NOT NULL,
     project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE, server TEXT NOT NULL, tool TEXT NOT NULL,
     args TEXT NOT NULL, every_minutes INTEGER NOT NULL, enabled INTEGER NOT NULL DEFAULT 1,
     last_polled INTEGER NOT NULL DEFAULT 0, baselined INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL);
   CREATE TABLE inbox (watch_id TEXT NOT NULL REFERENCES watches(id) ON DELETE CASCADE, event_id TEXT NOT NULL,
     at INTEGER NOT NULL, label TEXT NOT NULL, title TEXT NOT NULL, url TEXT, ref TEXT NOT NULL,
     state TEXT NOT NULL DEFAULT 'new', PRIMARY KEY (watch_id, event_id));`,
  // How much a chat does before it asks. A thread without a mode of its own follows its chat. Chats from before ask, as they did.
  `ALTER TABLE sessions ADD COLUMN mode TEXT NOT NULL DEFAULT 'manual';
   ALTER TABLE threads ADD COLUMN mode TEXT;`,
];

/** A tool of an MCP server that Tandem Bot reads every so often, to see what is new in a project. */
export type Watch = {
  id: string;
  name: string;
  kind: WatchKind;
  projectId: string;
  /** The MCP server, the read tool and its arguments, as the user chose them. */
  server: string;
  tool: string;
  args: Record<string, unknown>;
  everyMinutes: number;
  enabled: boolean;
  lastPolled: number;
  /** Whether what was there at the first successful look has been taken as background. */
  baselined: boolean;
  createdAt: number;
};
type WatchRow = Omit<Watch, "args" | "enabled" | "baselined"> & { args: string; enabled: number; baselined: number };
const watchColumns = "id, name, kind, project_id AS projectId, server, tool, args, every_minutes AS everyMinutes, enabled, last_polled AS lastPolled, baselined, created_at AS createdAt";
const toWatch = ({ args, enabled, baselined, ...watch }: WatchRow): Watch => ({ ...watch, args: JSON.parse(args) as Record<string, unknown>, enabled: enabled === 1, baselined: baselined === 1 });

/** What a watch found. `state` is `new` until the user has dealt with it. */
export type InboxItem = { id: number; watchId: string; eventId: string; at: number; label: TriageLabel; title: string; url: string | null; ref: string; state: "new" | "done" };

/** Something Tandem Bot does on a schedule. `lastDue` is the latest run time it has been started for. */
export type Job = {
  id: string;
  name: string;
  prompt: string;
  schedule: Schedule;
  projectId: string | null;
  model: string | null;
  enabled: boolean;
  lastDue: number;
  createdAt: number;
};
export type JobRunStatus = "running" | "done" | "failed" | "held" | "skipped" | "interrupted";
export type JobRun = { id: number; at: number; status: JobRunStatus; summary: string };
type JobRow = Omit<Job, "schedule" | "enabled"> & { schedule: string; enabled: number };

/** One piece of work another tool made, as Tandem knows it. */
export type Imported = {
  /** Where the tool keeps it. */
  source: string;
  tool: string;
  kind: string;
  mode: "copy" | "link";
  /** Tandem's readable copy, when one was made. */
  copy: string | null;
  hash: string;
  title: string;
  at: number;
  messages: number;
  projectId: string | null;
};

/** "Allow this exact command" in one project. Stale once files changed after it was last approved. */
export type Rule = {
  id: number;
  projectId: string;
  project: string;
  argv: string[];
  origin: string;
  createdAt: number;
  uses: number;
  usedAt: number | null;
  stale: boolean;
};
export type StoredChange = Change & { sessionId: string; undone: boolean; replaced: string | null };

/** A conversation is named after its first message. */
const titleOf = (body: string) => (JSON.parse(body) as { text: string }).text.split("\n")[0]!.slice(0, 80);

const jobColumns = "id, name, prompt, schedule, project_id AS projectId, model, enabled, last_due AS lastDue, created_at AS createdAt";
const toJob = ({ schedule, enabled, ...job }: JobRow): Job => ({ ...job, schedule: parseSchedule(JSON.parse(schedule))!, enabled: enabled === 1 });

export function openStore(file: string) {
  const database = new DatabaseSync(file);
  database.exec("PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;");
  const version = () => (database.prepare("PRAGMA user_version").get() as { user_version: number }).user_version;
  for (let index = version(); index < migrations.length; index++) {
    database.exec(`BEGIN; ${migrations[index]}; PRAGMA user_version = ${index + 1}; COMMIT;`);
  }
  // Work that was running when the process stopped is not successful; say so.
  database.exec("UPDATE threads SET status = 'interrupted' WHERE status = 'running'; UPDATE job_runs SET status = 'interrupted' WHERE status = 'running'");

  const run = (sql: string, ...values: SQLInputValue[]) => database.prepare(sql).run(...values);
  const all = <T>(sql: string, ...values: SQLInputValue[]) => database.prepare(sql).all(...values) as T[];

  /** The last reading of each plan window of an agent. An update without a figure keeps the one known for the same window. */
  const recordQuota = (agent: string, windows: QuotaWindow[], at = Date.now()) => {
    for (const window of windows) {
      run(
        `INSERT INTO quota (agent, kind, used, resets_at, blocked, at) VALUES (?, ?, ?, ?, ?, ?)
         ON CONFLICT (agent, kind) DO UPDATE SET
           used = COALESCE(excluded.used, CASE WHEN resets_at IS excluded.resets_at THEN used END),
           -- A new window, or a new refusal, asks the user again.
           passed = CASE WHEN resets_at IS excluded.resets_at AND excluded.blocked <= blocked THEN passed ELSE 0 END,
           resets_at = excluded.resets_at, blocked = excluded.blocked, at = excluded.at`,
        agent,
        window.kind,
        window.used,
        window.resetsAt,
        window.blocked ? 1 : 0,
        at,
      );
    }
  };

  const foldersOf = (projectId: string): Folder[] =>
    all<{ path: string; access: "rw" | "ro"; trusted: number }>(
      "SELECT path, access, trusted FROM project_folders WHERE project_id = ? ORDER BY rowid",
      projectId,
    ).map((row) => ({ path: row.path, access: row.access, trusted: row.trusted === 1 }));

  const addFolders = (projectId: string, folders: Folder[]) => {
    for (const folder of folders) {
      run(
        "INSERT INTO project_folders (project_id, path, access, trusted) VALUES (?, ?, ?, ?)",
        projectId,
        folder.path,
        folder.access,
        folder.trusted ? 1 : 0,
      );
    }
  };

  const projects = (): Project[] =>
    all<{ id: string; name: string }>("SELECT id, name FROM projects ORDER BY name").map((row) => ({
      ...row,
      folders: foldersOf(row.id),
    }));

  const rules = (): Rule[] =>
    all<Omit<Rule, "argv" | "stale"> & { argv: string; stale: number }>(
      `SELECT r.id, r.project_id AS projectId, p.name AS project, r.argv, r.origin, r.created_at AS createdAt,
         r.uses, r.used_at AS usedAt, r.revision != p.revision AS stale
       FROM rules r JOIN projects p ON p.id = r.project_id ORDER BY r.id`,
    ).map((row) => ({ ...row, argv: JSON.parse(row.argv) as string[], stale: row.stale === 1 }));
  const revision = (projectId: string) =>
    all<{ revision: number }>("SELECT revision FROM projects WHERE id = ?", projectId)[0]!.revision;
  const inside = (folder: string, target: string) => target === folder || target.startsWith(`${folder}/`);

  return {
    close: () => database.close(),
    imports: (): Imported[] =>
      all<Imported>("SELECT source, tool, kind, mode, copy, hash, title, at, messages, project_id AS projectId FROM imports ORDER BY at DESC, source"),
    saveImport(entry: Imported): void {
      run(
        "INSERT OR REPLACE INTO imports (source, tool, kind, mode, copy, hash, title, at, messages, project_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
        entry.source,
        entry.tool,
        entry.kind,
        entry.mode,
        entry.copy,
        entry.hash,
        entry.title,
        entry.at,
        entry.messages,
        entry.projectId,
      );
    },
    rules,
    revision,
    saveRule(projectId: string, argv: string[], origin: string, approvedAt: number): Rule {
      const key = JSON.stringify(argv);
      run(
        `INSERT INTO rules (project_id, argv, origin, created_at, revision) VALUES (?, ?, ?, ?, ?)
         ON CONFLICT (project_id, argv) DO UPDATE SET revision = excluded.revision`,
        projectId,
        key,
        origin,
        Date.now(),
        approvedAt,
      );
      return rules().find((rule) => rule.projectId === projectId && JSON.stringify(rule.argv) === key)!;
    },
    /** The user approved this command again, as things are now. */
    renewRule(projectId: string, argv: string[]): void {
      run("UPDATE rules SET revision = ? WHERE project_id = ? AND argv = ?", revision(projectId), projectId, JSON.stringify(argv));
    },
    ruleUsed(projectId: string, argv: string[]): void {
      run("UPDATE rules SET uses = uses + 1, used_at = ? WHERE project_id = ? AND argv = ?", Date.now(), projectId, JSON.stringify(argv));
    },
    removeRule: (id: number): boolean => run("DELETE FROM rules WHERE id = ?", id).changes > 0,
    /**
     * Files at these paths may have changed: every project that holds or sits in one of them moves on, and so
     * does `projectId`, whose threads also work outside its folders.
     */
    touch(paths: string[], projectId: string | null = null): void {
      for (const project of projects()) {
        const hit =
          project.id === projectId ||
          project.folders.some((folder) => paths.some((target) => inside(folder.path, target) || inside(target, folder.path)));
        if (hit) run("UPDATE projects SET revision = revision + 1 WHERE id = ?", project.id);
      }
    },
    projects,
    project: (id: string): Project | undefined => projects().find((project) => project.id === id),

    projectSettings(projectId: string): ProjectSettings {
      const [row] = all<{ settings: string }>("SELECT settings FROM projects WHERE id = ?", projectId);
      return { language: null, worktrees: true, context: [], ...(JSON.parse(row?.settings ?? "{}") as Partial<ProjectSettings>) };
    },
    saveProjectSettings: (projectId: string, settings: ProjectSettings): void =>
      void run("UPDATE projects SET settings = ? WHERE id = ?", JSON.stringify(settings), projectId),
    /** Replaces a project's folders. Saved rules ask again: they were allowed for what was there before. */
    setFolders(projectId: string, folders: Folder[]): void {
      database.exec("BEGIN");
      try {
        run("DELETE FROM project_folders WHERE project_id = ?", projectId);
        addFolders(projectId, folders);
        run("UPDATE projects SET revision = revision + 1 WHERE id = ?", projectId);
        database.exec("COMMIT");
      } catch (error) {
        database.exec("ROLLBACK");
        throw error;
      }
    },

    createProject(name: string, folders: Folder[]): Project {
      if (!/^[\p{L}\p{N}][\p{L}\p{N} _.-]{0,63}$/u.test(name)) throw new Error("invalid project name");
      // Names also name folders under ~/Tandem, where macOS ignores case.
      if (projects().some((project) => project.name !== name && project.name.toLowerCase() === name.toLowerCase())) throw new Error("a project has this name");
      const id = randomUUID();
      // Folders are stored by their real location, so a later link swap cannot widen them.
      const canonical = folders.map((folder) => ({ ...folder, path: canonicalPath(folder.path) }));
      database.exec("BEGIN");
      try {
        run("INSERT INTO projects (id, name) VALUES (?, ?)", id, name);
        addFolders(id, canonical);
        database.exec("COMMIT");
      } catch (error) {
        database.exec("ROLLBACK");
        throw error;
      }
      return { id, name, folders: canonical };
    },

    createSession(projectId: string | null, mode: PermissionMode = "manual"): Session {
      const id = randomUUID();
      run("INSERT INTO sessions (id, project_id, mode) VALUES (?, ?, ?)", id, projectId, mode);
      return { id, projectId, mode };
    },
    session: (id: string): Session | undefined =>
      all<Session>("SELECT id, project_id AS projectId, mode FROM sessions WHERE id = ?", id)[0],

    /** The mode a chat, or one of its threads, works in now. */
    modeOf(sessionId: string, threadId: string | null): PermissionMode {
      const [found] = all<{ mode: PermissionMode }>(
        "SELECT COALESCE((SELECT mode FROM threads WHERE id = ? AND session_id = s.id), s.mode) AS mode FROM sessions s WHERE s.id = ?",
        threadId,
        sessionId,
      );
      return found!.mode;
    },
    setMode(sessionId: string, mode: PermissionMode): void {
      run("UPDATE sessions SET mode = ? WHERE id = ?", mode, sessionId);
    },
    /** Null: the thread follows its chat again. */
    setThreadMode(threadId: string, mode: PermissionMode | null): void {
      run("UPDATE threads SET mode = ? WHERE id = ?", mode, threadId);
    },

    /** Tandem Bot's conversation about one project, or about everything. Made when first asked for. */
    botSession(projectId: string | null): Session {
      const [found] = all<Session>("SELECT id, project_id AS projectId, mode FROM sessions WHERE bot = 1 AND project_id IS ?", projectId);
      if (found) return found;
      const id = randomUUID();
      run("INSERT INTO sessions (id, project_id, bot) VALUES (?, ?, 1)", id, projectId);
      return { id, projectId, mode: "manual" };
    },
    isBot: (id: string): boolean => all("SELECT 1 FROM sessions WHERE id = ? AND bot = 1", id).length > 0,

    jobs: (): Job[] => all<JobRow>(`SELECT ${jobColumns} FROM jobs ORDER BY created_at, rowid`).map(toJob),
    job: (id: string): Job | undefined => all<JobRow>(`SELECT ${jobColumns} FROM jobs WHERE id = ?`, id).map(toJob)[0],
    addJob(job: Omit<Job, "id" | "enabled" | "createdAt">, createdAt: number): Job {
      const id = randomUUID();
      run(
        "INSERT INTO jobs (id, name, prompt, schedule, project_id, model, last_due, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
        id,
        job.name,
        job.prompt,
        JSON.stringify(job.schedule),
        job.projectId,
        job.model,
        job.lastDue,
        createdAt,
      );
      return this.job(id)!;
    },
    updateJob(id: string, change: Partial<Omit<Job, "id" | "createdAt">>): Job | undefined {
      const current = this.job(id);
      if (!current) return undefined;
      const next = { ...current, ...change };
      run(
        "UPDATE jobs SET name = ?, prompt = ?, schedule = ?, project_id = ?, model = ?, enabled = ?, last_due = ? WHERE id = ?",
        next.name,
        next.prompt,
        JSON.stringify(next.schedule),
        next.projectId,
        next.model,
        next.enabled ? 1 : 0,
        next.lastDue,
        id,
      );
      return this.job(id);
    },
    removeJob: (id: string): boolean => run("DELETE FROM jobs WHERE id = ?", id).changes > 0,
    startRun: (jobId: string, at: number): number => Number(run("INSERT INTO job_runs (job_id, at, status) VALUES (?, ?, 'running')", jobId, at).lastInsertRowid),
    finishRun(id: number, status: JobRunStatus, summary: string): void {
      run("UPDATE job_runs SET status = ?, summary = ? WHERE id = ?", status, summary, id);
    },
    watches: (): Watch[] => all<WatchRow>(`SELECT ${watchColumns} FROM watches ORDER BY created_at, rowid`).map(toWatch),
    watch: (id: string): Watch | undefined => all<WatchRow>(`SELECT ${watchColumns} FROM watches WHERE id = ?`, id).map(toWatch)[0],
    addWatch(watch: Omit<Watch, "id" | "enabled" | "lastPolled" | "baselined" | "createdAt">, createdAt: number): Watch {
      const id = randomUUID();
      run(
        "INSERT INTO watches (id, name, kind, project_id, server, tool, args, every_minutes, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
        id,
        watch.name,
        watch.kind,
        watch.projectId,
        watch.server,
        watch.tool,
        JSON.stringify(watch.args),
        watch.everyMinutes,
        createdAt,
      );
      return this.watch(id)!;
    },
    updateWatch(id: string, change: Partial<Omit<Watch, "id" | "createdAt">>): Watch | undefined {
      const current = this.watch(id);
      if (!current) return undefined;
      const next = { ...current, ...change };
      run(
        "UPDATE watches SET name = ?, kind = ?, project_id = ?, server = ?, tool = ?, args = ?, every_minutes = ?, enabled = ?, last_polled = ?, baselined = ? WHERE id = ?",
        next.name,
        next.kind,
        next.projectId,
        next.server,
        next.tool,
        JSON.stringify(next.args),
        next.everyMinutes,
        next.enabled ? 1 : 0,
        next.lastPolled,
        next.baselined ? 1 : 0,
        id,
      );
      return this.watch(id);
    },
    removeWatch: (id: string): boolean => run("DELETE FROM watches WHERE id = ?", id).changes > 0,
    /** Whether the watch has seen this event, whatever came of it. */
    knows: (watchId: string, eventId: string): boolean => all("SELECT 1 FROM inbox WHERE watch_id = ? AND event_id = ?", watchId, eventId).length > 0,
    /** Notes what a watch found, once: the same event is not noted again. */
    noteEvent(watchId: string, event: { id: string; title: string; url: string | null; ref: string }, label: TriageLabel, at: number): void {
      run("INSERT OR IGNORE INTO inbox (watch_id, event_id, at, label, title, url, ref) VALUES (?, ?, ?, ?, ?, ?, ?)", watchId, event.id, at, label, event.title, event.url, event.ref);
    },
    /** What is waiting for the user, newest first; `ignore` is not. */
    inbox: (): InboxItem[] =>
      all<InboxItem>("SELECT rowid AS id, watch_id AS watchId, event_id AS eventId, at, label, title, url, ref, state FROM inbox WHERE state = 'new' AND label != 'ignore' ORDER BY at DESC, rowid DESC"),
    finishEvent: (id: number): boolean => run("UPDATE inbox SET state = 'done' WHERE rowid = ? AND state = 'new'", id).changes > 0,
    /** The latest runs of a job, newest first. */
    runs: (jobId: string, limit: number): JobRun[] => all<JobRun>("SELECT id, at, status, summary FROM job_runs WHERE job_id = ? ORDER BY id DESC LIMIT ?", jobId, limit),

    /** Conversations that have at least one message, newest first, named after the first one. */
    sessions: (): SessionSummary[] =>
      all<Session & { first: string }>(
        `SELECT s.id, s.project_id AS projectId, s.mode, m.body AS first FROM sessions s
         JOIN messages m ON m.seq = (SELECT MIN(seq) FROM messages WHERE session_id = s.id)
         WHERE s.bot = 0 ORDER BY s.rowid DESC`,
      ).map(({ first, ...session }) => ({ ...session, title: titleOf(first) })),

    /**
     * Chats and threads that contain the text, latest activity first. An empty text is in all of them.
     * `projectId` narrows to one project; undefined is everywhere.
     */
    find(text: string, projectId: string | undefined, limit: number): { chats: FoundChat[]; threads: FoundThread[] } {
      const where = projectId === undefined ? "" : "AND s.project_id = ?";
      const within = projectId === undefined ? [] : [projectId];
      // shortcut: scans every message and ignores case for ASCII only; add an FTS index when a history gets slow.
      const chats = all<Omit<FoundChat, "title"> & { first: string }>(
        `SELECT s.id AS sessionId, s.project_id AS projectId, m.body AS first,
           COALESCE((SELECT MAX(at) FROM events WHERE session_id = s.id), 0) AS at
         FROM sessions s JOIN messages m ON m.seq = (SELECT MIN(seq) FROM messages WHERE session_id = s.id)
         WHERE s.bot = 0 AND EXISTS (SELECT 1 FROM messages x WHERE x.session_id = s.id
           AND json_extract(x.body, '$.role') IN ('user', 'assistant')
           AND instr(lower(json_extract(x.body, '$.text')), lower(?)) > 0) ${where}
         ORDER BY at DESC, s.rowid DESC LIMIT ?`,
        text,
        ...within,
        limit,
      ).map(({ first, ...chat }) => ({ ...chat, title: titleOf(first) }));
      const threads = all<FoundThread>(
        `SELECT t.id, t.session_id AS sessionId, s.project_id AS projectId, t.title, t.status,
           COALESCE((SELECT MAX(at) FROM events WHERE thread_id = t.id), 0) AS at
         FROM threads t JOIN sessions s ON s.id = t.session_id
         WHERE instr(lower(t.title || ' ' || t.brief || ' ' || t.result), lower(?)) > 0 ${where}
         ORDER BY at DESC, t.rowid DESC LIMIT ?`,
        text,
        ...within,
        limit,
      );
      return { chats, threads };
    },

    addMessage(sessionId: string, message: Message): number {
      const result = run("INSERT INTO messages (session_id, body) VALUES (?, ?)", sessionId, JSON.stringify(message));
      return Number(result.lastInsertRowid);
    },
    /** Whether any message in any conversation contains this text. */
    mentions: (needle: string): boolean => all("SELECT 1 FROM messages WHERE instr(body, ?) > 0 LIMIT 1", needle).length > 0,
    messages: (sessionId: string): Message[] =>
      all<{ body: string }>("SELECT body FROM messages WHERE session_id = ? ORDER BY seq", sessionId).map(
        (row) => JSON.parse(row.body) as Message,
      ),

    /** What the model should be given: a summary of older messages, if any, then the rest in order. */
    context(sessionId: string): { summary: string | null; messages: { seq: number; message: Message }[] } {
      const [session] = all<{ summary: string | null; upto: number }>(
        "SELECT summary, summarized_to AS upto FROM sessions WHERE id = ?",
        sessionId,
      );
      const rows = all<{ seq: number; body: string }>(
        "SELECT seq, body FROM messages WHERE session_id = ? AND seq > ? ORDER BY seq",
        sessionId,
        session!.upto,
      );
      return { summary: session!.summary, messages: rows.map(({ seq, body }) => ({ seq, message: JSON.parse(body) as Message })) };
    },
    summarize(sessionId: string, upto: number, summary: string): void {
      run("UPDATE sessions SET summary = ?, summarized_to = ? WHERE id = ?", summary, upto, sessionId);
    },

    createThread(input: Pick<Thread, "sessionId" | "originMessage" | "title" | "brief">): Thread {
      const thread: Thread = { ...input, mode: null, id: randomUUID(), status: "running", result: "" };
      run(
        "INSERT INTO threads (id, session_id, origin_message, title, brief, status) VALUES (?, ?, ?, ?, ?, ?)",
        thread.id,
        thread.sessionId,
        thread.originMessage,
        thread.title,
        thread.brief,
        thread.status,
      );
      return thread;
    },
    finishThread(id: string, status: ThreadStatus, result: string): void {
      run("UPDATE threads SET status = ?, result = ? WHERE id = ?", status, result, id);
    },
    setWorktree(threadId: string, worktree: Worktree | null): void {
      run("UPDATE threads SET worktree = ? WHERE id = ?", worktree && JSON.stringify(worktree), threadId);
    },
    /** A thread's checkout and whose conversation it belongs to. */
    worktree(threadId: string): { sessionId: string; worktree: Worktree | null } | undefined {
      const [row] = all<{ sessionId: string; worktree: string | null }>(
        "SELECT session_id AS sessionId, worktree FROM threads WHERE id = ?",
        threadId,
      );
      return row && { sessionId: row.sessionId, worktree: row.worktree === null ? null : (JSON.parse(row.worktree) as Worktree) };
    },
    threads: (sessionId: string): Thread[] =>
      all<Thread>(
        `SELECT id, session_id AS sessionId, origin_message AS originMessage, title, brief, status, result, mode
         FROM threads WHERE session_id = ? ORDER BY rowid`,
        sessionId,
      ),

    addChange(sessionId: string, checkpoint: number, change: Change): number {
      const result = run(
        "INSERT INTO changes (session_id, checkpoint, path, before, after, written) VALUES (?, ?, ?, ?, ?, ?)",
        sessionId,
        checkpoint,
        change.path,
        change.before,
        change.after,
        change.written,
      );
      return Number(result.lastInsertRowid);
    },
    removeChange(seq: number): void {
      run("DELETE FROM changes WHERE seq = ?", seq);
    },
    /** Every change of one checkpoint, oldest first. */
    checkpoint: (id: number): StoredChange[] =>
      all<Omit<StoredChange, "undone"> & { undone: number }>(
        `SELECT session_id AS sessionId, path, before, after, written, undone, replaced FROM changes
         WHERE checkpoint = ? ORDER BY seq`,
        id,
      ).map((row) => ({ ...row, undone: row.undone === 1 })),
    markUndone(checkpoint: number, files: { path: string; replaced: string | null }[]): void {
      for (const file of files) {
        run("UPDATE changes SET undone = 1, replaced = ? WHERE checkpoint = ? AND path = ?", file.replaced, checkpoint, file.path);
      }
    },
    markRedone(checkpoint: number): void {
      run("UPDATE changes SET undone = 0, replaced = NULL WHERE checkpoint = ?", checkpoint);
    },

    quota: (): QuotaReading[] =>
      all<Omit<QuotaReading, "blocked" | "passed"> & { blocked: number; passed: number }>(
        "SELECT agent, kind, used, resets_at AS resetsAt, blocked, at, passed FROM quota ORDER BY agent, kind",
      ).map((row) => ({ ...row, blocked: row.blocked === 1, passed: row.passed === 1 })),
    /** The user goes on with this agent until its windows reset. */
    passQuota(agent: string): void {
      run("UPDATE quota SET passed = 1 WHERE agent = ?", agent);
    },
    /** Dollars spent on priced model calls since a time. */
    spentSince: (at: number): number =>
      all<{ usd: number }>(
        "SELECT COALESCE(SUM(json_extract(body, '$.cost')), 0) AS usd FROM events WHERE at >= ? AND json_extract(body, '$.type') = 'usage'",
        at,
      )[0]!.usd,
    recordQuota,
    addEvent(sessionId: string, threadId: string | null, event: AgentEvent): StoredEvent {
      const at = Date.now();
      const result = run(
        "INSERT INTO events (session_id, thread_id, body, at) VALUES (?, ?, ?, ?)",
        sessionId,
        threadId,
        JSON.stringify(event),
        at,
      );
      if (event.type === "quota") recordQuota(event.agent, event.windows, at);
      return { seq: Number(result.lastInsertRowid), sessionId, threadId, at, event };
    },
    events: (sessionId: string, after = 0): StoredEvent[] =>
      all<{ seq: number; threadId: string | null; at: number; body: string }>(
        "SELECT seq, thread_id AS threadId, at, body FROM events WHERE session_id = ? AND seq > ? ORDER BY seq",
        sessionId,
        after,
      ).map(({ body, ...row }) => ({ ...row, sessionId, event: JSON.parse(body) as AgentEvent })),
  };
}

export type Store = ReturnType<typeof openStore>;
