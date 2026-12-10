import { describe, expect, it } from "vitest";
import { normalizeSchedules, validateSchedules } from "./SchedulesEditor";

describe("SchedulesEditor helpers", () => {
  it("rejects bad cron field count", () => {
    expect(
      validateSchedules([{ id: "a", cron: "0 * * *", prompt: "x" }]),
    ).toMatch(/5 fields/);
  });

  it("rejects duplicate ids", () => {
    expect(
      validateSchedules([
        { id: "a", cron: "0 * * * *", prompt: "x" },
        { id: "a", cron: "1 * * * *", prompt: "y" },
      ]),
    ).toMatch(/unique/);
  });

  it("normalizes whitespace", () => {
    expect(
      normalizeSchedules([
        {
          id: "  pm-check ",
          cron: " 0 * * * * ",
          prompt: " hi ",
          agents: [" pm ", ""],
          gates: [" flow_active "],
          success_checks: [" one ", ""],
        },
      ]),
    ).toEqual([
      {
        id: "pm-check",
        cron: "0 * * * *",
        prompt: "hi",
        agents: ["pm"],
        gates: ["flow_active"],
        success_checks: ["one"],
      },
    ]);
  });
});
