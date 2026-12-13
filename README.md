# PulsePass — Events in Islamabad & Rawalpindi

A twin-city event marketplace: announcers publish events in Islamabad or Rawalpindi, anyone can browse them without an account, and people book tickets with live QR codes that work offline.

## What's in v6

- **Campus section** (`#/campus`): 14 universities in Islamabad and Rawalpindi (NUST, QAU, COMSATS, FAST, Air, Bahria, IIUI, NUML, AIOU, Riphah, FJWU, Arid, RMU, Foundation). Each has its own page, map pin and list of upcoming events. Announcers mark an event as "Held at a university" in the event form.
- **Messages** (`#/messages`):
  - Anyone signed in can **ask the announcer** a question from an event page.
  - Announcers can **message a university** about hosting or promoting an event.
  - Conversations refresh every 4 seconds. Unread counts appear in the nav and in notifications.
- **University representatives:** the admin picks a person in *Admin → People → Represents*. That person then receives and answers the university's messages, and the university shows "✓ Verified". Until a university has a representative, its messages go to the admins.
- **Maps** (Leaflet with OpenStreetMap/CARTO tiles, free, no API key):
  - Explore has a **Map view**, and **Nearest to me** sorting that shows the distance on every card.
  - Each event page shows its exact pin, **Show my live location** (your position updates as you move), the distance and **Get directions**.
  - Announcers set the pin by tapping the map, dragging it or using *Use my current location*. The pin must be inside Islamabad/Rawalpindi.
- **Usability:** a *Recently viewed* row, the `/` key to jump to search, and a mobile bottom bar with Explore, Tickets, Campus, Inbox and Announce.
- **New API:**
  - `GET /api/events?campus=1|university=ID|sort=near&lat=&lng=`
  - `GET /api/meta` (now includes universities and areas)
  - `GET/POST /api/conversations`
  - `GET /api/conversations/:id?after=`
  - `POST /api/conversations/:id/messages`
  - `PATCH /api/admin/users/:id {universityId}`

## What's in v5

**New features**
- **Promo codes:** announcers create codes such as `EARLYBIRD` (1–100% off, with an optional usage limit). Buyers apply them at checkout, and a 100% code needs no card. Usage is capped atomically, so a code can never be over-used. The guest-list CSV shows which code each guest used.
- **Notifications bell:** people get notified about seats opening up on a waitlist, received tickets, event time or venue changes, cancellations, and messages from the announcer.
- **Message your guests:** announcers post updates ("Gates open at 7 pm") that reach every ticket holder and appear on the event page.
- **Announcer profiles** (`#/organiser/:id`): name, events, tickets sold, average rating, and upcoming events.
- **Featured events:** admins feature events in a strip on the homepage.
- **"You might also like":** similar events on every event page.
- **Cover images:** announcers can paste an https image link.

**Scalability**
- Waitlist processing is locked **per event** (it was site-wide), so a busy event never slows down purchases for other events.
- The database pool is small and closes idle connections on Vercel (`DB_POOL_MAX`, default 3 per instance). For heavy traffic on Supabase, use the **Transaction pooler** connection string (port 6543).
- Per-IP rate limits:
  - logins and sign-ups: 30 per minute
  - other writes: 120 per minute
  - reads: 600 per minute
  - promo-code checks: 20 per minute
  - Set `RATE_LIMIT=off` to disable them.
- Public lists are cached by Vercel's CDN, and tickets in an order are inserted in a single query.
- New indexes cover notifications, updates, featured events and ticket status.
- Security headers are added (`nosniff`, frame blocking, referrer policy).

New API routes: `POST /api/events/:id/promo-check`, `GET|POST /api/events/:id/promos`, `DELETE /api/events/:id/promos/:pid`, `GET|POST /api/events/:id/updates`, `GET /api/notifications`, `POST /api/notifications/read`, `GET /api/organisers/:id`, `PATCH /api/admin/events/:id` (featured). `GET /api/events` also accepts `featured=1`, `organiser=` and `exclude=`.

## What's in v4

| For visitors | For announcers | For admins |
|---|---|---|
| Browse without signing in · city switch (Islamabad / Rawalpindi / both) · search by event, venue or sector (F-7, Saddar…) · category chips with counts · date (today / weekend / 7 / 30 days) · price (free / under 1,000 / under 3,000) · sort (soonest, selling fast, price, newest) · save events (heart) · share links · add to calendar · Google Maps directions · light & dark mode · mobile bottom navigation | Instant announcer account · event form with city, area suggestions, start/end time, free or paid tickets and a live preview · edit events · cancel with automatic refunds · download guest list (CSV) · sales, revenue, check-in dashboard · gate scanner (camera or paste) | People search, roles, approve announcers, unlock accounts, reset passwords · security log |

Design: warm neutral base, one deep-teal colour for every action, amber only for urgency (few seats left, held seats), green/red only for success/danger; each category has its own muted colour for quick scanning.

Set `ORGANISER_APPROVAL=true` if new announcers should wait for admin approval (default: instant).

### New API routes
- `GET /api/events?q=&city=&category=&when=&price=&sort=&page=&limit=&ids=` → `{events, total, page, hasMore}`
- `GET /api/meta` → cities, categories, counts · `GET /api/events/:id` → one event
- `PATCH /api/events/:id` (owner/admin) · `POST /api/events/:id/cancel` (refunds everyone) · `GET /api/events/:id/attendees.csv`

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
| Data lived in JS arrays, lost on refresh | Stored in PostgreSQL (Supabase, Neon or your own) |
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
- **Organiser approval:** people who sign up to host events start as attendees. The admin approves them in **Admin → Users** (or changes anyone's role there)
- **Change password** under *Account & security*
- **Login protection:** 5 wrong passwords lock that account for 15 minutes (30 per IP). Lockouts appear in the admin's security log
- **Password help:** Show/Hide button, Caps Lock warning, no auto-capitalising on phones, spaces at the start/end ignored, a "tries left" counter, and admin **Unlock** / **Reset password** buttons

### Innovation features
| Feature | What it does | Why it matters |
|---|---|---|
| **Offline rotating QR** | The phone gets a secret key per ticket once, then makes a new QR every 30 s by itself (HMAC-SHA256, the same idea as 2-factor apps). Works with **no internet** at the gate | Gates are often crowded with no signal. Screenshots still expire, and fakes still fail |
| **Installable app (PWA)** | "⬇ Install app" button / *Add to Home screen*. Opens offline, with tickets and events saved on the device | Feels like a native app, without an app store |
| **Secure ticket transfer** | "🎁 Send to a friend" by email. A new key is issued, so the old owner's QR (even screenshots or offline copies) stops working immediately. Max 2 transfers, face value only | Stops scalping and duplicate tickets |
| **Smart waitlist** | Sold-out events have "Join waitlist". When someone refunds, the seat is **held for the next person for 30 min**, with a live countdown banner and a "Claim it now" button | Fair: no refreshing the page to grab freed seats |
| **Verified reviews** | Only people whose ticket was **scanned at the gate** can rate an event (★ 1–5 + comment) | Ratings can't be faked |
| **Calendar, directions, countdown** | `.ics` calendar file with a 2-hour reminder, Google Maps directions, "Starts in 3 days" / "Happening now" | Fewer no-shows |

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

Pick **one**: Supabase (2A) or Neon (2B). The app works the same with either.

### 2A — Supabase

1. Go to https://supabase.com → **Start your project** → sign in with GitHub.
2. **New project**:
   - Organization: your own (create one if asked), Free plan.
   - Project name: `pulsepass`
   - Database password: click **Generate a password**, or type one with **letters and numbers only** (symbols like `@ # / ?` break the connection link). **Save it somewhere**, you need it in a moment.
   - Region: the closest to your users (for Pakistan: *South Asia (Mumbai)*).
   - Click **Create new project** and wait 1–2 minutes.
3. Click the **Connect** button at the top of the project page.
4. Choose **Transaction pooler** (this is the one for Vercel, because Vercel runs the app as short-lived serverless functions). Copy the string. It looks like:
   `postgresql://postgres.abcdefghijk:[YOUR-PASSWORD]@aws-0-ap-south-1.pooler.supabase.com:6543/postgres`
5. Replace `[YOUR-PASSWORD]` (including the brackets) with your database password. This whole line is your `DATABASE_URL`.

You don't need to create tables. When the app starts it creates them, the admin account and 2 demo events. After your first visit you'll see them in Supabase → **Table Editor**.

> Security: the tables are created with **Row Level Security enabled**, so Supabase's public API keys can't read them (for example password hashes). The app connects directly as the database owner, so it isn't affected. If Supabase shows "RLS enabled, no policies", that is expected. Don't add policies and don't disable it.

> Free Supabase projects **pause after 7 days without activity**. If the site shows database errors, open the Supabase dashboard and click **Restore project**.

### 2B — Neon

1. Sign up at https://neon.tech → **Create project** (pick the closest region).
2. On the dashboard click **Connect** and copy the **pooled** connection string. It looks like:
   `postgresql://user:password@ep-xxxx-pooler.region.aws.neon.tech/neondb?sslmode=require`

Keep the connection string secret. It contains your database password.

## Step 3 — Put the code on GitHub

> Already done: the code is at https://github.com/pulsepass-team/PulsePass. These steps are for a fresh repository.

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
   | `DATABASE_URL` | the Supabase or Neon connection string from Step 2 |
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

> **Tip:** Vercel can also create the database for you: Project → **Storage** → **Create Database** → **Supabase** or **Neon**. It adds a `POSTGRES_URL` variable, which the app also reads, so you can skip `DATABASE_URL`. Redeploy after connecting it.

### Forgot the admin password / admin account locked?
1. In Vercel → **Settings → Environment Variables**, set `ADMIN_EMAIL` and the new `ADMIN_PASSWORD`, and add `ADMIN_RESET_PASSWORD` = `true`.
2. **Deployments → ⋯ → Redeploy**, then log in with the new password.
3. **Delete `ADMIN_RESET_PASSWORD`** again (otherwise the password is reset on every restart).

Other users who forget their password or get locked out: the admin uses **Unlock** or **Reset password** in **Admin → Users**.

### If something goes wrong
| What you see | Fix |
|---|---|
| `/api/health` shows an error, Vercel **Logs** say `password authentication failed` | Wrong password in `DATABASE_URL`. Reset it in Supabase → Project Settings → Database, update the variable, then **Redeploy** |
| Logs say `DATABASE_URL is not a valid URL` | Your password has symbols. Reset it to letters and numbers only |
| Logs say `JWT_SECRET must be set in production` | Add `JWT_SECRET` and `QR_SECRET`, then Redeploy |
| `ENOTFOUND` / `timeout` | Copy the **Transaction pooler** string again (port `6543`). Check the Supabase project isn't paused |
| Changed an environment variable but nothing happened | Variables only apply to new deployments: **Deployments** → ⋯ → **Redeploy** |
| Vercel can't see the repo when importing | Click **Adjust GitHub App Permissions** and give Vercel access to the `pulsepass-team` organisation (an org owner may have to approve) |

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
git clone https://github.com/pulsepass-team/PulsePass.git && cd PulsePass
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
| POST | `/api/auth/login` | anyone | `{email, password}` → `{token, user}` (5 failures → 15 min lock) |
| POST | `/api/auth/password` | logged in | `{currentPassword, newPassword}` |
| POST | `/api/auth/request-organiser` | attendee | ask the admin for organiser access |
| GET/PATCH | `/api/auth/me` | logged in | get / rename current user |
| GET | `/api/events?q=` | anyone | list and search events |
| POST | `/api/events` | organiser, admin | create an event |
| POST | `/api/orders` | logged in | `{eventId, qty, cardNumber}` sandbox purchase |
| GET | `/api/tickets/mine` | logged in | my tickets |
| GET | `/api/tickets/:id/qr` | ticket owner | the ticket's QR key (for offline codes) and a ready-made code |
| POST | `/api/tickets/:id/refund` | ticket owner | refund an unused ticket |
| POST | `/api/scan` | organiser, admin | `{token}` → verify and check in |
| POST | `/api/tickets/:id/transfer` | ticket owner | `{email}` send to another account |
| POST / DELETE | `/api/events/:id/waitlist` | logged in | join / leave the waitlist of a sold-out event |
| GET | `/api/waitlist/mine` | logged in | my waitlist places and held seats |
| GET / POST | `/api/events/:id/reviews` | anyone / checked-in attendee | read / write verified reviews |
| GET | `/api/stats/organiser` | organiser, admin | sales dashboard |
| GET | `/api/admin/overview` | admin | totals and fraud log |
| GET | `/api/admin/users?q=` | admin | list and search users |
| PATCH | `/api/admin/users/:id` | admin | `{role}` approve organiser / change role |

Logged-in requests send `Authorization: Bearer <token>`.

## Notes
- Payments are **sandbox only**. No real card is charged and card numbers are not stored. For real payments, connect a gateway (e.g. Stripe, or a local one like PayFast/JazzCash/Easypaisa) in `POST /api/orders`.
- Announcers (organisers) are approved instantly. Set `ORGANISER_APPROVAL=true` to require admin approval.
- **After deploying, log in as admin and change the admin password** (Account & security), especially if you kept the default `admin12345`.
