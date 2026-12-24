# Admin Mailbox Setup (`/admin`)

World Community Church now includes a private `/admin` mailbox powered by **Resend** (sending + receiving), with zero runtime npm dependencies and strict admin-only authentication.

## 1. Set up Resend (Sending + Receiving)

1. Verify your church domain inside **Resend → Domains**.
2. Enable **Receiving** for that domain (Resend shows the `MX` record to add at your DNS provider, e.g. `inbound-smtp.…`).
3. Create a **Full Access** API key in **Resend → API Keys**.
   - Sending-only keys cannot read `/emails/receiving` or list domains.
4. *(Optional)* Create a Resend webhook pointing to `https://your-site.com/api/webhooks/resend` subscribed to `email.received`, then save its `whsec_…` signing secret as `RESEND_WEBHOOK_SECRET`. The mailbox reads live from Resend either way, so webhooks are optional.

## 2. Generate Credentials

Generate a salted `scrypt` password hash (recommended over a plaintext password):

```bash
npm run hash-password
```

Generate a strong cookie signing secret:

```bash
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
```

## 3. Configure Environment Variables

Copy `.env.example` to `.env` for local runs, or add the same variables in your host dashboard (Netlify → Site configuration → Environment variables):

| Variable | Required | Description |
| --- | --- | --- |
| `RESEND_API_KEY` | Yes | Resend **Full Access** API key (`re_...`) |
| `RESEND_FROM_ADDRESS` | Yes | Defaults to `World Community Church <office@worldcommunitychurch.com>` |
| `RESEND_ALLOWED_FROM` | No | Comma-separated extra sender aliases for the `From` dropdown |
| `CHURCH_SITE_URL` | No | Public site URL (e.g. `https://worldcommunitychurch.com`) for the website link in sent email footers |
| `EMAIL_LOGO_URL` | No | Override URL for the email header logo (defaults to `https://worldcommunitychurch.netlify.app/images/logo.png` so it loads reliably even before custom-domain DNS finishes propagating) |
| `ADMIN_EMAIL` | Recommended | If set, both email and password are required on `/admin` login (e.g. `office@worldcommunitychurch.com`) |
| `ADMIN_PASSWORD_HASH` | Yes* | Output of `npm run hash-password` (`scrypt:...`) |
| `ADMIN_PASSWORD` | Yes* | Plaintext fallback if you skip `ADMIN_PASSWORD_HASH` |
| `SESSION_SECRET` | Yes (prod) | 64-char random hex string signing `HttpOnly` session cookies |
| `SESSION_TTL_HOURS` | No | Session length in hours (default `12`, max `168`) |
| `RESEND_WEBHOOK_SECRET` | No | Resend webhook signing secret (`whsec_...`) |

## 4. Run Locally

```bash
npm start
```

- Website: `http://127.0.0.1:3000/`
- Admin mailbox: `http://127.0.0.1:3000/admin`

## 5. Deploy to Netlify

`netlify.toml` and `netlify/functions/admin-api.mjs` are already wired up:

1. Connect the repo to Netlify (no build step needed).
2. Add the environment variables from Step 3.
3. Deploy — `/admin`, `/api/admin/*`, and `/api/webhooks/resend` route automatically with `HttpOnly; SameSite=Strict; Secure` cookies and `X-Robots-Tag: noindex, nofollow`.

> **Note:** On serverless hosts, the built-in login rate limiter is per function instance; consider enabling your host's rate-limiting/WAF rule on `/api/admin/login` for distributed brute-force protection.

## Keyboard Shortcuts

- `c` — Compose new email
- `r` — Refresh current folder
- `/` — Search loaded messages
- `j` / `k` — Next / previous message
- `a` — Reply to selected message
- `Ctrl/Cmd + Enter` — Send open draft
- `Esc` — Close modal or clear search
