import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Ticket, User } from "../api";
import { ProjectWorkspace } from "./ProjectWorkspace";

const statuses = [
  { key: "backlog", label: "Backlog", category: "backlog" as const, sort_order: 0 },
  { key: "in_progress", label: "In progress", category: "active" as const, sort_order: 1 },
  { key: "done", label: "Done", category: "done" as const, sort_order: 2 },
];

function ticket(partial: Partial<Ticket> & Pick<Ticket, "id" | "title" | "status">): Ticket {
  return {
    project_id: "p1",
    description: "",
    type: "task",
    priority: "medium",
    sort_order: 0,
    milestone_id: null,
    assignee_id: null,
    due_at: null,
    date_from: null,
    date_to: null,
    version: 1,
    created_by: "u1",
    created_at: "2026-10-01T00:00:00.000Z",
    updated_at: "2026-10-01T00:00:00.000Z",
    ...partial,
  };
}

const boardTicket = ticket({ id: "t-board", title: "Board card", status: "in_progress" });

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((res) => {
    resolve = res;
  });
  return { promise, resolve };
}

const kanbanPayload = {
  statuses,
  columns: {
    backlog: [],
    in_progress: [boardTicket],
    done: [],
  },
};

const kanbanMock = vi.fn(async () => kanbanPayload);
const ticketsMock = vi.fn(async () => ({ tickets: [], next_cursor: null }));

vi.mock("../api", () => ({
  client: {
    project: () =>
      Promise.resolve({
        project: {
          id: "p1",
          client_id: "c1",
          name: "Proj",
          description: "",
          created_by: "u1",
          created_at: "2026-01-01T00:00:00.000Z",
          role: "owner",
        },
      }),
    kanban: (...args: unknown[]) => kanbanMock(...args),
    tickets: (...args: unknown[]) => ticketsMock(...args),
    projectMembers: () => Promise.resolve({ members: [] }),
    getClient: () =>
      Promise.resolve({
        client: {
          id: "c1",
          name: "Space",
          description: "",
          created_by: "u1",
          created_at: "2026-01-01T00:00:00.000Z",
          role: "owner",
        },
      }),
    getTicket: vi.fn(async () => ({ ticket: boardTicket })),
    projectStatuses: vi.fn(async () => ({ statuses })),
    comments: vi.fn(async () => ({ comments: [] })),
    listFiles: vi.fn(async () => ({ files: [] })),
    ticketActivities: vi.fn(async () => ({ activities: [] })),
    ticketDependencies: vi.fn(async () => ({
      blocker_ids: [],
      blockers: [],
      blocking: [],
    })),
  },
}));

vi.mock("../hooks/useSession", () => ({
  useClients: () => ({ clients: [], reload: vi.fn() }),
  useAllProjects: () => [],
}));

vi.mock("../components/chrome/AppChrome", () => ({
  AppChrome: ({ children }: { children: React.ReactNode }) => <div className="main">{children}</div>,
}));

const user: User = {
  id: "u1",
  email: "dev@localhost",
  name: "Dev",
  created_at: "2026-01-01T00:00:00.000Z",
  is_admin: false,
};

afterEach(() => {
  cleanup();
  kanbanMock.mockReset();
  kanbanMock.mockImplementation(async () => kanbanPayload);
  ticketsMock.mockReset();
  ticketsMock.mockImplementation(async () => ({ tickets: [], next_cursor: null }));
});

async function renderBoard() {
  render(
    <MemoryRouter initialEntries={["/projects/p1?view=board"]}>
      <Routes>
        <Route
          path="/projects/:id"
          element={<ProjectWorkspace user={user} onLogout={() => undefined} />}
        />
      </Routes>
    </MemoryRouter>,
  );
  await waitFor(() => expect(screen.getByText("Board card")).toBeInTheDocument());
}

describe("ProjectWorkspace outside-close stays closed", () => {
  it("does not reopen inspector when an in-flight refresh resolves after close", async () => {
    await renderBoard();

    const pending = deferred<typeof kanbanPayload>();
    kanbanMock.mockImplementationOnce(async () => pending.promise);

    fireEvent.click(screen.getByText("Board card"));
    await waitFor(() => expect(screen.getByRole("dialog")).toBeInTheDocument());
    expect(screen.getByRole("dialog").textContent).toContain("Board card");

    fireEvent.mouseDown(screen.getByRole("heading", { name: "Board" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());

    pending.resolve(kanbanPayload);
    await waitFor(() => expect(kanbanMock.mock.calls.length).toBeGreaterThanOrEqual(2));
    // Give React a turn to apply stale setSelected if the race still exists.
    await new Promise((r) => setTimeout(r, 30));
    expect(screen.queryByRole("dialog")).toBeNull();
  });
});
