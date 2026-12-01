---
name: tenant-repo-sync
description: >-
  persona repos/ 아래 git checkout을 최신으로 맞춘다. 구현·리뷰 전 sync 시 적용.
---

# Tenant repo sync

Checkout은 seed/`ensure-repos-cli`가 만든다. 없으면 임의 URL로 clone하지 말고 재시드한다.
- 로컬: `seed-personas.sh` / `seed-cli`
- k8s: Pod 재시작(entrypoint ensure) 또는 `job-seed-personas.yaml`

1. 대상 목록: `.cursor/clients-repos-registry.json` (또는 Active ticket의 product repo)
2. cwd = `/data/workspaces/{persona}/repos/<repo>` (registry `path`)
3. dirty면 stash하지 말고 티켓에 blocker로 남긴다
4. 기본 브랜치 최신화 (force·rebase 금지):

```bash
git fetch origin
git checkout main   # 또는 repo 기본 브랜치
git pull --ff-only origin main
```

5. sync 후 작업 브랜치를 체크아웃한다 (`git-ship` 작업 시작과 동일)
