// Run with: npm test   (uses a throwaway in-memory database)
// Set TEST_DATABASE_URL to run against a real (empty!) PostgreSQL database instead.
process.env.PGLITE_DIR = "memory://";
delete process.env.POSTGRES_URL;
if (process.env.TEST_DATABASE_URL) process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;
else delete process.env.DATABASE_URL;
// Simulate a value pasted into Vercel with a stray space and line break.
process.env.ADMIN_EMAIL = " Admin@PulsePass.local ";
process.env.ADMIN_PASSWORD = " admin12345\n";
const test = require("node:test");
const assert = require("node:assert");
const app = require("../src/app");

let base, server;
test.before(async () => {
  await require("../src/db").ready();
  server = app.listen(0);
  base = `http://127.0.0.1:${server.address().port}/api`;
});
test.after(() => {
  server.close();
  setTimeout(() => process.exit(process.exitCode || 0), 100).unref();
});

async function call(path, { method = "GET", body, token } = {}) {
  const res = await fetch(base + path, {
    method,
    headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  return { status: res.status, data: await res.json() };
}

test("full ticket lifecycle", async () => {
  const reg = await call("/auth/register", { method: "POST", body: { name: "Dua", email: "dua@test.com", password: "secret1" } });
  assert.equal(reg.status, 201);
  const user = reg.data.token;

  const orgReg = await call("/auth/register", { method: "POST", body: { name: "Org", email: "org@test.com", password: "secret1", role: "organiser" } });
  const org = orgReg.data.token;
  const admin = (await call("/auth/login", { method: "POST", body: { email: "admin@pulsepass.local", password: "admin12345" } })).data.token;
  assert.ok(admin);

  // organiser sign-up needs approval
  assert.equal(orgReg.data.user.role, "attendee");
  assert.equal(orgReg.data.user.organiserRequested, true);
  assert.equal((await call("/events", { method: "POST", token: org, body: { title: "x", venue: "y", price: 1, limit: 1 } })).status, 403);
  assert.equal((await call("/admin/users", { token: org })).status, 403);
  const pending = (await call("/admin/users", { token: admin })).data.users[0];
  assert.equal(pending.email, "org@test.com");
  assert.equal((await call(`/admin/users/${pending.id}`, { method: "PATCH", token: admin, body: { role: "organiser" } })).status, 200);
  // the same token now works as organiser (role read from DB)
  assert.equal((await call("/auth/me", { token: org })).data.user.role, "organiser");
  const meAdmin = (await call("/auth/me", { token: admin })).data.user;
  assert.equal((await call(`/admin/users/${meAdmin.id}`, { method: "PATCH", token: admin, body: { role: "attendee" } })).status, 400);

  // attendee cannot create events
  assert.equal((await call("/events", { method: "POST", token: user, body: { title: "x", venue: "y", price: 1, limit: 1 } })).status, 403);
  const created = await call("/events", { method: "POST", token: org, body: { title: "<b>Tiny</b>", venue: "Room", price: 500, limit: 2 } });
  assert.equal(created.status, 201);
  const evId = created.data.id;

  // declined card, oversell
  assert.equal((await call("/orders", { method: "POST", token: user, body: { eventId: evId, qty: 1, cardNumber: "4000 0000 0000 0002" } })).status, 402);
  assert.equal((await call("/orders", { method: "POST", token: user, body: { eventId: evId, qty: 3, cardNumber: "4242424242424242" } })).status, 409);
  const order = await call("/orders", { method: "POST", token: user, body: { eventId: evId, qty: 2, cardNumber: "4242 4242 4242 4242" } });
  assert.equal(order.status, 201);
  assert.equal((await call("/orders", { method: "POST", token: user, body: { eventId: evId, qty: 1, cardNumber: "4242424242424242" } })).status, 409);

  const [t1, t2] = order.data.tickets;
  const mine = await call("/tickets/mine", { token: user });
  assert.equal(mine.data.tickets.length, 2);
  assert.equal((await call(`/tickets/${t1.id}/qr`, { token: org })).status, 404, "others can't see my QR");

  const qr = (await call(`/tickets/${t1.id}/qr`, { token: user })).data.token;
  // attendees can't scan
  assert.equal((await call("/scan", { method: "POST", token: user, body: { token: qr } })).status, 403);
  // forged signature
  const forged = qr.replace(/\.[^.]+$/, ".AAAAAAAAAAAAAAAAAAAAAA");
  assert.match((await call("/scan", { method: "POST", token: org, body: { token: forged } })).data.reason, /not genuine/);
  // expired slot
  const [id, slot] = qr.split(".");
  const old = `${id}.${Number(slot) - 5}.xxxxxxxxxxxxxxxxxxxxxx`;
  assert.match((await call("/scan", { method: "POST", token: org, body: { token: old } })).data.reason, /not genuine|expired/);
  // valid then duplicate
  assert.equal((await call("/scan", { method: "POST", token: org, body: { token: qr } })).data.ok, true);
  assert.match((await call("/scan", { method: "POST", token: org, body: { token: qr } })).data.reason, /already USED/);

  // refund second ticket frees a seat
  assert.equal((await call(`/tickets/${t2.id}/refund`, { method: "POST", token: user })).status, 200);
  assert.equal((await call(`/tickets/${t2.id}/refund`, { method: "POST", token: user })).status, 400);
  const evs = (await call("/events")).data.events;
  assert.equal(evs.find((e) => e.id === evId).sold, 1);

  const stats = (await call("/stats/organiser", { token: org })).data;
  assert.deepEqual(stats.totals, { sold: 1, revenue: 500, refunds: 1, checkins: 1 });

  const overview = await call("/admin/overview", { token: admin });
  assert.equal(overview.status, 200);
  assert.ok(overview.data.logs.length >= 3);
  assert.equal((await call("/admin/overview", { token: org })).status, 403);
});

test("concurrent purchases never oversell", async () => {
  const u = (await call("/auth/register", { method: "POST", body: { name: "R", email: "race@test.com", password: "secret1" } })).data.token;
  const org = (await call("/auth/login", { method: "POST", body: { email: "org@test.com", password: "secret1" } })).data.token;
  const evId = (await call("/events", { method: "POST", token: org, body: { title: "Race", venue: "V", price: 1, limit: 3 } })).data.id;
  const results = await Promise.all(
    Array.from({ length: 10 }, () => call("/orders", { method: "POST", token: u, body: { eventId: evId, qty: 1, cardNumber: "4242424242424242" } }))
  );
  assert.equal(results.filter((r) => r.status === 201).length, 3);
});

test("password change and login lockout", async () => {
  const reg = await call("/auth/register", { method: "POST", body: { name: "P", email: "pw@test.com", password: "secret1" } });
  const tok = reg.data.token;
  assert.equal((await call("/auth/password", { method: "POST", token: tok, body: { currentPassword: "wrong", newPassword: "newsecret1" } })).status, 400);
  assert.equal((await call("/auth/password", { method: "POST", token: tok, body: { currentPassword: "secret1", newPassword: "short" } })).status, 400);
  assert.equal((await call("/auth/password", { method: "POST", token: tok, body: { currentPassword: "secret1", newPassword: "newsecret1" } })).status, 200);
  assert.equal((await call("/auth/login", { method: "POST", body: { email: "pw@test.com", password: "secret1" } })).status, 401);
  assert.equal((await call("/auth/login", { method: "POST", body: { email: "pw@test.com", password: "newsecret1" } })).status, 200);

  for (let i = 0; i < 5; i++) {
    assert.equal((await call("/auth/login", { method: "POST", body: { email: "pw@test.com", password: "bad" } })).status, 401);
  }
  // locked, even with the right password
  assert.equal((await call("/auth/login", { method: "POST", body: { email: "pw@test.com", password: "newsecret1" } })).status, 429);
  // other accounts still fine
  assert.equal((await call("/auth/login", { method: "POST", body: { email: "race@test.com", password: "secret1" } })).status, 200);
});

test("password typing mistakes and admin recovery", async () => {
  // email case/spaces don't matter, password case does, stray spaces don't
  const reg = await call("/auth/register", { method: "POST", body: { name: "Case", email: "Case@Test.com", password: " MyPass99 " } });
  assert.equal(reg.status, 201);
  assert.equal((await call("/auth/login", { method: "POST", body: { email: "  CASE@test.COM ", password: "MyPass99" } })).status, 200);
  assert.equal((await call("/auth/login", { method: "POST", body: { email: "case@test.com", password: "MyPass99 " } })).status, 200);
  const wrongCase = await call("/auth/login", { method: "POST", body: { email: "case@test.com", password: "mypass99" } });
  assert.equal(wrongCase.status, 401);
  assert.match(wrongCase.data.error, /case-sensitive.*4 tries left/);

  // lock the account, admin sees it, unlocks it
  for (let i = 0; i < 4; i++) await call("/auth/login", { method: "POST", body: { email: "case@test.com", password: "x" } });
  assert.equal((await call("/auth/login", { method: "POST", body: { email: "case@test.com", password: "MyPass99" } })).status, 429);
  const admin = (await call("/auth/login", { method: "POST", body: { email: "admin@pulsepass.local", password: "admin12345" } })).data.token;
  const u = (await call("/admin/users?q=case@test", { token: admin })).data.users[0];
  assert.equal(u.locked, true);
  assert.equal((await call(`/admin/users/${u.id}/unlock`, { method: "POST", token: admin })).status, 200);
  assert.equal((await call("/auth/login", { method: "POST", body: { email: "case@test.com", password: "MyPass99" } })).status, 200);

  // admin resets a forgotten password
  assert.equal((await call(`/admin/users/${u.id}/reset-password`, { method: "POST", token: admin, body: { newPassword: "short" } })).status, 400);
  assert.equal((await call(`/admin/users/${u.id}/reset-password`, { method: "POST", token: admin, body: { newPassword: "Fresh2026!" } })).status, 200);
  assert.equal((await call("/auth/login", { method: "POST", body: { email: "case@test.com", password: "Fresh2026!" } })).status, 200);
  assert.equal((await call(`/admin/users/${u.id}/reset-password`, { method: "POST", token: u.id && (await call("/auth/login", { method: "POST", body: { email: "case@test.com", password: "Fresh2026!" } })).data.token, body: { newPassword: "Hacker2026" } })).status, 403);
});
