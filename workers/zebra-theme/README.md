# Design your Zebra theme

Unlisted page: `/design-zebra-theme/`. Do not deploy this worker, and do not create live Polar products, until Kyle says so.

## Run it locally

From the repo root, in two terminals:

```bash
node workers/zebra-theme/dev-server.mjs
npm run dev
```

Open http://127.0.0.1:4321/design-zebra-theme/

Type a description and choose Show preview. The preview is drawn in the browser. With the API running on this computer, Download builds a zip. Payments are not live. The local server unlocks downloads only for localhost.

Polar product ids in `wrangler.jsonc` are placeholders (`placeholder_sandbox_zebra_theme_member` and `placeholder_sandbox_zebra_theme_single`). The server is sandbox (`https://sandbox-api.polar.sh`) until `POLAR_SERVER=production`.

## What a download contains

The zip unpacks like Tau Ceti Hull:

```
Kyle Beck - Zebra 3 Theme - Name/
  README.txt
  Install for Mac.command
  Install for Windows.bat
  Themes/Name/Scripts/Zebra3.txt
  Themes/Name/Images/...
```

Colors come from the description. The layout is the Tau Ceti Hull layout. Every zip is checked with the same contrast and color-vision rules as `tools/zt_check.py`.

## Membership

- Free: unlimited previews, no download.
- Member: the site membership, $6 a month or $48 a year. 5 custom theme downloads each calendar month. Unused downloads do not roll over. The monthly member theme (Moss Brass) is separate and does not use one of the five. Join at `/members/`.
- Single theme: $3, one download of that purchase.

Sign-in uses a Polar customer session token (`customer_session_token`) or a succeeded `checkout_id`. The worker checks Polar, then signs a grant. Counts live in the DownloadLedger durable object.

Secrets, set with wrangler and never committed:

- `POLAR_ACCESS_TOKEN` from the Polar sandbox
- `GRANT_SECRET` any long random string
- `LLM_API_KEY` optional, for an OpenAI-compatible rewrite of vague descriptions

Known color words and short changes ("warmer", "more red", "dark purple instead") are handled without the model, so a preview still works when no key is set.
