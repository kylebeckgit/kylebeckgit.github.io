# Worker error logging (WEB-21)

Prepared for the kbsound Cloudflare account (`870387471cb61b49ee62877646bcae2e`).
This is a plan only. Do not change the live Workers until Kyle says yes.

## What I found (read-only, 30 Nov 2026)

`kyle-instruments`, `kyle-instruments-preview`, and `jam-room` all have:

- `observability`: unset
- `logpush`: false
- no tail consumers

So a crash or a `console.error` in those Workers is not stored in Workers Logs today. `wrangler tail` still works for a live session, but it is not a log history.

## What to turn on

Workers Logs plus traces, in script settings. This does not require a Logpush job or a new Worker.

- Logs at 100% of requests, with invocation logs, so errors are not sampled away
- Traces at 10% to keep volume down
- No Logpush destination unless we later want logs off the Cloudflare dashboard

The jam-room Wrangler config in this repo already has that block, so a future `wrangler deploy` would keep it. `kyle-instruments` is not in this repo; use the JSON in this folder and a settings patch, not a code deploy.

## Preferred enable step (settings only, no code deploy)

After Kyle's yes, PATCH script settings for `jam-room` and `kyle-instruments`. Do not upload a new script. A dashboard path is Workers, then the script, then Settings, then Observability.

The request body is in `script-settings.json`. Apply it per Worker:

- `PATCH /accounts/870387471cb61b49ee62877646bcae2e/workers/scripts/jam-room/script-settings`
- `PATCH /accounts/870387471cb61b49ee62877646bcae2e/workers/scripts/kyle-instruments/script-settings`

`kyle-instruments-preview` can get the same settings if we want preview failures logged too. It is optional.

After it is on, confirm in the dashboard that Workers Logs shows new requests, and that an intentional `console.error` (or a 500) appears at error severity.

## What not to do

- Do not run `wrangler deploy` just to turn logs on; that republishes Worker code
- Do not enable Logpush until there is a destination and a cost decision
- Do not print, commit, or log `ADMIN_TOKEN` or other secrets. Once logs are on, avoid putting tokens in query strings; `redact_query_string` can be turned on later if those Workers start carrying secrets in URLs

## Later, if we want richer errors

Workers Logs already records uncaught exceptions and `console.error`. Structured JSON (`console.error(JSON.stringify({ message, path, status }))`) would make those easier to filter. That can be a follow-up in Worker source, still gated on Kyle's yes before any live deploy.
