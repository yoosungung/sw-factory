# E2E Design

SPA + Worker API를 **Playwright Chromium**(번들/CfT 브라우저)으로 검증한다. 시스템 Chrome/Safari를 쓰지 않는다.

macOS + Chromium 조합에서 Playwright 기본 `fill`/`click`이 hang 되는 경우가 있어, `helpers.ts`는 DOM `input`/`click`/`requestSubmit`으로 조작한다.

## 범위

| 스펙 | 검증 |
| --- | --- |
| `smoke.spec.ts` | health · 로그인 가드 · favicon/apple-touch-icon 자산 · register/login(도메인 허용+verify; `EXPOSE_VERIFY_TOKEN=1`) · 비admin Create space 숨김 |
| `happy-path.spec.ts` | admin Space → Project → 탑바 Create가 Backlog에 이슈 생성 · compact Create Description 저장 · Create 첨부(붙여넣기·파일 선택 → Files 탭) · Issue 패널 · Markdown description 렌더 · settings · Issue Details Parent/Children(id+name, 자식 생성 시 `milestone_id`) |
| `nav.spec.ts` | UX0 라이트 크롬 토큰 · Top nav 직접 링크 (Spaces · Projects · Your work) · 프로젝트 목록→보드 |
| `ux-nav.spec.ts` | UX1: view-segment 단일 소스 · space switcher · settings hideSidebar · UX5 Overview vs Tickets · Create project description · Space settings 좌측 · type 칩(Board/List)+Overview Open milestones |
| `ux-polish.spec.ts` | UX2 Backlog/List EmptyState 동일 형태(CTA 없음) · `?view=timeline`→List fallback · UX3 non-modal inspector · UX4 mobile hamburger(+ 프로젝트 Work/Settings 드로어) · 접힌 사이드바 아이콘 레일 · 접기/펴기·이슈 닫기/전체페이지 아이콘 전용 |
| `fe3-fe5.spec.ts` | Your work(`.page-scroll`) · Search · Account · Filters · History · Board Settings 커스텀 컬럼 |
| `projects-newest.spec.ts` | `/projects` 헤더 고정 스크롤 · List/Board 최신 티켓이 위 · Backlog/List `.page-scroll` |
| `admin.spec.ts` | 시드 admin `/admin` · `.page-scroll` 사용자 테이블 · Space 생성 · 이메일 초대 |
| `agent-prompt.spec.ts` | Tickets 툴바 Prompt agent → `POST /api/agent/prompts` ack · Issue 헤더 `ticket_id` 스코프 |
| `agent-runtime-settings.spec.ts` | A15/A16 Space Agent runtime(schedules UI) · Space People Lane/Agent · Project git |

API 단위 테스트는 `npm test`(Vitest). E2E는 브라우저 플로우만.

## 언제 쓰고 언제 돌리나

| 시점 | 할 일 |
| --- | --- |
| **개발 중** (UI·플로우 변경) | 해당 플로우를 `e2e/*.spec.ts`에 **시나리오로 추가·갱신** (helpers 재사용) |
| **마일스톤 종료** (`ROADMAP` → done 직전) | `npm test` + **`npm run test:e2e`** 전체 green 확인 |

워크플로 정본: [AGENTS.md §2](../AGENTS.md) · 게이트: [ROADMAP 진행 규칙](../ROADMAP.md).

## Commands

```bash
# 최초 1회: Chromium(+headless shell) 설치
npm run test:e2e:install
# CDN이 막히면 DESIGN 하단 수동 설치 참고

npm run test:e2e          # headless (Playwright Chromium)
npm run test:e2e:headed   # headed
npm run test:e2e:ui       # Playwright UI
```

`PLAYWRIGHT_BASE_URL`이 있으면 기존 서버를 쓰고, 없으면 `db:migrate:local` + `dev`(5173)를 띄운다.

## 수동 브라우저 설치 (CDN timeout 시)

Playwright revision은 `npx playwright --version` / 에러 메시지 기준(현재 chromium-1243). Chrome for Testing 빌드:

```bash
export PLAYWRIGHT_BROWSERS_PATH="${PLAYWRIGHT_BROWSERS_PATH:-$HOME/Library/Caches/ms-playwright}"
VER=153.0.8010.12   # install 실패 로그의 CfT 버전과 맞출 것
REV=1243
mkdir -p "$PLAYWRIGHT_BROWSERS_PATH"
curl -L -o /tmp/chrome.zip \
  "https://storage.googleapis.com/chrome-for-testing-public/${VER}/mac-arm64/chrome-mac-arm64.zip"
curl -L -o /tmp/chrome-headless.zip \
  "https://storage.googleapis.com/chrome-for-testing-public/${VER}/mac-arm64/chrome-headless-shell-mac-arm64.zip"
unzip -qo /tmp/chrome.zip -d "$PLAYWRIGHT_BROWSERS_PATH/chromium-${REV}"
unzip -qo /tmp/chrome-headless.zip -d "$PLAYWRIGHT_BROWSERS_PATH/chromium_headless_shell-${REV}"
```

이후 동일 셸에서 `PLAYWRIGHT_BROWSERS_PATH=... npm run test:e2e`.

