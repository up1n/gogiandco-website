# Hosting on Cloudflare

Publishes the website from this repository to Cloudflare as the Worker `gogi-site`. Free plan.

- `build.mjs` copies only website files to `hosting/public`. A new file or folder it doesn't recognise stops the build, and the last good version stays live. Add it to `PUBLIC_DIRS`, `PRIVATE` or `TYPES`.
- `worker.js` opens folders such as `/cookbook/en/` and answers "not found". Page addresses keep their `.html`.
- `_headers` keeps the `workers.dev` test address out of search engines.

Try it on your own computer: `cd hosting && npx wrangler dev`.
Cloudflare build settings: root directory `hosting`, no build command, deploy command `npx wrangler deploy`.
