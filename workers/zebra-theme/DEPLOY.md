# Go live: Design your Zebra theme

Do not deploy until Kyle says the worker URL and the real Polar product ids are ready to swap in. Merging the site publishes the unlisted page. Downloads stay off until `data-api` points at this worker and the product ids are real UUIDs.

## Wrangler

Config file: `workers/zebra-theme/wrangler.jsonc`.

- Worker name: `zebra-theme`
- Entry: `src/index.js` (`export default { fetch }`, and `export { DownloadLedger }`)
- Compatibility date: `2026-12-01`
- `workers_dev`: `false`

Durable Object:

- Binding name: `LEDGER`
- Class name: `DownloadLedger`
- Migration tag: `v1`
- Migration: `new_sqlite_classes: ["DownloadLedger"]`
- The worker loads it with `env.LEDGER.idFromName('downloads')`. One object holds every download count.

Tau Ceti base assets:

- Directory: `workers/zebra-theme/base` (`assets.directory`: `./base`)
- Binding name: `ASSETS`
- `run_worker_first`: `true`
- `base/manifest.json` lists every file, including `Scripts/Zebra3.txt` and the `Images/` tree. Those paths are the theme root, not `Themes/<Name>/`.
- `loadBaseFromAssets` fetches `https://zebra-theme.local/manifest.json` through `env.ASSETS`, then each path in that list the same way. The zip builder places them under `Themes/<Name>/`.

Plain vars in `wrangler.jsonc` (not secrets):

| Name | Now | Live |
| --- | --- | --- |
| `POLAR_SERVER` | `sandbox` | `production` only after the sandbox path is right |
| `POLAR_MEMBER_PRODUCT_ID` | `placeholder_sandbox_zebra_theme_member` | Polar UUID |
| `POLAR_SINGLE_PRODUCT_ID` | `placeholder_sandbox_zebra_theme_single` | Polar UUID |
| `POLAR_MEMBER_CHECKOUT_URL` | empty | `https://buy.polar.sh/...` or leave empty and let the worker create the checkout |
| `POLAR_SINGLE_CHECKOUT_URL` | empty | same |
| `ALLOW_DEV_DOWNLOAD` | `false` | leave `false` |

A product id counts as a placeholder unless it is a UUID and does not contain `placeholder` or `todo`. While either id is a placeholder, `GET /config` reports `paymentsLive: false` and `POST /checkout` returns 409.

## Secrets

Set with wrangler. Never commit them. `.dev.vars.example` lists the local names.

- `POLAR_ACCESS_TOKEN` — Polar API token for the same server as `POLAR_SERVER`. Required before any sign-in or download check.
- `GRANT_SECRET` — long random string. The worker signs the 24-hour download grant with it.
- `LLM_API_KEY` — optional. Vague descriptions can be rewritten. Named colors and short changes work without it.
- `LLM_API_URL` — optional. Default `https://api.openai.com/v1/chat/completions`.
- `LLM_MODEL` — optional. Default `gpt-4o-mini`.

There is no allowed-origin env var. Allowed browser origins are fixed in `src/index.js`: `https://kyle-beck.com`, plus localhost and `127.0.0.1` on ports 4321 and 8788. Any other `Origin` gets 403.

## Polar products

The worker does not read the price. Create the products at these prices and put their ids in the two product vars.

- Member: $5 per month, recurring. The worker treats a subscription as a member when `product_id` matches `POLAR_MEMBER_PRODUCT_ID` and the status is `active` or `trialing`, and `current_period_end` has not passed. It allows 5 custom theme downloads per calendar month. Unused downloads do not roll over. Moss Brass (`deep green with a brass grid`, download kind `monthly`) does not use one of the five.
- Single: $3 once. The worker treats an order as that purchase when `product_id` matches `POLAR_SINGLE_PRODUCT_ID`, `status` is `paid`, and there is no `subscription_id`. That purchase downloads once.

API base is `https://sandbox-api.polar.sh/v1` until `POLAR_SERVER=production`, then `https://api.polar.sh/v1`. Requests send `polar-version: 2026-10`.

## Return URL

The page posts `successUrl` as `{origin}{pathname}?checkout_id={CHECKOUT_ID}`. If the page omits it, the worker uses `https://kyle-beck.com/design-zebra-theme/?checkout_id={CHECKOUT_ID}`.

On return, `src/tools/zebra-theme/page.js` reads `checkout_id` from the query, or `customer_session_token` from the query or hash, and posts it to `POST /session`. There is no Polar webhook. Membership is re-checked on download with `GET /v1/customers/{id}/state`. A single purchase is remembered by order id and checkout id in the ledger.

## Page hookup

`data-api` is not set yet. Add it on the root element in `src/pages/design-zebra-theme.astro`:

```html
<div class="zebra-theme" data-zebra-theme data-api="https://the-worker-origin">
```

`boot()` in `src/tools/zebra-theme/page.js` reads `root.dataset.api`. On localhost it falls back to `http://127.0.0.1:8788`. On kyle-beck.com an empty attribute means previews only.

Placeholder product ids live in `workers/zebra-theme/wrangler.jsonc` (`POLAR_MEMBER_PRODUCT_ID`, `POLAR_SINGLE_PRODUCT_ID`) and, as the code fallback, in `src/tools/zebra-theme/entitlement.js` (`PLACEHOLDER_MEMBER_PRODUCT_ID`, `PLACEHOLDER_SINGLE_PRODUCT_ID`). They are not attributes on the page.
