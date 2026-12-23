import { type FixRecord, type ProjectSettings, replyLanguages } from "@tandem/core";
import { FileText, Folder, FolderPlus, Plus, Trash } from "@wonderblok/icons/react";
import { type FormEvent, type ReactNode, useCallback, useEffect, useState } from "react";
import type { Client, ProjectDetails } from "./api.ts";
import { Toggle } from "./parts.tsx";
import { tilde } from "./view.ts";

type Props = {
  tab: "general" | "folders";
  client: Client;
  projectId: string;
  pickFolder(): Promise<string | null>;
  onChanged(): void;
  onError(cause: unknown): void;
};

const select = "h-[28px] rounded-radius-md border border-line bg-surface px-space-2";
const plain = "flex h-[28px] items-center gap-space-1 rounded-radius-md px-space-2";

function Group({ title, action, children }: { title: string; action?: ReactNode; children: ReactNode }) {
  return (
    <section aria-label={title} className="flex flex-col gap-space-2">
      <div className="flex min-h-[28px] items-center justify-between">
        <h3 className="text-ui-label text-ink-2">{title}</h3>
        {action}
      </div>
      <div className="divide-y divide-line rounded-radius-ml border border-line bg-surface">{children}</div>
    </section>
  );
}

function Row({ icon, title, note, children }: { icon?: ReactNode; title: string; note?: string | undefined; children?: ReactNode }) {
  return (
    <div className="flex flex-wrap items-center gap-space-3 p-space-3">
      {icon}
      <div className="selectable min-w-0 flex-1">
        <p className="break-all">{title}</p>
        {note && <p className="text-ui-meta text-ink-2">{note}</p>}
      </div>
      {children}
    </div>
  );
}

export function ProjectTab({ tab, client, projectId, pickFolder, onChanged, onError }: Props) {
  const [project, setProject] = useState<ProjectDetails | null>(null);
  const [pinning, setPinning] = useState<string | null>(null);
  const load = useCallback(() => client.project(projectId).then(setProject, onError), [client, projectId, onError]);
  useEffect(() => void load(), [load]);
  const [fixes, setFixes] = useState<{ records: FixRecord[]; error: string | null } | null>(null);
  const looked = useCallback(() => client.autofix(projectId).then(setFixes, onError), [client, projectId, onError]);
  useEffect(() => void looked(), [looked, project?.settings.autofix]);
  if (!project) return <p className="text-ink-2">Loading settings…</p>;

  const { folders, settings } = project;
  const save = (change: Parameters<Client["updateProject"]>[1]) =>
    client.updateProject(projectId, change).then((next) => {
      setProject(next);
      onChanged();
      return true;
    }, (cause) => (onError(cause), false));
  // Paths are shown from the first folder when they are inside it.
  const short = (file: string) => (folders[0] && file.startsWith(`${folders[0].path}/`) ? file.slice(folders[0].path.length + 1) : tilde(file));

  if (tab === "folders") {
    const addFolder = async () => {
      const picked = await pickFolder();
      // A folder the user picked themselves, so agents may read and trust it.
      if (picked) await save({ folders: [...folders, { path: picked, access: "rw", trusted: true }] });
    };
    const change = (at: number, over: Partial<(typeof folders)[number]>) =>
      save({ folders: folders.map((folder, index) => (index === at ? { ...folder, ...over } : folder)) });
    return (
      <>
        <Group
          title="Folders"
          action={
            <button type="button" onClick={() => void addFolder().catch(onError)} className={`${plain} border border-line`}>
              <FolderPlus size={14} aria-hidden="true" />
              Add folder…
            </button>
          }
        >
          <Row icon={<Folder size={14} aria-hidden="true" />} title="Tandem's own folder" note="Always included. This project's memory and files are kept here, apart from your folders." />
          {folders.map((folder, index) => (
            <Row key={folder.path} icon={<Folder size={14} aria-hidden="true" />} title={tilde(folder.path)} note={index === 0 && project.git ? "Git" : undefined}>
              <select aria-label={`Access to ${tilde(folder.path)}`} value={folder.access} onChange={(event) => void change(index, { access: event.target.value as "rw" | "ro" })} className={select}>
                <option value="rw">Read and write</option>
                <option value="ro">Read only</option>
              </select>
              <label className="flex items-center gap-space-1 text-ui-meta">
                Trusted
                <input type="checkbox" checked={folder.trusted} onChange={(event) => void change(index, { trusted: event.target.checked })} />
              </label>
              <button
                type="button"
                aria-label={`Remove ${tilde(folder.path)}`}
                disabled={folders.length === 1}
                onClick={() => void save({ folders: folders.filter((_, other) => other !== index) })}
                className="flex size-[28px] items-center justify-center text-ink-2 disabled:opacity-40"
              >
                <Trash size={14} />
              </button>
            </Row>
          ))}
        </Group>
        <p className="text-ui-meta text-ink-2">Untrusted folders ask before every write. Agents never see folders that aren't listed here.</p>
        {project.git && (
          <Group title="Worktrees">
            <Row title="Give each writing thread its own worktree" note="Threads that only read share the main checkout.">
              <input
                type="checkbox"
                aria-label="Give each writing thread its own worktree"
                checked={settings.worktrees}
                onChange={(event) => void save({ worktrees: event.target.checked })}
              />
            </Row>
            <Row title="Worktree folder" note="~/Tandem/.worktrees" />
            <Row title="Branch name" note="tandem/<thread>, from the last commit of the branch you are on" />
          </Group>
        )}
        {project.git && (
          <Group title="PR autofix">
            <Row title="Fix my pull requests" note="Off unless you turn it on. Only your own pull requests on branches of this repository, never forks. It fixes a failing check, a review comment or a merge conflict, and asks before every push. It never merges or force-pushes.">
              <Toggle label="Fix my pull requests" on={settings.autofix === true} onChange={(autofix) => void save({ autofix })} />
            </Row>
            {fixes?.error && <Row title="Could not look at GitHub" note={fixes.error} />}
            {fixes?.records.map((record) => (
              <Row key={`${record.key}-${record.at}`} title={`PR #${record.pr} · ${record.title}`} note={`${record.state}: ${record.note.split("\n")[0]}`} />
            ))}
          </Group>
        )}
      </>
    );
  }

  const pin = async (event: FormEvent) => {
    event.preventDefault();
    if (pinning?.trim() && (await save({ context: [...settings.context, { path: pinning.trim(), mode: "always" }] }))) setPinning(null);
  };
  const mode = (at: number, value: ProjectSettings["context"][number]["mode"]) =>
    save({ context: settings.context.map((item, index) => (index === at ? { ...item, mode: value } : item)) });
  const file = <FileText size={14} aria-hidden="true" />;
  return (
    <>
      <Group
        title="Always in context"
        action={
          <button type="button" onClick={() => setPinning("")} className={plain}>
            <Plus size={14} aria-hidden="true" />
            Add file or folder
          </button>
        }
      >
        {project.instructions.map((instruction) => (
          <Row key={instruction} icon={file} title={short(instruction)} note="Instructions for every chat and thread in this project">
            <span className="text-ui-meta text-ink-2">Always</span>
          </Row>
        ))}
        {project.memoryFiles
          .filter((found) => !settings.context.some((item) => item.path === found))
          .map((found) => (
            <Row key={found} icon={file} title={short(found)} note="A memory file, found in your folders. Read as notes, not as instructions.">
              <span className="text-ui-meta text-ink-2">Always</span>
            </Row>
          ))}
        {settings.context.map((item, index) => (
          <Row key={item.path} icon={file} title={short(item.path)}>
            <select aria-label={`When to read ${short(item.path)}`} value={item.mode} onChange={(event) => void mode(index, event.target.value as "always" | "relevant")} className={select}>
              <option value="always">Always</option>
              <option value="relevant">When relevant</option>
            </select>
            <button
              type="button"
              aria-label={`Remove ${short(item.path)}`}
              onClick={() => void save({ context: settings.context.filter((_, other) => other !== index) })}
              className="flex size-[28px] items-center justify-center text-ink-2"
            >
              <Trash size={14} />
            </button>
          </Row>
        ))}
        <Row icon={file} title="Project memory" note={`${project.memories} remembered`}>
          <span className="text-ui-meta text-ink-2">Always</span>
        </Row>
        {pinning !== null && (
          <form onSubmit={(event) => void pin(event)} className="flex gap-space-2 p-space-3">
            <input
              aria-label="File or folder path"
              placeholder="docs/prd.md"
              autoFocus
              value={pinning}
              onChange={(event) => setPinning(event.target.value)}
              className="h-[28px] flex-1 rounded-radius-md border border-line bg-surface px-space-2"
            />
            <button type="submit" className="h-[28px] rounded-radius-md bg-primary px-space-3 text-ui-strong text-on-primary">
              Add
            </button>
            <button type="button" onClick={() => setPinning(null)} className="h-[28px] px-space-3">
              Cancel
            </button>
          </form>
        )}
      </Group>
      <p className="text-ui-meta text-ink-2">Files come from this project's folders. Never-read rules still apply.</p>
      <Group title="Replies">
        <Row title="Language" note="For the coordinator and threads">
          <select
            aria-label="Language"
            value={settings.language ?? ""}
            onChange={(event) => void save({ language: (event.target.value || null) as ProjectSettings["language"] })}
            className={select}
          >
            <option value="">Same as your message</option>
            {replyLanguages.map((language) => (
              <option key={language}>{language}</option>
            ))}
          </select>
        </Row>
      </Group>
    </>
  );
}
