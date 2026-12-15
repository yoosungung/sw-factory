# Architecture

sw-factory(Auth, Clients, Projects, Tickets/Milestones, Comments, Files)를 Cloudflare Workers에서 구현한다.  
코딩 agent(내부망)는 티켓 시스템의 **일반 유저**로 접속한다.  
컴포넌트 설계: [backend/DESIGN.md](backend/DESIGN.md) · [frontend/DESIGN.md](frontend/DESIGN.md) · [frontend/ia/](frontend/ia/) · [agent/gateway/](agent/gateway/) · [agent/cursor/](agent/cursor/).

## 1. 계약사항

1. 브라우저·외부 클라이언트는 **Worker HTTP API만** 호출한다. D1·R2에 직접 접근하지 않는다. (단, R2 Presigned URL을 통한 다이렉트 바이너리 전송은 예외적으로 허용)
2. 인증은 **HttpOnly + Secure + SameSite=Lax** 세션 쿠키와 D1 `sessions` 행으로 유지한다. JWT를 기본으로 쓰지 않는다. **코딩 agent도 동일** — email/password 로그인 후 세션 쿠키(PAT/`x-api-key` 신설 없음).
3. **Client**는 고객사/조직 단위다. Client 리소스는 **client_members** 멤버십이 없으면 거부한다(fail-closed). **Space 생성(`POST /api/clients`)은 플랫폼 admin만** 가능하고, 생성자가 해당 client의 `owner`가 된다. `owner`만 client 삭제·멤버 관리(초대/역할변경/제거)가 가능하다. Space 멤버의 optional **`lane`**(`pm`\|`ta`\|`qa`\|`aa`\|`km`\|`developer`\|`mm`)은 접근 권한이 아니라 **작업 배정·persona**용이다. **`agent_type`**(`human`\|`sessions`, 기본 `human`)은 gateway 라우팅용 — `sessions`만 cursor persona로 wake된다(Space 단위 SSOT). runtime-config **persona**: staff lane(`pm`/`ta`/…)은 lane 문자열; **`developer` 또는 lane NULL**은 `users.name`(IC별 workspace·`repo_id` 매칭).
4. **Project**는 반드시 하나의 `client_id`에 속한다. 프로젝트 생성 시 해당 client의 멤버여야 한다. 프로젝트 리소스 접근은 **project_members** 기준 fail-closed. `owner`만 프로젝트 삭제·멤버 관리(초대/역할변경/제거)가 가능하다. Project People은 **접근 role만** 다룬다(`lane`/`agent_type` 없음). 프로젝트 optional **`git_repo_url`** / **`repo_id`**는 agent repo catalog 합성용이다. optional **`mode`**(`development`\|`operations`\|NULL)는 개발/운영 구분 — 기본 NULL(미설정).
5. 첨부 **바이너리는 R2만** 저장한다. D1 `files`에는 메타데이터(key, mime, size, entity)만 둔다. 대용량은 `upload-url` → 임시 PUT(`direct-upload`) → `confirm` 흐름을 지원한다.
6. 작업 단위는 `tickets` 한 테이블이며 `type`이 `task` | `milestone`이다. 마일스톤은 동일 CRUD 규칙을 따른다. 협업을 위해 `assignee_id`, `due_at`, `priority`, 동시성 제어를 위한 `version`을 필수 메타데이터로 관리한다.
7. 티켓 삭제(`DELETE /api/tickets/:id`)는 데이터 유실 방지를 위해 **작성자(`created_by`) 본인 또는 프로젝트 `owner`만** 허용한다. 일반 멤버는 삭제 불가.
8. 대량 데이터 및 동시성: 티켓 목록은 Cursor 기반 페이징을 지원하며, 칸반은 활성 티켓 중심(완료건은 최근 기간 필터)으로 조회한다. 티켓 수정 시 낙관적 락(Optimistic Concurrency Control, `version` 필드)을 지원한다.
9. 스키마·REST·권한 규칙을 바꿀 때는 이 문서를 코드와 **함께(또는 먼저)** 갱신한다.
10. **범위 밖(Exclude):** LDAP/OIDC, Hyperdrive, timesheets, calendar, notifications(**제품 SPA·API 인앱 알림**; 내부망 gateway의 HITL 메일 ops는 예외 — [agent/gateway](agent/gateway/)), canvas/ideas/wiki/goals(**제품 SPA·API 도메인**; 에이전트 **org-wiki** git/`ORG_WIKI_URL`·km은 [deploy/personas](deploy/personas/)로 유지), plugins, 전역 settings 키-값, access_tokens(PAT/`x-api-key`), 계정별 CRUD 매트릭스(전역 permission scheme). 인증은 세션 쿠키만.
11. **Agent wake = pull:** Worker는 내부망 agent로 HTTP push하지 않는다. Worker 경유 wake는 D1 `agent_event_log` append뿐이며, 내부망 **[agent/gateway](agent/gateway/)** 가 outbound로 tail한다. 출처: (a) 티켓/코멘트 도메인 mutate, (b) 온디맨드 `POST /api/agent/prompts` → `manual_prompt`. 브라우저·외부는 **Worker HTTP만** 호출한다(#1). gateway 로컬 `schedules[]`·기동 catch-up은 내부망 전용(Worker push 아님).
12. **gateway vs cursor:** gateway는 이벤트→prompt **배달만**(라우팅·self-echo·debounce·retry). **[agent/cursor](agent/cursor/)** 는 localhost runner + **factory-mcp**로 티켓을 읽고 작업한다. gateway는 MCP/티켓 mutate를 하지 않는다.
13. **Space partition당 gateway+cursor 1세트:** 부트스트랩은 env **`FACTORY_BASE_URL` + `CLIENT_NAMES`(Space `clients.name`, UNIQUE) + `GATEWAY_SESSION_COOKIE`** 다. gateway는 이름으로 Space UUID를 resolve한 뒤 events/flow-gates에 `client_ids`로 넘긴다(파일에 UUID 고정 금지). 런타임 agents 정본은 손편집 `agents.yaml`이 아니라 **Space/Project People·settings 합성** — `GET /api/agent/runtime-config`가 AgentsFile 동등 JSON을 생성한다. `CLIENT_NAMES` 생략/빈 값은 전 Space(legacy single-GW). 겹침·커버리지는 운영 계약(Worker lease 없음). 인스턴스마다 별 PVC·별 세션 쿠키·별 checkpoint(`acked_id`). 한 인스턴스 안에서는 cursor parent(SDK 미로드) + **공유 SDK worker pool**; `ticket_id` 뮤텍스. persona는 `max_active_per_persona`까지 서로 다른 티켓을 동시에 처리한다(기본 1). prompt는 **202** 비차단. gateway `acked_id`는 accept 또는 409 `busy`/`skipped_mutex`를 retry에 보관한 뒤 전진한다. 5xx·네트워크 실패는 ack를 멈춘다.
14. **PVC:** 인스턴스당 볼륨 **1개**(`/data`). 작업 상태는 **경로 격리** — `gateway/` vs `workspaces/{persona}/`(MEMORY·chats·git·세션 쿠키 비공유). persona별 PVC N개는 후순위.
15. **플랫폼 admin · 가입 · 탈퇴:** `users.is_admin`. 시드 admin은 `ADMIN_EMAIL`+`ADMIN_PASSWORD`(없으면 만들지 않음). 마지막 admin은 강등·자기 soft-delete 할 수 없다. **공개 가입**(`POST /api/auth/register`)은 이메일 도메인이 어떤 Space의 `client_email_domains`에 등록된 경우에만 허용되고, 메일 인증(`email_verified_at`) 전에는 세션·로그인을 주지 않는다. 인증 성공 시 도메인이 일치하는 Space에 `member`로 자동 합류한다. **Agent 계정**(`users.account_kind=agent`)은 플랫폼 admin이 `/admin`에서 생성·수정·삭제한다(메일 verify 없음·즉시 verified). 암호는 UI 입력이 아니라 **공유 봇 암호**(`PERSONA_PASSWORD` Worker 바인딩 또는 D1 `platform_settings.agent_bot_password`)로 심는다 — gateway/agent env `PERSONA_PASSWORD`와 동일 값. 로테이션은 `POST /api/admin/agent-bot-password`로 전 agent 해시 일괄 갱신 후 평문을 **응답에 한 번만** 반환(조회 API 없음). agent 삭제는 soft-delete + Space/Project 멤버십·세션 제거(티켓/`created_by` 유지); human hard/admin-delete는 없다. **탈퇴**는 `users.deleted_at` soft-delete(세션 전량 삭제·login/`me` 거부); membership·작성 콘텐츠는 유지하고 TTL hard-purge는 하지 않는다. soft-deleted 이메일은 unverified와 같이 register로 같은 `users.id`를 재사용하고, verify 시 `deleted_at`을 비워 재활성한다. People 초대(`email`/`user_id`)는 기존과 같다. Ticket/Comment CRUD는 Space/Project `owner`|`member`(및 작성자 삭제 가드)로만 결정한다. runtime-config 합성은 `deleted_at IS NULL` 멤버만 포함한다.
16. **Ticket body format:** `tickets.description`과 `comments.body`는 **Markdown(GFM) 정본**이다. Agent·사람은 MD로 쓰고, SPA는 sanitize 후 렌더한다. `format` 컬럼은 두지 않는다. raw HTML은 계약상 보장하지 않으며, 표시 경로에서만 allowlist sanitize한다.

## 2. 컴포넌트

| 컴포넌트 | 경로 | 역할 | Bindings / 비고 |
| --- | --- | --- | --- |
| API Worker | `backend/` | Hono REST, 세션, 도메인 로직, `agent_event_log` append | `DB`(D1), `FILES`(R2), `HITL_EMAIL`(`send_email`), `HITL_MAIL_FROM`(기본 `hitl@didim.app`), `PUBLIC_APP_URL`(검증 링크), `SESSION_SECRET`, `ADMIN_EMAIL`/`ADMIN_PASSWORD`(시드), `PERSONA_PASSWORD`(공유 봇 암호·A20) |
| SPA | `frontend/` | React UI | Workers Assets (`ASSETS`) |
| Deploy | `deploy/` | Wrangler·마이그레이션·시크릿 런북 | — |
| Agent gateway | `agent/gateway/` | event log pull · 라우팅 · cursor에 prompt | 내부망; `/data/gateway` |
| Agent cursor | `agent/cursor/` | SDK pool · persona workspaces · factory-mcp | 내부망; `/data/workspaces/*` |

요청 흐름: `Browser` → Assets(SPA) → `/api/*`는 Worker first → D1 / R2.  
Agent 흐름: Worker → `agent_event_log` ← gateway pull → cursor prompt → MCP/REST(세션) → Worker.

## 3. D1 스키마

```sql
-- users
id TEXT PRIMARY KEY,
email TEXT NOT NULL UNIQUE COLLATE NOCASE,
password_hash TEXT NOT NULL,
name TEXT NOT NULL,
is_admin INTEGER NOT NULL DEFAULT 0,  -- 0|1 플랫폼 admin
account_kind TEXT NOT NULL DEFAULT 'human' CHECK (account_kind IN ('human', 'agent')),  -- agent = admin 프로비저닝(메일 verify 없음)
email_verified_at TEXT,              -- NULL = 미인증(로그인·세션 불가); 시드·기존 행은 created_at backfill
deleted_at TEXT,                     -- NULL = 활성; 설정 시 soft-delete(로그인·검색·admin 목록 제외)
created_at TEXT NOT NULL

-- sessions
id TEXT PRIMARY KEY,          -- opaque cookie value
user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
expires_at TEXT NOT NULL,
created_at TEXT NOT NULL

-- email_verification_tokens
token TEXT PRIMARY KEY,
user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
expires_at TEXT NOT NULL,
created_at TEXT NOT NULL

-- password_reset_tokens
token TEXT PRIMARY KEY,
user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
expires_at TEXT NOT NULL,
created_at TEXT NOT NULL

-- platform_settings (A20: key=`agent_bot_password` = 공유 봇 암호 평문 SSOT after rotate)
key TEXT PRIMARY KEY,
value TEXT NOT NULL,
updated_at TEXT NOT NULL

-- clients (고객사/조직)
id TEXT PRIMARY KEY,
name TEXT NOT NULL COLLATE NOCASE UNIQUE,  -- gateway CLIENT_NAMES resolve
description TEXT NOT NULL DEFAULT '',
created_by TEXT NOT NULL REFERENCES users(id),
created_at TEXT NOT NULL

-- client_agent_settings (Space agent runtime; 1:1)
client_id TEXT PRIMARY KEY REFERENCES clients(id) ON DELETE CASCADE,
runtime_json TEXT NOT NULL DEFAULT '{}',   -- pool/debounce/prompts/success_checks
schedules_json TEXT NOT NULL DEFAULT '[]'  -- AgentsFile settings.schedules[]

-- client_email_domains (Space별 가입 허용 도메인; host만, 소문자)
client_id TEXT NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
domain TEXT NOT NULL COLLATE NOCASE,
PRIMARY KEY (client_id, domain)

-- client_members
client_id TEXT NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
role TEXT NOT NULL CHECK (role IN ('owner', 'member')),
lane TEXT CHECK (lane IS NULL OR lane IN ('pm', 'ta', 'qa', 'aa', 'km', 'developer', 'mm')),
agent_type TEXT NOT NULL DEFAULT 'human' CHECK (agent_type IN ('human', 'sessions')),
PRIMARY KEY (client_id, user_id)

-- projects
id TEXT PRIMARY KEY,
client_id TEXT NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
name TEXT NOT NULL,
description TEXT NOT NULL DEFAULT '',
git_repo_url TEXT,              -- optional; agent repos[] catalog
repo_id TEXT,                   -- optional slug; default = sanitized project name
mode TEXT CHECK (mode IS NULL OR mode IN ('development', 'operations')),  -- NULL = unset
created_by TEXT NOT NULL REFERENCES users(id),
created_at TEXT NOT NULL

-- project_members (access only; lane/agent_type live on client_members)
project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
role TEXT NOT NULL CHECK (role IN ('owner', 'member')),
PRIMARY KEY (project_id, user_id)

-- project_statuses (프로젝트별 칸반 컬럼; 생성 시 기본 9개 시드)
project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
key TEXT NOT NULL,              -- slug (예: backlog, in_progress, done)
label TEXT NOT NULL,            -- 표시명
category TEXT NOT NULL CHECK (category IN ('backlog', 'active', 'done')),
sort_order INTEGER NOT NULL DEFAULT 0,
PRIMARY KEY (project_id, key)

-- tickets
id TEXT PRIMARY KEY,
project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
title TEXT NOT NULL,
description TEXT NOT NULL DEFAULT '',  -- Markdown(GFM); see §1.16
type TEXT NOT NULL CHECK (type IN ('task', 'milestone')),
status TEXT NOT NULL,           -- project_statuses.key (칸반 컬럼)
priority TEXT NOT NULL DEFAULT 'medium' CHECK (priority IN ('low', 'medium', 'high', 'urgent')),
sort_order INTEGER NOT NULL DEFAULT 0,
milestone_id TEXT REFERENCES tickets(id) ON DELETE SET NULL,
assignee_id TEXT REFERENCES users(id) ON DELETE SET NULL,
due_at TEXT,                    -- ISO date, 마감일
date_from TEXT,                 -- ISO date, 타임라인
date_to TEXT,
version INTEGER NOT NULL DEFAULT 1, -- 낙관적 락 버전
created_by TEXT NOT NULL REFERENCES users(id),
created_at TEXT NOT NULL,
updated_at TEXT NOT NULL

-- comments
id TEXT PRIMARY KEY,
entity_type TEXT NOT NULL CHECK (entity_type IN ('ticket')),
entity_id TEXT NOT NULL,
body TEXT NOT NULL,                 -- Markdown(GFM); see §1.16
author_id TEXT NOT NULL REFERENCES users(id),
created_at TEXT NOT NULL,
updated_at TEXT NOT NULL

-- files
id TEXT PRIMARY KEY,
entity_type TEXT NOT NULL CHECK (entity_type IN ('ticket')),
entity_id TEXT NOT NULL,
r2_key TEXT NOT NULL UNIQUE,
filename TEXT NOT NULL,
mime TEXT NOT NULL,
size INTEGER NOT NULL,
uploaded_by TEXT NOT NULL REFERENCES users(id),
created_at TEXT NOT NULL

-- pending_uploads (direct upload tokens)
id TEXT PRIMARY KEY,
ticket_id TEXT NOT NULL,
r2_key TEXT NOT NULL UNIQUE,
filename TEXT NOT NULL,
mime TEXT NOT NULL,
size INTEGER NOT NULL,
uploaded_by TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
expires_at TEXT NOT NULL,
created_at TEXT NOT NULL

-- ticket_activities (M8 변경 이력)
id TEXT PRIMARY KEY,
ticket_id TEXT NOT NULL REFERENCES tickets(id) ON DELETE CASCADE,
actor_id TEXT NOT NULL REFERENCES users(id),
field TEXT NOT NULL,
old_val TEXT,
new_val TEXT,
at TEXT NOT NULL

-- agent_event_log (agent wake outbox; ≠ UI History)
id TEXT PRIMARY KEY,
at TEXT NOT NULL,
event_type TEXT NOT NULL,
ticket_id TEXT,
project_id TEXT,
client_id TEXT,                 -- Space 스냅샷; project_id→projects.client_id denormalize
actor_user_id TEXT NOT NULL REFERENCES users(id),
assignee_user_id TEXT,
payload_json TEXT NOT NULL DEFAULT '{}'

-- ticket_dependencies (Finish-to-Start; ≠ parent/child milestone_id)
successor_id TEXT NOT NULL REFERENCES tickets(id) ON DELETE CASCADE,
blocker_id TEXT NOT NULL REFERENCES tickets(id) ON DELETE CASCADE,
created_at TEXT NOT NULL,
created_by TEXT NOT NULL REFERENCES users(id),
PRIMARY KEY (successor_id, blocker_id),
CHECK (successor_id != blocker_id)
```

인덱스: `sessions(user_id)`, `client_members(user_id)`, `project_members(user_id)`, `projects(client_id)`, `client_email_domains(domain)`, `email_verification_tokens(user_id)`, `password_reset_tokens(user_id)`, `project_statuses(project_id, sort_order)`, `tickets(project_id, status, sort_order)`, `tickets(project_id, type)`, `tickets(assignee_id)`, `tickets(due_at)`, `comments(entity_type, entity_id)`, `files(entity_type, entity_id)`, `pending_uploads(ticket_id)`, `pending_uploads(expires_at)`, `ticket_activities(ticket_id, at)`, `agent_event_log(at)`, `agent_event_log(id)`(tail), `agent_event_log(client_id, at, id)`(space-sharded tail), `ticket_dependencies(blocker_id)`, `ticket_dependencies(successor_id)`.

**FS vs parent:** `milestone_id`는 parent/child만. FS 선행은 `ticket_dependencies`만. `blocker_id === successor.milestone_id`(또는 역)이면 API가 `400 parent_not_fs`. 사이클이면 `400 dependency_cycle`.

**SoR / soft marker:** write 경로는 1급 테이블만. `GET` 티켓의 `blocker_ids`는 한 릴리스 **dual-read**(테이블 ∪ description `<!-- blocked-by:… -->`). PUT dependencies 시 마커는 description에서 제거.

기본 `project_statuses` (프로젝트 생성 시 시드; owner가 커스텀 가능):

| key | label | category |
| --- | --- | --- |
| `backlog` | Backlog | backlog |
| `in_progress` | In Progress | active |
| `blocked` | Blocked | active |
| `waiting_for_approval` | Waiting for Approval | active |
| `review` | Review | active |
| `deploying_test` | Deploying Test | active |
| `qa` | QA | active |
| `deploying_prod` | Deploying Prod | active |
| `done` | Done | done |

정본 필드·REST: [agent/gateway/reference/event-log-schema.md](agent/gateway/reference/event-log-schema.md).

## 4. REST API

공통: JSON, 쿠키 세션. 미인증 → `401`. 비멤버 → `403`. 없음 → `404`. 충돌(낙관적 락) → `409`.

### Auth / Users

| Method | Path | Body / 결과 |
| --- | --- | --- |
| POST | `/api/auth/register` | `{ email, password, name }` → 도메인이 `client_email_domains`에 없으면 `403 domain_not_allowed`. 성공 시 unverified user + 인증 메일(`HITL_EMAIL`); **쿠키 없음** → `{ user, pending_verification: true }`. `is_admin` 항상 false. 활성·인증된 email → `409 email_taken`. soft-deleted/unverified email은 **같은 `users.id` 재사용**. 바인딩 없으면 `503 email_binding_unavailable`. 로컬/e2e만 `EXPOSE_VERIFY_TOKEN=1`이면 `verification_token` 포함 |
| POST | `/api/auth/verify` | `{ token }` → `email_verified_at` 설정·`deleted_at` 해제, 매칭 Space에 `member` 합류, Set-Cookie + `{ user }` |
| POST | `/api/auth/resend-verification` | `{ email }` → unverified만 토큰 교체·재발송; `{ ok: true }` (존재 여부 노출 최소화) |
| POST | `/api/auth/forgot-password` | `{ email }` → 활성·인증된 계정만 리셋 메일; 항상 `{ ok: true }` (존재 여부 노출 최소화). 로컬/e2e `EXPOSE_VERIFY_TOKEN=1`이면 `reset_token` 포함 |
| POST | `/api/auth/reset-password` | `{ token, new_password }` → 비밀번호 갱신·해당 유저 세션 전부 삭제 → `{ ok: true }` (쿠키 없음; 로그인으로 유도). 무효/만료 토큰 → `400 invalid_token` |
| POST | `/api/auth/login` | `{ email, password }` → `{ user }` + Set-Cookie. 미인증 → `403 email_unverified`. soft-deleted → `401 invalid_credentials` |
| POST | `/api/auth/logout` | 세션 삭제 + Clear-Cookie |
| GET | `/api/auth/me` | `{ user }` (`id`, `email`, `name`, `created_at`, `is_admin`). soft-deleted 세션 → `401` |
| POST | `/api/auth/password` | `{ current_password, new_password }` → `{ ok: true }` (세션 필요; `new_password` ≥ 8자) |
| PATCH | `/api/users/me` | `{ name?, email? }` → `{ user }` (email 변경 시 UNIQUE 충돌 → 409). `is_admin` 변경 불가 |
| DELETE | `/api/users/me` | soft-delete: `deleted_at` 설정·세션 전량 삭제·Clear-Cookie → `{ ok: true }`. 마지막 플랫폼 admin → `400 last_admin` |
| GET | `/api/users/search?q=` | 세션 필요. name/email 부분일치(**`deleted_at IS NULL`만**). `q` ≥ 2자, `limit` 기본 10·최대 20. `{ users: [{ id, email, name }] }` — 전량 목록 없음 |
| GET | `/api/admin/users` | 플랫폼 admin만. `{ users: [{ id, email, name, is_admin, account_kind, created_at }] }` — soft-deleted 제외 |
| POST | `/api/admin/users` | `{ email, name, account_kind: "agent" }` — 플랫폼 admin만. 공유 봇 암호로 해시(메일 verify 없이 `email_verified_at=now`, `is_admin=false`). body `password` → `400 password_not_allowed`. 암호 미설정 → `503 persona_password_unset`. email 충돌 → `409 email_taken` |
| POST | `/api/admin/agent-bot-password` | `{ new_password }` (≥8) — 전 agent `password_hash` 일괄 갱신·세션 삭제·D1 `platform_settings.agent_bot_password` 저장; 응답 `{ password, updated }`(**한 번만**). 플랫폼 admin만 |
| PATCH | `/api/admin/users/:id` | `{ is_admin? }`, `{ account_kind?: "human"\|"agent" }` 전원; **agent만** `{ name?, email? }` 추가. `password` → `400 password_not_allowed`. human→agent 전환 시 공유 봇 암호로 해시. 마지막 admin 강등 → 400 `last_admin`. human에 name/email → `400 not_agent`. email UNIQUE 충돌 → 409 |
| DELETE | `/api/admin/users/:id` | **agent만** soft-delete(`deleted_at`) + 세션·`client_members`·`project_members` 제거. human → `400 not_agent`. 티켓/`created_by` 이력은 유지 |

### Clients

| Method | Path | 비고 |
| --- | --- | --- |
| GET | `/api/clients` | 내가 멤버인 목록. `created_at DESC, id DESC` |
| POST | `/api/clients` | `{ name, description? }` — **플랫폼 admin만**; 생성자 = owner. `name` UNIQUE(NOCASE); 충돌 → `409 name_taken` |
| GET | `/api/clients/by-name/:name` | 멤버만; `{ client }` — gateway `CLIENT_NAMES` resolve |
| GET | `/api/clients/:id` | 멤버만 |
| PATCH | `/api/clients/:id` | 멤버; `name` 변경 시 UNIQUE·`409 name_taken` |
| DELETE | `/api/clients/:id` | owner만 (소속 projects CASCADE) |
| GET | `/api/clients/:id/projects` | 해당 client 소속이면서 내가 project 멤버인 목록. `created_at DESC, id DESC` |
| GET | `/api/clients/:id/members` | 소속 멤버 목록 (`role`, `lane`, `agent_type`) |
| POST | `/api/clients/:id/members` | `{ user_id?, email?, role, lane?, agent_type? }` — owner만. `user_id` 또는 `email`; `agent_type` 기본 `human` |
| PATCH | `/api/clients/:id/members/:userId` | `{ role?, lane?, agent_type? }` — owner만; 마지막 owner 강등 불가 |
| DELETE | `/api/clients/:id/members/:userId` | owner만 멤버 제거 (단, 마지막 owner 제거 불가) |
| GET | `/api/clients/:id/email-domains` | 멤버; `{ domains: string[] }` |
| PUT | `/api/clients/:id/email-domains` | `{ domains: string[] }` — **owner만**, 전체 치환(소문자 host·중복 제거; `@`·공백 거부 → 400) |
| GET | `/api/clients/:id/agent-settings` | 멤버; `{ runtime, schedules }`. `runtime.org_wiki?: { git_repo_url }` — Space 공용 wiki(**Details** URL만; catalog/`km` id는 고정 `org-wiki`; Project 아님) |
| PUT | `/api/clients/:id/agent-settings` | `{ runtime?, schedules? }` — **owner만**; 부분 갱신 허용 |

### Projects

| Method | Path | 비고 |
| --- | --- | --- |
| GET | `/api/projects` | 내가 멤버인 목록; query `client_id` 선택. `created_at DESC, id DESC` |
| POST | `/api/projects` | `{ name, description?, client_id, git_repo_url?, repo_id?, mode? }` — client 멤버여야 함; 생성자 = project owner; `mode` 생략/null = unset |
| GET | `/api/projects/:id` | 멤버만 (`client_id`, `git_repo_url`, `repo_id`, `mode` 포함) |
| PATCH | `/api/projects/:id` | 멤버; `client_id` 변경 시 대상 client 멤버여야 함; `git_repo_url`/`repo_id`/`mode` 갱신 (`mode` null→unset; invalid→400) |
| DELETE | `/api/projects/:id` | owner만 |
| GET | `/api/projects/:id/members` | 소속 프로젝트 멤버 (`role`) + Space `lane`/`agent_type` 조인(읽기 편의; 쓰기는 Space People) |
| POST | `/api/projects/:id/members` | `{ user_id?, email?, role }` — project owner만 추가 (client 멤버여야 함). `user_id` 또는 `email` |
| PATCH | `/api/projects/:id/members/:userId` | `{ role? }` — project owner만; 마지막 owner 강등 불가 |
| DELETE | `/api/projects/:id/members/:userId` | project owner만 멤버 제거 (마지막 owner 제거 불가) |
| GET | `/api/projects/:id/statuses` | 멤버; `{ statuses: [{ key, label, category, sort_order }] }` 정렬순 |
| PUT | `/api/projects/:id/statuses` | **owner**; `{ statuses, migrate? }` 전체 교체. `category=backlog`·`done` 각 ≥1. 사라진 key에 티켓이 있으면 `migrate[oldKey]=newKey` 필수 |

### Tickets (task + milestone)

| Method | Path | 비고 |
| --- | --- | --- |
| GET | `/api/projects/:id/tickets` | query: `type`, `status`, `assignee_id` (`me` = 현재 사용자), `created_by` (`me` = 현재 사용자), `milestone_id`, `limit`, `cursor` (Cursor 페이징, `created_at DESC, id DESC`), `include_archived` (기본 제외: archived Done), `exclude_done` (`true`면 `category=done` 전부 제외; archived soft-filter보다 우선). 기본 정렬 `created_at DESC, id DESC` |
| POST | `/api/projects/:id/tickets` | `{ title, description?, type, status?, priority?, assignee_id?, due_at?, milestone_id?, date_from?, date_to?, created_by_owner? }`. 기본 `created_by`=세션 유저. `created_by_owner: true`이면 해당 프로젝트 `owner` 중 하나(`user_id` ASC 첫 행)를 `created_by`로 씀; owner 없으면 `400 no_project_owner`. `agent_event_log.actor_user_id`는 항상 세션 유저 |
| GET | `/api/tickets/:id` | 멤버만. 응답 `ticket`에 `blocker_ids: string[]`(dual-read) |
| PATCH | `/api/tickets/:id` | body에 `{ status, sort_order, priority, assignee_id, due_at, version? }` 포함. 버전 전달 시 불일치하면 `409 Conflict`; 성공 시 `version` 증가 및 변경 필드 `ticket_activities` 기록. **status가 바뀌면** 대상 컬럼 `sort_order = MAX+1`(클라이언트 `sort_order` 무시·맨 위); 같은 status에서만 body `sort_order` 적용(DnD). **status가 `category=done`으로 바뀌면** 이 티켓을 `blocker_id`로 갖는 FS 행을 제거하고, 후속이 남은 blocker가 없으며 `status=blocked`이면 **`in_progress`로 복귀**한 뒤 후속 `ticket_id`로 `ticket_updated` append(`dependency_cleared`, `unblocked_from`) |
| DELETE | `/api/tickets/:id` | **작성자(`created_by`) 또는 project owner만 삭제 가능** |
| GET | `/api/tickets/:id/dependencies` | 멤버; `{ blocker_ids, blockers: [{id,title,status,type}], blocking: [{id,title,status,type}] }` |
| PUT | `/api/tickets/:id/dependencies` | 멤버; `{ blocker_ids: string[] }` 전체 교체(동일 project만). 사이클→`400 dependency_cycle`; parent 혼동→`400 parent_not_fs`; 없는/타 project→`400 invalid_blocker`. description soft 마커 제거 |
| GET | `/api/tickets/:id/activities` | 티켓 변경 이력 (최신순) |
| GET | `/api/projects/:id/kanban` | `{ columns, statuses }` — 컬럼 키=project statuses 순서. 컬럼 안 `sort_order DESC, created_at DESC`(드래그 저장값 유지; **생성·status 변경**은 `MAX(sort_order)+1`로 맨 위). Backlog/List 세로 표시는 `created_at DESC`(Board `sort_order`와 분리). `category=done` 중 `updated_at`이 7일 초과인 건은 기본 제외(archived Done; `include_archived=true`로 포함) |
| GET | `/api/projects/:id/timeline` | date_from/date_to 있는 항목. 행 `date_from DESC`(축 LTR은 UI). **SPA Timeline 세그먼트는 제거됨(List로 통합)** — 엔드포인트는 당분간 호환 유지; deprecate는 별도 |

### Search

| Method | Path | 비고 |
| --- | --- | --- |
| GET | `/api/search` | query `q`(필수, trim 후 1자+), `limit`(기본 20, 최대 50). 내가 멤버인 client/project/ticket만. `clients`·`projects`는 `name LIKE %q%`, `tickets`는 `title LIKE %q%`. → `{ clients, projects, tickets }` |

### Comments / Files

| Method | Path | 비고 |
| --- | --- | --- |
| GET/POST | `/api/tickets/:id/comments` | `POST` 시 body Markdown의 `@Name` 토큰 → 아래 mention 규칙 |
| PATCH | `/api/comments/:id` | `{ body }` — 작성자 또는 project owner. `updated_at` 갱신. **agent_event_log 미적재** (status-board upsert / mention storm 방지) |
| DELETE | `/api/comments/:id` | 작성자 또는 project owner |
| POST | `/api/tickets/:id/files` | `multipart/form-data` field `file` → R2 + meta (소용량) |
| POST | `/api/tickets/:id/files/upload-url` | `{ filename, mime, size }` → 임시 PUT `upload_url` + `r2_key` |
| PUT | `/api/files/direct-upload/:token` | 바이너리 본문 → R2 (토큰 인증, 세션 불필요) |
| POST | `/api/tickets/:id/files/confirm` | 업로드 완료 후 D1 메타 저장 |
| GET | `/api/files/:id` | Worker R2 스트림 프록시. `Content-Disposition`: viewable MIME(`image/png|jpeg|gif|webp`, `application/pdf`, `text/plain`) → `inline`, 그 외(HTML/SVG 포함) → `attachment` |
| DELETE | `/api/files/:id` | 업로더 또는 owner; R2 객체도 삭제 |

### Agent outbox

| Method | Path | 비고 |
| --- | --- | --- |
| GET | `/api/agent/events` | query `after_id`, `limit`(기본 100, 최대 500), optional `client_ids`(콤마 또는 반복). **세션 인증 필수**(gateway 전용 시스템 유저로 로그인). `client_ids`가 있으면 **서버측** `WHERE client_id IN (…) AND keyset` — 클라이언트 필터 금지. 없으면 전 outbox(legacy). 응답 `{ events }` — 각 항목에 `client_id`, `payload`(JSON 객체). Worker→agent push 없음. |
| GET | `/api/agent/flow-gates` | 세션 필수. query optional `client_ids`. `{ in_progress, flow_active }` — 티켓 status EXISTS (`in_progress`; dual-loop 활성 컬럼). `client_ids`가 있으면 해당 Space `projects`로 스코프; 없으면 공장 전역(legacy). gateway 스케줄 게이트 전용. |
| GET | `/api/agent/runtime-config` | 세션 필수. query `client_names`(콤마/반복, 필수 1+). 멤버인 Space만. **Space People**(`lane`·`agent_type`)·Project `git_repo_url`/`repo_id`/`mode`·`client_agent_settings`를 **AgentsFile 동등** `{ factory_base_url, settings, prompts, repos, agents }`로 합성. 다중 Space: **runtime** 용량(`pool_size`·`max_active_per_persona`·`max_queue_per_persona`)=**max**, 주기(`debounce_ms`·`poll_interval_ms`)=**min**, `success_checks` 합집합·그 외 last-wins; **schedules**는 `id` 기준 1행으로 병합(`agents`/`gates`/`success_checks` 합집합, `cron`·`prompt` 불일치 → `400 schedule_conflict`). `repos[]` = Space project 중 `git_repo_url` 있는 행 + **`runtime.org_wiki`**(있으면 catalog에 upsert, SSOT·동명 project URL 덮어씀). sessions **persona** = staff lane 또는(`developer`/NULL) `users.name`; `repo_ids`/`primary_repo` = **자기 project만**(`repo_id`≡`name`/`persona`); **`km` → 고정 `org-wiki`만**. **`pm.roadmaps`** = `mode=development`+git project. `settings.client_ids` = resolve UUID. Worker→agent push 없음. |
| POST | `/api/agent/prompts` | body `{ project_id, target, prompt, ticket_id? }`. **세션 쿠키** 필수. 호출자와 `target` 해석 유저 **모두** 해당 `project_members`. `target`은 `users.name` 우선(대소문자 무시 exact) 또는 `users.id` UUID. `ticket_id`가 있으면 그 티켓은 `project_id` 소속이어야 한다. 성공 시 `agent_event_log`에 `event_type=manual_prompt`·`client_id`=`projects.client_id` 동기 append 후 `{ id, at }` (event 행). Worker→agent push 없음. |
| POST | `/api/agent/hitl-mail` | body `{ to, subject, text, from? }`. **세션 쿠키** 필수(gateway). Worker `HITL_EMAIL`로 HITL 메일 발송(gateway가 human persona `email`을 `to`로 넣음; agent 제외). `from` 기본 `HITL_MAIL_FROM` 또는 `hitl@didim.app`. 바인딩 미설정 시 `503 email_binding_unavailable`. |

티켓 create/update(필드 변경 시)/delete·코멘트 create 성공 시 Worker가 `agent_event_log`에 동기 append한다. 행마다 `client_id`를 `projects.client_id`에서 스냅샷한다(Space-sharded tail). `ticket_updated` payload에는 `changed_fields`와 함께 현재 `status` 스냅샷을 넣는다(gateway HITL 메일 등). FS 자동 해제 시 후속 티켓에 `ticket_updated`를 append하며 payload에 `dependency_cleared: true`, `unblocked_from: [blocker_id,…]`, 필요 시 `changed_fields`·`status`를 넣는다(전용 event_type 없음 — gateway 기존 assignee wake로 충분). tail은 `(at, id)` 키셋(`after_id`로 앵커); `client_ids` 필터 시 `(client_id, at, id)` 인덱스 경로. 라우팅·prompt는 gateway; 상세는 [agent/gateway/](agent/gateway/).

**On-demand prompt (`manual_prompt`):** 스케줄형 온디맨드 wake(계획 parent `24d399f1-9f7d-43c2-912b-9092834c6227`, Option A). outbox 행: `event_type=manual_prompt`, `project_id`, `client_id`=`projects.client_id`, `actor_user_id`=호출자, `assignee_user_id`=해석된 target, `ticket_id`=optional. `payload_json` 예: `{ "prompt": "…", "target": "sw-factory", "target_user_id": "…" }`. gateway는 `schedules[]`/`catch_up`과 같이 **`deliverTicketless`**로 배달한다(`ticket_id` 있으면 Active 스코프 deliver). **Active ticket 스코프:** `ticket_id`가 있으면 prompt에 Active로 넣고 agent는 factory-mcp로 **그 티켓만** 읽고 쓴다. `ticket_id`가 없거나 null이면 티켓리스 — 회신 SoR은 PVC chat·gateway 로그만(신규 chat 테이블·WebSocket 없음; fire-and-forget).

**Comment @mention:** `comments.body`에서 `@Handle` 토큰을 추출한다(`@pm`/`@PM` 동일). Handle은 `users.name`과 **대소문자 무시 exact** 매칭이며, 대상은 해당 티켓의 **project_members**만. 이메일 중간 `@`(직전이 영숫자)는 제외. 매칭된 `users.id`를 `comment_added` payload의 `mention_user_ids`에 넣어 gateway가 assignee와 함께 라우팅한다.

## 5. 첨부 업로드 흐름

1. **소용량 (기존):** `POST /api/tickets/:id/files` (multipart) → Worker가 R2 저장 및 D1 메타 INSERT.
2. **대용량 / Direct:**
   - 클라이언트가 `POST /api/tickets/:id/files/upload-url` 호출.
   - Worker가 권한 확인 후 `pending_uploads` 토큰과 PUT URL(` /api/files/direct-upload/:token`) 발급.
   - 클라이언트가 해당 URL로 바이너리 PUT → R2 binding 저장.
   - `POST /api/tickets/:id/files/confirm`으로 D1 `files` 메타 확정.
3. 열람/다운로드는 `GET /api/files/:id`로 멤버십 검증 후 스트림 응답. MIME allowlist면 `Content-Disposition: inline`(새 탭 렌더), 그 외·XSS 위험 타입(`text/html`, `image/svg+xml` 등)은 `attachment`.

## 6. 칸반·타임라인 및 데이터 관리

- 칸반 컬럼 = 해당 프로젝트 `project_statuses`(정렬순). 티켓 `status`는 그 `key` 중 하나여야 한다. 기본 생성 status = 첫 `category=backlog`.
- 드래그 저장 = `PATCH /api/tickets/:id` with `{ status, sort_order, version }`.
- 완료 티켓 관리: `category=done` 이고 `updated_at`이 **7일** 초과인 건은 archived Done으로 취급해 기본 **칸반·리스트**에서 제외. `include_archived=true`로 포함. (별도 status 컬럼이 아니라 조회 필터; `archivedDoneFilter` 공용.) Your work Assigned 등 전량 숨김은 리스트 `exclude_done=true`(`excludeDoneFilter`; soft-archive와 구분).
- 완료 티켓 물리 삭제: `category=done` 이고 `updated_at`이 **28일** 초과이면 같은 hourly Cron이 D1(+R2)에서 복구 없이 삭제한다(`DONE_PURGE_DAYS`). 컷오프는 done 유지 중 마지막 티켓 `updated_at`(코멘트만으로는 `tickets.updated_at`이 바뀌지 않음). 연결 리소스도 삭제: comments, files 메타+R2, pending_uploads(+R2), ticket_activities, ticket_dependencies, `agent_event_log` where `ticket_id`. HTTP `DELETE` 가드(작성자/owner)와 별개. 마일스톤 purge는 자식 티켓을 지우지 않고 `milestone_id` SET NULL; 태스크 purge는 부모 마일스톤을 지우지 않음.
- 타임라인 = `date_from`/`date_to`가 null이 아닌 ticket/milestone 목록. 요청에 값이 없으면 생성·status 전이 시 UTC date로 자동 채운다(`date_from`=backlog 최초 진입 또는 `created_at`, 미완료 `date_to`=오늘, done 최초 진입은 열린 자동값만 갱신). 수동 값은 덮지 않는다.
- 만료 세션은 Cron(`0 * * * *`) `scheduled` 핸들러가 `sessions.expires_at < now` 행을 삭제한다.
