# Hosting on Cloudflare

Publishes the website from this repository to Cloudflare as the Worker `gogi-site`. Free plan. gogiandco.com has run here since 27 December 2026: every merge to `main` goes live in a few minutes.

Set in the Cloudflare dashboard, not here: the route `gogiandco.com/*`, the redirect from www, Always Use HTTPS, minimum TLS 1.2. The domain's website records must stay "Proxied", or visitors go to GitHub instead.

- `build.mjs` copies only website files to `hosting/public`. A new file or folder it doesn't recognise stops the build, and the last good version stays live. Add it to `PUBLIC_DIRS`, `PRIVATE` or `TYPES`.
- `worker.js` opens folders such as `/cookbook/en/` and answers "not found". Page addresses keep their `.html`.
- `_headers` keeps the `workers.dev` test address out of search engines.

`media/` holds approved reels and pictures only. Everything in it is public, and other sites may read it, so the posting scripts can fetch from `https://gogiandco.com/media/<file>`. Never put a draft there. 25 MB per file at most.

Try it on your own computer: `cd hosting && npx wrangler dev`.
Cloudflare build settings: root directory `/`, no build command, deploy command `cd hosting && npx wrangler deploy`, preview builds off (they would run another command).
