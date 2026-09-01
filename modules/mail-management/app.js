/**
 * Batticaloa MC Staff Portal — Mail Management (Admin branch).
 * Backed by the real `staff` database via staff_backend/api/mail_records_*.php.
 *
 * Covers incoming correspondence received by Post, By Hand, or E-mail —
 * from the Public, Government organizations, or internally — and
 * addressed to the Mayor, Commissioner, or any branch/officer. Each
 * entry gets an auto-numbered Mail No. (server-generated) and moves
 * through a simple Pending → Forwarded → Actioned → Closed workflow
 * with a history trail.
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

const BRANCHES = ['Admin', 'AR', 'MR', 'ET', 'Acct', 'PLU', 'Health', 'Works', "Mayor's Office", "Commissioner's Office", 'Secretariat', 'Other'];

const STATUSES = ['Pending', 'Forwarded', 'Actioned', 'Closed'];
const STATUS_COLOR = { Pending: 'warning', Forwarded: 'info', Actioned: 'purple', Closed: 'success' };

const state = {
    search: '',
    branchFilter: 'all',
    statusFilter: 'all',
    modeFilter: 'all',
    activeId: null,
    pendingDeleteId: null,
};

let branchChart, statusChart, modeChart;

/* ---------------------------------------------------------------
   Data cache
   --------------------------------------------------------------- */
let MAIL = [];
async function refreshMail() { MAIL = await apiGet('mail_records_list.php'); }
function loadMail() { return MAIL; }

/* ---------------------------------------------------------------
   Helpers
   --------------------------------------------------------------- */
function escapeHtml(str) {
    const div = document.createElement('div');
    div.textContent = str == null ? '' : str;
    return div.innerHTML;
}
function todayISO() {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}
function nowHHMM() {
    const d = new Date();
    return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}
function statusBadgeClass(status) { return 'st-' + (STATUS_COLOR[status] || 'info'); }
function formatDate(iso) {
    if (!iso) return '&mdash;';
    const [y, m, d] = iso.split('-').map(Number);
    return new Date(y, m - 1, d).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' });
}
function formatTime12(hhmm) {
    if (!hhmm) return '';
    let [h, m] = hhmm.split(':').map(Number);
    const ampm = h >= 12 ? 'PM' : 'AM';
    h = h % 12 || 12;
    return `${h}:${String(m).padStart(2, '0')} ${ampm}`;
}
function formatDateTimeIso(iso) {
    if (!iso) return '&mdash;';
    return new Date(iso).toLocaleString('en-GB', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });
}

function filteredMail() {
    const q = state.search.trim().toLowerCase();
    return loadMail()
        .filter((m) => state.branchFilter === 'all' || m.branch === state.branchFilter)
        .filter((m) => state.statusFilter === 'all' || m.status === state.statusFilter)
        .filter((m) => state.modeFilter === 'all' || m.mode === state.modeFilter)
        .filter((m) => !q || m.mailNo.toLowerCase().includes(q) || m.from.toLowerCase().includes(q) || m.to.toLowerCase().includes(q) || m.subject.toLowerCase().includes(q))
        .sort((a, b) => (b.date + b.time).localeCompare(a.date + a.time));
}

/* ---------------------------------------------------------------
   Toast
   --------------------------------------------------------------- */
function showToast(type, iconClass, message) {
    const container = document.getElementById('toastContainer');
    const toast = document.createElement('div');
    toast.className = `toast ${type}`;
    toast.innerHTML = `<i class="${iconClass}"></i><span>${message}</span>`;
    container.appendChild(toast);
    setTimeout(() => {
        toast.style.animation = 'toastOut 0.25s ease-in forwards';
        setTimeout(() => toast.remove(), 250);
    }, 2800);
}

/* ---------------------------------------------------------------
   Table
   --------------------------------------------------------------- */
function renderTable(list) {
    const tbody = document.getElementById('tableBody');
    if (!list.length) {
        tbody.innerHTML = `<tr><td colspan="9" class="empty-state"><i class="fas fa-envelope-open" style="font-size:1.4rem;display:block;margin-bottom:8px;color:var(--text-light);"></i>No mail records found.</td></tr>`;
        return;
    }
    tbody.innerHTML = list.map((m) => `
        <tr data-open="${m.id}">
            <td class="mail-no-cell">${escapeHtml(m.mailNo)}</td>
            <td class="datetime-cell">${formatDate(m.date)}<br>${formatTime12(m.time)}</td>
            <td>${escapeHtml(m.from)}</td>
            <td>${escapeHtml(m.to)}</td>
            <td class="subject-cell" title="${escapeHtml(m.subject)}">${escapeHtml(m.subject)}</td>
            <td>${escapeHtml(m.branch)}</td>
            <td>${escapeHtml(m.receivedBy)}</td>
            <td>
                <span class="badge ${statusBadgeClass(m.status)}">${escapeHtml(m.status)}</span>
                ${m.priority === 'Urgent' ? '<br><span class="badge urgent-badge" style="margin-top:4px;"><i class="fas fa-bolt"></i> Urgent</span>' : ''}
            </td>
            <td>
                <div class="action-cell">
                    <button class="icon-btn edit" data-edit="${m.id}" title="Edit"><i class="fas fa-pen"></i></button>
                    <button class="icon-btn del" data-del="${m.id}" title="Delete"><i class="fas fa-trash"></i></button>
                </div>
            </td>
        </tr>
    `).join('');

    tbody.querySelectorAll('[data-open]').forEach((row) => row.addEventListener('click', (e) => {
        if (e.target.closest('[data-del]') || e.target.closest('[data-edit]')) return;
        openProcessModal(Number(row.dataset.open));
    }));
    tbody.querySelectorAll('[data-del]').forEach((btn) => btn.addEventListener('click', (e) => { e.stopPropagation(); requestDelete(Number(btn.dataset.del)); }));
    tbody.querySelectorAll('[data-edit]').forEach((btn) => btn.addEventListener('click', (e) => { e.stopPropagation(); loadIntoForm(Number(btn.dataset.edit)); }));
}

/* ---------------------------------------------------------------
   KPIs
   --------------------------------------------------------------- */
function renderKpis(all) {
    const today = todayISO();
    document.getElementById('kpiTotal').textContent = all.length;
    document.getElementById('kpiToday').textContent = all.filter((m) => m.date === today).length;
    document.getElementById('kpiPending').textContent = all.filter((m) => m.status === 'Pending').length;
    document.getElementById('kpiUrgent').textContent = all.filter((m) => m.priority === 'Urgent' && m.status !== 'Closed').length;
}

/* ---------------------------------------------------------------
   Charts
   --------------------------------------------------------------- */
function renderCharts(all) {
    if (typeof Chart === 'undefined') return;

    const branchCounts = BRANCHES.map((b) => all.filter((m) => m.branch === b).length);
    const hasBranchData = BRANCHES.some((_, i) => branchCounts[i] > 0);
    const bctx = document.getElementById('branchChart');
    if (branchChart) branchChart.destroy();
    branchChart = new Chart(bctx, {
        type: 'bar',
        data: { labels: BRANCHES, datasets: [{ label: 'Mail', data: branchCounts, backgroundColor: '#1a2e5a', borderRadius: 5, maxBarThickness: 28 }] },
        options: {
            responsive: true, maintainAspectRatio: false,
            plugins: { legend: { display: false } },
            scales: { y: { beginAtZero: true, ticks: { precision: 0, font: { size: 10 } } }, x: { ticks: { font: { size: 9 } } } },
        },
    });
    if (!hasBranchData) { /* still renders an empty axis — fine */ }

    const statusCounts = STATUSES.map((s) => all.filter((m) => m.status === s).length);
    const statusColors = ['#e67e22', '#2980b9', '#6c4fa1', '#2e7d4f'];
    const sctx = document.getElementById('statusChart');
    if (statusChart) statusChart.destroy();
    statusChart = new Chart(sctx, {
        type: 'doughnut',
        data: { labels: STATUSES, datasets: [{ data: statusCounts, backgroundColor: statusColors, borderWidth: 0 }] },
        options: { responsive: true, maintainAspectRatio: false, plugins: { legend: { position: 'bottom', labels: { font: { size: 10 }, boxWidth: 10 } } } },
    });

    const modes = ['Post', 'By Hand', 'E-mail'];
    const modeCounts = modes.map((mo) => all.filter((m) => m.mode === mo).length);
    const mctx = document.getElementById('modeChart');
    if (modeChart) modeChart.destroy();
    modeChart = new Chart(mctx, {
        type: 'doughnut',
        data: { labels: modes, datasets: [{ data: modeCounts, backgroundColor: ['#c9a227', '#2980b9', '#6c4fa1'], borderWidth: 0 }] },
        options: { responsive: true, maintainAspectRatio: false, plugins: { legend: { position: 'bottom', labels: { font: { size: 10 }, boxWidth: 10 } } } },
    });
}

/* ---------------------------------------------------------------
   Add / Edit form
   --------------------------------------------------------------- */
function populateBranchSelects() {
    const opts = BRANCHES.map((b) => `<option value="${escapeHtml(b)}">${escapeHtml(b)}</option>`).join('');
    document.getElementById('m-branch').innerHTML = opts;
    document.getElementById('branchFilter').innerHTML = '<option value="all">All Branches</option>' + opts;
}
function populateStatusFilter() {
    document.getElementById('statusFilter').innerHTML = '<option value="all">All Statuses</option>' + STATUSES.map((s) => `<option value="${escapeHtml(s)}">${escapeHtml(s)}</option>`).join('');
}
function populateModeFilter() {
    const modes = ['Post', 'By Hand', 'E-mail'];
    document.getElementById('modeFilter').innerHTML = '<option value="all">All Modes</option>' + modes.map((m) => `<option value="${escapeHtml(m)}">${escapeHtml(m)}</option>`).join('');
}
function populateStatusSelect() {
    document.getElementById('p-status').innerHTML = STATUSES.map((s) => `<option value="${escapeHtml(s)}">${escapeHtml(s)}</option>`).join('');
}

function resetForm() {
    document.getElementById('mailForm').reset();
    document.getElementById('mailId').value = '';
    document.getElementById('editBanner').classList.remove('visible');
    document.getElementById('btnSubmit').innerHTML = '<i class="fas fa-check"></i> Log Mail';
    document.getElementById('m-date').value = todayISO();
    document.getElementById('m-time').value = nowHHMM();
    const session = getSessionSafe();
    document.getElementById('m-receivedby').value = session ? session.username : '';
}

function getSessionSafe() {
    try { return JSON.parse(sessionStorage.getItem('bmc_staff_session') || 'null'); } catch (e) { return null; }
}

function loadIntoForm(id) {
    id = Number(id);
    const m = loadMail().find((x) => Number(x.id) === id);
    if (!m) return;
    document.getElementById('mailId').value = m.id;
    document.getElementById('m-date').value = m.date;
    document.getElementById('m-time').value = m.time;
    document.getElementById('m-mode').value = m.mode;
    document.getElementById('m-sendertype').value = m.senderType;
    document.getElementById('m-from').value = m.from;
    document.getElementById('m-to').value = m.to;
    document.getElementById('m-subject').value = m.subject;
    document.getElementById('m-branch').value = m.branch;
    document.getElementById('m-priority').value = m.priority;
    document.getElementById('m-receivedby').value = m.receivedBy;
    document.getElementById('m-remarks').value = m.remarks || '';
    document.getElementById('editBanner').classList.add('visible');
    document.getElementById('btnSubmit').innerHTML = '<i class="fas fa-check"></i> Update Mail Record';
    closeProcessModal();
    document.getElementById('formSidebar').scrollIntoView({ behavior: 'smooth', block: 'start' });
}

async function handleFormSubmit(e) {
    e.preventDefault();
    const id = document.getElementById('mailId').value;
    const date = document.getElementById('m-date').value;
    const time = document.getElementById('m-time').value;
    const mode = document.getElementById('m-mode').value;
    const senderType = document.getElementById('m-sendertype').value;
    const from = document.getElementById('m-from').value.trim();
    const to = document.getElementById('m-to').value.trim();
    const subject = document.getElementById('m-subject').value.trim();
    const branch = document.getElementById('m-branch').value;
    const priority = document.getElementById('m-priority').value;
    const receivedBy = document.getElementById('m-receivedby').value.trim();
    const remarks = document.getElementById('m-remarks').value.trim();

    if (!date || !time || !from || !to || !subject || !branch || !receivedBy) {
        showToast('info', 'fas fa-circle-info', 'Please fill all required fields.');
        return;
    }

    const payload = { date, time, mode, senderType, from, to, subject, branch, priority, receivedBy, remarks };

    try {
        if (id) {
            await apiPost('mail_records_update.php', { id, ...payload });
            await refreshMail();
            const m = loadMail().find((x) => Number(x.id) === Number(id));
            showToast('success', 'fas fa-circle-check', `${m ? m.mailNo : 'Record'} updated`);
        } else {
            const result = await apiPost('mail_records_create.php', payload);
            await refreshMail();
            showToast('success', 'fas fa-circle-check', `${result.mailNo} logged`);
        }
        resetForm();
        renderAll();
    } catch (err) {
        showToast('info', 'fas fa-circle-info', err.message || 'Failed to save mail record');
    }
}

/* ---------------------------------------------------------------
   Process / detail modal
   --------------------------------------------------------------- */
function openProcessModal(id) {
    id = Number(id);
    const m = loadMail().find((x) => Number(x.id) === id);
    if (!m) return;
    state.activeId = id;

    document.getElementById('modalMailTitle').textContent = m.mailNo;
    document.getElementById('modalReceivedLabel').textContent = `Received ${formatDate(m.date)} at ${formatTime12(m.time)}`;
    document.getElementById('dMode').textContent = m.mode;
    document.getElementById('dSenderType').textContent = m.senderType;
    document.getElementById('dFrom').textContent = m.from;
    document.getElementById('dTo').textContent = m.to;
    document.getElementById('dSubject').textContent = m.subject;
    document.getElementById('dBranch').textContent = m.branch;
    document.getElementById('dPriority').textContent = m.priority;
    document.getElementById('dReceivedBy').textContent = m.receivedBy;
    document.getElementById('dRemarks').textContent = m.remarks || '—';
    document.getElementById('p-status').value = m.status;
    document.getElementById('p-note').value = '';

    const items = [...m.history].reverse();
    document.getElementById('histTimeline').innerHTML = items.map((h) => `
        <li><div class="t-status">${escapeHtml(h.status)}</div>${h.note ? `<div class="t-note">${escapeHtml(h.note)}</div>` : ''}<div class="t-time">${formatDateTimeIso(h.at)}</div></li>
    `).join('');

    document.getElementById('modalProcess').classList.add('active');
}
function closeProcessModal() {
    document.getElementById('modalProcess').classList.remove('active');
    state.activeId = null;
}

async function saveStatus() {
    if (!state.activeId) return;
    const m = loadMail().find((x) => Number(x.id) === Number(state.activeId));
    if (!m) return;

    const newStatus = document.getElementById('p-status').value;
    const note = document.getElementById('p-note').value.trim();

    try {
        await apiPost('mail_records_update_status.php', { id: m.id, status: newStatus, note });
        await refreshMail();
        showToast('success', 'fas fa-circle-check', `${m.mailNo} marked ${newStatus}`);
        openProcessModal(m.id);
        renderAll();
    } catch (err) {
        showToast('info', 'fas fa-circle-info', err.message || 'Failed to update status');
    }
}

/* ---------------------------------------------------------------
   Delete
   --------------------------------------------------------------- */
function requestDelete(id) {
    state.pendingDeleteId = id;
    document.getElementById('modalDelete').classList.add('active');
}
async function confirmDelete() {
    if (!state.pendingDeleteId) return;
    try {
        await apiPost('mail_records_delete.php', { id: state.pendingDeleteId });
        await refreshMail();
        if (Number(state.activeId) === Number(state.pendingDeleteId)) closeProcessModal();
        state.pendingDeleteId = null;
        document.getElementById('modalDelete').classList.remove('active');
        showToast('info', 'fas fa-trash', 'Mail record deleted');
        renderAll();
    } catch (err) {
        showToast('info', 'fas fa-circle-info', err.message || 'Failed to delete mail record');
    }
}

/* ---------------------------------------------------------------
   CSV export
   --------------------------------------------------------------- */
function exportCsv() {
    const rows = filteredMail();
    const header = ['Mail No', 'Date', 'Time', 'Received Via', 'Sender Category', 'From', 'To', 'Subject', 'Branch', 'Priority', 'Received By', 'Status', 'Remarks'];
    const lines = [header.join(',')];
    rows.forEach((m) => {
        const row = [m.mailNo, m.date, m.time, m.mode, `"${m.senderType}"`, `"${m.from}"`, `"${m.to}"`, `"${m.subject}"`, m.branch, m.priority, `"${m.receivedBy}"`, m.status, `"${(m.remarks || '').replace(/"/g, '""')}"`];
        lines.push(row.join(','));
    });
    const blob = new Blob([lines.join('\n')], { type: 'text/csv' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `bmc-mail-records-${todayISO()}.csv`;
    a.click();
    URL.revokeObjectURL(url);
    showToast('success', 'fas fa-download', 'CSV exported');
}

/* ---------------------------------------------------------------
   Master render
   --------------------------------------------------------------- */
function renderAll() {
    const all = loadMail();
    const list = filteredMail();
    document.getElementById('recordsMeta').textContent = `${list.length} of ${all.length} record${all.length === 1 ? '' : 's'}`;
    renderKpis(all);
    renderCharts(all);
    renderTable(list);
}

/* ---------------------------------------------------------------
   Clock
   --------------------------------------------------------------- */
function updateDateTime() {
    const opts = { weekday: 'short', year: 'numeric', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Colombo' };
    const el = document.getElementById('datetime');
    if (el) el.textContent = new Date().toLocaleString('en-GB', opts);
}

/* ---------------------------------------------------------------
   Init
   --------------------------------------------------------------- */
document.addEventListener('DOMContentLoaded', async () => {
    updateDateTime();
    setInterval(updateDateTime, 30000);

    populateBranchSelects();
    populateStatusFilter();
    populateModeFilter();
    populateStatusSelect();
    resetForm();

    document.getElementById('mailForm').addEventListener('submit', handleFormSubmit);
    document.getElementById('btnClear').addEventListener('click', () => setTimeout(resetForm, 0));

    document.getElementById('searchInput').addEventListener('input', (e) => { state.search = e.target.value; renderAll(); });
    document.getElementById('branchFilter').addEventListener('change', (e) => { state.branchFilter = e.target.value; renderAll(); });
    document.getElementById('statusFilter').addEventListener('change', (e) => { state.statusFilter = e.target.value; renderAll(); });
    document.getElementById('modeFilter').addEventListener('change', (e) => { state.modeFilter = e.target.value; renderAll(); });
    document.getElementById('btnResetFilters').addEventListener('click', () => {
        state.search = ''; state.branchFilter = 'all'; state.statusFilter = 'all'; state.modeFilter = 'all';
        document.getElementById('searchInput').value = '';
        document.getElementById('branchFilter').value = 'all';
        document.getElementById('statusFilter').value = 'all';
        document.getElementById('modeFilter').value = 'all';
        renderAll();
    });
    document.getElementById('btnExport').addEventListener('click', exportCsv);

    document.getElementById('processClose').addEventListener('click', closeProcessModal);
    document.getElementById('modalProcess').addEventListener('click', (e) => { if (e.target.id === 'modalProcess') closeProcessModal(); });
    document.getElementById('btnSaveStatus').addEventListener('click', saveStatus);
    document.getElementById('btnEditFromModal').addEventListener('click', () => loadIntoForm(state.activeId));

    document.getElementById('delCancel').addEventListener('click', () => {
        state.pendingDeleteId = null;
        document.getElementById('modalDelete').classList.remove('active');
    });
    document.getElementById('delConfirm').addEventListener('click', confirmDelete);
    document.getElementById('modalDelete').addEventListener('click', (e) => { if (e.target.id === 'modalDelete') { state.pendingDeleteId = null; document.getElementById('modalDelete').classList.remove('active'); } });

    document.getElementById('btnToggleSidebar').addEventListener('click', () => document.getElementById('shell').classList.toggle('sidebar-collapsed'));

    try {
        await refreshMail();
    } catch (err) {
        showToast('info', 'fas fa-circle-info', err.message || 'Failed to load mail records');
    }
    renderAll();
});
