/**
 * Batticaloa Municipal Council — Venue Reservations Dashboard
 *
 * Backed by the real `staff` database via staff_backend/api/reservations_*.php
 * (kiosk/mcweb Reservation.html post into the same table).
 *
 * Workflow: Pending → (staff Approves or Rejects) → Approved → (staff
 * Confirms) → Confirmed. Confirmed bookings can still be Cancelled if
 * something changes venue-side. Every transition opens WhatsApp with a
 * status-appropriate message to the applicant's phone.
 */

const API_BASE = '../../../staff_backend/api/';

// ── API helpers ─────────────────────────────────────────────────────────────
async function apiRequest(path, options = {}) {
    const response = await fetch(API_BASE + path, { credentials: 'same-origin', ...options });
    if (response.status === 401) {
        clearSession();
        window.location.href = '../../index.html';
        return new Promise(() => {});
    }
    const result = await response.json().catch(() => null);
    if (!response.ok || !result || !result.ok) throw new Error((result && result.message) || `HTTP ${response.status}`);
    return result.data;
}
function apiGet(path) { return apiRequest(path); }
function apiPost(path, body) {
    return apiRequest(path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body || {}) });
}

// The header's "who's logged in" pill — getSession()/initials() come from
// ../../assets/session.js. This used to be a hardcoded "S. Kumar · Admin"
// placeholder in the HTML that never reflected who was actually signed in.
function renderAdminChip() {
    const session = getSession();
    if (!session || !session.username) return;
    document.getElementById('adminChipAvatar').textContent = initials(session.username);
    document.getElementById('adminChipLabel').textContent = `${session.username} · ${session.role || 'Staff'}`;
}

// Matches the public booking form exactly, including its "Community Center"
// key displaying as "Promotion" — kept as-is for fidelity with that page.
const VENUES = [
    { key: 'Town Hall', name: 'Town Hall' },
    { key: 'Pattalipuram Ground', name: 'Pattalipuram Ground' },
    { key: 'Weber Ground', name: 'Weber Ground' },
    { key: 'Indoor Stadium', name: 'Indoor Stadium' },
    { key: 'Swimming Pool', name: 'Swimming Pool' },
    { key: 'Other Ground', name: 'Other Ground' },
    { key: 'Other Hall', name: 'Other Hall (Boundary Road Hall)' },
    { key: 'Community Center', name: 'Promotion' },
];
const REJECT_REASONS = ['Date conflict with another booking', 'Incomplete documentation', 'Venue under maintenance', 'Event type not permitted per MC Ordinance', 'Capacity exceeds venue limit'];

function daysFromToday(offset) { const d = new Date(); d.setDate(d.getDate() + offset); d.setHours(0, 0, 0, 0); return d; }
function dateKey(d) { return d.toISOString().slice(0, 10); }

/* ---------------------------------------------------------------
   Server-backed cache
   --------------------------------------------------------------- */
let RESERVATIONS = [];
async function refreshReservations() {
    const rows = await apiGet('reservations_list.php');
    RESERVATIONS = rows.map((r) => ({ ...r, eventDate: new Date(r.eventDate), date: new Date(r.date) }));
}
let ACTIVITY = [];

const state = { month: 'all', status: 'all', venue: 'all', search: '', page: 1, pageSize: 10 };
let charts = {};
let activeRef = null;

function updateDateTime() {
    const now = new Date();
    const opts = { weekday: 'short', year: 'numeric', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Colombo' };
    document.getElementById('datetime').textContent = now.toLocaleString('en-GB', opts);
}

function showToast(message, type = 'info') {
    const container = document.getElementById('toastContainer');
    const toast = document.createElement('div');
    toast.className = `toast ${type}`;
    const icon = type === 'success' ? 'fa-check-circle' : 'fa-info-circle';
    toast.innerHTML = `<i class="fas ${icon}"></i> ${message}`;
    container.appendChild(toast);
    setTimeout(() => {
        toast.style.animation = 'toastOut 0.3s ease-in forwards';
        setTimeout(() => toast.remove(), 300);
    }, 3200);
}

function monthKey(d) { return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`; }
function monthLabel(d) { return d.toLocaleDateString('en-GB', { month: 'short', year: 'numeric' }); }
function statusLabel(s) { return { pending: 'Pending', approved: 'Approved', confirmed: 'Confirmed', rejected: 'Rejected', cancelled: 'Cancelled' }[s]; }

function populateFilters() {
    const months = Array.from(new Set(RESERVATIONS.map((r) => monthKey(r.date)))).sort().reverse();
    document.getElementById('f-month').innerHTML = '<option value="all">All Time</option>' +
        months.map((m) => {
            const sample = RESERVATIONS.find((r) => monthKey(r.date) === m);
            return `<option value="${m}">${monthLabel(sample.date)}</option>`;
        }).join('');

    document.getElementById('f-venue').innerHTML = '<option value="all">All Venues</option>' +
        VENUES.map((v) => `<option value="${v.key}">${v.name}</option>`).join('');
}

function getFiltered() {
    return RESERVATIONS.filter((r) => {
        if (state.month !== 'all' && monthKey(r.date) !== state.month) return false;
        if (state.status !== 'all' && r.status !== state.status) return false;
        if (state.venue !== 'all' && r.venueKey !== state.venue) return false;
        if (state.search) {
            const q = state.search.toLowerCase();
            if (!(r.ref || '').toLowerCase().includes(q) && !r.nameClub.toLowerCase().includes(q) && !r.phone.includes(q)) return false;
        }
        return true;
    });
}

function renderKpis() {
    const total = RESERVATIONS.length;
    const pending = RESERVATIONS.filter((r) => r.status === 'pending').length;
    const approved = RESERVATIONS.filter((r) => r.status === 'approved').length;
    const confirmed = RESERVATIONS.filter((r) => r.status === 'confirmed').length;
    document.getElementById('kpi-total').textContent = total;
    document.getElementById('kpi-pending').textContent = pending;
    document.getElementById('kpi-approved').textContent = approved;
    document.getElementById('kpi-confirmed').textContent = confirmed;
}

// ── Venue availability (next 7 days) ────────────────────────────────────────
function renderAvailability() {
    const table = document.getElementById('avail-table');
    const days = Array.from({ length: 7 }, (_, i) => daysFromToday(i));

    let html = '<thead><tr><th>Venue</th>' + days.map((d, i) => `<th>${i === 0 ? 'Today' : d.toLocaleDateString('en-GB', { weekday: 'short' })}<br>${d.getDate()}/${d.getMonth() + 1}</th>`).join('') + '</tr></thead><tbody>';

    VENUES.forEach((v) => {
        html += `<tr><td class="avail-venue-cell">${v.name}</td>`;
        days.forEach((d) => {
            const key = dateKey(d);
            const bookings = RESERVATIONS.filter((r) => r.venueKey === v.key && dateKey(r.eventDate) === key && (r.status === 'approved' || r.status === 'confirmed'));
            const count = bookings.length;
            const cls = count === 0 ? 'free' : count === 1 ? 'busy-1' : count === 2 ? 'busy-2' : 'busy-3';
            const title = count ? `${count} booking${count === 1 ? '' : 's'}` : 'Free';
            html += `<td><span class="avail-cell ${cls}" title="${title}" onclick="filterByVenueDate('${v.key}','${key}')">${count || ''}</span></td>`;
        });
        html += '</tr>';
    });
    html += '</tbody>';
    table.innerHTML = html;
}
function filterByVenueDate(venueKey) {
    state.venue = venueKey;
    document.getElementById('f-venue').value = venueKey;
    state.page = 1;
    renderTable();
    document.querySelector('.table-card').scrollIntoView({ behavior: 'smooth' });
}

const CHART_COLORS = { primary: '#1a2e5a', gold: '#c9a227', success: '#2e7d4f', warning: '#e67e22', danger: '#c0392b', info: '#2980b9', purple: '#6c4fa1' };

function renderTrendChart() {
    const buckets = {};
    const now = new Date();
    for (let i = 5; i >= 0; i--) {
        const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
        buckets[monthKey(d)] = { label: monthLabel(d), submitted: 0, confirmed: 0 };
    }
    RESERVATIONS.forEach((r) => {
        const k = monthKey(r.date);
        if (buckets[k]) {
            buckets[k].submitted++;
            if (r.status === 'confirmed') buckets[k].confirmed++;
        }
    });
    const keys = Object.keys(buckets);
    if (charts.trend) charts.trend.destroy();
    charts.trend = new Chart(document.getElementById('trendChart'), {
        type: 'line',
        data: {
            labels: keys.map((k) => buckets[k].label),
            datasets: [
                { label: 'Submitted', data: keys.map((k) => buckets[k].submitted), borderColor: CHART_COLORS.primary, backgroundColor: 'rgba(26,46,90,0.08)', fill: true, tension: 0.35, pointRadius: 3 },
                { label: 'Confirmed', data: keys.map((k) => buckets[k].confirmed), borderColor: CHART_COLORS.success, backgroundColor: 'rgba(46,125,79,0.08)', fill: true, tension: 0.35, pointRadius: 3 },
            ],
        },
        options: { responsive: true, maintainAspectRatio: false, plugins: { legend: { position: 'bottom', labels: { usePointStyle: true, boxWidth: 8, font: { size: 11 } } } }, scales: { x: { grid: { display: false }, ticks: { font: { size: 11 } } }, y: { beginAtZero: true, ticks: { precision: 0, font: { size: 11 } }, grid: { color: '#eef1f6' } } } },
    });
}

function renderStatusChart() {
    const counts = { pending: 0, approved: 0, confirmed: 0, rejected: 0, cancelled: 0 };
    RESERVATIONS.forEach((r) => counts[r.status]++);
    if (charts.status) charts.status.destroy();
    charts.status = new Chart(document.getElementById('statusChart'), {
        type: 'doughnut',
        data: { labels: ['Pending', 'Approved', 'Confirmed', 'Rejected', 'Cancelled'], datasets: [{ data: [counts.pending, counts.approved, counts.confirmed, counts.rejected, counts.cancelled], backgroundColor: [CHART_COLORS.warning, CHART_COLORS.info, CHART_COLORS.success, CHART_COLORS.danger, '#8a96ab'], borderWidth: 2, borderColor: '#fff' }] },
        options: { responsive: true, maintainAspectRatio: false, cutout: '62%', plugins: { legend: { position: 'bottom', labels: { usePointStyle: true, boxWidth: 8, font: { size: 10 } } } } },
    });
}

function renderVenueChart() {
    const counts = {};
    VENUES.forEach((v) => { counts[v.name] = 0; });
    RESERVATIONS.forEach((r) => { counts[r.venueName]++; });
    const sorted = Object.entries(counts).sort((a, b) => b[1] - a[1]);
    if (charts.venue) charts.venue.destroy();
    charts.venue = new Chart(document.getElementById('venueChart'), {
        type: 'bar',
        data: { labels: sorted.map((s) => s[0]), datasets: [{ data: sorted.map((s) => s[1]), backgroundColor: CHART_COLORS.primary, borderRadius: 5, maxBarThickness: 18 }] },
        options: { indexAxis: 'y', responsive: true, maintainAspectRatio: false, plugins: { legend: { display: false } }, scales: { x: { beginAtZero: true, ticks: { precision: 0, font: { size: 9 } }, grid: { color: '#eef1f6' } }, y: { ticks: { font: { size: 9 } }, grid: { display: false } } } },
    });
}

function renderTypeChart() {
    const fullDay = RESERVATIONS.filter((r) => r.fullDay).length;
    const slot = RESERVATIONS.length - fullDay;
    if (charts.type) charts.type.destroy();
    charts.type = new Chart(document.getElementById('typeChart'), {
        type: 'doughnut',
        data: { labels: ['Full Day', 'Time Slot'], datasets: [{ data: [fullDay, slot], backgroundColor: [CHART_COLORS.gold, CHART_COLORS.info], borderWidth: 2, borderColor: '#fff' }] },
        options: { responsive: true, maintainAspectRatio: false, cutout: '62%', plugins: { legend: { position: 'bottom', labels: { usePointStyle: true, boxWidth: 8, font: { size: 11 } } } } },
    });
}

function renderRejectionChart() {
    const counts = {};
    REJECT_REASONS.forEach((r) => { counts[r] = 0; });
    RESERVATIONS.forEach((r) => { if (r.rejectReason) counts[r.rejectReason] = (counts[r.rejectReason] || 0) + 1; });
    const sorted = Object.entries(counts).sort((a, b) => b[1] - a[1]);
    if (charts.rejection) charts.rejection.destroy();
    charts.rejection = new Chart(document.getElementById('rejectionChart'), {
        type: 'bar',
        data: { labels: sorted.map((s) => s[0]), datasets: [{ data: sorted.map((s) => s[1]), backgroundColor: CHART_COLORS.danger, borderRadius: 5, maxBarThickness: 18 }] },
        options: { indexAxis: 'y', responsive: true, maintainAspectRatio: false, plugins: { legend: { display: false } }, scales: { x: { beginAtZero: true, ticks: { precision: 0, font: { size: 9 } }, grid: { color: '#eef1f6' } }, y: { ticks: { font: { size: 8 } }, grid: { display: false } } } },
    });
}

function renderAllCharts() {
    if (typeof Chart === 'undefined') return; // CDN blocked/offline — rest of the dashboard still works
    renderTrendChart();
    renderStatusChart();
    renderVenueChart();
    renderTypeChart();
    renderRejectionChart();
}

function logActivity(ref, status) {
    ACTIVITY.unshift({ ref, status, time: new Date() });
    ACTIVITY = ACTIVITY.slice(0, 30);
    renderActivity();
}
function timeAgo(d) {
    const secs = Math.floor((Date.now() - d) / 1000);
    if (secs < 60) return 'just now';
    const mins = Math.floor(secs / 60);
    if (mins < 60) return `${mins}m ago`;
    const hrs = Math.floor(mins / 60);
    if (hrs < 24) return `${hrs}h ago`;
    return `${Math.floor(hrs / 24)}d ago`;
}
function renderActivity() {
    const feed = document.getElementById('activity-feed');
    if (!ACTIVITY.length) { feed.innerHTML = '<div class="activity-empty">No actions taken yet this session.</div>'; return; }
    feed.innerHTML = ACTIVITY.slice(0, 8).map((a) => `
        <div class="activity-row">
            <span class="activity-dot st-${a.status}"></span>
            <span class="a-ref">${a.ref}</span>
            <span class="a-text">marked <strong>${statusLabel(a.status)}</strong></span>
            <span class="a-time">${timeAgo(a.time)}</span>
        </div>
    `).join('');
}

function renderTable() {
    const filtered = getFiltered();
    const totalPages = Math.max(1, Math.ceil(filtered.length / state.pageSize));
    state.page = Math.min(state.page, totalPages);
    const startIdx = (state.page - 1) * state.pageSize;
    const pageItems = filtered.slice(startIdx, startIdx + state.pageSize);

    document.getElementById('table-count').textContent = `${filtered.length} record${filtered.length === 1 ? '' : 's'}`;

    const tbody = document.getElementById('table-body');
    if (!pageItems.length) {
        tbody.innerHTML = `<tr><td colspan="6" style="text-align:center;padding:40px;color:var(--text-light);">No reservations match these filters.</td></tr>`;
    } else {
        tbody.innerHTML = pageItems.map((r) => {
            let actionButtons = '';
            if (r.status === 'pending') {
                actionButtons += `<button class="icon-btn approve" title="Approve" onclick="approveReservation('${r.ref}')"><i class="fas fa-check"></i></button>`;
                actionButtons += `<button class="icon-btn reject" title="Reject" onclick="openReject('${r.ref}')"><i class="fas fa-ban"></i></button>`;
            } else if (r.status === 'approved') {
                actionButtons += `<button class="icon-btn confirm" title="Confirm booking" onclick="confirmReservation('${r.ref}')"><i class="fas fa-circle-check"></i></button>`;
                actionButtons += `<button class="icon-btn reject" title="Reject" onclick="openReject('${r.ref}')"><i class="fas fa-ban"></i></button>`;
            } else if (r.status === 'confirmed') {
                actionButtons += `<button class="icon-btn print" title="Print confirmation slip" onclick="printSlip('${r.ref}')"><i class="fas fa-print"></i></button>`;
                actionButtons += `<button class="icon-btn cancel" title="Cancel booking" onclick="openCancel('${r.ref}')"><i class="fas fa-calendar-xmark"></i></button>`;
            }
            actionButtons += `<button class="icon-btn whatsapp" title="Send WhatsApp update" onclick="sendWhatsApp('${r.ref}')"><i class="fab fa-whatsapp"></i></button>`;
            actionButtons += `<button class="icon-btn view" title="View details" onclick="openView('${r.ref}')"><i class="fas fa-eye"></i></button>`;

            return `
            <tr>
                <td class="ref-cell">${r.ref}<br><span style="font-weight:400;color:var(--text-light);font-size:0.72rem;">Filed ${r.date.toLocaleDateString('en-GB', { day: '2-digit', month: 'short' })}</span></td>
                <td class="cat-cell">${r.nameClub}<small>${r.phone}</small></td>
                <td>${r.venueName}</td>
                <td class="cat-cell">${r.eventDate.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' })}<small>${r.time}</small></td>
                <td><span class="badge st-${r.status}">${statusLabel(r.status)}</span></td>
                <td><div class="action-cell">${actionButtons}</div></td>
            </tr>
        `;
        }).join('');
    }

    document.getElementById('page-info').textContent = filtered.length
        ? `Showing ${startIdx + 1}-${Math.min(startIdx + state.pageSize, filtered.length)} of ${filtered.length}`
        : 'Showing 0-0 of 0';

    const pageBtns = document.getElementById('page-btns');
    let btns = `<button ${state.page === 1 ? 'disabled' : ''} onclick="gotoPage(${state.page - 1})"><i class="fas fa-chevron-left"></i></button>`;
    for (let p = 1; p <= totalPages; p++) {
        if (p === 1 || p === totalPages || Math.abs(p - state.page) <= 1) {
            btns += `<button class="${p === state.page ? 'active' : ''}" onclick="gotoPage(${p})">${p}</button>`;
        } else if (Math.abs(p - state.page) === 2) {
            btns += `<button disabled>&hellip;</button>`;
        }
    }
    btns += `<button ${state.page === totalPages ? 'disabled' : ''} onclick="gotoPage(${state.page + 1})"><i class="fas fa-chevron-right"></i></button>`;
    pageBtns.innerHTML = btns;
}
function gotoPage(p) { state.page = p; renderTable(); }

function refreshAll() {
    renderKpis();
    renderAvailability();
    renderAllCharts();
    renderTable();
}

// ── WhatsApp ─────────────────────────────────────────────────────────────
function statusMessage(r) {
    const body = {
        pending: `we confirm receipt of your reservation request ${r.ref} for ${r.venueName} on ${r.eventDate.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' })}. It is under review.`,
        approved: `your reservation request ${r.ref} for ${r.venueName} on ${r.eventDate.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' })} (${r.time}) has been approved. Please contact the BMC office to complete confirmation.`,
        confirmed: `your reservation ${r.ref} for ${r.venueName} on ${r.eventDate.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' })} (${r.time}) is now CONFIRMED. Please bring this reference when you visit the venue.`,
        rejected: `your reservation request ${r.ref} for ${r.venueName} could not be approved. Reason: ${r.rejectReason || 'Not specified'}.${r.rejectNote ? ' ' + r.rejectNote : ''} Please contact the office for assistance.`,
        cancelled: `your confirmed reservation ${r.ref} for ${r.venueName} on ${r.eventDate.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' })} has been cancelled. ${r.cancelReason || ''} Please contact the office if you have questions.`,
    }[r.status];
    return `Hello ${r.nameClub}, this is Batticaloa Municipal Council. ${body}`;
}
function sendWhatsApp(ref) {
    const r = RESERVATIONS.find((x) => x.ref === ref);
    if (!r) return;
    const phone = '94' + r.phone.replace(/^0/, '');
    const url = `https://wa.me/${phone}?text=${encodeURIComponent(statusMessage(r))}`;
    window.open(url, '_blank');
    showToast(`WhatsApp opened for ${r.ref}`, 'success');
}

// ── Approve / Confirm / Reject / Cancel ─────────────────────────────────────
async function approveReservation(ref) {
    try {
        await apiPost('reservations_approve.php', { ref });
        await refreshReservations();
        logActivity(ref, 'approved');
        refreshAll();
        showToast(`${ref} approved — opening WhatsApp to notify applicant`, 'success');
        sendWhatsApp(ref);
    } catch (err) {
        showToast(err.message || 'Could not approve reservation.', 'info');
    }
}

async function confirmReservation(ref) {
    try {
        await apiPost('reservations_confirm.php', { ref });
        await refreshReservations();
        logActivity(ref, 'confirmed');
        refreshAll();
        showToast(`${ref} confirmed — opening WhatsApp to notify applicant`, 'success');
        sendWhatsApp(ref);
    } catch (err) {
        showToast(err.message || 'Could not confirm reservation.', 'info');
    }
}

function openReject(ref) {
    activeRef = ref;
    const r = RESERVATIONS.find((x) => x.ref === ref);
    document.getElementById('reject-ref-label').textContent = `Reference: ${r.ref} — ${r.nameClub}`;
    document.getElementById('reject-reason').value = REJECT_REASONS[0];
    document.getElementById('reject-note').value = '';
    document.getElementById('modal-reject').classList.add('active');
}
async function confirmReject() {
    const r = RESERVATIONS.find((x) => x.ref === activeRef);
    if (!r) return;
    const reasonPick = document.getElementById('reject-reason').value;
    const note = document.getElementById('reject-note').value.trim();
    // reservations.reject_reason is a single text column — fold the free-text
    // note into it rather than dropping it (there's no separate note field).
    const reason = note ? `${reasonPick} — ${note}` : reasonPick;
    try {
        await apiPost('reservations_reject.php', { ref: r.ref, reason });
        await refreshReservations();
        closeModal('modal-reject');
        logActivity(r.ref, 'rejected');
        refreshAll();
        showToast(`${r.ref} rejected — opening WhatsApp to notify applicant`, 'success');
        sendWhatsApp(r.ref);
    } catch (err) {
        showToast(err.message || 'Could not reject reservation.', 'info');
    }
}

function openCancel(ref) {
    activeRef = ref;
    const r = RESERVATIONS.find((x) => x.ref === ref);
    document.getElementById('cancel-ref-label').textContent = `Reference: ${r.ref} — ${r.nameClub}`;
    document.getElementById('cancel-note').value = '';
    document.getElementById('modal-cancel').classList.add('active');
}
async function confirmCancel() {
    const r = RESERVATIONS.find((x) => x.ref === activeRef);
    if (!r) return;
    const reason = document.getElementById('cancel-note').value.trim();
    try {
        await apiPost('reservations_cancel.php', { ref: r.ref, reason });
        await refreshReservations();
        closeModal('modal-cancel');
        logActivity(r.ref, 'cancelled');
        refreshAll();
        showToast(`${r.ref} cancelled — opening WhatsApp to notify applicant`, 'success');
        sendWhatsApp(r.ref);
    } catch (err) {
        showToast(err.message || 'Could not cancel reservation.', 'info');
    }
}

// ── View ─────────────────────────────────────────────────────────────────
function openView(ref) {
    const r = RESERVATIONS.find((x) => x.ref === ref);
    if (!r) return;
    document.getElementById('view-ref-label').textContent = `Reference: ${r.ref}`;
    document.getElementById('view-detail-grid').innerHTML = `
        <div class="detail-label">Applicant</div><div class="detail-value">${r.nameClub}</div>
        <div class="detail-label">Phone</div><div class="detail-value">${r.phone}</div>
        <div class="detail-label">NIC</div><div class="detail-value">${r.nic}</div>
        <div class="detail-label">Address</div><div class="detail-value">${r.address}</div>
        <div class="detail-label">Venue</div><div class="detail-value">${r.venueName}</div>
        <div class="detail-label">Event Date</div><div class="detail-value">${r.eventDate.toLocaleDateString('en-GB', { day: '2-digit', month: 'long', year: 'numeric' })}</div>
        <div class="detail-label">Time</div><div class="detail-value">${r.time}</div>
        <div class="detail-label">Status</div><div class="detail-value">${statusLabel(r.status)}</div>
        ${r.rejectReason ? `<div class="detail-label">Reject Reason</div><div class="detail-value">${r.rejectReason}${r.rejectNote ? ' — ' + r.rejectNote : ''}</div>` : ''}
        ${r.cancelReason ? `<div class="detail-label">Cancel Reason</div><div class="detail-value">${r.cancelReason}</div>` : ''}
        <div class="detail-label">Submitted</div><div class="detail-value">${r.date.toLocaleDateString('en-GB', { day: '2-digit', month: 'long', year: 'numeric' })}</div>
    `;
    document.getElementById('modal-view').classList.add('active');
}
function closeModal(id) { document.getElementById(id).classList.remove('active'); }

// ── Print ────────────────────────────────────────────────────────────────
function printSlip(ref) {
    const r = RESERVATIONS.find((x) => x.ref === ref);
    if (!r) return;
    document.getElementById('sl-ref').textContent = r.ref;
    document.getElementById('sl-name').textContent = r.nameClub;
    document.getElementById('sl-phone').textContent = r.phone;
    document.getElementById('sl-venue').textContent = r.venueName;
    document.getElementById('sl-date').textContent = r.eventDate.toLocaleDateString('en-GB', { day: '2-digit', month: 'long', year: 'numeric' });
    document.getElementById('sl-time').textContent = r.time;
    const qrBox = document.getElementById('sl-qr');
    qrBox.innerHTML = '';
    if (window.QRCode) new QRCode(qrBox, { text: r.ref, width: 120, height: 120, colorDark: '#1a2e5a', colorLight: '#ffffff' });
    setTimeout(() => window.print(), 200);
}

function printReport() {
    const rows = getFiltered();
    document.getElementById('report-meta').textContent = `Generated ${new Date().toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short' })} — ${rows.length} record(s)`;
    document.getElementById('report-body').innerHTML = rows.map((r) => `
        <tr><td>${r.ref}</td><td>${r.nameClub}</td><td>${r.venueName}</td><td>${r.eventDate.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' })}</td><td>${r.time}</td><td>${statusLabel(r.status)}</td></tr>
    `).join('');
    setTimeout(() => window.print(), 200);
}

function exportCsv() {
    const rows = getFiltered();
    const header = ['Reference', 'Applicant', 'Phone', 'NIC', 'Venue', 'Event Date', 'Time', 'Status', 'Filed'];
    const lines = [header.join(',')];
    rows.forEach((r) => {
        lines.push([r.ref, `"${r.nameClub}"`, r.phone, r.nic, `"${r.venueName}"`, dateKey(r.eventDate), r.time, r.status, dateKey(r.date)].join(','));
    });
    const blob = new Blob([lines.join('\n')], { type: 'text/csv' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `bmc-reservations-${dateKey(daysFromToday(0))}.csv`;
    a.click();
    URL.revokeObjectURL(url);
    showToast('CSV exported', 'success');
}

document.addEventListener('DOMContentLoaded', async () => {
    updateDateTime();
    setInterval(updateDateTime, 60000);
    renderAdminChip();

    try {
        await refreshReservations();
    } catch (err) {
        showToast(err.message || 'Could not load reservations from the server.', 'info');
    }
    populateFilters();
    refreshAll();
    renderActivity();

    document.getElementById('f-month').addEventListener('change', (e) => { state.month = e.target.value; state.page = 1; renderTable(); });
    document.getElementById('f-status').addEventListener('change', (e) => { state.status = e.target.value; state.page = 1; renderTable(); });
    document.getElementById('f-venue').addEventListener('change', (e) => { state.venue = e.target.value; state.page = 1; renderTable(); });
    document.getElementById('f-search').addEventListener('input', (e) => { state.search = e.target.value.trim(); state.page = 1; renderTable(); });

    document.getElementById('reset-filters').addEventListener('click', () => {
        state.month = 'all'; state.status = 'all'; state.venue = 'all'; state.search = ''; state.page = 1;
        document.getElementById('f-month').value = 'all';
        document.getElementById('f-status').value = 'all';
        document.getElementById('f-venue').value = 'all';
        document.getElementById('f-search').value = '';
        renderTable();
    });

    document.getElementById('export-csv').addEventListener('click', exportCsv);
    document.getElementById('print-report').addEventListener('click', printReport);
    document.getElementById('reject-confirm').addEventListener('click', confirmReject);
    document.getElementById('cancel-confirm').addEventListener('click', confirmCancel);

    document.querySelectorAll('[data-close]').forEach((btn) => {
        btn.addEventListener('click', () => closeModal(btn.dataset.close));
    });
    document.querySelectorAll('.modal-overlay').forEach((overlay) => {
        overlay.addEventListener('click', (e) => { if (e.target === overlay) overlay.classList.remove('active'); });
    });
});
