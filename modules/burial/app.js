/**
 * Batticaloa Municipal Council — Burial & Cremation Services Dashboard
 *
 * Backed by the real `staff` database via staff_backend/api/burial_*.php
 * (kiosk/Burial.html posts into the same table).
 *
 * Tone note: every automated message here is deliberately plain and
 * professional — no cheerful phrasing, no exclamation marks — since these
 * go to families arranging a funeral. Charts are limited to operational
 * counts (volume, type, location, payment); nothing about the deceased
 * themselves (age, cause of death) is visualized, on purpose.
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

const CREMATORIUM = 'Kallaiyankadu Crematorium';
const BURIAL_CEMETERIES = ['Kallaiyankadu Cemetery', 'Alayadicholai Cemetery', 'Kallady Cemetery', 'Navatkudah Cemetery', 'Mamangam Cemetery', 'Kokkuvil Cemetery', 'Thiraimadu Cemetery', 'Iruthayapuram Cemetery'];
const ALL_LOCATIONS = [CREMATORIUM, ...BURIAL_CEMETERIES];
// Fixed officer roster — assignedTo is stored as free text on the
// application (no separate officers table for this module).
const OFFICERS = [
    { id: 1, name: 'Registrar Officer — K. Selvam' },
    { id: 2, name: 'Registrar Officer — N. Fathima' },
    { id: 3, name: 'Cemetery Supervisor — M. Rasheed' },
    { id: 4, name: 'Cemetery Supervisor — A. Devi' },
];

function daysFromToday(offset) { const d = new Date(); d.setDate(d.getDate() + offset); d.setHours(0, 0, 0, 0); return d; }

/* ---------------------------------------------------------------
   Server-backed cache
   --------------------------------------------------------------- */
let APPLICATIONS = [];
async function refreshApplications() {
    const rows = await apiGet('burial_list.php');
    APPLICATIONS = rows.map((a) => ({
        ...a,
        date: new Date(a.date),
        dateOfDeath: new Date(a.dateOfDeath),
        proposedDate: a.proposedDate ? new Date(a.proposedDate) : null,
    }));
}
let ACTIVITY = [];
function fmtProposed(d, opts) { return d ? d.toLocaleDateString('en-GB', opts) : 'Not yet proposed'; }

const state = { month: 'all', status: 'all', type: 'all', cemetery: 'all', search: '', page: 1, pageSize: 10, overdueOnly: false, prefDate: null };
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

function isOverdue(a) {
    const today = daysFromToday(0);
    return (a.status === 'new' || a.status === 'assigned') && !!a.proposedDate && a.proposedDate < today;
}
function dateKey(d) { return d.toISOString().slice(0, 10); }
function monthKey(d) { return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`; }
function monthLabel(d) { return d.toLocaleDateString('en-GB', { month: 'short', year: 'numeric' }); }
function statusClass(s) { return { new: 'st-new', assigned: 'st-assigned', solved: 'st-solved', rejected: 'st-rejected' }[s]; }
function statusLabel(s) { return { new: 'New', assigned: 'Assigned', solved: 'Approved', rejected: 'Rejected' }[s]; }
function typeClass(t) { return t === 'Burial' ? 'svc-burial' : 'svc-cremation'; }
function payClass(p) { return { paid: 'pay-paid', pending: 'pay-pending', na: 'pay-na' }[p]; }
function payLabel(p) { return { paid: 'Paid', pending: 'Pending', na: 'N/A' }[p]; }

function populateFilters() {
    const months = Array.from(new Set(APPLICATIONS.map((a) => monthKey(a.date)))).sort().reverse();
    document.getElementById('f-month').innerHTML = '<option value="all">All Time</option>' +
        months.map((m) => {
            const sample = APPLICATIONS.find((a) => monthKey(a.date) === m);
            return `<option value="${m}">${monthLabel(sample.date)}</option>`;
        }).join('');

    document.getElementById('f-cemetery').innerHTML = '<option value="all">All Locations</option>' +
        ALL_LOCATIONS.map((c) => `<option value="${c}">${c}</option>`).join('');
}

function getFiltered() {
    return APPLICATIONS.filter((a) => {
        if (state.overdueOnly && !isOverdue(a)) return false;
        if (state.prefDate && dateKey(a.proposedDate) !== state.prefDate) return false;
        if (state.month !== 'all' && monthKey(a.date) !== state.month) return false;
        if (state.status !== 'all' && a.status !== state.status) return false;
        if (state.type !== 'all' && a.serviceType !== state.type) return false;
        if (state.cemetery !== 'all' && a.cemetery !== state.cemetery) return false;
        if (state.search) {
            const q = state.search.toLowerCase();
            if (!(a.ref || '').toLowerCase().includes(q) && !a.deceasedName.toLowerCase().includes(q) && !a.applicantName.toLowerCase().includes(q)) return false;
        }
        return true;
    });
}

function renderKpis() {
    const total = APPLICATIONS.length;
    const assigned = APPLICATIONS.filter((a) => a.status === 'assigned').length;
    const solved = APPLICATIONS.filter((a) => a.status === 'solved').length;
    const rejected = APPLICATIONS.filter((a) => a.status === 'rejected').length;
    const unsolved = total - solved - rejected;

    document.getElementById('kpi-total').textContent = total;
    document.getElementById('kpi-assigned').textContent = assigned;
    document.getElementById('kpi-unsolved').textContent = unsolved;
    document.getElementById('kpi-solved').textContent = solved;
    const rate = total ? Math.round((solved / total) * 100) : 0;
    document.getElementById('kpi-solved-rate').textContent = `${rate}% approval rate`;

    const overdue = APPLICATIONS.filter(isOverdue);
    const banner = document.getElementById('overdue-banner');
    document.getElementById('overdue-count').textContent = overdue.length;
    banner.classList.toggle('hidden', overdue.length === 0);
}

function renderSchedule() {
    const row = document.getElementById('schedule-row');
    let html = '';
    for (let i = 0; i < 7; i++) {
        const day = daysFromToday(i);
        const key = dateKey(day);
        const jobs = APPLICATIONS.filter((a) => (a.status === 'new' || a.status === 'assigned') && a.proposedDate && dateKey(a.proposedDate) === key);
        const burials = jobs.filter((j) => j.serviceType === 'Burial').length;
        const cremations = jobs.filter((j) => j.serviceType === 'Cremation').length;
        const isToday = i === 0;
        const isActive = state.prefDate === key;
        html += `
            <div class="schedule-day ${isToday ? 'is-today' : ''}" style="${isActive ? 'border-color:var(--primary);background:rgba(26,46,90,0.08);' : ''}" onclick="toggleScheduleDay('${key}')">
                <div class="sd-label">${isToday ? 'Today' : day.toLocaleDateString('en-GB', { weekday: 'short' })}</div>
                <div class="sd-date">${day.getDate()} ${day.toLocaleDateString('en-GB', { month: 'short' })}</div>
                ${jobs.length ? `<div class="sd-count"><strong>${jobs.length}</strong> service${jobs.length === 1 ? '' : 's'}</div><div class="sd-split">${burials} burial &middot; ${cremations} cremation</div>` : '<div class="sd-empty">None scheduled</div>'}
            </div>
        `;
    }
    row.innerHTML = html;
}
function toggleScheduleDay(key) {
    state.prefDate = state.prefDate === key ? null : key;
    state.page = 1;
    renderSchedule();
    renderTable();
    if (state.prefDate) {
        document.querySelector('.table-card').scrollIntoView({ behavior: 'smooth' });
        showToast(`Showing services proposed for ${key}`, 'info');
    }
}

const CHART_COLORS = { primary: '#1a2e5a', gold: '#c9a227', success: '#2e7d4f', warning: '#e67e22', danger: '#c0392b', info: '#2980b9' };

function buildTrendData() {
    const buckets = {};
    const now = new Date();
    for (let i = 5; i >= 0; i--) {
        const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
        buckets[monthKey(d)] = { label: monthLabel(d), submitted: 0, solved: 0 };
    }
    APPLICATIONS.forEach((a) => {
        const k = monthKey(a.date);
        if (buckets[k]) {
            buckets[k].submitted++;
            if (a.status === 'solved') buckets[k].solved++;
        }
    });
    const keys = Object.keys(buckets);
    return { labels: keys.map((k) => buckets[k].label), submitted: keys.map((k) => buckets[k].submitted), solved: keys.map((k) => buckets[k].solved) };
}

function renderTrendChart() {
    const data = buildTrendData();
    if (charts.trend) charts.trend.destroy();
    charts.trend = new Chart(document.getElementById('trendChart'), {
        type: 'line',
        data: {
            labels: data.labels,
            datasets: [
                { label: 'Submitted', data: data.submitted, borderColor: CHART_COLORS.primary, backgroundColor: 'rgba(26,46,90,0.08)', fill: true, tension: 0.35, pointRadius: 3 },
                { label: 'Approved', data: data.solved, borderColor: CHART_COLORS.success, backgroundColor: 'rgba(46,125,79,0.08)', fill: true, tension: 0.35, pointRadius: 3 },
            ],
        },
        options: {
            responsive: true, maintainAspectRatio: false,
            plugins: { legend: { position: 'bottom', labels: { usePointStyle: true, boxWidth: 8, font: { size: 11 } } } },
            scales: { x: { grid: { display: false }, ticks: { font: { size: 11 } } }, y: { beginAtZero: true, ticks: { precision: 0, font: { size: 11 } }, grid: { color: '#eef1f6' } } },
        },
    });
}

function renderStatusChart() {
    const counts = { new: 0, assigned: 0, solved: 0, rejected: 0 };
    APPLICATIONS.forEach((a) => counts[a.status]++);
    if (charts.status) charts.status.destroy();
    charts.status = new Chart(document.getElementById('statusChart'), {
        type: 'doughnut',
        data: { labels: ['New', 'Assigned', 'Approved', 'Rejected'], datasets: [{ data: [counts.new, counts.assigned, counts.solved, counts.rejected], backgroundColor: [CHART_COLORS.info, CHART_COLORS.gold, CHART_COLORS.success, CHART_COLORS.danger], borderWidth: 2, borderColor: '#fff' }] },
        options: { responsive: true, maintainAspectRatio: false, cutout: '68%', plugins: { legend: { position: 'bottom', labels: { usePointStyle: true, boxWidth: 8, font: { size: 11 } } } } },
    });
}

function renderTypeChart() {
    const counts = { Burial: 0, Cremation: 0 };
    APPLICATIONS.forEach((a) => counts[a.serviceType]++);
    if (charts.type) charts.type.destroy();
    charts.type = new Chart(document.getElementById('typeChart'), {
        type: 'doughnut',
        data: { labels: ['Burial', 'Cremation'], datasets: [{ data: [counts.Burial, counts.Cremation], backgroundColor: [CHART_COLORS.info, CHART_COLORS.gold], borderWidth: 2, borderColor: '#fff' }] },
        options: { responsive: true, maintainAspectRatio: false, cutout: '62%', plugins: { legend: { position: 'bottom', labels: { usePointStyle: true, boxWidth: 8, font: { size: 11 } } } } },
    });
}

function renderCemeteryChart() {
    const counts = {};
    ALL_LOCATIONS.forEach((c) => { counts[c] = 0; });
    APPLICATIONS.forEach((a) => { counts[a.cemetery]++; });
    const sorted = Object.entries(counts).sort((a, b) => b[1] - a[1]).slice(0, 6);
    if (charts.cemetery) charts.cemetery.destroy();
    charts.cemetery = new Chart(document.getElementById('cemeteryChart'), {
        type: 'bar',
        data: { labels: sorted.map((s) => s[0].replace(' Cemetery', '').replace(' Crematorium', '')), datasets: [{ data: sorted.map((s) => s[1]), backgroundColor: CHART_COLORS.primary, borderRadius: 5, maxBarThickness: 18 }] },
        options: {
            indexAxis: 'y', responsive: true, maintainAspectRatio: false,
            plugins: { legend: { display: false } },
            scales: { x: { beginAtZero: true, ticks: { precision: 0, font: { size: 10 } }, grid: { color: '#eef1f6' } }, y: { ticks: { font: { size: 10 } }, grid: { display: false } } },
        },
    });
}

function renderPaymentChart() {
    const counts = { paid: 0, pending: 0, na: 0 };
    APPLICATIONS.forEach((a) => counts[a.paymentStatus]++);
    if (charts.payment) charts.payment.destroy();
    charts.payment = new Chart(document.getElementById('paymentChart'), {
        type: 'doughnut',
        data: { labels: ['Paid', 'Pending', 'N/A (Burial)'], datasets: [{ data: [counts.paid, counts.pending, counts.na], backgroundColor: [CHART_COLORS.success, CHART_COLORS.warning, '#c7d0dd'], borderWidth: 2, borderColor: '#fff' }] },
        options: { responsive: true, maintainAspectRatio: false, cutout: '62%', plugins: { legend: { position: 'bottom', labels: { usePointStyle: true, boxWidth: 8, font: { size: 10 } } } } },
    });
}

function renderAllCharts() {
    if (typeof Chart === 'undefined') return; // CDN blocked/offline — rest of the dashboard still works
    renderTrendChart();
    renderStatusChart();
    renderTypeChart();
    renderCemeteryChart();
    renderPaymentChart();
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
    if (!ACTIVITY.length) { feed.innerHTML = '<div class="activity-empty">No status changes yet this session.</div>'; return; }
    feed.innerHTML = ACTIVITY.slice(0, 8).map((a) => `
        <div class="activity-row">
            <span class="activity-dot ${statusClass(a.status)}"></span>
            <span class="a-ref">${a.ref}</span>
            <span class="a-text">status changed to <strong>${statusLabel(a.status)}</strong></span>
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
        tbody.innerHTML = `<tr><td colspan="9" style="text-align:center;padding:40px;color:var(--text-light);">No applications match these filters.</td></tr>`;
    } else {
        tbody.innerHTML = pageItems.map((a) => `
            <tr>
                <td class="ref-cell">${a.ref}<br><span style="font-weight:400;color:var(--text-light);font-size:0.72rem;">Filed ${a.date.toLocaleDateString('en-GB', { day: '2-digit', month: 'short' })}</span></td>
                <td class="cat-cell">${a.deceasedName}<small>${a.age} yrs, ${a.gender}</small></td>
                <td class="cat-cell">${a.applicantName}<small>${a.relationship}</small></td>
                <td><span class="badge ${typeClass(a.serviceType)}">${a.serviceType}</span><br><small style="color:var(--text-light);">${a.cemetery}</small></td>
                <td>${fmtProposed(a.proposedDate, { day: '2-digit', month: 'short', year: 'numeric' })}${isOverdue(a) ? '<span class="overdue-flag">PAST DUE</span>' : ''}</td>
                <td><span class="badge ${payClass(a.paymentStatus)}">${payLabel(a.paymentStatus)}</span><br><small style="color:var(--text-light);">${a.fee}</small></td>
                <td>
                    <select class="status-select ${statusClass(a.status)}" onchange="changeStatus('${a.ref}', this.value)">
                        <option value="new" ${a.status === 'new' ? 'selected' : ''}>New</option>
                        <option value="assigned" ${a.status === 'assigned' ? 'selected' : ''}>Assigned</option>
                        <option value="solved" ${a.status === 'solved' ? 'selected' : ''}>Approved</option>
                        <option value="rejected" ${a.status === 'rejected' ? 'selected' : ''}>Rejected</option>
                    </select>
                </td>
                <td class="assigned-cell ${a.assignedTo ? '' : 'unassigned'}">${a.assignedTo ? `<strong>${a.assignedTo}</strong>` : 'Unassigned'}</td>
                <td>
                    <div class="action-cell">
                        <button class="icon-btn whatsapp" title="Send WhatsApp update" onclick="sendWhatsApp('${a.ref}')"><i class="fab fa-whatsapp"></i></button>
                        <button class="icon-btn assign" title="Assign officer" onclick="openAssign('${a.ref}')"><i class="fas fa-user-plus"></i></button>
                        <button class="icon-btn print" title="Print service notice" onclick="printNotice('${a.ref}')"><i class="fas fa-print"></i></button>
                        <button class="icon-btn view" title="View details" onclick="openView('${a.ref}')"><i class="fas fa-eye"></i></button>
                    </div>
                </td>
            </tr>
        `).join('');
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
    renderSchedule();
    renderAllCharts();
    renderTable();
}

// Deliberately plain, professional tone — no cheerful phrasing.
function statusMessage(a) {
    const body = {
        new: `we confirm receipt of application ${a.ref} for ${a.deceasedName}. Your application is under review.`,
        assigned: `application ${a.ref} for ${a.deceasedName} has been assigned to ${a.assignedTo} and is being processed.`,
        solved: `application ${a.ref} for ${a.deceasedName} has been approved. Please visit the BMC office with your NIC to complete any applicable payment and receive official documentation.`,
        rejected: `application ${a.ref} for ${a.deceasedName} could not be approved at this time. Please contact the Registrar Division for guidance.`,
    }[a.status];
    return `Dear ${a.applicantName}, this is Batticaloa Municipal Council, Registrar Division. ${body}`;
}

function sendWhatsApp(ref) {
    const a = APPLICATIONS.find((x) => x.ref === ref);
    if (!a) return;
    const phone = a.applicantPhone.replace(/[^\d]/g, '');
    const url = `https://wa.me/${phone}?text=${encodeURIComponent(statusMessage(a))}`;
    window.open(url, '_blank');
    showToast(`WhatsApp opened for ${a.ref}`, 'success');
}

function openAssign(ref) {
    activeRef = ref;
    const a = APPLICATIONS.find((x) => x.ref === ref);
    document.getElementById('assign-ref-label').textContent = `Reference: ${a.ref} — ${a.deceasedName}`;
    document.getElementById('assign-officer').innerHTML = OFFICERS.map((o) => `<option value="${o.id}" ${a.assignedTo === o.name ? 'selected' : ''}>${o.name}</option>`).join('');
    document.getElementById('assign-note').value = '';
    document.getElementById('modal-assign').classList.add('active');
}

async function confirmAssign() {
    const a = APPLICATIONS.find((x) => x.ref === activeRef);
    if (!a) return;
    const officerId = parseInt(document.getElementById('assign-officer').value, 10);
    const officer = OFFICERS.find((o) => o.id === officerId);
    try {
        await apiPost('burial_assign.php', { ref: a.ref, assignedTo: officer.name });
        await refreshApplications();
        closeModal('modal-assign');
        const updated = APPLICATIONS.find((x) => x.ref === a.ref);
        logActivity(a.ref, updated ? updated.status : a.status);
        refreshAll();
        showToast(`${a.ref} assigned to ${officer.name}`, 'success');
    } catch (err) {
        showToast(err.message || 'Could not assign officer.', 'info');
    }
}

async function changeStatus(ref, newStatus) {
    const a = APPLICATIONS.find((x) => x.ref === ref);
    if (!a) return;
    try {
        await apiPost('burial_update_status.php', { ref, status: newStatus });
        await refreshApplications();
        logActivity(ref, newStatus);
        refreshAll();
        showToast(`${ref} marked as ${statusLabel(newStatus)} — opening WhatsApp to notify applicant`, 'success');
        sendWhatsApp(ref);
    } catch (err) {
        showToast(err.message || 'Could not update status.', 'info');
        refreshAll();
    }
}

function openView(ref) {
    const a = APPLICATIONS.find((x) => x.ref === ref);
    if (!a) return;
    document.getElementById('view-ref-label').textContent = `Reference: ${a.ref}`;
    document.getElementById('view-detail-grid').innerHTML = `
        <div class="detail-subhead">Deceased</div>
        <div class="detail-grid">
            <div class="detail-label">Name</div><div class="detail-value">${a.deceasedName}</div>
            <div class="detail-label">Date of Death</div><div class="detail-value">${a.dateOfDeath.toLocaleDateString('en-GB', { day: '2-digit', month: 'long', year: 'numeric' })}</div>
            <div class="detail-label">Age / Gender</div><div class="detail-value">${a.age} years, ${a.gender}</div>
        </div>
        <div class="detail-subhead">Service</div>
        <div class="detail-grid">
            <div class="detail-label">Type</div><div class="detail-value">${a.serviceType}</div>
            <div class="detail-label">Location</div><div class="detail-value">${a.cemetery}</div>
            <div class="detail-label">Proposed Date</div><div class="detail-value">${fmtProposed(a.proposedDate, { day: '2-digit', month: 'long', year: 'numeric' })}</div>
            <div class="detail-label">Fee</div><div class="detail-value">${a.fee} (${payLabel(a.paymentStatus)})</div>
        </div>
        <div class="detail-subhead">Applicant</div>
        <div class="detail-grid">
            <div class="detail-label">Name</div><div class="detail-value">${a.applicantName}</div>
            <div class="detail-label">NIC</div><div class="detail-value">${a.applicantNic}</div>
            <div class="detail-label">Phone</div><div class="detail-value">${a.applicantPhone}</div>
            <div class="detail-label">Relationship</div><div class="detail-value">${a.relationship}</div>
        </div>
        <div class="detail-subhead">Status</div>
        <div class="detail-grid">
            <div class="detail-label">Application Status</div><div class="detail-value">${statusLabel(a.status)}</div>
            <div class="detail-label">Assigned Officer</div><div class="detail-value">${a.assignedTo || 'Unassigned'}</div>
        </div>
    `;
    document.getElementById('modal-view').classList.add('active');
}

function closeModal(id) { document.getElementById(id).classList.remove('active'); }

function printNotice(ref) {
    const a = APPLICATIONS.find((x) => x.ref === ref);
    if (!a) return;

    document.getElementById('no-ref').textContent = a.ref;
    document.getElementById('no-deceased-name').textContent = a.deceasedName;
    document.getElementById('no-dod').textContent = a.dateOfDeath.toLocaleDateString('en-GB', { day: '2-digit', month: 'long', year: 'numeric' });
    document.getElementById('no-age-gender').textContent = `${a.age} years, ${a.gender}`;
    document.getElementById('no-type').textContent = a.serviceType;
    document.getElementById('no-cemetery').textContent = a.cemetery;
    document.getElementById('no-date').textContent = fmtProposed(a.proposedDate, { day: '2-digit', month: 'long', year: 'numeric' });
    document.getElementById('no-fee').textContent = `${a.fee} (${payLabel(a.paymentStatus)})`;
    document.getElementById('no-app-name').textContent = a.applicantName;
    document.getElementById('no-app-nic').textContent = a.applicantNic;
    document.getElementById('no-app-phone').textContent = a.applicantPhone;
    document.getElementById('no-app-rel').textContent = a.relationship;
    document.getElementById('no-status').textContent = statusLabel(a.status);
    document.getElementById('no-assigned').textContent = a.assignedTo || 'Unassigned';

    setTimeout(() => window.print(), 200);
}

function printReport() {
    const rows = getFiltered();
    document.getElementById('report-meta').textContent = `Generated ${new Date().toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short' })} — ${rows.length} record(s)`;
    document.getElementById('report-body').innerHTML = rows.map((a) => `
        <tr>
            <td>${a.ref}</td>
            <td>${fmtProposed(a.proposedDate, { day: '2-digit', month: 'short', year: 'numeric' })}</td>
            <td>${a.deceasedName}</td>
            <td>${a.serviceType}</td>
            <td>${a.cemetery}</td>
            <td>${payLabel(a.paymentStatus)}</td>
            <td>${statusLabel(a.status)}</td>
            <td>${a.assignedTo || '—'}</td>
        </tr>
    `).join('');
    setTimeout(() => window.print(), 200);
}

function exportCsv() {
    const rows = getFiltered();
    const header = ['Reference', 'Filed', 'Deceased Name', 'Date of Death', 'Age', 'Gender', 'Applicant Name', 'Applicant NIC', 'Applicant Phone', 'Relationship', 'Service Type', 'Location', 'Proposed Date', 'Fee', 'Payment Status', 'Status', 'Assigned To'];
    const lines = [header.join(',')];
    rows.forEach((a) => {
        const row = [a.ref, a.date.toISOString().slice(0, 10), `"${a.deceasedName}"`, a.dateOfDeath.toISOString().slice(0, 10), a.age, a.gender, `"${a.applicantName}"`, a.applicantNic, a.applicantPhone, a.relationship, a.serviceType, `"${a.cemetery}"`, a.proposedDate ? a.proposedDate.toISOString().slice(0, 10) : '', `"${a.fee}"`, a.paymentStatus, a.status, `"${a.assignedTo || ''}"`];
        lines.push(row.join(','));
    });
    const blob = new Blob([lines.join('\n')], { type: 'text/csv' });
    const url = URL.createObjectURL(blob);
    const el = document.createElement('a');
    el.href = url;
    el.download = `bmc-burial-cremation-${new Date().toISOString().slice(0, 10)}.csv`;
    el.click();
    URL.revokeObjectURL(url);
    showToast('CSV exported', 'success');
}

document.addEventListener('DOMContentLoaded', async () => {
    updateDateTime();
    setInterval(updateDateTime, 60000);
    renderAdminChip();

    try {
        await refreshApplications();
    } catch (err) {
        showToast(err.message || 'Could not load burial applications from the server.', 'info');
    }
    populateFilters();
    refreshAll();
    renderActivity();

    document.getElementById('f-month').addEventListener('change', (e) => { state.month = e.target.value; state.page = 1; renderTable(); });
    document.getElementById('f-status').addEventListener('change', (e) => { state.status = e.target.value; state.page = 1; renderTable(); });
    document.getElementById('f-type').addEventListener('change', (e) => { state.type = e.target.value; state.page = 1; renderTable(); });
    document.getElementById('f-cemetery').addEventListener('change', (e) => { state.cemetery = e.target.value; state.page = 1; renderTable(); });
    document.getElementById('f-search').addEventListener('input', (e) => { state.search = e.target.value.trim(); state.page = 1; renderTable(); });

    document.getElementById('reset-filters').addEventListener('click', () => {
        state.month = 'all'; state.status = 'all'; state.type = 'all'; state.cemetery = 'all'; state.search = ''; state.page = 1; state.overdueOnly = false; state.prefDate = null;
        document.getElementById('f-month').value = 'all';
        document.getElementById('f-status').value = 'all';
        document.getElementById('f-type').value = 'all';
        document.getElementById('f-cemetery').value = 'all';
        document.getElementById('f-search').value = '';
        renderSchedule();
        renderTable();
    });

    document.getElementById('export-csv').addEventListener('click', exportCsv);
    document.getElementById('print-report').addEventListener('click', printReport);

    document.getElementById('overdue-action').addEventListener('click', () => {
        state.overdueOnly = true; state.prefDate = null;
        state.status = 'all'; document.getElementById('f-status').value = 'all';
        state.month = 'all'; document.getElementById('f-month').value = 'all';
        state.search = ''; document.getElementById('f-search').value = '';
        state.page = 1;
        renderSchedule();
        renderTable();
        document.querySelector('.table-card').scrollIntoView({ behavior: 'smooth' });
        showToast('Showing applications past their proposed date', 'info');
    });

    document.getElementById('assign-confirm').addEventListener('click', confirmAssign);

    document.querySelectorAll('[data-close]').forEach((btn) => {
        btn.addEventListener('click', () => closeModal(btn.dataset.close));
    });
    document.querySelectorAll('.modal-overlay').forEach((overlay) => {
        overlay.addEventListener('click', (e) => { if (e.target === overlay) overlay.classList.remove('active'); });
    });
});
