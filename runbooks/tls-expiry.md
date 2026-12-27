# The certificate is about to expire (or we cannot see it)

**Alarms:** `tls_certificate_expiring`, `tls_certificate_unreadable`.
**What it takes down:** every address at once: `app.` (client dashboard), `admin.`, `api.` and
`hooks.` (the phone company's way in). They all use one certificate.

**Which certificate:** since 23 Nov 2026 (D-1037) the one Cloudflare made for this server ("Origin
certificate", for `whybvoice.com` and `*.whybvoice.com`), at `/etc/ssl/whyb/live/fullchain.pem`. It
was made to last until 2041 and **nothing renews it**. Let's Encrypt and certbot are switched off here:
do not start them again. So this alarm does not mean that a renewal failed. It means that another
certificate than ours was put there, or that ours really is at its end.

## 0. What the alarm actually measured

The check does **not** connect to `hooks.whybvoice.com`. Cloudflare proxies that name in
Full (strict) mode, so a handshake with the public name returns Cloudflare's own edge
certificate — which renews itself and stays valid long after ours has died. The check
handshakes with the **origin** (`TLS_ORIGIN_ADDRESS`, default `host.docker.internal:443`)
and puts the public hostname in SNI, so what it reports is the certificate **nginx is
serving right now**.

That distinction matters for triage: this alarm can fire while the site still looks fine
from a browser. It is telling you what Cloudflare will start rejecting with a 526.

## 1. `tls_certificate_expiring`: put a good one there

**Look first.** What is on the server, and what nginx really shows:

```
sudo openssl x509 -in /etc/ssl/whyb/live/fullchain.pem -noout -subject -enddate -ext subjectAltName
openssl s_client -connect 127.0.0.1:443 -servername hooks.whybvoice.com </dev/null 2>/dev/null | openssl x509 -noout -enddate
```

- **The file ends years from now, and nginx shows an earlier day:** nginx still holds the old one.
  `sudo nginx -t && sudo systemctl reload nginx`, then the second line again. Done.
- **The file itself is wrong:** the certificate Cloudflare made is also kept beside it. If
  `sudo openssl x509 -in /etc/ssl/whyb/origin.pem -noout -enddate` ends years from now, put it back:

  ```
  sudo install -m 0600 /etc/ssl/whyb/origin.pem /etc/ssl/whyb/live/fullchain.pem
  sudo install -m 0600 /etc/ssl/whyb/origin.key /etc/ssl/whyb/live/privkey.pem
  sudo nginx -t && sudo systemctl reload nginx
  ```
- **Both are at their end, or lost:** make a new one in Cloudflare (the zone `whybvoice.com`, SSL/TLS,
  Origin Server, Create certificate, for `whybvoice.com` and `*.whybvoice.com`), and put it in place
  with the box of `runbooks/whyb-cutover.md` §8, whose last two lines prove that the key belongs to
  it. Then `sudo nginx -t && sudo systemctl reload nginx`. The call loop's own server has a
  certificate of its own: `runbooks/voice-worker.md`, "Looking after the server".

After any of them, run the second line of "Look first" again: it is what the alarm measures.

## 2. If it has already expired

Cloudflare answers 526 for every proxied hostname: the dashboard, the console, the API and
the webhook receiver are all down. Order of recovery:

1. Put a good certificate there and reload nginx (§1). This is the only real fix.
2. **Do not** switch the zone to Flexible to "get it back". That serves client traffic over
   an unencrypted origin leg, which is a data-protection incident on a platform holding
   callers' phone numbers.
3. A call under way goes on. New ones are not answered while it lasts: Plivo and our call loop both
   ask these addresses. What a finished call still had to report is sent again for about eleven
   minutes; after that the call is settled from Plivo's records, without its transcript.

## 3. `tls_certificate_unreadable` — we could not see it at all

The check could not complete a handshake with the origin. In order of likelihood:

1. **nginx is not running**, in which case everything is already down and this is the
   second alarm you got, not the first.
2. **`TLS_ORIGIN_ADDRESS` is wrong for this host.** It defaults to
   `host.docker.internal:443`, which is correct for the compose stack. A worker running
   outside a container needs `127.0.0.1:443`.
3. **The host firewall changed** and the container gateway can no longer reach 443.

A 403 from that address is **not** a failure of this check — nginx's origin lock refuses
non-Cloudflare addresses at the HTTP layer, after the handshake, and the certificate is
read from the handshake. If you can `openssl s_client` it, the check can too.

Treat an unreadable certificate as urgent: it is not a certificate that is fine, it is a
certificate nobody is watching, and the expiry alarm cannot fire while this one is firing.

## 4. What is NOT ours

- **Domain registration expiry.** The registrar is the authority and the notice goes to
  the registrant. Nothing in this repo can renew it. Keep the registrar's contact address
  one a human reads (OPERATIONS §4, external items).
- **The Cloudflare edge certificate.** Cloudflare's own, renewed by them.
