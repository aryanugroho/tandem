import type { Project, Rule } from "@tandem/store";
import { Globe, Lock } from "@wonderblok/icons/react";
import { useCallback, useEffect, useState } from "react";
import type { Client } from "./api.ts";
import { clock } from "./view.ts";

const alwaysAsks = [
  "Writes outside the project",
  "Commands that use the network",
  "git push and history rewrites",
  "rm and other deleting commands",
  "sudo, sh, xargs and other wrappers",
];

const day = (at: number) => new Date(at).toLocaleDateString("en-GB", { day: "numeric", month: "short" });

type Props = { client: Client; projects: Project[]; onError(cause: unknown): void; onBack(): void };

export function Rules({ client, projects, onError, onBack }: Props) {
  const [rules, setRules] = useState<Rule[] | null>(null);
  const [projectId, setProjectId] = useState<string | null>(null);
  const load = useCallback(() => client.rules().then(setRules, onError), [client, onError]);
  useEffect(() => void load(), [load]);
  const shown = rules?.filter((rule) => projectId === null || rule.projectId === projectId) ?? [];
  const tab = (id: string | null, label: string) => (
    <button
      key={label}
      type="button"
      aria-pressed={projectId === id}
      onClick={() => setProjectId(id)}
      className={`h-[26px] rounded-radius-md px-space-3 ${projectId === id ? "bg-surface font-semibold" : "text-ink-2"}`}
    >
      {label}
    </button>
  );
  return (
    <div className="flex-1 overflow-y-auto px-space-6 pb-space-7">
      <div className="mx-auto flex max-w-[680px] flex-col gap-space-4">
        <div className="flex flex-col gap-space-1">
          <button type="button" onClick={onBack} className="self-start text-ui-meta text-accent">
            Permissions and quota
          </button>
          <h2 className="text-ui-heading">Saved rules</h2>
          <p className="text-ink-2">What you allowed for good, so agents stop asking. Revoke one and it asks again next time.</p>
        </div>
        <div className="flex flex-wrap gap-space-1 self-start rounded-radius-ml bg-bg p-space-1">
          {tab(null, "All projects")}
          {projects.map((project) => tab(project.id, project.name))}
        </div>

        <h3 className="text-ui-label text-ink-2">Commands · allow this exact command</h3>
        {rules && shown.length === 0 && (
          <p className="rounded-radius-ml border border-line p-space-3 text-ink-2">
            No saved commands. After you allow one once, choose "Always allow" on its line in the chat.
          </p>
        )}
        {shown.length > 0 && (
          <table className="w-full rounded-radius-ml border border-line text-left">
            <thead className="text-ui-label text-ink-2">
              <tr>
                <th className="p-space-2">Rule</th>
                <th className="p-space-2">Where</th>
                <th className="p-space-2">Last used</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {shown.map((rule) => (
                <tr key={rule.id} className="border-t border-line">
                  <td className="p-space-2">
                    <code className="selectable font-mono text-ui-code break-all">{rule.argv.join(" ")}</code>
                    <p className="text-ui-meta text-ink-2">
                      Saved from {rule.origin} · {day(rule.createdAt)}
                    </p>
                    {rule.stale && <p className="text-ui-meta text-warn">Asks once more: files changed since you allowed it.</p>}
                  </td>
                  <td className="p-space-2">{rule.project}</td>
                  <td className="p-space-2 text-ui-meta text-ink-2">
                    {rule.usedAt ? `${rule.uses} ${rule.uses === 1 ? "time" : "times"} · ${day(rule.usedAt)} ${clock(rule.usedAt)}` : "Not yet"}
                  </td>
                  <td className="p-space-2 text-right">
                    <button type="button" onClick={() => void client.revokeRule(rule.id).then(load, onError)} className="h-[26px] px-space-2">
                      Revoke
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        <p className="text-ui-meta text-ink-2">Only the exact words match. After files change, a saved command asks once more.</p>

        <h3 className="text-ui-label text-ink-2">Network hosts</h3>
        <p className="flex items-center gap-space-2 rounded-radius-ml border border-line p-space-3 text-ink-2">
          <Globe size={16} aria-hidden="true" />
          No saved hosts. A command that needs the network asks every time.
        </p>

        <h3 className="text-ui-label text-ink-2">Always asks, whatever the rules</h3>
        <ul className="flex flex-wrap gap-space-2">
          {alwaysAsks.map((label) => (
            <li key={label} className="flex items-center gap-space-1 rounded-radius-full bg-bg px-space-3 py-space-1 text-ui-meta">
              <Lock size={12} aria-hidden="true" />
              {label}
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}
