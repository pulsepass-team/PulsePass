// Database layer.
// - If DATABASE_URL is set, connects to real PostgreSQL (Neon, Supabase, Railway, your own VPS...).
// - Otherwise uses PGlite: an embedded Postgres that needs no install, so `npm start` just works locally.
const fs = require("fs");
const path = require("path");

const SCHEMA = fs.readFileSync(path.join(__dirname, "schema.sql"), "utf8");

let backend = null; // { query(text, params) -> {rows}, tx(fn) }
let readyPromise = null;

// DATABASE_PASSWORD (optional): the database password on its own. Used when the link has no
// password, or still has the [YOUR-PASSWORD] placeholder — so you never have to edit the link.
const envPassword = () => (process.env.DATABASE_PASSWORD || "").trim();
const isPlaceholder = (p) => /^\[?YOUR[-_ ]PASSWORD\]?$/i.test(p || "");

// "host=aws-0-....pooler.supabase.com port=6543 dbname=postgres user=postgres.abc password=..."
// (libpq style, or Supabase's "View parameters" list pasted as lines "host: ...").
function parseKeyValues(s) {
  const v = {};
  const re = /([a-z_]+)\s*[=:]\s*("([^"]*)"|'([^']*)'|[^\s;,]+)/gi;
  let match;
  while ((match = re.exec(s))) {
    v[match[1].toLowerCase()] = match[3] ?? match[4] ?? match[2];
  }
  const password = v.password || v.pass || v.pwd || "";
  if (!v.host || !(v.user || v.username)) {
    const err = new Error("DATABASE_URL contains connection settings but is missing the host or user");
    err.code = "BAD_DATABASE_URL";
    throw err;
  }
  if (!password && !envPassword()) {
    const err = new Error("DATABASE_URL contains connection settings (host, user…) but no password");
    err.code = "BAD_DATABASE_URL";
    throw err;
  }
  return {
    user: v.user || v.username,
    password,
    host: v.host,
    port: Number(v.port) || 5432,
    database: v.dbname || v.database || v.db || "postgres",
    params: new URLSearchParams(),
  };
}

// Hosted databases (Supabase, Neon, ...) need SSL. Supabase signs its certificates with its own CA,
// which Node does not know, so strict checking would fail with "self-signed certificate in certificate chain".
// We keep the connection encrypted and skip the CA check. Local databases (VPS / your PC) use no SSL.
// Override with DB_SSL=false (never use SSL) or DB_SSL=strict (encrypt and verify the certificate).
// Reads a postgres:// link written by hand or pasted into Vercel, forgiving the usual mistakes:
// spaces/line breaks, surrounding quotes, a pasted "DATABASE_URL=" prefix, and passwords containing
// symbols such as @ # / ? % (which break normal URL parsing). The password is split at the LAST "@".
function parseDbUrl(raw) {
  let s = String(raw || "").trim();
  s = s.replace(/^(DATABASE_URL|POSTGRES_URL)\s*=\s*/i, "").trim();
  s = s.replace(/^["'`]+|["'`]+$/g, "").trim();
  // Also accept the link inside other formats Supabase shows, e.g. jdbc:postgresql://... or
  // psql "postgresql://...": take the postgres link wherever it starts.
  const found = s.search(/postgres(?:ql)?:\/\//i);
  if (found > 0) s = s.slice(found).replace(/["'`]\s*$/, "").trim();
  const m = s.match(/^(postgres(?:ql)?):\/\/(.*)$/is);
  if (!m && /(^|[\s;,])host\s*[=:]/i.test(s)) return parseKeyValues(s);
  if (!m) {
    // Say what kind of value it is, without ever showing it.
    let kind = "something that is not a database link";
    if (!s) kind = "an empty value";
    else if (/^https?:\/\/[^/]*supabase\.co/i.test(s)) kind = "the Supabase project web address (https://….supabase.co), not the database link";
    else if (/^https?:\/\//i.test(s)) kind = "a web address (https://…), not a database link";
    else if (/^(eyJ|sb_(publishable|secret)_)/.test(s)) kind = "a Supabase API key, not the database link";
    else if (/(^|\s)host=/i.test(s)) kind = "connection settings (host=… port=…), not a link";
    const err = new Error(`DATABASE_URL contains ${kind}. It must start with postgresql://`);
    err.code = "BAD_DATABASE_URL";
    throw err;
  }
  let rest = m[2];
  const at = rest.lastIndexOf("@");
  let userinfo = "";
  if (at !== -1) {
    userinfo = rest.slice(0, at);
    rest = rest.slice(at + 1);
  }
  // rest = host[:port][/database][?params]
  const hm = rest.match(/^([^/:?#]+)(?::(\d+))?(?:\/([^?#]*))?(?:\?([^#]*))?/);
  if (!hm || /\s/.test(hm[1])) {
    const err = new Error("DATABASE_URL has no valid host after the @");
    err.code = "BAD_DATABASE_URL";
    throw err;
  }
  const colon = userinfo.indexOf(":");
  const dec = (v) => {
    try {
      return decodeURIComponent(v);
    } catch {
      return v; // a literal % in the password
    }
  };
  const user = dec(colon === -1 ? userinfo : userinfo.slice(0, colon));
  const password = colon === -1 ? "" : dec(userinfo.slice(colon + 1));
  const params = new URLSearchParams(hm[4] || "");
  return {
    user: user || params.get("user") || "",
    password: password || params.get("password") || "",
    host: hm[1],
    port: hm[2] ? Number(hm[2]) : 5432,
    database: dec(hm[3] || "") || "postgres",
    params,
  };
}

// "host=aws-0-....pooler.supabase.com port=6543 dbname=postgres user=postgres.abc password=..."
// (libpq style, or Supabase's "View parameters" list pasted as lines "host: ...").
function parseKeyValues(s) {
  const v = {};
  const re = /([a-z_]+)\s*[=:]\s*("([^"]*)"|'([^']*)'|[^\s;,]+)/gi;
  let match;
  while ((match = re.exec(s))) {
    v[match[1].toLowerCase()] = match[3] ?? match[4] ?? match[2];
  }
  const password = v.password || v.pass || v.pwd || "";
  if (!v.host || !(v.user || v.username)) {
    const err = new Error("DATABASE_URL contains connection settings but is missing the host or user");
    err.code = "BAD_DATABASE_URL";
    throw err;
  }
  if (!password && !envPassword()) {
    const err = new Error("DATABASE_URL contains connection settings (host, user…) but no password");
    err.code = "BAD_DATABASE_URL";
    throw err;
  }
  return {
    user: v.user || v.username,
    password,
    host: v.host,
    port: Number(v.port) || 5432,
    database: v.dbname || v.database || v.db || "postgres",
    params: new URLSearchParams(),
  };
}

// Hosted databases (Supabase, Neon, ...) need SSL. Supabase signs its certificates with its own CA,
// which Node does not know, so strict checking would fail with "self-signed certificate in certificate chain".
// We keep the connection encrypted and skip the CA check. Local databases (VPS / your PC) use no SSL.
// Override with DB_SSL=false (never use SSL) or DB_SSL=strict (encrypt and verify the certificate).
function connectionOptions(rawUrl) {
  const c = parseDbUrl(rawUrl);
  if (envPassword() && (!c.password || isPlaceholder(c.password))) c.password = envPassword();
  const isLocal = ["localhost", "127.0.0.1", "::1"].includes(c.host);
  const mode = (process.env.DB_SSL || "").trim();
  let ssl;
  if (mode === "false" || (isLocal && mode !== "strict")) ssl = false;
  else if (mode === "strict") ssl = { rejectUnauthorized: true };
  else ssl = { rejectUnauthorized: false };
  // Separate fields (not a connection string), so any character in the password is safe.
  return { user: c.user, password: c.password, host: c.host, port: c.port, database: c.database, ssl, connectionTimeoutMillis: 10000 };
}

async function createBackend() {
  // POSTGRES_URL is what the Supabase / Neon integrations on Vercel create automatically.
  const dbUrl = process.env.DATABASE_URL || process.env.POSTGRES_URL;
  if (dbUrl) {
    const { Pool } = require("pg");
    // Serverless (Vercel) runs many small copies of the API, each with its own pool: keep each pool
    // small and close idle connections quickly so the database never runs out of connections.
    // For high traffic on Supabase, use the "Transaction pooler" link (port 6543).
    const pool = new Pool({
      ...connectionOptions(dbUrl),
      max: Number(process.env.DB_POOL_MAX || (process.env.VERCEL ? 3 : 10)),
      idleTimeoutMillis: 10000,
    });
    pool.on("error", (err) => console.error("[db] idle client error:", err.message));
    return {
      kind: "postgres",
      query: (text, params) => pool.query(text, params),
      exec: (sql) => pool.query(sql),
      async tx(fn) {
        const client = await pool.connect();
        try {
          await client.query("BEGIN");
          const result = await fn({ query: (t, p) => client.query(t, p) });
          await client.query("COMMIT");
          return result;
        } catch (err) {
          await client.query("ROLLBACK");
          throw err;
        } finally {
          client.release();
        }
      },
    };
  }

  if (process.env.VERCEL) {
    // Each Vercel instance would get its own empty in-memory database, so accounts would
    // "disappear" between requests. Refuse clearly instead.
    const err = new Error("No database is configured on Vercel.");
    err.code = "NO_DATABASE_URL";
    throw err;
  }
  const { PGlite } = await import("@electric-sql/pglite");
  const dataDir = process.env.PGLITE_DIR || (process.env.VERCEL ? undefined : path.join(process.cwd(), ".data"));
  if (process.env.VERCEL) {
    console.warn("[db] No DATABASE_URL on Vercel: using an in-memory database. Data will NOT persist. Add a Postgres database!");
  }
  const db = dataDir ? new PGlite(dataDir) : new PGlite();
  // PGlite runs one query at a time, so a simple promise queue gives us safe transactions.
  let chain = Promise.resolve();
  const serialize = (fn) => {
    const run = chain.then(fn, fn);
    chain = run.catch(() => {});
    return run;
  };
  return {
    kind: "pglite",
    query: (text, params) => serialize(() => db.query(text, params)),
    exec: (sql) => serialize(() => db.exec(sql)),
    tx: (fn) => serialize(() => db.transaction((t) => fn({ query: (q, p) => t.query(q, p) }))),
  };
}

// Values pasted into Vercel often carry a stray space or line break: trim them.
const adminEmailFromEnv = () => (process.env.ADMIN_EMAIL || "admin@pulsepass.local").trim().toLowerCase();
const adminPasswordFromEnv = () => (process.env.ADMIN_PASSWORD || "admin12345").trim();

// ADMIN_RESET_PASSWORD=true: on start, (re)set the ADMIN_EMAIL account to admin with ADMIN_PASSWORD
// and clear its login lock. Use it when you are locked out, then remove the variable again.
async function resetAdmin(db) {
  if (process.env.ADMIN_RESET_PASSWORD !== "true") return;
  const bcrypt = require("bcryptjs");
  const email = adminEmailFromEnv();
  const hash = await bcrypt.hash(adminPasswordFromEnv(), 10);
  const upd = await db.query("UPDATE users SET password_hash = $1, role = 'admin' WHERE email = $2 RETURNING id", [hash, email]);
  if (!upd.rows.length) {
    await db.query("INSERT INTO users (name, email, password_hash, role) VALUES ('Platform Admin', $1, $2, 'admin')", [email, hash]);
  }
  await db.query("DELETE FROM login_attempts WHERE email = $1", [email]);
  console.warn(`[db] ADMIN_RESET_PASSWORD is on: admin ${email} reset. Remove this variable once you can log in.`);
}

async function seed(db) {
  const { rows } = await db.query("SELECT COUNT(*)::int AS n FROM users");
  if (rows[0].n > 0) return;

  const bcrypt = require("bcryptjs");
  const adminEmail = adminEmailFromEnv();
  const adminPassword = adminPasswordFromEnv();
  const hash = await bcrypt.hash(adminPassword, 10);
  const admin = await db.query(
    "INSERT INTO users (name, email, password_hash, role) VALUES ($1, $2, $3, 'admin') RETURNING id",
    ["Platform Admin", adminEmail, hash]
  );
  const adminId = admin.rows[0].id;

  await seedDemoEvents(db, adminId);
  await db.query("INSERT INTO fraud_logs (message) VALUES ($1)", [
    "System initialized. Monitoring duplicate and expired QR scans.",
  ]);
  console.log(`[db] Seeded admin account ${adminEmail} and demo events.`);
}

// Demo events across the twin cities. Added on a new database, and once on an existing site
// that has almost nothing upcoming (so the upgraded marketplace never looks empty). Titles that
// already exist are skipped, so this never duplicates.
async function seedDemoEvents(db, ownerId) {
  const at = (days, hour) => {
    const d = new Date(Date.now() + days * 86400000);
    d.setUTCHours(hour - 5, 0, 0, 0); // hour in Pakistan time (UTC+5)
    return d.toISOString();
  };
  const demo = [
    ["Cyberpunk Music Fest", "Music", "Islamabad", "Lake View Park", "Lake View Park Amphitheatre", "VIP", 1500, 30, at(14, 19), "Synthwave headliners, a light show and a VIP lounge by the lake."],
    ["AI & Web Hackathon", "Tech", "Rawalpindi", "Saddar", "NUST Seminar Hall", "General", 800, 50, at(21, 10), "A 24-hour build sprint with mentors, prizes and free food."],
    ["Founders Breakfast", "Business", "Islamabad", "F-7 Markaz", "Serena Business Centre", "Networking", 2500, 40, at(5, 9), "Meet founders and investors from the twin cities over breakfast."],
    ["Pindi Food Street Night", "Food", "Rawalpindi", "Raja Bazaar", "Saidpuri Gate Food Street", "Entry", 0, 300, at(3, 20), "Free entry. Late-night tikka, halwa puri and live qawwali."],
    ["Margalla Sunrise Trail Run", "Sports", "Islamabad", "Margalla Hills", "Trail 5 Car Park", "Runner", 1000, 120, at(9, 6), "10 km trail run with timing chips, water stations and medals."],
    ["Calligraphy & Truck Art Workshop", "Arts", "Rawalpindi", "Bahria Town", "Bahria Arts Council", "Workshop", 1800, 25, at(12, 15), "Hands-on workshop with master artists. All materials included."],
    ["Career Fair 2027", "Education", "Islamabad", "H-12", "NUST Convention Centre", "Visitor", 0, 500, at(18, 11), "60+ employers, CV clinics and on-the-spot interviews."],
    ["Community Cricket Cup", "Sports", "Rawalpindi", "Satellite Town", "Satellite Town Ground", "Spectator", 300, 200, at(7, 16), "Tape-ball tournament final with food stalls and family seating."],
  ];
  for (const [title, category, city, area, venue, type, price, limit, startsAt, description] of demo) {
    await db.query(
      `INSERT INTO events (title, category, city, area, venue, ticket_type, price, seat_limit, starts_at, description, organiser_id)
       SELECT $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11
       WHERE NOT EXISTS (SELECT 1 FROM events WHERE title = $1)`,
      [title, category, city, area, venue, type, price, limit, startsAt, description, ownerId]
    );
  }
}

async function topUpDemoEvents(db) {
  const upcoming = (await db.query("SELECT COUNT(*)::int AS n FROM events WHERE status = 'active' AND starts_at > NOW()")).rows[0].n;
  if (upcoming >= 3) return;
  const done = (await db.query("SELECT 1 FROM fraud_logs WHERE message = 'Twin-city demo events added.'")).rows.length;
  if (done) return;
  const admin = (await db.query("SELECT id FROM users WHERE role = 'admin' ORDER BY id LIMIT 1")).rows[0];
  if (!admin) return;
  await seedDemoEvents(db, admin.id);
  await db.query("INSERT INTO fraud_logs (message) VALUES ('Twin-city demo events added.')");
  console.log("[db] Added twin-city demo events.");
}

// Keep the universities list up to date (safe to run on every start).
async function syncPlaces(db) {
  const { UNIVERSITIES } = require("./places");
  for (const u of UNIVERSITIES) {
    await db.query(
      `INSERT INTO universities (short, name, city, area, lat, lng) VALUES ($1, $2, $3, $4, $5, $6)
       ON CONFLICT (short) DO UPDATE SET name = $2, city = $3, area = $4, lat = $5, lng = $6`,
      [u.short, u.name, u.city, u.area, u.lat, u.lng]
    );
  }
}

// Events without a map pin get the approximate position of their university or area.
async function fillEventCoords(db) {
  const { guessCoords } = require("./places");
  await db.query(
    `UPDATE events e SET lat = u.lat, lng = u.lng FROM universities u
     WHERE e.lat IS NULL AND e.university_id = u.id AND u.lat IS NOT NULL`
  );
  const { rows } = await db.query("SELECT id, city, area FROM events WHERE lat IS NULL LIMIT 500");
  for (const r of rows) {
    const c = guessCoords(r.city, r.area);
    if (c) await db.query("UPDATE events SET lat = $1, lng = $2 WHERE id = $3", [c[0], c[1], r.id]);
  }
}

// One-time: a few campus events so the University section isn't empty on an upgraded site.
async function campusDemo(db) {
  const linked = (await db.query("SELECT 1 FROM events WHERE university_id IS NOT NULL LIMIT 1")).rows.length;
  const done = (await db.query("SELECT 1 FROM fraud_logs WHERE message = 'Campus demo events added.'")).rows.length;
  if (linked || done) return;
  const admin = (await db.query("SELECT id FROM users WHERE role = 'admin' ORDER BY id LIMIT 1")).rows[0];
  if (!admin) return;
  const uni = async (short) => (await db.query("SELECT * FROM universities WHERE short = $1", [short])).rows[0];
  await db.query("UPDATE events SET university_id = (SELECT id FROM universities WHERE short = 'NUST') WHERE title = 'Career Fair 2027'");
  const at = (days, hour) => {
    const d = new Date(Date.now() + days * 86400000);
    d.setUTCHours(hour - 5, 0, 0, 0);
    return d.toISOString();
  };
  const demo = [
    ["FAST", "Startup Pitch Day", "Business", "Main Auditorium", "Student", 0, 250, at(6, 14), "Student founders pitch to investors from the twin cities. Open to all universities."],
    ["COMSATS", "Spring Music Gala", "Music", "Open Air Ground", "General", 500, 600, at(11, 18), "Live bands, qawwali and food stalls on campus."],
    ["FJWU", "Inter-University Debate Championship", "Education", "Convocation Hall", "Audience", 0, 300, at(8, 10), "English and Urdu debates between 16 universities of Islamabad & Rawalpindi."],
    ["AIR", "Robotics & AI Expo", "Tech", "Engineering Block", "Visitor", 200, 400, at(15, 11), "Final-year projects, drone races and live robot demos."],
  ];
  for (const [short, title, category, venue, type, price, limit, startsAt, description] of demo) {
    const u = await uni(short);
    if (!u) continue;
    await db.query(
      `INSERT INTO events (title, category, city, area, venue, ticket_type, price, seat_limit, starts_at, description, organiser_id, university_id, lat, lng)
       SELECT $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14 WHERE NOT EXISTS (SELECT 1 FROM events WHERE title = $1)`,
      [title, category, u.city, u.area, `${venue}, ${u.short}`, type, price, limit, startsAt, description, admin.id, u.id, u.lat, u.lng]
    );
  }
  await db.query("INSERT INTO fraud_logs (message) VALUES ('Campus demo events added.')");
}

function ready() {
  if (!readyPromise) {
    readyPromise = (async () => {
      backend = await createBackend();
      await backend.exec(SCHEMA);
      await seed(backend);
      await syncPlaces(backend);
      await topUpDemoEvents(backend);
      await campusDemo(backend);
      await fillEventCoords(backend);
      await resetAdmin(backend);
      console.log(`[db] Ready (${backend.kind}).`);
      return backend;
    })().catch((err) => {
      readyPromise = null; // allow retry on next request
      throw err;
    });
  }
  return readyPromise;
}

// Turns a startup/connection error into a plain-language explanation that is safe to show
// (never includes the password or the full connection string).
function diagnose(err) {
  const code = err && err.code;
  const msg = String((err && err.message) || "");
  let host = "";
  let password = "";
  try {
    const c = parseDbUrl(process.env.DATABASE_URL || process.env.POSTGRES_URL || "");
    host = c.host;
    password = c.password;
  } catch {}
  const isSupabaseDirect = /^db\.[a-z0-9]+\.supabase\.co$/.test(host);

  if (code === "NO_DATABASE_URL")
    return { problem: "DATABASE_URL is not set", fix: "In Vercel → Settings → Environment Variables, add DATABASE_URL (the Supabase Transaction pooler link) for the Production environment, then Redeploy." };
  if (/must be set in production/.test(msg))
    return { problem: msg, fix: "Add the missing variable in Vercel → Settings → Environment Variables (Production), then Redeploy." };
  if (code === "BAD_DATABASE_URL" && /no password/.test(msg))
    return { problem: msg, fix: "In Vercel → Settings → Environment Variables add DATABASE_PASSWORD = your Supabase database password (nothing else), then Redeploy. Forgot it? Supabase → Project Settings → Database → Reset database password." };
  if (code === "BAD_DATABASE_URL")
    return { problem: msg, fix: "In Supabase click Connect → Transaction pooler and copy the link again. Paste only the link into DATABASE_URL (no quotes, no DATABASE_URL=), put your password in place of [YOUR-PASSWORD], then Redeploy." };
  if (isPlaceholder(password) && !envPassword())
    return { problem: "DATABASE_URL still contains the placeholder [YOUR-PASSWORD]", fix: "In Vercel add an environment variable DATABASE_PASSWORD with your Supabase database password, then Redeploy." };
  if (isSupabaseDirect)
    return { problem: `DATABASE_URL uses Supabase's direct connection (${host}), which Vercel cannot reach`, fix: "In Supabase click Connect → Transaction pooler, copy that link (port 6543, host ...pooler.supabase.com), put your password in it, update DATABASE_URL, then Redeploy." };
  if (code === "28P01" || /password authentication failed/i.test(msg))
    return {
      problem: "Wrong database password in DATABASE_URL",
      fix: (/^\[.*\]$/.test(password) && !envPassword() ? "Remove the [ ] brackets around your password — they are not part of it. " : "") +
        "Check DATABASE_PASSWORD in Vercel. If you forgot the password, reset it in Supabase → Project Settings → Database, set DATABASE_PASSWORD to the new one, then Redeploy.",
    };
  if (/tenant or user not found/i.test(msg))
    return { problem: "Supabase does not recognise the user name in DATABASE_URL", fix: "Copy the Transaction pooler link from Supabase → Connect again. The user name must look like postgres.abcdefghijk (with the dot and project id)." };
  if (["ENOTFOUND", "EAI_AGAIN"].includes(code))
    return { problem: `Database host not found (${host || "unknown"})`, fix: "Copy the Transaction pooler link from Supabase → Connect again. If the project is paused, click Restore in Supabase." };
  if (["ETIMEDOUT", "ECONNREFUSED", "ENETUNREACH", "EHOSTUNREACH"].includes(code) || /timeout/i.test(msg))
    return { problem: `Cannot reach the database (${host || "unknown"})`, fix: "Use the Supabase Transaction pooler link (port 6543). If the project is paused, click Restore in Supabase." };
  if (code === "3D000")
    return { problem: "The database name at the end of DATABASE_URL does not exist", fix: "It should end with /postgres for Supabase." };
  if (/certificate/i.test(msg))
    return { problem: "SSL certificate problem", fix: "Remove DB_SSL from Vercel's environment variables (or set it to empty), then Redeploy." };
  return { problem: `Database error${code ? ` (${code})` : ""}: ${msg.replace(/postgres(ql)?:\/\/\S+/gi, "[link hidden]").slice(0, 160)}`, fix: "Check DATABASE_URL in Vercel and that the Supabase project is running." };
}

module.exports = {
  diagnose,
  parseDbUrl,
  ready,
  query: async (text, params) => (await ready()).query(text, params),
  tx: async (fn) => (await ready()).tx(fn),
};
