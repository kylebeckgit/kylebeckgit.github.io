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

Membership product ids are the live site plans in `wrangler.jsonc`. The server is sandbox (`https://sandbox-api.polar.sh`) until `POLAR_SERVER=production`.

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
- Member: the site membership, $10 a month or $79 a year. 5 custom theme downloads each calendar month. Unused downloads do not roll over. The monthly member theme (Moss Brass) is separate and does not use one of the five. Join at `/members/`.

Sign-in is the members page. The theme page reads that session, and the worker checks Polar before a download. Counts live in the DownloadLedger durable object.

Secrets, set with wrangler and never committed:

- `POLAR_ACCESS_TOKEN` from Polar, with `customers:read`
- `GRANT_SECRET` any long random string
- `MEMBER_TOKEN_SECRET` the same string on the members worker
- `LLM_API_KEY` optional, for an OpenAI-compatible rewrite of vague descriptions

Known color words and short changes ("warmer", "more red", "dark purple instead") are handled without the model, so a preview still works when no key is set.
