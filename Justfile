# Common commands. `just` on its own lists them.

set dotenv-load := true

default:
    @just --list

# Run the tests (offline, against fixtures)
test:
    node --test 'test/**/*.test.ts'

# Accept intended changes to the rendered page's snapshot
update-snapshots:
    node --test --test-update-snapshots 'test/**/*.test.ts'

# Type-check without building (Node runs the .ts files directly)
typecheck:
    npx tsc -p .

# Fetch your public GitHub data into state.db (needs GH_PAT and ACTIVITY_USER, e.g. in .env)
collect:
    node src/cli/collect.ts

# Render dist/ from state.db (add --from-recording to use the recorded fixture, no token needed)
render *args:
    node src/cli/render.ts {{args}}

# Serve dist/ on http://localhost:8139 and re-render when src/ changes (add --tailnet to reach it from your phone)
dev *args:
    node --watch-path=src --watch-preserve-output src/cli/dev.ts {{args}}

# Refresh the recorded API fixtures from the live API (needs a public-only GH_PAT; refuses to save anything private)
record-fixtures:
    node src/cli/collect.ts --record

# How often GitHub actually ran build.yml's schedule, against the slots its cron asks for (add --days N to narrow the window)
schedule-log *args:
    node src/cli/schedule-log.ts {{args}}

# Retake the README's screenshots of the live page into docs/img/ (needs npm install and a Chromium; CHROMIUM_PATH on NixOS)
screenshots *args:
    node src/cli/screenshots.ts {{args}}

# Make the build run hourly despite GitHub's unreliable cron: create the `hourly` environment (60-minute wait timer) and start tick.yml. Needs gh, logged in as the repo's admin
setup-hourly:
    #!/usr/bin/env bash
    set -euo pipefail
    repo=$(git remote get-url origin | sed -E 's#.*github\.com[:/]([^/]+/[^/]+)$#\1#; s#\.git$##')
    gh api -X PUT "repos/$repo/environments/hourly" -F wait_timer=60 --jq '"environment \(.name): wait timer \(.protection_rules[] | select(.type == "wait_timer") | .wait_timer) min"'
    gh workflow run tick.yml --repo "$repo"
    echo "Started the hourly chain on $repo: the first build starts in about an hour. Check it with: just schedule-log"
