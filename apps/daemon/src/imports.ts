import { createHash } from "node:crypto";
import { lstat, mkdir, readdir, rename, writeFile } from "node:fs/promises";
import path from "node:path";
import type { Artifact, ImportFound, ImportMode, ImportResult } from "@tandem/core";
import { type Item, read, type Roots, scan, scrub, type Tool, toolNames, tools } from "@tandem/importers";
import type { Project, Store } from "@tandem/store";
import { canonicalPath, isInside } from "@tandem/tools";

/** The project whose folder the work was done in; the closest one when folders are nested. */
function projectOf(projects: Project[], cwd: string | null): Project | undefined {
  // A relative folder would be read against wherever Tandem happens to run.
  if (!cwd || !path.isAbsolute(cwd)) return undefined;
  let real: string;
  try {
    real = canonicalPath(cwd);
  } catch {
    // A folder that cannot be looked at belongs to no project.
    return undefined;
  }
  return projects
    .flatMap((project) => project.folders.map((folder) => ({ project, folder: folder.path })))
    .filter(({ folder }) => isInside(folder, real))
    .sort((a, b) => b.folder.length - a.folder.length)[0]?.project;
}

const sha = (text: string) => createHash("sha256").update(text).digest("hex");

/** Files Tandem's agents left under artifacts/; a first folder named after a project puts them with it. */
async function ownArtifacts(folder: string, projects: Project[], within: string[] = []): Promise<Artifact[]> {
  const found: Artifact[] = [];
  // The folder itself could have been swapped for a link to somewhere else.
  if (!within.length && (await lstat(folder).catch(() => null))?.isSymbolicLink()) return found;
  for (const entry of await readdir(path.join(folder, ...within), { withFileTypes: true }).catch(() => [])) {
    // Links are neither files nor folders here, so none is followed.
    if (entry.name.startsWith(".") || (!within.length && entry.name === "imports")) continue;
    const full = path.join(folder, ...within, entry.name);
    if (entry.isDirectory() && within.length < 2) found.push(...(await ownArtifacts(folder, projects, [...within, entry.name])));
    if (!entry.isFile()) continue;
    // An agent may be at work here: what is gone by now is left out.
    const info = await lstat(full).catch(() => null);
    if (!info) continue;
    const at = Math.round(info.mtimeMs);
    const projectId = projects.find((project) => project.name === within[0])?.id ?? null;
    found.push({ path: full, tool: "tandem", kind: "artifact", title: entry.name, at, messages: 0, source: full, projectId, copied: true });
  }
  return found;
}

const rescanAfter = 30_000;

export function createImports(store: Store, storageRoot: string, roots: Roots) {
  let running = false;
  // What failed to come in is not offered again while this daemon runs.
  const failed = new Set<string>();
  // Looking through every tool's folders is costly, and every project switch asks.
  let recent: { at: number; scans: ReturnType<typeof found> } | undefined;

  const found = async () => {
    const scans = [];
    for (const tool of tools) {
      const result = await scan(tool, roots);
      if (result) scans.push(result);
    }
    return scans;
  };

  const lately = () => {
    if (!recent || Date.now() - recent.at > rescanAfter) {
      recent = { at: Date.now(), scans: found() };
    }
    return recent.scans;
  };

  /** Where Tandem's copy of one item goes: with its project, or with the other artifacts. */
  const copyPath = (item: Item, project: Project | undefined) => {
    const home =
      project && path.basename(project.name) === project.name && !/^\.\.?$/.test(project.name)
        ? path.join(storageRoot, "projects", project.name)
        : path.join(storageRoot, "artifacts");
    const slug = item.title.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 40) || "untitled";
    return path.join(home, "imports", item.tool, `${slug}-${sha(item.path).slice(0, 8)}.md`);
  };

  return {
    /** The dry run: counts, sizes and matched projects. Nothing is written. */
    async found(): Promise<ImportFound[]> {
      const projects = store.projects();
      const known = store.imports();
      return (await found()).map(({ tool, root, items, problems }) => {
        const count = (kind: Item["kind"]) => items.filter((item) => item.kind === kind).length;
        return {
          tool,
          name: toolNames[tool],
          root,
          sessions: count("session"),
          plans: count("plan"),
          artifacts: count("artifact"),
          bytes: items.reduce((sum, item) => sum + item.bytes, 0),
          projects: [...new Set(items.flatMap((item) => projectOf(projects, item.cwd)?.name ?? []))].sort(),
          imported: known.filter((entry) => entry.tool === tool).length,
          problems,
        };
      });
    },

    async artifacts(): Promise<Artifact[]> {
      const listed = store.imports().map((entry): Artifact => ({
        path: entry.copy ?? entry.source,
        tool: entry.tool,
        kind: entry.kind,
        title: entry.title,
        at: entry.at,
        messages: entry.messages,
        source: entry.source,
        projectId: entry.projectId,
        copied: entry.copy !== null,
      }));
      return [...listed, ...(await ownArtifacts(path.join(storageRoot, "artifacts"), store.projects()))].sort((a, b) => b.at - a.at);
    },

    /** How much other tools did in one project's folders that Tandem does not list yet. */
    async discovered(projectId: string): Promise<number> {
      const projects = store.projects();
      const known = store.imports();
      const items = (await lately()).flatMap((each) => each.items);
      return items.filter(
        (item) =>
          projectOf(projects, item.cwd)?.id === projectId &&
          !failed.has(item.path) &&
          // The same place under one of the tool's other folders is the same work.
          !known.some((entry) => entry.tool === item.tool && entry.source.endsWith(path.sep + path.relative(item.root, item.path))),
      ).length;
    },

    async run(choices: Partial<Record<Tool, ImportMode>>, only?: string): Promise<ImportResult> {
      if (running) throw new Error("an import is already running");
      running = true;
      try {
        const result: ImportResult = { imported: 0, unchanged: 0, secrets: [], problems: [] };
        const projects = store.projects();
        const known = new Map(store.imports().map((entry) => [entry.source, entry]));
        const sources = new Map([...known.values()].map((entry) => [entry.hash, entry.source]));
        for (const { tool, items, problems } of await found()) {
          const mode = choices[tool];
          if (mode !== "copy" && mode !== "link") continue;
          result.problems.push(...problems);
          for (const item of items) {
            // For one project, only what is new: linking it must not undo a copy made before.
            if (only !== undefined && (projectOf(projects, item.cwd)?.id !== only || known.has(item.path))) continue;
            try {
              const content = await read(item);
              const hash = sha(content.text);
              const before = known.get(item.path);
              // One conversation can sit in two of a tool's folders. Short ones that only read alike are each kept.
              const twin = sources.get(hash);
              if ((before?.hash === hash && before.mode === mode) || (twin && twin !== item.path && twin.endsWith(path.sep + path.relative(item.root, item.path)))) {
                result.unchanged++;
                continue;
              }
              const project = projectOf(projects, item.cwd);
              // An earlier copy stays known, so that no file is left that nothing points to.
              let copy = before?.copy ?? null;
              if (mode === "copy") {
                copy ??= copyPath(item, project);
                const cwd = item.cwd && scrub(item.cwd).replace(/[\r\n]+/g, " ");
                const about = [`From ${toolNames[tool]}`, new Date(item.at).toISOString().slice(0, 10), cwd].filter(Boolean).join(" · ");
                await mkdir(path.dirname(copy), { recursive: true });
                // Written beside and renamed, so that a copy is whole or not there.
                await writeFile(`${copy}.part`, `# ${item.title}\n\n${about}\n\n${content.text}`);
                await rename(`${copy}.part`, copy);
              }
              store.saveImport({ source: item.path, tool, kind: item.kind, mode, copy, hash, title: item.title, at: item.at, messages: content.messages, projectId: project?.id ?? null });
              sources.set(hash, item.path);
              result.imported++;
              if (content.secrets.length) result.secrets.push({ path: item.path, lines: content.secrets });
            } catch (error) {
              failed.add(item.path);
              result.problems.push(`${item.path} could not be imported: ${(error as Error).message}`);
            }
          }
        }
        return result;
      } finally {
        recent = undefined;
        running = false;
      }
    },
  };
}
