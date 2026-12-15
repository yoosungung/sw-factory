import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { User } from "../api";
import { AdminPage } from "./Admin";

const adminUsersApi = vi.fn();

vi.mock("../api", () => ({
  client: {
    adminUsers: () => adminUsersApi(),
    createAdminUser: vi.fn(),
    patchAdminUser: vi.fn(),
    deleteAdminUser: vi.fn(),
    rotateAgentBotPassword: vi.fn(),
  },
}));

const admin: User = {
  id: "u-admin",
  email: "admin@localhost",
  name: "Admin",
  created_at: "2026-01-01T00:00:00.000Z",
  is_admin: true,
  account_kind: "human",
};

const member: User = {
  id: "u-member",
  email: "member@example.com",
  name: "Member",
  created_at: "2026-02-01T00:00:00.000Z",
  is_admin: false,
  account_kind: "human",
};

afterEach(() => {
  cleanup();
});

describe("AdminPage scrollport", () => {
  it("keeps title and Create agent/rotate in the header; table scrolls in .page-scroll", async () => {
    adminUsersApi.mockResolvedValue({ users: [admin, member] });
    const { container } = render(
      <MemoryRouter>
        <AdminPage user={admin} chrome={({ children }) => <div className="main">{children}</div>} />
      </MemoryRouter>,
    );

    await waitFor(() => expect(screen.getByText(member.email)).toBeInTheDocument());

    const header = container.querySelector(".page-header");
    expect(header).toBeTruthy();
    expect(header?.querySelector("h1")?.textContent).toBe("Admin");
    expect(screen.queryByRole("button", { name: "Create space" })).toBeNull();
    expect(screen.getByRole("button", { name: "Create agent" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Rotate bot password" })).toBeTruthy();
    expect(header?.contains(screen.getByRole("button", { name: "Create agent" }))).toBe(true);
    expect(header?.contains(screen.getByRole("button", { name: "Rotate bot password" }))).toBe(
      true,
    );

    const scroll = container.querySelector(".page-scroll");
    expect(scroll).toBeTruthy();
    expect(scroll?.querySelector(".content-panel.tableish")).toBeTruthy();
    expect(header?.querySelector(".content-panel.tableish")).toBeNull();
    expect(scroll?.textContent).toContain(member.email);
  });
});
