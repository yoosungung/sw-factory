# Agent local run

`.env` / `.local-data` / [`../agents.yaml`](../agents.yaml) 공유.  
예제: [`../env.example`](../env.example) · [`../agents.yaml.example`](../agents.yaml.example).  
이미지: [../docker/](../docker/). Native 상세: [../../scripts/README.md](../../scripts/README.md).

```bash
cd deploy/local
cp ../env.example .env
# PERSONA_PASSWORD 설정 (≥8)
./register-agent-users.sh   # factory users 생성 → agents.yaml user_id 기입
./obtain-cookie.sh          # gateway용 (admin/human 로그인)
./seed-personas.sh          # sessions 쿠키·mcp·MEMORY + ensureRepos

# Native (Vite + cursor + gateway, Docker 아님)
./run-local.sh                 # → scripts/run-local.sh
./run-local.sh remote-ticket   # 원격만 · Vite/migrate 없음
./stop-local.sh

# 또는 Docker 컨테이너
./run-docker.sh
./stop-docker.sh
```

루트: `npm run local:run` · `local:run:remote-ticket` · `local:stop`.

상시 호스트 KeepAlive: macOS [../../scripts/macos/README.md](../../scripts/macos/README.md) · Linux [../../scripts/linux/README.md](../../scripts/linux/README.md) (`local:run`과 동시 사용 금지).

## Agent `user_id` 등록

`agents.yaml`의 `user_id`는 **factory `users.id`(UUID)** 다. gateway가 이벤트 assignee/mention과 이 값을 맞춰 persona에 prompt를 보낸다.

1. **계정 생성** — Space settings **Email domains**에 봇 메일 도메인(예 `example.com`)을 먼저 등록한 뒤 `POST /api/auth/register` + 메일 인증.  
   편의 스크립트: `./register-agent-users.sh` (로컬은 `EXPOSE_VERIFY_TOKEN=1`로 verify까지 수행하고 `user_id`를 덮어씀).  
   직원 세션(`pm`/`km`/`ta`/`qa`/`aa`/`mm`)·IC·`candidate` 등 **yaml에 있는 모든 agent**가 대상이다.  
   `PERSONA_PASSWORD`는 seed와 동일한 봇 비밀번호.
2. **이미 있는 human** (예: `suyoo@didim.com`) — 스크립트에 `SKIP_HUMAN=1`을 주고, id는 D1에서 조회해 yaml에 수동 기입:
   ```bash
   npx wrangler d1 execute sw-factory --remote --command \
     "SELECT id, email, name FROM users WHERE email='suyoo@didim.com'"
   ```
3. **Space/Project 멤버십** — 도메인 매칭 Space에는 verify 시 `member`로 자동 합류한다. 그 외 Space/Project는 People 초대가 필요하다 ([ARCHITECTURE](../../ARCHITECTURE.md) §1.15).
4. **시드** — Pod 기동(`seed-cookies-cli`) 또는 `./seed-personas.sh`가 email+`PERSONA_PASSWORD`로 **`type: sessions` persona마다**(포함: `mm`) 로그인·쿠키·mcp·MEMORY/skills·`repo_ids` ensure를 한다. `GATEWAY_SESSION_COOKIE`는 gateway 폴링용이라 `secrets/session.cookie`를 대신하지 않는다.

| 스크립트 | 역할 |
|----------|------|
| `./register-agent-users.sh` | register(+login resolve) → `agents.yaml` `user_id` |
| `./obtain-cookie.sh` | gateway 로그인 → `.env` |
| `./seed-personas.sh` | sessions persona 쿠키·mcp·MEMORY/skills·repos (`AGENT_APP_ROOT=/app` → 컨테이너용 mcp 절대경로) |
| `./run-local.sh` | Native 기동 (→ `scripts/run-local.sh`; `remote-ticket` 인자 가능) |
| `./stop-local.sh` | Native 중지 (→ `scripts/stop-local.sh`) |
| `./run-docker.sh` | Docker 기동 |
| `./stop-docker.sh` | Docker 중지·삭제 |

작업 파일(gitignore): `./.env` · `../agents.yaml` · `./.local-data/` → 컨테이너 `/data`.

| 변수 | 필수 | 설명 |
|------|------|------|
| `FACTORY_BASE_URL` | 예 | 기본 `https://factory.didim.app` |
| `GATEWAY_SESSION_COOKIE` | gateway 시 | `lt_session=…` |
| `PERSONA_PASSWORD` | register/seed/기동 | 봇 계정 공유 비밀번호 (≥8). 기동 시 persona별 쿠키 |
| `SEED_PERSONA_COOKIES` | 아니오 | `0`이면 기동 시 로그인 생략 (기본 `1`) |
| `CURSOR_API_KEY` | 실 SDK 시 | 없으면 mock |
| `AGENT_BACKEND` | 아니오 | `mock` 강제 |
| `AGENTS_FILE` | 아니오 | 기본 `deploy/agents.yaml` |
| `SKIP_HUMAN` | 아니오 | `1`이면 `type: human` 등록 생략 |
| `HITL_MAIL` / `HITL_MAIL_TO` | 아니오 | HITL enable(`HITL_MAIL=1` 또는 `HITL_MAIL_TO` 존재). 수신은 agents.yaml **human** `email`(agent 제외). Cloudflare `/api/agent/hitl-mail` |
| `HITL_MAIL_FROM` | 아니오 | Cloudflare `send_email` 발신 주소(기본 `hitl@didim.app`) |
| `HITL_GMAIL_CLIENT_ID` / `CLIENT_SECRET` / `REFRESH_TOKEN` | 아니오 | 선택적 Gmail OAuth 오버라이드. 생략 시 Cloudflare `send_email` 사용 |
| `HITL_MAIL_TTL_MS` | 아니오 | 동일 ticket+kind 재발송 억제(기본 30분) |
