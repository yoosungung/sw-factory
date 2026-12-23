# Linux systemd user units (KeepAlive)

Native cursor + gateway를 **systemd `--user`** 유닛으로 등록한다. 크래시 시 `Restart=always`·`RestartSec=15`로 재기동한다.

macOS LaunchAgent 동등물: [../macos/README.md](../macos/README.md).

추가로:

- **`git-head-watch`** — `git rev-parse HEAD` 폴링, HEAD 변경 시 cursor+gateway 재기동 (자동 `git pull` 없음).
- **`daily-restart`** — 매일 로컬 시각 **04:00**(기본)에 reconcile(A19) → cursor+gateway 위생 재기동.

Docker/k8s 감독의 대체는 아니다 — 상시 Linux 호스트에서 `local:run` 대신 쓸 때용. **한 번에 한 호스트만** 켠다(같은 factory outbox를 두 대가 소비하면 안 됨). macOS LaunchAgent와 **동시 사용 금지**.

## 전제

- systemd + `systemctl --user` 가능
- `npm install` 완료
- [`deploy/local/.env`](../../deploy/local/)에 `FACTORY_BASE_URL`, `GATEWAY_SESSION_COOKIE`, (실 SDK면) `CURSOR_API_KEY`
- [`deploy/agents.yaml`](../../deploy/agents.yaml) 또는 `CLIENT_NAMES`
- **`npm run local:run`과 동시 사용 금지**
- SSH-only 호스트: `loginctl enable-linger $USER` (로그아웃 후에도 user 유닛 유지)

## 명령

```bash
# from repo root
./scripts/linux/install-user-units.sh
./scripts/linux/uninstall-user-units.sh
./scripts/linux/restart-user-units.sh   # 수동 재기동 (cursor+gateway만)

systemctl --user status sw-factory-cursor.service
systemctl --user list-timers 'sw-factory-*'
tail -f .tools/local-logs/cursor.systemd.err.log
tail -f .tools/local-logs/gateway.systemd.err.log
tail -f .tools/local-logs/daily-restart.systemd.out.log
```

### 새벽 재기동

| 항목 | 값 |
|------|-----|
| 시각 | `SWF_DAILY_RESTART_HOUR` / `SWF_DAILY_RESTART_MINUTE` (기본 `4` / `0`, **로컬 타임존**) |
| 동작 | reconcile → `restart-user-units.sh` (sticky 비움 → cursor → gateway) |
| 브랜치 정리 | reconcile 뒤 `prune-merged-branches.sh`로 `[gone]` 로컬 브랜치 삭제 (`PRUNE_BRANCHES_ON_DAILY=0`으로 생략) |
| 비동작 | ack된 outbox 재배달 없음 · factory 유저 생성 없음(A20) · `RECONCILE_ON_DAILY=0`이면 reconcile 생략 |

```bash
SWF_DAILY_RESTART_HOUR=3 SWF_DAILY_RESTART_MINUTE=30 ./scripts/linux/install-user-units.sh
```

### HEAD 폴링

| 항목 | 값 |
|------|-----|
| 주기 | `SWF_GIT_HEAD_POLL_SEC` (기본 `60`) |
| 상태 파일 | `.tools/git-head.watch` |
| 동작 | HEAD 변경 → `restart-user-units.sh` |

```bash
SWF_GIT_HEAD_POLL_SEC=30 ./scripts/linux/install-user-units.sh
```

### 코드 변경 후

- **git pull / checkout** → HEAD 폴러가 재기동
- **수동**: `./scripts/linux/restart-user-units.sh`
- unit·run 스크립트 변경 시: `./scripts/linux/install-user-units.sh` 재실행
- 쿠키만: `.env` 갱신 후 `systemctl --user restart sw-factory-gateway.service`

## 레이아웃

| 파일 | 역할 |
|------|------|
| `run-cursor.sh` / `run-gateway.sh` | → `scripts/macos/run-*.sh` 위임 (PATH만 Linux) |
| `watch-git-head.sh` | HEAD 폴링 → restart |
| `daily-restart.sh` | timer → reconcile(A19) → restart |
| `install-user-units.sh` | `~/.config/systemd/user/sw-factory-*.{service,timer}` |
| `restart-user-units.sh` | sticky 비움 + `systemctl --user restart` |
| `uninstall-user-units.sh` | stop/disable + unit 삭제 |

유닛: `sw-factory-cursor.service` · `sw-factory-gateway.service` · `sw-factory-git-head-watch.service` · `sw-factory-daily-restart.timer`.

드라이런(유닛만 쓰기, enable 없음): `SWF_LINUX_UNIT_DIR=/tmp/swf-units ./scripts/linux/install-user-units.sh`

## 한계

- 프로세스 재기동만 보장 — 크래시 원인이 그대로면 15초 간격 재시도.
- linger 없으면 로그아웃 로그아웃 시 user 유닛 중지.
- `GATEWAY_SESSION_COOKIE` 만료는 systemd가 모름 — `obtain-cookie.sh` 후 gateway restart.
- HEAD/새벽 재기동 시 진행 중 SDK 세션이 끊긴다.
