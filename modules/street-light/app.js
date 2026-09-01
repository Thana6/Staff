/**
 * Batticaloa Municipal Council — Street Light Requests Dashboard
 *
 * Backed by the real `staff` database via staff_backend/api/streetlight_*.php
 * (kiosk/mcweb StreetLight.html post into the same table).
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

const WARDS = Array.from({ length: 20 }, (_, i) => `Ward ${String(i + 1).padStart(2, '0')}`);
const REQUEST_TYPES = ['A - Replace Bulb only', 'B - Replace Bulb and bracket', 'C - New Bulb Request'];
// Fixed field-technician roster — assignedTo is stored as free text on the
// request (no separate officers table for this module), so this list is
// just the picker's options, not a foreign key.
const OFFICERS = [
    { id: 1, name: 'Eng. S. Kumar' },
    { id: 2, name: 'Tech. R. Silva' },
    { id: 3, name: 'Tech. M. Rasheed' },
    { id: 4, name: 'Eng. T. Jeyaraj' },
    { id: 5, name: 'Tech. A. Devi' },
];

/* ---------------------------------------------------------------
   Server-backed cache
   --------------------------------------------------------------- */
let REQUESTS = [];
async function refreshRequests() {
    const rows = await apiGet('streetlight_list.php');
    REQUESTS = rows.map((r) => ({ ...r, date: new Date(r.date) }));
}
let ACTIVITY = [];

const state = { month: 'all', status: 'all', ward: 'all', type: 'all', search: '', page: 1, pageSize: 10, overdueOnly: false };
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

function isOverdue(r) {
    const ageDays = Math.floor((Date.now() - r.date) / 86400000);
    return (r.status === 'new' || r.status === 'assigned') && ageDays > 7;
}
function monthKey(d) { return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`; }
function monthLabel(d) { return d.toLocaleDateString('en-GB', { month: 'short', year: 'numeric' }); }
function statusClass(s) { return { new: 'st-new', assigned: 'st-assigned', solved: 'st-solved', rejected: 'st-rejected' }[s]; }
function statusLabel(s) { return { new: 'New', assigned: 'Assigned', solved: 'Solved', rejected: 'Rejected' }[s]; }
function typeClass(t) { return t.startsWith('A') ? 'rt-a' : t.startsWith('B') ? 'rt-b' : 'rt-c'; }
function typeShort(t) { return (t || '').slice(0, 1); }

function populateFilters() {
    const months = Array.from(new Set(REQUESTS.map((r) => monthKey(r.date)))).sort().reverse();
    document.getElementById('f-month').innerHTML = '<option value="all">All Time</option>' +
        months.map((m) => {
            const sample = REQUESTS.find((r) => monthKey(r.date) === m);
            return `<option value="${m}">${monthLabel(sample.date)}</option>`;
        }).join('');

    document.getElementById('f-ward').innerHTML = '<option value="all">All Wards</option>' +
        WARDS.map((w) => `<option value="${w}">${w}</option>`).join('');
}

function getFiltered() {
    return REQUESTS.filter((r) => {
        if (state.overdueOnly && !isOverdue(r)) return false;
        if (state.month !== 'all' && monthKey(r.date) !== state.month) return false;
        if (state.status !== 'all' && r.status !== state.status) return false;
        if (state.ward !== 'all' && r.ward !== state.ward) return false;
        if (state.type !== 'all' && r.requestType !== state.type) return false;
        if (state.search) {
            const q = state.search.toLowerCase();
            if (!(r.ref || '').toLowerCase().includes(q) && !r.name.toLowerCase().includes(q) && !String(r.nic).toLowerCase().includes(q) && !r.contact.includes(q)) return false;
        }
        return true;
    });
}

function renderKpis() {
    const total = REQUESTS.length;
    const assigned = REQUESTS.filter((r) => r.status === 'assigned').length;
    const solved = REQUESTS.filter((r) => r.status === 'solved').length;
    const rejected = REQUESTS.filter((r) => r.status === 'rejected').length;
    const unsolved = total - solved - rejected;

    document.getElementById('kpi-total').textContent = total;
    document.getElementById('kpi-assigned').textContent = assigned;
    document.getElementById('kpi-unsolved').textContent = unsolved;
    document.getElementById('kpi-solved').textContent = solved;
    const rate = total ? Math.round((solved / total) * 100) : 0;
    document.getElementById('kpi-solved-rate').textContent = `${rate}% resolution rate`;

    const overdue = REQUESTS.filter(isOverdue);
    const banner = document.getElementById('overdue-banner');
    document.getElementById('overdue-count').textContent = overdue.length;
    banner.classList.toggle('hidden', overdue.length === 0);
}

const CHART_COLORS = { primary: '#0d1f3c', gold: '#d4a017', success: '#1a8859', warning: '#e67e22', danger: '#c0392b', info: '#2980b9', purple: '#6c4fa1' };

function buildTrendData() {
    const buckets = {};
    const now = new Date();
    for (let i = 5; i >= 0; i--) {
        const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
        buckets[monthKey(d)] = { label: monthLabel(d), submitted: 0, solved: 0 };
    }
    REQUESTS.forEach((r) => {
        const k = monthKey(r.date);
        if (buckets[k]) {
            buckets[k].submitted++;
            if (r.status === 'solved') buckets[k].solved++;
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
                { label: 'Submitted', data: data.submitted, borderColor: CHART_COLORS.primary, backgroundColor: 'rgba(13,31,60,0.08)', fill: true, tension: 0.35, pointRadius: 3 },
                { label: 'Solved', data: data.solved, borderColor: CHART_COLORS.success, backgroundColor: 'rgba(26,136,89,0.08)', fill: true, tension: 0.35, pointRadius: 3 },
            ],
        },
        options: {
            responsive: true, maintainAspectRatio: false,
            plugins: { legend: { position: 'bottom', labels: { usePointStyle: true, boxWidth: 8, font: { family: 'Inter', size: 11 } } } },
            scales: { x: { grid: { display: false }, ticks: { font: { size: 11 } } }, y: { beginAtZero: true, ticks: { precision: 0, font: { size: 11 } }, grid: { color: '#eef1f6' } } },
        },
    });
}

function renderStatusChart() {
    const counts = { new: 0, assigned: 0, solved: 0, rejected: 0 };
    REQUESTS.forEach((r) => counts[r.status]++);
    if (charts.status) charts.status.destroy();
    charts.status = new Chart(document.getElementById('statusChart'), {
        type: 'doughnut',
        data: { labels: ['New', 'Assigned', 'Solved', 'Rejected'], datasets: [{ data: [counts.new, counts.assigned, counts.solved, counts.rejected], backgroundColor: [CHART_COLORS.info, CHART_COLORS.gold, CHART_COLORS.success, CHART_COLORS.danger], borderWidth: 2, borderColor: '#fff' }] },
        options: { responsive: true, maintainAspectRatio: false, cutout: '68%', plugins: { legend: { position: 'bottom', labels: { usePointStyle: true, boxWidth: 8, font: { family: 'Inter', size: 11 } } } } },
    });
}

function renderTypeChart() {
    const counts = {};
    REQUEST_TYPES.forEach((t) => { counts[t] = 0; });
    REQUESTS.forEach((r) => { counts[r.requestType]++; });
    if (charts.type) charts.type.destroy();
    charts.type = new Chart(document.getElementById('typeChart'), {
        type: 'doughnut',
        data: { labels: ['A - Bulb only', 'B - Bulb + bracket', 'C - New bulb'], datasets: [{ data: Object.values(counts), backgroundColor: [CHART_COLORS.info, CHART_COLORS.purple, CHART_COLORS.gold], borderWidth: 2, borderColor: '#fff' }] },
        options: { responsive: true, maintainAspectRatio: false, cutout: '60%', plugins: { legend: { position: 'bottom', labels: { usePointStyle: true, boxWidth: 8, font: { family: 'Inter', size: 10 } } } } },
    });
}

function renderWardChart() {
    const counts = {};
    REQUESTS.forEach((r) => { counts[r.ward] = (counts[r.ward] || 0) + 1; });
    const sorted = Object.entries(counts).sort((a, b) => b[1] - a[1]).slice(0, 6);
    if (charts.ward) charts.ward.destroy();
    charts.ward = new Chart(document.getElementById('wardChart'), {
        type: 'bar',
        data: { labels: sorted.map((s) => s[0]), datasets: [{ data: sorted.map((s) => s[1]), backgroundColor: CHART_COLORS.gold, borderRadius: 5, maxBarThickness: 18 }] },
        options: {
            indexAxis: 'y', responsive: true, maintainAspectRatio: false,
            plugins: { legend: { display: false } },
            scales: { x: { beginAtZero: true, ticks: { precision: 0, font: { size: 10 } }, grid: { color: '#eef1f6' } }, y: { ticks: { font: { size: 10 } }, grid: { display: false } } },
        },
    });
}

function renderOfficerChart() {
    const counts = {};
    OFFICERS.forEach((o) => { counts[o.name] = 0; });
    REQUESTS.forEach((r) => { if (r.assignedTo && (r.status === 'assigned' || r.status === 'new')) counts[r.assignedTo] = (counts[r.assignedTo] || 0) + 1; });
    const sorted = Object.entries(counts).sort((a, b) => b[1] - a[1]);
    if (charts.officer) charts.officer.destroy();
    charts.officer = new Chart(document.getElementById('officerChart'), {
        type: 'bar',
        data: { labels: sorted.map((s) => s[0]), datasets: [{ data: sorted.map((s) => s[1]), backgroundColor: CHART_COLORS.primary, borderRadius: 5, maxBarThickness: 18 }] },
        options: {
            indexAxis: 'y', responsive: true, maintainAspectRatio: false,
            plugins: { legend: { display: false } },
            scales: { x: { beginAtZero: true, ticks: { precision: 0, font: { size: 10 } }, grid: { color: '#eef1f6' } }, y: { ticks: { font: { size: 10 } }, grid: { display: false } } },
        },
    });
}

function renderAllCharts() {
    if (typeof Chart === 'undefined') return; // CDN blocked/offline — rest of the dashboard still works
    renderTrendChart();
    renderStatusChart();
    renderTypeChart();
    renderWardChart();
    renderOfficerChart();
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
        tbody.innerHTML = `<tr><td colspan="7" style="text-align:center;padding:40px;color:var(--text-light);">No requests match these filters.</td></tr>`;
    } else {
        tbody.innerHTML = pageItems.map((r) => `
            <tr>
                <td class="ref-cell">${r.ref}<br><span style="font-weight:400;color:var(--text-light);font-size:0.72rem;">${r.date.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' })}${isOverdue(r) ? '<span class="overdue-flag">OVERDUE</span>' : ''}</span></td>
                <td class="cat-cell">${r.name}<small>${r.contact}</small></td>
                <td class="cat-cell">${r.ward}<small>${r.street}${r.postNumber ? ' &middot; ' + r.postNumber : ''}</small></td>
                <td><span class="badge ${typeClass(r.requestType)}">${typeShort(r.requestType)}</span></td>
                <td>
                    <select class="status-select ${statusClass(r.status)}" onchange="changeStatus('${r.ref}', this.value)">
                        <option value="new" ${r.status === 'new' ? 'selected' : ''}>New</option>
                        <option value="assigned" ${r.status === 'assigned' ? 'selected' : ''}>Assigned</option>
                        <option value="solved" ${r.status === 'solved' ? 'selected' : ''}>Solved</option>
                        <option value="rejected" ${r.status === 'rejected' ? 'selected' : ''}>Rejected</option>
                    </select>
                </td>
                <td class="assigned-cell ${r.assignedTo ? '' : 'unassigned'}">${r.assignedTo ? `<strong>${r.assignedTo}</strong>` : 'Unassigned'}</td>
                <td>
                    <div class="action-cell">
                        <button class="icon-btn whatsapp" title="Send WhatsApp update" onclick="sendWhatsApp('${r.ref}')"><i class="fab fa-whatsapp"></i></button>
                        <button class="icon-btn assign" title="Assign technician" onclick="openAssign('${r.ref}')"><i class="fas fa-user-plus"></i></button>
                        <button class="icon-btn print" title="Print work order" onclick="printWorkOrder('${r.ref}')"><i class="fas fa-print"></i></button>
                        <button class="icon-btn view" title="View details" onclick="openView('${r.ref}')"><i class="fas fa-eye"></i></button>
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
    renderAllCharts();
    renderTable();
}

function statusMessage(r) {
    const phrase = {
        new: 'has been received and is awaiting assignment',
        assigned: `has been assigned to ${r.assignedTo} and will be attended to shortly`,
        solved: 'has been completed — the street light has been repaired',
        rejected: 'could not be processed — please contact the Engineering Division for details',
    }[r.status];
    return `Hello ${r.name}, this is Batticaloa Municipal Council. Your street light request ${r.ref} (${r.ward}, ${r.street}) ${phrase}. Thank you for your patience.`;
}

function sendWhatsApp(ref) {
    const r = REQUESTS.find((x) => x.ref === ref);
    if (!r) return;
    const phone = r.contact.replace(/[^\d]/g, '');
    const url = `https://wa.me/${phone}?text=${encodeURIComponent(statusMessage(r))}`;
    window.open(url, '_blank');
    showToast(`WhatsApp opened for ${r.ref}`, 'success');
}

function openAssign(ref) {
    activeRef = ref;
    const r = REQUESTS.find((x) => x.ref === ref);
    document.getElementById('assign-ref-label').textContent = `Reference: ${r.ref} — ${r.name}`;
    document.getElementById('assign-officer').innerHTML = OFFICERS.map((o) => `<option value="${o.id}" ${r.assignedTo === o.name ? 'selected' : ''}>${o.name}</option>`).join('');
    document.getElementById('assign-note').value = '';
    document.getElementById('modal-assign').classList.add('active');
}

async function confirmAssign() {
    const r = REQUESTS.find((x) => x.ref === activeRef);
    if (!r) return;
    const officerId = parseInt(document.getElementById('assign-officer').value, 10);
    const officer = OFFICERS.find((o) => o.id === officerId);
    try {
        await apiPost('streetlight_assign.php', { ref: r.ref, assignedTo: officer.name });
        await refreshRequests();
        const updated = REQUESTS.find((x) => x.ref === r.ref);
        closeModal('modal-assign');
        logActivity(r.ref, updated ? updated.status : r.status);
        refreshAll();
        showToast(`${r.ref} assigned to ${officer.name}`, 'success');
    } catch (err) {
        showToast(err.message || 'Could not assign officer.', 'info');
    }
}

async function changeStatus(ref, newStatus) {
    const r = REQUESTS.find((x) => x.ref === ref);
    if (!r) return;
    try {
        await apiPost('streetlight_update_status.php', { ref, status: newStatus });
        await refreshRequests();
        logActivity(ref, newStatus);
        refreshAll();
        showToast(`${ref} marked as ${statusLabel(newStatus)} — opening WhatsApp to notify citizen`, 'success');
        sendWhatsApp(ref);
    } catch (err) {
        showToast(err.message || 'Could not update status.', 'info');
        refreshAll();
    }
}

function openView(ref) {
    const r = REQUESTS.find((x) => x.ref === ref);
    if (!r) return;
    document.getElementById('view-ref-label').textContent = `Reference: ${r.ref}`;
    document.getElementById('view-detail-grid').innerHTML = `
        <div class="detail-label">Citizen</div><div class="detail-value">${r.name} (NIC ${r.nic})</div>
        <div class="detail-label">Contact</div><div class="detail-value">${r.contact}</div>
        <div class="detail-label">Ward</div><div class="detail-value">${r.ward}</div>
        <div class="detail-label">GN Division</div><div class="detail-value">${r.gnDivision}</div>
        <div class="detail-label">Street</div><div class="detail-value">${r.street}</div>
        <div class="detail-label">Address</div><div class="detail-value">${r.address}</div>
        <div class="detail-label">Post Number</div><div class="detail-value">${r.postNumber || 'Not provided'}</div>
        <div class="detail-label">Request Type</div><div class="detail-value">${r.requestType}</div>
        <div class="detail-label">Status</div><div class="detail-value">${statusLabel(r.status)}</div>
        <div class="detail-label">Assigned To</div><div class="detail-value">${r.assignedTo || 'Unassigned'}</div>
        <div class="detail-label">Submitted</div><div class="detail-value">${r.date.toLocaleDateString('en-GB', { day: '2-digit', month: 'long', year: 'numeric' })}</div>
    `;
    document.getElementById('modal-view').classList.add('active');
}

function closeModal(id) { document.getElementById(id).classList.remove('active'); }

// ── Print: single work order ────────────────────────────────────────────────
function printWorkOrder(ref) {
    const r = REQUESTS.find((x) => x.ref === ref);
    if (!r) return;

    document.getElementById('wo-ref').textContent = r.ref;
    document.getElementById('wo-name').textContent = r.name;
    document.getElementById('wo-contact').textContent = r.contact;
    document.getElementById('wo-ward').textContent = r.ward;
    document.getElementById('wo-gn').textContent = r.gnDivision;
    document.getElementById('wo-street').textContent = r.street;
    document.getElementById('wo-address').textContent = r.address;
    document.getElementById('wo-post').textContent = r.postNumber || 'Not provided';
    document.getElementById('wo-type').textContent = r.requestType;
    document.getElementById('wo-assigned').textContent = r.assignedTo || 'Unassigned';

    const qrBox = document.getElementById('wo-qr');
    qrBox.innerHTML = '';
    if (window.QRCode) {
        new QRCode(qrBox, { text: r.ref, width: 120, height: 120, colorDark: '#0d1f3c', colorLight: '#ffffff' });
    }

    setTimeout(() => window.print(), 200);
}

// ── Print: filtered report ──────────────────────────────────────────────────
function printReport() {
    const rows = getFiltered();
    document.getElementById('report-meta').textContent = `Generated ${new Date().toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short' })} — ${rows.length} record(s)`;
    document.getElementById('report-body').innerHTML = rows.map((r) => `
        <tr>
            <td>${r.ref}</td>
            <td>${r.date.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' })}</td>
            <td>${r.name}</td>
            <td>${r.ward}</td>
            <td>${typeShort(r.requestType)}</td>
            <td>${statusLabel(r.status)}</td>
            <td>${r.assignedTo || '—'}</td>
        </tr>
    `).join('');
    setTimeout(() => window.print(), 200);
}

// ── Export CSV ───────────────────────────────────────────────────────────────
function exportCsv() {
    const rows = getFiltered();
    const header = ['Reference', 'Date', 'Name', 'NIC', 'Contact', 'Ward', 'GN Division', 'Street', 'Address', 'Post Number', 'Request Type', 'Status', 'Assigned To'];
    const lines = [header.join(',')];
    rows.forEach((r) => {
        const row = [r.ref, r.date.toISOString().slice(0, 10), `"${r.name}"`, r.nic, r.contact, r.ward, `"${r.gnDivision}"`, `"${r.street}"`, `"${r.address}"`, r.postNumber, `"${r.requestType}"`, r.status, `"${r.assignedTo || ''}"`];
        lines.push(row.join(','));
    });
    const blob = new Blob([lines.join('\n')], { type: 'text/csv' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `bmc-streetlight-requests-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
    showToast('CSV exported', 'success');
}

document.addEventListener('DOMContentLoaded', async () => {
    updateDateTime();
    setInterval(updateDateTime, 60000);
    renderAdminChip();

    try {
        await refreshRequests();
    } catch (err) {
        showToast(err.message || 'Could not load street light requests from the server.', 'info');
    }
    populateFilters();
    refreshAll();
    renderActivity();

    document.getElementById('f-month').addEventListener('change', (e) => { state.month = e.target.value; state.page = 1; renderTable(); });
    document.getElementById('f-status').addEventListener('change', (e) => { state.status = e.target.value; state.page = 1; renderTable(); });
    document.getElementById('f-ward').addEventListener('change', (e) => { state.ward = e.target.value; state.page = 1; renderTable(); });
    document.getElementById('f-type').addEventListener('change', (e) => { state.type = e.target.value; state.page = 1; renderTable(); });
    document.getElementById('f-search').addEventListener('input', (e) => { state.search = e.target.value.trim(); state.page = 1; renderTable(); });

    document.getElementById('reset-filters').addEventListener('click', () => {
        state.month = 'all'; state.status = 'all'; state.ward = 'all'; state.type = 'all'; state.search = ''; state.page = 1; state.overdueOnly = false;
        document.getElementById('f-month').value = 'all';
        document.getElementById('f-status').value = 'all';
        document.getElementById('f-ward').value = 'all';
        document.getElementById('f-type').value = 'all';
        document.getElementById('f-search').value = '';
        renderTable();
    });

    document.getElementById('export-csv').addEventListener('click', exportCsv);
    document.getElementById('print-report').addEventListener('click', printReport);

    document.getElementById('overdue-action').addEventListener('click', () => {
        state.overdueOnly = true;
        state.status = 'all'; document.getElementById('f-status').value = 'all';
        state.month = 'all'; document.getElementById('f-month').value = 'all';
        state.search = ''; document.getElementById('f-search').value = '';
        state.page = 1;
        renderTable();
        document.querySelector('.table-card').scrollIntoView({ behavior: 'smooth' });
        showToast('Showing overdue requests only', 'info');
    });

    document.getElementById('assign-confirm').addEventListener('click', confirmAssign);

    document.querySelectorAll('[data-close]').forEach((btn) => {
        btn.addEventListener('click', () => closeModal(btn.dataset.close));
    });
    document.querySelectorAll('.modal-overlay').forEach((overlay) => {
        overlay.addEventListener('click', (e) => { if (e.target === overlay) overlay.classList.remove('active'); });
    });
});
