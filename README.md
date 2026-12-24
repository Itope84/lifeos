# LifeOS

A personal agent you run on your own Mac: chats, notebooks, tasks, a daily Home board, and small live screens
("views"), on the web, Android and iPhone. The work is done by the coding agents you already pay for (Claude Code,
Codex, OpenCode).

- `apps/server`: the server (Node, Hono, SQLite). It holds everyone's data in `~/lifeos-data`, one git repo per person.
- `apps/app`: the web app (Expo).
- `apps/android`: the Android app (Kotlin, Compose).
- `apps/ios`: the iPhone app and widgets (SwiftUI).
- `apps/asr`: speech helpers for the Mac: dictation and reading aloud (Swift).
- `packages/api`: the API description. `packages/shared`: types the server and web app share.

## Start

You need a Mac, Node 22, pnpm, and at least one of the agents signed in.

```sh
pnpm install
cp .env.example .env           # set LIFEOS_OWNER to your name
pnpm build:app
pnpm start:server              # http://localhost:8860
pnpm cli invite                # a one-use sign-in code
```

`scripts/install-service.sh` runs it at login instead. `scripts/test-server.sh` starts a throwaway one with its data
in `/tmp`. `pnpm cli add-person <name>` adds someone else.

## Connect your own apps

LifeOS comes with two apps: the Mac's own Chrome (start one with remote debugging on and put its address in
`LIFEOS_CHROME_DEVTOOLS`) and Stitch (needs `STITCH_API_KEY`). Add any MCP server in `~/lifeos-data/apps.json`:

```json
{
  "recipes": {
    "name": "Recipes",
    "about": "what we cook: recipes, the meal plan, the shopping list",
    "command": ["node", "/path/to/recipes/mcp.js"],
    "writes": ["add_to_list", "delete_recipe"],
    "views": {
      "list_recipes": { "level": "read", "label": "Recipes" },
      "add_to_list": { "level": "instant", "label": "Add to the shopping list" }
    }
  },
  "stitch": null
}
```

- `about` is the one line the agent sees. It asks for the tools only when it needs them.
- `command` starts a local server; `url` and `headers` reach a remote one (a header value of `$NAME` is read from `.env`).
- `writes` lists the tools that ask you first. Left out, LifeOS goes by the tool's own read-only mark, then its name.
- `views` says what live screens may do: `read`, `instant` (on the tap), `confirm` (asks first) or `app` (the app asks).
  `"confirmWhen": { "to": ["sent"] }` makes an instant change ask for those values. Left out, views can only use tools
  marked read-only.
- An entry set to `null` leaves out an app that comes with LifeOS.

Skills go in `~/lifeos-data/skills.json`: `{ "<id>": { "about": "…", "path": "/…/SKILL.md" } }`.

### The app link protocol

An app with accounts can let each person sign in from Settings. Give its entry `api`, `web`, `tokenEnv` and
`"link": { "start", "collect", "logout", "whoami" }` (paths under `api`):

1. LifeOS posts `{name}` to `start` and gets `{code, secret, path?}`. The person opens `web` + `path`
   (`/link?code=…` when absent) and allows it.
2. LifeOS posts `{code, secret}` to `collect` until `status` is `allowed`, with `token` and `user {id, name, email}`.
3. The token is written to a file only this user can read, and its path is passed to the MCP server in `tokenEnv`.

## The phone apps

Both use the placeholder id `com.example.lifeos`. Change it to your own before you install them.

- **iPhone:** `LIFEOS_APPLE_TEAM=<your team id> scripts/ios.sh open` (needs Xcode and xcodegen).
- **Android:** `scripts/build-android.sh` (needs JDK 17, the Android SDK, and your signing key in `secrets/`:
  `android-release.jks`, alias `lifeos`, and `android-keystore.pass`).

Type your server's address when you sign in.

## Reaching it away from home

A private network such as Tailscale is the simplest: put its certificate in `LIFEOS_TLS_CERT` and `LIFEOS_TLS_KEY`.
The other way is a Cloudflare tunnel with client certificates: set the `LIFEOS_CF_*`, `LIFEOS_PUBLIC_URL` and
`LIFEOS_HOME_URL` values, and add a Cloudflare rule that blocks every request without a valid certificate except
`POST /api/enrol`. Without that rule the server is open to anyone who finds the address.

## Checks

```sh
pnpm typecheck && pnpm lint && pnpm test
```
