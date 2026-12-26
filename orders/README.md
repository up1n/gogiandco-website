# Website orders

Full payment only, no reservations, no stock limit (Upvan, 25 Dec). Every 10 paid tandoors not yet shipped, Upvan gets a HubSpot task.

Takes orders from the cart on gogiandco.com. A Cloudflare Worker with a D1 database, on the free plan.

- `POST /order` from the cart: works the price out again (`src/pricing.js`), gives the order a number (GOGI-1001 and up), saves it in D1, and copies it to HubSpot (contact, deal in "Tandoor leads", same-day task for Upvan).
  - "Order and pay" for flat-rate delivery, under 6 tandoors, once payments are open: opens a Stripe Checkout page with the exact total, delivery fee, sales tax and the terms tick box.
  - Before payments open: saved as an unpaid order; we email the payment link or invoice from 1 January.
  - 6 or more: saved for a food-business check before payment. 30 or more, or outside the flat-rate area: custom quote.
- `POST /stripe`: Stripe's webhook (`checkout.session.completed`, `checkout.session.async_payment_succeeded`, `charge.refunded`) marks the order paid or refunded and moves the HubSpot deal to "Paid (closed)".
- `GET /orders?key=…`: the latest 500 orders (private). `GET /stats?key=…`: counts per day and status, no personal details, for the dashboard.

Prices and delivery live in `src/pricing.js` and in the cart script in `index.html`. Change both together. `npm run bundle` refreshes `src/zipmiles.js` from the site's `zip-miles.js` and builds `dist/worker.js`.

## Set-up (owner does the secret steps)

1. Cloudflare (account order@gogiandco.com): create the D1 database `gogi-orders`, and the Worker `gogi-orders` from `dist/worker.js`. Bind the database as `DB`. Variables: `SITE` = `https://gogiandco.com`, `PAY_LIVE` = `false`, `PAY_OPENS_AT` = `2027-01-01T05:00:00Z`. Leave Observability > Logs off: orders hold names and emails.
2. Secrets (Worker > Settings > Variables and secrets, type "Secret"), pasted by the owner, never into chat or this repo:
   - `DASH_KEY`: a password of 12 characters or more for `/orders` and `/stats`.
   - `HUBSPOT_TOKEN`: HubSpot private app token with scopes crm.objects.contacts.write/read, crm.objects.deals.write/read.
   - `STRIPE_KEY`: Stripe restricted key "gogi-orders worker" (Checkout Sessions: Write; everything else None).
   - `STRIPE_WEBHOOK_SECRET`: from Stripe > Developers > Webhooks > Add endpoint `https://gogi-orders.<account>.workers.dev/stripe`, events `checkout.session.completed`, `checkout.session.async_payment_succeeded` and `charge.refunded`.
3. On 1 January, once payments may open: set `PAY_LIVE` to `true`. Each part works without the others: no HubSpot token = no HubSpot copy; no Stripe key = orders are saved unpaid.
