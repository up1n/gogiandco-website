# Visitor counter

Live visitor dashboard and visit database for gogiandco.com. A Cloudflare Worker with a D1 database, on the free plan.

- `/visits.js` (site root) sends page views to the Worker.
- `src/index.js` stores visits and serves the dashboard. `src/dashboard.html` is the dashboard page.
- The dashboard password is the `DASH_KEY` secret in Cloudflare (12 characters or more). Never commit it.
- Run it locally: copy `.dev.vars.example` to `.dev.vars`, set a password, `npm install`, `npm run dev`.
- Leave the owner's own devices out: open `https://gogiandco.com/?count=off` once on each.

What is stored is described on `/privacy.html#statistics`. Change both together.

## How it is deployed

In the Cloudflare account of order@gogiandco.com: Worker `gogi-visits`, with the D1 database `gogi-visits` bound as `DB`, the variable `SITE` = `https://gogiandco.com`, the secret `DASH_KEY`, and the daily cron `10 9 * * *`. To update it, run `npm run bundle` and paste `dist/worker.js` into the Worker's online editor.

Keep Observability > Logs turned off for this Worker: request logs hold IP addresses.
