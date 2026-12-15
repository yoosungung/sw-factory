import { useEffect, useState } from "react";
import { Navigate } from "react-router-dom";
import { client, type User } from "../api";
import { initials } from "../components/issue/IssuePanel";

export function AdminPage({
  user,
  chrome,
}: {
  user: User;
  chrome: (opts: { children: React.ReactNode }) => React.ReactNode;
}) {
  const [users, setUsers] = useState<User[]>([]);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  const [agentName, setAgentName] = useState("");
  const [agentEmail, setAgentEmail] = useState("");

  const [rotatePassword, setRotatePassword] = useState("");
  const [revealedPassword, setRevealedPassword] = useState<string | null>(null);
  const [rotateUpdated, setRotateUpdated] = useState<number | null>(null);

  const [editingId, setEditingId] = useState<string | null>(null);
  const [editName, setEditName] = useState("");
  const [editEmail, setEditEmail] = useState("");

  async function reload() {
    const r = await client.adminUsers();
    setUsers(r.users);
  }

  useEffect(() => {
    void reload().catch((e) => setError(e instanceof Error ? e.message : "error"));
  }, []);

  if (!user.is_admin) return <Navigate to="/" replace />;

  function startEdit(u: User) {
    setEditingId(u.id);
    setEditName(u.name);
    setEditEmail(u.email);
    setError("");
  }

  return chrome({
    children: (
      <>
        <div className="page-header">
          <div className="breadcrumb">
            <span>Admin</span>
          </div>
          <div className="page-title-row">
            <h1>Admin</h1>
          </div>
          {error && <p className="error">{error}</p>}
          {revealedPassword && (
            <p className="ok" role="status">
              Bot password updated for {rotateUpdated ?? 0} agent(s). Copy now
              (shown once), then set gateway/Worker{" "}
              <code>PERSONA_PASSWORD</code>:{" "}
              <code aria-label="Revealed bot password">{revealedPassword}</code>
            </p>
          )}
          <form
            className="toolbar"
            onSubmit={(e) => {
              e.preventDefault();
              const name = agentName.trim();
              const email = agentEmail.trim();
              if (!name || !email) return;
              setBusy(true);
              setError("");
              void client
                .createAdminUser({
                  name,
                  email,
                  account_kind: "agent",
                })
                .then(() => {
                  setAgentName("");
                  setAgentEmail("");
                  return reload();
                })
                .catch((err) => setError(err instanceof Error ? err.message : "error"))
                .finally(() => setBusy(false));
            }}
          >
            <input
              aria-label="Agent name"
              placeholder="Agent name"
              value={agentName}
              onChange={(e) => setAgentName(e.target.value)}
              required
            />
            <input
              aria-label="Agent email"
              type="email"
              placeholder="Agent email"
              value={agentEmail}
              onChange={(e) => setAgentEmail(e.target.value)}
              required
            />
            <button className="btn-primary" type="submit" disabled={busy}>
              Create agent
            </button>
          </form>
          <form
            className="toolbar"
            onSubmit={(e) => {
              e.preventDefault();
              if (rotatePassword.length < 8) {
                setError("Bot password must be at least 8 characters");
                return;
              }
              setBusy(true);
              setError("");
              setRevealedPassword(null);
              setRotateUpdated(null);
              void client
                .rotateAgentBotPassword({ new_password: rotatePassword })
                .then((r) => {
                  setRevealedPassword(r.password);
                  setRotateUpdated(r.updated);
                  setRotatePassword("");
                })
                .catch((err) => setError(err instanceof Error ? err.message : "error"))
                .finally(() => setBusy(false));
            }}
          >
            <input
              aria-label="New bot password"
              type="password"
              placeholder="New shared bot password (≥8)"
              value={rotatePassword}
              onChange={(e) => setRotatePassword(e.target.value)}
              minLength={8}
              required
              autoComplete="new-password"
            />
            <button className="btn-primary" type="submit" disabled={busy}>
              Rotate bot password
            </button>
          </form>
        </div>
        <div className="page-scroll">
          <div className="content-panel tableish cols-5">
            <div className="list-row head">
              <span>Name</span>
              <span>Email</span>
              <span>Kind</span>
              <span>Admin</span>
              <span>Actions</span>
            </div>
            {users.map((u) => {
              const isAgent = u.account_kind === "agent";
              if (editingId === u.id && isAgent) {
                return (
                  <form
                    key={u.id}
                    className="list-row"
                    onSubmit={(e) => {
                      e.preventDefault();
                      const name = editName.trim();
                      const email = editEmail.trim();
                      if (!name || !email) return;
                      setBusy(true);
                      void client
                        .patchAdminUser(u.id, { name, email })
                        .then(() => {
                          setEditingId(null);
                          return reload();
                        })
                        .catch((err) => setError(err instanceof Error ? err.message : "error"))
                        .finally(() => setBusy(false));
                    }}
                  >
                    <span>
                      <input
                        aria-label="Edit agent name"
                        value={editName}
                        onChange={(e) => setEditName(e.target.value)}
                        required
                      />
                    </span>
                    <span>
                      <input
                        aria-label="Edit agent email"
                        type="email"
                        value={editEmail}
                        onChange={(e) => setEditEmail(e.target.value)}
                        required
                      />
                    </span>
                    <span className="muted">agent</span>
                    <span className="muted">—</span>
                    <span className="row-gap">
                      <button className="btn-primary" type="submit" disabled={busy}>
                        Save
                      </button>
                      <button
                        type="button"
                        className="btn-ghost"
                        onClick={() => setEditingId(null)}
                      >
                        Cancel
                      </button>
                    </span>
                  </form>
                );
              }
              return (
                <div key={u.id} className="list-row">
                  <span className="name-cell">
                    <span className="avatar sm">{initials(u.name)}</span>
                    {u.name}
                    {u.id === user.id ? " (you)" : ""}
                  </span>
                  <span className="muted">{u.email}</span>
                  <span className="muted">{isAgent ? "agent" : "human"}</span>
                  <span>
                    <label className="row-gap">
                      <input
                        type="checkbox"
                        checked={u.is_admin}
                        onChange={(e) => {
                          const next = e.target.checked;
                          void client
                            .patchAdminUser(u.id, { is_admin: next })
                            .then(() => reload())
                            .catch((err) =>
                              setError(err instanceof Error ? err.message : "error"),
                            );
                        }}
                      />
                      admin
                    </label>
                  </span>
                  <span className="row-gap">
                    <span className="muted">{u.created_at.slice(0, 10)}</span>
                    <button
                      type="button"
                      className="btn-ghost"
                      onClick={() => {
                        void client
                          .patchAdminUser(u.id, {
                            account_kind: isAgent ? "human" : "agent",
                          })
                          .then(() => reload())
                          .catch((err) =>
                            setError(err instanceof Error ? err.message : "error"),
                          );
                      }}
                    >
                      {isAgent ? "Make human" : "Make agent"}
                    </button>
                    {isAgent && (
                      <>
                        <button type="button" className="btn-ghost" onClick={() => startEdit(u)}>
                          Edit
                        </button>
                        <button
                          type="button"
                          className="btn-ghost"
                          onClick={() => {
                            if (!confirm(`Delete agent ${u.name}?`)) return;
                            void client
                              .deleteAdminUser(u.id)
                              .then(() => reload())
                              .catch((err) =>
                                setError(err instanceof Error ? err.message : "error"),
                              );
                          }}
                        >
                          Delete
                        </button>
                      </>
                    )}
                  </span>
                </div>
              );
            })}
          </div>
        </div>
      </>
    ),
  });
}
