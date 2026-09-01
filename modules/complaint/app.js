/**
 * Batticaloa Municipal Council — Complaint Management Dashboard
 *
 * Backed by the real `staff` database via staff_backend/api/complaints_*.php
 * (kiosk/Complaint.html and mcweb/Complaint.html post straight into the same
 * table). Two intake paths:
 *  - Public: citizens submit via kiosk/Complaint.html or mcweb/Complaint.html.
 *  - Manual: staff log complaints received by letter/in person via the
 *    "Log Complaint" sidebar on this page.
 *
 * "Assign To" is pulled from the HRM module's own API (hrm_staff_list.php /
 * hrm_cadres_list.php) — same relationship Leave/Training/Advance Management
 * conceptually have, so HRM stays the single source of truth for who's on
 * the establishment.
 *
 * COMPLAINTS / HRM_STAFF / HRM_CADRES below are an in-memory cache of the
 * last server fetch; every render function reads from that cache
 * synchronously (via loadComplaints()/enrichedActiveStaff()) exactly as it
 * did against localStorage before, so only the load/mutate edges changed.
 */

const API_BASE = '../../../staff_backend/api/';

const CATEGORIES = ['Road', 'Drainage', 'Improper Waste Disposal', 'Unauthorized Construction', 'Street Light', 'Environmental Pollution', 'Stray Animals', 'Encroachment Issue', 'Public Market', 'Trade License', 'Neighbour / Nuisance Dispute', 'Noise Pollution', 'Other'];
const GN_SUGGESTIONS = Array.from({ length: 20 }, (_, i) => `Ward ${String(i + 1).padStart(2, '0')}`);
const PRIORITIES = ['Low', 'Medium', 'High', 'Urgent'];
const STATUSES = ['New', 'Assigned', 'Investigating', 'Solved', 'Rejected'];

// ── API helpers ─────────────────────────────────────────────────────────────
// A 401 means the PHP session has expired/never existed (the sessionStorage
// login chip can outlive it) — bounce back to the real login flow rather
// than rendering an empty, broken dashboard.
async function apiRequest(path, options = {}) {
    const response = await fetch(API_BASE + path, { credentials: 'same-origin', ...options });
    if (response.status === 401) {
        clearSession();
        window.location.href = '../../index.html';
        return new Promise(() => {}); // halt callers — navigation is already underway
    }
    const result = await response.json().catch(() => null);
    if (!response.ok || !result || !result.ok) throw new Error((result && result.message) || `HTTP ${response.status}`);
    return result.data;
}
function apiGet(path, params) {
    const qs = params ? '?' + new URLSearchParams(params).toString() : '';
    return apiRequest(path + qs);
}
function apiPost(path, body) {
    return apiRequest(path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body || {}) });
}

// ── Server-backed cache ─────────────────────────────────────────────────────
let COMPLAINTS = [];
let HRM_STAFF = [];
let HRM_CADRES = [];

async function refreshComplaints() { COMPLAINTS = await apiGet('complaints_list.php'); }
async function refreshHrmStaff() {
    try {
        [HRM_STAFF, HRM_CADRES] = await Promise.all([apiGet('hrm_staff_list.php'), apiGet('hrm_cadres_list.php')]);
    } catch (e) {
        HRM_STAFF = []; HRM_CADRES = [];
    }
}
function loadComplaints() { return COMPLAINTS; }
function enrichedActiveStaff() {
    return HRM_STAFF
        .filter((s) => s.status === 'Active')
        .map((s) => {
            const c = HRM_CADRES.find((c) => c.id === s.cadreId);
            return { ...s, postName: c ? c.post : 'Unassigned' };
        })
        .sort((a, b) => a.name.localeCompare(b.name));
}
function findStaffById(id) { return enrichedActiveStaff().find((s) => String(s.id) === String(id)); }

// ── Filter + pagination state ──────────────────────────────────────────────
const state = { month: 'all', source: 'all', status: 'all', priority: 'all', search: '', page: 1, pageSize: 10, overdueOnly: false };
let charts = {};
let activeRef = null;

// ── Clock ───────────────────────────────────────────────────────────────────
function updateDateTime() {
    const now = new Date();
    const opts = { weekday: 'short', year: 'numeric', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Colombo' };
    document.getElementById('datetime').textContent = now.toLocaleString('en-GB', opts);
}

// ── Toast ───────────────────────────────────────────────────────────────────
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

// ── Helpers ─────────────────────────────────────────────────────────────────
function escapeHtml(str) {
    const div = document.createElement('div');
    div.textContent = str == null ? '' : str;
    return div.innerHTML;
}
function todayISO() {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}
function formatDate(iso) {
    if (!iso) return '&mdash;';
    const [y, m, d] = iso.split('-').map(Number);
    return new Date(y, m - 1, d).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' });
}
function formatDateLong(iso) {
    if (!iso) return '&mdash;';
    const [y, m, d] = iso.split('-').map(Number);
    return new Date(y, m - 1, d).toLocaleDateString('en-GB', { day: '2-digit', month: 'long', year: 'numeric' });
}
function formatDateTimeIso(iso) {
    if (!iso) return '&mdash;';
    return new Date(iso).toLocaleString('en-GB', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });
}
function isOverdue(c) {
    if (!c.date) return false;
    const ageDays = Math.floor((Date.now() - new Date(c.date + 'T00:00:00').getTime()) / 86400000);
    return (c.status === 'New' || c.status === 'Assigned' || c.status === 'Investigating') && ageDays > 7;
}
function monthKey(iso) { return iso ? iso.slice(0, 7) : 'unknown'; }
function monthLabel(iso) {
    const [y, m] = iso.split('-').map(Number);
    return new Date(y, m - 1, 1).toLocaleDateString('en-GB', { month: 'short', year: 'numeric' });
}

// ── Setup selects ───────────────────────────────────────────────────────────
function populateCategorySelect() {
    document.getElementById('cp-category').innerHTML = CATEGORIES.map((c) => `<option value="${c}">${c}</option>`).join('');
}
function populateGnDatalist() {
    document.getElementById('gnListStaff').innerHTML = GN_SUGGESTIONS.map((g) => `<option value="${g}">`).join('');
}
function populateAssignSelects() {
    const staff = enrichedActiveStaff();
    const sidebarSel = document.getElementById('cp-assign');
    if (!staff.length) {
        sidebarSel.innerHTML = '<option value="">Unassigned (no active staff in HRM yet)</option>';
    } else {
        sidebarSel.innerHTML = '<option value="">Unassigned</option>' + staff.map((s) => `<option value="${s.id}">${escapeHtml(s.name)} — ${escapeHtml(s.postName)}</option>`).join('');
    }
}
function populateMonthFilter() {
    const months = Array.from(new Set(loadComplaints().map((c) => monthKey(c.date)))).sort().reverse();
    const select = document.getElementById('f-month');
    const prev = select.value || 'all';
    select.innerHTML = '<option value="all">All Time</option>' + months.map((m) => `<option value="${m}">${monthLabel(m)}</option>`).join('');
    select.value = (prev === 'all' || months.includes(prev)) ? prev : 'all';
}

// ── Log Complaint (manual/letter intake — the everyday staff action) ───────
function resetComplaintForm() {
    document.getElementById('complaintForm').reset();
    document.getElementById('complaintId').value = '';
    document.getElementById('cp-date').value = todayISO();
    document.getElementById('cp-priority').value = 'Medium';
}

async function handleComplaintSubmit(e) {
    e.preventDefault();
    const name = document.getElementById('cp-name').value.trim();
    const phone = document.getElementById('cp-phone').value.trim();
    const nic = document.getElementById('cp-nic').value.trim();
    const address = document.getElementById('cp-address').value.trim();
    const opName = document.getElementById('op-name').value.trim();
    const opPhone = document.getElementById('op-phone').value.trim();
    const opNic = document.getElementById('op-nic').value.trim();
    const opAddress = document.getElementById('op-address').value.trim();
    const date = document.getElementById('cp-date').value;
    const gnDivision = document.getElementById('cp-gn').value.trim();
    const category = document.getElementById('cp-category').value;
    const title = document.getElementById('cp-title').value.trim();
    const description = document.getElementById('cp-desc').value.trim();
    const priority = document.getElementById('cp-priority').value;
    const assignId = document.getElementById('cp-assign').value;

    if (!name || !phone || !date || !gnDivision || !category || !title) {
        showToast('Please fill Complainer Name/Phone, Date, GN Division, Category and Title.', 'info');
        return;
    }

    const submitBtn = document.getElementById('btnSubmitComplaint');
    submitBtn.disabled = true;
    try {
        const data = await apiPost('complaints_log_manual.php', {
            name, whatsapp: phone, nic, address,
            opponentName: opName, opponentPhone: opPhone, opponentNic: opNic, opponentAddress: opAddress,
            gnDivision, category, title, description, priority, date,
            assignedStaffId: assignId || null,
        });
        await refreshComplaints();
        showToast(`${data.ref} logged`, 'success');
        resetComplaintForm();
        refreshAll();
    } catch (err) {
        showToast(err.message || 'Could not log complaint.', 'info');
    } finally {
        submitBtn.disabled = false;
    }
}

// ── Derived / filters ───────────────────────────────────────────────────────
function getFiltered() {
    return loadComplaints().filter((c) => {
        if (state.overdueOnly && !isOverdue(c)) return false;
        if (state.month !== 'all' && monthKey(c.date) !== state.month) return false;
        if (state.source !== 'all' && c.source !== state.source) return false;
        if (state.status !== 'all' && c.status !== state.status) return false;
        if (state.priority !== 'all' && c.priority !== state.priority) return false;
        if (state.search) {
            const q = state.search.toLowerCase();
            if (!(c.ref || '').toLowerCase().includes(q) && !c.complainer.name.toLowerCase().includes(q) && !c.complainer.phone.includes(q)) return false;
        }
        return true;
    }).sort((a, b) => (b.date || '').localeCompare(a.date || '') || (b.createdAt || '').localeCompare(a.createdAt || ''));
}

// ── KPIs ────────────────────────────────────────────────────────────────────
function renderKpis() {
    const all = loadComplaints();
    const total = all.length;
    const assigned = all.filter((c) => c.status === 'Assigned').length;
    const solved = all.filter((c) => c.status === 'Solved').length;
    const rejected = all.filter((c) => c.status === 'Rejected').length;
    const unsolved = total - solved - rejected;

    document.getElementById('kpi-total').textContent = total;
    document.getElementById('kpi-assigned').textContent = assigned;
    document.getElementById('kpi-unsolved').textContent = unsolved;
    document.getElementById('kpi-solved').textContent = solved;
    const rate = total ? Math.round((solved / total) * 100) : 0;
    document.getElementById('kpi-solved-rate').textContent = `${rate}% resolution rate`;

    const overdue = all.filter(isOverdue);
    const banner = document.getElementById('overdue-banner');
    document.getElementById('overdue-count').textContent = overdue.length;
    banner.classList.toggle('hidden', overdue.length === 0);
}

// ── Charts ──────────────────────────────────────────────────────────────────
const CHART_COLORS = { primary: '#1a2e5a', gold: '#c9a227', success: '#2e7d4f', warning: '#e67e22', danger: '#c0392b', info: '#2980b9', purple: '#6c4fa1', light: '#dde3ef' };

function buildTrendData() {
    const all = loadComplaints();
    const buckets = {};
    const now = new Date();
    for (let i = 5; i >= 0; i--) {
        const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
        const k = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
        buckets[k] = { label: monthLabel(k), submitted: 0, solved: 0 };
    }
    all.forEach((c) => {
        const k = monthKey(c.date);
        if (buckets[k]) {
            buckets[k].submitted++;
            if (c.status === 'Solved') buckets[k].solved++;
        }
    });
    const keys = Object.keys(buckets);
    return {
        labels: keys.map((k) => buckets[k].label),
        submitted: keys.map((k) => buckets[k].submitted),
        solved: keys.map((k) => buckets[k].solved),
    };
}

function renderTrendChart() {
    if (typeof Chart === 'undefined') return;
    const data = buildTrendData();
    const ctx = document.getElementById('trendChart');
    if (charts.trend) charts.trend.destroy();
    charts.trend = new Chart(ctx, {
        type: 'line',
        data: {
            labels: data.labels,
            datasets: [
                { label: 'Submitted', data: data.submitted, borderColor: CHART_COLORS.primary, backgroundColor: 'rgba(26,46,90,0.08)', fill: true, tension: 0.35, pointRadius: 3 },
                { label: 'Solved', data: data.solved, borderColor: CHART_COLORS.success, backgroundColor: 'rgba(46,125,79,0.08)', fill: true, tension: 0.35, pointRadius: 3 },
            ],
        },
        options: {
            responsive: true, maintainAspectRatio: false,
            plugins: { legend: { position: 'bottom', labels: { usePointStyle: true, boxWidth: 8, font: { family: 'Inter', size: 11 } } } },
            scales: {
                x: { grid: { display: false }, ticks: { font: { family: 'Inter', size: 11 } } },
                y: { beginAtZero: true, ticks: { precision: 0, font: { family: 'Inter', size: 11 } }, grid: { color: '#eef1f6' } },
            },
        },
    });
}

function renderStatusChart() {
    if (typeof Chart === 'undefined') return;
    const all = loadComplaints();
    const counts = { New: 0, Assigned: 0, Investigating: 0, Solved: 0, Rejected: 0 };
    all.forEach((c) => { if (counts[c.status] !== undefined) counts[c.status]++; });
    const ctx = document.getElementById('statusChart');
    if (charts.status) charts.status.destroy();
    charts.status = new Chart(ctx, {
        type: 'doughnut',
        data: {
            labels: ['New', 'Assigned', 'Investigating', 'Solved', 'Rejected'],
            datasets: [{
                data: [counts.New, counts.Assigned, counts.Investigating, counts.Solved, counts.Rejected],
                backgroundColor: [CHART_COLORS.info, CHART_COLORS.gold, CHART_COLORS.purple, CHART_COLORS.success, CHART_COLORS.danger],
                borderWidth: 2, borderColor: '#fff',
            }],
        },
        options: {
            responsive: true, maintainAspectRatio: false, cutout: '68%',
            plugins: { legend: { position: 'bottom', labels: { usePointStyle: true, boxWidth: 8, font: { family: 'Inter', size: 11 } } } },
        },
    });
}

function renderCategoryChart() {
    if (typeof Chart === 'undefined') return;
    const all = loadComplaints();
    const counts = {};
    all.forEach((c) => { counts[c.category] = (counts[c.category] || 0) + 1; });
    const sorted = Object.entries(counts).sort((a, b) => b[1] - a[1]).slice(0, 6);
    const ctx = document.getElementById('categoryChart');
    if (charts.category) charts.category.destroy();
    charts.category = new Chart(ctx, {
        type: 'bar',
        data: {
            labels: sorted.map((s) => s[0]),
            datasets: [{ data: sorted.map((s) => s[1]), backgroundColor: CHART_COLORS.primary, borderRadius: 5, maxBarThickness: 18 }],
        },
        options: {
            indexAxis: 'y', responsive: true, maintainAspectRatio: false,
            plugins: { legend: { display: false } },
            scales: {
                x: { beginAtZero: true, ticks: { precision: 0, font: { size: 10 } }, grid: { color: '#eef1f6' } },
                y: { ticks: { font: { size: 10 } }, grid: { display: false } },
            },
        },
    });
}

function renderPriorityChart() {
    if (typeof Chart === 'undefined') return;
    const all = loadComplaints();
    const counts = { Low: 0, Medium: 0, High: 0, Urgent: 0 };
    all.forEach((c) => { if (counts[c.priority] !== undefined) counts[c.priority]++; });
    const ctx = document.getElementById('priorityChart');
    if (charts.priority) charts.priority.destroy();
    charts.priority = new Chart(ctx, {
        type: 'doughnut',
        data: {
            labels: Object.keys(counts),
            datasets: [{
                data: Object.values(counts),
                backgroundColor: ['#27ae60', CHART_COLORS.gold, CHART_COLORS.warning, CHART_COLORS.danger],
                borderWidth: 2, borderColor: '#fff',
            }],
        },
        options: {
            responsive: true, maintainAspectRatio: false, cutout: '60%',
            plugins: { legend: { position: 'bottom', labels: { usePointStyle: true, boxWidth: 8, font: { family: 'Inter', size: 10 } } } },
        },
    });
}

function renderWardChart() {
    if (typeof Chart === 'undefined') return;
    const all = loadComplaints();
    const counts = {};
    all.forEach((c) => { counts[c.gnDivision] = (counts[c.gnDivision] || 0) + 1; });
    const sorted = Object.entries(counts).sort((a, b) => b[1] - a[1]).slice(0, 6);
    const ctx = document.getElementById('wardChart');
    if (charts.ward) charts.ward.destroy();
    charts.ward = new Chart(ctx, {
        type: 'bar',
        data: {
            labels: sorted.map((s) => s[0]),
            datasets: [{ data: sorted.map((s) => s[1]), backgroundColor: CHART_COLORS.gold, borderRadius: 5, maxBarThickness: 18 }],
        },
        options: {
            indexAxis: 'y', responsive: true, maintainAspectRatio: false,
            plugins: { legend: { display: false } },
            scales: {
                x: { beginAtZero: true, ticks: { precision: 0, font: { size: 10 } }, grid: { color: '#eef1f6' } },
                y: { ticks: { font: { size: 10 } }, grid: { display: false } },
            },
        },
    });
}

function renderAllCharts() {
    renderTrendChart();
    renderStatusChart();
    renderCategoryChart();
    renderPriorityChart();
    renderWardChart();
}

// ── Table ───────────────────────────────────────────────────────────────────
function statusClass(s) { return 'st-' + s; }
function priorityClass(p) { return { Low: 'pri-low', Medium: 'pri-medium', High: 'pri-high', Urgent: 'pri-urgent' }[p]; }
function sourceClass(s) { return s === 'Public' ? 'src-public' : 'src-manual'; }

function renderTable() {
    const filtered = getFiltered();
    const totalPages = Math.max(1, Math.ceil(filtered.length / state.pageSize));
    state.page = Math.min(state.page, totalPages);
    const startIdx = (state.page - 1) * state.pageSize;
    const pageItems = filtered.slice(startIdx, startIdx + state.pageSize);

    document.getElementById('table-count').textContent = `${filtered.length} record${filtered.length === 1 ? '' : 's'}`;

    const tbody = document.getElementById('table-body');
    if (!pageItems.length) {
        tbody.innerHTML = `<tr><td colspan="10" style="text-align:center;padding:40px;color:var(--text-light);">No complaints match these filters.</td></tr>`;
    } else {
        tbody.innerHTML = pageItems.map((c) => `
            <tr>
                <td class="ref-cell">${escapeHtml(c.ref)}</td>
                <td>${formatDate(c.date)}${isOverdue(c) ? '<span class="overdue-flag">OVERDUE</span>' : ''}</td>
                <td><span class="badge ${sourceClass(c.source)}">${c.source === 'Public' ? 'Web' : 'Letter'}</span></td>
                <td class="citizen-cell"><strong>${escapeHtml(c.complainer.name)}</strong><span>${escapeHtml(c.complainer.phone)}</span></td>
                <td class="cat-cell">${escapeHtml(c.category)}<small>${escapeHtml(c.title)}</small></td>
                <td>${escapeHtml(c.gnDivision)}</td>
                <td><span class="badge ${priorityClass(c.priority)}">${c.priority}</span></td>
                <td>
                    <select class="status-select ${statusClass(c.status)}" onchange="changeStatus('${c.ref}', this.value)">
                        ${STATUSES.map((s) => `<option value="${s}" ${c.status === s ? 'selected' : ''}>${s}</option>`).join('')}
                    </select>
                </td>
                <td class="assigned-cell ${c.assignedTo ? '' : 'unassigned'}">${c.assignedTo ? `<strong>${escapeHtml(c.assignedTo)}</strong>` : 'Unassigned'}</td>
                <td>
                    <div class="action-cell">
                        <button class="icon-btn whatsapp" title="Send WhatsApp update" onclick="sendWhatsApp('${c.ref}')"><i class="fab fa-whatsapp"></i></button>
                        <button class="icon-btn assign" title="Assign officer" onclick="openAssign('${c.ref}')"><i class="fas fa-user-plus"></i></button>
                        <button class="icon-btn view" title="View details" onclick="openView('${c.ref}')"><i class="fas fa-eye"></i></button>
                        <button class="icon-btn del" title="Delete" onclick="requestDelete('${c.ref}')"><i class="fas fa-trash"></i></button>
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

// ── Refresh everything that depends on the complaints cache ────────────────
function refreshAll() {
    populateMonthFilter();
    populateAssignSelects();
    renderKpis();
    renderAllCharts();
    renderTable();
}

// ── Actions: WhatsApp ───────────────────────────────────────────────────────
function sendWhatsApp(ref) {
    const c = loadComplaints().find((x) => x.ref === ref);
    if (!c) return;
    const statusLabel = {
        New: 'received and pending assignment', Assigned: 'assigned to an officer and being reviewed',
        Investigating: 'under investigation', Solved: 'marked as resolved', Rejected: 'closed',
    }[c.status];
    const message = `Hello ${c.complainer.name}, this is Batticaloa Municipal Council regarding your complaint ${c.ref} (${c.category}). Current status: your complaint has been ${statusLabel}. Thank you for your patience.`;
    const phone = c.complainer.phone.replace(/[^\d]/g, '');
    const url = `https://wa.me/${phone}?text=${encodeURIComponent(message)}`;
    window.open(url, '_blank');
    showToast(`WhatsApp opened for ${c.complainer.name}`, 'success');
}

// ── Actions: Assign ─────────────────────────────────────────────────────────
async function openAssign(ref) {
    activeRef = ref;
    const c = loadComplaints().find((x) => x.ref === ref);
    document.getElementById('assign-ref-label').textContent = `Reference: ${c.ref} — ${c.complainer.name}`;
    await refreshHrmStaff();
    const staff = enrichedActiveStaff();
    const select = document.getElementById('assign-officer');
    if (!staff.length) {
        select.innerHTML = '<option value="">No active staff in HRM yet</option>';
    } else {
        select.innerHTML = staff.map((s) => `<option value="${s.id}" ${String(c.assignedStaffId) === String(s.id) ? 'selected' : ''}>${escapeHtml(s.name)} (${escapeHtml(s.postName)})</option>`).join('');
    }
    document.getElementById('assign-note').value = '';
    document.getElementById('modal-assign').classList.add('active');
}

async function confirmAssign() {
    const staffId = document.getElementById('assign-officer').value;
    const staff = findStaffById(staffId);
    if (!staff) { showToast('Choose an officer to assign.', 'info'); return; }
    const note = document.getElementById('assign-note').value.trim();

    const btn = document.getElementById('assign-confirm');
    btn.disabled = true;
    try {
        await apiPost('complaints_assign.php', { ref: activeRef, staffId: staff.id, note });
        await refreshComplaints();
        closeModal('modal-assign');
        refreshAll();
        showToast(`${activeRef} assigned to ${staff.name}`, 'success');
    } catch (err) {
        showToast(err.message || 'Could not assign officer.', 'info');
    } finally {
        btn.disabled = false;
    }
}

// ── Actions: Status change ──────────────────────────────────────────────────
async function changeStatus(ref, newStatus) {
    try {
        await apiPost('complaints_update_status.php', { ref, status: newStatus });
        await refreshComplaints();
        refreshAll();
        showToast(`${ref} marked as ${newStatus}`, 'success');
    } catch (err) {
        showToast(err.message || 'Could not update status.', 'info');
        refreshAll(); // revert the <select> back to the server's actual value
    }
}

// ── Actions: Report ──────────────────────────────────────────────────────────
function renderReportTimeline(c) {
    const items = [...(c.reportHistory || [])].reverse();
    document.getElementById('report-timeline').innerHTML = items.map((h) => `
        <li><div class="t-status">Report Update</div><div class="t-note">${escapeHtml(h.note)}</div><div class="t-time">${formatDateTimeIso(h.at)}</div></li>
    `).join('');
}

async function saveReport() {
    if (!activeRef) return;
    const note = document.getElementById('report-input').value.trim();
    if (!note) { showToast('Enter report text before saving.', 'info'); return; }

    const btn = document.getElementById('btnSaveReport');
    btn.disabled = true;
    try {
        await apiPost('complaints_add_report.php', { ref: activeRef, note });
        await refreshComplaints();
        document.getElementById('report-input').value = '';
        const c = loadComplaints().find((x) => x.ref === activeRef);
        if (c) renderReportTimeline(c);
        showToast('Report saved', 'success');
        renderTable();
    } catch (err) {
        showToast(err.message || 'Could not save report.', 'info');
    } finally {
        btn.disabled = false;
    }
}

// ── Actions: View ───────────────────────────────────────────────────────────
function openView(ref) {
    activeRef = ref;
    const c = loadComplaints().find((x) => x.ref === ref);
    if (!c) return;
    document.getElementById('view-ref-label').textContent = `Reference: ${c.ref} · ${c.source === 'Public' ? 'Submitted via website' : 'Logged from letter/in person'}`;

    document.getElementById('view-complainer-grid').innerHTML = `
        <div class="detail-label">Name</div><div class="detail-value">${escapeHtml(c.complainer.name)}</div>
        <div class="detail-label">Phone</div><div class="detail-value">${escapeHtml(c.complainer.phone)}</div>
        <div class="detail-label">NIC</div><div class="detail-value">${escapeHtml(c.complainer.nic) || '&mdash;'}</div>
        <div class="detail-label">Address</div><div class="detail-value">${escapeHtml(c.complainer.address) || '&mdash;'}</div>
    `;

    const op = c.opponent || {};
    if (op.name || op.phone || op.nic || op.address) {
        document.getElementById('view-opponent-grid').innerHTML = `
            <div class="detail-label">Name</div><div class="detail-value">${escapeHtml(op.name) || '&mdash;'}</div>
            <div class="detail-label">Phone</div><div class="detail-value">${escapeHtml(op.phone) || '&mdash;'}</div>
            <div class="detail-label">NIC</div><div class="detail-value">${escapeHtml(op.nic) || '&mdash;'}</div>
            <div class="detail-label">Address</div><div class="detail-value">${escapeHtml(op.address) || '&mdash;'}</div>
        `;
    } else {
        document.getElementById('view-opponent-grid').innerHTML = `<div class="detail-value" style="color:var(--text-light);grid-column:1/-1;">No details provided — not applicable to this complaint.</div>`;
    }

    document.getElementById('view-detail-grid').innerHTML = `
        <div class="detail-label">Title</div><div class="detail-value">${escapeHtml(c.title)}</div>
        <div class="detail-label">Category</div><div class="detail-value">${escapeHtml(c.category)}</div>
        <div class="detail-label">GN Division</div><div class="detail-value">${escapeHtml(c.gnDivision)}</div>
        <div class="detail-label">Priority</div><div class="detail-value"><span class="badge ${priorityClass(c.priority)}">${c.priority}</span></div>
        <div class="detail-label">Status</div><div class="detail-value">${c.status}</div>
        <div class="detail-label">Assigned To</div><div class="detail-value">${escapeHtml(c.assignedTo) || 'Unassigned'}</div>
        <div class="detail-label">Date</div><div class="detail-value">${formatDateLong(c.date)}</div>
    `;
    document.getElementById('view-description').textContent = c.description || 'No additional description provided.';

    document.getElementById('report-input').value = '';
    renderReportTimeline(c);

    document.getElementById('modal-view').classList.add('active');
}

// ── Actions: Delete ──────────────────────────────────────────────────────────
function requestDelete(ref) {
    activeRef = ref;
    document.getElementById('modal-delete').classList.add('active');
}
async function confirmDeleteComplaint() {
    if (!activeRef) return;
    const btn = document.getElementById('delete-confirm');
    btn.disabled = true;
    try {
        await apiPost('complaints_delete.php', { ref: activeRef });
        await refreshComplaints();
        closeModal('modal-delete');
        closeModal('modal-view');
        showToast(`${activeRef} deleted`, 'info');
        activeRef = null;
        refreshAll();
    } catch (err) {
        showToast(err.message || 'Could not delete complaint.', 'info');
    } finally {
        btn.disabled = false;
    }
}

// ── Modal close ──────────────────────────────────────────────────────────────
function closeModal(id) { document.getElementById(id).classList.remove('active'); }

// ── Export CSV ───────────────────────────────────────────────────────────────
function exportCsv() {
    const rows = getFiltered();
    const header = ['Reference', 'Date', 'Source', 'Complainer Name', 'Complainer Phone', 'Complainer NIC', 'Opponent Name', 'GN Division', 'Category', 'Title', 'Priority', 'Status', 'Assigned To'];
    const lines = [header.join(',')];
    rows.forEach((c) => {
        const row = [c.ref, c.date, c.source, `"${c.complainer.name}"`, c.complainer.phone, c.complainer.nic || '', `"${(c.opponent && c.opponent.name) || ''}"`, `"${c.gnDivision}"`, `"${c.category}"`, `"${c.title}"`, c.priority, c.status, `"${c.assignedTo || ''}"`];
        lines.push(row.join(','));
    });
    const blob = new Blob([lines.join('\n')], { type: 'text/csv' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `bmc-complaints-${todayISO()}.csv`;
    a.click();
    URL.revokeObjectURL(url);
    showToast('CSV exported', 'success');
}

// ── Wire up ──────────────────────────────────────────────────────────────────
document.addEventListener('DOMContentLoaded', async () => {
    updateDateTime();
    setInterval(updateDateTime, 60000);

    populateCategorySelect();
    populateGnDatalist();
    resetComplaintForm();

    try {
        await Promise.all([refreshComplaints(), refreshHrmStaff()]);
    } catch (err) {
        showToast(err.message || 'Could not load complaints from the server.', 'info');
    }
    refreshAll();

    document.getElementById('complaintForm').addEventListener('submit', handleComplaintSubmit);
    document.getElementById('btnClearComplaint').addEventListener('click', () => setTimeout(resetComplaintForm, 0));
    document.getElementById('btnToggleSidebar').addEventListener('click', () => document.getElementById('shell').classList.toggle('sidebar-collapsed'));

    document.getElementById('f-month').addEventListener('change', (e) => { state.month = e.target.value; state.page = 1; renderTable(); });
    document.getElementById('f-source').addEventListener('change', (e) => { state.source = e.target.value; state.page = 1; renderTable(); });
    document.getElementById('f-status').addEventListener('change', (e) => { state.status = e.target.value; state.page = 1; renderTable(); });
    document.getElementById('f-priority').addEventListener('change', (e) => { state.priority = e.target.value; state.page = 1; renderTable(); });
    document.getElementById('f-search').addEventListener('input', (e) => { state.search = e.target.value.trim(); state.page = 1; renderTable(); });

    document.getElementById('reset-filters').addEventListener('click', () => {
        state.month = 'all'; state.source = 'all'; state.status = 'all'; state.priority = 'all'; state.search = ''; state.page = 1; state.overdueOnly = false;
        document.getElementById('f-month').value = 'all';
        document.getElementById('f-source').value = 'all';
        document.getElementById('f-status').value = 'all';
        document.getElementById('f-priority').value = 'all';
        document.getElementById('f-search').value = '';
        renderTable();
    });

    document.getElementById('export-csv').addEventListener('click', exportCsv);

    document.getElementById('overdue-action').addEventListener('click', () => {
        state.overdueOnly = true;
        state.status = 'all'; document.getElementById('f-status').value = 'all';
        state.month = 'all'; document.getElementById('f-month').value = 'all';
        state.search = ''; document.getElementById('f-search').value = '';
        state.page = 1;
        renderTable();
        document.querySelector('.table-card').scrollIntoView({ behavior: 'smooth' });
        showToast('Showing overdue complaints only', 'info');
    });

    document.getElementById('assign-confirm').addEventListener('click', confirmAssign);
    document.getElementById('btnSaveReport').addEventListener('click', saveReport);
    document.getElementById('btnViewWhatsapp').addEventListener('click', () => sendWhatsApp(activeRef));
    document.getElementById('btnDeleteFromView').addEventListener('click', () => requestDelete(activeRef));
    document.getElementById('delete-confirm').addEventListener('click', confirmDeleteComplaint);

    document.querySelectorAll('[data-close]').forEach((btn) => {
        btn.addEventListener('click', () => closeModal(btn.dataset.close));
    });
    document.querySelectorAll('.modal-overlay').forEach((overlay) => {
        overlay.addEventListener('click', (e) => { if (e.target === overlay) overlay.classList.remove('active'); });
    });
});
