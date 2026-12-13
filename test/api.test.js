// Run with: npm test   (uses a throwaway in-memory database)
// Set TEST_DATABASE_URL to run against a real (empty!) PostgreSQL database instead.
process.env.PGLITE_DIR = "memory://";
process.env.RATE_LIMIT = "off";
delete process.env.POSTGRES_URL;
if (process.env.TEST_DATABASE_URL) process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;
else delete process.env.DATABASE_URL;
// Simulate a value pasted into Vercel with a stray space and line break.
process.env.ADMIN_EMAIL = " Admin@PulsePass.local ";
process.env.ADMIN_PASSWORD = " admin12345\n";
const test = require("node:test");
const FUTURE = new Date(Date.now() + 5 * 86400000).toISOString();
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
  process.env.ORGANISER_APPROVAL = "true"; // this test checks the approval flow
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
  assert.equal((await call("/events", { method: "POST", token: org, body: { city: "Islamabad", startsAt: FUTURE, title: "x", venue: "y", price: 1, limit: 1 } })).status, 403);
  assert.equal((await call("/admin/users", { token: org })).status, 403);
  const pending = (await call("/admin/users", { token: admin })).data.users[0];
  assert.equal(pending.email, "org@test.com");
  assert.equal((await call(`/admin/users/${pending.id}`, { method: "PATCH", token: admin, body: { role: "organiser" } })).status, 200);
  // the same token now works as organiser (role read from DB)
  assert.equal((await call("/auth/me", { token: org })).data.user.role, "organiser");
  const meAdmin = (await call("/auth/me", { token: admin })).data.user;
  assert.equal((await call(`/admin/users/${meAdmin.id}`, { method: "PATCH", token: admin, body: { role: "attendee" } })).status, 400);

  // attendee cannot create events
  assert.equal((await call("/events", { method: "POST", token: user, body: { city: "Islamabad", startsAt: FUTURE, title: "x", venue: "y", price: 1, limit: 1 } })).status, 403);
  const created = await call("/events", { method: "POST", token: org, body: { city: "Islamabad", startsAt: FUTURE, title: "<b>Tiny</b>", venue: "Room", price: 500, limit: 2 } });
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
  delete process.env.ORGANISER_APPROVAL;
  const u = (await call("/auth/register", { method: "POST", body: { name: "R", email: "race@test.com", password: "secret1" } })).data.token;
  const org = (await call("/auth/login", { method: "POST", body: { email: "org@test.com", password: "secret1" } })).data.token;
  const evId = (await call("/events", { method: "POST", token: org, body: { city: "Islamabad", startsAt: FUTURE, title: "Race", venue: "V", price: 1, limit: 3 } })).data.id;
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

// ---------- v3 features ----------
const crypto = require("crypto");
async function newUser(name, email) {
  const r = await call("/auth/register", { method: "POST", body: { name, email, password: "secret123" } });
  return r.data.token;
}
async function adminToken() {
  return (await call("/auth/login", { method: "POST", body: { email: "admin@pulsepass.local", password: "admin12345" } })).data.token;
}
// Makes a code exactly like the phone does offline: HMAC(key, "ID|SLOT") -> base64url, 22 chars.
function offlineCode(ticketId, key, slotOffset = 0) {
  const slot = Math.floor(Date.now() / 1000 / 30) + slotOffset;
  const sig = crypto.createHmac("sha256", Buffer.from(key, "base64url")).update(`${ticketId}|${slot}`).digest("base64url").slice(0, 22);
  return `${ticketId}.${slot}.${sig}`;
}

test("offline QR, transfer, waitlist and verified reviews", async () => {
  const admin = await adminToken();
  const future = new Date(Date.now() + 86400000).toISOString();
  const evId = (await call("/events", { method: "POST", token: admin, body: { city: "Islamabad", title: "Tiny Gig", venue: "Room 1", price: 300, limit: 1, startsAt: future } })).data.id;
  const ana = await newUser("Ana Buyer", "ana@test.com");
  const bo = await newUser("Bo Friend", "bo@test.com");
  const cy = await newUser("Cy Waiter", "cy@test.com");
  const dee = await newUser("Dee Waiter", "dee@test.com");

  // Ana buys the only seat
  const tk = (await call("/orders", { method: "POST", token: ana, body: { eventId: evId, qty: 1, cardNumber: "4242424242424242" } })).data.tickets[0].id;

  // offline code from the key is accepted (also with one slot of clock difference)
  const q1 = (await call(`/tickets/${tk}/qr`, { token: ana })).data;
  assert.ok(q1.key && q1.serverTime);
  const anaOldCode = offlineCode(tk, q1.key);

  // sold out: can't book, can join waitlist (Cy first, then Dee)
  assert.equal((await call("/orders", { method: "POST", token: cy, body: { eventId: evId, qty: 1, cardNumber: "4242424242424242" } })).status, 409);
  assert.equal((await call(`/events/${evId}/waitlist`, { method: "POST", token: cy })).status, 201);
  assert.equal((await call(`/events/${evId}/waitlist`, { method: "POST", token: dee })).status, 201);
  const cyW = (await call("/waitlist/mine", { token: cy })).data.waitlist[0];
  const deeW = (await call("/waitlist/mine", { token: dee })).data.waitlist[0];
  assert.deepEqual([cyW.status, cyW.position, deeW.position], ["waiting", 1, 2]);

  // transfer Ana -> Bo; Ana's old code is now rejected with a clear reason
  assert.equal((await call(`/tickets/${tk}/transfer`, { method: "POST", token: ana, body: { email: "nobody@test.com" } })).status, 404);
  const tr = await call(`/tickets/${tk}/transfer`, { method: "POST", token: ana, body: { email: "BO@test.com" } });
  assert.equal(tr.status, 200);
  assert.equal((await call("/tickets/mine", { token: ana })).data.tickets.length, 0);
  const boTickets = (await call("/tickets/mine", { token: bo })).data.tickets;
  assert.equal(boTickets[0].transferredFrom, "Ana Buyer");
  const oldScan = (await call("/scan", { method: "POST", token: admin, body: { token: anaOldCode } })).data;
  assert.equal(oldScan.ok, false);
  assert.match(oldScan.reason, /transferred/);

  // Bo refunds -> the seat is held for Cy (first in line), not for Dee or the public
  const boTk = boTickets[0].id;
  assert.equal((await call(`/tickets/${boTk}/refund`, { method: "POST", token: bo })).status, 200);
  const cyNow = (await call("/waitlist/mine", { token: cy })).data.waitlist[0];
  assert.equal(cyNow.status, "offered");
  assert.ok(new Date(cyNow.expiresAt) > new Date());
  const ev = (await call("/events")).data.events.find((e) => e.id === evId);
  assert.deepEqual([ev.seatsLeft, ev.held, ev.waiting], [0, 1, 1]);
  assert.equal((await call("/orders", { method: "POST", token: dee, body: { eventId: evId, qty: 1, cardNumber: "4242424242424242" } })).status, 409);
  const cyBuy = await call("/orders", { method: "POST", token: cy, body: { eventId: evId, qty: 1, cardNumber: "4242424242424242" } });
  assert.equal(cyBuy.status, 201);
  assert.equal((await call("/waitlist/mine", { token: cy })).data.waitlist.length, 0);

  // Cy's offline code works at the gate (current and next slot), then reviews unlock
  const cyTk = cyBuy.data.tickets[0].id;
  const cyKey = (await call(`/tickets/${cyTk}/qr`, { token: cy })).data.key;
  assert.equal((await call(`/events/${evId}/reviews`, { method: "POST", token: cy, body: { rating: 5 } })).status, 403);
  const scan = (await call("/scan", { method: "POST", token: admin, body: { token: offlineCode(cyTk, cyKey, 1) } })).data;
  assert.equal(scan.ok, true, scan.reason);
  assert.equal((await call(`/events/${evId}/reviews`, { method: "POST", token: cy, body: { rating: 9 } })).status, 400);
  assert.equal((await call(`/events/${evId}/reviews`, { method: "POST", token: cy, body: { rating: 4, comment: "Great <b>sound</b>!" } })).status, 201);
  assert.equal((await call(`/events/${evId}/reviews`, { method: "POST", token: dee, body: { rating: 1 } })).status, 403);
  const reviews = (await call(`/events/${evId}/reviews`)).data.reviews;
  assert.deepEqual([reviews.length, reviews[0].name, reviews[0].rating], [1, "Cy", 4]);
  const ev2 = (await call("/events")).data.events.find((e) => e.id === evId);
  assert.deepEqual([ev2.rating, ev2.reviewCount], [4, 1]);
  assert.equal((await call("/tickets/mine", { token: cy })).data.tickets[0].reviewed, true);

  // a code two slots away is expired; past events can't be bought
  assert.match((await call("/scan", { method: "POST", token: admin, body: { token: offlineCode(cyTk, cyKey, -3) } })).data.reason, /expired/);
  const past = (await call("/events", { method: "POST", token: admin, body: { title: "Old", venue: "V", city: "Rawalpindi", price: 1, limit: 5, startsAt: FUTURE } })).data.id;
  assert.equal((await call(`/events/${past}`, { method: "PATCH", token: admin, body: { startsAt: new Date(Date.now() - 3600000).toISOString() } })).status, 200);
  assert.match((await call("/orders", { method: "POST", token: ana, body: { eventId: past, qty: 1, cardNumber: "4242424242424242" } })).data.error, /already started/);
});

test("twin-city marketplace: browse, filters, paging, edit, cancel, CSV, free events", async () => {
  delete process.env.ORGANISER_APPROVAL;
  const host = await call("/auth/register", { method: "POST", body: { name: "Hina Host", email: "host@test.com", password: "secret123", role: "organiser" } });
  assert.equal(host.data.user.role, "organiser", "announcers can post straight away");
  const h = host.data.token;
  const other = (await call("/auth/register", { method: "POST", body: { name: "Omar Other", email: "other-host@test.com", password: "secret123", role: "organiser" } })).data.token;
  const fan = await newUser("Fatima Fan", "fan@test.com");

  // only Islamabad / Rawalpindi
  const lahore = await call("/events", { method: "POST", token: h, body: { title: "X", venue: "V", city: "Lahore", price: 0, limit: 5, startsAt: FUTURE } });
  assert.equal(lahore.status, 400);
  assert.match(lahore.data.error, /Islamabad or Rawalpindi/);

  const mk = (title, city, category, price, days) =>
    call("/events", { method: "POST", token: h, body: { title, venue: "Hall", area: "F-6", city, category, price, limit: 10, startsAt: new Date(Date.now() + days * 86400000).toISOString() } });
  const free = (await mk("Free Poetry Night", "Rawalpindi", "Arts", 0, 2)).data.id;
  for (let i = 0; i < 5; i++) await mk(`Isb Tech Meetup ${i}`, "Islamabad", "Tech", 500 + i, 3 + i);

  // filters + paging
  const pg1 = (await call("/events?city=Islamabad&category=Tech&limit=2&page=1")).data;
  assert.deepEqual([pg1.events.length, pg1.total >= 5, pg1.hasMore], [2, true, true]);
  assert.ok(pg1.events.every((e) => e.city === "Islamabad" && e.category === "Tech"));
  const freeList = (await call("/events?price=free&city=Rawalpindi")).data.events;
  assert.ok(freeList.some((e) => e.id === free) && freeList.every((e) => e.price === 0));
  assert.ok((await call("/events?q=poetry")).data.events.some((e) => e.id === free));
  const cheapFirst = (await call("/events?q=Isb%20Tech&sort=price_high")).data.events.map((e) => e.price);
  assert.deepEqual(cheapFirst, [...cheapFirst].sort((a, b) => b - a));
  const meta = (await call("/meta")).data;
  assert.deepEqual(meta.cities, ["Islamabad", "Rawalpindi"]);
  const byIds = (await call(`/events?ids=${free}`)).data.events;
  assert.deepEqual(byIds.map((e) => e.id), [free]);

  // event page
  const detail = (await call(`/events/${free}`)).data.event;
  assert.deepEqual([detail.organiserName, detail.city, detail.category, detail.seatsLeft], ["Hina Host", "Rawalpindi", "Arts", 10]);
  assert.equal((await call("/events/999999")).status, 404);

  // free event: no card needed
  const freeOrder = await call("/orders", { method: "POST", token: fan, body: { eventId: free, qty: 2 } });
  assert.equal(freeOrder.status, 201);
  assert.equal(freeOrder.data.total, 0);

  // edit: owner yes, others no; seats can't drop below sold
  assert.equal((await call(`/events/${free}`, { method: "PATCH", token: other, body: { title: "Hacked" } })).status, 403);
  assert.equal((await call(`/events/${free}`, { method: "PATCH", token: h, body: { limit: 1 } })).status, 400);
  assert.equal((await call(`/events/${free}`, { method: "PATCH", token: h, body: { title: "Free Poetry & Music Night", limit: 20 } })).status, 200);
  assert.equal((await call(`/events/${free}`)).data.event.title, "Free Poetry & Music Night");

  // attendee CSV
  const csvRes = await fetch(`${base}/events/${free}/attendees.csv`, { headers: { Authorization: `Bearer ${h}` } });
  const csv = await csvRes.text();
  assert.equal(csvRes.status, 200);
  assert.match(csv, /Fatima Fan/);
  assert.equal(csv.split("\n").length, 3);
  assert.equal((await fetch(`${base}/events/${free}/attendees.csv`, { headers: { Authorization: `Bearer ${other}` } })).status, 403);

  // cancel: everyone refunded, event hidden, can't buy
  const cancel = await call(`/events/${free}/cancel`, { method: "POST", token: h });
  assert.deepEqual(cancel.data.refunded, { count: 2, amount: 0 });
  assert.ok((await call("/tickets/mine", { token: fan })).data.tickets.filter((t) => t.eventId === free).every((t) => t.status === "refunded" && t.eventStatus === "cancelled"));
  assert.ok(!(await call("/events?q=poetry")).data.events.length);
  assert.equal((await call("/orders", { method: "POST", token: fan, body: { eventId: free, qty: 1 } })).status, 400);
  const stats = (await call("/stats/organiser", { token: h })).data;
  assert.equal(stats.events.find((e) => e.id === free).status, "cancelled");
});

test("v5: promo codes, notifications, announcer updates, profiles, featured, rate limits", async () => {
  const host = await newUser("Promo Host", "promohost@test.com");
  await call("/auth/request-organiser", { method: "POST", token: host });
  const ev = (await call("/events", { method: "POST", token: host, body: { title: "Promo Gig", venue: "Hall", city: "Rawalpindi", startsAt: FUTURE, price: 2000, limit: 50, imageUrl: "https://example.com/cover.jpg" } })).data.id;
  assert.equal((await call("/events", { method: "POST", token: host, body: { title: "Bad", venue: "x", city: "Islamabad", startsAt: FUTURE, price: 0, limit: 5, imageUrl: "javascript:alert(1)" } })).status, 400);

  // promo codes: only the announcer manages them; usage is capped atomically
  const guest = await newUser("Promo Guest", "promoguest@test.com");
  assert.equal((await call(`/events/${ev}/promos`, { method: "POST", token: guest, body: { code: "X", percentOff: 10 } })).status, 403);
  assert.equal((await call(`/events/${ev}/promos`, { method: "POST", token: host, body: { code: "ab", percentOff: 10 } })).status, 400);
  const promo = await call(`/events/${ev}/promos`, { method: "POST", token: host, body: { code: "early25", percentOff: 25, maxUses: 3 } });
  assert.equal(promo.status, 201);
  assert.equal(promo.data.promo.code, "EARLY25");
  assert.equal((await call(`/events/${ev}/promos`, { method: "POST", token: host, body: { code: "EARLY25", percentOff: 5 } })).status, 409);
  const check = await call(`/events/${ev}/promo-check`, { method: "POST", body: { code: "early25" } });
  assert.equal(check.data.unitPrice, 1500);
  assert.equal((await call(`/events/${ev}/promo-check`, { method: "POST", body: { code: "NOPE" } })).status, 400);

  const card = "4242424242424242";
  const order = await call("/orders", { method: "POST", token: guest, body: { eventId: ev, qty: 2, cardNumber: card, promoCode: "early25" } });
  assert.equal(order.status, 201);
  assert.equal(order.data.total, 3000);
  assert.equal(order.data.tickets[0].price, 1500);
  // only 1 use left: an order for 2 must fail, and must not take seats
  const tooMany = await call("/orders", { method: "POST", token: guest, body: { eventId: ev, qty: 2, cardNumber: card, promoCode: "EARLY25" } });
  assert.equal(tooMany.status, 409);
  const free = await call(`/events/${ev}/promos`, { method: "POST", token: host, body: { code: "VIPFREE", percentOff: 100 } });
  assert.equal(free.status, 201);
  const freeOrder = await call("/orders", { method: "POST", token: guest, body: { eventId: ev, qty: 1, promoCode: "VIPFREE" } });
  assert.equal(freeOrder.status, 201, "100% code needs no card");
  assert.equal(freeOrder.data.total, 0);
  const promos = (await call(`/events/${ev}/promos`, { token: host })).data.promos;
  assert.equal(promos.find((p) => p.code === "EARLY25").used, 2);
  const detail = (await call(`/events/${ev}`)).data.event;
  assert.equal(detail.sold, 3);
  assert.equal(detail.imageUrl, "https://example.com/cover.jpg");

  // announcer update -> ticket holders get a notification
  assert.equal((await call(`/events/${ev}/updates`, { method: "POST", token: guest, body: { message: "hi" } })).status, 403);
  const upd = await call(`/events/${ev}/updates`, { method: "POST", token: host, body: { message: "Gates open at 7 pm. Bring your ID." } });
  assert.equal(upd.status, 201);
  assert.equal(upd.data.reached, 1);
  assert.equal((await call(`/events/${ev}/updates`)).data.updates[0].message, "Gates open at 7 pm. Bring your ID.");
  let notes = (await call("/notifications", { token: guest })).data;
  assert.equal(notes.unread, 1);
  assert.match(notes.notifications[0].title, /Update: Promo Gig/);

  // time change -> notification; transfer -> notification for receiver
  await call(`/events/${ev}`, { method: "PATCH", token: host, body: { startsAt: new Date(Date.now() + 6 * 86400000).toISOString() } });
  const friend = await newUser("Friend", "promofriend@test.com");
  await call(`/tickets/${order.data.tickets[0].id}/transfer`, { method: "POST", token: guest, body: { email: "promofriend@test.com" } });
  assert.match((await call("/notifications", { token: friend })).data.notifications[0].title, /sent you a ticket/);
  notes = (await call("/notifications", { token: guest })).data;
  assert.equal(notes.unread, 2);
  await call("/notifications/read", { method: "POST", token: guest });
  assert.equal((await call("/notifications", { token: guest })).data.unread, 0);

  // cancel -> everyone notified
  await call(`/events/${ev}/cancel`, { method: "POST", token: host });
  assert.match((await call("/notifications", { token: friend })).data.notifications[0].title, /cancelled/);

  // public announcer profile + organiser filter
  const hostId = (await call("/auth/me", { token: host })).data.user.id;
  const ev2 = (await call("/events", { method: "POST", token: host, body: { title: "Second Show", venue: "Hall", city: "Islamabad", startsAt: FUTURE, price: 0, limit: 5 } })).data.id;
  const profile = await call(`/organisers/${hostId}`);
  assert.equal(profile.status, 200);
  assert.equal(profile.data.organiser.name, "Promo Host");
  assert.deepEqual(profile.data.events.map((e) => e.id), [ev2]);
  assert.equal((await call(`/organisers/${(await call("/auth/me", { token: guest })).data.user.id}`)).status, 404);
  assert.deepEqual((await call(`/events?organiser=${hostId}`)).data.events.map((e) => e.id), [ev2]);
  assert.ok(!(await call(`/events?city=Islamabad&exclude=${ev2}&limit=48`)).data.events.some((e) => e.id === ev2));

  // featured: admin only
  const admin = await adminToken();
  assert.equal((await call(`/admin/events/${ev2}`, { method: "PATCH", token: host, body: { featured: true } })).status, 403);
  assert.equal((await call(`/admin/events/${ev2}`, { method: "PATCH", token: admin, body: { featured: true } })).status, 200);
  assert.deepEqual((await call("/events?featured=1")).data.events.map((e) => e.id), [ev2]);

  // waitlist offer creates a notification (per-event waitlist processing)
  const tiny = (await call("/events", { method: "POST", token: host, body: { title: "Tiny", venue: "Room", city: "Islamabad", startsAt: FUTURE, price: 0, limit: 1 } })).data.id;
  const a = await newUser("A", "wa@test.com");
  const b = await newUser("B", "wb@test.com");
  const bought = await call("/orders", { method: "POST", token: a, body: { eventId: tiny, qty: 1 } });
  assert.equal((await call(`/events/${tiny}/waitlist`, { method: "POST", token: b })).status, 201);
  await call(`/tickets/${bought.data.tickets[0].id}/refund`, { method: "POST", token: a });
  assert.match((await call("/notifications", { token: b })).data.notifications[0].title, /seat opened up/);

  // rate limiting
  process.env.RATE_LIMIT = "on";
  let last;
  for (let i = 0; i < 25; i++) last = await call(`/events/${ev2}/promo-check`, { method: "POST", body: { code: "NOPE" } });
  assert.equal(last.status, 429);
  process.env.RATE_LIMIT = "off";
});

test("v6: universities, map pins, near-me sorting and messaging", async () => {
  const meta = (await call("/meta")).data;
  const nust = meta.universities.find((u) => u.short === "NUST");
  const fjwu = meta.universities.find((u) => u.short === "FJWU");
  assert.ok(nust && fjwu && meta.areas.Islamabad["F-7"]);
  assert.equal(fjwu.city, "Rawalpindi");

  const host = await newUser("Campus Host", "v6campushost@test.com");
  await call("/auth/request-organiser", { method: "POST", token: host });
  // university event: city + pin come from the university
  const uniEv = await call("/events", { method: "POST", token: host, body: { title: "Campus Expo", venue: "Hall 1", city: "Islamabad", universityId: fjwu.id, startsAt: FUTURE, price: 0, limit: 50 } });
  assert.equal(uniEv.status, 201);
  let ev = (await call(`/events/${uniEv.data.id}`)).data.event;
  assert.equal(ev.city, "Rawalpindi");
  assert.equal(ev.universityShort, "FJWU");
  assert.equal(ev.lat, fjwu.lat);
  // exact pin, and pins outside the twin cities are refused
  const pinned = await call("/events", { method: "POST", token: host, body: { title: "Pinned Gig", venue: "Rooftop", city: "Islamabad", area: "F-7", lat: 33.72, lng: 73.06, startsAt: FUTURE, price: 0, limit: 5 } });
  assert.equal((await call(`/events/${pinned.data.id}`)).data.event.lng, 73.06);
  assert.equal((await call("/events", { method: "POST", token: host, body: { title: "Lahore", venue: "x", city: "Islamabad", lat: 31.5, lng: 74.3, startsAt: FUTURE, price: 0, limit: 5 } })).status, 400);
  // no pin -> approximate area position
  const guessed = await call("/events", { method: "POST", token: host, body: { title: "Saddar Night", venue: "Bank Road", city: "Rawalpindi", area: "Saddar", startsAt: FUTURE, price: 0, limit: 5 } });
  assert.ok((await call(`/events/${guessed.data.id}`)).data.event.lat > 33.5);

  // filters
  const campus = (await call(`/events?university=${fjwu.id}`)).data.events.map((e) => e.id);
  assert.ok(campus.includes(uniEv.data.id) && !campus.includes(pinned.data.id));
  assert.ok((await call("/events?campus=1&limit=48")).data.events.every((e) => e.universityId));
  const near = (await call("/events?sort=near&lat=33.596&lng=73.053&limit=48")).data.events;
  assert.equal(near[0].id, guessed.data.id, "closest to Saddar first");

  // attendee asks the announcer a question
  const fanReg = await call("/auth/register", { method: "POST", body: { name: "Curious Fan", email: "v6fan@test.com", password: "secret123" } });
  assert.equal(fanReg.status, 201, JSON.stringify(fanReg.data));
  const fan = fanReg.data.token;
  assert.equal((await call("/conversations", { method: "POST", token: host, body: { eventId: pinned.data.id, message: "hi me" } })).status, 400);
  const q = await call("/conversations", { method: "POST", token: fan, body: { eventId: pinned.data.id, message: "Is parking available?" } });
  assert.equal(q.status, 201, JSON.stringify(q.data) + " fan=" + fan);
  const cid = q.data.conversation.id;
  // asking again re-uses the same conversation
  assert.equal((await call("/conversations", { method: "POST", token: fan, body: { eventId: pinned.data.id, message: "And food?" } })).data.conversation.id, cid);
  let hostNotes = (await call("/notifications", { token: host })).data;
  assert.equal(hostNotes.unreadMessages, 1);
  assert.equal(hostNotes.notifications.filter((n) => n.kind === "message").length, 1, "one notification per unread streak");
  const inbox = (await call("/conversations", { token: host })).data.conversations;
  assert.equal(inbox[0].withName, "Curious Fan");
  assert.equal(inbox[0].unread, true);
  const thread = (await call(`/conversations/${cid}`, { token: host })).data;
  assert.deepEqual(thread.messages.map((m) => m.body), ["Is parking available?", "And food?"]);
  assert.equal((await call("/notifications", { token: host })).data.unreadMessages, 0, "opening marks read");
  const reply = await call(`/conversations/${cid}/messages`, { method: "POST", token: host, body: { message: "Yes, at Gate 2." } });
  assert.equal(reply.status, 201);
  assert.equal((await call("/notifications", { token: fan })).data.unreadMessages, 1);
  const lastId = thread.messages[1].id;
  assert.deepEqual((await call(`/conversations/${cid}?after=${lastId}`, { token: fan })).data.messages.map((m) => m.body), ["Yes, at Gate 2."]);
  // outsiders can't read it
  const stranger = await newUser("Stranger", "v6stranger@test.com");
  assert.equal((await call(`/conversations/${cid}`, { token: stranger })).status, 404);
  assert.equal((await call(`/conversations/${cid}/messages`, { method: "POST", token: stranger, body: { message: "x" } })).status, 404);

  // announcer <-> university; admin makes someone the university's representative
  assert.equal((await call("/conversations", { method: "POST", token: fan, body: { universityId: fjwu.id, message: "hello" } })).status, 403);
  const admin = await adminToken();
  const toUni = await call("/conversations", { method: "POST", token: host, body: { universityId: fjwu.id, eventId: uniEv.data.id, message: "Can we book the Convocation Hall?" } });
  assert.equal(toUni.status, 201);
  // no representative yet -> admins are told
  assert.ok((await call("/notifications", { token: admin })).data.notifications.some((n) => n.kind === "message"));
  const rep = await newUser("FJWU Office", "office@fjwu.test");
  const repId = (await call("/auth/me", { token: rep })).data.user.id;
  assert.equal((await call(`/conversations/${toUni.data.conversation.id}`, { token: rep })).status, 404);
  assert.equal((await call(`/admin/users/${repId}`, { method: "PATCH", token: admin, body: { universityId: fjwu.id } })).status, 200);
  assert.equal((await call("/auth/me", { token: rep })).data.user.universityId, fjwu.id);
  const repInbox = (await call("/conversations", { token: rep })).data.conversations;
  assert.equal(repInbox[0].withName, "Campus Host");
  assert.equal((await call(`/conversations/${toUni.data.conversation.id}/messages`, { method: "POST", token: rep, body: { message: "Yes, it's free that day." } })).status, 201);
  const hostThread = (await call(`/conversations/${toUni.data.conversation.id}`, { token: host })).data;
  assert.equal(hostThread.conversation.withName, "Fatima Jinnah Women University");
  assert.equal(hostThread.messages[1].fromUniversity, true);
  assert.ok((await call("/meta")).data.universities.find((u) => u.id === fjwu.id).verified);
});
