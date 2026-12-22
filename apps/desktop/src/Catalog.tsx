import type { Project } from "@tandem/store";
import { Check, CircleCheck, Info, Play, Plug, Plus, Search, X } from "@wonderblok/icons/react";
import { type FormEvent, useEffect, useState } from "react";
import type { CatalogEntry, CatalogFound, CatalogPick, Client, McpTest } from "./api.ts";
import { BrandMark, Modal } from "./parts.tsx";

const field = "h-[30px] w-full rounded-radius-md border border-line bg-surface px-space-2";
const grid = "grid grid-cols-[repeat(auto-fill,minmax(300px,1fr))] gap-x-space-4";

function Tile({ brand, name }: { brand: string | null; name: string }) {
  return (
    <span className={`flex size-[32px] shrink-0 items-center justify-center rounded-radius-md font-semibold ${brand ? "bg-bg" : "bg-accent-bg text-accent"}`} aria-hidden="true">
      {brand ? <BrandMark model={brand} size="size-[18px]" /> : name.slice(0, 1).toUpperCase()}
    </span>
  );
}

type RowProps = { brand: string | null; name: string; about: string; added: boolean; unsupported?: boolean; onReview(): void };

function Row({ brand, name, about, added, unsupported, onReview }: RowProps) {
  return (
    <li className="flex h-[52px] items-center gap-space-3 px-space-1">
      <Tile brand={brand} name={name} />
      <div className="selectable min-w-0 flex-1">
        <p className="truncate text-ui-strong" title={name}>
          {name}
        </p>
        <p className="truncate text-ui-meta text-ink-2" title={about}>
          {about}
        </p>
      </div>
      {added ? (
        <span role="img" aria-label={`${name} is added`} className="flex size-[28px] shrink-0 items-center justify-center text-ink-2">
          <Check size={14} />
        </span>
      ) : unsupported ? (
        <span className="shrink-0 text-ui-meta text-ink-2">Not supported yet</span>
      ) : (
        <button type="button" aria-label={`Review ${name}`} onClick={onReview} className="flex size-[28px] shrink-0 items-center justify-center rounded-radius-md text-ink-2 hover:bg-bg">
          <Plus size={14} />
        </button>
      )}
    </li>
  );
}

type ReviewProps = { client: Client; projects: Project[]; name: string; onClose(): void; onAdded(title: string): void };

/** What the server runs, which keys it gets and where it is on, before anything is saved. */
function Review({ client, projects, name, onClose, onAdded }: ReviewProps) {
  const [entry, setEntry] = useState<CatalogEntry | null>(null);
  const [kind, setKind] = useState<"local" | "hosted" | null>(null);
  const [values, setValues] = useState<Record<string, string>>({});
  const [reuse, setReuse] = useState<string[]>([]);
  const [projectId, setProjectId] = useState("");
  const [tested, setTested] = useState<McpTest | "testing" | null>(null);
  const [problem, setProblem] = useState("");
  const [adding, setAdding] = useState(false);
  const failed = (cause: unknown) => setProblem((cause as Error).message);
  useEffect(() => void client.catalogEntry(name).then(setEntry, failed), [client, name]);

  const option = entry?.options.find((each) => each.kind === kind) ?? entry?.options[0];
  const body = () => ({ name: entry!.name, version: entry!.version, kind: option!.kind, line: option!.line, projectId: projectId || null, values, reuse });
  const ready = Boolean(option?.keys.every((key) => !key.required || values[key.env] || reuse.includes(key.env)));
  const add = (event: FormEvent) => {
    event.preventDefault();
    setAdding(true);
    setProblem("");
    client.installEntry(body()).then(
      () => (onAdded(entry!.title), onClose()),
      (cause) => (setAdding(false), failed(cause)),
    );
  };
  const test = () => {
    setTested("testing");
    setProblem("");
    client.tryEntry(body()).then(setTested, (cause) => (setTested(null), failed(cause)));
  };
  // A result belongs to what was tested.
  const change = (edit: () => void) => (edit(), setTested(null), setProblem(""));

  return (
    <Modal onClose={onClose}>
      <form role="dialog" aria-modal="true" aria-label="Review before adding" onSubmit={add} className="flex max-h-[90vh] w-[480px] flex-col gap-space-3 overflow-y-auto rounded-radius-ml bg-surface p-space-5 shadow-xl">
        <div className="flex items-start gap-space-3">
          <span className="flex size-[28px] shrink-0 items-center justify-center rounded-radius-md bg-accent-bg text-accent">
            <Plug size={14} aria-hidden="true" />
          </span>
          <div className="flex-1">
            <h2 className="text-ui-strong">Review before adding</h2>
            <p className="text-ui-meta text-ink-2">From the MCP Registry</p>
          </div>
          <button type="button" aria-label="Close" onClick={onClose} className="flex size-[24px] items-center justify-center">
            <X size={14} />
          </button>
        </div>
        {!entry && !problem && <p role="status" className="text-ink-2">Reading the registry…</p>}
        {entry && (
          <>
            <div className="flex items-center gap-space-3">
              <Tile brand={entry.brand} name={entry.title} />
              <div className="selectable min-w-0">
                <p className="text-ui-strong break-words">{entry.title}</p>
                <p className="font-mono text-ui-code break-words text-ink-2">
                  {entry.name} · version {entry.version}
                </p>
              </div>
            </div>
            {!option && <p className="text-ui-meta text-ink-2">Tandem cannot add this one yet. It needs Docker, a package manager other than npm, or settings Tandem does not ask for.</p>}
          </>
        )}
        {option && (
          <>
            <div className="flex flex-col gap-space-1">
              <span className="text-ui-label text-ink-2">Runs</span>
              {entry!.options.length > 1 && (
                <div role="group" aria-label="Where it runs" className="flex gap-space-1">
                  {entry!.options.map((each) => (
                    <button
                      key={each.kind}
                      type="button"
                      aria-pressed={option.kind === each.kind}
                      onClick={() => change(() => (setKind(each.kind), setValues({}), setReuse([])))}
                      className={`h-[26px] rounded-radius-md px-space-3 ${option.kind === each.kind ? "bg-bg font-semibold" : "text-ink-2"}`}
                    >
                      {each.kind === "local" ? "On this Mac" : `Hosted by ${entry!.title}`}
                    </button>
                  ))}
                </div>
              )}
              <code className="selectable rounded-radius-md bg-bg p-space-3 font-mono text-ui-code break-all">{option.line}</code>
              <p className="text-ui-meta text-ink-2">
                {option.kind === "local" ? "Pinned to this version." : "Runs on their side. What Tandem sends to its tools leaves this Mac."}
                {option.kind === "hosted" && !option.keys.some((key) => key.required) && " To sign in through the browser, turn it on under MCP servers after adding."}
              </p>
            </div>
            {option.keys.map((key) => (
              <div key={key.env} className="flex flex-col gap-space-1">
                <span className="text-ui-label text-ink-2">
                  {key.required ? "Key it asks for" : "Key, optional"}
                </span>
                <div className="flex gap-space-2">
                  <code className={`${field} flex items-center truncate font-mono text-ui-code`}>{key.env}</code>
                  <input
                    type="password"
                    autoComplete="off"
                    aria-label={`Value of ${key.env}`}
                    placeholder="Paste once, saved in the Keychain"
                    value={values[key.env] ?? ""}
                    onChange={(event) => change(() => (setValues({ ...values, [key.env]: event.target.value }), setReuse(reuse.filter((env) => env !== key.env))))}
                    className={field}
                  />
                </div>
                {key.saved && (
                  <>
                    <label className="flex items-center gap-space-2 text-ui-meta">
                      <input
                        type="checkbox"
                        checked={reuse.includes(key.env)}
                        onChange={(event) =>
                          change(() => {
                            setValues({ ...values, [key.env]: "" });
                            setReuse(event.target.checked ? [...reuse, key.env] : reuse.filter((env) => env !== key.env));
                          })
                        }
                      />
                      Use the key already saved as {key.name}
                    </label>
                    <p className="text-ui-meta text-ink-2">Pasting a new one replaces it for every server that reads {key.name}.</p>
                  </>
                )}
              </div>
            ))}
            <label className="flex flex-col items-start gap-space-1 text-ui-label text-ink-2">
              On in
              <select value={projectId} onChange={(event) => change(() => setProjectId(event.target.value))} className="h-[30px] rounded-radius-md border border-line bg-surface px-space-2 text-ink">
                <option value="">Every project</option>
                {projects.map((project) => (
                  <option key={project.id} value={project.id}>
                    This project: {project.name}
                  </option>
                ))}
              </select>
            </label>
            <p className="flex gap-space-2 text-ui-meta text-ink-2">
              <Info size={14} className="shrink-0" aria-hidden="true" />
              {option.kind === "local" ? "Added turned off. Its code runs only when you turn it on or press Run and test." : "Added turned off. Nothing is sent to it until you turn it on or press Run and test."}
            </p>
          </>
        )}
        {tested === "testing" && <p role="status" className="text-ink-2">Connecting…</p>}
        {tested && tested !== "testing" && (
          <div role="status" className={`flex gap-space-2 rounded-radius-md p-space-3 ${tested.status === "connected" ? "bg-ok-bg" : tested.status === "sign-in" ? "bg-bg" : "bg-danger-bg"}`}>
            {tested.status === "connected" && <CircleCheck size={14} className="shrink-0 text-ok" aria-hidden="true" />}
            <p className="text-ui-meta break-words">
              {tested.status === "connected"
                ? `Connected · ${tested.tools.length} tools, ${tested.tools.filter((tool) => tool.writes).length} of them ask first`
                : tested.status === "sign-in"
                  ? "It answers, and asks you to sign in. Add it, turn it on under MCP servers, then press Sign in."
                  : tested.error}
            </p>
          </div>
        )}
        {problem && <p role="alert" className="text-ui-meta break-words text-danger">{problem}</p>}
        <div className="flex items-center justify-end gap-space-2">
          <button type="button" onClick={onClose} className="h-[30px] px-space-3">
            Back
          </button>
          {option && (
            <>
              <button type="button" onClick={test} disabled={!ready || tested === "testing"} className="flex h-[30px] items-center gap-space-1 rounded-radius-md border border-line px-space-3 disabled:opacity-40">
                <Play size={14} aria-hidden="true" />
                Run and test
              </button>
              <button type="submit" disabled={!ready || adding} className="h-[30px] rounded-radius-md bg-primary px-space-3 text-ui-strong text-on-primary disabled:opacity-40">
                Add, turned off
              </button>
            </>
          )}
        </div>
      </form>
    </Modal>
  );
}

type Props = { client: Client; projects: Project[]; onServers(): void; onError(cause: unknown): void };

export function Catalog({ client, projects, onServers, onError }: Props) {
  const [picks, setPicks] = useState<CatalogPick[]>([]);
  const [query, setQuery] = useState("");
  /** What the registry answered, and for which words. */
  const [found, setFound] = useState<{ query: string; results: CatalogFound[] | null } | null>(null);
  const [reviewing, setReviewing] = useState<string | null>(null);
  const [added, setAdded] = useState("");
  useEffect(() => void client.catalog().then(setPicks, onError), [client, onError]);

  const run = (words: string) => {
    setFound({ query: words, results: null });
    client.searchCatalog(words).then(
      // A slower answer to other words is not shown.
      (results) => setFound((now) => (now?.query === words ? { query: words, results } : now)),
      (cause) => (setFound(null), onError(cause)),
    );
  };
  const search = (event: FormEvent) => {
    event.preventDefault();
    if (query.trim()) run(query.trim());
  };
  const done = (title: string) => {
    setAdded(title);
    void client.catalog().then(setPicks, onError);
    if (found) run(found.query);
  };

  return (
    <>
      <form role="search" onSubmit={search} className="relative w-full max-w-[320px]">
        <Search size={14} className="pointer-events-none absolute top-[8px] left-space-2 text-ink-2" aria-hidden="true" />
        <input
          type="search"
          aria-label="Search the MCP Registry"
          placeholder="Search the MCP Registry"
          value={query}
          onChange={(event) => (setQuery(event.target.value), event.target.value.trim() === "" && setFound(null))}
          className={`${field} pl-[30px]`}
        />
      </form>
      {added && (
        <p role="status" className="flex items-center gap-space-2 text-ui-meta">
          {added} was added, turned off.
          <button type="button" onClick={onServers} className="text-accent">
            Turn it on in MCP servers
          </button>
        </p>
      )}
      {found ? (
        <section aria-label="Search results" className="flex flex-col gap-space-2">
          <h3 className="border-b border-line pb-space-1 text-ui-label text-ink-2">From the MCP Registry</h3>
          {!found.results && <p role="status" className="text-ink-2">Searching…</p>}
          {found.results?.length === 0 && <p className="text-ink-2">No server in the registry has “{found.query}” in its name.</p>}
          <ul className={grid}>
            {found.results?.map((result) => (
              <Row
                key={result.name}
                brand={null}
                name={result.name}
                about={result.about}
                added={result.added}
                unsupported={!result.supported}
                onReview={() => setReviewing(result.name)}
              />
            ))}
          </ul>
        </section>
      ) : (
        [...new Set(picks.map((pick) => pick.category))].map((category) => (
          <section key={category} aria-label={category} className="flex flex-col gap-space-2">
            <h3 className="border-b border-line pb-space-1 text-ui-label text-ink-2">{category}</h3>
            <ul className={grid}>
              {picks
                .filter((pick) => pick.category === category)
                .map((pick) => (
                  <Row key={pick.name} brand={pick.brand} name={pick.title} about={pick.about} added={pick.added} onReview={() => setReviewing(pick.name)} />
                ))}
            </ul>
          </section>
        ))
      )}
      <p className="text-ui-meta text-ink-2">+ opens the review before anything is added. Search also finds servers Tandem has not picked, from the MCP Registry.</p>
      {reviewing && <Review client={client} projects={projects} name={reviewing} onClose={() => setReviewing(null)} onAdded={done} />}
    </>
  );
}
