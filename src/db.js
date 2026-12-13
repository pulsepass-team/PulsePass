// Database layer.
// - If DATABASE_URL is set, connects to real PostgreSQL (Neon, Supabase, Railway, your own VPS...).
// - Otherwise uses PGlite: an embedded Postgres that needs no install, so `npm start` just works locally.
const fs = require("fs");
const path = require("path");

const SCHEMA = fs.readFileSync(path.join(__dirname, "schema.sql"), "utf8");

let backend = null; // { query(text, params) -> {rows}, tx(fn) }
let readyPromise = null;

// Hosted databases (Supabase, Neon, ...) need SSL. Supabase signs its certificates with its own CA,
// which Node does not know, so strict checking would fail with "self-signed certificate in certificate chain".
// We keep the connection encrypted and skip the CA check. Local databases (VPS / your PC) use no SSL.
// Override with DB_SSL=false (never use SSL) or DB_SSL=strict (encrypt and verify the certificate).
function connectionOptions(rawUrl) {
  let url;
  try {
    url = new URL(rawUrl);
  } catch {
    throw new Error(
      "DATABASE_URL is not a valid URL. If your database password has symbols like @ # / ? %, " +
        "reset it to letters and numbers only, or URL-encode it."
    );
  }
  const isLocal = ["localhost", "127.0.0.1", "::1"].includes(url.hostname);
  url.searchParams.delete("sslmode"); // SSL is decided below, not by the URL
  let ssl;
  if (process.env.DB_SSL === "false" || (isLocal && process.env.DB_SSL !== "strict")) ssl = false;
  else if (process.env.DB_SSL === "strict") ssl = { rejectUnauthorized: true };
  else ssl = { rejectUnauthorized: false };
  return { connectionString: url.toString(), ssl };
}

async function createBackend() {
  // POSTGRES_URL is what the Supabase / Neon integrations on Vercel create automatically.
  const dbUrl = process.env.DATABASE_URL || process.env.POSTGRES_URL;
  if (dbUrl) {
    const { Pool } = require("pg");
    const pool = new Pool({ ...connectionOptions(dbUrl), max: Number(process.env.DB_POOL_MAX || 5) });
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

  const now = Date.now();
  const day = 24 * 60 * 60 * 1000;
  await db.query(
    `INSERT INTO events (title, venue, description, ticket_type, price, seat_limit, starts_at, organiser_id) VALUES
     ($1, $2, $3, 'VIP', 1500, 30, $4, $9),
     ($5, $6, $7, 'General', 800, 50, $8, $9)`,
    [
      "Cyberpunk Music Fest",
      "Main Auditorium",
      "Synthwave headliners, neon light show and a VIP lounge.",
      new Date(now + 14 * day).toISOString(),
      "AI & Web Hackathon",
      "Seminar Hall",
      "24-hour build sprint with mentors, prizes and free food.",
      new Date(now + 21 * day).toISOString(),
      adminId,
    ]
  );
  await db.query("INSERT INTO fraud_logs (message) VALUES ($1)", [
    "System initialized. Monitoring duplicate and expired QR scans.",
  ]);
  console.log(`[db] Seeded admin account ${adminEmail} and 2 demo events.`);
}

function ready() {
  if (!readyPromise) {
    readyPromise = (async () => {
      backend = await createBackend();
      await backend.exec(SCHEMA);
      await seed(backend);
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

module.exports = {
  ready,
  query: async (text, params) => (await ready()).query(text, params),
  tx: async (fn) => (await ready()).tx(fn),
};
