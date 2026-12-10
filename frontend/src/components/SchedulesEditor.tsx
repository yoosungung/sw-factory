import { useEffect, useState } from "react";
import type { AgentSchedule } from "../api";

function splitLines(raw: string): string[] | undefined {
  const parts = raw
    .split("\n")
    .map((s) => s.trim())
    .filter(Boolean);
  return parts.length ? parts : undefined;
}

function joinLines(parts?: string[]): string {
  return (parts ?? []).join("\n");
}

function emptySchedule(): AgentSchedule {
  return {
    id: "",
    cron: "0 * * * *",
    prompt: "",
    agents: [],
    gates: [],
    success_checks: [],
  };
}

/** Gateway-supported schedule gates (AND). Empty = always fire. */
const GATE_OPTIONS: Array<{ id: string; label: string; hint: string }> = [
  {
    id: "flow_active",
    label: "flow_active",
    hint: "In Progress / Review / Deploy / QA 등 활성 플로우가 있을 때만",
  },
  {
    id: "in_progress",
    label: "in_progress",
    hint: "In Progress 티켓이 있을 때만",
  },
];
const KNOWN_GATES = new Set(GATE_OPTIONS.map((g) => g.id));

export type ScheduleAgentOption = {
  /** Value stored in schedule.agents[] — gateway matches agent name */
  id: string;
  label: string;
  hint?: string;
};

export function validateSchedules(schedules: AgentSchedule[]): string | null {
  for (let i = 0; i < schedules.length; i++) {
    const s = schedules[i]!;
    const n = i + 1;
    if (!s.id.trim()) return `Schedule #${n}: id required`;
    if (!s.cron.trim()) return `Schedule #${n}: cron required`;
    if (s.cron.trim().split(/\s+/).length !== 5) {
      return `Schedule #${n}: cron must have 5 fields (m h dom mon dow)`;
    }
    if (!s.prompt.trim()) return `Schedule #${n}: prompt required`;
  }
  const ids = schedules.map((s) => s.id.trim());
  if (new Set(ids).size !== ids.length) return "Schedule ids must be unique";
  return null;
}

export function normalizeSchedules(schedules: AgentSchedule[]): AgentSchedule[] {
  return schedules.map((s) => ({
    id: s.id.trim(),
    cron: s.cron.trim(),
    prompt: s.prompt.trim(),
    agents: s.agents?.map((a) => a.trim()).filter(Boolean),
    gates: s.gates?.map((g) => g.trim()).filter(Boolean),
    success_checks: s.success_checks?.map((c) => c.trim()).filter(Boolean),
  }));
}

function toggleList(
  prev: string[] | undefined,
  id: string,
  checked: boolean,
  knownIds: Set<string>,
  knownOrder: string[],
): string[] | undefined {
  const current = prev ?? [];
  const unknown = current.filter((x) => !knownIds.has(x));
  const nextKnown = knownOrder.filter((kid) =>
    kid === id ? checked : current.includes(kid),
  );
  const next = [...nextKnown, ...unknown];
  return next.length ? next : undefined;
}

type Props = {
  value: AgentSchedule[];
  onChange: (next: AgentSchedule[]) => void;
  /** Space sessions agents (name = schedule.agents value). */
  agentOptions?: ScheduleAgentOption[];
};

export function SchedulesEditor({ value, onChange, agentOptions = [] }: Props) {
  const [selected, setSelected] = useState<number | null>(value.length ? 0 : null);
  const knownAgentIds = new Set(agentOptions.map((a) => a.id));
  const agentOrder = agentOptions.map((a) => a.id);

  useEffect(() => {
    if (value.length === 0) {
      setSelected(null);
      return;
    }
    if (selected === null || selected >= value.length) {
      setSelected(0);
    }
  }, [value.length, selected]);

  const index = selected !== null && selected < value.length ? selected : null;
  const row = index !== null ? value[index] : null;

  function update(patch: Partial<AgentSchedule>) {
    if (index === null) return;
    onChange(value.map((r, i) => (i === index ? { ...r, ...patch } : r)));
  }

  function add() {
    const next = [...value, emptySchedule()];
    onChange(next);
    setSelected(next.length - 1);
  }

  function remove() {
    if (index === null) return;
    const next = value.filter((_, i) => i !== index);
    onChange(next);
    if (next.length === 0) setSelected(null);
    else setSelected(Math.min(index, next.length - 1));
  }

  return (
    <div className="schedules-editor">
      <div className="schedules-editor-head">
        <h2>Schedules</h2>
        <button type="button" className="btn-subtle sm" onClick={add}>
          Add
        </button>
      </div>

      <div className="schedules-split">
        <div className="schedule-list" role="listbox" aria-label="Schedules">
          {value.length === 0 && <p className="muted pad">No schedules yet.</p>}
          {value.map((item, i) => {
            const title = item.id.trim() || "Untitled";
            const agents = (item.agents ?? []).join(", ");
            return (
              <button
                key={i}
                type="button"
                role="option"
                aria-selected={i === index}
                className={`schedule-list-item${i === index ? " is-selected" : ""}`}
                onClick={() => setSelected(i)}
              >
                <span className="schedule-list-id">{title}</span>
                <span className="schedule-list-meta muted">
                  {item.cron.trim() || "—"}
                  {agents ? ` · ${agents}` : ""}
                </span>
              </button>
            );
          })}
        </div>

        <div className="schedule-detail">
          {row && index !== null ? (
            <>
              <div className="schedule-detail-head">
                <h3>{row.id.trim() || "New schedule"}</h3>
                <button type="button" className="btn-subtle sm" onClick={remove}>
                  Delete
                </button>
              </div>
              <label>
                id
                <input
                  value={row.id}
                  onChange={(e) => update({ id: e.target.value })}
                  placeholder="pm-checkpoint"
                  required
                />
              </label>
              <label>
                cron
                <input
                  value={row.cron}
                  onChange={(e) => update({ cron: e.target.value })}
                  placeholder="m h dom mon dow"
                  required
                />
              </label>
              <fieldset className="schedule-checks">
                <legend>agents</legend>
                <p className="muted">
                  선택된 sessions만 wake합니다. 비우면 Space sessions 전원.
                </p>
                {agentOptions.length === 0 ? (
                  <p className="muted">Space People에 sessions agent가 없습니다.</p>
                ) : (
                  agentOptions.map((opt) => {
                    const checked = (row.agents ?? []).includes(opt.id);
                    return (
                      <label key={opt.id} className="schedule-check-option">
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={(e) =>
                            update({
                              agents: toggleList(
                                row.agents,
                                opt.id,
                                e.target.checked,
                                knownAgentIds,
                                agentOrder,
                              ),
                            })
                          }
                        />
                        <span>
                          <strong>{opt.label}</strong>
                          {opt.hint ? (
                            <span className="muted"> — {opt.hint}</span>
                          ) : null}
                        </span>
                      </label>
                    );
                  })
                )}
                {(row.agents ?? []).some((a) => !knownAgentIds.has(a)) && (
                  <p className="muted">
                    Unknown agents kept:{" "}
                    {(row.agents ?? []).filter((a) => !knownAgentIds.has(a)).join(", ")}
                  </p>
                )}
              </fieldset>
              <fieldset className="schedule-checks">
                <legend>gates</legend>
                <p className="muted">
                  선택 항목을 모두 만족할 때만 발사합니다. 비우면 항상 발사.
                </p>
                {GATE_OPTIONS.map((opt) => {
                  const checked = (row.gates ?? []).includes(opt.id);
                  return (
                    <label key={opt.id} className="schedule-check-option">
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={(e) =>
                          update({
                            gates: toggleList(
                              row.gates,
                              opt.id,
                              e.target.checked,
                              KNOWN_GATES,
                              GATE_OPTIONS.map((o) => o.id),
                            ),
                          })
                        }
                      />
                      <span>
                        <strong>{opt.label}</strong>
                        <span className="muted"> — {opt.hint}</span>
                      </span>
                    </label>
                  );
                })}
                {(row.gates ?? []).some((g) => !KNOWN_GATES.has(g)) && (
                  <p className="muted">
                    Unknown gates kept:{" "}
                    {(row.gates ?? []).filter((g) => !KNOWN_GATES.has(g)).join(", ")}
                  </p>
                )}
              </fieldset>
              <label>
                prompt
                <textarea
                  rows={6}
                  value={row.prompt}
                  onChange={(e) => update({ prompt: e.target.value })}
                  required
                />
              </label>
              <label>
                success_checks (one per line)
                <textarea
                  rows={4}
                  value={joinLines(row.success_checks)}
                  onChange={(e) => update({ success_checks: splitLines(e.target.value) })}
                />
              </label>
            </>
          ) : (
            <p className="muted pad">Select a schedule or add one.</p>
          )}
        </div>
      </div>
    </div>
  );
}
