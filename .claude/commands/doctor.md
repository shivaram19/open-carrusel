---
description: Diagnose Open Carrusel setup problems (env audit + verify chain).
allowed-tools: Bash(node *), Bash(npm run doctor*)
---

Environment audit (Node, Claude CLI, deps, data files, port 3000):

!`node scripts/doctor.mjs 2>&1; exit 0`

Verify chain (plugins, knowledge, traces, gateway, chat, prompts, observatory):

!`npm run doctor 2>&1; exit 0`

If any check above shows ✗ or a warning, suggest the most likely fix in one line:
- Node version too low → install Node 20+ from https://nodejs.org
- Claude CLI missing → install Claude Code from https://docs.anthropic.com/en/docs/claude-code
- Dependencies missing → run `/start` (or `npm install`)
- Data files missing → run `/start` (or `npm run setup`)
- Port 3000 in use → run `/stop` if it's a leftover dev server, or use `/start 3001` to pick another port
- Verify chain failure → read the ✗ line's tail; `npm run build:knowledge` fixes stale knowledge-index mtimes

If everything is ✓, just say "All checks passed."
