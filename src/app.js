// PulsePass Express app: REST API under /api and the frontend from /public.
require("dotenv").config({ quiet: true });
const path = require("path");
const crypto = require("crypto");
const express = require("express");
const bcrypt = require("bcryptjs");
const db = require("./db");
const { signToken, requireAuth, requireRole, qrKeyFor, parseQrToken, checkQrToken } = require("./auth");

const app = express();
app.disable("x-powered-by");
app.use(express.json({ limit: "20kb" }));

// Small helper so async errors reach the error handler.
const route = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);

class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

const str = (v, max = 200) => (typeof v === "string" ? v.trim().slice(0, max) : "");
const publicUser = (u) => ({
  id: u.id,
  name: u.name,
  email: u.email,
  role: u.role,
  organiserRequested: !!u.organiser_requested,
});
const clientIp = (req) => String(req.headers["x-forwarded-for"] || req.socket.remoteAddress || "").split(",")[0].trim();
// Passwords are case-sensitive (as everywhere). Spaces at the start/end, though, are almost always
// an accident (copy-paste, autofill), so new passwords are saved without them, and logins also
// accept the password without them (accounts made before this change may contain them).
const readPassword = (v) => (typeof v === "string" ? v.slice(0, 200) : "");
async function passwordMatches(password, hash) {
  if (await bcrypt.compare(password, hash)) return true;
  const trimmed = password.trim();
  return trimmed !== password && trimmed.length > 0 && bcrypt.compare(trimmed, hash);
}
const newTicketId = () => `TKT-${crypto.randomBytes(4).toString("hex").toUpperCase()}`;

async function logFraud(message, ticketId = null) {
  await db.query("INSERT INTO fraud_logs (message, ticket_id) VALUES ($1, $2)", [message, ticketId]);
}

// ---------- Health ----------
app.get(
  "/api/health",
  route(async (_req, res) => {
    // Reports what is wrong with the setup in plain words (no secrets), so problems on Vercel
    // can be fixed without reading server logs. The login page shows this too.
    const missing = ["JWT_SECRET", "QR_SECRET"].filter((k) => !process.env[k]);
    if (missing.length && (process.env.VERCEL || process.env.NODE_ENV === "production")) {
      return res.status(503).json({
        ok: false,
        problem: `${missing.join(" and ")} ${missing.length > 1 ? "are" : "is"} not set`,
        fix: "Add it in Vercel → Settings → Environment Variables (Production), then Redeploy.",
      });
    }
    try {
      await db.query("SELECT 1");
    } catch (err) {
      console.error("[health]", err);
      return res.status(503).json({ ok: false, ...db.diagnose(err) });
    }
    res.json({ ok: true });
  })
);

// ---------- Auth ----------
app.post(
  "/api/auth/register",
  route(async (req, res) => {
    const name = str(req.body.name, 80);
    const email = str(req.body.email, 120).toLowerCase();
    const password = readPassword(req.body.password).trim();
    // Everyone starts as an attendee. Asking to host events sends a request the admin approves.
    // Set ALLOW_ORGANISER_SIGNUP=true to skip approval (handy for demos).
    const wantsOrganiser = req.body.role === "organiser";
    const instantOrganiser = wantsOrganiser && process.env.ALLOW_ORGANISER_SIGNUP === "true";
    const role = instantOrganiser ? "organiser" : "attendee";

    if (!name || !/^\S+@\S+\.\S+$/.test(email)) throw new HttpError(400, "Enter your name and a valid email.");
    if (password.length < 6) throw new HttpError(400, "Password must be at least 6 characters.");

    const exists = await db.query("SELECT 1 FROM users WHERE email = $1", [email]);
    if (exists.rows.length) throw new HttpError(409, "An account with this email already exists.");

    const hash = await bcrypt.hash(password, 10);
    const { rows } = await db.query(
      "INSERT INTO users (name, email, password_hash, role, organiser_requested) VALUES ($1, $2, $3, $4, $5) RETURNING *",
      [name, email, hash, role, wantsOrganiser && !instantOrganiser]
    );
    res.status(201).json({ token: signToken(rows[0]), user: publicUser(rows[0]) });
  })
);

app.post(
  "/api/auth/login",
  route(async (req, res) => {
    const email = str(req.body.email, 120).toLowerCase();
    const password = readPassword(req.body.password);
    const ip = clientIp(req);

    // Brute-force protection: max 5 wrong passwords per account and 30 per IP in 15 minutes.
    // Stored in the database so it works across all Vercel serverless instances.
    const recent = await db.query(
      `SELECT COUNT(*) FILTER (WHERE email = $1)::int AS by_email, COUNT(*) FILTER (WHERE ip = $2)::int AS by_ip
       FROM login_attempts WHERE created_at > NOW() - INTERVAL '15 minutes' AND (email = $1 OR ip = $2)`,
      [email, ip]
    );
    if (recent.rows[0].by_email >= LOGIN_MAX_PER_EMAIL || recent.rows[0].by_ip >= LOGIN_MAX_PER_IP) {
      throw new HttpError(429, "Too many failed logins. Please wait 15 minutes, or ask the admin to unlock your account.");
    }

    const { rows } = await db.query("SELECT * FROM users WHERE email = $1", [email]);
    const user = rows[0];
    if (!user || !(await passwordMatches(password, user.password_hash))) {
      await db.query("INSERT INTO login_attempts (email, ip) VALUES ($1, $2)", [email, ip]);
      await db.query("DELETE FROM login_attempts WHERE created_at < NOW() - INTERVAL '1 day'");
      if (recent.rows[0].by_email + 1 >= LOGIN_MAX_PER_EMAIL) {
        await logFraud(`Login locked for ${email} after ${LOGIN_MAX_PER_EMAIL} wrong passwords (IP ${ip || "unknown"})`);
      }
      const left = LOGIN_MAX_PER_EMAIL - (recent.rows[0].by_email + 1);
      throw new HttpError(
        401,
        left > 0
          ? `Wrong email or password. Passwords are case-sensitive (check Caps Lock). ${left} ${left === 1 ? "try" : "tries"} left before a 15-minute lock.`
          : "Wrong email or password. This account is now locked for 15 minutes."
      );
    }
    await db.query("DELETE FROM login_attempts WHERE email = $1", [email]);
    res.json({ token: signToken(user), user: publicUser(user) });
  })
);

const LOGIN_MAX_PER_EMAIL = 5;
const LOGIN_MAX_PER_IP = 30;

app.post(
  "/api/auth/password",
  requireAuth,
  route(async (req, res) => {
    const current = readPassword(req.body.currentPassword);
    const next = readPassword(req.body.newPassword).trim();
    if (next.length < 8) throw new HttpError(400, "New password must be at least 8 characters.");
    if (next === current) throw new HttpError(400, "New password must be different from the current one.");
    const { rows } = await db.query("SELECT password_hash FROM users WHERE id = $1", [req.user.id]);
    if (!rows[0] || !(await passwordMatches(current, rows[0].password_hash))) {
      throw new HttpError(400, "Current password is wrong (passwords are case-sensitive).");
    }
    await db.query("UPDATE users SET password_hash = $1 WHERE id = $2", [await bcrypt.hash(next, 10), req.user.id]);
    res.json({ ok: true });
  })
);

app.post(
  "/api/auth/request-organiser",
  requireAuth,
  route(async (req, res) => {
    if (req.user.role !== "attendee") throw new HttpError(400, "You can already host events.");
    const { rows } = await db.query("UPDATE users SET organiser_requested = TRUE WHERE id = $1 RETURNING *", [req.user.id]);
    res.json({ user: publicUser(rows[0]) });
  })
);

app.get(
  "/api/auth/me",
  requireAuth,
  route(async (req, res) => {
    const { rows } = await db.query("SELECT * FROM users WHERE id = $1", [req.user.id]);
    if (!rows[0]) throw new HttpError(401, "Account no longer exists.");
    res.json({ user: publicUser(rows[0]) });
  })
);

app.patch(
  "/api/auth/me",
  requireAuth,
  route(async (req, res) => {
    const name = str(req.body.name, 80);
    if (!name) throw new HttpError(400, "Name cannot be empty.");
    const { rows } = await db.query("UPDATE users SET name = $1 WHERE id = $2 RETURNING *", [name, req.user.id]);
    res.json({ token: signToken(rows[0]), user: publicUser(rows[0]) });
  })
);

// ---------- Events ----------
const EVENT_COLUMNS = `e.id, e.title, e.venue, e.description, e.ticket_type AS "type", e.price,
  e.seat_limit AS "limit", e.sold, e.starts_at AS "startsAt", e.organiser_id AS "organiserId",
  (SELECT COUNT(*) FROM waitlist w WHERE w.event_id = e.id AND w.status = 'offered' AND w.expires_at > NOW())::int AS "held",
  (SELECT COUNT(*) FROM waitlist w WHERE w.event_id = e.id AND w.status = 'waiting')::int AS "waiting",
  (SELECT ROUND(AVG(r.rating)::numeric, 1)::float FROM reviews r WHERE r.event_id = e.id) AS "rating",
  (SELECT COUNT(*) FROM reviews r WHERE r.event_id = e.id)::int AS "reviewCount"`;

// ---------- Smart waitlist ----------
// When seats free up (refunds) and people are waiting, the first in line gets the seat HELD for them
// for 30 minutes. Held seats can't be bought by anyone else. Unclaimed holds expire and pass on.
// Runs lazily (on page loads, purchases, refunds) so no background job is needed — fits Vercel.
const HOLD_MINUTES = 30;
async function processWaitlist(t) {
  await t.query("SELECT pg_advisory_xact_lock(4242)"); // one at a time, so a seat is never offered twice
  await t.query("UPDATE waitlist SET status = 'expired' WHERE status = 'offered' AND expires_at <= NOW()");
  await t.query(
    `WITH free AS (
       SELECT e.id, e.seat_limit - e.sold
         - (SELECT COUNT(*) FROM waitlist w WHERE w.event_id = e.id AND w.status = 'offered') AS n
       FROM events e
       WHERE (e.starts_at IS NULL OR e.starts_at > NOW())
         AND EXISTS (SELECT 1 FROM waitlist w WHERE w.event_id = e.id AND w.status = 'waiting')
     ), ranked AS (
       SELECT w.id, f.n, ROW_NUMBER() OVER (PARTITION BY w.event_id ORDER BY w.created_at, w.id) AS rn
       FROM waitlist w JOIN free f ON f.id = w.event_id
       WHERE w.status = 'waiting'
     )
     UPDATE waitlist SET status = 'offered', offered_at = NOW(),
       expires_at = NOW() + ($1 || ' minutes')::interval
     WHERE id IN (SELECT id FROM ranked WHERE rn <= n)`,
    [String(HOLD_MINUTES)]
  );
}
const refreshWaitlist = () => db.tx(processWaitlist);

app.get(
  "/api/events",
  route(async (req, res) => {
    const q = str(req.query.q, 80);
    await refreshWaitlist();
    const { rows } = await db.query(
      `SELECT ${EVENT_COLUMNS} FROM events e
       WHERE ($1 = '' OR e.title ILIKE '%' || $1 || '%' OR e.venue ILIKE '%' || $1 || '%')
       ORDER BY (e.starts_at IS NOT NULL AND e.starts_at < NOW() - INTERVAL '6 hours'), e.starts_at NULLS LAST, e.id`,
      [q]
    );
    for (const ev of rows) ev.seatsLeft = Math.max(0, ev.limit - ev.sold - ev.held);
    res.json({ events: rows, serverTime: Date.now() });
  })
);

app.post(
  "/api/events",
  requireAuth,
  requireRole("organiser", "admin"),
  route(async (req, res) => {
    const title = str(req.body.title, 120);
    const venue = str(req.body.venue, 120);
    const description = str(req.body.description, 500);
    const type = str(req.body.type, 40) || "General";
    const price = Number(req.body.price);
    const limit = Number(req.body.limit);
    const startsAt = req.body.startsAt ? new Date(req.body.startsAt) : null;

    if (!title || !venue) throw new HttpError(400, "Title and venue are required.");
    if (!Number.isInteger(price) || price < 0) throw new HttpError(400, "Price must be a whole number (0 or more).");
    if (!Number.isInteger(limit) || limit < 1 || limit > 100000) throw new HttpError(400, "Seat limit must be 1–100000.");
    if (startsAt && Number.isNaN(startsAt.getTime())) throw new HttpError(400, "Invalid event date.");

    const { rows } = await db.query(
      `INSERT INTO events (title, venue, description, ticket_type, price, seat_limit, starts_at, organiser_id)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8) RETURNING id`,
      [title, venue, description, type, price, limit, startsAt ? startsAt.toISOString() : null, req.user.id]
    );
    res.status(201).json({ id: rows[0].id });
  })
);

// ---------- Orders (sandbox checkout) ----------
const SANDBOX_DECLINE = "4000000000000002";

app.post(
  "/api/orders",
  requireAuth,
  route(async (req, res) => {
    const eventId = Number(req.body.eventId);
    const qty = Number(req.body.qty);
    const card = str(req.body.cardNumber, 30).replace(/\s+/g, "");

    if (!Number.isInteger(eventId)) throw new HttpError(400, "Please select an event first.");
    if (!Number.isInteger(qty) || qty < 1 || qty > 5) throw new HttpError(400, "You can buy 1 to 5 tickets per order.");
    if (!/^\d{12,19}$/.test(card)) throw new HttpError(400, "Enter a test card number (e.g. 4242 4242 4242 4242).");
    if (card === SANDBOX_DECLINE) throw new HttpError(402, "Sandbox card declined. Try 4242 4242 4242 4242.");

    const tickets = await db.tx(async (t) => {
      await processWaitlist(t);
      const evRow = (await t.query("SELECT starts_at FROM events WHERE id = $1", [eventId])).rows[0];
      if (!evRow) throw new HttpError(404, "Event not found.");
      if (evRow.starts_at && new Date(evRow.starts_at) <= new Date()) throw new HttpError(400, "This event has already started.");
      // Atomic seat reservation: this UPDATE only succeeds if enough seats remain, so we can never oversell
      // even when many people buy at the same moment. Seats held for OTHER people on the waitlist don't count
      // as free; a seat held for you does.
      const upd = await t.query(
        `UPDATE events SET sold = sold + $1 WHERE id = $2 AND sold + $1 <= seat_limit
           - (SELECT COUNT(*) FROM waitlist w WHERE w.event_id = $2 AND w.status = 'offered' AND w.user_id <> $3)
         RETURNING id, title, price, ticket_type`,
        [qty, eventId, req.user.id]
      );
      if (!upd.rows.length) {
        throw new HttpError(409, "Not enough seats left for this order. Join the waitlist and we'll hold the next free seat for you.");
      }
      await t.query("UPDATE waitlist SET status = 'claimed' WHERE event_id = $1 AND user_id = $2 AND status IN ('offered', 'waiting')", [eventId, req.user.id]);
      const ev = upd.rows[0];
      const created = [];
      for (let i = 0; i < qty; i++) {
        const id = newTicketId();
        await t.query("INSERT INTO tickets (id, event_id, owner_id, price) VALUES ($1, $2, $3, $4)", [id, ev.id, req.user.id, ev.price]);
        created.push({ id, eventTitle: ev.title, type: ev.ticket_type, price: ev.price, status: "valid" });
      }
      return created;
    });

    res.status(201).json({ tickets, total: tickets.reduce((s, t) => s + t.price, 0) });
  })
);

// ---------- Tickets ----------
app.get(
  "/api/tickets/mine",
  requireAuth,
  route(async (req, res) => {
    const { rows } = await db.query(
      `SELECT t.id, t.event_id AS "eventId", e.title AS "eventTitle", e.venue, e.ticket_type AS "type",
              e.starts_at AS "startsAt", t.price, t.status, t.created_at AS "createdAt", u.name AS owner,
              (SELECT fu.name FROM ticket_transfers tt JOIN users fu ON fu.id = tt.from_user
                WHERE tt.ticket_id = t.id AND tt.to_user = t.owner_id ORDER BY tt.id DESC LIMIT 1) AS "transferredFrom",
              EXISTS (SELECT 1 FROM reviews r WHERE r.event_id = t.event_id AND r.user_id = t.owner_id) AS "reviewed"
       FROM tickets t JOIN events e ON e.id = t.event_id JOIN users u ON u.id = t.owner_id
       WHERE t.owner_id = $1 ORDER BY t.created_at DESC`,
      [req.user.id]
    );
    res.json({ tickets: rows });
  })
);

async function getOwnedTicket(ticketId, userId) {
  const { rows } = await db.query(
    `SELECT t.*, e.starts_at FROM tickets t JOIN events e ON e.id = t.event_id WHERE t.id = $1`,
    [ticketId]
  );
  const ticket = rows[0];
  if (!ticket || ticket.owner_id !== userId) throw new HttpError(404, "Ticket not found.");
  return ticket;
}

app.get(
  "/api/tickets/:id/qr",
  requireAuth,
  route(async (req, res) => {
    const ticket = await getOwnedTicket(req.params.id, req.user.id);
    if (ticket.status !== "valid") return res.json({ status: ticket.status, token: null, key: null });
    res.json({ status: ticket.status, ...qrKeyFor(ticket.id, ticket.key_version) });
  })
);

app.post(
  "/api/tickets/:id/refund",
  requireAuth,
  route(async (req, res) => {
    const ticket = await getOwnedTicket(req.params.id, req.user.id);
    if (ticket.starts_at && new Date(ticket.starts_at) <= new Date()) {
      throw new HttpError(400, "Refunds close once the event has started.");
    }
    const ok = await db.tx(async (t) => {
      const upd = await t.query(
        "UPDATE tickets SET status = 'refunded', refunded_at = NOW() WHERE id = $1 AND status = 'valid' RETURNING event_id",
        [ticket.id]
      );
      if (!upd.rows.length) return false;
      await t.query("UPDATE events SET sold = sold - 1 WHERE id = $1 AND sold > 0", [upd.rows[0].event_id]);
      await processWaitlist(t); // the freed seat goes to the next person on the waitlist
      return true;
    });
    if (!ok) throw new HttpError(400, "Only valid, unused tickets can be refunded.");
    res.json({ ok: true, refunded: ticket.price });
  })
);

// ---------- Gate scanner ----------
app.post(
  "/api/scan",
  requireAuth,
  requireRole("organiser", "admin"),
  route(async (req, res) => {
    const raw = str(req.body.token, 200);
    const parsed = parseQrToken(raw);
    if (!parsed) {
      await logFraud(`Invalid QR format scanned by ${req.user.name}: "${raw.slice(0, 60)}"`);
      return res.json({ ok: false, reason: "REJECTED: Invalid QR code format." });
    }

    const { rows } = await db.query(
      `SELECT t.id, t.status, t.used_at, t.key_version, e.title, e.organiser_id, u.name AS owner
       FROM tickets t JOIN events e ON e.id = t.event_id JOIN users u ON u.id = t.owner_id WHERE t.id = $1`,
      [parsed.ticketId]
    );
    const ticket = rows[0];
    if (!ticket) {
      await logFraud(`QR for unknown ticket ${parsed.ticketId} (scanned by ${req.user.name})`, parsed.ticketId);
      return res.json({ ok: false, reason: "REJECTED: Ticket not found." });
    }

    const check = checkQrToken(parsed, ticket.key_version);
    if (check === "forged") {
      // Maybe a code from before the ticket was transferred?
      const old = ticket.key_version > 0 && checkQrToken(parsed, ticket.key_version - 1) !== "forged";
      await logFraud(
        old
          ? `Old owner's QR used for transferred ticket ${ticket.id} (scanned by ${req.user.name})`
          : `Forged/tampered QR for ${ticket.id} (scanned by ${req.user.name})`,
        ticket.id
      );
      return res.json({
        ok: false,
        reason: old ? "REJECTED: This ticket was transferred — this is the previous owner's QR." : "REJECTED: QR signature is not genuine.",
      });
    }
    if (check === "expired") {
      await logFraud(`Expired QR screenshot rejected for ${ticket.id}`, ticket.id);
      return res.json({ ok: false, reason: "REJECTED: Screenshot expired (30s slot passed)." });
    }
    if (req.user.role !== "admin" && ticket.organiser_id !== req.user.id) {
      return res.json({ ok: false, reason: `REJECTED: Ticket is for "${ticket.title}", which is not your event.` });
    }

    // Atomic check-in: only one scan can flip valid -> used, even if two gates scan at once.
    const upd = await db.query("UPDATE tickets SET status = 'used', used_at = NOW() WHERE id = $1 AND status = 'valid' RETURNING id", [ticket.id]);
    if (!upd.rows.length) {
      const current = (await db.query("SELECT status FROM tickets WHERE id = $1", [ticket.id])).rows[0].status;
      await logFraud(`Duplicate/invalid entry blocked for ${ticket.id} (${current})`, ticket.id);
      return res.json({ ok: false, reason: `REJECTED: Ticket ${ticket.id} is already ${current.toUpperCase()}!` });
    }
    res.json({ ok: true, reason: `VALID: Entry granted to ${ticket.owner} (${ticket.id}) — ${ticket.title}` });
  })
);

// ---------- Ticket transfer (face value, anti-scalping) ----------
const MAX_TRANSFERS = 2;
app.post(
  "/api/tickets/:id/transfer",
  requireAuth,
  route(async (req, res) => {
    const email = str(req.body.email, 120).toLowerCase();
    const ticket = await getOwnedTicket(req.params.id, req.user.id);
    if (ticket.status !== "valid") throw new HttpError(400, "Only valid, unused tickets can be transferred.");
    if (ticket.starts_at && new Date(ticket.starts_at) <= new Date()) throw new HttpError(400, "Transfers close once the event has started.");
    const to = (await db.query("SELECT id, name FROM users WHERE email = $1", [email])).rows[0];
    if (!to) throw new HttpError(404, "No PulsePass account uses that email. Ask your friend to sign up first.");
    if (to.id === req.user.id) throw new HttpError(400, "You already own this ticket.");
    const count = (await db.query("SELECT COUNT(*)::int AS n FROM ticket_transfers WHERE ticket_id = $1", [ticket.id])).rows[0].n;
    if (count >= MAX_TRANSFERS) throw new HttpError(400, `A ticket can be transferred at most ${MAX_TRANSFERS} times (anti-scalping rule).`);

    const ok = await db.tx(async (t) => {
      // New owner + new key version: every QR the old owner could make stops working immediately.
      const upd = await t.query(
        "UPDATE tickets SET owner_id = $1, key_version = key_version + 1 WHERE id = $2 AND owner_id = $3 AND status = 'valid' RETURNING id",
        [to.id, ticket.id, req.user.id]
      );
      if (!upd.rows.length) return false;
      await t.query("INSERT INTO ticket_transfers (ticket_id, from_user, to_user) VALUES ($1, $2, $3)", [ticket.id, req.user.id, to.id]);
      return true;
    });
    if (!ok) throw new HttpError(409, "The ticket changed meanwhile. Please refresh.");
    res.json({ ok: true, to: to.name });
  })
);

// ---------- Waitlist ----------
app.post(
  "/api/events/:id/waitlist",
  requireAuth,
  route(async (req, res) => {
    const eventId = Number(req.params.id);
    const result = await db.tx(async (t) => {
      await processWaitlist(t);
      const ev = (
        await t.query(
          `SELECT e.seat_limit, e.sold, e.starts_at,
             (SELECT COUNT(*) FROM waitlist w WHERE w.event_id = e.id AND w.status = 'offered')::int AS held
           FROM events e WHERE e.id = $1`,
          [eventId]
        )
      ).rows[0];
      if (!ev) throw new HttpError(404, "Event not found.");
      if (ev.starts_at && new Date(ev.starts_at) <= new Date()) throw new HttpError(400, "This event has already started.");
      if (ev.seat_limit - ev.sold - ev.held > 0) throw new HttpError(400, "Seats are still available — you can book directly.");
      const existing = (await t.query("SELECT status FROM waitlist WHERE event_id = $1 AND user_id = $2", [eventId, req.user.id])).rows[0];
      if (existing && ["waiting", "offered"].includes(existing.status)) return existing.status;
      await t.query(
        `INSERT INTO waitlist (event_id, user_id) VALUES ($1, $2)
         ON CONFLICT (event_id, user_id) DO UPDATE SET status = 'waiting', created_at = NOW(), offered_at = NULL, expires_at = NULL`,
        [eventId, req.user.id]
      );
      await processWaitlist(t);
      return "waiting";
    });
    res.status(201).json({ status: result });
  })
);

app.delete(
  "/api/events/:id/waitlist",
  requireAuth,
  route(async (req, res) => {
    await db.tx(async (t) => {
      await t.query("UPDATE waitlist SET status = 'left' WHERE event_id = $1 AND user_id = $2 AND status IN ('waiting', 'offered')", [
        Number(req.params.id),
        req.user.id,
      ]);
      await processWaitlist(t); // a released hold goes to the next person
    });
    res.json({ ok: true });
  })
);

app.get(
  "/api/waitlist/mine",
  requireAuth,
  route(async (req, res) => {
    await refreshWaitlist();
    const { rows } = await db.query(
      `SELECT w.event_id AS "eventId", e.title, w.status, w.expires_at AS "expiresAt",
         (SELECT COUNT(*) FROM waitlist o WHERE o.event_id = w.event_id AND o.status = 'waiting'
            AND (o.created_at, o.id) <= (w.created_at, w.id))::int AS position
       FROM waitlist w JOIN events e ON e.id = w.event_id
       WHERE w.user_id = $1 AND w.status IN ('waiting', 'offered')
       ORDER BY w.created_at`,
      [req.user.id]
    );
    res.json({ waitlist: rows, serverTime: Date.now() });
  })
);

// ---------- Verified reviews ----------
// Only people whose ticket was scanned at the gate can review, so ratings come from real attendees.
app.get(
  "/api/events/:id/reviews",
  route(async (req, res) => {
    const { rows } = await db.query(
      `SELECT r.rating, r.comment, r.created_at AS "createdAt", split_part(u.name, ' ', 1) AS name
       FROM reviews r JOIN users u ON u.id = r.user_id
       WHERE r.event_id = $1 ORDER BY r.created_at DESC LIMIT 30`,
      [Number(req.params.id)]
    );
    res.json({ reviews: rows });
  })
);

app.post(
  "/api/events/:id/reviews",
  requireAuth,
  route(async (req, res) => {
    const eventId = Number(req.params.id);
    const rating = Number(req.body.rating);
    const comment = str(req.body.comment, 400);
    if (!Number.isInteger(rating) || rating < 1 || rating > 5) throw new HttpError(400, "Choose 1 to 5 stars.");
    const attended = await db.query("SELECT 1 FROM tickets WHERE event_id = $1 AND owner_id = $2 AND status = 'used' LIMIT 1", [
      eventId,
      req.user.id,
    ]);
    if (!attended.rows.length) throw new HttpError(403, "Only attendees whose ticket was scanned at the gate can review this event.");
    await db.query(
      `INSERT INTO reviews (event_id, user_id, rating, comment) VALUES ($1, $2, $3, $4)
       ON CONFLICT (event_id, user_id) DO UPDATE SET rating = EXCLUDED.rating, comment = EXCLUDED.comment, created_at = NOW()`,
      [eventId, req.user.id, rating, comment]
    );
    res.status(201).json({ ok: true });
  })
);

// ---------- Dashboards ----------
app.get(
  "/api/stats/organiser",
  requireAuth,
  requireRole("organiser", "admin"),
  route(async (req, res) => {
    const all = req.user.role === "admin";
    const { rows } = await db.query(
      `SELECT e.id, e.title, e.seat_limit AS "limit", e.sold,
         COUNT(t.id) FILTER (WHERE t.status <> 'refunded')::int AS "soldCount",
         COALESCE(SUM(t.price) FILTER (WHERE t.status <> 'refunded'), 0)::int AS revenue,
         COUNT(t.id) FILTER (WHERE t.status = 'refunded')::int AS refunds,
         COUNT(t.id) FILTER (WHERE t.status = 'used')::int AS checkins
       FROM events e LEFT JOIN tickets t ON t.event_id = e.id
       WHERE $1::boolean OR e.organiser_id = $2
       GROUP BY e.id ORDER BY e.id`,
      [all, req.user.id]
    );
    const sum = (k) => rows.reduce((s, r) => s + r[k], 0);
    res.json({
      totals: { sold: sum("soldCount"), revenue: sum("revenue"), refunds: sum("refunds"), checkins: sum("checkins") },
      events: rows,
    });
  })
);

app.get(
  "/api/admin/overview",
  requireAuth,
  requireRole("admin"),
  route(async (_req, res) => {
    const [counts, logs] = await Promise.all([
      db.query(`SELECT
         (SELECT COUNT(*) FROM users)::int AS users,
         (SELECT COUNT(*) FROM events)::int AS events,
         (SELECT COUNT(*) FROM tickets WHERE status <> 'refunded')::int AS tickets,
         (SELECT COUNT(*) FROM fraud_logs)::int AS "fraudAttempts",
         (SELECT COUNT(*) FROM users WHERE organiser_requested)::int AS "pendingOrganisers"`),
      db.query(`SELECT id, message, created_at AS "createdAt" FROM fraud_logs ORDER BY id DESC LIMIT 100`),
    ]);
    res.json({ counts: counts.rows[0], logs: logs.rows });
  })
);

app.get(
  "/api/admin/users",
  requireAuth,
  requireRole("admin"),
  route(async (req, res) => {
    const q = str(req.query.q, 80);
    const { rows } = await db.query(
      `SELECT u.id, u.name, u.email, u.role, u.organiser_requested AS "organiserRequested", u.created_at AS "createdAt",
         (SELECT COUNT(*) FROM tickets t WHERE t.owner_id = u.id AND t.status <> 'refunded')::int AS tickets,
         (SELECT COUNT(*) FROM login_attempts a WHERE a.email = u.email
            AND a.created_at > NOW() - INTERVAL '15 minutes')::int >= ${LOGIN_MAX_PER_EMAIL} AS locked
       FROM users u
       WHERE ($1 = '' OR u.name ILIKE '%' || $1 || '%' OR u.email ILIKE '%' || $1 || '%')
       ORDER BY u.organiser_requested DESC, u.created_at DESC LIMIT 200`,
      [q]
    );
    res.json({ users: rows });
  })
);

app.patch(
  "/api/admin/users/:id",
  requireAuth,
  requireRole("admin"),
  route(async (req, res) => {
    const id = Number(req.params.id);
    const role = req.body.role;
    if (!["attendee", "organiser", "admin"].includes(role)) throw new HttpError(400, "Unknown role.");
    if (id === req.user.id) throw new HttpError(400, "You cannot change your own role.");
    const { rows } = await db.query(
      "UPDATE users SET role = $1, organiser_requested = FALSE WHERE id = $2 RETURNING *",
      [role, id]
    );
    if (!rows[0]) throw new HttpError(404, "User not found.");
    res.json({ user: publicUser(rows[0]) });
  })
);

// Admin help for "I forgot my password" / "I'm locked out".
app.post(
  "/api/admin/users/:id/reset-password",
  requireAuth,
  requireRole("admin"),
  route(async (req, res) => {
    const next = readPassword(req.body.newPassword).trim();
    if (next.length < 8) throw new HttpError(400, "New password must be at least 8 characters.");
    const { rows } = await db.query("UPDATE users SET password_hash = $1 WHERE id = $2 RETURNING *", [
      await bcrypt.hash(next, 10),
      Number(req.params.id),
    ]);
    if (!rows[0]) throw new HttpError(404, "User not found.");
    await db.query("DELETE FROM login_attempts WHERE email = $1", [rows[0].email]);
    res.json({ user: publicUser(rows[0]) });
  })
);

app.post(
  "/api/admin/users/:id/unlock",
  requireAuth,
  requireRole("admin"),
  route(async (req, res) => {
    const { rows } = await db.query("SELECT * FROM users WHERE id = $1", [Number(req.params.id)]);
    if (!rows[0]) throw new HttpError(404, "User not found.");
    await db.query("DELETE FROM login_attempts WHERE email = $1", [rows[0].email]);
    res.json({ user: publicUser(rows[0]) });
  })
);

// Unknown API routes -> JSON 404
app.use("/api", (_req, res) => res.status(404).json({ error: "Not found." }));

// ---------- Frontend ----------
app.use(express.static(path.join(__dirname, "..", "public")));

// ---------- Errors ----------
// eslint-disable-next-line no-unused-vars
app.use((err, _req, res, _next) => {
  if (err instanceof HttpError) return res.status(err.status).json({ error: err.message });
  if (err.type === "entity.parse.failed") return res.status(400).json({ error: "Invalid JSON body." });
  console.error(err);
  // Setup problems (database / secrets) get a clear message; everything else stays generic.
  const d = db.diagnose(err);
  if (!d.problem.startsWith("Database error")) {
    return res.status(503).json({ error: `Server setup problem: ${d.problem}. ${d.fix}` });
  }
  res.status(500).json({ error: "Something went wrong on the server." });
});

module.exports = app;
