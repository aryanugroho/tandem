import { listMemory, type Store } from "@tandem/store";
import { findInFiles, redact } from "@tandem/tools";
import type { SearchResults } from "@tandem/core";

const perGroup = 8;
/** How long reading files may take before the search answers with what it has. */
const fileTime = 1_500;

type Options = { store: Store; storageRoot: string; denied: string[]; query: string; projectId: string | undefined; signal: AbortSignal; time?: number };

/** Everything the search box finds. An empty query lists what was worked on last, to jump to. */
export async function search({ store, storageRoot, denied, query, projectId, signal, time = fileTime }: Options): Promise<SearchResults> {
  const projects = store.projects().filter((project) => projectId === undefined || project.id === projectId);
  const { chats, threads } = store.find(query, projectId, query ? perGroup : 30);
  const results: SearchResults = { chats, threads, files: [], memory: [] };
  // One letter is in nearly every file.
  if (query.length < 2) return results;
  const needle = query.toLowerCase();
  results.memory = projects
    .flatMap((project) => listMemory(storageRoot, project.name).map((entry) => ({ ...entry, projectId: project.id })))
    .filter((entry) => entry.text.toLowerCase().includes(needle))
    .slice(0, perGroup)
    .map(({ projectId: id, text, at }) => ({ projectId: id, text: redact(text).slice(0, 160), at }));
  const enough = AbortSignal.any([signal, AbortSignal.timeout(time)]);
  for (const project of projects) {
    for (const folder of project.folders) {
      const found = await findInFiles(folder.path, query, { denied, limit: perGroup - results.files.length, signal: enough }).catch(() => []);
      results.files.push(...found.map((file) => ({ ...file, projectId: project.id, root: folder.path })));
    }
  }
  return results;
}
