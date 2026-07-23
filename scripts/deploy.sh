#!/usr/bin/env bash
#
# Production deploy — the ONLY command the GitHub Actions deploy key is
# allowed to run on the server. It is pinned there via a forced command
# in ~/.ssh/authorized_keys:
#
#   command="<repo-path>/scripts/deploy.sh",no-port-forwarding,no-agent-forwarding,no-X11-forwarding,no-pty ssh-ed25519 AAAA... gh-actions-deploy@safwah-ticketing
#
# With that entry, sshd ignores whatever command the client requests and
# runs this script instead — the key cannot open a shell, forward ports,
# or do anything else.
#
# Everything lives inside main() so the copy already loaded in memory is
# unaffected when `git reset` replaces this file mid-run.

set -euo pipefail

main() {
  # Repo root = one directory above this script, wherever it's cloned
  cd "$(dirname "$0")/.."

  echo "Pulling latest main..."
  git fetch origin main
  git reset --hard origin/main

  echo "Rebuilding and restarting containers..."
  docker compose build --pull
  docker compose up -d
  docker image prune -f

  echo "Waiting for container to become healthy..."
  for _ in $(seq 1 30); do
    status="$(docker inspect --format='{{.State.Health.Status}}' safwah-api 2>/dev/null || echo starting)"
    if [ "$status" = "healthy" ]; then
      echo "Deploy successful — container is healthy."
      exit 0
    fi
    sleep 5
  done

  echo "Container failed to become healthy in time. Recent logs:"
  docker logs --tail 100 safwah-api
  exit 1
}

main "$@"
