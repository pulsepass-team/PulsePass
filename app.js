let currentUser = "Dua e zainab";
let selectedEventId = null;
let liveQrToken = "";
let refundCount = 0;

const events = [
  { id: 1, title: "Cyberpunk Music Fest", venue: "Main Auditorium", type: "VIP", price: 1500, limit: 30, sold: 2 },
  { id: 2, title: "AI & Web Hackathon", venue: "Seminar Hall", type: "General", price: 800, limit: 50, sold: 5 },
];

const tickets = [
  { id: "TKT-1001", eventId: 1, eventTitle: "Cyberpunk Music Fest", type: "VIP", price: 1500, owner: "Dua e zainab", status: "valid" },
];

const fraudLogs = [
  "System initialized. Monitoring duplicate and expired QR scans.",
];

// Elements
const roleSelect = document.getElementById("roleSelect");
const attendeeView = document.getElementById("attendeeView");
const organiserView = document.getElementById("organiserView");
const adminView = document.getElementById("adminView");
const welcomeTitle = document.getElementById("welcomeTitle");
const eventsContainer = document.getElementById("eventsContainer");
const checkoutSummary = document.getElementById("checkoutSummary");
const ticketQtyInput = document.getElementById("ticketQty");
const payBtn = document.getElementById("payBtn");
const checkoutMsg = document.getElementById("checkoutMsg");
const myTicketsSelect = document.getElementById("myTicketsSelect");
const qrCodeBox = document.getElementById("qrCodeBox");
const tktEventTitle = document.getElementById("tktEventTitle");
const tktTypeOwner = document.getElementById("tktTypeOwner");
const tktStatusBadge = document.getElementById("tktStatusBadge");
const qrTimer = document.getElementById("qrTimer");
const scannerInput = document.getElementById("scannerInput");
const verifyScanBtn = document.getElementById("verifyScanBtn");
const scanResultBox = document.getElementById("scanResultBox");
const crowdCountEl = document.getElementById("crowdCount");

function getSlot() {
  return Math.floor(Date.now() / 1000 / 30);
}

// Role Switching
roleSelect.addEventListener("change", () => {
  const role = roleSelect.value;
  attendeeView.classList.toggle("hidden", role !== "attendee");
  organiserView.classList.toggle("hidden", role !== "organiser");
  adminView.classList.toggle("hidden", role !== "admin");
  welcomeTitle.textContent = `Welcome, ${currentUser} (${role.toUpperCase()})`;
  updateDashboards();
});

document.getElementById("saveUserBtn").addEventListener("click", () => {
  const val = document.getElementById("userNameInput").value.trim();
  if (val) {
    currentUser = val;
    welcomeTitle.textContent = `Welcome, ${currentUser} (${roleSelect.value.toUpperCase()})`;
    renderTicketDetails();
  }
});

// Render Events
function renderEvents() {
  eventsContainer.innerHTML = events
    .map((ev) => {
      const left = ev.limit - ev.sold;
      return `
        <div class="event-card">
          <h3>${ev.title}</h3>
          <p class="muted">${ev.venue} · ${ev.type}</p>
          <p><strong>PKR ${ev.price}</strong> · Seats Left: <strong>${left}/${ev.limit}</strong></p>
          <button class="btn-cyan" type="button" onclick="selectEventForCheckout(${ev.id})" ${left <= 0 ? "disabled" : ""}>
            ${left > 0 ? "Book Ticket" : "Sold Out"}
          </button>
        </div>
      `;
    })
    .join("");
}

window.selectEventForCheckout = function (eventId) {
  const ev = events.find((e) => e.id === eventId);
  if (!ev) return;
  selectedEventId = ev.id;
  checkoutSummary.value = `${ev.title} (${ev.type}) — PKR ${ev.price}`;
  checkoutMsg.textContent = "Ready for sandbox payment.";
};

// Sandbox Checkout
payBtn.addEventListener("click", () => {
  const ev = events.find((e) => e.id === selectedEventId);
  const qty = Number(ticketQtyInput.value);

  if (!ev) {
    checkoutMsg.textContent = "Please select an event first.";
    return;
  }
  if (qty < 1 || ev.sold + qty > ev.limit) {
    checkoutMsg.textContent = "Cannot oversell: not enough seats available.";
    return;
  }

  ev.sold += qty;
  for (let i = 0; i < qty; i++) {
    const newId = `TKT-${1000 + tickets.length + 1}`;
    tickets.push({
      id: newId,
      eventId: ev.id,
      eventTitle: ev.title,
      type: ev.type,
      price: ev.price,
      owner: currentUser,
      status: "valid",
    });
  }

  checkoutMsg.textContent = `Sandbox payment approved! ${qty} ticket(s) created.`;
  renderEvents();
  populateTicketDropdown();
  updateDashboards();
});

// Tickets & Moving 30s QR
function populateTicketDropdown() {
  myTicketsSelect.innerHTML = tickets
    .map((t) => `<option value="${t.id}">${t.id} — ${t.eventTitle} (${t.status})</option>`)
    .join("");
  renderTicketDetails();
}

function renderTicketDetails() {
  const ticket = tickets.find((t) => t.id === myTicketsSelect.value) || tickets[0];
  if (!ticket) return;

  tktEventTitle.textContent = `${ticket.eventTitle} (${ticket.id})`;
  tktTypeOwner.textContent = `Type: ${ticket.type} · Owner: ${ticket.owner}`;
  tktStatusBadge.textContent = `STATUS: ${ticket.status.toUpperCase()}`;

  const slot = getSlot();
  liveQrToken = `${ticket.id}|${slot}|PULSE`;

  qrCodeBox.innerHTML = "";
  new QRCode(qrCodeBox, {
    text: liveQrToken,
    width: 125,
    height: 125,
  });
}

myTicketsSelect.addEventListener("change", renderTicketDetails);

setInterval(() => {
  const sec = Math.floor(Date.now() / 1000);
  const left = 30 - (sec % 30);
  qrTimer.textContent = `QR refreshes in ${left}s`;
  if (left === 30) {
    renderTicketDetails();
  }
}, 1000);

// Copy Token, Print PDF, Refund
document.getElementById("copyToScannerBtn").addEventListener("click", () => {
  scannerInput.value = liveQrToken;
  scanResultBox.textContent = "Live QR token copied to gate scanner.";
});

document.getElementById("printPdfBtn").addEventListener("click", () => {
  window.print();
});

document.getElementById("refundBtn").addEventListener("click", () => {
  const ticket = tickets.find((t) => t.id === myTicketsSelect.value);
  if (!ticket || ticket.status !== "valid") {
    scanResultBox.textContent = "Only valid unused tickets can be refunded.";
    return;
  }
  ticket.status = "refunded";
  const ev = events.find((e) => e.id === ticket.eventId);
  if (ev && ev.sold > 0) ev.sold -= 1;
  refundCount += 1;

  renderEvents();
  populateTicketDropdown();
  updateDashboards();
});

// Gate Scanner (Rejects expired & reused tickets)
verifyScanBtn.addEventListener("click", () => {
  const raw = scannerInput.value.trim();
  const [ticketId, slotStr, sig] = raw.split("|");
  const slot = Number(slotStr);
  const currentSlot = getSlot();

  if (!ticketId || sig !== "PULSE" || Number.isNaN(slot)) {
    scanResultBox.textContent = "REJECTED: Invalid QR code format.";
    fraudLogs.unshift(`Invalid QR attempt: "${raw}"`);
    updateDashboards();
    return;
  }

  if (slot !== currentSlot && slot !== currentSlot - 1) {
    scanResultBox.textContent = "REJECTED: Screenshot expired (30s slot passed).";
    fraudLogs.unshift(`Expired QR screenshot rejected for ${ticketId}`);
    updateDashboards();
    return;
  }

  const ticket = tickets.find((t) => t.id === ticketId);
  if (!ticket) {
    scanResultBox.textContent = "REJECTED: Ticket not found.";
    return;
  }

  if (ticket.status !== "valid") {
    scanResultBox.textContent = `REJECTED: Ticket ${ticket.id} is already ${ticket.status.toUpperCase()}!`;
    fraudLogs.unshift(`Duplicate/invalid entry blocked for ${ticket.id} (${ticket.status})`);
    updateDashboards();
    return;
  }

  ticket.status = "used";
  scanResultBox.textContent = `VALID: Entry granted to ${ticket.owner} (${ticket.id})!`;
  populateTicketDropdown();
  updateDashboards();
});

// Organiser Create Event
document.getElementById("createEventBtn").addEventListener("click", () => {
  const title = document.getElementById("newEventTitle").value.trim();
  const venue = document.getElementById("newEventVenue").value.trim();
  const type = document.getElementById("newTicketType").value.trim() || "General";
  const price = Number(document.getElementById("newTicketPrice").value) || 1000;
  const limit = Number(document.getElementById("newTicketLimit").value) || 20;

  if (!title || !venue) return;

  events.push({
    id: events.length + 1,
    title,
    venue,
    type,
    price,
    limit,
    sold: 0,
  });

  document.getElementById("newEventTitle").value = "";
  document.getElementById("newEventVenue").value = "";
  renderEvents();
});

// Dashboards
function updateDashboards() {
  const validOrUsed = tickets.filter((t) => t.status !== "refunded");
  const usedCount = tickets.filter((t) => t.status === "used").length;
  const revenue = validOrUsed.reduce((sum, t) => sum + t.price, 0);

  crowdCountEl.textContent = String(usedCount);
  document.getElementById("orgSold").textContent = String(validOrUsed.length);
  document.getElementById("orgRevenue").textContent = String(revenue);
  document.getElementById("orgRefunds").textContent = String(refundCount);
  document.getElementById("orgCheckins").textContent = String(usedCount);

  document.getElementById("adminLogsList").innerHTML = fraudLogs
    .map((log) => `<div class="log-item">${log}</div>`)
    .join("");
}

// Init
renderEvents();
populateTicketDropdown();
updateDashboards();