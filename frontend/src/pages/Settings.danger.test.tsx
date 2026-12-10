import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { User } from "../api";
import { ClientSettingsPage, ProjectSettingsPage } from "./Settings";

vi.mock("../api", () => ({
  client: {
    getClient: vi.fn(async () => ({
      client: {
        id: "c1",
        name: "Acme",
        description: "",
        role: "owner",
        created_at: "2026-01-01T00:00:00.000Z",
      },
    })),
    clientMembers: vi.fn(async () => ({ members: [] })),
    clientEmailDomains: vi.fn(async () => ({ domains: [] })),
    clientAgentSettings: vi.fn(async () => ({ runtime: {}, schedules: [] })),
    project: vi.fn(async () => ({
      project: {
        id: "p1",
        client_id: "c1",
        name: "App",
        description: "",
        role: "owner",
        created_at: "2026-01-01T00:00:00.000Z",
      },
    })),
    projectMembers: vi.fn(async () => ({ members: [] })),
    projectStatuses: vi.fn(async () => ({ statuses: [] })),
  },
}));

const user: User = {
  id: "u1",
  email: "owner@example.com",
  name: "Owner",
  created_at: "2026-01-01T00:00:00.000Z",
  is_admin: false,
};

const chrome = ({ children }: { children: React.ReactNode }) => (
  <div data-testid="chrome">{children}</div>
);

afterEach(() => {
  cleanup();
});

describe("Space/Project Danger zone width", () => {
  it("wraps Space danger in settings-form (720px) with danger-block", async () => {
    const { container } = render(
      <MemoryRouter initialEntries={["/clients/c1/settings/danger"]}>
        <Routes>
          <Route
            path="/clients/:id/settings/*"
            element={<ClientSettingsPage user={user} chrome={chrome} />}
          />
        </Routes>
      </MemoryRouter>,
    );

    await waitFor(() =>
      expect(screen.getByRole("heading", { name: "Danger zone" })).toBeInTheDocument(),
    );

    const block = container.querySelector(".danger-block");
    expect(block).toBeTruthy();
    expect(block?.classList.contains("settings-form")).toBe(true);
  });

  it("wraps Project danger in settings-form (720px) with danger-block", async () => {
    const { container } = render(
      <MemoryRouter initialEntries={["/projects/p1/settings/danger"]}>
        <Routes>
          <Route
            path="/projects/:id/settings/*"
            element={<ProjectSettingsPage user={user} chrome={chrome} />}
          />
        </Routes>
      </MemoryRouter>,
    );

    await waitFor(() =>
      expect(screen.getByRole("heading", { name: "Danger zone" })).toBeInTheDocument(),
    );

    const block = container.querySelector(".danger-block");
    expect(block).toBeTruthy();
    expect(block?.classList.contains("settings-form")).toBe(true);
  });
});
