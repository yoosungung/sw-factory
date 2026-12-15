import { useEffect, useState } from "react";
import { Navigate, useNavigate } from "react-router-dom";
import { client, type User } from "../api";
import { initials } from "../components/issue/IssuePanel";

export function AdminPage({
  user,
  chrome,
}: {
  user: User;
  chrome: (opts: { children: React.ReactNode }) => React.ReactNode;
}) {
  const navigate = useNavigate();
  const [users, setUsers] = useState<User[]>([]);
  const [error, setError] = useState("");
  const [spaceName, setSpaceName] = useState("");
  const [busy, setBusy] = useState(false);

  const [agentName, setAgentName] = useState("");
  const [agentEmail, setAgentEmail] = useState("");
  const [agentPassword, setAgentPassword] = useState("");

  const [editingId, setEditingId] = useState<string | null>(null);
  const [editName, setEditName] = useState("");
  const [editEmail, setEditEmail] = useState("");
  const [editPassword, setEditPassword] = useState("");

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
    setEditPassword("");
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
          <form
            className="toolbar"
            onSubmit={(e) => {
              e.preventDefault();
              const name = spaceName.trim();
              if (!name) return;
              setBusy(true);
              void client
                .createClient({ name })
                .then((r) => navigate(`/clients/${r.client.id}`))
                .catch((err) => {
                  setError(err instanceof Error ? err.message : "error");
                  setBusy(false);
                });
            }}
          >
            <input
              aria-label="New space name"
              placeholder="New space name"
              value={spaceName}
              onChange={(e) => setSpaceName(e.target.value)}
              required
            />
            <button className="btn-primary" type="submit" disabled={busy}>
              Create space
            </button>
          </form>
          <form
            className="toolbar"
            onSubmit={(e) => {
              e.preventDefault();
              const name = agentName.trim();
              const email = agentEmail.trim();
              if (!name || !email || agentPassword.length < 8) return;
              setBusy(true);
              void client
                .createAdminUser({
                  name,
                  email,
                  password: agentPassword,
                  account_kind: "agent",
                })
                .then(() => {
                  setAgentName("");
                  setAgentEmail("");
                  setAgentPassword("");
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
            <input
              aria-label="Agent password"
              type="password"
              placeholder="Password (≥8)"
              value={agentPassword}
              onChange={(e) => setAgentPassword(e.target.value)}
              minLength={8}
              required
            />
            <button className="btn-primary" type="submit" disabled={busy}>
              Create agent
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
                      const body: {
                        name: string;
                        email: string;
                        password?: string;
                      } = { name, email };
                      if (editPassword.length > 0) {
                        if (editPassword.length < 8) {
                          setError("Password must be at least 8 characters");
                          return;
                        }
                        body.password = editPassword;
                      }
                      setBusy(true);
                      void client
                        .patchAdminUser(u.id, body)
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
                    <span>
                      <input
                        aria-label="Edit agent password"
                        type="password"
                        placeholder="New password (optional)"
                        value={editPassword}
                        onChange={(e) => setEditPassword(e.target.value)}
                        minLength={8}
                      />
                    </span>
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
