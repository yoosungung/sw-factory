---
name: git-ship
description: >-
  봇이 리뷰 핸드오프 전에 commit·push·PR을 수행한다.
  Review 핸드오프, PR 생성, git push, gh pr create 시 적용한다.
---

# Git ship (리뷰 전 배송)

봇에는 **사람이 없다**. 리뷰어가 diff를 보려면 원격 커밋과 PR이 있어야 한다. **push·PR은 에이전트가 수행**한다. 사람에게 로컬 push를 요청하지 않는다.

## Definition of Ready for Review

1. 테스트·문서(TDD) 반영 완료
2. Active 티켓 `add_comment`에 테스트 증거 또는 `test: N/A — <사유>`
3. `git status` clean 또는 의도된 변경만 스테이징
4. `git commit` (의미 있는 메시지)
5. `git push` — **`git push --force` / `git reset --hard` 금지**
6. PR 열림 — `gh pr create` 또는 기존 PR 갱신
7. factory: 리뷰 의도 + assignee → **pm**, 코멘트에 PR URL·`@pm`

## 작업 시작 (구현 전)

새 작업·재착수 모두 **최신 `main`에서** 시작한다. persona `repos/`면 먼저 `tenant-repo-sync`.

```bash
cd <persona-repos-checkout>
git status   # dirty면 stash 금지 → 티켓 blocker + 중단
git checkout main
git pull --ff-only origin main
# 신규: git checkout -b feature/<ticket>-<slug>
# 재개: git checkout feature/<ticket>-<slug>  (필요 시 origin/main merge; rebase·force 금지)
```

`pull --ff-only` 실패·dirty → Active에 blocker + `@eric` 후 중단. `main`에 직접 커밋하지 않는다.

## 절차 (리뷰 핸드오프)

```bash
cd <persona-repos-checkout>
git status
git add <files>
git commit -m "..."
git push -u origin HEAD
gh pr create --title "..." --body "..."
```

실패 시 Active 티켓에 blocker 코멘트 + `@eric` 후 중단.

## Branch cleanup (작업 종료 후)

개발/실험으로 **올렸던 head 브랜치**는 일이 끝나면 원격에서 정리한다. GitHub auto-delete만 믿지 말 것.

| 상황 | 행동 |
|------|------|
| PR 머지됨 · 또는 머지 없이 close(불필요 판정) | head 삭제: `gh pr merge … --delete-branch` 또는 `git push origin --delete <branch>` |
| 로컬에만 남은 작업 브랜치 | 원격에 없으면 로컬 정리; 원격 잔여면 위와 같이 삭제 |

**로컬 정리 (PR 결론 직후):** 작업 worktree가 있으면 먼저 제거한 뒤, `main`으로 돌아와 head 브랜치를 지운다. squash 머지는 `main`의 조상이 아니므로 `-d`가 아니라 `-D`를 쓴다(원격 PR이 머지·close됐음을 확인한 뒤에만).

```bash
git worktree remove <path>        # worktree로 작업했다면
git checkout main && git pull --ff-only origin main
git fetch --prune
git branch -D feature/<ticket>-<slug>
```

미푸시 커밋이 있는 브랜치는 지우지 않는다. 놓친 `[gone]` 브랜치는 새벽 `scripts/prune-merged-branches.sh`가 안전망으로 정리한다.

**삭제 금지:** `main`, `v1`(보호·장기 참고 브랜치). 그 외 릴리스/보호 브랜치도 삭제하지 않는다.  
이미 없으면 no-op. 권한 실패 → Active에 한 줄 + `@eric` (재시도 스팸 금지).
