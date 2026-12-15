# Backend Design

Hono Worker API. 계약 정본: [ARCHITECTURE.md](../ARCHITECTURE.md).  
SPA IA: [frontend/ia/](../frontend/ia/).

스키마·REST 정본은 ARCHITECTURE. 이 문서는 도메인 범위·모듈 경계·설계 근거.

## Layout

- `src/index.ts` — Hono app + 시드 admin + `scheduled` (만료 세션 정리 + Done 28일 purge)
- `src/lib/done-purge.ts` — `DONE_PURGE_DAYS` 물리 삭제(연결 comments/files/R2/events)
- `src/env.ts` — Env 타입
- `src/lib/` — crypto, ids, cookies, seed-admin
- `src/middleware/auth.ts` — 세션 로드
- `src/routes/` — auth, admin, clients, projects, tickets, comments, files, agent
- `src/lib/agent-events.ts` — `agent_event_log` append 헬퍼
- `src/lib/mentions.ts` — comment `@Name` → `mention_user_ids` (project member, case-insensitive)
- `tests/` — Vitest (workers pool)

## Commands

```bash
# from repo root
npm test
npm run db:migrate:local
npm run dev
```

---

## 1. 설계 원칙

| 선택 | 이유 |
| --- | --- |
| REST `/api/{resource}` | SPA·캐시·HTTP 의미에 맞음 |
| 세션 쿠키 + D1 `sessions` | 브라우저 1st-party UI 우선 (계약 §2) |
| D1 TEXT UUID PK | 분산·병합·클라이언트 생성에 유리 |
| `project_statuses` (프로젝트별 key/label/category) | 보드 UX와 1:1; 프로젝트별 커스텀 |
| `entity_type` + `entity_id` | 코멘트·파일 폴리모픽 첨부 |
| R2 + `files` 메타 | 계약 §5; D1에 blob 금지 |
| `client_members` N:M | 멀티 클라이언트 |
| `project_members` + `owner`\|`member` | 역할 단순화 |
| `routes/` + 얇은 쿼리/가드 | 두꺼운 서비스 레이어 없음 |

**Fail-closed:** 멤버십 없으면 403.

---

## 2. 도메인 범위

| 도메인 | 채택 | 대응 | 비고 |
| --- | --- | --- | --- |
| users / auth | **Adopt** | `users`, `sessions`, `/api/auth/*`, `/api/admin/users` | 2FA·LDAP 제외. `is_admin` 시드 |
| clients | **Adopt** | `clients`, `client_members` | |
| projects | **Adopt** | `projects`, `project_members` | |
| tickets | **Adopt** | `tickets` | type·status·milestone·assignee·due_at·priority·version |
| ticket_dependencies | **Adopt** | FS 선행 1급 SoR; soft `<!-- blocked-by: -->`는 GET dual-read·PUT 시 strip (migrate 창) | parent=`milestone_id`와 분리; blocker `done`→후속 clear+`in_progress`+`ticket_updated`(`dependency_cleared`) |
| comments | **Adopt** | `comments` | ticket만; 스레드 Defer |
| files | **Adopt** | `files` + R2 | Direct Presigned Upload |
| ticket_activities | **Adopt** | `ticket_activities` | 필드 변경 이력 (M8) |
| agent_event_log | **Adopt** | `agent_event_log`, `GET /api/agent/events` | agent wake outbox (A1); UI History와 분리 |
| sprints | **Defer** | — | ROADMAP 후순위 |
| timesheets | **Exclude** | — | |
| calendar / notifications | **Exclude** | — | |
| canvas / ideas / wiki / goals | **Exclude** | — | |
| plugins / 전역 settings | **Exclude** | — | |
| 전역 RBAC / 계정별 CRUD 매트릭스 | **Exclude** | `is_admin` + `owner`\|`member`만 | |
| 전역 audit | **Exclude** | — | 티켓 이력만 유지 |
| access_tokens / PAT | **Exclude** | — | 세션만 |

### 2.1 티켓 이력 vs 전역 audit

| | `ticket_activities` | 전역 audit |
| --- | --- | --- |
| 범위 | **티켓 전용** 필드 변경 | 앱 전역 엔티티 활동 |
| UI | Issue History 탭 | Activity feed (없음) |
| 상태 | **구현됨** (M8) | Exclude |

컬럼: `ticket_id`, `actor_id`, `field`, `old_val`, `new_val`, `at`.

---

## 3. DB 스키마 설계

### 3.1 ER

```mermaid
erDiagram
  users ||--o{ sessions : has
  users ||--o{ client_members : joins
  clients ||--o{ client_members : has
  clients ||--o{ projects : owns
  users ||--o{ project_members : joins
  projects ||--o{ project_members : has
  projects ||--o{ tickets : contains
  users ||--o{ tickets : assigned_to
  tickets ||--o| tickets : milestone_of
  tickets ||--o{ comments : has
  tickets ||--o{ files : has
```

### 3.2 테이블 요약

승격된 DDL은 ARCHITECTURE §3이 정본. 설계 요지:

| 테이블 | 핵심 |
| --- | --- |
| `users` | `id` UUID, `email` UNIQUE, `password_hash`, `name`, `is_admin` 0\|1, `deleted_at` soft-leave |
| `sessions` | opaque cookie `id`, `user_id`, `expires_at` |
| `clients` | `name`, `description`, `created_by` + `client_members`(role) |
| `projects` | `client_id` NOT NULL + `project_members`(role만) · Space `client_members`에 `lane`/`agent_type` |
| `project_statuses` | 프로젝트별 칸반 컬럼 (`key`/`label`/`category` backlog\|active\|done / `sort_order`); 생성 시 v1 기본 9개 시드 |
| `tickets` | `type` task\|milestone; `status` = `project_statuses.key`; `priority`; `sort_order`; `milestone_id`; `assignee_id`; `due_at`; `date_from`/`date_to`; `version`; `created_by` |
| `comments` | `entity_type`+`entity_id` (MVP: ticket), `body`, `author_id` |
| `files` | `entity_type`+`entity_id`, `r2_key`, `filename`/`mime`/`size`, `uploaded_by` |
| `ticket_activities` | 티켓 필드 변경 로그 |
| `agent_event_log` | agent wake outbox (`client_id` Space 스냅샷; `ticket_id` FK 없음; A14 shard) |

칸반: 컬럼 = `project_statuses` 정렬순. `category=done`은 기본 최근 7일(`DONE_ARCHIVE_DAYS`)만 표시, 초과분은 archived Done. 28일(`DONE_PURGE_DAYS`) 초과 Done은 Cron이 티켓·연결 리소스를 물리 삭제(마일스톤↔자식 독립).  
타임라인: `date_from`/`date_to` NOT NULL (`GET …/timeline`). 비어 있으면 생성/PATCH에서 UTC date 자동 채움(요청 필드가 있으면 유지). 기존 행은 `0007_timeline_status_dates` 백필.

### 3.3 Exclude / Defer

**Exclude:** timesheets, calendar, notifications, canvas/ideas/wiki/goals, plugins, 전역 settings, PAT, 계정별 CRUD 매트릭스·전역 audit.  
**Defer:** sprints, 코멘트 스레드.

### 3.4 인덱스 (설계)

- `sessions(user_id)`
- `client_members(user_id)`, `project_members(user_id)`
- `projects(client_id)`
- `tickets(project_id, status, sort_order)`, `tickets(project_id, type)`, `tickets(milestone_id)`
- `tickets(assignee_id)`, `tickets(due_at)`
- `comments(entity_type, entity_id)`, `files(entity_type, entity_id)`

---

## 4. API 표면

프로토콜은 REST만. 상세 계약은 ARCHITECTURE §4.

### 4.1 Auth / Users

| REST | 비고 |
| --- | --- |
| `POST /api/auth/login` | 세션 발급; 미인증 `403 email_unverified` |
| `POST /api/auth/register` | 도메인∈`client_email_domains`; 메일 인증 pending(쿠키 없음) |
| `POST /api/auth/verify` | `{ token }` → 인증·Space member 합류·세션 |
| `POST /api/auth/resend-verification` | `{ email }` |
| `POST /api/auth/forgot-password` | `{ email }` → 리셋 메일(인증 계정); 항상 ok |
| `POST /api/auth/reset-password` | `{ token, new_password }` |
| `POST /api/auth/logout` | |
| `GET /api/auth/me`, `PATCH /api/users/me` | name/email. `user.is_admin` |
| `DELETE /api/users/me` | soft-delete(`deleted_at`)+세션 삭제; 마지막 admin → `last_admin` |
| `POST /api/auth/password` | `{ current_password, new_password }` |
| `GET /api/users/search?q=` | name/email 타입어헤드(`deleted_at IS NULL`). `q` ≥ 2, `limit` ≤ 20 |
| `GET/POST/PATCH/DELETE /api/admin/users[/:id]` | 플랫폼 admin. agent 계정 프로비저닝(즉시 verified)·soft-delete+멤버십 제거; human은 is_admin만 |
| `GET /api/search?q=` | 멤버십 범위 Issues/Projects/Spaces |

### 4.2 Clients

| REST | 비고 |
| --- | --- |
| `GET/POST /api/clients` | 목록 / 생성(**admin만**, 생성자=owner) |
| `GET/PATCH/DELETE /api/clients/:id` | 삭제=owner (projects CASCADE) |
| `GET /api/clients/:id/projects` | |
| `GET/POST /api/clients/:id/members` | POST `{ user_id?, email?, role }` — owner만 |
| `DELETE /api/clients/:id/members/:userId` | owner만 (마지막 owner 보호) |
| `GET/PUT /api/clients/:id/email-domains` | PUT owner만; 가입 허용 도메인 전체 치환 |

### 4.3 Projects

| REST | 비고 |
| --- | --- |
| `GET/POST /api/projects`, `GET/PATCH/DELETE /api/projects/:id` | 생성 시 `client_id`+멤버십+기본 statuses 시드; 삭제=owner |
| `GET/POST /api/projects/:id/members` | POST `{ user_id?, email?, role, lane? }` — project owner; client 멤버여야 함 |
| `PATCH /api/projects/:id/members/:userId` | `{ role?, lane? }` — owner; 마지막 owner 강등 불가 |
| `DELETE /api/projects/:id/members/:userId` | 마지막 owner 보호 |
| `GET/PUT /api/projects/:id/statuses` | 칸반 컬럼; PUT=owner (`migrate`로 티켓 재매핑) |

### 4.4 Tickets

| REST | 비고 |
| --- | --- |
| `GET /api/tickets/:id` | |
| `POST /api/projects/:id/tickets` | title, type, …; optional `created_by_owner: true` → `created_by` = project owner |
| `PATCH /api/tickets/:id` | status/sort/priority/assignee/due/`version` → 409 |
| `GET /api/projects/:id/tickets` | type, status, assignee_id, created_by, limit, cursor, `include_archived`, `exclude_done` |
| `GET /api/projects/:id/kanban` | `{ columns, statuses }`; 기본 최근 7일 `category=done` (초과분은 archived Done; list와 동일 필터) |
| `GET …/timeline` | |
| `DELETE /api/tickets/:id` | 작성자 또는 project owner |
| `GET /api/tickets/:id/activities` | 이력 |

### 4.5 Comments / Files

| REST | 비고 |
| --- | --- |
| `GET/POST /api/tickets/:id/comments` | |
| `PATCH /api/comments/:id` | 작성자 또는 owner; **이벤트 미적재** |
| `DELETE /api/comments/:id` | 작성자 또는 project owner |
| `POST /api/tickets/:id/files` | multipart (소용량) |
| `POST …/files/upload-url` · `…/confirm` | Presigned Direct Upload |
| `GET`/`DELETE /api/files/:id` | GET: MIME allowlist → `inline`, else `attachment` (`file-disposition`) |

### 4.6 Agent outbox

| REST | 비고 |
| --- | --- |
| `GET /api/agent/events` | `after_id`, `limit`, optional `client_ids`; 세션 필수; mutate append는 tickets/comments 경로 |
| `GET /api/agent/flow-gates` | `{ in_progress, flow_active }` EXISTS; optional `client_ids` Space 스코프; 세션 필수 |
| `GET /api/agent/runtime-config` | `client_names` → People/settings 합성 AgentsFile (A15). 다중 Space: runtime max/min·schedules `id` 병합(`schedule_conflict`) |
| `POST /api/agent/prompts` | `{ project_id, target, prompt, ticket_id? }` → `manual_prompt` append(`client_id`); 호출자·target project member |
| `POST /api/agent/hitl-mail` | `{ to, subject, text, from? }` → `HITL_EMAIL`(`send_email` 바인딩) 발송; 세션 필수 |

### 4.7 에러

| HTTP | 의미 |
| --- | --- |
| 401 | 세션 없음/만료 |
| 403 | 비멤버·권한 부족 |
| 404 | 없음 |
| 409 | 낙관적 락 충돌 |
| 400 | 검증 실패 |

---

## 5. 권한 모델

| 범위 | 역할 |
| --- | --- |
| 플랫폼 | `users.is_admin` (시드 1명+) |
| Client | `client_members.role` (`owner`, `member`) |
| Project | `project_members.role` (`owner`, `member`); `lane`/`agent_type`은 Space `client_members` |
| 계정별 CRUD | 없음 |

1. **Space 생성:** `is_admin`만. 가입 계정은 초대 전까지 멤버십 없음  
2. **Client:** 멤버십 필수; 삭제·멤버 관리 = `owner`만  
3. **Project:** 멤버십 필수; 생성 시 client 멤버; 삭제·멤버 관리 = `owner`만  
4. **Ticket/Comment/File 읽기·생성:** project 멤버  
5. **Ticket 수정:** project 멤버 + `version`  
6. **Ticket 삭제:** 작성자 또는 project `owner`  
7. **Comment/File 삭제:** 작성자(업로더) 또는 project `owner`
7b. **Comment PATCH:** 작성자 또는 project `owner` (이벤트 없음)

---

## 6. Worker 모듈 구조

```
backend/src/
  index.ts              # 앱 마운트
  middleware/auth.ts    # 세션 → user, 멤버십 가드
  routes/
    auth.ts
    admin.ts              # GET/POST/PATCH/DELETE /api/admin/users (agent CRUD)
    clients.ts
    projects.ts
    tickets.ts          # kanban + timeline + activities + agent append
    comments.ts         # agent append on create
    files.ts
    agent.ts            # GET /api/agent/events · POST /api/agent/prompts
  lib/
    agent-events.ts     # appendAgentEvent
    seed-admin.ts       # ADMIN_EMAIL/PASSWORD 시드
```

가드 순서: 세션 → 리소스 load → membership → owner/creator 검사 → 변이.

---

## 7. 구현 현황

| 항목 | 상태 | 로드맵 |
| --- | --- | --- |
| Auth / Clients / Projects / Tickets / Comments / Files 기본 | **구현됨** | M0–M5 |
| Client / Project 멤버 관리 | **구현됨** | M6 |
| assignee / due_at / priority / 삭제 가드 | **구현됨** | M6 |
| Cursor 페이징 · Done 기간 필터 · Presigned upload · 세션 Cron | **구현됨** | M7 |
| `version` 409 · `ticket_activities` | **구현됨** | M8 |
| `agent_event_log` · `GET /api/agent/events` | **구현됨** | A1 |
| `client_id` outbox · events/flow-gates `client_ids` | **구현됨** | A14 |
| runtime-config · agent_type · project git · Space agent-settings | **구현됨** | A15 |
| lane/agent_type on `client_members` (Space People) | **구현됨** | A16 |
| project `mode` + pm `roadmaps` compose | **구현됨** | A17 |
| Space Details `runtime.org_wiki` + km primary | **구현됨** | A18 |
| `POST /api/agent/prompts` → `manual_prompt` | **구현됨** | Option A |
| `GET /api/agent/flow-gates` · comment PATCH | **구현됨** | A8–A9 |
| 플랫폼 admin · Space 생성 가드 | **구현됨** | M9 |
| `project_statuses` · 동적 칸반 | **구현됨** | M10 |
| timesheets, calendar, notifications, canvas/ideas/wiki/goals, plugins, PAT | **Exclude** | — |

범위 변경 시: 이 문서 §2–§4 → ARCHITECTURE 승격 → TDD.

---

## 8. 유지 규칙

1. **계약 변경** = ARCHITECTURE만 수정.  
2. 도메인 범위·모듈 경계가 바뀌면 이 문서를 갱신한다.  
3. 스키마/REST 목록 정본은 ARCHITECTURE; 여기와 중복 기재하지 않는다.
