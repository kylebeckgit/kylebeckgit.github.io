# Go live: Design your Zebra theme

The worker is deployed at `https://themes-api.kyle-beck.com`. Merging the site publishes the unlisted page with `data-api` set to that origin.

## Wrangler

Config file: `workers/zebra-theme/wrangler.jsonc`.

- Worker name: `zebra-theme`
- Entry: `src/index.js` (`export default { fetch }`, and `export { DownloadLedger }`)
- Compatibility date: `2026-12-01`
- `workers_dev`: `false`
- Custom domain: `themes-api.kyle-beck.com` (`routes` with `custom_domain: true`)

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
| `POLAR_SERVER` | `production` | stays `production` |
| `POLAR_MEMBER_PRODUCT_IDS` | `404f0f0a-b563-412a-b4d3-042bb7ef2c07,f92799dc-4fef-4192-998a-21a00c175f36` | those two, comma-separated |
| `ALLOW_DEV_DOWNLOAD` | `false` | leave `false` |
| `LLM_API_URL` | `https://generativelanguage.googleapis.com/v1beta/openai/chat/completions` | Gemini's OpenAI-compatible chat endpoint. Change it only to point at another compatible endpoint. |
| `LLM_MODEL` | `gemini-3.5-flash-lite` | The model name sent in the JSON body. |

A product id counts as a placeholder unless it is a UUID and does not contain `placeholder` or `todo`. The two membership ids are already real. There is no single-theme product and no checkout route.

## Secrets

Set with wrangler. Never commit them. `.dev.vars.example` lists the local names.

- `POLAR_ACCESS_TOKEN` — Polar API token for the same server as `POLAR_SERVER`. Required before any sign-in or download check.
- `GRANT_SECRET` — long random string. The worker signs the 24-hour download grant with it.
- `MEMBER_TOKEN_SECRET` — the same long random string on this worker and on `members.kyle-beck.com`. The members worker signs the short-lived member token with it. This worker only checks that signature, then asks Polar. Until the members worker sends the token, email-code sign-in cannot unlock a download.
- `LLM_API_KEY` — optional Gemini API key. The worker sends it as `Authorization: Bearer`. Leave it unset and unknown descriptions get the helpful message below. Named colors and short changes never use it.

`LLM_API_URL` and `LLM_MODEL` are plain vars, not secrets. The code uses the same defaults when the vars are missing.

The model is called only after the built-in parser does not understand the description, and only when the request includes a valid `memberToken`. That is the same HMAC token as a download: audience `zebra-theme`, checked with `MEMBER_TOKEN_SECRET`, then `GET /v1/customers/{id}/state` for an active membership. A missing, expired, or bad token, or a customer who is not a member, never calls the model. The request asks for JSON only. The worker accepts that JSON only when every color is one of the existing palette words, the material is plain, matte, or gloss, and there are no extra keys. Scope stays colors, materials, lettering, knobs, and panels. A light background is refused with the light-theme message.

The theme name still comes from those color words, the same way a typed description is named. A product or trademark in the visitor's sentence, such as Serum, Vital, or Juno, is not copied into the name.

A member gets 50 model calls per UTC day, counted on the downloads Durable Object under `llm:m:<customerId>:<day>`. The same IP also gets 10 model calls a day, under `llm:ip:<ip>:<day>`. The call times out after 8 seconds. A 429, a timeout, a missing key, or JSON that does not match the palette becomes: "I can't read that one yet. Try colors and materials, like dark blue-grey with cyan knobs." Someone who is not a member gets that sentence plus: "Members can describe it in their own words." The word Members links to `/members/`.

There is no allowed-origin env var. Allowed browser origins are fixed in `src/index.js`: `https://kyle-beck.com`, plus localhost and `127.0.0.1` on ports 4321 and 8788. Any other `Origin` gets 403.

## Polar products

The worker does not read the price. There is no separate theme membership.

- Member: the site membership that is already live. Monthly is $10 (`404f0f0a-b563-412a-b4d3-042bb7ef2c07`). Yearly is $79 (`f92799dc-4fef-4192-998a-21a00c175f36`). The worker treats a subscription as a member when `product_id` is one of `POLAR_MEMBER_PRODUCT_IDS` and the status is `active` or `trialing`, and `current_period_end` has not passed. Members get 5 custom theme downloads per calendar month. Unused downloads do not roll over. Moss Brass is the file `workers/zebra-theme/base/monthly/Zebra3-Theme-Moss-Brass.zip`, served as-is for download kind `monthly`. It does not use one of the five. Join and sign-in stay at `/members/`.
API base is `https://sandbox-api.polar.sh/v1` until `POLAR_SERVER=production`, then `https://api.polar.sh/v1`. Requests send `polar-version: 2026-10`.

The only Polar call is `GET /v1/customers/{id}/state`. It runs when a member token is exchanged, when a download grant is renewed, again on every download, and on `POST /palette` when a member token is sent. The access token needs `customers:read`. Customer state includes `active_subscriptions`, so there is no separate subscriptions call. The worker does not call checkouts, orders, or the customer portal. There is no Polar webhook, and no customer-session token on this worker. Members sign in on `/members/`.

A signed-in member is read from `GET https://members.kyle-beck.com/session` with credentials. If that JSON includes `memberToken`, the page posts it to `POST /session`. The worker checks the signature, then reads that customer's state. A client `isMember` flag is ignored. Download checks the state again.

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

`data-api` is set on the root element in `src/pages/design-zebra-theme.astro`, next to `data-members`:

```html
<div class="zebra-theme" data-zebra-theme data-members="https://members.kyle-beck.com" data-api="https://themes-api.kyle-beck.com">
```

`boot()` in `src/tools/zebra-theme/page.js` reads `root.dataset.api` and `root.dataset.members`. When `data-api` is set, that origin is used, including on localhost. The local API at `http://127.0.0.1:8788` is used only when the attribute is empty.

The membership product ids are `POLAR_MEMBER_PRODUCT_IDS` in `workers/zebra-theme/wrangler.jsonc`, and `SITE_MEMBER_PRODUCT_IDS` in `src/tools/zebra-theme/entitlement.js`. They are not attributes on the page. Become a member links to `/members/`.
