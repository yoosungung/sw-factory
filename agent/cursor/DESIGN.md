# Cursor Runtime Design

계약 정본: [ARCHITECTURE.md](../../ARCHITECTURE.md).  
상세·참고: [docs/](docs/) · [reference/](reference/).

GitHub 원본: `agent-runner` (parent + SDK worker pool, R1–R5 recovery) + `deploy/personas/`.

## 경계

| 함 | 안 함 |
|----|------|
| localhost HTTP dialect (`/sessions`, `/prompt`) | `agent_event_log` tail / 라우팅 |
| parent + SDK worker pool · 티켓 뮤텍스 | Worker로 HTTP push wake |
| persona cwd에서 MCP로 티켓 읽기/쓰기 | gateway checkpoint 관리 |
| R1–R5 zombie recovery | Dual-loop 정책형 배달 (배달은 gateway) |

## Layout

```
agent/cursor/
  README.md
  DESIGN.md
  docs/
  reference/
  src/              # A3 runner (parent HTTP · pool · mutex · recover)
  mcp/              # factory-mcp (A4)
  tests/
```

런타임 데이터(PVC): `/data/workspaces/{name}/` — [docs/04-pvc-layout.md](docs/04-pvc-layout.md).

## 내부 모듈

| 모듈 | 대응 (GH) | 책임 |
|------|-----------|------|
| `server` | Hono parent | HTTP, 큐, 뮤텍스 (SDK 미로드) |
| `pool` | SDK child slots | lease → backend send |
| `session-map` | ticket↔agent_id | sticky session |
| `recover` | R1–R5 | zombie `active_run`; **R2** 실패 시 세션 맵에서 제거 → 다음 `/prompt` 404 → gateway rebind |
| `process-guard` | (신규) | SDK `spawn … ENOENT` uncaught → parent keep-alive |
| `pvc` | workspaces | persona cwd 보장 |
| `ensure-repos` | clone-if-missing | `clients-repos` / `roadmap` / `tenant-cd` / `github-issues` registry |
| `reconcile-workspaces` | (A19) | runtime-config/yaml sessions → 번들·쿠키·repos; 로그인 실패 soft-continue |
| `factory-mcp` | leantime-mcp | Worker REST + 세션 쿠키 (`mcp/`); create-once unwrap `ticket-id.ts`; runner는 `.cursor/mcp.json` → `Agent.create({ mcpServers })` inline |

## Commands

```bash
# from repo root
npm run test:agent
npm test
npm run agent:cursor -- --config agent/cursor/reference/agents.yaml.sample --mock
npx tsx agent/cursor/src/seed-cli.ts --config deploy/local/agents.yaml --data-dir /tmp/swf-data
# build-time merge overlays → prepared seed trees (Docker prepare stage)
npx tsx agent/cursor/src/prepare-persona-seeds-cli.ts --personas-root deploy/personas --out /tmp/persona-seed
# runtime apply prepared seeds → workspaces (Docker entrypoint)
npx tsx agent/cursor/src/apply-persona-seeds-cli.ts --seed-dir /opt/persona-seed --data-dir /data
# sessions persona별 로그인 쿠키 + factory mcp.json (GATEWAY_SESSION_COOKIE 미사용)
npx tsx agent/cursor/src/seed-cookies-cli.ts --config deploy/agents.yaml --data-dir /tmp/swf-data
# ensures repos from yaml (set GH_TOKEN for private clones)
npx tsx agent/cursor/src/ensure-repos-cli.ts --config deploy/agents.yaml --data-dir /tmp/swf-data
# A19: runtime-config(or yaml) → bundle+cookie+repos (dawn / Docker entrypoint)
CLIENT_NAMES=Acme npx tsx agent/cursor/src/reconcile-workspaces-cli.ts --data-dir /tmp/swf-data
# k8s/Docker: entrypoint apply seeds → reconcile (see deploy/docker/README.md)
```

`CURSOR_API_KEY` + `@cursor/sdk` 설치 시 실 local agent; 아니면 mock.  
persona 번들: [deploy/personas/](../../deploy/personas/) · [persona-bundle.ts](src/persona-bundle.ts).  
Docker 이미지: 공통 runtime + `/opt/persona-seed/{persona}` (머지본); 원본 overlay는 최종 이미지에 없음.