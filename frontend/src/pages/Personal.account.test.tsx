import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { User } from "../api";
import { AccountPage, type ChromeFn } from "./Personal";

const updateProfileApi = vi.fn();
const changePasswordApi = vi.fn();
const deleteAccountApi = vi.fn();

vi.mock("../api", () => ({
  client: {
    clients: async () => ({ clients: [] }),
    projects: async () => ({ projects: [] }),
    updateProfile: (...args: unknown[]) => updateProfileApi(...args),
    changePassword: (...args: unknown[]) => changePasswordApi(...args),
    deleteAccount: (...args: unknown[]) => deleteAccountApi(...args),
  },
}));

const user: User = {
  id: "u1",
  email: "dev@example.com",
  name: "Dev",
  created_at: "2026-01-01T00:00:00.000Z",
  is_admin: false,
};

const chrome: ChromeFn = ({ children }) => <div data-testid="chrome">{children}</div>;

function renderPage(onUserUpdate = vi.fn(), onLogout = vi.fn()) {
  return render(
    <MemoryRouter>
      <AccountPage user={user} onLogout={onLogout} onUserUpdate={onUserUpdate} chrome={chrome} />
    </MemoryRouter>,
  );
}

describe("AccountPage", () => {
  afterEach(() => {
    cleanup();
    vi.clearAllMocks();
  });

  beforeEach(() => {
    updateProfileApi.mockResolvedValue({ user: { ...user, name: "Dev Renamed" } });
    changePasswordApi.mockResolvedValue({ ok: true });
    deleteAccountApi.mockResolvedValue({ ok: true });
  });

  it("separates Profile, Security, Sessions, and Danger zone under settings-form", () => {
    const { container } = renderPage();
    expect(screen.getByRole("heading", { level: 1, name: "Account" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { level: 2, name: "Profile" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { level: 2, name: "Security" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { level: 2, name: "Sessions" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { level: 2, name: "Danger zone" })).toBeInTheDocument();
    expect(container.querySelector(".page-scroll .settings-form")).toBeTruthy();
    expect(container.querySelector(".content-panel")).toBeNull();
  });

  it("disables Save profile until name or email is dirty", async () => {
    renderPage();
    const save = screen.getByRole("button", { name: "Save profile" });
    expect(save).toBeDisabled();
    fireEvent.change(screen.getByLabelText("Name"), { target: { value: "Dev Renamed" } });
    expect(save).not.toBeDisabled();
    fireEvent.change(screen.getByLabelText("Name"), { target: { value: "Dev" } });
    expect(save).toBeDisabled();
  });

  it("shows profile success with .ok near the Profile section", async () => {
    const onUserUpdate = vi.fn();
    const { container } = renderPage(onUserUpdate);
    fireEvent.change(screen.getByLabelText("Name"), { target: { value: "Dev Renamed" } });
    fireEvent.click(screen.getByRole("button", { name: "Save profile" }));
    await waitFor(() => expect(updateProfileApi).toHaveBeenCalled());
    const ok = container.querySelector(".settings-form .ok");
    expect(ok?.textContent).toMatch(/Profile saved/i);
    expect(onUserUpdate).toHaveBeenCalled();
  });

  it("requires matching confirm password before calling changePassword", async () => {
    renderPage();
    fireEvent.change(screen.getByLabelText("Current password"), { target: { value: "password123" } });
    fireEvent.change(screen.getByLabelText("New password"), { target: { value: "password456" } });
    fireEvent.change(screen.getByLabelText("Confirm new password"), {
      target: { value: "password999" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Change password" }));
    await waitFor(() => expect(screen.getByText(/match/i)).toBeInTheDocument());
    expect(changePasswordApi).not.toHaveBeenCalled();
  });

  it("clears password fields and shows .ok after successful change", async () => {
    const { container } = renderPage();
    fireEvent.change(screen.getByLabelText("Current password"), { target: { value: "password123" } });
    fireEvent.change(screen.getByLabelText("New password"), { target: { value: "password456" } });
    fireEvent.change(screen.getByLabelText("Confirm new password"), {
      target: { value: "password456" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Change password" }));
    await waitFor(() => expect(changePasswordApi).toHaveBeenCalledWith({
      current_password: "password123",
      new_password: "password456",
    }));
    expect((screen.getByLabelText("Current password") as HTMLInputElement).value).toBe("");
    expect((screen.getByLabelText("New password") as HTMLInputElement).value).toBe("");
    expect((screen.getByLabelText("Confirm new password") as HTMLInputElement).value).toBe("");
    expect(container.querySelector(".settings-form .ok")?.textContent).toMatch(/Password updated/i);
  });

  it("puts Log out under Sessions only", () => {
    renderPage(vi.fn(), vi.fn());
    const sessions = screen.getByRole("heading", { name: "Sessions" }).closest("section");
    expect(sessions).toBeTruthy();
    expect(sessions!.querySelector('button[type="button"]')?.textContent).toMatch(/Log out/i);
  });

  it("requires typed email before Leave account and then logs out", async () => {
    const onLogout = vi.fn();
    renderPage(vi.fn(), onLogout);
    const leave = screen.getByRole("button", { name: "Leave account" });
    expect(leave).toBeDisabled();
    fireEvent.change(screen.getByLabelText("Confirm email"), {
      target: { value: "dev@example.com" },
    });
    expect(leave).not.toBeDisabled();
    fireEvent.click(leave);
    await waitFor(() => expect(deleteAccountApi).toHaveBeenCalled());
    expect(onLogout).toHaveBeenCalled();
  });
});
