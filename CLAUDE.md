# LifeOS

Read README.md first.

- Data lives in `~/lifeos-data`, never in this repo. Tests use temp dirs. Use `scripts/test-server.sh` to try things.
- Nothing personal goes in this repo: no names, addresses, hostnames, team ids or keys. Apps someone connects belong
  in their `apps.json`, not in the code.
- Web, Android and iPhone offer the same features. A user-facing change lands on all three, or says why it can't.
- `packages/api/lifeos.yaml` describes every route; a test checks it against the server.
- Before finishing: `pnpm typecheck && pnpm lint && pnpm test`.
