import { useEffect, useState } from "react";
import { Link, Navigate, useNavigate, useParams } from "react-router-dom";
import {
  client,
  type AgentSchedule,
  type AgentType,
  type Client,
  type Member,
  type MemberLane,
  type Project,
  type ProjectStatus,
  type StatusCategory,
  type User,
} from "../api";
import { initials } from "../components/issue/IssuePanel";
import {
  normalizeSchedules,
  SchedulesEditor,
  validateSchedules,
} from "../components/SchedulesEditor";
import { UserSearchField, type UserHit } from "../components/UserSearchField";

const MEMBER_LANES: MemberLane[] = ["pm", "ta", "qa", "aa", "km", "developer", "mm"];

function SettingsNav({
  base,
  section,
  items,
  isOwner,
}: {
  base: string;
  section: string;
  items: Array<{ path: string; label: string; ownerOnly?: boolean }>;
  isOwner: boolean;
}) {
  return (
    <nav className="settings-nav">
      {items
        .filter((i) => !i.ownerOnly || isOwner)
        .map((i) => (
          <Link
            key={i.path}
            className={`side-link ${section === i.path ? "active" : ""}`}
            to={`${base}/${i.path}`}
          >
            {i.label}
          </Link>
        ))}
    </nav>
  );
}

function PeopleTable({
  members,
  isOwner,
  currentUserId,
  onRole,
  onLane,
  onAgentType,
  onRemove,
  addSlot,
}: {
  members: Member[];
  isOwner: boolean;
  currentUserId: string;
  onRole: (userId: string, role: "owner" | "member") => void;
  onLane?: (userId: string, lane: MemberLane | null) => void;
  onAgentType?: (userId: string, agentType: AgentType) => void;
  onRemove: (userId: string) => void;
  addSlot: React.ReactNode;
}) {
  const showLane = Boolean(onLane);
  const showAgent = Boolean(onAgentType);
  const rowClass = showAgent
    ? " people-with-lane-agent"
    : showLane
      ? " people-with-lane"
      : "";
  return (
    <div className="content-panel tableish">
      <div className={`list-row head${rowClass}`}>
        <span>Name</span>
        <span>Email</span>
        <span>Access</span>
        {showLane && <span>Lane</span>}
        {showAgent && <span>Agent</span>}
        <span></span>
      </div>
      {members.map((m) => (
        <div key={m.user_id} className={`list-row${rowClass}`}>
          <span className="name-cell">
            <span className="avatar sm">{initials(m.name)}</span>
            {m.name}
            {m.user_id === currentUserId ? " (you)" : ""}
          </span>
          <span className="muted">{m.email}</span>
          <span>
            {isOwner ? (
              <select
                aria-label={`Access for ${m.name}`}
                value={m.role}
                onChange={(e) => onRole(m.user_id, e.target.value as "owner" | "member")}
              >
                <option value="owner">owner</option>
                <option value="member">member</option>
              </select>
            ) : (
              m.role
            )}
          </span>
          {showLane && (
            <span>
              {isOwner ? (
                <select
                  aria-label={`Lane for ${m.name}`}
                  value={m.lane ?? ""}
                  onChange={(e) =>
                    onLane?.(
                      m.user_id,
                      e.target.value === "" ? null : (e.target.value as MemberLane),
                    )
                  }
                >
                  <option value="">—</option>
                  {MEMBER_LANES.map((lane) => (
                    <option key={lane} value={lane}>
                      {lane}
                    </option>
                  ))}
                </select>
              ) : (
                m.lane ?? "—"
              )}
            </span>
          )}
          {showAgent && (
            <span>
              {isOwner ? (
                <select
                  aria-label={`Agent type for ${m.name}`}
                  value={m.agent_type ?? "human"}
                  onChange={(e) =>
                    onAgentType?.(m.user_id, e.target.value as AgentType)
                  }
                >
                  <option value="human">human</option>
                  <option value="sessions">sessions</option>
                </select>
              ) : (
                m.agent_type ?? "human"
              )}
            </span>
          )}
          <span>
            {isOwner && (
              <button type="button" className="btn-subtle sm" onClick={() => onRemove(m.user_id)}>
                Remove
              </button>
            )}
          </span>
        </div>
      ))}
      {isOwner && addSlot}
      {!isOwner && (
        <p className="muted pad">Only owners can invite, change roles, or remove people.</p>
      )}
    </div>
  );
}

export function ClientSettingsPage({
  user,
  chrome,
}: {
  user: User;
  chrome: (opts: {
    activeClient?: Client | null;
    children: React.ReactNode;
  }) => React.ReactNode;
}) {
  const { id = "", "*": rest } = useParams();
  const section = (rest ?? "details").split("/")[0] || "details";
  const navigate = useNavigate();
  const [org, setOrg] = useState<Client | null>(null);
  const [members, setMembers] = useState<Member[]>([]);
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [inviteUser, setInviteUser] = useState<UserHit | null>(null);
  const [inviteRole, setInviteRole] = useState<"owner" | "member">("member");
  const [inviteLane, setInviteLane] = useState<MemberLane | "">("");
  const [inviteAgentType, setInviteAgentType] = useState<AgentType>("human");
  const [confirmName, setConfirmName] = useState("");
  const [error, setError] = useState("");
  const [msg, setMsg] = useState("");
  const [emailDomains, setEmailDomains] = useState<string[]>([]);
  const [domainDraft, setDomainDraft] = useState("");
  const [agentRuntime, setAgentRuntime] = useState<Record<string, unknown>>({});
  const [agentSchedules, setAgentSchedules] = useState<AgentSchedule[]>([]);
  const [pollIntervalMs, setPollIntervalMs] = useState("3000");
  const [poolSize, setPoolSize] = useState("4");
  const [orgWikiUrl, setOrgWikiUrl] = useState("");
  const [orgWikiRepoId, setOrgWikiRepoId] = useState("org-wiki");

  async function reload() {
    const [c, m, d, ag] = await Promise.all([
      client.getClient(id),
      client.clientMembers(id),
      client.clientEmailDomains(id),
      client.clientAgentSettings(id),
    ]);
    setOrg(c.client);
    setName(c.client.name);
    setDescription(c.client.description);
    setMembers(m.members);
    setEmailDomains(d.domains);
    setAgentRuntime(ag.runtime ?? {});
    setAgentSchedules(ag.schedules ?? []);
    setPollIntervalMs(String(ag.runtime?.poll_interval_ms ?? 3000));
    setPoolSize(String(ag.runtime?.pool_size ?? 4));
    const wiki = ag.runtime?.org_wiki;
    if (wiki && typeof wiki === "object" && !Array.isArray(wiki)) {
      const w = wiki as { git_repo_url?: unknown; repo_id?: unknown };
      setOrgWikiUrl(typeof w.git_repo_url === "string" ? w.git_repo_url : "");
      setOrgWikiRepoId(
        typeof w.repo_id === "string" && w.repo_id.trim()
          ? w.repo_id.trim()
          : "org-wiki",
      );
    } else {
      setOrgWikiUrl("");
      setOrgWikiRepoId("org-wiki");
    }
  }

  useEffect(() => {
    void reload().catch((e) => setError(e instanceof Error ? e.message : "error"));
  }, [id]);

  if (!org) {
    return chrome({ children: <div className="empty">Loading…</div> });
  }

  const isOwner = org.role === "owner";
  const base = `/clients/${id}/settings`;

  if ((section === "danger" || section === "agent-runtime") && !isOwner) {
    return <Navigate to={`${base}/details`} replace />;
  }

  return chrome({
    activeClient: org,
    children: (
      <div className="settings-layout">
        <aside className="settings-side">
          <Link to={`/clients/${id}`} className="back-link">
            ← Back to space
          </Link>
          <h2>Space settings</h2>
          <SettingsNav
            base={base}
            section={section}
            isOwner={isOwner}
            items={[
              { path: "details", label: "Details" },
              { path: "people", label: "People" },
              { path: "email-domains", label: "Email domains" },
              { path: "agent-runtime", label: "Agent runtime", ownerOnly: true },
              { path: "danger", label: "Danger zone", ownerOnly: true },
            ]}
          />
        </aside>
        <div className="settings-main page-scroll">
          {error && <p className="error">{error}</p>}
          {msg && <p className="ok">{msg}</p>}

          {section === "details" && (
            <form
              className="settings-form"
              onSubmit={(e) => {
                e.preventDefault();
                setError("");
                setMsg("");
                void (async () => {
                  const r = await client.patchClient(id, { name, description });
                  setOrg({ ...org, ...r.client });
                  if (isOwner) {
                    const nextRuntime = { ...agentRuntime };
                    const url = orgWikiUrl.trim();
                    if (url) {
                      nextRuntime.org_wiki = {
                        git_repo_url: url,
                        repo_id: orgWikiRepoId.trim() || "org-wiki",
                      };
                    } else {
                      delete nextRuntime.org_wiki;
                    }
                    const ag = await client.putClientAgentSettings(id, {
                      runtime: nextRuntime,
                    });
                    setAgentRuntime(ag.runtime);
                    const wiki = ag.runtime?.org_wiki;
                    if (wiki && typeof wiki === "object" && !Array.isArray(wiki)) {
                      const w = wiki as { git_repo_url?: unknown; repo_id?: unknown };
                      setOrgWikiUrl(
                        typeof w.git_repo_url === "string" ? w.git_repo_url : "",
                      );
                      setOrgWikiRepoId(
                        typeof w.repo_id === "string" && w.repo_id.trim()
                          ? w.repo_id.trim()
                          : "org-wiki",
                      );
                    } else {
                      setOrgWikiUrl("");
                      setOrgWikiRepoId("org-wiki");
                    }
                  }
                  setMsg("Saved");
                })().catch((err) =>
                  setError(err instanceof Error ? err.message : "error"),
                );
              }}
            >
              <h1>Details</h1>
              <label>
                Name
                <input value={name} onChange={(e) => setName(e.target.value)} required />
              </label>
              <label>
                Description
                <textarea value={description} onChange={(e) => setDescription(e.target.value)} />
              </label>
              <label>
                Org wiki URL
                <input
                  value={orgWikiUrl}
                  onChange={(e) => setOrgWikiUrl(e.target.value)}
                  placeholder="https://github.com/org/wiki.git"
                  disabled={!isOwner}
                />
              </label>
              <label>
                Org wiki repo id
                <input
                  value={orgWikiRepoId}
                  onChange={(e) => setOrgWikiRepoId(e.target.value)}
                  placeholder="org-wiki"
                  disabled={!isOwner}
                />
              </label>
              <p className="muted">
                Space knowledge repo for km (not a product Project). Owner can edit.
              </p>
              <button className="btn-primary" type="submit">
                Save
              </button>
            </form>
          )}

          {section === "agent-runtime" && isOwner && (
            <form
              className="settings-form settings-form-wide"
              onSubmit={(e) => {
                e.preventDefault();
                setError("");
                setMsg("");
                const invalid = validateSchedules(agentSchedules);
                if (invalid) {
                  setError(invalid);
                  return;
                }
                const schedules = normalizeSchedules(agentSchedules);
                const runtime = {
                  ...agentRuntime,
                  poll_interval_ms: Number(pollIntervalMs) || 3000,
                  pool_size: Number(poolSize) || 4,
                };
                void client
                  .putClientAgentSettings(id, { runtime, schedules })
                  .then((r) => {
                    setAgentRuntime(r.runtime);
                    setAgentSchedules(r.schedules);
                    setMsg("Saved");
                  })
                  .catch((err) => setError(err instanceof Error ? err.message : "error"));
              }}
            >
              <h1>Agent runtime</h1>
              <p className="muted">
                Gateway loads this via runtime-config (CLIENT_NAMES). Space People lane + agent type
                and project git URL feed agents/repos.
              </p>
              <label>
                poll_interval_ms
                <input
                  value={pollIntervalMs}
                  onChange={(e) => setPollIntervalMs(e.target.value)}
                />
              </label>
              <label>
                pool_size
                <input value={poolSize} onChange={(e) => setPoolSize(e.target.value)} />
              </label>
              <SchedulesEditor
                value={agentSchedules}
                onChange={setAgentSchedules}
                agentOptions={members
                  .filter((m) => m.agent_type === "sessions")
                  .map((m) => ({
                    id: m.name,
                    label: m.name,
                    hint: m.lane ? `lane ${m.lane}` : undefined,
                  }))}
              />
              <button className="btn-primary" type="submit">
                Save
              </button>
            </form>
          )}

          {section === "people" && (
            <>
              <h1>People</h1>
              <p className="muted pad">
                Lane and Agent type apply across all projects in this space.
              </p>
              <PeopleTable
                members={members}
                isOwner={isOwner}
                currentUserId={user.id}
                onRole={(userId, role) =>
                  void client
                    .patchClientMember(id, userId, { role })
                    .then(() => reload())
                    .catch((err) => setError(err instanceof Error ? err.message : "error"))
                }
                onLane={(userId, lane) =>
                  void client
                    .patchClientMember(id, userId, { lane })
                    .then(() => reload())
                    .catch((err) => setError(err instanceof Error ? err.message : "error"))
                }
                onAgentType={(userId, agentType) =>
                  void client
                    .patchClientMember(id, userId, { agent_type: agentType })
                    .then(() => reload())
                    .catch((err) => setError(err instanceof Error ? err.message : "error"))
                }
                onRemove={(userId) =>
                  void client
                    .removeClientMember(id, userId)
                    .then(() => reload())
                    .catch((err) => setError(err instanceof Error ? err.message : "error"))
                }
                addSlot={
                  <form
                    className="list-row people-with-lane-agent"
                    onSubmit={(e) => {
                      e.preventDefault();
                      if (!inviteUser) return;
                      void client
                        .addClientMember(id, {
                          user_id: inviteUser.id,
                          role: inviteRole,
                          lane: inviteLane === "" ? null : inviteLane,
                          agent_type: inviteAgentType,
                        })
                        .then(() => {
                          setInviteUser(null);
                          setInviteLane("");
                          setInviteAgentType("human");
                          return reload();
                        })
                        .catch((err) => setError(err instanceof Error ? err.message : "error"));
                    }}
                  >
                    <UserSearchField
                      excludeIds={members.map((m) => m.user_id)}
                      value={inviteUser}
                      onChange={setInviteUser}
                    />
                    <span className="muted">—</span>
                    <select
                      value={inviteRole}
                      onChange={(e) => setInviteRole(e.target.value as "owner" | "member")}
                    >
                      <option value="member">member</option>
                      <option value="owner">owner</option>
                    </select>
                    <select
                      aria-label="Invite lane"
                      value={inviteLane}
                      onChange={(e) => setInviteLane(e.target.value as MemberLane | "")}
                    >
                      <option value="">—</option>
                      {MEMBER_LANES.map((lane) => (
                        <option key={lane} value={lane}>
                          {lane}
                        </option>
                      ))}
                    </select>
                    <select
                      aria-label="Invite agent type"
                      value={inviteAgentType}
                      onChange={(e) => setInviteAgentType(e.target.value as AgentType)}
                    >
                      <option value="human">human</option>
                      <option value="sessions">sessions</option>
                    </select>
                    <button className="btn-primary" type="submit" disabled={!inviteUser}>
                      Add people
                    </button>
                  </form>
                }
              />
            </>
          )}

          {section === "email-domains" && (
            <div className="settings-form">
              <h1>Email domains</h1>
              <p>
                People with these email domains can sign up and join this space after verifying
                their email.
              </p>
              {emailDomains.length === 0 ? (
                <p className="muted">No domains yet.</p>
              ) : (
                <ul className="domain-list">
                  {emailDomains.map((d) => (
                    <li key={d}>
                      <span>@{d}</span>
                      {isOwner && (
                        <button
                          type="button"
                          className="btn-subtle sm"
                          onClick={() => {
                            const next = emailDomains.filter((x) => x !== d);
                            void client
                              .putClientEmailDomains(id, next)
                              .then((r) => {
                                setEmailDomains(r.domains);
                                setMsg("Saved");
                              })
                              .catch((err) =>
                                setError(err instanceof Error ? err.message : "error"),
                              );
                          }}
                        >
                          Remove
                        </button>
                      )}
                    </li>
                  ))}
                </ul>
              )}
              {isOwner && (
                <form
                  className="inline-add"
                  onSubmit={(e) => {
                    e.preventDefault();
                    const raw = domainDraft.trim().replace(/^@/, "").toLowerCase();
                    if (!raw) return;
                    const next = [...new Set([...emailDomains, raw])];
                    void client
                      .putClientEmailDomains(id, next)
                      .then((r) => {
                        setEmailDomains(r.domains);
                        setDomainDraft("");
                        setMsg("Saved");
                      })
                      .catch((err) => setError(err instanceof Error ? err.message : "error"));
                  }}
                >
                  <label>
                    Add domain
                    <input
                      value={domainDraft}
                      onChange={(e) => setDomainDraft(e.target.value)}
                      placeholder="didim.com"
                      required
                    />
                  </label>
                  <button className="btn-primary" type="submit">
                    Add
                  </button>
                </form>
              )}
            </div>
          )}

          {section === "danger" && isOwner && (
            <div className="settings-form danger-block">
              <h1>Danger zone</h1>
              <p>Delete this space and all its projects. Type the space name to confirm.</p>
              <input
                value={confirmName}
                onChange={(e) => setConfirmName(e.target.value)}
                placeholder={org.name}
              />
              <button
                type="button"
                className="btn-danger"
                disabled={confirmName !== org.name}
                onClick={() =>
                  void client
                    .deleteClient(id)
                    .then(() => navigate("/"))
                    .catch((err) => setError(err instanceof Error ? err.message : "error"))
                }
              >
                Delete space
              </button>
            </div>
          )}
        </div>
      </div>
    ),
  });
}

export function ProjectSettingsPage({
  user,
  chrome,
}: {
  user: User;
  chrome: (opts: {
    activeClient?: Client | null;
    activeProject?: Project | null;
    children: React.ReactNode;
  }) => React.ReactNode;
}) {
  const { id = "", "*": rest } = useParams();
  const section = (rest ?? "details").split("/")[0] || "details";
  const navigate = useNavigate();
  const [project, setProject] = useState<Project | null>(null);
  const [org, setOrg] = useState<Client | null>(null);
  const [members, setMembers] = useState<Member[]>([]);
  const [clientMembers, setClientMembers] = useState<Member[]>([]);
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [gitRepoUrl, setGitRepoUrl] = useState("");
  const [repoId, setRepoId] = useState("");
  const [mode, setMode] = useState<"" | "development" | "operations">("");
  const [inviteUserId, setInviteUserId] = useState("");
  const [inviteRole, setInviteRole] = useState<"owner" | "member">("member");
  const [confirmName, setConfirmName] = useState("");
  const [error, setError] = useState("");
  const [msg, setMsg] = useState("");
  const [boardStatuses, setBoardStatuses] = useState<ProjectStatus[]>([]);
  const [boardBusy, setBoardBusy] = useState(false);
  const [migrateFrom, setMigrateFrom] = useState("");
  const [migrateTo, setMigrateTo] = useState("");

  async function reload() {
    const p = await client.project(id);
    setProject(p.project);
    setName(p.project.name);
    setDescription(p.project.description);
    setGitRepoUrl(p.project.git_repo_url ?? "");
    setRepoId(p.project.repo_id ?? "");
    setMode(p.project.mode ?? "");
    const [m, c, cm, st] = await Promise.all([
      client.projectMembers(id),
      client.getClient(p.project.client_id),
      client.clientMembers(p.project.client_id),
      client.projectStatuses(id),
    ]);
    setMembers(m.members);
    setOrg(c.client);
    setClientMembers(cm.members);
    setBoardStatuses(st.statuses);
  }

  useEffect(() => {
    void reload().catch((e) => setError(e instanceof Error ? e.message : "error"));
  }, [id]);

  if (!project) {
    return chrome({ children: <div className="empty">Loading…</div> });
  }

  const isOwner = project.role === "owner";
  const base = `/projects/${id}/settings`;
  const available = clientMembers.filter(
    (cm) => !members.some((m) => m.user_id === cm.user_id),
  );

  if (section === "danger" && !isOwner) {
    return <Navigate to={`${base}/details`} replace />;
  }

  return chrome({
    activeClient: org,
    activeProject: project,
    children: (
      <div className="settings-layout">
        <aside className="settings-side">
          <Link to={`/projects/${id}`} className="back-link">
            ← Back to project
          </Link>
          <h2>Project settings</h2>
          <SettingsNav
            base={base}
            section={section}
            isOwner={isOwner}
            items={[
              { path: "details", label: "Details" },
              { path: "people", label: "People" },
              { path: "board", label: "Board" },
              { path: "danger", label: "Danger zone", ownerOnly: true },
            ]}
          />
        </aside>
        <div className="settings-main page-scroll">
          {error && <p className="error">{error}</p>}
          {msg && <p className="ok">{msg}</p>}

          {section === "details" && (
            <form
              className="settings-form"
              onSubmit={(e) => {
                e.preventDefault();
                void client
                  .patchProject(id, {
                    name,
                    description,
                    git_repo_url: gitRepoUrl.trim() || null,
                    repo_id: repoId.trim() || null,
                    mode: mode === "" ? null : mode,
                  })
                  .then((r) => {
                    setProject({ ...project, ...r.project });
                    setGitRepoUrl(r.project.git_repo_url ?? "");
                    setRepoId(r.project.repo_id ?? "");
                    setMode(r.project.mode ?? "");
                    setMsg("Saved");
                  })
                  .catch((err) => setError(err instanceof Error ? err.message : "error"));
              }}
            >
              <h1>Details</h1>
              <label>
                Name
                <input value={name} onChange={(e) => setName(e.target.value)} required />
              </label>
              <label>
                Description
                <textarea value={description} onChange={(e) => setDescription(e.target.value)} />
              </label>
              <label>
                Space
                <input value={org?.name ?? ""} disabled />
              </label>
              <label>
                Mode
                <select
                  value={mode}
                  onChange={(e) =>
                    setMode(e.target.value as "" | "development" | "operations")
                  }
                >
                  <option value="">미설정</option>
                  <option value="development">개발</option>
                  <option value="operations">운영</option>
                </select>
              </label>
              <p className="muted">
                pm roadmaps include Space projects set to 개발 only.
              </p>
              <label>
                Git repo URL
                <input
                  value={gitRepoUrl}
                  onChange={(e) => setGitRepoUrl(e.target.value)}
                  placeholder="https://github.com/org/repo.git"
                />
              </label>
              <label>
                Repo id
                <input
                  value={repoId}
                  onChange={(e) => setRepoId(e.target.value)}
                  placeholder="optional catalog id"
                />
              </label>
              <button className="btn-primary" type="submit">
                Save
              </button>
            </form>
          )}

          {section === "people" && (
            <>
              <h1>People</h1>
              <p className="muted pad">
                Access is owner/member for this project. Lane and Agent type are set in Space
                settings → People.
              </p>
              <PeopleTable
                members={members}
                isOwner={isOwner}
                currentUserId={user.id}
                onRole={(userId, role) =>
                  void client
                    .patchProjectMember(id, userId, { role })
                    .then(() => reload())
                    .catch((err) => setError(err instanceof Error ? err.message : "error"))
                }
                onRemove={(userId) =>
                  void client
                    .removeProjectMember(id, userId)
                    .then(() => reload())
                    .catch((err) => setError(err instanceof Error ? err.message : "error"))
                }
                addSlot={
                  <form
                    className="list-row"
                    onSubmit={(e) => {
                      e.preventDefault();
                      if (!inviteUserId) return;
                      void client
                        .addProjectMember(id, {
                          user_id: inviteUserId,
                          role: inviteRole,
                        })
                        .then(() => {
                          setInviteUserId("");
                          return reload();
                        })
                        .catch((err) => setError(err instanceof Error ? err.message : "error"));
                    }}
                  >
                    <select
                      value={inviteUserId}
                      onChange={(e) => setInviteUserId(e.target.value)}
                      required
                    >
                      <option value="">Select space member…</option>
                      {available.map((m) => (
                        <option key={m.user_id} value={m.user_id}>
                          {m.name} ({m.email})
                        </option>
                      ))}
                    </select>
                    <select
                      aria-label="Invite access"
                      value={inviteRole}
                      onChange={(e) => setInviteRole(e.target.value as "owner" | "member")}
                    >
                      <option value="member">member</option>
                      <option value="owner">owner</option>
                    </select>
                    <button className="btn-primary" type="submit" disabled={!inviteUserId}>
                      Add people
                    </button>
                    <span />
                  </form>
                }
              />
            </>
          )}

          {section === "board" && (
            <div className="settings-form">
              <h1>Board</h1>
              <p className="muted">
                Customize kanban columns for this project. At least one Backlog and one Done category
                are required. Removing a column that still has issues needs a migrate target.
              </p>
              <ul className="board-col-list editable">
                {boardStatuses.map((s, idx) => (
                  <li key={`${s.key}-${idx}`} className="board-status-row">
                    <input
                      value={s.key}
                      disabled={!isOwner}
                      onChange={(e) => {
                        const key = e.target.value.trim().toLowerCase().replace(/[^a-z0-9_]/g, "");
                        setBoardStatuses((prev) =>
                          prev.map((row, i) => (i === idx ? { ...row, key } : row)),
                        );
                      }}
                      placeholder="key"
                      aria-label="Status key"
                    />
                    <input
                      value={s.label}
                      disabled={!isOwner}
                      onChange={(e) => {
                        const label = e.target.value;
                        setBoardStatuses((prev) =>
                          prev.map((row, i) => (i === idx ? { ...row, label } : row)),
                        );
                      }}
                      placeholder="Label"
                      aria-label="Status label"
                    />
                    <select
                      value={s.category}
                      disabled={!isOwner}
                      onChange={(e) => {
                        const category = e.target.value as StatusCategory;
                        setBoardStatuses((prev) =>
                          prev.map((row, i) => (i === idx ? { ...row, category } : row)),
                        );
                      }}
                      aria-label="Status category"
                    >
                      <option value="backlog">backlog</option>
                      <option value="active">active</option>
                      <option value="done">done</option>
                    </select>
                    {isOwner && (
                      <span className="row-gap">
                        <button
                          type="button"
                          className="btn-subtle sm"
                          disabled={idx === 0}
                          onClick={() => {
                            setBoardStatuses((prev) => {
                              const next = [...prev];
                              [next[idx - 1], next[idx]] = [next[idx], next[idx - 1]];
                              return next.map((row, i) => ({ ...row, sort_order: i }));
                            });
                          }}
                        >
                          ↑
                        </button>
                        <button
                          type="button"
                          className="btn-subtle sm"
                          disabled={idx === boardStatuses.length - 1}
                          onClick={() => {
                            setBoardStatuses((prev) => {
                              const next = [...prev];
                              [next[idx], next[idx + 1]] = [next[idx + 1], next[idx]];
                              return next.map((row, i) => ({ ...row, sort_order: i }));
                            });
                          }}
                        >
                          ↓
                        </button>
                        <button
                          type="button"
                          className="btn-subtle sm"
                          onClick={() =>
                            setBoardStatuses((prev) =>
                              prev
                                .filter((_, i) => i !== idx)
                                .map((row, i) => ({ ...row, sort_order: i })),
                            )
                          }
                        >
                          Remove
                        </button>
                      </span>
                    )}
                  </li>
                ))}
              </ul>
              {isOwner && (
                <>
                  <button
                    type="button"
                    className="btn-subtle"
                    onClick={() =>
                      setBoardStatuses((prev) => [
                        ...prev,
                        {
                          key: `custom_${prev.length + 1}`,
                          label: "New column",
                          category: "active",
                          sort_order: prev.length,
                        },
                      ])
                    }
                  >
                    Add column
                  </button>
                  <div className="migrate-row">
                    <label>
                      Migrate from (if deleting a used column)
                      <input
                        value={migrateFrom}
                        onChange={(e) => setMigrateFrom(e.target.value)}
                        placeholder="old_key"
                      />
                    </label>
                    <label>
                      to
                      <input
                        value={migrateTo}
                        onChange={(e) => setMigrateTo(e.target.value)}
                        placeholder="new_key"
                      />
                    </label>
                  </div>
                  <button
                    type="button"
                    className="btn-primary"
                    disabled={boardBusy}
                    onClick={() => {
                      setBoardBusy(true);
                      setError("");
                      setMsg("");
                      const migrate =
                        migrateFrom.trim() && migrateTo.trim()
                          ? { [migrateFrom.trim()]: migrateTo.trim() }
                          : undefined;
                      void client
                        .putProjectStatuses(id, {
                          statuses: boardStatuses.map((s, i) => ({
                            key: s.key,
                            label: s.label,
                            category: s.category,
                            sort_order: i,
                          })),
                          migrate,
                        })
                        .then((r) => {
                          setBoardStatuses(r.statuses);
                          setMsg("Board columns saved");
                          setMigrateFrom("");
                          setMigrateTo("");
                        })
                        .catch((err) =>
                          setError(err instanceof Error ? err.message : "error"),
                        )
                        .finally(() => setBoardBusy(false));
                    }}
                  >
                    Save columns
                  </button>
                </>
              )}
            </div>
          )}

          {section === "danger" && isOwner && (
            <div className="settings-form danger-block">
              <h1>Danger zone</h1>
              <p>Delete this project and all issues. Type the project name to confirm.</p>
              <input
                value={confirmName}
                onChange={(e) => setConfirmName(e.target.value)}
                placeholder={project.name}
              />
              <button
                type="button"
                className="btn-danger"
                disabled={confirmName !== project.name}
                onClick={() =>
                  void client
                    .deleteProject(id)
                    .then(() => navigate(org ? `/clients/${org.id}` : "/"))
                    .catch((err) => setError(err instanceof Error ? err.message : "error"))
                }
              >
                Delete project
              </button>
            </div>
          )}
        </div>
      </div>
    ),
  });
}
