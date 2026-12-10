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
  function update(index: number, patch: Partial<AgentSchedule>) {
    onChange(value.map((row, i) => (i === index ? { ...row, ...patch } : row)));
  }

  function remove(index: number) {
    onChange(value.filter((_, i) => i !== index));
  }

  function add() {
    onChange([
      ...value,
      { id: "", cron: "0 * * * *", prompt: "", agents: [], gates: [], success_checks: [] },
    ]);
  }

  return (
    <div className="schedules-editor">
      <div className="schedules-editor-head">
        <h2>Schedules</h2>
        <button type="button" className="btn-subtle sm" onClick={add}>
          Add schedule
        </button>
      </div>
      {value.length === 0 && <p className="muted">No schedules.</p>}
      {value.map((row, index) => (
        <fieldset key={index} className="schedule-block">
          <legend>
            #{index + 1}
            {row.id.trim() ? ` · ${row.id.trim()}` : ""}
          </legend>
          <label>
            id
            <input
              value={row.id}
              onChange={(e) => update(index, { id: e.target.value })}
              placeholder="pm-checkpoint"
              required
            />
          </label>
          <label>
            cron
            <input
              value={row.cron}
              onChange={(e) => update(index, { cron: e.target.value })}
              placeholder="m h dom mon dow"
              required
            />
          </label>
          <label>
            agents (comma)
            <input
              value={joinCsv(row.agents)}
              onChange={(e) => update(index, { agents: splitCsv(e.target.value) })}
              placeholder="pm"
            />
          </label>
          <label>
            gates (comma)
            <input
              value={joinCsv(row.gates)}
              onChange={(e) => update(index, { gates: splitCsv(e.target.value) })}
              placeholder="flow_active"
            />
          </label>
          <label>
            prompt
            <textarea
              rows={4}
              value={row.prompt}
              onChange={(e) => update(index, { prompt: e.target.value })}
              required
            />
          </label>
          <label>
            success_checks (one per line)
            <textarea
              rows={3}
              value={joinLines(row.success_checks)}
              onChange={(e) =>
                update(index, { success_checks: splitLines(e.target.value) })
              }
            />
          </label>
          <button type="button" className="btn-subtle sm" onClick={() => remove(index)}>
            Remove
          </button>
        </fieldset>
      ))}
    </div>
  );
}
