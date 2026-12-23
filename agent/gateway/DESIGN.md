# Gateway Design

계약 정본: [ARCHITECTURE.md](../../ARCHITECTURE.md).  
상세·참고: [docs/](docs/) · [reference/](reference/).

GitHub 원본 개념: CursorBridge Listener / Router / DeferredDispatch / ResilientRunnerClient.

## 경계

| 함 | 안 함 |
|----|------|
| `agent_event_log` tail (`after_id`, optional `client_ids`) | 티켓 본문 해석·비즈니스 판단 |
| assignee / @mention / self-echo / debounce | MCP 호출 |
| prompt 조립 → cursor에 전달 | `add_comment` / `PATCH ticket` |
| 로컬 retry 큐 · `acked_id` checkpoint | SDK import / inference |
| `settings.schedules[]` 로컬 cron · catch-up | Worker Cron `schedule_tick` outbox |
| HITL mail (human blocked/approval 할당·mention → ops 메일) | SPA/API notifications 제품 · PM 메일 도구 · 제2 outbox 컨슈머 |

**갭(의도):** FS `dependency_cleared`는 Worker가 후속 `ticket_updated`로 append한다. gateway는 기존 assignee/`ticket_updated` 라우팅만 쓰며 전용 prompt 분기는 두지 않는다.

**HITL mail:** 동일 tick에서 (a) `ticket_updated`로 `status`가 `blocked`/`waiting_for_approval`인 채 **human에게 새로 할당**(`changed_fields`에 `status` 또는 `assignee_id`; 이미 해당 상태에서 title 등만 바뀌면 미발송), (b) `comment_added`의 human `@mention`만 메일 발송(mention 없는 단순 `comment_added`·기타 `ticket_updated`는 미발송). 본문 `Open:`은 `/browse/<ticket_id>` 링크, mention 메일은 `GET /api/tickets/:id/comments`로 찾은 해당 코멘트 본문(`comment:`)을 포함(실패 시 생략). kind: `approval`·`blocked`·`mention`. **수신자는 agents.yaml human의 `email`(담당 assignee / mention 대상)**. `type: sessions` agent는 감지·수신 모두 제외. 기본 경로는 Worker `POST /api/agent/hitl-mail`(`HITL_EMAIL`)이며, `HITL_GMAIL_*`가 모두 있으면 Gmail API. 활성화: `HITL_MAIL=1` 또는 `HITL_MAIL_TO` 존재(레거시 enable). 실패해도 `acked_id`는 막지 않는다. dedupe는 `data-dir/hitl-mail-sent.json`(TTL, key=`ticket:kind:email`). Subject/body는 human-facing labels.

## Layout

```
agent/gateway/
  README.md
  DESIGN.md
  docs/
  reference/
  scripts/      # build-native.sh (bun --compile)
  src/          # tail · router · prompts · dispatch · retry · loop · schedule-tick · catch-up · hitl-mail
  tests/        # mock cursor E2E + native binary smoke
  dist/         # sw-factory-gateway (gitignore; build artifact)
```

## 내부 모듈

| 모듈 | 대응 (GH) | 책임 |
|------|-----------|------|
| `tail` | Listener + tick | Worker `GET /api/agent/events?after_id=` (+ `client_ids` when `settings.client_ids` set; 네트워크 실패 시 짧은 재시도; `tick_error`에 `cause` 포함) |
| `router` | Router | 대상 persona, self-echo skip, mention |
| `prompts` | `bridge.json` prompts | 이벤트 타입별 템플릿 + Active ticket 스코프 |
| `dispatch` | RunnerClient | cursor `POST /sessions` · `/prompt` (localhost) |
| `retry` | ResilientRunnerClient | 409/5xx → `/data/gateway/retry/` 큐 |
| `checkpoint` | SQLite sessions/ready | `acked_id`는 accept 또는 409 busy/mutex hold 후 전진. 5xx는 정지. `last_catch_up_at` |
| `loop` | tick | pull → route → dispatch → checkpoint; stdout `msg: tick`의 `dispatched[]`에 `ticket_id`(이벤트 UUID, ticketless는 null) + `ticket_no`(UI issueKey, 예: SWF-EA2D) + `agent_id`(Cursor session) |
| `schedule-tick` | ScheduleTicker | 로컬 UTC cron · gates(`flow-gates?client_ids=`) · `(id, minute)` dedupe → 티켓리스 `POST /sessions` |
| `catch-up` | ReadyCatchupTicker | 기동 시 `prompts.catch_up` 1회 (sessions persona) |
| `manual-prompt` | (outbox) | `event_type=manual_prompt` → target resolve → `deliverTicketless`(티켓리스) 또는 Active 스코프 `deliverOne`; 동일 payload 분단위 claim dedupe |
| `hitl-mail` | (ops) | human HITL 감지 → Cloudflare Worker(`/api/agent/hitl-mail`) 또는 Gmail API send; ack 비차단 |

환경(선택): `HITL_MAIL=1`(또는 레거시 `HITL_MAIL_TO` 존재로 enable), `HITL_MAIL_FROM`(기본 `hitl@didim.app`), `HITL_GMAIL_*`, `HITL_MAIL_TTL_MS`(기본 1800000).

## Commands

```bash
# from repo root
npm run test:agent          # gateway(+cursor) node tests
npm test                    # backend workers + agent
npm run agent:cursor -- --config agent/cursor/reference/agents.yaml.sample --data-dir /tmp/swf-data --mock
npm run agent:gateway -- --config agent/cursor/reference/agents.yaml.sample --data-dir /tmp/swf-data/gateway

# 단일 네이티브 실행 파일 (bun build --compile; 런타임 Node 불필요)
npm run agent:gateway:build
# → agent/gateway/dist/sw-factory-gateway
# cross-compile 예: GATEWAY_COMPILE_TARGET=bun-linux-x64 npm run agent:gateway:build
./agent/gateway/dist/sw-factory-gateway --config agent/cursor/reference/agents.yaml.sample --data-dir /tmp/swf-data/gateway
```

환경: `GATEWAY_SESSION_COOKIE`, 선택 `FACTORY_LOGIN_EMAIL`+`FACTORY_LOGIN_PASSWORD`(있으면 Worker 401 시 재로그인해 메모리 쿠키 교체·60s throttle; `.env`는 갱신 안 함), 선택 `FACTORY_BASE_URL`, `CURSOR_API_KEY`(실 SDK; 없으면/`--mock`이면 mock), HITL Gmail 변수(위).

**Space shard (A14/A15):** 부트스트랩 `FACTORY_BASE_URL` + `CLIENT_NAMES` + `GATEWAY_SESSION_COOKIE` → `GET /api/agent/runtime-config`이 People/settings를 AgentsFile로 합성(`settings.client_ids` = resolve UUID; sessions `repo_ids` = name/persona↔project `repo_id` 자기 project만·`km`→`org-wiki`; `pm.roadmaps` = Space `mode=development`+git). 다중 Space 합성: runtime 용량=max·주기=min, schedules는 `id` 병합(cron/prompt 충돌 시 `schedule_conflict`). 레거시 `--config agents.yaml`도 가능. 생략/`[]` = 전 Space(legacy single-GW). 멀티 인스턴스 시 **배타 partition**(겹침·커버리지는 운영 계약; Worker lease 없음), 인스턴스마다 **별 PVC**·**별 세션 쿠키**·별 `acked_id`. events/flow-gates는 서버측 `client_ids` 필터만 사용. persona는 해당 Space `client_members`(`agent_type=sessions` + `lane`)여야 wake된다.

**배포:** Docker entrypoint·macOS `run-gateway.sh`는 `sw-factory-gateway` 바이너리가 있으면 그걸 쓰고, 없으면 기존 `tsx` 경로로 폴백한다. cursor/persona seed는 Node 유지(이미지에서 Node 제거는 별 범위).
