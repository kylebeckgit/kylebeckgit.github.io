# Deploying `uhm-api` (`uhm-api.kyle-beck.com`)

Cloudflare Worker for the Hive 2 `.uhm` wavetable generator's members-only multi-technique AI mode.

## What it does
- Verifies signed `memberToken` values issued by `https://members.kyle-beck.com/session` against `MEMBER_TOKEN_SECRET`, then confirms an active Polar membership (`POLAR_MEMBER_PRODUCT_IDS`).
- Enforces daily UTC rate limits in the `UhmLedger` Durable Object:
  - `POST /generate` (Hive 2 `.uhm` LLM): `50` generations/day per member, `60`/day per IP.
  - `POST /lyria` + `GET /lyria/:id` (Google Lyria 4 source audio for Modal Resonator Suite & Hive 2 resynthesis, \$0.10/call): `3` generations/day and `30`/month per member, `15`/day per IP (configurable via `LYRIA_MEMBER_DAILY` / `LYRIA_MEMBER_MONTHLY` / `LYRIA_IP_DAILY`).
- Calls Gemini (`gemini-3.1-flash-lite`) for `.uhm` scripts and `lyria-4` via the `v1beta/interactions` API (using `LYRIA_API_KEY`, falling back to `LLM_API_KEY`).

## Secrets to set before deploying
Run from `workers/uhm-api/`:

```sh
npx wrangler secret put POLAR_ACCESS_TOKEN
npx wrangler secret put MEMBER_TOKEN_SECRET
npx wrangler secret put LLM_API_KEY
```

Use the same `POLAR_ACCESS_TOKEN` and `MEMBER_TOKEN_SECRET` configured on `members.kyle-beck.com` and `themes-api.kyle-beck.com`.

## Deploy
```sh
cd workers/uhm-api
npx wrangler deploy
```

## Verify
```sh
curl https://uhm-api.kyle-beck.com/config
```
