# PulsePass — Neon Event Ticketing

Event ticketing with sandbox checkout, rotating 30-second QR tickets, gate scanning, refunds and organiser/admin dashboards.

**Stack:** HTML/CSS/JS frontend · Node.js + Express API · PostgreSQL database · deploys to Vercel (or any Linux server).

```
pulsepass/
├── public/            ← frontend (index.html, style.css, app.js)
├── src/
│   ├── app.js         ← Express API (all /api routes)
│   ├── auth.js        ← login tokens (JWT) + signed rotating QR codes
│   ├── db.js          ← database connection (PostgreSQL or built-in local DB)
│   └── schema.sql     ← database tables
├── api/index.js       ← Vercel entry point
├── server.js          ← local / VPS entry point
├── test/api.test.js   ← automated tests
├── vercel.json
└── .env.example       ← settings template
```

---

## What the backend added

| Before (frontend only) | Now |
|---|---|
| Data lived in JS arrays, lost on refresh | Stored in PostgreSQL |
| Anyone could pick "Admin" from a dropdown | Real accounts (email + password, hashed with bcrypt). Roles: attendee, organiser, admin |
| QR = `TKT-1001\|slot\|PULSE`, anyone could fake one | QR is signed by the server (HMAC). Fakes and old screenshots are rejected |
| Two buyers at once could oversell | Seats are reserved in one database statement, so overselling can't happen |
| Ticket list showed everyone's tickets | You only see your own tickets |
| Event names were inserted as raw HTML (XSS risk) | All text is escaped |

### New features
- Login / sign-up, and you stay logged in after a refresh
- Search events by name or venue
- Seat progress bar, "Only N left!" label, event date and description
- Quantity +/− buttons with the live order total
- Sandbox cards: `4242 4242 4242 4242` is approved, `4000 0000 0000 0002` is declined
- QR countdown bar; the code refreshes itself every 30 s
- Used and refunded tickets show "CHECKED IN" or "REFUNDED" in place of the QR
- Refund asks you to confirm first, and closes once the event starts
- **Camera QR scanning** at the gate (works on a phone), with a green or red result and vibration
- Organisers only see and scan their own events. The dashboard has a per-event table and refreshes every 10 s
- Admin panel: user, event, ticket and blocked-scan counts, plus a fraud log with timestamps
- Toast messages, loading states on buttons, mobile layout, nicer printed ticket

---

## Step 1 — Run it on your computer

1. Install **Node.js 20 or newer** from https://nodejs.org (LTS).
2. Open a terminal in the `pulsepass` folder and run:
   ```bash
   npm install
   npm start
   ```
3. Open http://localhost:3000.
   - Log in as admin with `admin@pulsepass.local` / `admin12345`, or create your own account.
   - With no `DATABASE_URL`, a built-in Postgres-compatible database is saved in `.data/`, so you don't need to install anything. Delete `.data/` to reset.
4. Optional: run the automated tests with `npm test`.

**Try the full flow:** sign up as an attendee → Book Ticket → Pay → Copy QR code → log out → log in as admin (or an organiser) → Organiser tab → paste the code → Scan & Verify. Scan it again and it's rejected as a duplicate. Wait 60 s with an old code and it's rejected as expired.

## Step 2 — Create the online database (free)

Use **Neon** (free PostgreSQL that works well with Vercel):

1. Sign up at https://neon.tech → **Create project** (pick the region closest to you, e.g. Singapore or Frankfurt).
2. On the dashboard click **Connect** and copy the connection string. It looks like:
   `postgresql://user:password@ep-xxxx-pooler.region.aws.neon.tech/neondb?sslmode=require`
3. Keep it secret. It's your database password.

You don't need to create any tables. The app creates them, the admin account and 2 demo events the first time it starts.

> Alternatives: Supabase (Project Settings → Database → connection string) or Railway's PostgreSQL. Any PostgreSQL URL works.

## Step 3 — Put the code on GitHub

1. Create a free account at https://github.com, then **New repository** → name it `pulsepass` → **Create** (leave "Add README" unchecked).
2. In the `pulsepass` folder:
   ```bash
   git init
   git add .
   git commit -m "PulsePass: backend, database and new features"
   git branch -M main
   git remote add origin https://github.com/YOUR-USERNAME/pulsepass.git
   git push -u origin main
   ```
   `.gitignore` already keeps `node_modules/`, `.env` and `.data/` out of GitHub.
3. After any later change:
   ```bash
   git add .
   git commit -m "Describe your change"
   git push
   ```

## Step 4 — Deploy on Vercel

1. Sign up at https://vercel.com **with your GitHub account**.
2. **Add New… → Project** → pick the `pulsepass` repo → **Import**.
3. Framework Preset: **Other**. Leave the build and output settings empty.
4. Open **Environment Variables** and add:

   | Name | Value |
   |---|---|
   | `DATABASE_URL` | the Neon connection string from Step 2 |
   | `JWT_SECRET` | a long random string (see below) |
   | `QR_SECRET` | a *different* long random string |
   | `ADMIN_EMAIL` | your admin email |
   | `ADMIN_PASSWORD` | a strong admin password |

   Make a random string with:
   ```bash
   node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
   ```
5. Click **Deploy**. In about a minute you get a link like `https://pulsepass-xxxx.vercel.app`.
6. Open `https://your-link.vercel.app/api/health`. It should show `{"ok":true}`.

From now on, every `git push` to `main` redeploys the site automatically.

> **Tip:** Vercel can also create the database for you: Project → **Storage** → **Create Database → Neon**. It adds the database URL to your environment variables. If it's named differently (e.g. `POSTGRES_URL`), add a `DATABASE_URL` variable with the same value.

> `ADMIN_EMAIL` / `ADMIN_PASSWORD` only take effect when the database is **empty** (first start). If you deployed with the defaults already, log in with `admin@pulsepass.local` / `admin12345` and change it in the database, or empty the tables.

## Step 4 (alternative) — Deploy on a virtual private server (VPS)

Use this if you have an Ubuntu VPS (DigitalOcean, AWS EC2, Azure VM, Hostinger…) in place of Vercel:

```bash
# 1. Install Node.js 22, PostgreSQL, nginx
curl -fsSL https://deb.nodesource.com/setup_22.x | sudo -E bash -
sudo apt-get install -y nodejs postgresql nginx
sudo npm install -g pm2

# 2. Create the database
sudo -u postgres psql -c "CREATE USER pulse WITH PASSWORD 'choose-a-password';"
sudo -u postgres psql -c "CREATE DATABASE pulsepass OWNER pulse;"

# 3. Get the code
git clone https://github.com/YOUR-USERNAME/pulsepass.git && cd pulsepass
npm ci --omit=dev
cp .env.example .env
nano .env    # DATABASE_URL=postgresql://pulse:choose-a-password@localhost:5432/pulsepass  + the secrets

# 4. Run it forever (restarts on crash/reboot)
NODE_ENV=production pm2 start server.js --name pulsepass
pm2 save && pm2 startup
```

Then point nginx at the app. Create `/etc/nginx/sites-available/pulsepass`:
```nginx
server {
  listen 80;
  server_name your-domain.com;
  location / { proxy_pass http://127.0.0.1:3000; proxy_set_header Host $host; }
}
```
```bash
sudo ln -s /etc/nginx/sites-available/pulsepass /etc/nginx/sites-enabled/
sudo nginx -t && sudo systemctl reload nginx
sudo apt-get install -y certbot python3-certbot-nginx && sudo certbot --nginx   # free HTTPS
```
Update later with: `git pull && npm ci --omit=dev && pm2 restart pulsepass`.

> Camera scanning needs **HTTPS** (Vercel gives you HTTPS automatically; on a VPS use certbot as above).

---

## API reference

| Method | Path | Who | What |
|---|---|---|---|
| POST | `/api/auth/register` | anyone | `{name, email, password, role: attendee\|organiser}` |
| POST | `/api/auth/login` | anyone | `{email, password}` → `{token, user}` |
| GET/PATCH | `/api/auth/me` | logged in | get / rename current user |
| GET | `/api/events?q=` | anyone | list and search events |
| POST | `/api/events` | organiser, admin | create an event |
| POST | `/api/orders` | logged in | `{eventId, qty, cardNumber}` sandbox purchase |
| GET | `/api/tickets/mine` | logged in | my tickets |
| GET | `/api/tickets/:id/qr` | ticket owner | current signed 30 s QR code |
| POST | `/api/tickets/:id/refund` | ticket owner | refund an unused ticket |
| POST | `/api/scan` | organiser, admin | `{token}` → verify and check in |
| GET | `/api/stats/organiser` | organiser, admin | sales dashboard |
| GET | `/api/admin/overview` | admin | totals and fraud log |

Logged-in requests send `Authorization: Bearer <token>`.

## Notes
- Payments are **sandbox only**. No real card is charged and card numbers are not stored. For real payments, connect a gateway (e.g. Stripe, or a local one like PayFast/JazzCash/Easypaisa) in `POST /api/orders`.
- Sign-up as "organiser" is open for demo purposes. For a real launch, let only the admin promote users to organiser.
