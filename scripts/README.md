# Native local run (no Docker)

정본: `run-local.sh` / `stop-local.sh` (이 디렉터리).  
`deploy/local/run-local.sh` · `stop-local.sh`는 cwd 편의용 한 줄 위임만.

**Docker와 동일 작업 파일**:

| 경로 | 용도 |
|------|------|
| [`deploy/local/.env`](../deploy/local/) | `FACTORY_BASE_URL`, `GATEWAY_SESSION_COOKIE`, `CURSOR_API_KEY`, … |
| `deploy/local/.local-data/` | agent data (`DATA_HOST`, 컨테이너 `/data`와 동일) |
| [`deploy/agents.yaml`](../deploy/agents.yaml) | 레거시/캐시 (SSOT는 Space People+settings; `import-runtime-config.ts`) |
| [`scripts/import-runtime-config.ts`](import-runtime-config.ts) | `CLIENT_NAMES` → runtime-config → yaml materialize |
| [`scripts/reconcile-agent-workspaces.sh`](reconcile-agent-workspaces.sh) | A19: sessions workspace reconcile (번들·쿠키·repos; dawn/ops) |
| [`scripts/prune-merged-branches.sh`](prune-merged-branches.sh) | upstream이 `[gone]`(머지 후 원격 자동 삭제)인 로컬 브랜치 삭제 + `fetch.prune=true`. 사용: `[--workspaces DIR] [repo…]`; 현재 브랜치·worktree 체크아웃·upstream 없는 브랜치는 유지. daily-restart에서 호출(`PRUNE_BRANCHES_ON_DAILY=0`으로 생략) |

Docker: [../deploy/local/run-docker.sh](../deploy/local/run-docker.sh) · `stop-docker.sh`.

```bash
cd deploy/local
cp ../env.example .env
# 기본 FACTORY_BASE_URL=https://factory.didim.app
# 로컬 factory면: FACTORY_BASE_URL=http://localhost:5173
./obtain-cookie.sh          # GATEWAY_SESSION_COOKIE (원격 필수)
./register-agent-users.sh   # 선택
./seed-personas.sh          # 선택 (또는 SEED_PERSONA_COOKIES=1)

npm run local:run                    # .env 기준
npm run local:run:remote-ticket      # 원격만 허용 · Vite/migrate 없음
npm run local:stop                   # 둘 다 동일 중지
```

| 스크립트 | 역할 |
|----------|------|
| `run-local.sh` | factory → cursor(+gateway); `remote-ticket` 인자 시 원격 강제 |
| `stop-local.sh` | `.tools/local-pids/*.pid` 트리 종료 |

기본: cursor **mock**. 실 SDK는 `.env`의 `CURSOR_API_KEY` (`FORCE_MOCK=1`이면 mock).

| 변수 | 기본 | 설명 |
|------|------|------|
| (`.env`) `FACTORY_BASE_URL` | `https://factory.didim.app` | factory API |
| (`.env`) `GATEWAY_SESSION_COOKIE` | — | 원격 필수 (`obtain-cookie.sh`); localhost면 자동 기입 |
| `AGENTS_FILE` | `deploy/agents.yaml` | agents.yaml |
| `DATA_DIR` / `DATA_HOST` | `deploy/local/.local-data` | agent data |
| `START_VITE` | `0` | 원격일 때 `1`이면 Vite도 기동 (`remote-ticket`면 무시) |
| `LOCAL_MIGRATE` | `0` | 원격일 때 `1`이면 local D1 migrate (`remote-ticket`면 무시) |
| `SKIP_MIGRATE` / `SKIP_VITE` / `SKIP_AGENT` | — | 강제 생략 |
| `SEED_PERSONA_COOKIES` | `0` | `1`이면 기동 전 seed-cookies |
| `ENSURE_REPOS` | `0` | `1`이면 기동 전 ensure-repos |
| `FORCE_MOCK` | `0` | `1`이면 API key 있어도 mock |

프로세스 로그: `.tools/local-logs/` (gitignore). PID: `.tools/local-pids/`.

## macOS LaunchAgents / Linux systemd (KeepAlive)

크래시 시 자동 재기동·새벽 reconcile(A19)·HEAD 폴링:

| OS | 설치 | 문서 |
|----|------|------|
| macOS | `./scripts/macos/install-launchagents.sh` | [macos/README.md](macos/README.md) |
| Linux | `./scripts/linux/install-user-units.sh` | [linux/README.md](linux/README.md) |

`local:run`과 **동시 사용 금지**. **한 호스트만** (macOS·Linux 동시·이중 기동 금지).
