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
| `POLAR_MEMBER_PRODUCT_IDS` | `404f0f0a-b563-412a-b4d3-042bb7ef2c07,f92799dc-4fef-4192-998a-21a00c175f36` | those two, comma-separated |
| `POLAR_SINGLE_PRODUCT_ID` | `placeholder_sandbox_zebra_theme_single` | Polar UUID, when the $3 product exists |
| `POLAR_SINGLE_CHECKOUT_URL` | empty | `https://buy.polar.sh/...` or leave empty and let the worker create the single-theme checkout |
| `ALLOW_DEV_DOWNLOAD` | `false` | leave `false` |

A product id counts as a placeholder unless it is a UUID and does not contain `placeholder` or `todo`. The two membership ids are already real. The single-theme id is still a placeholder, so `POST /checkout` with `kind: "single"` returns 409 until it is a UUID. `kind: "member"` never creates a checkout. It returns `https://kyle-beck.com/members/`.

## Secrets

Set with wrangler. Never commit them. `.dev.vars.example` lists the local names.

- `POLAR_ACCESS_TOKEN` — Polar API token for the same server as `POLAR_SERVER`. Required before any sign-in or download check.
- `GRANT_SECRET` — long random string. The worker signs the 24-hour download grant with it.
- `MEMBER_TOKEN_SECRET` — the same long random string on this worker and on `members.kyle-beck.com`. The members worker signs the short-lived member token with it. This worker only checks that signature, then asks Polar. Until the members worker sends the token, email-code sign-in cannot unlock a download.
- `LLM_API_KEY` — optional. Vague descriptions can be rewritten. Named colors and short changes work without it.
- `LLM_API_URL` — optional. Default `https://api.openai.com/v1/chat/completions`.
- `LLM_MODEL` — optional. Default `gpt-4o-mini`.

There is no allowed-origin env var. Allowed browser origins are fixed in `src/index.js`: `https://kyle-beck.com`, plus localhost and `127.0.0.1` on ports 4321 and 8788. Any other `Origin` gets 403.

## Polar products

The worker does not read the price. There is no separate theme membership.

- Member: the site membership that is already live. Monthly is $6 (`404f0f0a-b563-412a-b4d3-042bb7ef2c07`). Yearly is $48 (`f92799dc-4fef-4192-998a-21a00c175f36`). The worker treats a subscription as a member when `product_id` is one of `POLAR_MEMBER_PRODUCT_IDS` and the status is `active` or `trialing`, and `current_period_end` has not passed. Members get 5 custom theme downloads per calendar month. Unused downloads do not roll over. Moss Brass (`deep green with a brass grid`, download kind `monthly`) does not use one of the five. Join and sign-in stay at `/members/`.
- Single: $3 once, its own product, not created yet. The worker treats an order as that purchase when `product_id` matches `POLAR_SINGLE_PRODUCT_ID`, `status` is `paid`, and there is no `subscription_id`. That purchase downloads once.

API base is `https://sandbox-api.polar.sh/v1` until `POLAR_SERVER=production`, then `https://api.polar.sh/v1`. Requests send `polar-version: 2026-10`.

## Return URL

The page posts `successUrl` as `{origin}{pathname}?checkout_id={CHECKOUT_ID}`. If the page omits it, the worker uses `https://kyle-beck.com/design-zebra-theme/?checkout_id={CHECKOUT_ID}`.

On return, `src/tools/zebra-theme/page.js` reads `checkout_id` from the query, or `customer_session_token` from the query or hash, and posts it to `POST /session`. A signed-in member is read from `GET https://members.kyle-beck.com/session` with credentials. If that JSON includes `memberToken`, the page posts it to `POST /session`. The worker checks the signature, then `GET /v1/customers/{id}/state`. A client `isMember` flag is ignored. There is no Polar webhook. Membership is re-checked on download with the same Polar state call. A single purchase is remembered by order id and checkout id in the ledger.

### What members.kyle-beck.com must add

The Website bot owns that worker. This repo does not change it. Email-code members can download only after that worker adds this.

When `GET /session`, `POST /signin/verify`, and `POST /signin` answer `isMember: true`, also return:

```json
{
  "isMember": true,
  "customerId": "<Polar customer id>",
  "memberToken": "<base64url json>.<base64url hmac>"
}
```

The token payload is JSON, then the same encoding as this worker's grants:

- `aud`: `"zebra-theme"`
- `sub`: the Polar customer id
- `exp`: an ISO-8601 time at most 10 minutes ahead

Sign with HMAC-SHA256 over the base64url payload, using `MEMBER_TOKEN_SECRET`, and append the base64url mac after a dot. Standard base64url: no padding, `+` becomes `-`, `/` becomes `_`. Do not put the email in the token. This worker rejects a bad signature, a wrong audience, or an expired token, then asks Polar whether `sub` still has an active subscription to either membership product.

## Page hookup

`data-api` is not set yet. Add it on the root element in `src/pages/design-zebra-theme.astro`, next to `data-members`:

```html
<div class="zebra-theme" data-zebra-theme data-members="https://members.kyle-beck.com" data-api="https://the-worker-origin">
```

`boot()` in `src/tools/zebra-theme/page.js` reads `root.dataset.api` and `root.dataset.members`. On localhost the API falls back to `http://127.0.0.1:8788`. On kyle-beck.com an empty `data-api` means previews only.

The membership product ids are `POLAR_MEMBER_PRODUCT_IDS` in `workers/zebra-theme/wrangler.jsonc`, and `SITE_MEMBER_PRODUCT_IDS` in `src/tools/zebra-theme/entitlement.js`. The single-theme placeholder is `POLAR_SINGLE_PRODUCT_ID` in wrangler and `PLACEHOLDER_SINGLE_PRODUCT_ID` in that same file. They are not attributes on the page. Become a member links to `/members/`.
