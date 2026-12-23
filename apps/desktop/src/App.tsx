import type { Project, SessionSummary, StoredEvent } from "@tandem/store";
import type { Artifact, Home, PermissionMode, Quota, QuotaReading } from "@tandem/core";
import { ArrowDown, ArrowLeft, ChevronDown, LoaderCircle, MessageCircle, PanelLeft, PanelRight, Search, Shield } from "@wonderblok/icons/react";
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { type HatName, shouldTell } from "@tandem/core";
import type { Background, Client, InboxCard, JobView, Queue, RuntimeChoice } from "./api.ts";
import { typeOf } from "./Attachments.tsx";
import { BrowserPanel } from "./Browser.tsx";
import { type BrowserState, emptyBrowser } from "./browser.ts";
import { ChangesPanel, type Line } from "./Changes.tsx";
import { Transcript } from "./Chat.tsx";
import { needsOf, type Value } from "./dock.ts";
import { NeedsDock } from "./NeedsDock.tsx";
import { GoalCard, GoalStrip } from "./Goal.tsx";
import { Composer } from "./Composer.tsx";
import { QueueCard } from "./Queue.tsx";
import { HomeScreen } from "./Home.tsx";
import { Jobs } from "./Jobs.tsx";
import { BriefCard, WatchingPanel } from "./Watching.tsx";
import { Palette } from "./Palette.tsx";
import { type SettingsPage, SettingsNav, SettingsScreen } from "./Settings.tsx";
import { activeChats, useOpened } from "./active.ts";
import { planWindows, QuotaMonitor } from "./QuotaMonitor.tsx";
import { Resizable, Sidebar } from "./Sidebar.tsx";
import { ThreadsPanel } from "./Threads.tsx";
import { ProjectChip } from "./parts.tsx";
import { ArtifactsPanel, FoundCard, type PanelTab, PanelTabs } from "./Artifacts.tsx";
import { type PreviewTarget, PreviewPanel } from "./Preview.tsx";
import { type FileOpener, SourcesPanel } from "./Sources.tsx";
import { Companion } from "./Companion.tsx";
import type { Inbound, Shell } from "./connect.ts";
import { DaemonStatus } from "./Daemon.tsx";
import { lastChatKey, openTo, useCompanion } from "./prefs.ts";
import { goalSettled, showCheck } from "@tandem/core";
import { BarButton, WindowControls } from "./TitleBar.tsx";
import { type Place, useTrail } from "./trail.ts";
import { compactCount, deriveView, type FindingItem, tilde, spent, type Source } from "./view.ts";
import { useWidth, WidthHandle } from "./width.tsx";
import { filled, open, openWindows, resetText, usedText } from "./windows.ts";

/** How often a conversation that works without this window's stream is read again. */
export const pollMilliseconds = 1000;

const noQueue: Queue = { held: false, items: [] };
const leftKey = "tandem.leftAt";
const miniKey = "tandem.miniSidebar";

/** Narrower than this and the sidebar and the side panels take turns with the chat. */
const compactBelow = 900;
const onResize = (changed: () => void) => {
  window.addEventListener("resize", changed);
  return () => window.removeEventListener("resize", changed);
};

/** The fullest plan window that is still running, for Home's summary line. */
function windowLine(windows: QuotaReading[]): string {
  const [top] = windows.filter(open).sort((a, b) => filled(b) - filled(a));
  return top ? [`${top.agent} window ${usedText(top)}`, resetText(top.resetsAt)].filter(Boolean).join(", ") : "";
}

const merge = (known: StoredEvent[], more: StoredEvent[]) => {
  const last = known.at(-1)?.seq ?? 0;
  const fresh = more.filter((event) => event.seq > last);
  return fresh.length ? [...known, ...fresh] : known;
};

/** The shell's folder picker; null when the user closes it. */
export type PickFolder = () => Promise<string | null>;

/** Says a short line out loud (a system banner). The shell does it; there is none in a browser. */
export type Notify = (title: string, body: string) => void;

export function App({ client, pickFolder, start, shell, notify, inbound }: { client: Client; pickFolder: PickFolder; start?: "home"; shell?: Shell; notify?: Notify; /** What the menu bar's panel asked for, a new object each time. */ inbound?: Inbound | undefined }) {
  const [model, setModel] = useState("");
  // What plans a message with nothing picked for it: the model above, or an outside agent.
  const [standing, setStanding] = useState("");
  // A model picked in the composer for the next message. Empty follows the coordinator's.
  const [picked, setPicked] = useState("");
  const [projects, setProjects] = useState<Project[]>([]);
  const [sessions, setSessions] = useState<SessionSummary[]>([]);
  const [projectId, setProjectId] = useState<string | null>(null);
  const [sessionId, setSessionId] = useState<string | null>(null);
  const [events, setEvents] = useState<StoredEvent[]>([]);
  const [running, setRunning] = useState(false);
  const [streaming, setStreaming] = useState(false);
  const [queue, setQueue] = useState(noQueue);
  // Threads can go on after the turn that started them has ended.
  const [background, setBackground] = useState<Background | undefined>();
  // The chat on screen, and those of its threads that have a mode of their own. Undefined until the daemon has said.
  const [chatMode, setChatMode] = useState<PermissionMode>();
  const [threadModes, setThreadModes] = useState<Record<string, PermissionMode>>({});
  // What a new chat starts in, and what was picked for this one before it exists.
  const [usualMode, setUsualMode] = useState<PermissionMode>("manual");
  const [draftMode, setDraftMode] = useState<PermissionMode>();
  const working = Boolean(background && background.running.length + background.waiting.length > 0);
  const [error, setError] = useState("");
  const [panel, setPanel] = useState(true);
  const [threadId, setThreadId] = useState<string | null>(null);
  /** The checkpoint whose diff is open in the side panel. */
  const [reviewing, setReviewing] = useState<number | null>(null);
  // A diff folds the sidebar to make room; the user can have it back while they read.
  const [unfolded, setUnfolded] = useState(false);
  useEffect(() => setUnfolded(false), [reviewing]);
  /** The line of a diff the next message is about. */
  const [line, setLine] = useState<Line | null>(null);
  const [settings, setSettings] = useState<SettingsPage | null>(null);
  const [searching, setSearching] = useState(false);
  const [mini, setMini] = useState(() => localStorage.getItem(miniKey) === "1");
  const [atHome, setAtHome] = useState(start === "home");
  // Tandem Bot's conversation is on screen; the daemon says which sessions are the bot's.
  const [atBot, setAtBot] = useState(false);
  const [onJobs, setOnJobs] = useState(false);
  const compact = useSyncExternalStore(onResize, () => window.innerWidth < compactBelow);
  // In a small window: the sidebar slides over, and threads are a tab beside the chat.
  const [drawerOpen, setDrawerOpen] = useState(false);
  const drawer = compact && drawerOpen;
  const [onThreads, setOnThreads] = useState(false);
  const [tab, setTab] = useState<PanelTab>("threads");
  const [browser, setBrowser] = useState<BrowserState>(emptyBrowser);
  const [artifacts, setArtifacts] = useState<Artifact[]>([]);
  // What other tools did in a project that is not listed yet, and how many times the user has acted on it.
  const [found, setFound] = useState<{ projectId: string; count: number }>();
  const [bringing, setBringing] = useState(false);
  // The list behind an answer's "N sources", shown in the right panel.
  const [sources, setSources] = useState<Source[]>();
  // The file open in the right panel, read by the daemon.
  const [previewing, setPreviewing] = useState<PreviewTarget>();
  const [brought, setBrought] = useState(0);
  const drawerBox = useRef<HTMLDivElement>(null);
  const drawerOpener = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!drawer) return;
    drawerBox.current!.querySelector("button")!.focus();
    // Focus goes back where it came from, unless what was chosen has taken it.
    return () => {
      if (document.activeElement === document.body) drawerOpener.current?.focus();
    };
  }, [drawer]);
  // A window that grows has its sidebar beside the chat again.
  useEffect(() => {
    if (!compact) setDrawerOpen(false);
  }, [compact]);
  const [home, setHome] = useState<Home>();
  const [news, setNews] = useState<InboxCard[]>([]);
  const [jobsToday, setJobsToday] = useState<JobView[]>([]);
  // When this window was last left: Home says what happened since.
  const [leftAt, setLeftAt] = useState(() => Number(localStorage.getItem(leftKey)) || null);
  // Answers that arrive for a conversation the user has left are dropped.
  const shown = useRef<string | null>(null);

  const fail = useCallback((cause: unknown) => setError((cause as Error).message), []);
  const refresh = useCallback(async () => {
    const [nextModel, nextProjects, nextSessions] = await Promise.all([client.model(), client.projects(), client.sessions()]);
    setModel(nextModel.model);
    setStanding(nextModel.coordinator ?? nextModel.model);
    setProjects(nextProjects);
    setSessions(nextSessions);
  }, [client]);

  useEffect(() => void refresh().catch(fail), [refresh, fail]);

  const show = useCallback((id: string | null) => {
    shown.current = id;
    setSettings(null);
    setAtHome(false);
    setAtBot(false);
    setOnJobs(false);
    setSessionId(id);
    setEvents([]);
    atEnd.current = true;
    setReadUpTo(null);
    setRunning(false);
    setBackground(undefined);
    setChatMode(undefined);
    setThreadModes({});
    setDraftMode(undefined);
    setStreaming(false);
    setQueue(noQueue);
    setThreadId(null);
    setReviewing(null);
    setLine(null);
    setOnThreads(false);
    setError("");
  }, []);

  const catchUp = useCallback(
    async (id: string) => {
      const [state, more] = await Promise.all([client.session(id), client.events(id)]);
      if (shown.current !== id) return;
      setEvents((known) => merge(known, more));
      setRunning(state.running);
      setBackground(state.background);
      setQueue(state.queue);
      setAtBot(state.bot);
      setChatMode(state.mode);
      setThreadModes(Object.fromEntries(state.threads.flatMap((each) => (each.mode ? [[each.id, each.mode]] : []))));
    },
    [client],
  );

  // A turn started elsewhere, or before the window was reopened, has no stream here.
  useEffect(() => {
    if (!sessionId || !(running || working) || streaming) return;
    const timer = setInterval(() => void catchUp(sessionId).catch(fail), pollMilliseconds);
    return () => clearInterval(timer);
  }, [sessionId, running, working, streaming, catchUp, fail]);

  // The coordinator's model can be changed in Settings.
  useEffect(() => {
    if (!settings) client.model().then((found) => (setModel(found.model), setStanding(found.coordinator ?? found.model)), fail);
  }, [client, settings]);
  useEffect(() => {
    if (!settings) client.permissions().then((found) => setUsualMode(found.mode), fail);
  }, [client, settings, fail]);
  const mode = sessionId ? (chatMode ?? sessions.find((each) => each.id === sessionId)?.mode ?? usualMode) : (draftMode ?? usualMode);
  /** `threadId`: only that thread, and null for it to follow the chat again. A chat that does not exist yet is made with what was picked. */
  const changeMode = async (next: PermissionMode | null, thread?: string) => {
    const id = shown.current;
    if (!id) return setDraftMode(next!);
    setError("");
    try {
      await client.setMode(id, next, thread);
      // Read back rather than assumed. It also shows what a switch to Bypass has just answered.
      await catchUp(id);
    } catch (cause) {
      fail(cause);
    }
  };
  const [runtimes, setRuntimes] = useState<RuntimeChoice[]>([]);
  // Read again when a run starts or ends, when an agent reports its window, and after Settings.
  const [quota, setQuota] = useState<Quota>();
  const readQuota = useCallback(() => void client.quota().then(setQuota, fail), [client, fail]);
  const readings = events.filter((entry) => entry.event.type === "quota").length;
  useEffect(readQuota, [readQuota, running, readings, settings]);
  const [runtime, setRuntime] = useState("");
  // Read again around settings, where agents are added and removed.
  useEffect(
    () =>
      void client.runtimes().then((found) => {
        setRuntimes(found);
        setRuntime((chosen) => (found.some((each) => each.id === chosen) ? chosen : ""));
      }, fail),
    [client, settings],
  );

  // `from` carries the threads held on that agent on, instead of sending a message.
  /** `/goal`: what the work is for, checked when it ends. It goes to the daemon, not to the model. */
  const setGoal = async (said: string, clear?: () => void) => {
    const id = shown.current;
    if (!id) return fail(new Error("Start the work first, then set its goal with /goal.")), false;
    try {
      await client.setGoal(id, said);
      clear?.();
      await catchUp(id);
      return true;
    } catch (cause) {
      return fail(cause), false;
    }
  };
  const checkGoal = async (goalId: string) => {
    // The strip is only drawn in a chat that is open.
    const id = shown.current!;
    setError("");
    setRunning(true);
    setStreaming(true);
    try {
      await client.checkGoal(id, goalId, (event) => shown.current === id && setEvents((known) => merge(known, [event])));
    } catch (cause) {
      fail(cause);
    } finally {
      if (shown.current === id) {
        setStreaming(false);
        await catchUp(id);
      }
      await refresh();
    }
  };
  const goalCommand = (text: string) => /^\/goal(?:\s+([\s\S]*))?$/.exec(text.trim());
  const send = async (text: string, on = runtime, from?: string, hat?: HatName, files: File[] = [], clear?: () => void): Promise<boolean> => {
    setError("");
    const goal = goalCommand(text);
    if (goal && !from && !hat) return setGoal(goal[1] ?? "", clear);
    try {
      // The daemon checks and keeps each file; a refused one stops the message before it goes.
      // Before the chat is made: the composer is drawn again once it is, and would lose what is in it.
      let attached: { id: string }[] = [];
      if (files.length) {
        setRunning(true);
        try {
          attached = await Promise.all(files.map((file) => client.attach(file, typeOf(file))));
        } catch (cause) {
          setRunning(false);
          throw cause;
        }
      }
      clear?.();
      let id = shown.current;
      if (!id) {
        const made = await client.createSession(projectId, draftMode);
        ({ id } = made);
        show(id);
        setChatMode(made.mode);
      }
      setRunning(true);
      setStreaming(true);
      try {
        // A picked model is for one message. Tandem Bot runs on its own agent only, and held threads go where the card says.
        const model = (atBot || from) && picked.startsWith("agent:") ? "" : picked;
        setPicked("");
        const onEvent = (event: StoredEvent) => {
          if (shown.current === id) setEvents((known) => merge(known, [event]));
        };
        // The bot runs on the native runtime only.
        const where = atBot ? undefined : on || undefined;
        if (from) await client.resume(id, onEvent, where, model || undefined, from);
        else if (attached.length) await client.send(id, text, onEvent, where, model || undefined, hat, attached.map((each) => each.id));
        else if (hat) await client.send(id, text, onEvent, where, model || undefined, hat);
        else await client.send(id, text, onEvent, where, model || undefined);
      } finally {
        if (shown.current === id) {
          setStreaming(false);
          // The stream can end early; the daemon knows whether the turn is still going.
          await catchUp(id);
        }
        await refresh();
      }
      return true;
    } catch (cause) {
      fail(cause);
      return false;
    }
  };

  /** A message written while the coordinator is busy: the daemon sends it when it is free. */
  const enqueue = async (text: string, files: File[], clear: () => void) => {
    setError("");
    const goal = goalCommand(text);
    if (goal) return setGoal(goal[1] ?? "", clear);
    const id = shown.current!;
    try {
      const attached = await Promise.all(files.map((file) => client.attach(file, typeOf(file))));
      await client.queueMessage(id, text, runtime || undefined, picked || undefined, attached.length ? attached.map((each) => each.id) : undefined);
      clear();
      setPicked("");
      await catchUp(id);
    } catch (cause) {
      fail(cause);
    }
  };
  // The queue is read again either way: a message can have gone while it was being changed.
  const changeQueue = async (change: (id: string) => Promise<unknown>) => {
    const id = shown.current!;
    setError("");
    try {
      await change(id);
      return true;
    } catch (cause) {
      fail(cause);
      return false;
    } finally {
      await catchUp(id).catch(fail);
    }
  };

  // What the user asked to change in a plan goes out once the turn that was waiting for the plan has ended.
  const [afterPlan, setAfterPlan] = useState("");
  const idle = !running && !working;
  useEffect(() => {
    if (afterPlan && idle) {
      setAfterPlan("");
      void send(afterPlan);
    }
  }, [afterPlan, idle]);

  const addProject = async () => {
    const folder = await pickFolder();
    if (!folder) return;
    const project = await client.addProject(folder.split("/").findLast(Boolean)!, folder);
    await refresh();
    setProjectId(project.id);
    show(null);
  };

  // New messages scroll into view, unless the user has scrolled up to read.
  const chat = useRef<HTMLDivElement>(null);
  const atEnd = useRef(true);
  /** The newest event the user had seen when they scrolled up to read, or null at the end. */
  const [readUpTo, setReadUpTo] = useState<number | null>(null);
  useEffect(() => {
    if (atEnd.current && chat.current) chat.current.scrollTop = chat.current.scrollHeight;
    // A small window wraps the chat differently, which moves its end.
  }, [events, compact]);
  /** Something of the chat is above what shows. */
  const [above, setAbove] = useState(false);
  const scrolled = (at: HTMLDivElement) => {
    setAbove(at.scrollTop > 0);
    atEnd.current = at.scrollHeight - at.scrollTop - at.clientHeight < 80;
    setReadUpTo((seen) => (atEnd.current ? null : (seen ?? events.at(-1)?.seq ?? 0)));
  };
  const jumpToLatest = () => {
    atEnd.current = true;
    chat.current!.scrollTop = chat.current!.scrollHeight;
    setReadUpTo(null);
  };

  useEffect(() => {
    setSources(undefined);
    setPreviewing(undefined);
  }, [sessionId]);
  const inChat = Boolean(sessionId);
  // Settings has its own import page, so leaving it is a reason to look again.
  const inSettings = Boolean(settings);
  useEffect(() => {
    if (inChat) void client.artifacts().then(setArtifacts, fail);
  }, [client, fail, inChat, inSettings, running, brought]);
  // Looking through other tools' folders takes a moment, so only when the project changes or something may have been brought in.
  useEffect(() => {
    if (!projectId) return;
    // A slower answer for the project before this one must not replace this one's.
    let live = true;
    void client.discovered(projectId).then(({ count }) => live && setFound({ projectId, count }), fail);
    return () => {
      live = false;
    };
  }, [client, fail, projectId, inSettings, brought]);

  const reread = useCallback(() => void catchUp(shown.current!).catch(fail), [catchUp, fail]);

  // The same answer keeps the same object, so that an open chat is not drawn again for nothing.
  const readHome = useCallback(() => {
    const same = <T,>(next: T) => (known: T) => (JSON.stringify(known) === JSON.stringify(next) ? known : next);
    void client.home().then((next) => setHome(same(next) as (known: Home | undefined) => Home), fail);
    void client.inbox().then((next) => setNews(same(next)), fail);
    // What is still to run today.
    const midnight = new Date().setHours(24, 0, 0, 0);
    void client.jobs().then((all) => setJobsToday(same(all.filter((job) => job.enabled && job.next !== null && job.next < midnight))), fail);
  }, [client, fail]);
  useEffect(() => {
    readHome();
    const timer = setInterval(() => document.visibilityState === "hidden" || readHome(), pollMilliseconds * 3);
    return () => clearInterval(timer);
  }, [readHome, atHome]);
  // After the daemon comes back, what is on screen may be old or missing.
  const reload = useCallback(() => {
    setError("");
    void refresh().catch(fail);
    if (shown.current) void catchUp(shown.current).catch(fail);
    readQuota();
    readHome();
  }, [refresh, catchUp, readQuota, readHome, fail]);
  useEffect(() => {
    const changed = () => {
      if (document.visibilityState === "hidden") localStorage.setItem(leftKey, String(Date.now()));
      else setLeftAt(Number(localStorage.getItem(leftKey)) || null);
    };
    const gone = () => localStorage.setItem(leftKey, String(Date.now()));
    document.addEventListener("visibilitychange", changed);
    window.addEventListener("pagehide", gone);
    return () => {
      document.removeEventListener("visibilitychange", changed);
      window.removeEventListener("pagehide", gone);
    };
  }, []);

  const openHome = () => {
    show(null);
    setAtHome(true);
  };
  const openThread = (id: string, project: string | null, thread: string | null) => {
    openChat(id, project);
    if (!thread) return;
    setPanel(true);
    setThreadId(thread);
    setOnThreads(true);
  };
  const openChat = (id: string, project: string | null) => {
    setProjectId(project);
    show(id);
    void catchUp(id).catch(fail);
  };
  // Gone at once, so that a look already under way does not bring it back.
  const dismissCard = (card: InboxCard) => {
    setNews((known) => known.filter((each) => each.id !== card.id));
    void client.dismissInbox(card.id).then(readHome, fail);
  };
  const showCard = (url: string) => void client.openLink(url).catch(fail);
  // Only the card's own title goes to the bot, never what the event said.
  // The card stays if the bot could not be asked.
  const fixCard = (card: InboxCard) =>
    void send(`Look into this and fix it on a tandem-bot branch if you can: ${card.title}. Ask before anything outward.`, undefined, undefined, card.hat ?? undefined).then((asked) => asked && dismissCard(card));
  const openBot = (project: string | null) =>
    void client.botSession(project).then((session) => {
      openChat(session.id, project);
      setAtBot(true);
    }, fail);
  const newChat = (id: string | null) => {
    setProjectId(id);
    show(null);
  };

  const place: Place = settings
    ? { at: "settings", page: settings }
    : atHome
      ? { at: "home" }
      : sessionId
        ? { at: "chat", id: sessionId, projectId, bot: atBot, jobs: atBot && onJobs }
        : { at: "new", projectId };
  const { back, forward } = useTrail(place, (next) => {
    if (next.at === "settings") return setSettings(next.page);
    if (next.at === "home") return openHome();
    if (next.at === "new") return newChat(next.projectId);
    // The chat behind Settings is still open: it keeps its place.
    if (next.id === sessionId) setSettings(null);
    else openChat(next.id, next.projectId);
    setAtBot(next.bot);
    setOnJobs(next.jobs);
  });
  const fold = () => {
    if (compact) return setDrawerOpen((open) => !open);
    if (reviewing !== null && !settings) return setUnfolded(!unfolded);
    localStorage.setItem(miniKey, mini ? "" : "1");
    setMini(!mini);
  };
  // Settings always shows its whole list, so there is nothing to fold beside it.
  const foldable = compact || !settings;

  // Sent once its new chat is the one on screen, so that it goes the way anything typed there would.
  const asking = useRef<{ id: string; text: string } | undefined>(undefined);
  useEffect(() => {
    const next = asking.current;
    if (!next || next.id !== sessionId) return;
    asking.current = undefined;
    void send(next.text);
  }, [sessionId]);
  useEffect(() => {
    if (!inbound) return;
    const { sessionId: chat, projectId: project, threadId: thread, ask } = inbound;
    setSearching(false);
    setDrawerOpen(false);
    if (chat) {
      openChat(chat, project);
      if (thread) {
        setThreadId(thread);
        setPanel(true);
      }
    } else if (ask) {
      void client.createSession(project).then(({ id }) => {
        asking.current = { id, text: ask };
        setProjectId(project);
        show(id);
      }, fail);
    }
  }, [inbound]);

  // The chat last looked at is where the app opens again, when Settings says so.
  useEffect(() => void (sessionId && localStorage.setItem(lastChatKey, sessionId)), [sessionId]);
  const { peeks, quiet, name: botName } = useCompanion();
  // A card that needs the user is said out loud once, when the preferences allow it. What was there at the start is
  // not: Home shows it. The words are the card's template title, never what an event said.
  const told = useRef<Set<number> | null>(null);
  const looking = useRef(false);
  useEffect(() => {
    if (!notify) return;
    // One look at a time, so that a second one never takes the cards of the first for new ones.
    const look = () => {
      if (looking.current) return;
      looking.current = true;
      void Promise.all([client.inbox(), client.botPrefs()]).then(([cards, prefs]) => {
        const first = told.current === null;
        const seen = (told.current ??= new Set());
        const now = new Date();
        for (const card of cards) {
          if (seen.has(card.id)) continue;
          seen.add(card.id);
          if (!first && shouldTell(card.label, prefs, now.getHours(), now.getMinutes())) notify(card.hat && !quiet ? `${botName} from ${card.hat}` : "Tandem Bot", card.title);
        }
      }, () => undefined).finally(() => (looking.current = false));
    };
    look();
    const timer = setInterval(look, pollMilliseconds * 15);
    return () => clearInterval(timer);
  }, [client, notify, botName, quiet]);
  const elsewhere = useRef(false);
  elsewhere.current = !!settings || searching;
  useEffect(() => {
    if (start !== "home" || openTo() !== "chat") return;
    // Only as the window opens, and only a chat that is still there, unless something else was opened by then.
    void client.sessions().then((known) => {
      const last = known.find((chat) => chat.id === localStorage.getItem(lastChatKey));
      if (last && !shown.current && !elsewhere.current) openChat(last.id, last.projectId);
    }, fail);
  }, []);

  useEffect(() => {
    const keys = (event: KeyboardEvent) => {
      if (!event.metaKey || event.altKey || event.ctrlKey) return;
      // Leaving the screen would throw away what was typed into an open dialog.
      if (!searching && document.querySelector('[aria-modal="true"]')) return;
      if (event.key === "b") {
        event.preventDefault();
        if (foldable) fold();
        return;
      }
      const nth = projects[Number(event.key) - 1];
      if (event.key === "k") setSearching((open) => !open);
      else if (event.key === "n") newChat(null);
      else if (event.key === ",") setSettings({ projectId });
      else if (event.key === "[") back?.();
      else if (event.key === "]") forward?.();
      else if (nth) newChat(nth.id);
      else return;
      setDrawerOpen(false);
      if (event.key !== "k") setSearching(false);
      event.preventDefault();
    };
    window.addEventListener("keydown", keys);
    return () => window.removeEventListener("keydown", keys);
  });

  const view = deriveView(events, running || working);
  const project = projects.find((candidate) => candidate.id === projectId);
  const threads = [...view.threads.values()];
  // The newest goal is the one that counts.
  const goal = view.goals.at(-1);
  const review = view.items.flatMap((item) => (item.kind === "changes" && item.checkpoint === reviewing ? [item] : []))[0];
  const unread = readUpTo === null ? 0 : view.items.filter((item) => item.seq > readUpTo).length;
  // The fullest window of an outside agent once it is worth saying.
  const low = quota
    ? runtimes
        .flatMap((each) => openWindows(quota.windows, each.name))
        .find((window) => filled(window) * 100 >= quota.warnAt)
    : undefined;
  // The line goes in front of what is said about it, except for a goal, which is no message.
  const aboutLine = (text: string) => {
    if (!line || goalCommand(text)) return text;
    const root = project?.folders[0]?.path;
    return `About ${root && line.path.startsWith(`${root}/`) ? line.path.slice(root.length + 1) : line.path}:${line.line}${line.removed ? " (a line that was removed)" : ""}:\n${text}`;
  };
  const said = (clear: () => void) => () => {
    clear();
    setLine(null);
  };
  const waitingHere = Boolean(home?.needs.some((need) => need.sessionId === sessionId));
  const composer = (
    <>
    {low && (
      <p role="status" className="self-start rounded-radius-full bg-warn-bg px-space-3 py-space-1 text-ui-meta">
        {low.agent} window {usedText(low)} · {resetText(low.resetsAt)}
      </p>
    )}
    <QueueCard
      key={sessionId}
      queue={queue}
      onSave={(item, text) => changeQueue((id) => client.editQueued(id, item, text))}
      onRemove={(item) => void changeQueue((id) => client.removeQueued(id, item))}
      onResume={() => void changeQueue((id) => client.resumeQueue(id))}
    />
    <div className="relative self-stretch">
      {running && peeks && !quiet && !waitingHere && !queue.items.length && (
        // Not while an approval waits. Out of the flow, so nothing moves when a turn starts or ends.
        <div className="pointer-events-none absolute -top-[34px] right-space-4">
          <Companion size={56} motion="peek" playful />
        </div>
      )}
      <Composer
        placeholder={review ? "Ask for a change" : atBot ? `Tell ${botName} what to keep an eye on, or hand it a task` : undefined}
        line={line ? `${line.path.slice(line.path.lastIndexOf("/") + 1)}:${line.line}` : undefined}
        onForgetLine={() => setLine(null)}
        // A chat that exists stays in its project; the bot has a chat for each scope, and this picks which.
        project={
          atBot ? (
            <ProjectChip label="Scope" none="All projects" value={projectId} projects={projects} onPick={openBot} />
          ) : sessionId ? undefined : (
            <ProjectChip label="Start in" none="No project" value={projectId} projects={projects} onPick={setProjectId} onAdd={() => void addProject().catch(fail)} />
          )
        }
        // The bot runs on the native runtime only, so there is nothing to choose.
        runtimes={atBot ? [] : runtimes}
        runtime={atBot ? "" : runtime}
        // An agent picked for the next message and threads sent elsewhere would contradict each other: the last one said holds.
        onRuntime={(id) => {
          setRuntime(id);
          if (picked.startsWith("agent:")) setPicked("");
        }}
        client={client}
        // The bot runs on Tandem's own agent, on a model with a key.
        // shortcut: with no key and no coordinator set, "Threads only on X" also has X plan and this still names the first agent; have the daemon say so when someone mixes agents that way.
        model={(atBot && picked.startsWith("agent:") ? "" : picked) || (atBot ? model : standing)}
        coordinator={atBot ? model : standing}
        onModel={(next) => {
          setPicked(next);
          if (next.startsWith("agent:")) setRuntime("");
        }}
        onManageProviders={() => setSettings({ projectId: null, app: "providers" })}
        onError={fail}
        running={running}
        onSend={(text, files, clear) => send(aboutLine(text), undefined, undefined, undefined, files, said(clear))}
        // The bot's chat takes turns of its own, and a new chat has nowhere to keep a queue yet.
        onQueue={sessionId && !atBot ? (text, files, clear) => enqueue(aboutLine(text), files, said(clear)) : undefined}
        held={queue.held !== false && queue.items.length > 0}
        context={view.context}
        // The bot has rules of its own.
        permission={atBot ? undefined : { mode, usual: usualMode, onMode: (next) => void changeMode(next), onSettings: () => setSettings({ projectId: null }) }}
        onStop={() => void client.cancel(sessionId!).then(reread, fail)}
      />
    </div>
    </>
  );
  const alert = error && (
    <p role="alert" className="text-ui-meta text-danger">
      {error}
    </p>
  );

  // The chat is on screen, not behind Settings or Home.
  const viewing = settings || atHome ? null : sessionId;
  const opened = useOpened(viewing, home);
  const active = home ? activeChats(home, sessions, projects, opened, viewing, Date.now()) : [];
  const rail = (review && !settings ? !unfolded : mini) && !settings && !compact;
  const quotaCard = !rail && planWindows(quota, runtimes).length > 0;
  const leave = <A extends unknown[]>(then: (...args: A) => void) => (...args: A) => {
    setDrawerOpen(false);
    then(...args);
  };
  const nav = settings ? (
        <SettingsNav projects={projects} page={settings} backTo={project?.name} onPage={leave(setSettings)} onBack={leave(() => setSettings(null))} />
      ) : (
        <Sidebar
          monitor={
            <QuotaMonitor
              client={client}
              quota={quota}
              runtimes={runtimes}
              card={quotaCard}
              onRefresh={readQuota}
              onProviders={leave(() => setSettings({ projectId: null, app: "providers" }))}
              onError={fail}
            />
          }
          onSettings={() => setSettings({ projectId })}
          projects={projects}
          sessions={sessions}
          projectId={projectId}
          sessionId={sessionId}
          onAddProject={leave(() => void addProject().catch(fail))}
          onSearch={leave(() => setSearching(true))}
          atHome={atHome && !settings}
          monitorIsCard={quotaCard}
          active={active}
          news={news.length}
          waiting={home?.needs.map((need) => need.projectId) ?? []}
          mini={rail}
          onPreview={async (id) => {
            const said = (await client.session(id)).messages.flatMap((message) => (message.role === "tool" ? [] : [message]));
            return { text: said.findLast((message) => message.role === "assistant" && message.text)?.text.slice(0, 200) ?? "", count: said.length };
          }}
          onHome={leave(openHome)}
          atBot={atBot && !settings}
          onBot={leave(() => openBot(null))}
          onNewChat={leave(newChat)}
          onOpen={leave((session) => openChat(session.id, session.projectId))}
        />
      );

  const controls = (
    <WindowControls
      client={client}
      projects={projects}
      sessionId={sessionId}
      mini={rail}
      onMini={foldable ? fold : undefined}
      back={back && leave(back)}
      forward={forward && leave(forward)}
      onOpen={leave((chat) => openChat(chat.sessionId, chat.projectId))}
      onError={fail}
    />
  );
  // The top is room for the window buttons of the desktop shell. The rail is narrower than those, so its controls are beside it.
  const side = (width: string) => (
    <div className={`on-frame flex min-w-0 flex-col ${width}`}>
      <div data-tauri-drag-region className="flex h-[44px] shrink-0 items-center pl-[80px]">
        {!rail && controls}
      </div>
      {nav}
    </div>
  );

  // What waits in this chat would otherwise hide behind the threads or a diff.
  const covered = compact && (onThreads || Boolean(review) || Boolean(sources) || Boolean(previewing));
  // Only a file in the project's folders can be shown. A relative path is one in the first, where its agents work.
  const opener: FileOpener = (file) => {
    if (!project || (file.startsWith("/") && !project.folders.some((folder) => file.startsWith(`${folder.path}/`)))) return undefined;
    return () => setPreviewing({ path: file.startsWith("/") ? file : `${project.folders[0]!.path}/${file}`, projectId: project.id });
  };
  const previewPanel = previewing && (
    <PreviewPanel
      client={client}
      target={previewing}
      full={compact}
      onShow={() => void (previewing.projectId ? client.revealFile(previewing.projectId, previewing.path) : client.revealArtifact(previewing.path)).catch(fail)}
      onLink={(url) => void client.openLink(url).catch(fail)}
      onClose={() => setPreviewing(undefined)}
    />
  );
  const listPanel = sources && (
    <SourcesPanel
      sources={sources}
      full={compact}
      opener={opener}
      onLink={(url) => void client.openLink(url).catch(fail)}
      onClose={() => setSources(undefined)}
    />
  );
  const sourcesPanel = previewPanel ?? listPanel;
  const changes = review && (
    <ChangesPanel
      key={review.checkpoint}
      full={compact}
      client={client}
      checkpoint={review.checkpoint}
      version={review.version}
      at={review.at}
      root={project?.folders[0]?.path}
      onDone={reread}
      onError={fail}
      onClose={() => setReviewing(null)}
      onEdit={project && ((path, app) => void client.openFile(project.id, path, app).catch(fail))}
      onAsk={(about) => {
        setLine(about);
        // In a small window the diff is in front of the box to write in.
        if (compact) setReviewing(null);
      }}
    />
  );
  const tabs = (
    <PanelTabs
      tab={tab}
      counts={{ threads: threads.length, artifacts: artifacts.filter((each) => !project || each.projectId === project.id).length }}
      onTab={(next) => {
        setTab(next);
        setThreadId(null);
      }}
    />
  );
  const foundCard = project && found && found.projectId === project.id && found.count > 0 && (
    <FoundCard
      count={found.count}
      project={project.name}
      busy={bringing}
      onUse={(mode) => {
        setBringing(true);
        void client
          .runImport({ "claude-code": mode, antigravity: mode, codex: mode }, project.id)
          .then(({ problems }) => {
            // Looked for again below, for whichever project is open by then.
            setFound(undefined);
            if (problems.length) fail(new Error(problems.join("\n")));
            setTab("artifacts");
            setBrought((times) => times + 1);
          }, fail)
          .finally(() => setBringing(false));
      }}
    />
  );
  const artifactsPanel = (
    <ArtifactsPanel
      items={artifacts}
      projectId={project?.id ?? null}
      full={compact}
      tabs={tabs}
      onShow={(artifact) => void client.revealArtifact(artifact.path).catch(fail)}
      onClose={() => setOnThreads(false)}
    />
  );
  const browserPanel = (
    <BrowserPanel
      state={browser}
      onChange={setBrowser}
      tabs={tabs}
      full={compact}
      running={running}
      onOpen={(url) => void client.openLink(url).catch(fail)}
      onSend={(text) => {
        // Marks go to the coordinator as a message; in the small window that means going back to the chat.
        setOnThreads(false);
        return send(text);
      }}
    />
  );
  const threadsPanel = (
    <ThreadsPanel
      tabs={tabs}
      full={compact}
      threads={threads}
      selected={threadId}
      model={model}
      now={Date.now()}
      onSelect={setThreadId}
      onClose={() => setOnThreads(false)}
      onOpen={(id, app) => void client.openWorktree(id, app).catch(fail)}
      onRemove={(id) => void client.removeWorktree(id).then(reread, fail)}
      background={background}
      chatMode={mode}
      threadModes={threadModes}
      onMode={(id, next) => void changeMode(next, id)}
      onStop={(id) => void client.stopThread(id).then(reread, fail)}
      findings={view.items.filter((item): item is FindingItem => item.kind === "finding")}
      onPause={(id, paused) => void client.pauseThread(id, paused).then(reread, fail)}
      onLink={(url) => void client.openLink(url).catch(fail)}
      onCoordinator={(text) => {
        setOnThreads(false);
        void send(text);
      }}
      onAdd={(id, text) =>
        client.addTask(id, text).then(
          () => (reread(), true),
          (cause) => (fail(cause), false),
        )
      }
      onStartWaiting={(planId, index) => void client.startWaiting(sessionId!, planId, index).then(reread, fail)}
    />
  );

  // Whatever is beside the chat now: its panel, or what was opened over it.
  const beside = panel || Boolean(review) || Boolean(sourcesPanel);
  const toggleBeside = () => {
    setPanel(!beside);
    setReviewing(null);
    setSources(undefined);
    setPreviewing(undefined);
  };
  /** A diff is open beside the chat, which then takes only what it needs. */
  const narrow = !compact && !settings && Boolean(sessionId && review);
  const chatTitle = sessions.find((each) => each.id === sessionId)?.title;
  // One width for whatever is beside the chat, once the user drags it. A diff takes the rest: there the chat is dragged.
  const watching = atBot && !onThreads;
  const besideSize = useWidth({ key: "tandem.panelWidth", usual: previewing ? 560 : sources ? 400 : watching ? 320 : tab === "browser" ? 520 : 400, min: 300, max: 1200 });
  const chatSize = useWidth({ key: "tandem.reviewChatWidth", usual: 380, min: 300, max: 800 });
  const besidePanel =
    !compact && !settings && sessionId && !review && !(atBot && onJobs) && (sourcesPanel ?? (panel && (watching ? <WatchingPanel client={client} places={projects} onError={fail} /> : tab === "artifacts" ? artifactsPanel : tab === "browser" ? browserPanel : threadsPanel)));

  return (
    <div className={`flex h-full ${compact ? "" : "bg-frame"}`}>
      {!compact && (rail ? side("w-[72px] shrink-0") : <Resizable>{side("flex-1")}</Resizable>)}
      {drawer && (
        <div className="fixed inset-0 z-20 flex">
          <div ref={drawerBox} role="dialog" aria-label="Navigation" onKeyDown={(event) => event.key === "Escape" && setDrawerOpen(false)} className="flex bg-frame shadow-lg">
            {side("w-[248px]")}
          </div>
          <button type="button" aria-label="Hide sidebar" onClick={() => setDrawerOpen(false)} className="flex-1 bg-shadow" />
        </div>
      )}
      <main inert={drawer} className="flex min-w-0 flex-1 flex-col">
        {compact ? (
          // Room for the window buttons of the desktop shell, which the sidebar otherwise gives.
          <header data-tauri-drag-region className="flex h-[44px] shrink-0 items-center gap-space-2 pr-space-3 pl-[80px]">
            {!(atHome && !settings) && (
              <button type="button" aria-label="Back to Home" onClick={openHome} className="flex size-[28px] shrink-0 items-center justify-center">
                <ArrowLeft size={16} aria-hidden="true" />
              </button>
            )}
            <h1 className="min-w-0 truncate text-ui-strong">
              {atBot && !settings
                ? "Tandem Bot"
                : atHome && !settings
                ? "Home"
                : settings
                  ? "Settings"
                  : sessionId
                    ? [project?.name, chatTitle].filter(Boolean).join(" / ") || "Chat"
                    : "New chat"}
            </h1>
            <button type="button" aria-label="Search" onClick={() => setSearching(true)} className="ml-auto flex size-[28px] shrink-0 items-center justify-center">
              <Search size={16} aria-hidden="true" />
            </button>
            <button
              ref={drawerOpener}
              type="button"
              aria-label={home?.needs.length ? `Show sidebar, ${home.needs.length} waiting` : "Show sidebar"}
              onClick={() => setDrawerOpen(true)}
              className="relative flex size-[28px] shrink-0 items-center justify-center"
            >
              <PanelLeft size={16} aria-hidden="true" />
              {Boolean(home?.needs.length) && <span className="absolute top-0 right-0 size-[8px] rounded-radius-full bg-warn" aria-hidden="true" />}
            </button>
          </header>
        ) : (
          <header data-tauri-drag-region className="on-frame @container flex h-[44px] shrink-0 items-center gap-space-1 pr-space-2 pl-space-2">
            {rail && <div className="pr-space-4">{controls}</div>}
            <h1 className="min-w-0 text-ui-strong whitespace-nowrap">
              {atBot && !settings ? (
                <span className="px-space-2">Tandem Bot</span>
              ) : atHome && !settings ? (
                <span className="px-space-2">Home</span>
              ) : settings ? (
                <span className="px-space-2">Settings</span>
              ) : sessionId ? (
                <button type="button" aria-haspopup="dialog" title={project?.folders[0] && tilde(project.folders[0].path)} onClick={() => setSearching(true)} className="flex h-[28px] max-w-full items-center gap-space-2 rounded-radius-md px-space-2 hover:bg-bg">
                  {project && chatTitle && (
                    <span className="shrink-0 font-normal text-ink-2">
                      {project.name}
                      <span className="pl-space-2">/</span>
                    </span>
                  )}
                  <span className="truncate">{chatTitle ?? project?.name ?? "Chat"}</span>
                  <ChevronDown size={14} className="shrink-0 text-ink-2" aria-hidden="true" />
                </button>
              ) : (
                <span className="px-space-2">New chat</span>
              )}
            </h1>
            {atBot && !settings && (
              <>
                <div className="flex shrink-0 gap-[2px] rounded-radius-md bg-bg p-[2px]">
                  {([["Chat", false], ["Jobs", true]] as const).map(([name, jobs]) => (
                    <button key={name} type="button" aria-current={onJobs === jobs ? "page" : undefined} onClick={() => setOnJobs(jobs)} className={`h-[24px] rounded-radius-md px-space-3 ${onJobs === jobs ? "bg-field text-ui-strong" : "text-ink-2"}`}>
                      {name}
                    </button>
                  ))}
                </div>
                <p className="ml-auto truncate pl-space-2 text-ui-meta text-ink-2 @max-[560px]:invisible">Runs on this Mac while Tandem is open</p>
              </>
            )}
            <p className={`pl-space-2 text-ui-meta text-ink-2 ${atBot && !settings ? "truncate @max-[560px]:invisible" : "ml-auto shrink-0 whitespace-nowrap"}`}>{!settings && view.tokens > 0 && `${spent(view.cost)} · ${compactCount(view.tokens)} tokens`}</p>
            {atBot && !settings && (
              <button type="button" onClick={() => setSettings({ projectId: null, app: "bot" })} className="flex h-[28px] shrink-0 items-center gap-space-1 rounded-radius-md border border-line px-space-2">
                <Shield size={14} aria-hidden="true" />
                Rules
              </button>
            )}
            {!settings && sessionId && !(atBot && onJobs) && (
              <BarButton label="Side panel" pressed={beside} onClick={toggleBeside}>
                <PanelRight size={16} aria-hidden="true" />
              </BarButton>
            )}
          </header>
        )}
        <div className={`flex min-h-0 flex-1 ${compact ? "" : "mr-space-2 mb-space-2 rounded-radius-ml border border-line bg-ground"}`}>
        <div className={narrow ? "relative flex max-w-[45%] shrink-0 flex-col" : "flex min-w-0 flex-1 flex-col"} style={narrow ? { width: chatSize.width } : undefined}>
        {narrow && <WidthHandle label="Chat width" edge="right" size={chatSize} />}
        {compact && sessionId && !settings && !atHome && (
          <nav aria-label="Views" className="flex shrink-0 items-center gap-space-1 border-b border-line px-space-3 pb-space-2">
            {([
              ["Chat", undefined],
              ["Threads", "threads"],
              ["Artifacts", "artifacts"],
              ["Browser", "browser"],
            ] as const).map(([name, wanted]) => {
              const current = !review && (wanted ? onThreads && tab === wanted : !onThreads);
              return (
              <button
                key={name}
                type="button"
                aria-label={!wanted && waitingHere ? "Chat, waiting for you" : undefined}
                aria-current={current ? "page" : undefined}
                onClick={() => {
                  setOnJobs(false);
                  setOnThreads(Boolean(wanted));
                  if (wanted) setTab(wanted);
                  setReviewing(null);
                }}
                className={`flex h-[26px] items-center gap-space-1 rounded-radius-md px-space-2 text-ui-strong ${current ? "bg-bg" : "text-ink-2"}`}
              >
                {wanted === "threads" && threads.some((each) => each.status === "running") && (
                  <LoaderCircle size={12} className="animate-[spin_3.2s_linear_infinite] text-accent" aria-hidden="true" />
                )}
                {!wanted && running && (onThreads || review) && (
                  <LoaderCircle size={12} className="animate-[spin_3.2s_linear_infinite] text-accent" aria-hidden="true" />
                )}
                {name}
                {!wanted && waitingHere && <span className="size-[8px] rounded-radius-full bg-warn" aria-hidden="true" />}
                {wanted === "threads" && threads.length > 0 && <span className="text-ui-meta font-normal text-ink-2">{threads.length}</span>}
              </button>
              );
            })}
          </nav>
        )}
        {atHome && !settings ? (
          <>
            {alert && <div className="px-space-6">{alert}</div>}
            {home && (
              <HomeScreen
                home={home}
                projects={projects}
                leftAt={leftAt}
                quota={windowLine(quota?.windows ?? [])}
                onNewChat={() => newChat(null)}
                onOpen={openThread}
                onAllow={(id) => void client.approve(id, true).then(readHome, fail)}
                news={news}
                jobsToday={jobsToday}
                onBot={() => openBot(null)}
                onShow={showCard}
                onDismiss={dismissCard}
              />
            )}
          </>
        ) : settings ? (
          <>
            {alert && <div className="px-space-6">{alert}</div>}
            <SettingsScreen
              client={client}
              projects={projects}
              page={settings}
              pickFolder={pickFolder}
              restart={shell?.restart}
              onChanged={() => void client.projects().then(setProjects, fail)}
              onError={fail}
              onPage={setSettings}
            />
          </>
        ) : atBot && onJobs ? (
          <>
            {alert && <div className="px-space-6">{alert}</div>}
            <Jobs client={client} places={projects} onError={fail} />
          </>
        ) : sessionId ? (
          <>
            <div className="relative flex min-h-0 flex-1 flex-col">
              {/* Covered rather than removed, so that the chat keeps its place. */}
              <div inert={covered} className="flex min-h-0 flex-1 flex-col">
                {goal && <GoalStrip goal={goal} busy={running} onCheck={(goalId) => void checkGoal(goalId)} />}
                <div className="relative flex min-h-0 flex-1 flex-col">
                  <div
                    ref={chat}
                    onScroll={({ currentTarget }) => scrolled(currentTarget)}
                    className={`flex-1 overflow-y-auto pt-space-4 pb-space-5 ${narrow ? "px-space-4" : "px-space-6"}`}
                  >
                    <div className="mx-auto w-full max-w-[760px]">
                      {atBot && news.length > 0 && <BriefCard cards={news} places={projects} busy={running} onFix={fixCard} onShow={showCard} onDismiss={dismissCard} />}
                      {atBot && view.items.length === 0 && (
                        <div className="flex items-center gap-space-2 pt-space-4">
                          <Companion size={36} playful />
                          <p>Hand me a task, or ask what happened in your projects.</p>
                        </div>
                      )}
                      <Transcript
                        view={view}
                        speaker={atBot ? "Tandem Bot" : undefined}
                        client={client}
                        root={project?.folders[0]?.path}
                        onDone={reread}
                        onError={fail}
                        onReview={setReviewing}
                        model={model}
                        running={running}
                        working={working}
                        onContinue={(text, agent) => {
                          // Held work goes on where it was held, whatever the composer showed since.
                          const on = agent === undefined ? runtime : runtimes.find((each) => each.name === agent)?.id;
                          if (on === undefined) return fail(new Error(`${agent} has been removed. Add it again, or pick another agent and send a message.`));
                          setRuntime(on);
                          void send(text, on);
                        }}
                        runtimes={atBot ? [] : runtimes}
                        onSwitch={(on, from) => {
                          setRuntime(on);
                          void send("", on, from);
                        }}
                        onLimit={() => setSettings({ projectId: null })}
                        documents={artifacts.filter((each) => each.tool === "tandem")}
                        onDocument={(document) => setPreviewing({ path: document.path, projectId: null })}
                        onLink={(url) => void client.openLink(url).catch(fail)}
                        opener={opener}
                        onSources={setSources}
                        onAnswer={(planId, approved) => void client.approve(planId, approved).catch(fail)}
                        onEdit={(planId, change) => {
                          void client.approve(planId, false).catch(fail);
                          setAfterPlan(`Change the plan: ${change}`);
                        }}
                        onDecide={(approvalId, answer) => void client.approve(approvalId, answer).catch(fail)}
                        onAsk={(askId, text) => void client.answerAsk(askId, text).catch(fail)}
                        project={project?.name}
                        projectId={project?.id}
                        onMore={(text) => void send(text)}
                        onSaveRule={(approvalId) =>
                          client.saveRule(sessionId, approvalId).then(
                            () => true,
                            (cause) => (fail(cause), false),
                          )
                        }
                        onOpenThread={(id) => {
                          setReviewing(null);
                          setPanel(true);
                          setThreadId(id);
                          setTab("threads");
                          setOnThreads(true);
                        }}
                      />
                    </div>
                  </div>
                  {/* What scrolls away fades out under the edge, so it is clear that there is more. */}
                  {above && <div data-testid="more-above" className="pointer-events-none absolute inset-x-0 top-0 h-[56px] bg-linear-to-b from-ground to-surface-0" />}
                  {readUpTo !== null && <div className="pointer-events-none absolute inset-x-0 bottom-0 h-[56px] bg-linear-to-t from-ground to-surface-0" />}
                </div>
                <div className={`relative pb-space-4 ${narrow ? "px-space-4" : "px-space-6"}`}>
                  {readUpTo !== null && (
                    <button
                      type="button"
                      onClick={jumpToLatest}
                      className="absolute -top-[40px] left-1/2 flex h-[32px] -translate-x-1/2 items-center gap-space-2 rounded-radius-full border border-line bg-surface px-space-3 text-ui-strong shadow"
                    >
                      <ArrowDown size={14} aria-hidden="true" />
                      Jump to latest
                      {unread > 0 && <span className="text-ui-meta font-normal text-ink-2">{unread} new</span>}
                    </button>
                  )}
                  <div className="mx-auto flex w-full max-w-[760px] flex-col items-start gap-space-2">
                    {!covered && alert}
                    {running && (
                      <p role="status" className="flex h-[26px] items-center gap-space-2 rounded-radius-full bg-bg px-space-3 text-ui-small">
                        <LoaderCircle size={12} className="animate-[spin_3.2s_linear_infinite] text-accent" aria-hidden="true" />
                        Working
                      </p>
                    )}
                    {goal && goal.results !== null && !goalSettled(goal) && !(running || working) && (
                      <GoalCard
                        goal={goal}
                        onKeepGoing={(each) =>
                          void send(
                            `The goal is not met yet: ${each.text}. Not passing: ${each.checks.flatMap((check, index) => (each.results![index]!.passed ? [] : [`${showCheck(check)} (${each.results![index]!.note})`])).join("; ")}. Keep working until every check passes.`,
                          )
                        }
                        onAccept={(goalId) => void client.acceptGoal(sessionId!, goalId).then(() => catchUp(sessionId!), fail)}
                      />
                    )}
                    {!atBot && (
                      <NeedsDock
                        key={sessionId}
                        needs={needsOf(view, running || working, "Coordinator")}
                        onSend={(values: Value[]) => {
                          for (const value of values) {
                            if (value.type === "approval") void client.approve(value.id, value.answer).catch(fail);
                            else if (value.type === "ask") void client.answerAsk(value.id, value.text).catch(fail);
                            else void client.approve(value.id, value.approved).catch(fail);
                          }
                        }}
                      />
                    )}
                    {foundCard}
                    {composer}
                  </div>
                </div>
              </div>
              {covered && (
                <div className="absolute inset-0 flex flex-col bg-ground">
                  {alert && <div className="px-space-4 py-space-2">{alert}</div>}
                  {review ? changes : (sourcesPanel ?? (tab === "artifacts" ? artifactsPanel : tab === "browser" ? browserPanel : threadsPanel))}
                </div>
              )}
            </div>
          </>
        ) : (
          <div className="flex flex-1 flex-col justify-center gap-space-4 px-space-6 pb-space-7">
            <div className="mx-auto flex w-full max-w-[680px] flex-col gap-space-4">
              <div className="flex flex-col gap-space-1">
                <Companion size={72} playful />
                <h2 className="text-ui-heading">What are we working on?</h2>
                <p className="text-ink-2">
                  {project ? `In ${project.name} I can use its instructions and threads for code.` : "A plain chat, without a project."}
                </p>
              </div>
              {alert}
              {foundCard}
              {composer}
            </div>
          </div>
        )}
        </div>
        {!compact && !settings && sessionId && review && changes}
        {besidePanel && (
          // The chat keeps room to read in, whatever was kept.
          <div className="relative flex max-w-[calc(100%-320px)] min-w-[300px] shrink-0" style={{ width: besideSize.width }}>
            {besidePanel}
            <WidthHandle label="Side panel width" edge="left" size={besideSize} />
          </div>
        )}
        </div>
      </main>
      {shell && <DaemonStatus client={client} shell={shell} onBack={reload} />}
      {searching && (
        <Palette
          client={client}
          projects={projects}
          projectId={projectId}
          sessionId={sessionId}
          onClose={() => setSearching(false)}
          onChat={openChat}
          onThread={openThread}
          onMemory={(id) => setSettings({ projectId: id, tab: "memory" })}
          onProject={newChat}
          onAddProject={() => void addProject().catch(fail)}
          onStart={(query) => {
            show(null);
            void send(`Start threads on "${query}"`);
          }}
          onError={fail}
        />
      )}
    </div>
  );
}
