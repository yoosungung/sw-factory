import { describe, expect, it } from "vitest";
import {
  mergeRuntimeBlobs,
  mergeSchedulesById,
  resolveSessionsPersona,
  type ScheduleRow,
} from "../src/lib/runtime-config";

describe("resolveSessionsPersona", () => {
  it("uses users.name for developer lane or unset lane (IC)", () => {
    expect(resolveSessionsPersona("developer", "sw-factory")).toBe("sw-factory");
    expect(resolveSessionsPersona(null, "crewrp")).toBe("crewrp");
    expect(resolveSessionsPersona("  ", "aura")).toBe("aura");
  });

  it("uses staff lane string as persona", () => {
    expect(resolveSessionsPersona("pm", "Alice")).toBe("pm");
    expect(resolveSessionsPersona("qa", "Bob")).toBe("qa");
    expect(resolveSessionsPersona(" km ", "Carol")).toBe("km");
  });
});

describe("mergeRuntimeBlobs", () => {
  it("takes max for capacity knobs and min for intervals", () => {
    const a = {
      pool_size: 4,
      max_active_per_persona: 1,
      max_queue_per_persona: 8,
      debounce_ms: 2000,
      poll_interval_ms: 5000,
      model: "auto",
    };
    const b = {
      pool_size: 12,
      max_active_per_persona: 4,
      max_queue_per_persona: 32,
      debounce_ms: 1000,
      poll_interval_ms: 3000,
      model: "composer",
      cursor_listen: "127.0.0.1:8080",
    };
    const out = mergeRuntimeBlobs(a, b);
    expect(out.pool_size).toBe(12);
    expect(out.max_active_per_persona).toBe(4);
    expect(out.max_queue_per_persona).toBe(32);
    expect(out.debounce_ms).toBe(1000);
    expect(out.poll_interval_ms).toBe(3000);
    expect(out.model).toBe("composer");
    expect(out.cursor_listen).toBe("127.0.0.1:8080");
  });

  it("unions success_checks and deep-merges prompts (last wins keys)", () => {
    const out = mergeRuntimeBlobs(
      {
        success_checks: ["a", "b"],
        prompts: { catch_up: "old", mention: "keep" },
      },
      {
        success_checks: ["b", "c"],
        prompts: { catch_up: "new" },
      },
    );
    expect(out.success_checks).toEqual(["a", "b", "c"]);
    expect(out.prompts).toEqual({ catch_up: "new", mention: "keep" });
  });
});

describe("mergeSchedulesById", () => {
  const base: ScheduleRow = {
    id: "pm-checkpoint",
    cron: "5,20,35,50 * * * *",
    prompt: "checkpoint",
    agents: ["pm"],
    gates: ["flow_active"],
  };

  it("merges same id: agents/gates/success_checks union", () => {
    const a: ScheduleRow = {
      ...base,
      agents: ["pm"],
      gates: ["flow_active"],
      success_checks: ["s1"],
    };
    const b: ScheduleRow = {
      ...base,
      agents: ["pm", "ta"],
      gates: ["in_progress"],
      success_checks: ["s1", "s2"],
    };
    const merged = mergeSchedulesById([a, b]);
    expect(merged.ok).toBe(true);
    if (!merged.ok) return;
    expect(merged.schedules).toHaveLength(1);
    expect(merged.schedules[0]).toEqual({
      id: "pm-checkpoint",
      cron: "5,20,35,50 * * * *",
      prompt: "checkpoint",
      agents: ["pm", "ta"],
      gates: ["flow_active", "in_progress"],
      success_checks: ["s1", "s2"],
    });
  });

  it("keeps distinct ids in first-seen order", () => {
    const merged = mergeSchedulesById([
      { id: "a", cron: "0 * * * *", prompt: "A" },
      { id: "b", cron: "0 1 * * *", prompt: "B" },
      { id: "a", cron: "0 * * * *", prompt: "A", agents: ["pm"] },
    ]);
    expect(merged.ok).toBe(true);
    if (!merged.ok) return;
    expect(merged.schedules.map((s) => s.id)).toEqual(["a", "b"]);
    expect(merged.schedules[0]?.agents).toEqual(["pm"]);
  });

  it("rejects cron or prompt mismatch on same id", () => {
    const cronClash = mergeSchedulesById([
      base,
      { ...base, cron: "0 * * * *" },
    ]);
    expect(cronClash.ok).toBe(false);
    if (cronClash.ok) return;
    expect(cronClash.error).toBe("schedule_conflict");

    const promptClash = mergeSchedulesById([
      base,
      { ...base, prompt: "other" },
    ]);
    expect(promptClash.ok).toBe(false);
    if (promptClash.ok) return;
    expect(promptClash.error).toBe("schedule_conflict");
  });
});
