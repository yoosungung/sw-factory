import { useEffect, useState } from "react";
import type { AgentSchedule } from "../api";

function splitCsv(raw: string): string[] | undefined {
  const parts = raw
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  return parts.length ? parts : undefined;
}

function joinCsv(parts?: string[]): string {
  return (parts ?? []).join(", ");
}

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

type Props = {
  value: AgentSchedule[];
  onChange: (next: AgentSchedule[]) => void;
};

export function SchedulesEditor({ value, onChange }: Props) {
  const [selected, setSelected] = useState<number | null>(value.length ? 0 : null);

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
              <label>
                agents (comma)
                <input
                  value={joinCsv(row.agents)}
                  onChange={(e) => update({ agents: splitCsv(e.target.value) })}
                  placeholder="pm"
                />
              </label>
              <label>
                gates (comma)
                <input
                  value={joinCsv(row.gates)}
                  onChange={(e) => update({ gates: splitCsv(e.target.value) })}
                  placeholder="flow_active"
                />
              </label>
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
