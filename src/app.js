// PulsePass Express app: REST API under /api and the frontend from /public.
require("dotenv").config({ quiet: true });
const path = require("path");
const crypto = require("crypto");
const express = require("express");
const bcrypt = require("bcryptjs");
const db = require("./db");
const { AREAS, guessCoords } = require("./places");
const { signToken, requireAuth, requireRole, qrKeyFor, parseQrToken, checkQrToken } = require("./auth");

const app = express();
app.disable("x-powered-by");
app.use(express.json({ limit: "20kb" }));
app.disable("x-powered-by");
app.use((_req, res, next) => {
  res.set({
    "X-Content-Type-Options": "nosniff",
    "Referrer-Policy": "strict-origin-when-cross-origin",
    "X-Frame-Options": "DENY",
  });
  next();
});

// Simple per-IP rate limits (per server instance). Stops floods and password guessing from
// eating database capacity. RATE_LIMIT=off disables them (used by the automated tests).
const buckets = new Map();
function rateLimit(name, max, windowMs, { writesOnly = false } = {}) {
  return (req, res, next) => {
    if (process.env.RATE_LIMIT === "off" || (writesOnly && req.method === "GET")) return next();
    const ip = String(req.headers["x-forwarded-for"] || req.socket.remoteAddress || "").split(",")[0].trim();
    const key = `${name}|${ip}`;
    const t = Date.now();
    let b = buckets.get(key);
    if (!b || b.reset <= t) {
      b = { n: 0, reset: t + windowMs };
      buckets.set(key, b);
      if (buckets.size > 20000) for (const [k, v] of buckets) if (v.reset <= t) buckets.delete(k);
    }
    if (++b.n > max) {
      res.set("Retry-After", String(Math.ceil((b.reset - t) / 1000)));
      return res.status(429).json({ error: "Too many requests — please wait a minute and try again." });
    }
    next();
  };
}
app.use("/api/auth", rateLimit("auth", 30, 60000, { writesOnly: true }));
app.use("/api/events/:id/promo-check", rateLimit("promo", 20, 60000));
app.use("/api", rateLimit("write", 120, 60000, { writesOnly: true }));
app.use("/api", rateLimit("read", 600, 60000));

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
  universityId: u.university_id || null,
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
    // Announcers (organisers) can start announcing events right away. Set ORGANISER_APPROVAL=true
    // to make new organisers wait for an admin's approval instead.
    const wantsOrganiser = req.body.role === "organiser";
    const instantOrganiser = wantsOrganiser && process.env.ORGANISER_APPROVAL !== "true";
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
    const { rows } =
      process.env.ORGANISER_APPROVAL === "true"
        ? await db.query("UPDATE users SET organiser_requested = TRUE WHERE id = $1 RETURNING *", [req.user.id])
        : await db.query("UPDATE users SET role = 'organiser', organiser_requested = FALSE WHERE id = $1 RETURNING *", [req.user.id]);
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
const CITIES = ["Islamabad", "Rawalpindi"];
const CATEGORIES = ["Music", "Tech", "Business", "Food", "Sports", "Arts", "Education", "Community"];

const EVENT_COLUMNS = `e.id, e.title, e.venue, e.description, e.ticket_type AS "type", e.price,
  e.seat_limit AS "limit", e.sold, e.starts_at AS "startsAt", e.ends_at AS "endsAt", e.organiser_id AS "organiserId",
  e.city, e.area, e.category, e.status, e.featured, e.image_url AS "imageUrl", e.lat, e.lng, e.university_id AS "universityId",
  (SELECT un.short FROM universities un WHERE un.id = e.university_id) AS "universityShort",
  (SELECT un.name FROM universities un WHERE un.id = e.university_id) AS "universityName",
  (SELECT COUNT(*) FROM waitlist w WHERE w.event_id = e.id AND w.status = 'offered' AND w.expires_at > NOW())::int AS "held",
  (SELECT COUNT(*) FROM waitlist w WHERE w.event_id = e.id AND w.status = 'waiting')::int AS "waiting",
  (SELECT ROUND(AVG(r.rating)::numeric, 1)::float FROM reviews r WHERE r.event_id = e.id) AS "rating",
  (SELECT COUNT(*) FROM reviews r WHERE r.event_id = e.id)::int AS "reviewCount"`;

const withSeats = (ev) => ({ ...ev, seatsLeft: Math.max(0, ev.limit - ev.sold - (ev.held || 0)) });

// Public, cacheable answers: Vercel's CDN keeps them a few seconds, so thousands of visitors
// browsing at once only hit the database a few times.
const cachePublic = (res, seconds = 10) => res.set("Cache-Control", `public, s-maxage=${seconds}, stale-while-revalidate=60`);

// Browse events: server-side search, filters, sorting and paging (never sends the whole table).
app.get(
  "/api/events",
  route(async (req, res) => {
    const q = str(req.query.q, 80);
    const city = CITIES.includes(req.query.city) ? req.query.city : "";
    const category = CATEGORIES.includes(req.query.category) ? req.query.category : "";
    const when = ["today", "weekend", "week", "month"].includes(req.query.when) ? req.query.when : "";
    const price = ["free", "under1000", "under3000"].includes(req.query.price) ? req.query.price : "";
    const sort = ["soon", "popular", "price_low", "price_high", "new", "near"].includes(req.query.sort) ? req.query.sort : "soon";
    const myLat = Number(req.query.lat);
    const myLng = Number(req.query.lng);
    const hasPos = Number.isFinite(myLat) && Number.isFinite(myLng) && Math.abs(myLat) <= 90 && Math.abs(myLng) <= 180;
    const limit = Math.min(48, Math.max(1, Number(req.query.limit) || 12));
    const page = Math.max(1, Number(req.query.page) || 1);
    const ids = String(req.query.ids || "")
      .split(",")
      .map(Number)
      .filter((n) => Number.isInteger(n) && n > 0)
      .slice(0, 100);

    const where = ["e.status = 'active'", "(e.starts_at IS NULL OR e.starts_at > NOW() - INTERVAL '6 hours')"];
    const params = [];
    const add = (sql, value) => {
      params.push(value);
      where.push(sql.replace("?", `$${params.length}`));
    };
    if (q) add("(e.title ILIKE '%' || ? || '%' OR e.venue ILIKE '%' || $X || '%' OR e.area ILIKE '%' || $X || '%')".replace(/\$X/g, `$${params.length + 1}`), q);
    if (city) add("e.city = ?", city);
    if (category) add("e.category = ?", category);
    if (ids.length) add("e.id = ANY(?::int[])", ids);
    if (req.query.featured === "1") where.push("e.featured");
    const organiser = Number(req.query.organiser);
    if (Number.isInteger(organiser) && organiser > 0) add("e.organiser_id = ?", organiser);
    const university = Number(req.query.university);
    if (Number.isInteger(university) && university > 0) add("e.university_id = ?", university);
    if (req.query.campus === "1") where.push("e.university_id IS NOT NULL");
    const exclude = Number(req.query.exclude);
    if (Number.isInteger(exclude) && exclude > 0) add("e.id <> ?", exclude);
    if (price === "free") where.push("e.price = 0");
    if (price === "under1000") where.push("e.price < 1000");
    if (price === "under3000") where.push("e.price < 3000");
    // Dates are judged in Pakistan time (UTC+5).
    const pk = "(NOW() AT TIME ZONE 'Asia/Karachi')";
    const evPk = "(e.starts_at AT TIME ZONE 'Asia/Karachi')";
    if (when === "today") where.push(`${evPk}::date = ${pk}::date`);
    if (when === "week") where.push(`e.starts_at < NOW() + INTERVAL '7 days'`);
    if (when === "month") where.push(`e.starts_at < NOW() + INTERVAL '30 days'`);
    if (when === "weekend")
      where.push(`${evPk}::date BETWEEN ${pk}::date AND ${pk}::date + 7 AND EXTRACT(ISODOW FROM ${evPk}) IN (6, 7)`);

    const order = {
      soon: "e.starts_at NULLS LAST, e.id",
      popular: "(e.sold::float / e.seat_limit) DESC, e.starts_at",
      price_low: "e.price, e.starts_at",
      price_high: "e.price DESC, e.starts_at",
      new: "e.created_at DESC",
      // distance on a flat map is accurate enough inside one city (1° of longitude ≈ 0.83° of latitude here)
      near: hasPos ? `((e.lat - ${myLat}) ^ 2 + ((e.lng - ${myLng}) * 0.83) ^ 2) NULLS LAST, e.starts_at` : "e.starts_at NULLS LAST, e.id",
    }[sort];

    const whereSql = where.join(" AND ");
    const [list, count] = await Promise.all([
      db.query(`SELECT ${EVENT_COLUMNS} FROM events e WHERE ${whereSql} ORDER BY ${order} LIMIT ${limit} OFFSET ${(page - 1) * limit}`, params),
      db.query(`SELECT COUNT(*)::int AS n FROM events e WHERE ${whereSql}`, params),
    ]);
    cachePublic(res);
    res.json({
      events: list.rows.map(withSeats),
      total: count.rows[0].n,
      page,
      hasMore: page * limit < count.rows[0].n,
      serverTime: Date.now(),
    });
  })
);

// Counts for the city / category chips.
app.get(
  "/api/meta",
  route(async (_req, res) => {
    const { rows } = await db.query(
      `SELECT city, category, COUNT(*)::int AS n FROM events
       WHERE status = 'active' AND (starts_at IS NULL OR starts_at > NOW() - INTERVAL '6 hours')
       GROUP BY city, category`
    );
    const unis = await db.query(
      `SELECT u.id, u.short, u.name, u.city, u.area, u.lat, u.lng,
         (SELECT COUNT(*) FROM events e WHERE e.university_id = u.id AND e.status = 'active'
            AND (e.starts_at IS NULL OR e.starts_at > NOW() - INTERVAL '6 hours'))::int AS upcoming,
         EXISTS (SELECT 1 FROM users r WHERE r.university_id = u.id) AS verified
       FROM universities u ORDER BY u.city, u.short`
    );
    cachePublic(res, 30);
    res.json({ cities: CITIES, categories: CATEGORIES, counts: rows, universities: unis.rows, areas: AREAS });
  })
);

app.get(
  "/api/events/:id",
  route(async (req, res) => {
    const { rows } = await db.query(
      `SELECT ${EVENT_COLUMNS}, u.name AS "organiserName" FROM events e LEFT JOIN users u ON u.id = e.organiser_id WHERE e.id = $1`,
      [Number(req.params.id) || 0]
    );
    if (!rows[0]) throw new HttpError(404, "Event not found.");
    cachePublic(res, 5);
    res.json({ event: withSeats(rows[0]), serverTime: Date.now() });
  })
);

function readEventFields(body, { partial = false } = {}) {
  const f = {};
  const has = (k) => body[k] !== undefined;
  if (!partial || has("title")) {
    f.title = str(body.title, 120);
    if (!f.title) throw new HttpError(400, "Give your event a title.");
  }
  if (!partial || has("venue")) {
    f.venue = str(body.venue, 120);
    if (!f.venue) throw new HttpError(400, "Add the venue name.");
  }
  if (!partial || has("city")) {
    f.city = str(body.city, 20);
    if (!CITIES.includes(f.city)) throw new HttpError(400, "Events can be in Islamabad or Rawalpindi.");
  }
  if (!partial || has("category")) {
    f.category = CATEGORIES.includes(body.category) ? body.category : "Community";
  }
  if (!partial || has("area")) f.area = str(body.area, 80);
  if (!partial || has("universityId")) {
    f.university_id = body.universityId ? Number(body.universityId) : null;
    if (f.university_id !== null && !(Number.isInteger(f.university_id) && f.university_id > 0)) throw new HttpError(400, "Unknown university.");
  }
  if (!partial || has("lat") || has("lng")) {
    const lat = body.lat === null || body.lat === "" || body.lat === undefined ? null : Number(body.lat);
    const lng = body.lng === null || body.lng === "" || body.lng === undefined ? null : Number(body.lng);
    if ((lat === null) !== (lng === null)) throw new HttpError(400, "Map pin needs both latitude and longitude.");
    // Twin cities only (a generous box around Islamabad & Rawalpindi).
    if (lat !== null && !(lat >= 33.3 && lat <= 34.0 && lng >= 72.6 && lng <= 73.6)) throw new HttpError(400, "The map pin must be in Islamabad or Rawalpindi.");
    f.lat = lat;
    f.lng = lng;
  }
  if (!partial || has("imageUrl")) {
    f.image_url = str(body.imageUrl, 500) || null;
    if (f.image_url && !/^https:\/\/[^\s"'()<>\\]+$/.test(f.image_url)) throw new HttpError(400, "The cover image must be an https:// link to a picture.");
  }
  if (!partial || has("description")) f.description = str(body.description, 2000);
  if (!partial || has("type")) f.ticket_type = str(body.type, 40) || "General";
  if (!partial || has("price")) {
    f.price = Number(body.price);
    if (!Number.isInteger(f.price) || f.price < 0 || f.price > 1000000) throw new HttpError(400, "Price must be a whole number (0 for a free event).");
  }
  if (!partial || has("limit")) {
    f.seat_limit = Number(body.limit);
    if (!Number.isInteger(f.seat_limit) || f.seat_limit < 1 || f.seat_limit > 100000) throw new HttpError(400, "Seats must be between 1 and 100000.");
  }
  for (const [key, col] of [["startsAt", "starts_at"], ["endsAt", "ends_at"]]) {
    if (!partial || has(key)) {
      const d = body[key] ? new Date(body[key]) : null;
      if (d && Number.isNaN(d.getTime())) throw new HttpError(400, "Invalid date.");
      f[col] = d ? d.toISOString() : null;
    }
  }
  if (!partial && !f.starts_at) throw new HttpError(400, "Choose when the event starts.");
  if (!partial && new Date(f.starts_at) < new Date()) throw new HttpError(400, "The start time is in the past.");
  if (f.starts_at && f.ends_at && new Date(f.ends_at) <= new Date(f.starts_at)) throw new HttpError(400, "The end time must be after the start.");
  return f;
}

app.post(
  "/api/events",
  requireAuth,
  requireRole("organiser", "admin"),
  route(async (req, res) => {
    const f = readEventFields(req.body);
    await applyPlace(f);
    const cols = Object.keys(f);
    const { rows } = await db.query(
      `INSERT INTO events (${cols.join(", ")}, organiser_id) VALUES (${cols.map((_, i) => `$${i + 1}`).join(", ")}, $${cols.length + 1}) RETURNING id`,
      [...cols.map((c) => f[c]), req.user.id]
    );
    res.status(201).json({ id: rows[0].id });
  })
);

// A university event is in that university's city; events without a pin get an approximate one.
async function applyPlace(f, existing = null) {
  if (f.university_id) {
    const u = (await db.query("SELECT * FROM universities WHERE id = $1", [f.university_id])).rows[0];
    if (!u) throw new HttpError(400, "Unknown university.");
    f.city = u.city;
    if (!f.area && !(existing && existing.area)) f.area = u.area;
    if (f.lat == null && !(existing && existing.lat != null && f.lat === undefined)) {
      f.lat = u.lat;
      f.lng = u.lng;
    }
  }
  const city = f.city || existing?.city;
  const placeChanged = f.city !== undefined || f.area !== undefined;
  if ((f.lat === null || (f.lat === undefined && placeChanged && !existing?.lat)) && city) {
    const c = guessCoords(city, f.area ?? existing?.area);
    if (c) [f.lat, f.lng] = c;
  }
}

async function getManagedEvent(eventId, user) {
  const ev = (await db.query("SELECT * FROM events WHERE id = $1", [Number(eventId) || 0])).rows[0];
  if (!ev) throw new HttpError(404, "Event not found.");
  if (user.role !== "admin" && ev.organiser_id !== user.id) throw new HttpError(403, "You can only manage your own events.");
  return ev;
}

app.patch(
  "/api/events/:id",
  requireAuth,
  requireRole("organiser", "admin"),
  route(async (req, res) => {
    const ev = await getManagedEvent(req.params.id, req.user);
    if (ev.status === "cancelled") throw new HttpError(400, "This event was cancelled.");
    const f = readEventFields(req.body, { partial: true });
    await applyPlace(f, ev);
    if (f.seat_limit !== undefined && f.seat_limit < ev.sold) throw new HttpError(400, `${ev.sold} tickets are already sold — seats can't go below that.`);
    const cols = Object.keys(f);
    if (!cols.length) return res.json({ ok: true });
    await db.query(`UPDATE events SET ${cols.map((c, i) => `${c} = $${i + 1}`).join(", ")} WHERE id = $${cols.length + 1}`, [
      ...cols.map((c) => f[c]),
      ev.id,
    ]);
    if (f.seat_limit !== undefined) await refreshWaitlist([ev.id]); // more seats -> offer them to the waitlist
    const moved = ["starts_at", "venue", "city", "area"].filter((c) => f[c] !== undefined && String(f[c] ?? "") !== String(ev[c] instanceof Date ? ev[c].toISOString() : ev[c] ?? ""));
    if (moved.length) {
      await notifyHolders(db, ev.id, {
        kind: "update",
        title: `${f.title || ev.title}: ${moved.includes("starts_at") ? "time" : "venue"} changed`,
        body: "The announcer changed the event details. Check the new time and place before you go.",
        link: `#/event/${ev.id}`,
      });
    }
    res.json({ ok: true });
  })
);

// Cancelling refunds every ticket automatically and closes the waitlist.
app.post(
  "/api/events/:id/cancel",
  requireAuth,
  requireRole("organiser", "admin"),
  route(async (req, res) => {
    const ev = await getManagedEvent(req.params.id, req.user);
    if (ev.status === "cancelled") throw new HttpError(400, "Already cancelled.");
    const refunded = await db.tx(async (t) => {
      const r = await t.query(
        "UPDATE tickets SET status = 'refunded', refunded_at = NOW() WHERE event_id = $1 AND status = 'valid' RETURNING price, owner_id",
        [ev.id]
      );
      await notify(t, r.rows.map((x) => x.owner_id), {
        kind: "cancelled",
        title: `${ev.title} was cancelled`,
        body: "The announcer cancelled this event. Your ticket was refunded automatically.",
        link: "#/tickets",
      });
      await t.query("UPDATE events SET status = 'cancelled', sold = GREATEST(0, sold - $2) WHERE id = $1", [ev.id, r.rows.length]);
      await t.query("UPDATE waitlist SET status = 'left' WHERE event_id = $1 AND status IN ('waiting', 'offered')", [ev.id]);
      return { count: r.rows.length, amount: r.rows.reduce((s2, x) => s2 + x.price, 0) };
    });
    res.json({ ok: true, refunded });
  })
);

// Attendee list for the organiser (opens in Excel / Google Sheets).
app.get(
  "/api/events/:id/attendees.csv",
  requireAuth,
  requireRole("organiser", "admin"),
  route(async (req, res) => {
    const ev = await getManagedEvent(req.params.id, req.user);
    const { rows } = await db.query(
      `SELECT t.id, u.name, u.email, t.status, t.price, t.promo_code, t.created_at, t.used_at
       FROM tickets t JOIN users u ON u.id = t.owner_id WHERE t.event_id = $1 ORDER BY t.created_at`,
      [ev.id]
    );
    const cell = (v) => {
      const text = v === null || v === undefined ? "" : v instanceof Date ? v.toISOString() : String(v);
      return /^[=+\-@]/.test(text) ? `"'${text.replace(/"/g, '""')}"` : `"${text.replace(/"/g, '""')}"`; // no spreadsheet formulas
    };
    const csv = [["Ticket", "Name", "Email", "Status", "Price (PKR)", "Promo code", "Bought at", "Checked in at"], ...rows.map((r) => [r.id, r.name, r.email, r.status, r.price, r.promo_code, r.created_at, r.used_at])]
      .map((r) => r.map(cell).join(","))
      .join("\r\n");
    res.set("Content-Type", "text/csv; charset=utf-8");
    res.set("Content-Disposition", `attachment; filename="attendees-${ev.id}.csv"`);
    res.send("\uFEFF" + csv);
  })
);

// ---------- Smart waitlist ----------
// When seats free up (refunds) and people are waiting, the first in line gets the seat HELD for them
// for 30 minutes. Held seats can't be bought by anyone else. Unclaimed holds expire and pass on.
// Runs lazily (on page loads, purchases, refunds) so no background job is needed — fits Vercel.
const HOLD_MINUTES = 30;
// Locks are per event, so busy events never slow down purchases for other events.
async function processWaitlist(t, eventIds) {
  const ids = [...new Set([].concat(eventIds || []).map(Number).filter((n) => Number.isInteger(n) && n > 0))].sort((a, b) => a - b);
  if (!ids.length) return;
  for (const id of ids) await t.query("SELECT pg_advisory_xact_lock(4242, $1)", [id]); // a seat is never offered twice
  await t.query("UPDATE waitlist SET status = 'expired' WHERE event_id = ANY($1::int[]) AND status = 'offered' AND expires_at <= NOW()", [ids]);
  const offered = await t.query(
    `WITH free AS (
       SELECT e.id, e.seat_limit - e.sold
         - (SELECT COUNT(*) FROM waitlist w WHERE w.event_id = e.id AND w.status = 'offered') AS n
       FROM events e
       WHERE e.id = ANY($2::int[]) AND e.status = 'active' AND (e.starts_at IS NULL OR e.starts_at > NOW())
     ), ranked AS (
       SELECT w.id, f.n, ROW_NUMBER() OVER (PARTITION BY w.event_id ORDER BY w.created_at, w.id) AS rn
       FROM waitlist w JOIN free f ON f.id = w.event_id
       WHERE w.status = 'waiting'
     )
     UPDATE waitlist SET status = 'offered', offered_at = NOW(),
       expires_at = NOW() + ($1 || ' minutes')::interval
     WHERE id IN (SELECT id FROM ranked WHERE rn <= n)
     RETURNING user_id, event_id`,
    [String(HOLD_MINUTES), ids]
  );
  for (const r of offered.rows) {
    await notify(t, [r.user_id], {
      kind: "waitlist",
      title: "A seat opened up for you",
      body: `It's held for you for ${HOLD_MINUTES} minutes — book it before it passes to the next person.`,
      link: `#/event/${r.event_id}`,
    });
  }
}
const refreshWaitlist = (ids) => db.tx((t) => processWaitlist(t, ids));

// ---------- Notifications ----------
async function notify(q, userIds, { kind, title, body = "", link = "" }) {
  const ids = [...new Set(userIds)].filter(Boolean);
  if (!ids.length) return;
  await q.query(
    "INSERT INTO notifications (user_id, kind, title, body, link) SELECT u, $2, $3, $4, $5 FROM unnest($1::int[]) AS u",
    [ids, kind, title.slice(0, 160), body.slice(0, 500), link]
  );
}
async function notifyHolders(q, eventId, msg) {
  await q.query(
    `INSERT INTO notifications (user_id, kind, title, body, link)
     SELECT DISTINCT owner_id, $2, $3, $4, $5 FROM tickets WHERE event_id = $1 AND status IN ('valid', 'used')`,
    [eventId, msg.kind, msg.title.slice(0, 160), (msg.body || "").slice(0, 500), msg.link || ""]
  );
}

// ---------- Promo codes ----------
const discounted = (price, pct) => Math.round((price * (100 - (pct || 0))) / 100);
const findPromo = async (q, eventId, code) =>
  (
    await q.query(
      `SELECT * FROM promo_codes WHERE event_id = $1 AND code = $2
         AND (max_uses IS NULL OR used < max_uses) AND (expires_at IS NULL OR expires_at > NOW())`,
      [eventId, code]
    )
  ).rows[0];

app.post(
  "/api/events/:id/promo-check",
  route(async (req, res) => {
    const eventId = Number(req.params.id) || 0;
    const code = str(req.body.code, 30).toUpperCase();
    const ev = (await db.query("SELECT price FROM events WHERE id = $1", [eventId])).rows[0];
    const promo = code && ev && (await findPromo(db, eventId, code));
    if (!promo) throw new HttpError(400, "That promo code isn't valid for this event (or it has run out).");
    res.json({ code, percentOff: promo.percent_off, unitPrice: discounted(ev.price, promo.percent_off) });
  })
);

const promoOut = (p) => ({ id: p.id, code: p.code, percentOff: p.percent_off, maxUses: p.max_uses, used: p.used, expiresAt: p.expires_at });
app.get(
  "/api/events/:id/promos",
  requireAuth,
  requireRole("organiser", "admin"),
  route(async (req, res) => {
    const ev = await getManagedEvent(req.params.id, req.user);
    const { rows } = await db.query("SELECT * FROM promo_codes WHERE event_id = $1 ORDER BY created_at DESC", [ev.id]);
    res.json({ promos: rows.map(promoOut) });
  })
);
app.post(
  "/api/events/:id/promos",
  requireAuth,
  requireRole("organiser", "admin"),
  route(async (req, res) => {
    const ev = await getManagedEvent(req.params.id, req.user);
    const code = str(req.body.code, 30).toUpperCase();
    const pct = Number(req.body.percentOff);
    const maxUses = req.body.maxUses === "" || req.body.maxUses == null ? null : Number(req.body.maxUses);
    if (!/^[A-Z0-9_-]{3,20}$/.test(code)) throw new HttpError(400, "Codes are 3–20 letters or numbers (e.g. EARLYBIRD).");
    if (!Number.isInteger(pct) || pct < 1 || pct > 100) throw new HttpError(400, "Discount must be between 1% and 100%.");
    if (maxUses !== null && (!Number.isInteger(maxUses) || maxUses < 1)) throw new HttpError(400, "Max uses must be 1 or more (or empty for unlimited).");
    const { rows } = await db.query(
      `INSERT INTO promo_codes (event_id, code, percent_off, max_uses) VALUES ($1, $2, $3, $4)
       ON CONFLICT (event_id, code) DO NOTHING RETURNING *`,
      [ev.id, code, pct, maxUses]
    );
    if (!rows.length) throw new HttpError(409, "This event already has that code.");
    res.status(201).json({ promo: promoOut(rows[0]) });
  })
);
app.delete(
  "/api/events/:id/promos/:promoId",
  requireAuth,
  requireRole("organiser", "admin"),
  route(async (req, res) => {
    const ev = await getManagedEvent(req.params.id, req.user);
    await db.query("DELETE FROM promo_codes WHERE id = $1 AND event_id = $2", [Number(req.params.promoId) || 0, ev.id]);
    res.json({ ok: true });
  })
);

// ---------- Announcer updates to ticket holders ----------
app.get(
  "/api/events/:id/updates",
  route(async (req, res) => {
    const { rows } = await db.query(
      `SELECT id, message, created_at AS "createdAt" FROM event_updates WHERE event_id = $1 ORDER BY created_at DESC LIMIT 20`,
      [Number(req.params.id) || 0]
    );
    cachePublic(res, 10);
    res.json({ updates: rows });
  })
);
app.post(
  "/api/events/:id/updates",
  requireAuth,
  requireRole("organiser", "admin"),
  route(async (req, res) => {
    const ev = await getManagedEvent(req.params.id, req.user);
    const message = str(req.body.message, 500);
    if (message.length < 3) throw new HttpError(400, "Write a short message for your guests.");
    const update = await db.tx(async (t) => {
      const { rows } = await t.query(
        `INSERT INTO event_updates (event_id, message) VALUES ($1, $2) RETURNING id, message, created_at AS "createdAt"`,
        [ev.id, message]
      );
      await notifyHolders(t, ev.id, { kind: "update", title: `Update: ${ev.title}`, body: message, link: `#/event/${ev.id}` });
      return rows[0];
    });
    const reached = (await db.query("SELECT COUNT(DISTINCT owner_id)::int AS n FROM tickets WHERE event_id = $1 AND status IN ('valid', 'used')", [ev.id])).rows[0].n;
    res.status(201).json({ update, reached });
  })
);

// ---------- Notifications ----------
app.get(
  "/api/notifications",
  requireAuth,
  route(async (req, res) => {
    const [list, unread] = await Promise.all([
      db.query(
        `SELECT id, kind, title, body, link, read_at IS NOT NULL AS read, created_at AS "createdAt"
         FROM notifications WHERE user_id = $1 ORDER BY created_at DESC LIMIT 30`,
        [req.user.id]
      ),
      db.query("SELECT COUNT(*)::int AS n FROM notifications WHERE user_id = $1 AND read_at IS NULL", [req.user.id]),
    ]);
    res.set("Cache-Control", "no-store");
    res.json({ notifications: list.rows, unread: unread.rows[0].n, unreadMessages: await unreadConversations(req.user.id) });
  })
);
app.post(
  "/api/notifications/read",
  requireAuth,
  route(async (req, res) => {
    await db.query("UPDATE notifications SET read_at = NOW() WHERE user_id = $1 AND read_at IS NULL", [req.user.id]);
    res.json({ ok: true });
  })
);

// ---------- Messaging ----------
// Attendees ask an event's announcer questions; announcers talk with universities about campus events.
// A university's verified representatives (set by the admin) all see and answer its conversations.
const myUniversity = async (userId) => (await db.query("SELECT university_id FROM users WHERE id = $1", [userId])).rows[0]?.university_id || null;

async function unreadConversations(userId) {
  const uni = await myUniversity(userId);
  const { rows } = await db.query(
    `SELECT COUNT(*)::int AS n FROM conversations c
     WHERE (c.starter_id = $1 AND c.last_message_at > c.starter_read_at)
        OR (c.starter_id <> $1 AND (c.recipient_id = $1 OR ($2::int IS NOT NULL AND c.university_id = $2)) AND c.last_message_at > c.recipient_read_at)`,
    [userId, uni]
  );
  return rows[0].n;
}

async function getConversation(id, user) {
  const c = (await db.query("SELECT * FROM conversations WHERE id = $1", [Number(id) || 0])).rows[0];
  if (!c) throw new HttpError(404, "Conversation not found.");
  const uni = await myUniversity(user.id);
  const starter = c.starter_id === user.id;
  const recipient = c.recipient_id === user.id || (c.university_id !== null && c.university_id === uni);
  if (!starter && !recipient) throw new HttpError(404, "Conversation not found.");
  c.side = starter ? "starter" : "recipient";
  return c;
}

// Who should hear about a new message on the other side.
async function otherSide(t, c, side) {
  if (side === "recipient") return [c.starter_id];
  if (c.recipient_id) return [c.recipient_id];
  const reps = (await t.query("SELECT id FROM users WHERE university_id = $1", [c.university_id])).rows.map((r) => r.id);
  if (reps.length) return reps;
  return (await t.query("SELECT id FROM users WHERE role = 'admin'")).rows.map((r) => r.id); // nobody yet: admins can connect them
}

async function addMessage(t, c, sender, body) {
  const before = c.side === "starter" ? c.recipient_read_at : c.starter_read_at;
  const msg = (
    await t.query(
      `INSERT INTO messages (conversation_id, sender_id, body) VALUES ($1, $2, $3) RETURNING id, body, created_at AS "createdAt"`,
      [c.id, sender.id, body]
    )
  ).rows[0];
  await t.query(
    `UPDATE conversations SET last_message_at = NOW(), ${c.side === "starter" ? "starter_read_at" : "recipient_read_at"} = NOW() WHERE id = $1`,
    [c.id]
  );
  // One notification per unread streak (not one per message).
  if (new Date(before) >= new Date(c.last_message_at)) {
    await notify(t, await otherSide(t, c, c.side), {
      kind: "message",
      title: `New message from ${sender.name}`,
      body: body.slice(0, 140),
      link: `#/messages/${c.id}`,
    });
  }
  return msg;
}

const readBody = (v) => {
  const body = str(v, 2000);
  if (!body) throw new HttpError(400, "Write a message first.");
  return body;
};

app.post(
  "/api/conversations",
  requireAuth,
  route(async (req, res) => {
    const body = readBody(req.body.message);
    const eventId = req.body.eventId ? Number(req.body.eventId) : null;
    const universityId = req.body.universityId ? Number(req.body.universityId) : null;
    const ev = eventId ? (await db.query("SELECT id, title, organiser_id FROM events WHERE id = $1", [eventId])).rows[0] : null;
    if (eventId && !ev) throw new HttpError(404, "Event not found.");

    let recipientId = null;
    let subject;
    if (universityId) {
      if (!["organiser", "admin"].includes(req.user.role)) throw new HttpError(403, "Only announcers can message universities.");
      const uni = (await db.query("SELECT * FROM universities WHERE id = $1", [universityId])).rows[0];
      if (!uni) throw new HttpError(404, "University not found.");
      if ((await myUniversity(req.user.id)) === uni.id) throw new HttpError(400, "You represent this university.");
      if (ev && ev.organiser_id !== req.user.id && req.user.role !== "admin") throw new HttpError(403, "You can only discuss your own events.");
      subject = ev ? ev.title : `Event at ${uni.short}`;
    } else {
      if (!ev) throw new HttpError(400, "Choose the event you have a question about.");
      if (!ev.organiser_id) throw new HttpError(400, "This event has no announcer to message.");
      if (ev.organiser_id === req.user.id) throw new HttpError(400, "You are the announcer of this event.");
      recipientId = ev.organiser_id;
      subject = ev.title;
    }

    const result = await db.tx(async (t) => {
      let c = (
        await t.query(
          `SELECT * FROM conversations WHERE starter_id = $1 AND recipient_id IS NOT DISTINCT FROM $2
             AND university_id IS NOT DISTINCT FROM $3 AND event_id IS NOT DISTINCT FROM $4`,
          [req.user.id, recipientId, universityId, eventId]
        )
      ).rows[0];
      if (!c) {
        c = (
          await t.query(
            `INSERT INTO conversations (event_id, starter_id, recipient_id, university_id, subject, last_message_at, recipient_read_at)
             VALUES ($1, $2, $3, $4, $5, 'epoch', 'epoch') RETURNING *`,
            [eventId, req.user.id, recipientId, universityId, subject]
          )
        ).rows[0];
      }
      c.side = "starter";
      await addMessage(t, c, req.user, body);
      return c;
    });
    res.status(201).json({ conversation: { id: result.id } });
  })
);

app.get(
  "/api/conversations",
  requireAuth,
  route(async (req, res) => {
    const uni = await myUniversity(req.user.id);
    const { rows } = await db.query(
      `SELECT c.id, c.subject, c.event_id AS "eventId", c.university_id AS "universityId", un.short AS "universityShort",
         c.last_message_at AS "lastMessageAt", (c.starter_id = $1) AS "iStarted",
         CASE WHEN c.starter_id = $1 THEN COALESCE(un.name, r.name) ELSE s.name END AS "withName",
         CASE WHEN c.starter_id = $1 THEN c.last_message_at > c.starter_read_at ELSE c.last_message_at > c.recipient_read_at END AS unread,
         (SELECT m.body FROM messages m WHERE m.conversation_id = c.id ORDER BY m.id DESC LIMIT 1) AS "lastMessage"
       FROM conversations c
       JOIN users s ON s.id = c.starter_id
       LEFT JOIN users r ON r.id = c.recipient_id
       LEFT JOIN universities un ON un.id = c.university_id
       WHERE c.starter_id = $1 OR c.recipient_id = $1 OR ($2::int IS NOT NULL AND c.university_id = $2)
       ORDER BY c.last_message_at DESC LIMIT 100`,
      [req.user.id, uni]
    );
    res.set("Cache-Control", "no-store");
    res.json({ conversations: rows });
  })
);

app.get(
  "/api/conversations/:id",
  requireAuth,
  route(async (req, res) => {
    const c = await getConversation(req.params.id, req.user);
    const after = Number(req.query.after) || 0; // only new messages when polling
    const { rows } = await db.query(
      `SELECT m.id, m.body, m.created_at AS "createdAt", m.sender_id AS "senderId", u.name AS "senderName",
         (u.university_id IS NOT NULL AND u.university_id = $3) AS "fromUniversity"
       FROM messages m LEFT JOIN users u ON u.id = m.sender_id
       WHERE m.conversation_id = $1 AND m.id > $2 ORDER BY m.id DESC LIMIT 200`,
      [c.id, after, c.university_id || 0]
    );
    await db.query(`UPDATE conversations SET ${c.side === "starter" ? "starter_read_at" : "recipient_read_at"} = NOW() WHERE id = $1`, [c.id]);
    const meta = (
      await db.query(
        `SELECT c.id, c.subject, c.event_id AS "eventId", e.title AS "eventTitle", e.starts_at AS "eventStartsAt",
           un.short AS "universityShort", un.name AS "universityName", s.name AS "starterName", r.name AS "recipientName"
         FROM conversations c JOIN users s ON s.id = c.starter_id LEFT JOIN users r ON r.id = c.recipient_id
         LEFT JOIN universities un ON un.id = c.university_id LEFT JOIN events e ON e.id = c.event_id WHERE c.id = $1`,
        [c.id]
      )
    ).rows[0];
    meta.withName = c.side === "starter" ? meta.universityName || meta.recipientName : meta.starterName;
    meta.side = c.side;
    res.set("Cache-Control", "no-store");
    res.json({ conversation: meta, messages: rows.reverse().map((m) => ({ ...m, mine: m.senderId === req.user.id })) });
  })
);

app.post(
  "/api/conversations/:id/messages",
  requireAuth,
  route(async (req, res) => {
    const body = readBody(req.body.message);
    const c = await getConversation(req.params.id, req.user);
    const msg = await db.tx((t) => addMessage(t, c, req.user, body));
    res.status(201).json({ message: { ...msg, mine: true, senderId: req.user.id, senderName: req.user.name } });
  })
);

// ---------- Announcer public profile ----------
app.get(
  "/api/organisers/:id",
  route(async (req, res) => {
    const id = Number(req.params.id) || 0;
    const u = (await db.query("SELECT id, name, role, created_at FROM users WHERE id = $1 AND role IN ('organiser', 'admin')", [id])).rows[0];
    if (!u) throw new HttpError(404, "Announcer not found.");
    const [stats, events] = await Promise.all([
      db.query(
        `SELECT COUNT(*)::int AS events,
           (SELECT COUNT(*) FROM tickets t JOIN events e2 ON e2.id = t.event_id WHERE e2.organiser_id = $1 AND t.status <> 'refunded')::int AS guests,
           (SELECT ROUND(AVG(r.rating)::numeric, 1)::float FROM reviews r JOIN events e3 ON e3.id = r.event_id WHERE e3.organiser_id = $1) AS rating,
           (SELECT COUNT(*) FROM reviews r JOIN events e4 ON e4.id = r.event_id WHERE e4.organiser_id = $1)::int AS reviews
         FROM events WHERE organiser_id = $1 AND status = 'active'`,
        [id]
      ),
      db.query(
        `SELECT ${EVENT_COLUMNS} FROM events e WHERE e.organiser_id = $1 AND e.status = 'active'
           AND (e.starts_at IS NULL OR e.starts_at > NOW() - INTERVAL '6 hours') ORDER BY e.starts_at NULLS LAST LIMIT 24`,
        [id]
      ),
    ]);
    cachePublic(res, 30);
    res.json({ organiser: { id: u.id, name: u.name, since: u.created_at }, stats: stats.rows[0], events: events.rows.map(withSeats) });
  })
);

// ---------- Admin: feature events on the homepage ----------
app.patch(
  "/api/admin/events/:id",
  requireAuth,
  requireRole("admin"),
  route(async (req, res) => {
    const { rows } = await db.query("UPDATE events SET featured = $1 WHERE id = $2 RETURNING id, featured", [!!req.body.featured, Number(req.params.id) || 0]);
    if (!rows[0]) throw new HttpError(404, "Event not found.");
    res.json(rows[0]);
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
    const promoCode = str(req.body.promoCode, 30).toUpperCase();
    const priceRow = (await db.query("SELECT price FROM events WHERE id = $1", [eventId])).rows[0];
    let percentOff = 0;
    if (promoCode && priceRow) {
      percentOff = (await findPromo(db, eventId, promoCode))?.percent_off || 0;
      if (!percentOff) throw new HttpError(400, "That promo code isn't valid for this event (or it has run out).");
    }
    const isFree = priceRow && discounted(priceRow.price, percentOff) === 0;
    if (!isFree) {
      if (!/^\d{12,19}$/.test(card)) throw new HttpError(400, "Enter a test card number (e.g. 4242 4242 4242 4242).");
      if (card === SANDBOX_DECLINE) throw new HttpError(402, "Sandbox card declined. Try 4242 4242 4242 4242.");
    }

    const tickets = await db.tx(async (t) => {
      await processWaitlist(t, [eventId]);
      const evRow = (await t.query("SELECT starts_at, status FROM events WHERE id = $1", [eventId])).rows[0];
      if (!evRow) throw new HttpError(404, "Event not found.");
      if (evRow.status !== "active") throw new HttpError(400, "This event was cancelled.");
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
      if (promoCode) {
        // Atomic too: a code with 10 uses can never be used 11 times, however many people check out at once.
        const used = await t.query(
          `UPDATE promo_codes SET used = used + $3 WHERE event_id = $1 AND code = $2
             AND (max_uses IS NULL OR used + $3 <= max_uses) AND (expires_at IS NULL OR expires_at > NOW())
           RETURNING percent_off`,
          [eventId, promoCode, qty]
        );
        if (!used.rows.length) throw new HttpError(409, "That promo code just ran out. Remove it to book at the normal price.");
        percentOff = used.rows[0].percent_off;
      }
      const unit = discounted(ev.price, percentOff);
      const ids = Array.from({ length: qty }, newTicketId);
      await t.query(
        "INSERT INTO tickets (id, event_id, owner_id, price, promo_code) SELECT unnest($1::text[]), $2, $3, $4, $5",
        [ids, ev.id, req.user.id, unit, promoCode || null]
      );
      return ids.map((id) => ({ id, eventTitle: ev.title, type: ev.ticket_type, price: unit, status: "valid" }));
    });

    res.status(201).json({ tickets, total: tickets.reduce((s, t) => s + t.price, 0), percentOff });
  })
);

// ---------- Tickets ----------
app.get(
  "/api/tickets/mine",
  requireAuth,
  route(async (req, res) => {
    const { rows } = await db.query(
      `SELECT t.id, t.event_id AS "eventId", e.title AS "eventTitle", e.venue, e.ticket_type AS "type",
              e.city, e.area, e.category, e.status AS "eventStatus", e.ends_at AS "endsAt",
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
    `SELECT t.*, e.starts_at, e.title FROM tickets t JOIN events e ON e.id = t.event_id WHERE t.id = $1`,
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
      await processWaitlist(t, [upd.rows[0].event_id]); // the freed seat goes to the next person on the waitlist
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
      await notify(t, [to.id], {
        kind: "transfer",
        title: `${req.user.name || "A friend"} sent you a ticket`,
        body: `${ticket.title || "Your new ticket"} is now in My tickets.`,
        link: `#/tickets/${ticket.id}`,
      });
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
      await processWaitlist(t, [eventId]);
      const ev = (
        await t.query(
          `SELECT e.seat_limit, e.sold, e.starts_at, e.status,
             (SELECT COUNT(*) FROM waitlist w WHERE w.event_id = e.id AND w.status = 'offered')::int AS held
           FROM events e WHERE e.id = $1`,
          [eventId]
        )
      ).rows[0];
      if (!ev) throw new HttpError(404, "Event not found.");
      if (ev.status !== "active") throw new HttpError(400, "This event was cancelled.");
      if (ev.starts_at && new Date(ev.starts_at) <= new Date()) throw new HttpError(400, "This event has already started.");
      if (ev.seat_limit - ev.sold - ev.held > 0) throw new HttpError(400, "Seats are still available — you can book directly.");
      const existing = (await t.query("SELECT status FROM waitlist WHERE event_id = $1 AND user_id = $2", [eventId, req.user.id])).rows[0];
      if (existing && ["waiting", "offered"].includes(existing.status)) return existing.status;
      await t.query(
        `INSERT INTO waitlist (event_id, user_id) VALUES ($1, $2)
         ON CONFLICT (event_id, user_id) DO UPDATE SET status = 'waiting', created_at = NOW(), offered_at = NULL, expires_at = NULL`,
        [eventId, req.user.id]
      );
      await processWaitlist(t, [eventId]);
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
      await processWaitlist(t, [Number(req.params.id)]); // a released hold goes to the next person
    });
    res.json({ ok: true });
  })
);

app.get(
  "/api/waitlist/mine",
  requireAuth,
  route(async (req, res) => {
    const mine = await db.query("SELECT event_id FROM waitlist WHERE user_id = $1 AND status IN ('waiting', 'offered')", [req.user.id]);
    await refreshWaitlist(mine.rows.map((r) => r.event_id));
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
      `SELECT e.id, e.title, e.seat_limit AS "limit", e.sold, e.city, e.area, e.category, e.status, e.price,
         e.venue, e.description, e.ticket_type AS "type", e.starts_at AS "startsAt", e.ends_at AS "endsAt",
         (SELECT COUNT(*) FROM waitlist w WHERE w.event_id = e.id AND w.status = 'waiting')::int AS waiting,
         COUNT(t.id) FILTER (WHERE t.status <> 'refunded')::int AS "soldCount",
         COALESCE(SUM(t.price) FILTER (WHERE t.status <> 'refunded'), 0)::int AS revenue,
         COUNT(t.id) FILTER (WHERE t.status = 'refunded')::int AS refunds,
         COUNT(t.id) FILTER (WHERE t.status = 'used')::int AS checkins
       FROM events e LEFT JOIN tickets t ON t.event_id = e.id
       WHERE $1::boolean OR e.organiser_id = $2
       GROUP BY e.id ORDER BY (e.status = 'cancelled'), e.starts_at DESC NULLS LAST, e.id DESC`,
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
         u.university_id AS "universityId",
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
    if (req.body.universityId !== undefined && req.body.role === undefined) {
      // Make (or stop) this person the verified representative of a university.
      const uni = req.body.universityId ? Number(req.body.universityId) : null;
      if (uni !== null && !(await db.query("SELECT 1 FROM universities WHERE id = $1", [uni])).rows.length) throw new HttpError(400, "Unknown university.");
      const r = await db.query("UPDATE users SET university_id = $1 WHERE id = $2 RETURNING *", [uni, id]);
      if (!r.rows[0]) throw new HttpError(404, "User not found.");
      return res.json({ user: publicUser(r.rows[0]) });
    }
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
