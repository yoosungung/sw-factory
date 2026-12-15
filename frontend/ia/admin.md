# Frontend — Admin / 관리 (Prod)

Space/Project settings·People을 **멤버십 모델**(`owner`\|`member`)로 구현한다.  
플랫폼 권한은 `users.is_admin` **한 비트**만 — 계정별 CRUD 매트릭스·플러그인·전역 settings·PAT는 Exclude.

관리 UI는 **빈 stub 금지**. owner가 아니면 읽기 전용 또는 메뉴 숨김. Create space(`/`·`/spaces`)·`/admin`은 `is_admin`만.

---

## 1. 권한 매트릭스 (UI)

| 기능 | 가입만 | member | owner | 플랫폼 admin |
| --- | --- | --- | --- | --- |
| Space/Project 조회·이슈 CRUD* | — | ✓ (초대된 범위) | ✓ | ✓ (멤버인 범위) |
| Space 생성 | — | — | — | ✓ |
| Space/Project 이름·설명 수정 | — | ✓ | ✓ | ✓ |
| People 초대·역할 변경·제거 | — | — | ✓ | ✓ (owner인 Space) |
| Space/Project 삭제 | — | — | ✓ | ✓ (owner인 Space) |
| `/admin` 계정 목록·is_admin·agent CRUD·봇 암호 | — | — | — | ✓ |
| Account 본인 프로필 | ✓ | ✓ | ✓ | ✓ |

\*이슈 삭제는 **작성자(`created_by`) 본인 또는 프로젝트 `owner`만** 가능 (ARCHITECTURE §1.7 계약).

---

## 2. Platform admin — `/admin`

**Layout:** Top nav(사이드바 없음). 제목·**Create agent**·**Rotate bot password** 툴바는 `.page-header`에 고정, Users 테이블은 `.page-scroll`(`.main` overflow hidden 유지)로 세로 스크롤. 컬럼: name, email, kind, is_admin, created_at + admin 토글; agent 행은 Edit/Delete.  
**Behavior:** 비admin → `/`. 마지막 admin 강등 시 에러 표시. Space 생성은 `/`·`/spaces`만(여기 없음). **Create agent** → name/email만 → `POST /api/admin/users` (`account_kind=agent`, 공유 봇 암호·즉시 verified). **Rotate bot password** → 새 암호(≥8) → `POST /api/admin/agent-bot-password` → 응답 평문 **한 번만** 표시(복사 후 gateway/`PERSONA_PASSWORD` 갱신 안내). Kind 전환(Make agent / Make human; agent 전환 시 공유 암호 적용). agent Edit → name/email만(암호 필드 없음). Delete → soft-delete + 멤버십 제거(human 삭제 버튼 없음).  
**API:** `GET/POST/PATCH/DELETE /api/admin/users[/:id]`, `POST /api/admin/agent-bot-password`.  
**Connections:** Avatar ▾ **Admin**.

시드 계정: `.dev.vars` `ADMIN_EMAIL` / `ADMIN_PASSWORD` (로컬 기본 `admin@localhost`). 공유 봇 암호: `PERSONA_PASSWORD`(gateway와 동일 값).

---

## 3. Space settings — `/clients/:id/settings/*`

Space/사이트 관리 축소.

### 3.1 Details — `.../details`

**Layout:** name, description, **org-wiki URL**만(catalog/`km` id 고정 `org-wiki`). 본문(`.settings-form`) max-width **720px**.  
**API:** `GET/PATCH /api/clients/:id` + owner는 `PUT .../agent-settings`로 `runtime.org_wiki={ git_repo_url }` 저장(schedules 유지).  
**Connections:** ← Space hub.

### 3.2 People — `.../people`

**Layout:** 멤버 테이블 (name, email, Access, **Lane**, **Agent**), Add people(검색→선택), role/lane/agent_type 셀렉트, Remove. 제목은 고정, 테이블은 `.page-scroll`.  
**Behavior:** name/email **검색 타입어헤드**로 가입 계정을 골라 `user_id`로 추가; 마지막 owner 제거 금지. **Lane**·**Agent type**은 Space SSOT(모든 프로젝트에 적용).  
**API(ARCHITECTURE §4):**

| Method | Path |
| --- | --- |
| GET | `/api/users/search?q=` | 후보 검색 (`q` ≥ 2) |
| GET | `/api/clients/:id/members` | `role`, `lane`, `agent_type` |
| POST | `/api/clients/:id/members` | `{ user_id?, email?, role, lane?, agent_type? }` |
| PATCH | `/api/clients/:id/members/:userId` | `{ role?, lane?, agent_type? }` |
| DELETE | `/api/clients/:id/members/:userId` |

owner만 멤버 추가/변경/제거 가능. 마지막 owner는 제거할 수 없음.

### 3.3 Email domains — `.../email-domains`

**Layout:** 허용 도메인 목록(host만, 예 `didim.com`) + 추가/제거, 저장. owner만 편집. 본문 max-width **720px**.  
**Behavior:** 등록된 도메인으로 공개 가입·메일 인증 후 이 Space에 `member` 자동 합류.  
**API:** `GET/PUT /api/clients/:id/email-domains`.

### 3.4 Agent runtime — `.../agent-runtime`

**Layout:** pool 요약; **schedules = 목록 + 상세(1건)** — `agents`(체크+이름 가로)·`gates`(체크+이름+설명 한 줄×2), 제목은 필드와 같이 소문자. owner만 저장. 본문 max-width **720px**(schedules wide 960).  
**Behavior:** gateway runtime-config. org-wiki는 **Details**. Product repos는 Project Details.  
**API:** `GET/PUT /api/clients/:id/agent-settings` `{ runtime, schedules }`.

### 3.5 Danger zone — `.../danger`

**Layout:** 삭제 확인(이름 재입력). 본문(`.settings-form.danger-block`) max-width **720px**.  
**API:** `DELETE /api/clients/:id` (CASCADE projects). owner only.

---

## 4. Project settings — `/projects/:id/settings/*`

Project settings (Details / People).

### 4.1 Details — `.../details`

**Layout:** name, description, parent Space(client) 표시·변경(대상 Space 멤버십 필요), optional **git_repo_url** / **repo_id**(agent catalog), **mode**(미설정/개발/운영 → `null`/`development`/`operations`; pm roadmaps는 개발만). 본문(`.settings-form`) max-width **720px**.  
**API:** `GET/PATCH /api/projects/:id` (`git_repo_url`, `repo_id`, `mode`).

### 4.2 People — `.../people`

Space People와 동일 UX이지만 **Access(role)만** (Lane/Agent는 Space settings). 초대는 해당 Space 멤버만.  
**API(ARCHITECTURE §4):**

| Method | Path | 비고 |
| --- | --- | --- |
| GET | `/api/projects/:id/members` | `role` (+ Space `lane`/`agent_type` 조인 읽기) |
| POST | `/api/projects/:id/members` | `{ user_id?, email?, role }` (project owner만; 해당 client 멤버여야 함) |
| PATCH | `/api/projects/:id/members/:userId` | `{ role? }` (project owner만) |
| DELETE | `/api/projects/:id/members/:userId` | project owner만 (마지막 owner 보호) |

생성 시 creator=owner는 현 계약 유지. PM 배정: Space `lane`(project members GET 조인 또는 Space People).

### 4.3 Board — `.../board`

**Layout:** 프로젝트 status 목록 편집(label · category · 순서). 기본 9컬럼(Backlog→…→Done + Blocked/Waiting). 본문(`.settings-form`) max-width **720px** (컬럼 행 그리드 여유).  
**Behavior:** owner만 추가·이름변경·순서변경·삭제 후 Save → `PUT /api/projects/:id/statuses` (`migrate`로 티켓 재매핑). 멤버는 읽기 전용.

### 4.4 Danger zone — `.../danger`

**Layout:** 삭제 확인(이름 재입력). 본문(`.settings-form.danger-block`) max-width **720px**.  
**API:** `DELETE /api/projects/:id`. owner only.

---

## 5. Account — `/account`

계정 프로필. 제목(`h1`) 고정, 본문은 `.page-scroll` + `.settings-form`(~720px). 좌측 settings nav 없음 — Profile / Security / Sessions / Danger zone을 `h2` 섹션으로 한 스크롤에 둔다. 본문 거터: `.page-header`와 같은 **24px** 좌·우 + 하단 **24px** (`.page-scroll:not(.settings-main) > .settings-form`).

| 섹션 | 필드 | API |
| --- | --- | --- |
| Profile | name, email · dirty 전 Save 비활성 · 섹션별 `.ok`/`.error` | `GET /api/auth/me`, `PATCH /api/users/me` |
| Security | current + new + confirm · `minLength≥8` · 성공 시 필드 클리어 | `POST /api/auth/password` |
| Sessions | 현재 세션 Log out만(목록 Defer) | logout |
| Danger zone | email 타이핑 confirm → Leave account · soft-delete | `DELETE /api/users/me` |

**Leave account:** `users.deleted_at` soft-delete + 세션 전량 폐기. 재가입(같은 email register+verify)은 같은 `users.id` 재활성. 마지막 플랫폼 admin은 거부(`last_admin`). Hard-delete / TTL purge / 멤버십·콘텐츠 재배정은 Non-goal.

**넣지 않음:** 2FA, API tokens, 알림 설정, LDAP, 본인 `is_admin` 변경 (Exclude).

---

## 6. Teams 디렉터리와의 관계

`/teams`([pages F12](pages.md))는 **조회·점프** 허브(Top nav 없음). Space settings **People**이 진입점.  
실제 권한 변경은 항상 Space/Project **People** 설정에서 수행(프로젝트 단위 위임). 플랫폼 계정 목록은 `/admin`.

---

## 7. 관리 IA (사이드 내비)

Space settings:

```
Details          ← + org-wiki URL (owner save; id=org-wiki)
People
Email domains
Agent runtime   ← schedules / pool (owner)
───
Danger zone
```

Project settings:

```
Details          ← + git_repo_url / repo_id
People           ← access role only (lane/agent → Space)
Board
───
Danger zone
```

---

## 8. Backend 승격 체크리스트 (관리 Prod)

ARCHITECTURE·[backend/DESIGN.md](../../backend/DESIGN.md) 승격 현황:

1. Client/Project **members CRUD** REST — **승격 완료** (ARCHITECTURE §4 / M6)
2. `assignee_id`, `due_at`, `priority`, `version` — **승격 완료** (ARCHITECTURE §3, §4 / M6)
3. 티켓 삭제 권한 가드 (작성자 or owner) — **승격 완료** (ARCHITECTURE §1.7 / M6)
4. `PATCH /api/users/me`, password change, `DELETE /api/users/me` soft-leave — **구현됨**
5. 플랫폼 `is_admin` · Space 생성 가드 · `/api/admin/users` — **구현됨** (M9)
6. People 초대 `email`/`user_id` + `GET /api/users/search` 타입어헤드 — **구현됨**
7. People 디렉터리 `GET /api/people` — 설계 검토

Exclude: 플러그인 마켓, 시스템 settings 키-값, PAT 발급 UI, 계정별 CRUD 매트릭스.
