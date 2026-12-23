import type { Attachment, BotPrefs, HatName, Schedule, TriageLabel, WatchKind, Answer, CheckpointFile, ProjectSettings, UndoMode, AgentSettings, ProviderCheck, ProviderInfo, PermissionMode, PermissionSettings, BotRules, Spend, Quota, SearchResults, Home, Message, ImportFound, ImportMode, ImportResult, StorageUse, Artifact, FixRecord, Preview } from "@tandem/core";
import type { Job, JobRun, Watch, Memory, Project, Rule, Session, SessionSummary, StoredEvent, Thread } from "@tandem/store";

export type ProjectDetails = Project & { settings: ProjectSettings; instructions: string[]; memoryFiles: string[]; memories: number; git: boolean };

/** What the user decides about a job. */
export type JobDraft = { name: string; prompt: string; schedule: Schedule; projectId: string | null };
export type JobView = Job & { summary: string; next: number | null; runs: JobRun[] };

/** What the user decides about a watch. */
export type WatchDraft = { name: string; kind: WatchKind; projectId: string; server: string; tool: string; args: Record<string, unknown>; everyMinutes: number };
export type WatchView = Watch & { hat: HatName | null; checking: boolean; error: string | null };
/** Something a watch found that waits for the user. Its words are plain text from outside. */
export type InboxCard = { id: number; at: number; label: TriageLabel; kind: WatchKind; hat: HatName | null; projectId: string; title: string; detail: string; url: string | null };

export type AgentForm = { name: string; command: string; env: string[] };
/** Who an agent is signed in as for Tandem; `error` says why that could not be told. */
export type RuntimeAccount = { signedIn: boolean; waiting?: boolean; failed?: string; email?: string; error?: string };
/** What an agent says it can run. `signedOut`: it could not say, as nobody is signed in to it. */
export type AgentOffer = { models: { id: string; name: string }[]; error?: string; signedOut?: true };

export type RuntimeChoice = { id: string; name: string; installed: boolean; install: string; installable: boolean; signIn: string; browserSignIn?: boolean; signedOut?: boolean; freeQuota?: boolean; added?: { line: string; missing: string[] } };

export type McpRule = { projectId: string; project: string; key: string; name: string; line: string; origin: string; at: number };

export type McpItem = {
  id: string;
  name: string;
  from: string[];
  scope: "global" | "project" | "repo";
  line: string;
  on: boolean;
  offEverywhere: boolean;
  offIn: string[];
  changed: boolean;
  reads: string[];
  missing: string[];
  signIn: "in" | "out" | null;
  status: "connected" | "failed" | "sign-in" | "off" | "unknown";
  tools: { name: string; writes: boolean }[];
  error: string;
  removable: boolean;
};
export type McpList = {
  servers: McpItem[];
  errors: { file: string; message: string }[];
  coordinator: boolean;
  askAll: boolean;
  askReads: boolean;
};
export type McpTest = Pick<McpItem, "status" | "tools" | "error">;
export type CatalogPick = { name: string; title: string; about: string; category: string; brand: string | null; added: boolean };
export type CatalogFound = { name: string; about: string; supported: boolean; added: boolean };
export type CatalogEntry = {
  name: string;
  title: string;
  brand: string | null;
  version: string;
  options: { kind: "local" | "hosted"; line: string; keys: { env: string; name: string; required: boolean; saved: boolean }[] }[];
};
/** A reviewed entry, sent back as it was shown. */
export type CatalogChoice = { name: string; version: string; kind: "local" | "hosted"; line: string; projectId: string | null; values: Record<string, string>; reuse: string[] };

export type Connection = { port: number; token: string };

/** The daemon's HTTP API on loopback. */
export function createClient(daemon: Connection, fetcher: typeof fetch = fetch) {
  async function request(path: string, body?: unknown, signal?: AbortSignal): Promise<Response> {
    // Read each time: a restarted daemon has another port and token.
    const { port, token } = daemon;
    const response = await fetcher(`http://127.0.0.1:${port}${path}`, {
      method: body === undefined ? "GET" : "POST",
      ...(signal ? { signal } : {}),
      headers: { authorization: `Bearer ${token}`, ...(body === undefined ? {} : { "content-type": "application/json" }) },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    if (!response.ok) throw new Error(((await response.json()) as { error: string }).error);
    return response;
  }
  const json = async <T>(path: string, body?: unknown, signal?: AbortSignal) => (await (await request(path, body, signal)).json()) as T;

  /** A turn: each line is one of its events, until it ends. */
  async function stream(path: string, body: unknown, onEvent: (event: StoredEvent) => void): Promise<void> {
    const reader = (await request(path, body)).body!.getReader();
    const decoder = new TextDecoder();
    let buffer = "";
    for (;;) {
      const { done, value } = await reader.read();
      if (done) return;
      const lines = (buffer + decoder.decode(value, { stream: true })).split("\n");
      buffer = lines.pop()!;
      for (const line of lines) onEvent(JSON.parse(line) as StoredEvent);
    }
  }

  return {
    health: () => json<{ ok: true }>("/health", undefined, AbortSignal.timeout(10_000)),
    /** The model with a key, and what plans a message with nothing picked for it: that model, or "agent:<id>[:<model>]". */
    model: () => json<{ model: string; coordinator?: string }>("/model"),
    home: () => json<Home>("/home"),
    storage: () => json<StorageUse>("/storage"),
    revealStorage: () => json("/reveal-storage", {}),
    chooseStorage: (path: string) => json<{ root: string }>("/storage-folder", { path }),
    imports: () => json<ImportFound[]>("/import"),
    runImport: (choices: Record<string, ImportMode>, projectId?: string) => json<ImportResult>("/import", { choices, projectId }),
    artifacts: () => json<Artifact[]>("/artifacts"),
    discovered: (projectId: string) => json<{ count: number }>(`/discovered/${projectId}`),
    revealArtifact: (path: string) => json("/reveal-artifact", { path }),
    openLink: (url: string) => json("/open-link", { url }),
    search: (query: string, projectId: string | null, signal?: AbortSignal) => json<SearchResults>("/search", { query, projectId }, signal),
    preview: (path: string, projectId: string | null) => json<Preview>("/preview", { path, projectId }),
    revealFile: (projectId: string, path: string) => json(`/projects/${projectId}/reveal`, { path }),
    /** Opens a file of the project in an editor on this Mac. */
    openFile: (projectId: string, path: string, app: string) => json(`/projects/${projectId}/open`, { path, app }),
    projects: () => json<Project[]>("/projects"),
    sessions: () => json<SessionSummary[]>("/sessions"),
    /** A folder the user picked themselves, so agents may read and trust it. */
    addProject: (name: string, path: string) =>
      json<Project>("/projects", { name, folders: [{ path, access: "rw", trusted: true }] }),
    session: (id: string) => json<{ mode: PermissionMode; threads: Pick<Thread, "id" | "mode">[]; running: boolean; working?: boolean; background?: Background; messages: Message[]; bot: boolean; queue: Queue }>(`/sessions/${id}`),
    /** Keeps a message written while the coordinator is busy; it goes when the coordinator is free. */
    queueMessage: (id: string, text: string, runtime?: string, model?: string, attachments?: string[]) => json<{ id: string }>(`/sessions/${id}/queue`, { text, runtime, model, attachments }),
    editQueued: (id: string, item: string, text: string) => json(`/sessions/${id}/queue-edit`, { id: item, text }),
    removeQueued: (id: string, item: string) => json(`/sessions/${id}/queue-remove`, { id: item }),
    resumeQueue: (id: string) => json(`/sessions/${id}/queue-resume`, {}),
    botSession: (projectId: string | null) => json<Session>("/bot-session", { projectId }),
    watches: () => json<WatchView[]>("/watches"),
    createWatch: (watch: WatchDraft) => json<WatchView>("/watches", watch),
    saveWatch: (id: string, change: Partial<WatchDraft & Pick<Watch, "enabled">>) => json<WatchView>(`/watches/${id}`, change),
    checkWatch: (id: string) => json(`/watches/${id}/check`, {}),
    removeWatch: (id: string) => json(`/watches/${id}/remove`, {}),
    inbox: () => json<InboxCard[]>("/inbox"),
    dismissInbox: (id: number) => json(`/inbox/${id}/done`, {}),
    jobs: () => json<JobView[]>("/jobs"),
    createJob: (job: JobDraft) => json<JobView>("/jobs", job),
    saveJob: (id: string, change: Partial<JobDraft & Pick<Job, "enabled">>) => json<JobView>(`/jobs/${id}`, change),
    runJob: (id: string) => json(`/jobs/${id}/run`, {}),
    removeJob: (id: string) => json(`/jobs/${id}/remove`, {}),
    botRules: () => json<BotRules>("/bot-rules"),
    saveBotRules: (change: Partial<BotRules>) => json<BotRules>("/bot-rules", change),
    housekeeping: () => json<Housekeeping>("/housekeeping"),
    /** With `dryRun`, only how many files would go: nothing is saved or removed. */
    saveHousekeeping: (keepMediaDays: number, dryRun = false) => json<Housekeeping & { removed: number }>("/housekeeping", dryRun ? { keepMediaDays, dryRun } : { keepMediaDays }),
    botPrefs: () => json<BotPrefs>("/bot-prefs"),
    saveBotPrefs: (change: Partial<BotPrefs>) => json<BotPrefs>("/bot-prefs", change),
    events: (id: string, after = 0) => json<StoredEvent[]>(`/sessions/${id}/events?after=${after}`),
    createSession: (projectId: string | null, mode?: PermissionMode) => json<Session>("/sessions", { projectId, mode }),
    /** The mode of a chat, or of one of its threads: null follows the chat again. */
    setMode: (id: string, mode: PermissionMode | null, threadId?: string) => json(`/sessions/${id}/mode`, { mode, threadId }),
    cancel: (id: string) => json(`/sessions/${id}/cancel`, {}),
    /** Stops one thread that runs in the background. The others go on. */
    stopThread: (threadId: string) => json(`/threads/${threadId}/stop`, {}),
    pauseThread: (threadId: string, paused: boolean) => json(`/threads/${threadId}/pause`, { paused }),
    addTask: (threadId: string, text: string) => json(`/threads/${threadId}/messages`, { text }),
    /** Starts a thread that waits for a free place, now. */
    /** Sets the goal of the work: checks separated by lines or `;`, a command when it starts with `$ `. */
    setGoal: (id: string, text: string) => json<{ goalId: string }>(`/sessions/${id}/goal`, { text }),
    /** Runs the goal's checks now, through the same approvals as any command. */
    checkGoal: (id: string, goalId: string, onEvent: (event: StoredEvent) => void) => stream(`/sessions/${id}/goal-check`, { goalId }, onEvent),
    acceptGoal: (id: string, goalId: string) => json(`/sessions/${id}/goal-accept`, { goalId }),
    startWaiting: (id: string, planId: string, index: number) => json(`/sessions/${id}/start-waiting`, { planId, index }),
    /** Plans take yes or no; actions also take "turn". */
    approve: (id: string, approved: boolean | Answer) =>
      json(`/approvals/${id}`, { approved: approved === "once" ? true : approved === "deny" ? false : approved }),
    /** The user's words for a thread's question, or null to let the coordinator decide. */
    answerAsk: (askId: string, text: string | null) => json(`/asks/${askId}`, text === null ? { decide: true } : { text }),
    openWorktree: (threadId: string, app: string) => json(`/threads/${threadId}/open`, { app }),
    removeWorktree: (threadId: string) => json(`/threads/${threadId}/remove`, {}),
    project: (projectId: string) => json<ProjectDetails>(`/projects/${projectId}`),
    updateProject: (projectId: string, change: Partial<ProjectSettings> & { folders?: Project["folders"] }) =>
      json<ProjectDetails>(`/projects/${projectId}`, change),
    /** What PR autofix did lately in a project, and why it could not look. */
    autofix: (projectId: string) => json<{ records: FixRecord[]; error: string | null }>(`/projects/${projectId}/autofix`),
    runtimes: () => json<RuntimeChoice[]>("/runtimes"),
    /** The models an installed agent offers, from the agent itself. */
    runtimeModels: (id: string) => json<AgentOffer>(`/runtimes/${id}/models`),
    /** The models ElevenLabs can speak with. */
    speechModels: () => json<{ models: { id: string; name: string }[] }>("/providers/elevenlabs/speech"),
    /** Opens Terminal on the command that signs a built-in agent in to Tandem's own profile of it. */
    runtimeAccount: (id: string) => json<RuntimeAccount>(`/runtimes/${id}/account`),
    signOutRuntime: (id: string) => json<{ error?: string }>(`/runtimes/${id}/sign-out`, {}),
    signInRuntime: (id: string) => json<{ ok: boolean }>(`/runtimes/${id}/sign-in`, {}),
    cancelSignIn: (id: string) => json<{ ok: boolean }>(`/runtimes/${id}/cancel-sign-in`, {}),
    /** Reads the agent's plan windows now: Codex asks its app server, the others get one tiny prompt. */
    refreshQuota: (id: string) => json<{ error?: string }>(`/runtimes/${id}/quota`, {}),
    /** Which installed agents have a newer release. */
    runtimeUpdates: () => json<Record<string, boolean>>("/runtimes/updates"),
    installRuntime: (id: string, update: boolean) => json<{ ok: boolean; message: string }>(`/runtimes/${id}/install`, { update }),
    addAgent: (agent: AgentForm) => json<{ ok: boolean }>("/agents-custom", { action: "add", ...agent }),
    testAgent: (agent: AgentForm) => json<{ ok: boolean; message: string }>("/agents-custom", { action: "test", ...agent }),
    removeAgent: (id: string) => json<{ ok: boolean }>("/agents-custom", { action: "remove", id }),
    agents: () => json<AgentSettings>("/agents"),
    saveAgents: (change: Partial<AgentSettings>) => json<AgentSettings>("/agents", change),
    mcp: (projectId: string | null) => json<McpList>(projectId === null ? "/mcp" : `/projects/${projectId}/mcp`),
    changeMcp: (action: "toggle" | "settings" | "add" | "remove" | "check" | "sign-in" | "sign-out", body: Record<string, unknown>) => json<McpList>(`/mcp/${action}`, body),
    testMcp: (server: Record<string, unknown>) => json<McpTest>("/mcp/test", server),
    catalog: () => json<CatalogPick[]>("/mcp/picks", {}),
    searchCatalog: (query: string) => json<CatalogFound[]>("/mcp/search", { query }),
    catalogEntry: (name: string) => json<CatalogEntry>("/mcp/record", { name }),
    tryEntry: (choice: CatalogChoice) => json<McpTest>("/mcp/try", choice),
    installEntry: (choice: CatalogChoice) => json<McpList>("/mcp/install", choice),
    memory: (projectId: string) => json<Memory[]>(`/projects/${projectId}/memory`),
    addMemory: (projectId: string, text: string) => json<Memory>(`/projects/${projectId}/memory`, { text }),
    editMemory: (projectId: string, entry: string, text: string) => json(`/projects/${projectId}/memory`, { entry, text }),
    removeMemory: (projectId: string, entry: string) => json(`/projects/${projectId}/memory`, { entry, remove: true }),
    rules: () => json<Rule[]>("/rules"),
    saveRule: (sessionId: string, approvalId: string) => json<Rule>("/rules", { sessionId, approvalId }),
    revokeRule: (id: number) => json(`/rules/${id}/revoke`, {}),
    mcpRules: () => json<McpRule[]>("/mcp-rules"),
    forgetMcpRule: (projectId: string, key: string) => json("/mcp-rules", { projectId, key }),
    checkpoint: (id: number) => json<{ files: CheckpointFile[] }>(`/checkpoints/${id}`),
    undo: (id: number, mode: UndoMode, path?: string) => json(`/checkpoints/${id}/undo`, { mode, path }),
    redo: (id: number) => json(`/checkpoints/${id}/redo`, {}),
    permissions: () => json<PermissionSettings>("/permissions"),
    savePermissions: (change: Partial<PermissionSettings>) => json<PermissionSettings>("/permissions", change),
    spend: () => json<Spend>("/spend"),
    quota: () => json<Quota>("/quota"),
    continueQuota: (agent: string) => json<Quota>("/quota", { agent }),
    allowSpend: () => json<Spend>("/allowance", {}),
    providers: () => json<ProviderInfo[]>("/providers"),
    checkProvider: (id: string) => json<ProviderCheck>(`/providers/${id}/check`),
    saveKey: (id: string, key: string) => json<ProviderCheck>(`/providers/${id}/key`, { key }),
    removeKey: (id: string) => json<ProviderInfo[]>(`/providers/${id}/remove`, {}),
    /** Sends a message and reports each event of the turn until it ends. */
    send: (id: string, text: string, onEvent: (event: StoredEvent) => void, runtime?: string, model?: string, hat?: HatName, attachments?: string[]) =>
      // The coordinator's threads go on after its turn, so the chat stays free while they work.
      stream(`/sessions/${id}/messages`, { text, runtime, model, hat, attachments, background: true }, onEvent),
    /** Hands a file to the daemon, which checks and keeps it; the id goes with the message. */
    attach: async (file: File, type: string): Promise<Attachment> => {
      const response = await fetcher(`http://127.0.0.1:${daemon.port}/attachments`, {
        method: "POST",
        headers: { authorization: `Bearer ${daemon.token}`, "content-type": type, "x-file-name": encodeURIComponent(file.name) },
        body: file,
      });
      const answer = (await response.json()) as Attachment & { error?: string };
      if (!response.ok) throw new Error(answer.error);
      return answer;
    },
    /** What was attached, to show a picture of it. */
    attachment: async (id: string): Promise<Blob> => (await request(`/attachments/${id}`)).blob(),
    /** A picture the coordinator made. */
    media: async (id: string): Promise<Blob> => (await request(`/media/${id}`)).blob(),
    /** Copies a picture into the project's assets folder; answers where it went. */
    useMedia: (id: string, projectId: string, name?: string) => json<{ path: string }>(`/media/${id}/use`, { projectId, ...(name === undefined ? {} : { name }) }),
    /** Carries the held threads on, on an outside agent or Tandem's own, and reports like `send`. */
    resume: (id: string, onEvent: (event: StoredEvent) => void, runtime?: string, model?: string, from?: string) =>
      stream(`/sessions/${id}/continue`, { runtime, model, from }, onEvent),
  };
}

/** Messages waiting for the coordinator, oldest first. `held` says why none of them goes until resumed. */
export type Queue = { held: false | "stopped" | "failed" | "removed"; items: { id: string; text: string }[] };

/** The threads of plans that run after their turn: who runs, who waits for a free place, and how many places there are. */
export type Background = {
  running: { planId: string; index: number; title: string; threads: string[] }[];
  waiting: { planId: string; index: number; title: string }[];
  slots: number;
};

/** How long pictures, recordings and clips stay in storage; 0 is for ever. */
export type Housekeeping = { keepMediaDays: number };

export type Client = ReturnType<typeof createClient>;
