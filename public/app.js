// PulsePass frontend — talks to the Express API under /api.
const $ = (id) => document.getElementById(id);

const state = {
  token: localStorage.getItem("pp_token"),
  user: null,
  events: [],
  tickets: [],
  selectedEventId: null,
  liveQrToken: "",
  qrExpiresAt: 0,
  qrSlotSeconds: 30,
  view: null,
  scanner: null,
};

// ---------- Helpers ----------
const escapeHtml = (s) =>
  String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const pkr = (n) => `PKR ${Number(n || 0).toLocaleString()}`;
const fmtDate = (iso) =>
  iso ? new Date(iso).toLocaleString(undefined, { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }) : "Date TBA";

function toast(message, type = "info") {
  const el = document.createElement("div");
  el.className = `toast toast-${type}`;
  el.textContent = message;
  const host = $("toastHost");
  while (host.children.length >= 3) host.firstChild.remove();
  host.appendChild(el);
  setTimeout(() => el.classList.add("leaving"), 3200);
  setTimeout(() => el.remove(), 3600);
}

async function api(path, { method = "GET", body } = {}) {
  const res = await fetch(`/api${path}`, {
    method,
    headers: {
      ...(body ? { "Content-Type": "application/json" } : {}),
      ...(state.token ? { Authorization: `Bearer ${state.token}` } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  if (res.status === 401 && state.token) {
    logout();
  }
  if (!res.ok) throw new Error(data.error || `Request failed (${res.status})`);
  return data;
}

// Disables a button while an async action runs.
async function busy(button, fn) {
  if (button.disabled) return;
  const label = button.textContent;
  button.disabled = true;
  button.classList.add("loading");
  try {
    return await fn();
  } catch (err) {
    toast(err.message, "error");
  } finally {
    button.disabled = false;
    button.classList.remove("loading");
    button.textContent = label;
  }
}

// ---------- Password fields: show/hide + Caps Lock warning ----------
// Phones auto-capitalise and autocorrect, and Caps Lock is easy to miss: both make a correct
// password look "wrong". Every password box gets an eye button and a Caps Lock hint.
document.querySelectorAll('input[type="password"]').forEach((input) => {
  input.setAttribute("autocapitalize", "none");
  input.setAttribute("autocorrect", "off");
  input.spellcheck = false;

  const wrap = document.createElement("div");
  wrap.className = "pw-wrap";
  input.parentNode.insertBefore(wrap, input);
  wrap.appendChild(input);

  const eye = document.createElement("button");
  eye.type = "button";
  eye.className = "pw-toggle";
  eye.textContent = "Show";
  eye.setAttribute("aria-label", "Show password");
  eye.addEventListener("click", () => {
    const show = input.type === "password";
    input.type = show ? "text" : "password";
    eye.textContent = show ? "Hide" : "Show";
    eye.setAttribute("aria-label", show ? "Hide password" : "Show password");
    input.focus();
  });
  wrap.appendChild(eye);

  const caps = document.createElement("p");
  caps.className = "caps-warning hidden";
  caps.textContent = "⚠ Caps Lock is on — passwords are case-sensitive.";
  wrap.after(caps);
  const check = (e) => {
    if (e.getModifierState) caps.classList.toggle("hidden", !e.getModifierState("CapsLock"));
  };
  input.addEventListener("keydown", check);
  input.addEventListener("keyup", check);
  input.addEventListener("blur", () => caps.classList.add("hidden"));
});

// ---------- Auth ----------
let authMode = "login";

document.querySelectorAll(".tab").forEach((tab) =>
  tab.addEventListener("click", () => {
    authMode = tab.dataset.tab;
    document.querySelectorAll(".tab").forEach((t) => t.classList.toggle("active", t === tab));
    $("nameField").classList.toggle("hidden", authMode !== "register");
    $("roleField").classList.toggle("hidden", authMode !== "register");
    $("authSubmit").textContent = authMode === "register" ? "Create account" : "Log in";
    $("authPassword").autocomplete = authMode === "register" ? "new-password" : "current-password";
  })
);

$("authForm").addEventListener("submit", (e) => {
  e.preventDefault();
  busy($("authSubmit"), async () => {
    const body = { email: $("authEmail").value.trim().toLowerCase(), password: $("authPassword").value };
    if (authMode === "register") Object.assign(body, { name: $("authName").value, role: $("authRole").value });
    const data = await api(`/auth/${authMode}`, { method: "POST", body });
    setSession(data);
    $("authPassword").value = "";
    $("authPassword").type = "password";
    toast(
      authMode === "register"
        ? data.user.organiserRequested
          ? "Account created! Your organiser request was sent to the admin."
          : "Account created — welcome!"
        : `Welcome back, ${data.user.name}!`,
      "success"
    );
    await startApp();
  });
});

function setSession({ token, user }) {
  state.token = token;
  state.user = user;
  localStorage.setItem("pp_token", token);
}

function logout() {
  state.token = null;
  state.user = null;
  localStorage.removeItem("pp_token");
  stopCamera();
  $("appView").classList.add("hidden");
  $("logoutBtn").classList.add("hidden");
  $("navUser").textContent = "";
  document.querySelector('.tab[data-tab="login"]').click();
  $("authView").classList.remove("hidden");
}
$("logoutBtn").addEventListener("click", () => {
  logout();
  toast("Logged out.");
});

$("profileForm").addEventListener("submit", (e) => {
  e.preventDefault();
  busy(e.submitter || $("profileForm").querySelector("button"), async () => {
    const data = await api("/auth/me", { method: "PATCH", body: { name: $("userNameInput").value } });
    setSession(data);
    renderHeader();
    await loadTickets();
    toast("Name updated.", "success");
  });
});

// ---------- Views ----------
const VIEWS = {
  attendee: { label: "🎟 Events & Tickets", el: "attendeeView", hint: "Browse events, book with sandbox checkout, show your live 30s QR or request refunds." },
  organiser: { label: "📊 Organiser", el: "organiserView", hint: "Publish events, track sales and scan tickets at the gate." },
  admin: { label: "🛡 Admin", el: "adminView", hint: "Platform totals and the fraud log of every rejected scan." },
};
const VIEWS_FOR_ROLE = { attendee: ["attendee"], organiser: ["organiser", "attendee"], admin: ["admin", "organiser", "attendee"] };

function renderHeader() {
  const u = state.user;
  $("navUser").textContent = `${u.name} · ${u.role}`;
  $("welcomeTitle").textContent = `Welcome, ${u.name}`;
  $("userNameInput").value = u.name;
  const pending = u.role === "attendee" && u.organiserRequested;
  $("organiserNotice").classList.toggle("hidden", !pending);
  $("organiserNotice").textContent = pending
    ? "⏳ Your organiser request is waiting for admin approval. Log in again after it's approved."
    : "";
  $("organiserRequestBox").classList.toggle("hidden", u.role !== "attendee" || u.organiserRequested);
}

$("passwordForm").addEventListener("submit", (e) => {
  e.preventDefault();
  const btn = $("passwordForm").querySelector("button");
  busy(btn, async () => {
    if ($("newPassword").value !== $("newPassword2").value) throw new Error("The new passwords don't match.");
    await api("/auth/password", {
      method: "POST",
      body: { currentPassword: $("currentPassword").value, newPassword: $("newPassword").value },
    });
    $("passwordForm").reset();
    toast("Password updated.", "success");
  });
});

$("requestOrganiserBtn").addEventListener("click", () =>
  busy($("requestOrganiserBtn"), async () => {
    const data = await api("/auth/request-organiser", { method: "POST" });
    state.user = data.user;
    renderHeader();
    toast("Request sent to the admin.", "success");
  })
);

function showView(name) {
  state.view = name;
  Object.entries(VIEWS).forEach(([key, v]) => $(v.el).classList.toggle("hidden", key !== name));
  document.querySelectorAll("#viewTabs button").forEach((b) => b.classList.toggle("active", b.dataset.view === name));
  $("roleHint").textContent = VIEWS[name].hint;
  if (name !== "organiser") stopCamera();
  refreshView();
}

function refreshView() {
  if (state.view === "attendee") return Promise.all([loadEvents(), loadTickets()]);
  if (state.view === "organiser") return loadOrganiserStats();
  if (state.view === "admin") return Promise.all([loadAdmin(), loadUsers()]);
}

async function startApp() {
  // Always re-read the account: the admin may have changed this user's role since the last visit.
  const data = await api("/auth/me");
  state.user = data.user;
  $("authView").classList.add("hidden");
  $("appView").classList.remove("hidden");
  $("logoutBtn").classList.remove("hidden");
  renderHeader();

  const views = VIEWS_FOR_ROLE[state.user.role] || ["attendee"];
  $("viewTabs").innerHTML = views.map((v) => `<button type="button" data-view="${v}">${VIEWS[v].label}</button>`).join("");
  $("viewTabs").classList.toggle("hidden", views.length < 2);
  $("viewTabs").querySelectorAll("button").forEach((b) => b.addEventListener("click", () => showView(b.dataset.view)));
  showView(views[0]);
}

// ---------- Events ----------
let searchTimer;
$("eventSearch").addEventListener("input", () => {
  clearTimeout(searchTimer);
  searchTimer = setTimeout(loadEvents, 250);
});

async function loadEvents() {
  try {
    const q = encodeURIComponent($("eventSearch").value.trim());
    const data = await api(`/events?q=${q}`);
    state.events = data.events;
    renderEvents();
    updateCheckout();
  } catch (err) {
    $("eventsContainer").innerHTML = `<p class="muted">Could not load events: ${escapeHtml(err.message)}</p>`;
  }
}

function renderEvents() {
  if (!state.events.length) {
    $("eventsContainer").innerHTML = `<p class="muted">No events match your search.</p>`;
    return;
  }
  $("eventsContainer").innerHTML = state.events
    .map((ev) => {
      const left = ev.limit - ev.sold;
      const pct = Math.round((ev.sold / ev.limit) * 100);
      const selected = ev.id === state.selectedEventId ? " selected" : "";
      const tag = left <= 0 ? "Sold out" : left <= Math.max(3, ev.limit * 0.1) ? `Only ${left} left!` : "";
      return `
        <div class="event-card${selected}">
          <div class="flex-between tight">
            <h3>${escapeHtml(ev.title)}</h3>
            <span class="chip">${escapeHtml(ev.type)}</span>
          </div>
          <p class="muted">📍 ${escapeHtml(ev.venue)} · 🗓 ${escapeHtml(fmtDate(ev.startsAt))}</p>
          ${ev.description ? `<p class="small">${escapeHtml(ev.description)}</p>` : ""}
          <p><strong>${pkr(ev.price)}</strong> · Seats left: <strong>${left}/${ev.limit}</strong>
            ${tag ? `<span class="hot">${tag}</span>` : ""}</p>
          <div class="seat-bar" title="${pct}% sold"><span style="width:${pct}%"></span></div>
          <button class="btn-cyan" type="button" data-book="${ev.id}" ${left <= 0 ? "disabled" : ""}>
            ${left > 0 ? "Book Ticket" : "Sold Out"}
          </button>
        </div>`;
    })
    .join("");
}

$("eventsContainer").addEventListener("click", (e) => {
  const btn = e.target.closest("[data-book]");
  if (!btn) return;
  state.selectedEventId = Number(btn.dataset.book);
  renderEvents();
  updateCheckout();
  $("checkoutCard").scrollIntoView({ behavior: "smooth", block: "start" });
  $("ticketQty").focus({ preventScroll: true });
});

// ---------- Checkout ----------
function selectedEvent() {
  return state.events.find((e) => e.id === state.selectedEventId);
}

function updateCheckout() {
  const ev = selectedEvent();
  const qty = Math.min(5, Math.max(1, Number($("ticketQty").value) || 1));
  $("checkoutSummary").value = ev ? `${ev.title} (${ev.type}) — ${pkr(ev.price)} each` : "";
  $("orderTotal").textContent = pkr(ev ? ev.price * qty : 0);
}
$("ticketQty").addEventListener("input", updateCheckout);
document.querySelectorAll(".qty-btn").forEach((b) =>
  b.addEventListener("click", () => {
    $("ticketQty").value = Math.min(5, Math.max(1, (Number($("ticketQty").value) || 1) + Number(b.dataset.step)));
    updateCheckout();
  })
);

$("payBtn").addEventListener("click", () =>
  busy($("payBtn"), async () => {
    if (!selectedEvent()) throw new Error("Please choose an event first (click 'Book Ticket').");
    $("payBtn").textContent = "Processing payment…";
    const data = await api("/orders", {
      method: "POST",
      body: { eventId: state.selectedEventId, qty: Number($("ticketQty").value), cardNumber: $("cardNumber").value },
    });
    toast(`Payment approved! ${data.tickets.length} ticket(s) · ${pkr(data.total)}`, "success");
    await Promise.all([loadEvents(), loadTickets(data.tickets[0].id)]);
  })
);

// ---------- My tickets & live QR ----------
async function loadTickets(selectId) {
  const data = await api("/tickets/mine");
  state.tickets = data.tickets;
  const prev = selectId || $("myTicketsSelect").value;
  $("myTicketsSelect").innerHTML = state.tickets.length
    ? state.tickets
        .map((t) => `<option value="${escapeHtml(t.id)}">${escapeHtml(t.id)} — ${escapeHtml(t.eventTitle)} (${t.status})</option>`)
        .join("")
    : `<option value="">No tickets yet</option>`;
  if (state.tickets.some((t) => t.id === prev)) $("myTicketsSelect").value = prev;
  await renderTicketDetails();
}

function currentTicket() {
  return state.tickets.find((t) => t.id === $("myTicketsSelect").value);
}

async function renderTicketDetails() {
  const t = currentTicket();
  const badge = $("tktStatusBadge");
  $("qrCodeBox").innerHTML = "";
  state.liveQrToken = "";
  state.qrExpiresAt = 0;

  if (!t) {
    $("tktEventTitle").textContent = "No ticket yet";
    $("tktTypeOwner").textContent = "Book a ticket to see your live QR";
    badge.textContent = "STATUS: --";
    badge.className = "badge";
    return;
  }
  $("tktEventTitle").textContent = `${t.eventTitle} (${t.id})`;
  $("tktTypeOwner").textContent = `${t.type} · ${t.owner} · ${fmtDate(t.startsAt)}`;
  badge.textContent = `STATUS: ${t.status.toUpperCase()}`;
  badge.className = `badge badge-${t.status}`;
  $("refundBtn").disabled = t.status !== "valid";

  if (t.status !== "valid") {
    $("qrCodeBox").innerHTML = `<div class="qr-void">${t.status === "used" ? "✔ CHECKED IN" : "REFUNDED"}</div>`;
    return;
  }
  try {
    const qr = await api(`/tickets/${encodeURIComponent(t.id)}/qr`);
    if (currentTicket()?.id !== t.id) return; // user switched ticket meanwhile
    if (!qr.token) return loadTickets(); // status changed (e.g. just scanned)
    state.liveQrToken = qr.token;
    state.qrSlotSeconds = qr.slotSeconds;
    state.qrExpiresAt = Date.now() + qr.secondsLeft * 1000;
    $("qrCodeBox").innerHTML = "";
    new QRCode($("qrCodeBox"), { text: qr.token, width: 125, height: 125, correctLevel: QRCode.CorrectLevel.M });
  } catch (err) {
    toast(err.message, "error");
  }
}
$("myTicketsSelect").addEventListener("change", renderTicketDetails);

// Countdown + auto refresh when the 30s slot ends.
setInterval(() => {
  if (!state.qrExpiresAt) {
    $("qrTimer").textContent = "";
    $("qrTimerBar").style.width = "0%";
    return;
  }
  const left = Math.max(0, Math.ceil((state.qrExpiresAt - Date.now()) / 1000));
  $("qrTimer").textContent = `QR refreshes in ${left}s`;
  $("qrTimerBar").style.width = `${(left / state.qrSlotSeconds) * 100}%`;
  if (left === 0 && state.view === "attendee" && !document.hidden) {
    state.qrExpiresAt = 0;
    renderTicketDetails();
  }
}, 1000);

$("copyTokenBtn").addEventListener("click", async () => {
  if (!state.liveQrToken) return toast("Select a valid ticket first.", "error");
  try {
    await navigator.clipboard.writeText(state.liveQrToken);
    toast("Live QR code copied. Paste it into the organiser's gate scanner.", "success");
  } catch {
    prompt("Copy this QR code:", state.liveQrToken);
  }
});

$("printPdfBtn").addEventListener("click", () => {
  if (!currentTicket()) return toast("Book a ticket first.", "error");
  window.print();
});

$("refundBtn").addEventListener("click", () => {
  const t = currentTicket();
  if (!t) return;
  if (!confirm(`Refund ${t.id} for ${pkr(t.price)}? This cannot be undone.`)) return;
  busy($("refundBtn"), async () => {
    const data = await api(`/tickets/${encodeURIComponent(t.id)}/refund`, { method: "POST" });
    toast(`Refunded ${pkr(data.refunded)} to your sandbox card.`, "success");
    await Promise.all([loadEvents(), loadTickets()]);
  });
});

// ---------- Gate scanner ----------
async function verifyToken(raw) {
  const box = $("scanResultBox");
  if (!raw) return toast("Paste or scan a QR code first.", "error");
  try {
    const result = await api("/scan", { method: "POST", body: { token: raw } });
    box.textContent = result.reason;
    box.className = `scan-result ${result.ok ? "scan-ok" : "scan-bad"}`;
    if (navigator.vibrate) navigator.vibrate(result.ok ? 80 : [60, 60, 60]);
    $("scannerInput").value = "";
    loadOrganiserStats();
  } catch (err) {
    box.textContent = err.message;
    box.className = "scan-result scan-bad";
  }
}
$("verifyScanBtn").addEventListener("click", () => busy($("verifyScanBtn"), () => verifyToken($("scannerInput").value.trim())));
$("scannerInput").addEventListener("keydown", (e) => {
  if (e.key === "Enter") $("verifyScanBtn").click();
});

// Camera scanning (phone at the gate) using html5-qrcode.
let lastCameraToken = "";
async function startCamera() {
  if (!window.Html5Qrcode) return toast("Camera scanner failed to load.", "error");
  $("cameraReader").classList.remove("hidden");
  state.scanner = new Html5Qrcode("cameraReader");
  try {
    await state.scanner.start({ facingMode: "environment" }, { fps: 10, qrbox: 220 }, (text) => {
      if (text === lastCameraToken) return; // avoid double-submitting the same frame
      lastCameraToken = text;
      verifyToken(text);
    });
    $("cameraBtn").textContent = "■ Stop camera";
  } catch (err) {
    toast(`Camera unavailable: ${err.message || err}`, "error");
    stopCamera();
  }
}
function stopCamera() {
  if (state.scanner) {
    state.scanner.stop().catch(() => {}).finally(() => state.scanner?.clear());
    state.scanner = null;
  }
  lastCameraToken = "";
  $("cameraReader").classList.add("hidden");
  $("cameraBtn").textContent = "📷 Use camera";
}
$("cameraBtn").addEventListener("click", () => (state.scanner ? stopCamera() : startCamera()));

// ---------- Organiser ----------
$("createEventForm").addEventListener("submit", (e) => {
  e.preventDefault();
  const btn = $("createEventForm").querySelector("button[type=submit]");
  busy(btn, async () => {
    const date = $("newEventDate").value;
    await api("/events", {
      method: "POST",
      body: {
        title: $("newEventTitle").value,
        venue: $("newEventVenue").value,
        description: $("newEventDesc").value,
        type: $("newTicketType").value,
        price: Number($("newTicketPrice").value),
        limit: Number($("newTicketLimit").value),
        startsAt: date ? new Date(date).toISOString() : null,
      },
    });
    toast("Event published! 🎉", "success");
    ["newEventTitle", "newEventVenue", "newEventDesc", "newEventDate"].forEach((id) => ($(id).value = ""));
    loadOrganiserStats();
  });
});

async function loadOrganiserStats() {
  try {
    const { totals, events } = await api("/stats/organiser");
    $("orgSold").textContent = totals.sold;
    $("orgRevenue").textContent = totals.revenue.toLocaleString();
    $("orgRefunds").textContent = totals.refunds;
    $("orgCheckins").textContent = totals.checkins;
    $("crowdCount").textContent = totals.checkins;
    $("orgEventsTable").innerHTML = events.length
      ? events
          .map(
            (e) => `<tr><td>${escapeHtml(e.title)}</td><td>${e.soldCount}/${e.limit}</td>
                    <td>${e.revenue.toLocaleString()}</td><td>${e.checkins}</td></tr>`
          )
          .join("")
      : `<tr><td colspan="4" class="muted">You have not published any events yet.</td></tr>`;
  } catch (err) {
    toast(err.message, "error");
  }
}

// ---------- Admin ----------
async function loadAdmin() {
  try {
    const { counts, logs } = await api("/admin/overview");
    $("admUsers").textContent = counts.users;
    $("admEvents").textContent = counts.events;
    $("admTickets").textContent = counts.tickets;
    $("admFraud").textContent = counts.fraudAttempts;
    $("pendingBadge").textContent = counts.pendingOrganisers ? `${counts.pendingOrganisers} waiting for approval` : "";
    $("pendingBadge").classList.toggle("hidden", !counts.pendingOrganisers);
    $("adminLogsList").innerHTML = logs
      .map((l) => `<div class="log-item"><span class="muted small">${escapeHtml(new Date(l.createdAt).toLocaleString())}</span><br>${escapeHtml(l.message)}</div>`)
      .join("");
  } catch (err) {
    toast(err.message, "error");
  }
}

// ---------- Admin: users ----------
let userSearchTimer;
$("userSearch").addEventListener("input", () => {
  clearTimeout(userSearchTimer);
  userSearchTimer = setTimeout(loadUsers, 250);
});

async function loadUsers() {
  try {
    const { users } = await api(`/admin/users?q=${encodeURIComponent($("userSearch").value.trim())}`);
    $("usersTable").innerHTML = users.length
      ? users
          .map((u) => {
            const self = u.id === state.user.id;
            const options = ["attendee", "organiser", "admin"]
              .map((r) => `<option value="${r}" ${r === u.role ? "selected" : ""}>${r}</option>`)
              .join("");
            return `<tr>
              <td>${escapeHtml(u.name)}<br><span class="muted small">${escapeHtml(u.email)}</span>
                ${u.organiserRequested ? `<br><span class="pending-tag">Wants to be an organiser</span>` : ""}
                ${u.locked ? `<br><span class="pending-tag">🔒 Locked (too many wrong passwords)</span>` : ""}</td>
              <td>${u.tickets}</td>
              <td><select class="role-select" data-user="${u.id}" ${self ? "disabled title='You cannot change your own role'" : ""}>${options}</select></td>
              <td class="row-actions">
                ${u.organiserRequested ? `<button class="btn-neon" type="button" data-approve="${u.id}">Approve</button>` : ""}
                ${u.locked ? `<button class="btn-cyan" type="button" data-unlock="${u.id}">Unlock</button>` : ""}
                ${self ? "" : `<button class="btn-ghost" type="button" data-reset="${u.id}" data-name="${escapeHtml(u.name)}">Reset password</button>`}
              </td>
            </tr>`;
          })
          .join("")
      : `<tr><td colspan="4" class="muted">No users found.</td></tr>`;
  } catch (err) {
    toast(err.message, "error");
  }
}

async function setRole(userId, role) {
  const { user } = await api(`/admin/users/${userId}`, { method: "PATCH", body: { role } });
  toast(`${user.name} is now an ${user.role}.`, "success");
  await Promise.all([loadUsers(), loadAdmin()]);
}

$("usersTable").addEventListener("change", (e) => {
  const sel = e.target.closest("[data-user]");
  if (!sel) return;
  const role = sel.value;
  if (role === "admin" && !confirm("Give this user full admin access?")) {
    loadUsers();
    return;
  }
  setRole(sel.dataset.user, role).catch((err) => {
    toast(err.message, "error");
    loadUsers();
  });
});

$("usersTable").addEventListener("click", (e) => {
  const approve = e.target.closest("[data-approve]");
  if (approve) return busy(approve, () => setRole(approve.dataset.approve, "organiser"));

  const unlock = e.target.closest("[data-unlock]");
  if (unlock)
    return busy(unlock, async () => {
      const { user } = await api(`/admin/users/${unlock.dataset.unlock}/unlock`, { method: "POST" });
      toast(`${user.name} can log in again.`, "success");
      await loadUsers();
    });

  const reset = e.target.closest("[data-reset]");
  if (reset) {
    const pw = prompt(`New password for ${reset.dataset.name} (min 8 characters). Tell them the new password yourself.`);
    if (pw === null) return;
    busy(reset, async () => {
      const { user } = await api(`/admin/users/${reset.dataset.reset}/reset-password`, { method: "POST", body: { newPassword: pw } });
      toast(`Password for ${user.name} changed and account unlocked.`, "success");
      await loadUsers();
    });
  }
});

// Keep dashboards fresh while open (live crowd count / new fraud attempts).
setInterval(() => {
  if (document.hidden || !state.user) return;
  if (state.view === "organiser") loadOrganiserStats();
  if (state.view === "admin") loadAdmin();
}, 10000);

// ---------- Init ----------
// If the server is misconfigured (database / secrets), say so plainly instead of failing every login.
async function checkSetup() {
  const banner = $("setupBanner");
  try {
    const res = await fetch("/api/health");
    const data = await res.json().catch(() => null);
    if (!data) throw new Error(`The server answered with status ${res.status} instead of the app's API.`);
    if (data.ok) return banner.classList.add("hidden");
    banner.innerHTML = `<strong>The site can't log anyone in yet — server setup problem:</strong><br>${escapeHtml(data.problem)}.<br><br><strong>How to fix:</strong> ${escapeHtml(data.fix)}`;
  } catch (err) {
    banner.innerHTML = `<strong>Can't reach the PulsePass server.</strong><br>${escapeHtml(err.message)}<br>Open the site from its Vercel link (not GitHub Pages).`;
  }
  banner.classList.remove("hidden");
}
checkSetup();

(async function init() {
  if (state.token) {
    try {
      await startApp();
      return;
    } catch {
      logout();
    }
  }
  $("authView").classList.remove("hidden");
})();
