# Frontend — Pages (Prod)

각 화면: Layout · Behavior · Data/API · Connections.  
관리 전용 화면은 [admin.md](admin.md).

---

## F1. Auth — `/login`, `/register`, `/verify`, `/forgot-password`, `/reset-password`

**Layout:** 중앙 폼 (email, password, register 시 name). `/verify?token=` 자동 확인. `/forgot-password` 이메일만. `/reset-password?token=` 새 비밀번호.  
**Behavior:** login 성공 → `/`(또는 `?next=`). register 성공 → 메일 확인 안내. verify 성공 → `/`. forgot → 메일 안내(항상 동일). reset 성공 → `/login`.  
**API:** `POST /api/auth/login|register|verify|resend-verification|forgot-password|reset-password`, `GET /api/auth/me`.  
**Connections:** → Your work.

---

## F2. Projects — `/projects`

**Layout:** Top nav(사이드바 없음) + 제목 Projects + Create space · Create project + 검색 툴바 고정, 테이블은 `.page-scroll`(`.main` overflow hidden). 테이블 (Name, Space, Role).  
**Behavior:** 행 → `/projects/:id` (Overview). Create space → `POST /api/clients` 후 hub (**admin만**); Create project → space 선택 후 `POST /api/projects`. 비admin·무멤버십 빈 화면: admin 초대 안내. 목록 `created_at` DESC(동일 시각 `id` DESC).  
**API:** `GET /api/projects`, `GET /api/clients`.  
**Connections:** → Project Overview. Top nav **Projects**.

---

## F2b. Spaces — `/spaces`

**Layout:** Top nav + 제목 Spaces + Create space(**admin만**) + Client 테이블 (Name, Role). 제목·Create·검색 고정, 테이블 `.page-scroll`.  
**Behavior:** 행 → `/clients/:id`. 비admin은 Create space 없음. 목록 `created_at` DESC.  
**API:** `GET/POST /api/clients`.  
**Connections:** → Space hub. Top nav **Spaces**.

---

## F3. Your work — `/` (alias `/your-work` → `/`)

**Layout:** 탭 — Assigned to me | Created by me | Recently viewed | Overviews. Assigned/Created/Viewed = `.your-work-issues` 4열(Issue `minmax(0,1fr)` · Project · Status · Due); Overviews = `.your-work-overviews` 멤버십 프로젝트 섹션(프로젝트명 앞 `.overview-project-title` + `.overview-project-bullet` `aria-hidden` 블릿(•) → Overview 링크 · **In progress** · **Open milestones**, 각 상한 5). 헤더·탭은 고정, 그리드는 `.page-scroll`(`.main` overflow hidden 유지)로 세로 스크롤.  
**Behavior:** 이슈 행 → `/browse/:id`; Overviews 프로젝트명 → `/projects/:id`(Overview). Assigned/Created는 `created_at` DESC(동일 시각 id DESC). List API 기본도 DESC. Recently viewed 순서는 클라이언트 저장. 프로젝트 섹션 순서는 `GET /api/projects`(`created_at` DESC). **Assigned to me는 `category=done` 제외**(최근 done 포함; Created/Viewed·칸반은 비범위). 멤버십 없음은 전역 EmptyState; 섹션 내 In progress/Open milestones 0건은 `EmptyState variant=compact`(한 줄·짧은 안내, `.empty-state--compact`). 리스트 타이틀 열은 weight/tracking 완화 + 행 left inset·column-gap(`.overview-active-list`); 섹션 헤딩·empty는 `.overview-section` 가로 24px.  
**API:** `GET /api/projects`; tickets by `assignee_id=me&exclude_done=true` / `created_by=me` (ARCHITECTURE §4); Overviews는 프로젝트별 `GET …/kanban` + `GET …/tickets?type=milestone`(F4b와 동일 소스, 신규 aggregate 없음).  
**Connections:** → Issue · Project Overview. Top nav **Your work**. 로그인·로고 홈.

---

## F4. Space hub — `/clients/:id`

**Layout:** 좌측 Space Switcher + Space settings. 본문 Breadcrumb, 이름·설명, Create project, 프로젝트 테이블 (Name, Type).  
**Behavior:** 행 → `/projects/:id` (Overview). Space settings → `.../settings/details`. 프로젝트 테이블 `created_at` DESC.  
**API:** `GET /api/clients/:id`, `GET …/projects`, `POST /api/projects`.  
**Connections:** → Project Overview · Tickets · Space settings.

---

## F4b. Project Overview — `/projects/:id` (`?view=overview` 또는 view 없음)

**Layout:** 프로젝트 이름(`h1.overview-project-title` + `.overview-project-bullet` `aria-hidden` 블릿(•); CSS `::before` 금지 — a11y name 유지; breadcrumb 비범위), 설명(없으면 muted 한 줄), **In progress** (`project_statuses.category=active` 티켓 목록), **Open milestones** (`type=milestone` 중 `category=done`이 아닌 목록; 자식 수는 생략). 행 그리드 = key(보조) · **title(주)** · status(보조) — `.overview-active-list`(공용 `.tableish` 4열 미사용). 섹션 0건은 compact EmptyState; 타이틀 열 typography·left inset은 F3 Overviews와 동일(`.overview-section` 가로 24px).  
**Behavior:** 티켓 행 → issue 인스펙터. 사이드바 **Overview** 활성.  
**API:** `GET /api/projects/:id`, `GET …/kanban`, `GET …/tickets?type=milestone`.  
**Connections:** → Tickets · Issue.

---

## F5. Board — `/projects/:id?view=board`

**Layout:** Tickets 작업 뷰. 툴바(타이틀 + 세그먼트 탭 `Board|Backlog|List` + type 칩 `All|Task|Milestone`(URL `type=`) + 검색·•••) + **프로젝트 statuses 순서** 컬럼 + 카드. 컬럼(회색 서피스)은 툴바 아래 **잔여 뷰포트 높이를 채우고**, 카드가 넘치면 컬럼 본문만 세로 스크롤. 컬럼 폭·카드 높이는 breakpoint 상수(DS §3.4).  
**카드 규격:** 타입 아이콘 + 키(`MOB-F416`) + 우선순위 뱃지(High/Medium/Low 컬러 태그) + 고정 높이 `144px` · 제목 3줄 clamp/`…` + 마감일 태그 + 우측 정렬된 담당자 아바타.  
**Behavior:** 드래그(컬럼 드롭) → `PATCH` `{ status, version }` — 서버가 `sort_order = MAX+1`로 **맨 위**; 이후 같은 컬럼 DnD만 `sort_order` 조정. 카드 클릭 → **논모달 사이드 인스펙터** 오픈; type 칩은 클라이언트 필터 — kanban은 task-only이므로 milestone은 `GET …/tickets?type=milestone` 결과를 status별로 합침; Group by(assignee/milestone/type)는 **Defer**(IA만·미구현). 가로 스크롤(오버레이 페이드 없음). 티켓 생성은 탑바 **Create**(F14)만 — 컬럼 인라인 생성은 보류. 컬럼 안 **높은 `sort_order`가 위**(생성·status 변경 append는 맨 위).  
**API:** `GET …/kanban` (`columns`+`statuses`; task only; `category=done` 최근건 기본), `GET …/tickets?type=milestone`, `POST …/tickets`.  
**Connections:** → Issue · Settings Board.

---

## F6. Backlog — `?view=backlog`

**Layout:** 좌측 = `category=backlog` 이슈 리스트 + 우측 = 나머지 status. 빈 백로그는 EmptyState(제목+안내, CTA 없음). 티켓 생성은 탑바 **Create**(F14)만. 툴바(세그먼트·type 칩·검색) 고정, 패널 본문은 `.page-scroll`(`.main` overflow hidden).  
**Behavior:** 행 → issue 인스펙터; 인라인 status 변경(프로젝트 statuses); type 칩은 Board와 동일 클라이언트 필터·URL `type=`. Sprint 섹션은 Defer. 세로 목록은 **`created_at` 최신 위**(`ticketsNewestFirst`; Board `sort_order`와 분리).  
**API:** `GET …/kanban` 또는 tickets + statuses.  
**Connections:** → Issue.

---

## F7. Timeline — removed (merged into List)

**Status:** Tickets 세그먼트에서 제거. 레거시 `?view=timeline` → List fallback. 일정/마감은 List **Due** 컬럼(+ Issue `date_from`/`date_to`)으로 충분.  
**API:** `GET …/timeline`은 당분간 호환 유지(deprecate 별도). 간트 바·기간 드래그는 Non-goal(캘린더 뷰는 별 옵션).

---

## F8. List — `?view=list`

**Layout:** 테이블 Type | Title | Status(컬러 뱃지) | Assignee | Due | Priority(아이콘+태그) | Updated. Due는 `due_at` 우선, 없으면 `date_from`→`date_to`. 컬럼 표시 토글. 빈 리스트는 Backlog와 동일 EmptyState(제목 `List is empty` + 안내, CTA 없음). `type=milestone`이고 결과가 없으면 EmptyState 제목 `No milestones` + Create 안내(CTA 버튼 없음).  
**Behavior:** 행 → issue; 헤더 정렬(정렬 방향 화살표 표시); 툴바 type 칩 `All|Task|Milestone` → URL `type=` + 서버 `GET …/tickets?type=`(all이면 type 생략). 기본 표시 `created_at` DESC(페이징 커서 동일). Board와 동일 **Include archived Done** (기본 제외, 칸반과 같은 `include_archived` 필터).  
**API:** `GET …/tickets` (`include_archived`, 선택 `type`).  
**Connections:** → Issue.

---

## F9. Issue — `?issue=` / `/browse/:ticketId`

**Layout (Non-modal Inspector / Modal / Full):**

```
[ Type · Key · Status(커스텀 뱃지) · Priority(커스텀 뱃지) ]
[ Title (자동 개행 입력창, 클리핑 방지) ]
[ Description (읽기: Markdown 렌더 · 클릭 시 textarea 편집) ]
[ Activity: Comments | Details | Files | History ]
```

**인터랙션 규격:**
- **사이드 인스펙터 (`?issue=`):** 배경 딤(Backdrop) 없는 **논모달 패널**. 우측 480px 고정, 뒤쪽 보드/리스트와 실시간 동시 탐색 가능, 다른 카드 클릭 시 즉시 내용 갱신. 패널·이슈 오프너(카드/백로그·리스트 행)·다른 오버레이가 아닌 영역 mousedown → Esc/Close와 같이 닫고 `?issue=` 제거.
- **모달 (`?issue=&issueUi=modal`):** 중앙 집중 팝업 + 어두운 오버레이 딤.
- **전체 페이지 (`/browse/:ticketId`):** 메인 영역 가로 전폭. `.main`의 `overflow: hidden`(보드용)에 잘리지 않도록 `.issue-page`가 잔여 높이를 채우고 `.drawer-body`만 세로 스크롤. 우상단 닫기 아이콘 / Esc → 프로젝트 Board.
- **Activity tabs:** L→R 순서 **Comments → Details → Files → History**; 기본 선택 Comments. **Details** = properties(Status·Priority·Assignee·Due·Type·Project·Dates·**Parent**·**Children**·**Blocked by**) — persistent 우측 aside 없음(필드·삭제 액션은 Details 탭). History 행 = 변경 본문(주) · 시각(우측 보조) — `.history-list`(공용 3열 `.list-row` 미사용).
- **Behavior:** 인라인 저장 `PATCH` (낙관적 락 `version`); 투박한 네이티브 `<select>` 대신 커스텀 상태/우선순위 팝오버; 댓글 CRUD; 파일 업로드/다운로드/삭제; 삭제 시 작성자/owner만 가능; Esc로 닫기(page 포함 → Board). **Parent / Children / Blocked by picker:** 최근 7일·`exclude_done` 후보 콤보(+ UUID 붙여넣기·필요 시 `/api/search` typeahead); Parent=`PATCH milestone_id`(Clear 유지); Children=title 생성 + 기존 티켓 콤보 연결(`get`→`PATCH milestone_id` OCC); Blocked by=`PUT …/dependencies`(self·중복 제외). 행 표시는 **title**만(UUID 접두 없음; Link/`title` attr은 전체 id). milestone 행은 `TypeIcon` + brand-subtle 배경, task는 아이콘·배경 없음. parent와 FS blocker 축 분리 유지. Board/List 트리·필터 그룹은 이 범위 밖.
- **Comments order:** 작성 폼 바로 아래에 **최신 → 오래된** 순으로 표시(`commentsNewestFirst`). API `GET …/comments`는 ASC 유지(agent/MCP 호환); FE 표시만 DESC.
- **Body format:** description·comment `body`는 Markdown(GFM) 정본([ARCHITECTURE §1.16](../../ARCHITECTURE.md)). 읽기는 공통 `RichContent`(sanitize); 편집·작성은 textarea(MD).  
**API:** tickets (`milestone_id` query·PATCH), comments, files, dependencies; History는 `GET /api/tickets/:id/activities`.  
**Connections:** ← Board · List · Search · Your work.

---

## F10. Filters — `/filters`, `/filters/:id`, `/filters/new`

**Layout:** 필터 목록(이름, starred, owner) / 빌더(project, type, status, assignee, text) / 결과 이슈 테이블. 제목·Create는 고정, 본문은 `.page-scroll`.  
**Behavior:** 저장·복제·삭제·star; 결과 행 → issue.  
**Data:** Prod — localStorage (`lt_saved_filters`)로 저장·실행; 서버 `saved_filters` 승격은 후속.  
**API:** 실행은 `GET …/tickets` query (+ 클라이언트 text 필터).  
**Connections:** → Issue. Top nav에는 없음 — Search에서 **Saved filters**로 진입.

---

## F12. Teams — `/teams`

**Layout:** People 테이블 (name, email, Spaces/Projects 소속 요약). 검색. 제목 고정, 테이블 `.page-scroll`.  
**Behavior:** 행 → 해당 사용자가 속한 Space/Project 목록 패널; Add to project(owner 컨텍스트).  
**API:** members 목록 API 보강(설계: `GET /api/people` = 내가 볼 수 있는 멤버 합집합).  
**Connections:** → Space/Project People. Top nav에는 없음 — Space settings **People**.

---

## F13. Search — `/search?q=`

**Layout:** 통합 결과 섹션: Issues / Projects / Spaces.  
**Behavior:** Top nav 검색·⌘K → `/search?q=`; 디바운스 재조회; 행 → issue/project/space.  
**API:** `GET /api/search?q=` (ARCHITECTURE §4).  
**Connections:** → Issue · Project · Space. Saved filters → F10. Top nav Search.

---

## F14. Quick Create (모달, 전역)

**Layout:** 컴팩트 모달 (`max-width: 540px`). 빈 여백 낭비 없이 핵심 필드(Project, Work type, Summary, Description, Assignee, Priority)가 조화롭게 배치된 밸런스 그리드.  

| 필드 | 필수 | 비고 |
| --- | --- | --- |
| Project | ✓ | 현재 프로젝트 기본 선택 |
| Type | ✓ | Task / Milestone |
| Summary | ✓ | 한 줄 타이틀 |
| Priority | — | Medium 기본 |
| Assignee | — | 미지정 기본 |
| Description | — | 내용 입력 |
| Due date | — | 마감일 |
| Status | — | **Backlog 기본** (compact도 이 값으로 POST; expand에서 변경 가능) |
| Attachments | — | 다이얼로그 내 붙여넣기(Ctrl/⌘+V, 화면 캡처) · 드롭 · 파일 선택 → 목록(✕ 제거) |

Attachments는 티켓 `POST` 성공 후 순차 업로드(`>256KB`는 direct upload, IssuePanel과 동일). 업로드 실패해도 티켓은 유지한 채 issue를 연다(패널 Files 탭에서 재첨부).

expand / dock(선택) / Esc. 성공 → 보드 Backlog 컬럼에 카드 + issue 오픈.

---

## F15. Create Space / Create project (모달)

- Space: name, description → `POST /api/clients` (**플랫폼 admin만**)
- Project: name, description, client_id 고정 → `POST /api/projects`

---

## F16. Agent prompt compose (모달, project workspace)

**Layout:** Tickets 툴바 **Prompt agent** → 컴팩트 모달 (`create-dialog` 패턴). 필드: Target(project member `name`) · Prompt(textarea) · optional Ticket scope 표시.

| 필드 | 필수 | 비고 |
| --- | --- | --- |
| Target | ✓ | `GET …/members` 목록; 전송 값은 member `name`(또는 id) |
| Prompt | ✓ | 자유 텍스트; 성공 후 응답 대기 UI 없음 |
| Ticket | — | Issue 컨텍스트에서 열면 현재 `ticket_id` 기본; Tickets 툴바에서 열면 omit |

**Behavior:** 세션 쿠키로 `POST /api/agent/prompts` `{ project_id, target, prompt, ticket_id? }` fire-and-forget. 성공 → `{ id, at }` ack(인라인). 실패 → 4xx `error` 메시지. 실시간 chat/WebSocket/폴링 금지.  
**API:** `POST /api/agent/prompts` ([ARCHITECTURE §4](../../ARCHITECTURE.md)).  
**Connections:** ← Tickets 툴바 · Issue 헤더 **Prompt agent**(optional `ticket_id`).

---

## 화면 연결 요약

```mermaid
flowchart LR
  F2b[F2b Spaces] --> F4 --> F4b[F4b Overview]
  F2[F2 Projects] --> F4b
  F4b --> F5
  F5 --- F6
  F5 --- F7
  F5 --- F8
  F5 --> F9
  F3 --> F9
  F13 --> F10
  F10 --> F9
  F13 --> F9
  F4 --> AdminS[Space settings]
  F5 --> AdminP[Project settings]
```
