import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import {
  normalizeSchedules,
  SchedulesEditor,
  validateSchedules,
} from "./SchedulesEditor";

afterEach(() => cleanup());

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

describe("SchedulesEditor agents/gates layout", () => {
  it("agents are name-only checks; gates show name+desc on one line each", () => {
    const rows = [
      {
        id: "pm-check",
        cron: "0 * * * *",
        prompt: "hi",
        agents: [] as string[],
        gates: [] as string[],
      },
    ];
    let current = rows;
    const opts = [
      { id: "pm", label: "pm", hint: "lane pm" },
      { id: "km", label: "km", hint: "lane km" },
    ];
    const { rerender } = render(
      <SchedulesEditor
        value={current}
        onChange={(next) => {
          current = next;
        }}
        agentOptions={opts}
      />,
    );

    expect(screen.getByText(/lane pm/i)).toBeTruthy();
    expect(screen.getByText(/활성 플로우/)).toBeTruthy();
    expect(screen.getByText(/In Progress 티켓/)).toBeTruthy();

    fireEvent.click(screen.getByRole("checkbox", { name: /pm/i }));
    rerender(
      <SchedulesEditor
        value={current}
        onChange={(next) => {
          current = next;
        }}
        agentOptions={opts}
      />,
    );
    expect(current[0]?.agents).toEqual(["pm"]);

    fireEvent.click(screen.getByRole("checkbox", { name: /flow_active/i }));
    rerender(
      <SchedulesEditor
        value={current}
        onChange={(next) => {
          current = next;
        }}
        agentOptions={opts}
      />,
    );
    expect(current[0]?.gates).toEqual(["flow_active"]);
  });
});
