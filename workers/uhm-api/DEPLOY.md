# Deploying `uhm-api` (`uhm-api.kyle-beck.com`)

Cloudflare Worker for the Hive 2 `.uhm` wavetable generator's members-only multi-technique AI mode.

## What it does
- Verifies signed `memberToken` values issued by `https://members.kyle-beck.com/session` against `MEMBER_TOKEN_SECRET`, then confirms an active Polar membership (`POLAR_MEMBER_PRODUCT_IDS`).
- Enforces daily UTC rate limits in the `UhmLedger` Durable Object (`50` generations/day per member, `60` generations/day per IP).
- Calls Gemini (`gemini-3.1-flash-lite`) via its OpenAI-compatible chat endpoint, validates and renders every generated `.uhm` script (`<= 800` chars/line, ASCII only, no `Import`/`Export`, non-silent finite frames), and runs one automatic repair pass if validation fails.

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
