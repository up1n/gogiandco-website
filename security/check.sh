#!/usr/bin/env bash
# Weekly safety check of Gogi & Co.'s own site, domain and order system. Read-only: it places no orders and changes nothing.
set -u
D=gogiandco.com; O=https://gogi-orders.order-8a4.workers.dev; V=https://gogi-visits.order-8a4.workers.dev; bad=0
ok()   { echo "PASS  $1"; }
no()   { echo "FAIL  $1"; bad=$((bad+1)); }
note() { echo "NOTE  $1"; }
is()   { [ "$2" = "$3" ] && ok "$1" || no "$1 (expected $3, got ${2:-nothing})"; }
code() { curl -s -o /dev/null -m 20 --retry 2 -w '%{http_code}' "$@"; }
txt()  { dig +short +time=5 +tries=3 TXT "$1" @1.1.1.1 | tr -d '"'; }

is   "website answers over https" "$(code https://$D/)" 200
is   "http is sent to https" "$(code http://$D/)" 301
curl -s -m 20 -o /dev/null --tls-max 1.1 https://$D/ && no "old insecure TLS refused" || ok "old insecure TLS refused"
end=$(echo | openssl s_client -connect $D:443 -servername $D 2>/dev/null | openssl x509 -noout -checkend 864000 >/dev/null && echo yes)
is   "certificate good for 10+ days" "$end" yes
for p in .env .git/config README.md security/check.sh counter/.dev.vars orders/.dev.vars; do is "no private file at /$p" "$(code https://$D/$p)" 404; done
ns=$(dig +short NS $D @1.1.1.1); [ -n "$ns" ] && ! grep -qv '\.ns\.cloudflare\.com\.$' <<<"$ns" && ok "domain is run by Cloudflare only" || no "domain is run by Cloudflare only"
curl -sI -m 20 --retry 2 https://$D/ | grep -qi '^server: cloudflare' && ok "website is served by Cloudflare" || no "website is served by Cloudflare"
is   "www goes to the main address" "$(curl -s -o /dev/null -m 20 --retry 2 -w '%{http_code} %{redirect_url}' "https://www.$D/a?b=1")" "301 https://$D/a?b=1"
mx=$(dig +short MX $D @1.1.1.1); [ -n "$mx" ] && ! grep -qiv 'google' <<<"$mx" && ok "email goes to Google only" || no "email goes to Google only"
grep -q 'include:_spf.google.com' <<<"$(txt $D)" && ok "SPF record" || no "SPF record"
grep -q 'v=DKIM1' <<<"$(txt google._domainkey.$D)" && ok "DKIM record" || no "DKIM record"
m=$(txt _dmarc.$D); case "$m" in *p=reject*|*p=quarantine*) ok "DMARC blocks fake email from us";; *p=none*) note "DMARC only watches (p=none): fake email from us is not blocked yet";; *) no "DMARC record";; esac
[ -n "$(dig +short DS $D @1.1.1.1)" ] && ok "DNSSEC on" || note "DNSSEC is off"
for p in orders stats duties; do is "order system /$p is locked" "$(code $O/$p)" 401; is "order system /$p refuses a wrong password" "$(code "$O/$p?key=wrong-password-check")" 401; done
is   "order system /backup is locked" "$(code $O/backup)" 401
is   "order system /feed is locked" "$(code $O/feed)" 401
is   "order system /feed refuses a password in the address" "$(code "$O/feed?key=wrong-password-check")" 401
is   "order system /update is locked" "$(code -X POST -d '{}' $O/update)" 401
is   "orders refused from other websites" "$(code -X POST -H 'origin: https://example.com' -d '{}' $O/order)" 403
is   "questions refused from other websites" "$(code -X POST -H 'origin: https://example.com' -d '{}' $O/ask)" 403
is   "fake payment message refused" "$(code -X POST -d '{}' $O/stripe)" 400
for p in api/live api/report export.csv; do is "visitor data /$p is locked" "$(code $V/$p)" 401; done
echo; [ $bad = 0 ] && echo "All checks passed." || { echo "$bad check(s) failed."; exit 1; }
