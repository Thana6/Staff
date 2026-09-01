/**
 * Batticaloa MC Staff Portal — Advance to Public Officer (Accounts branch).
 * Backed by the real `staff` database via staff_backend/api/officer_advances_*.php
 * and officer_advance_recovery_*.php.
 *
 * Staff come from the HRM module's own API (hrm_staff_list.php /
 * hrm_cadres_list.php) — this page only READS that data, it never writes
 * to it (same read-only relationship Leave/Training Management already
 * use). Each advance carries its own recovery ledger; balance and
 * status ("Active" / "Fully Recovered") are derived from it.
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

const ADVANCE_TYPES = ['Festival Advance', 'Distress Loan', 'Motor Vehicle Advance', 'Computer Advance', 'Other'];

const state = {
    search: '',
    typeFilter: 'all',
    statusFilter: 'all',
    activeId: null,
    pendingDeleteId: null,
};
const charts = {};

/* ---------------------------------------------------------------
   Data cache
   --------------------------------------------------------------- */
let HRM_STAFF = [], HRM_CADRES = [], ADVANCES = [];
async function refreshAdvances() { ADVANCES = await apiGet('officer_advances_list.php'); }
async function refreshAll() {
    [HRM_STAFF, HRM_CADRES, ADVANCES] = await Promise.all([
        apiGet('hrm_staff_list.php'), apiGet('hrm_cadres_list.php'), apiGet('officer_advances_list.php'),
    ]);
}
function loadHrmStaff() { return HRM_STAFF; }
function loadHrmCadres() { return HRM_CADRES; }
function loadAdvances() { return ADVANCES; }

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
function formatDate(iso) {
    if (!iso) return '&mdash;';
    const [y, m, d] = iso.split('-').map(Number);
    return new Date(y, m - 1, d).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' });
}
function formatMoney(n) { return 'Rs. ' + Number(n || 0).toLocaleString('en-LK', { maximumFractionDigits: 2 }); }
function positionSlug(s) { return (s || '').replace(/\s+/g, '-'); }

function enrichedActiveStaff() {
    const cadres = loadHrmCadres();
    return loadHrmStaff()
        .filter((s) => s.status === 'Active')
        .map((s) => {
            const c = cadres.find((c) => Number(c.id) === Number(s.cadreId));
            return { ...s, postName: c ? c.post : 'Unassigned' };
        });
}
function staffName(id) {
    const s = loadHrmStaff().find((x) => Number(x.id) === Number(id));
    return s ? s.name : 'Unknown Staff';
}

function recoveredTotal(adv) { return (adv.recoveries || []).reduce((sum, r) => sum + Number(r.amount), 0); }
function balanceOf(adv) { return Math.max(0, round2(Number(adv.amount) - recoveredTotal(adv))); }
function round2(n) { return Math.round(n * 100) / 100; }
function computeStatus(adv) { return balanceOf(adv) <= 0 ? 'Fully Recovered' : 'Active'; }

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
   Form
   --------------------------------------------------------------- */
function populateStaffSelect() {
    const staff = enrichedActiveStaff().sort((a, b) => a.name.localeCompare(b.name));
    const sel = document.getElementById('a-staff');
    if (!staff.length) {
        sel.innerHTML = '<option value="">No active staff — add staff in HRM first</option>';
        sel.disabled = true;
        document.getElementById('btnSubmitAdv').disabled = true;
    } else {
        sel.disabled = false;
        document.getElementById('btnSubmitAdv').disabled = false;
        sel.innerHTML = staff.map((s) => `<option value="${s.id}">${escapeHtml(s.name)} — ${escapeHtml(s.postName)}</option>`).join('');
    }
}
function populateTypeFilter() {
    document.getElementById('typeFilter').innerHTML = '<option value="all">All Types</option>' + ADVANCE_TYPES.map((t) => `<option value="${escapeHtml(t)}">${escapeHtml(t)}</option>`).join('');
}
function updateInstallmentHint() {
    const amount = Number(document.getElementById('a-amount').value || 0);
    const installments = Number(document.getElementById('a-installments').value || 1);
    const per = installments > 0 ? round2(amount / installments) : 0;
    document.getElementById('installmentHint').textContent = `${installments} installment${installments === 1 ? '' : 's'} of ${formatMoney(per)} each`;
}

async function handleAdvSubmit(e) {
    e.preventDefault();
    const staffId = Number(document.getElementById('a-staff').value);
    const advanceType = document.getElementById('a-type').value;
    const amount = Number(document.getElementById('a-amount').value);
    const dateIssued = document.getElementById('a-date').value;
    const installments = Number(document.getElementById('a-installments').value);
    const note = document.getElementById('a-note').value.trim();

    if (!staffId || !advanceType || !amount || amount <= 0 || !dateIssued || !installments || installments <= 0) {
        showToast('info', 'fas fa-circle-info', 'Please fill Staff, Type, Amount, Date and Installments.');
        return;
    }

    try {
        const result = await apiPost('officer_advances_create.php', { staffId, advanceType, amount, dateIssued, installments, note });
        await refreshAdvances();
        showToast('success', 'fas fa-circle-check', `${result.ref} granted to ${staffName(staffId)}`);
        document.getElementById('advForm').reset();
        document.getElementById('a-date').value = todayISO();
        document.getElementById('a-installments').value = 1;
        updateInstallmentHint();
        renderAll();
    } catch (err) {
        showToast('info', 'fas fa-circle-info', err.message || 'Failed to grant advance');
    }
}

/* ---------------------------------------------------------------
   Table
   --------------------------------------------------------------- */
function enrichedAdvances() {
    return loadAdvances().map((a) => ({ ...a, staffName: staffName(a.staffId), balance: balanceOf(a), status: computeStatus(a) }));
}
function filteredAdvances() {
    const q = state.search.trim().toLowerCase();
    return enrichedAdvances()
        .filter((a) => state.typeFilter === 'all' || a.advanceType === state.typeFilter)
        .filter((a) => state.statusFilter === 'all' || a.status === state.statusFilter)
        .filter((a) => !q || (a.ref || '').toLowerCase().includes(q) || a.staffName.toLowerCase().includes(q))
        .sort((a, b) => b.dateIssued.localeCompare(a.dateIssued));
}
function renderTable() {
    const list = filteredAdvances();
    const tbody = document.getElementById('tableBody');
    document.getElementById('recordsMeta').textContent = `${list.length} of ${loadAdvances().length} advance${loadAdvances().length === 1 ? '' : 's'}`;

    if (!list.length) {
        tbody.innerHTML = `<tr><td colspan="7" class="empty-state"><i class="fas fa-file-invoice-dollar" style="font-size:1.4rem;display:block;margin-bottom:8px;color:var(--text-light);"></i>No advance records found.</td></tr>`;
        return;
    }
    tbody.innerHTML = list.map((a) => `
        <tr data-open="${a.id}">
            <td class="ref-cell">${escapeHtml(a.ref)}</td>
            <td>${escapeHtml(a.staffName)}</td>
            <td><span class="badge type-badge">${escapeHtml(a.advanceType)}</span></td>
            <td class="num-cell">${formatMoney(a.amount)}</td>
            <td class="num-cell">${formatMoney(a.balance)}</td>
            <td><span class="badge st-${positionSlug(a.status)}">${a.status}</span></td>
            <td><div class="action-cell"><button class="icon-btn del" data-del="${a.id}" title="Delete"><i class="fas fa-trash"></i></button></div></td>
        </tr>
    `).join('');

    tbody.querySelectorAll('[data-open]').forEach((row) => row.addEventListener('click', (e) => { if (e.target.closest('[data-del]')) return; openDetail(Number(row.dataset.open)); }));
    tbody.querySelectorAll('[data-del]').forEach((b) => b.addEventListener('click', (e) => { e.stopPropagation(); requestDelete(Number(b.dataset.del)); }));
}

/* ---------------------------------------------------------------
   Detail modal
   --------------------------------------------------------------- */
function openDetail(id) {
    id = Number(id);
    const a = loadAdvances().find((x) => Number(x.id) === id);
    if (!a) return;
    state.activeId = id;

    const recovered = recoveredTotal(a);
    const balance = balanceOf(a);
    const status = computeStatus(a);

    document.getElementById('detailRef').textContent = a.ref;
    document.getElementById('detailSub').textContent = `${staffName(a.staffId)} · ${a.advanceType}`;
    document.getElementById('dAmount').textContent = formatMoney(a.amount);
    document.getElementById('dRecovered').textContent = formatMoney(recovered);
    document.getElementById('dBalance').textContent = formatMoney(balance);
    document.getElementById('detailInfo').innerHTML = `
        <div class="detail-label">Date Issued</div><div class="detail-value">${formatDate(a.dateIssued)}</div>
        <div class="detail-label">Installments</div><div class="detail-value">${a.installments} of ${formatMoney(a.installmentAmount)} each</div>
        <div class="detail-label">Status</div><div class="detail-value"><span class="badge st-${positionSlug(status)}">${status}</span></div>
        <div class="detail-label">Note</div><div class="detail-value">${escapeHtml(a.note) || '&mdash;'}</div>
    `;
    document.getElementById('r-date').value = todayISO();
    document.getElementById('r-amount').value = '';
    document.getElementById('r-note').value = '';

    renderRecoveryTable(a);
    document.getElementById('modalDetail').classList.add('active');
}
function closeDetail() {
    document.getElementById('modalDetail').classList.remove('active');
    state.activeId = null;
}

function renderRecoveryTable(adv) {
    const rows = [...(adv.recoveries || [])].sort((a, b) => b.date.localeCompare(a.date));
    const table = document.getElementById('recoveryTable');
    if (!rows.length) {
        table.innerHTML = `<tr><td style="color:var(--text-light);padding:6px 0;">No recoveries recorded yet.</td></tr>`;
        return;
    }
    table.innerHTML = `
        <thead><tr><th>Date</th><th>Amount</th><th>Note</th><th></th></tr></thead>
        <tbody>${rows.map((r) => `<tr><td>${formatDate(r.date)}</td><td>${formatMoney(r.amount)}</td><td>${escapeHtml(r.note) || '&mdash;'}</td><td><button class="mini-del" data-del-rec="${r.id}"><i class="fas fa-xmark"></i></button></td></tr>`).join('')}</tbody>
    `;
    table.querySelectorAll('[data-del-rec]').forEach((b) => b.addEventListener('click', () => removeRecovery(Number(b.dataset.delRec))));
}

async function addRecovery() {
    if (!state.activeId) return;
    const date = document.getElementById('r-date').value;
    const amount = Number(document.getElementById('r-amount').value);
    const note = document.getElementById('r-note').value.trim();
    if (!date || !amount || amount <= 0) { showToast('info', 'fas fa-circle-info', 'Enter a date and amount.'); return; }

    const a = loadAdvances().find((x) => Number(x.id) === Number(state.activeId));
    if (!a) return;
    const currentBalance = balanceOf(a);
    if (amount > currentBalance) { showToast('info', 'fas fa-circle-exclamation', `Balance is only ${formatMoney(currentBalance)}.`); return; }

    try {
        await apiPost('officer_advance_recovery_add.php', { advanceId: a.id, date, amount, note });
        await refreshAdvances();
        showToast('success', 'fas fa-circle-check', 'Recovery recorded');
        openDetail(a.id);
        renderAll();
    } catch (err) {
        showToast('info', 'fas fa-circle-info', err.message || 'Failed to record recovery');
    }
}
async function removeRecovery(recId) {
    if (!state.activeId) return;
    try {
        await apiPost('officer_advance_recovery_delete.php', { id: recId });
        await refreshAdvances();
        showToast('info', 'fas fa-trash', 'Recovery removed');
        openDetail(state.activeId);
        renderAll();
    } catch (err) {
        showToast('info', 'fas fa-circle-info', err.message || 'Failed to remove recovery');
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
        await apiPost('officer_advances_delete.php', { id: state.pendingDeleteId });
        await refreshAdvances();
        if (Number(state.activeId) === Number(state.pendingDeleteId)) closeDetail();
        state.pendingDeleteId = null;
        document.getElementById('modalDelete').classList.remove('active');
        showToast('info', 'fas fa-trash', 'Advance deleted');
        renderAll();
    } catch (err) {
        showToast('info', 'fas fa-circle-info', err.message || 'Failed to delete advance');
    }
}

/* ---------------------------------------------------------------
   KPIs
   --------------------------------------------------------------- */
function renderKpis() {
    const all = enrichedAdvances();
    const thisMonth = todayISO().slice(0, 7);

    document.getElementById('kpiOutstanding').textContent = formatMoney(all.reduce((sum, a) => sum + a.balance, 0));
    document.getElementById('kpiActiveOfficers').textContent = new Set(all.filter((a) => a.status === 'Active').map((a) => a.staffId)).size;
    const recoveredMonth = all.reduce((sum, a) => sum + (a.recoveries || []).filter((r) => r.date.startsWith(thisMonth)).reduce((s, r) => s + Number(r.amount), 0), 0);
    document.getElementById('kpiRecoveredMonth').textContent = formatMoney(recoveredMonth);
    document.getElementById('kpiTotal').textContent = all.length;
}

/* ---------------------------------------------------------------
   Charts
   --------------------------------------------------------------- */
function destroyChart(key) { if (charts[key]) { charts[key].destroy(); delete charts[key]; } }
function renderCharts() {
    if (typeof Chart === 'undefined') return;

    const all = enrichedAdvances();
    const typeSums = ADVANCE_TYPES.map((t) => all.filter((a) => a.advanceType === t).reduce((s, a) => s + Number(a.amount), 0));
    const palette = ['#1a2e5a', '#c9a227', '#2980b9', '#6c4fa1', '#e67e22'];
    destroyChart('type');
    charts.type = new Chart(document.getElementById('typeChart'), {
        type: 'doughnut',
        data: { labels: ADVANCE_TYPES, datasets: [{ data: typeSums, backgroundColor: palette, borderWidth: 2, borderColor: '#fff' }] },
        options: { responsive: true, maintainAspectRatio: false, cutout: '58%', plugins: { legend: { position: 'bottom', labels: { usePointStyle: true, boxWidth: 8, font: { size: 9 } } } } },
    });

    const granted = all.reduce((s, a) => s + Number(a.amount), 0);
    const recovered = all.reduce((s, a) => s + recoveredTotal(a), 0);
    destroyChart('status');
    charts.status = new Chart(document.getElementById('statusChart'), {
        type: 'bar',
        data: { labels: ['Granted', 'Recovered', 'Outstanding'], datasets: [{ data: [granted, recovered, granted - recovered], backgroundColor: ['#1a2e5a', '#2e7d4f', '#e67e22'], borderRadius: 6, maxBarThickness: 50 }] },
        options: { responsive: true, maintainAspectRatio: false, plugins: { legend: { display: false } }, scales: { y: { beginAtZero: true } } },
    });
}

/* ---------------------------------------------------------------
   Export
   --------------------------------------------------------------- */
function exportReport() {
    const rows = filteredAdvances();
    const header = ['Ref No', 'Staff', 'Type', 'Amount', 'Recovered', 'Balance', 'Status', 'Date Issued'];
    const lines = [header.join(',')];
    rows.forEach((a) => {
        lines.push([a.ref, `"${a.staffName}"`, `"${a.advanceType}"`, a.amount, recoveredTotal(a), a.balance, a.status, a.dateIssued].join(','));
    });
    const blob = new Blob([lines.join('\n')], { type: 'text/csv' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `bmc-advance-report-${todayISO()}.csv`;
    link.click();
    URL.revokeObjectURL(url);
    showToast('success', 'fas fa-download', 'Advance report exported');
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
   Master render
   --------------------------------------------------------------- */
function renderAll() {
    populateStaffSelect();
    renderKpis();
    renderCharts();
    renderTable();
}

/* ---------------------------------------------------------------
   Init
   --------------------------------------------------------------- */
document.addEventListener('DOMContentLoaded', async () => {
    updateDateTime();
    setInterval(updateDateTime, 30000);

    populateTypeFilter();
    document.getElementById('a-date').value = todayISO();
    updateInstallmentHint();

    document.getElementById('advForm').addEventListener('submit', handleAdvSubmit);
    document.getElementById('a-amount').addEventListener('input', updateInstallmentHint);
    document.getElementById('a-installments').addEventListener('input', updateInstallmentHint);

    document.getElementById('searchInput').addEventListener('input', (e) => { state.search = e.target.value; renderTable(); });
    document.getElementById('typeFilter').addEventListener('change', (e) => { state.typeFilter = e.target.value; renderTable(); });
    document.getElementById('statusFilter').addEventListener('change', (e) => { state.statusFilter = e.target.value; renderTable(); });
    document.getElementById('btnResetFilters').addEventListener('click', () => {
        state.search = ''; state.typeFilter = 'all'; state.statusFilter = 'all';
        document.getElementById('searchInput').value = '';
        document.getElementById('typeFilter').value = 'all';
        document.getElementById('statusFilter').value = 'all';
        renderTable();
    });
    document.getElementById('btnExport').addEventListener('click', exportReport);

    document.getElementById('detailClose').addEventListener('click', closeDetail);
    document.getElementById('modalDetail').addEventListener('click', (e) => { if (e.target.id === 'modalDetail') closeDetail(); });
    document.getElementById('btnAddRecovery').addEventListener('click', addRecovery);
    document.getElementById('btnDeleteFromDetail').addEventListener('click', () => { const id = state.activeId; closeDetail(); requestDelete(id); });

    document.getElementById('delCancel').addEventListener('click', () => { state.pendingDeleteId = null; document.getElementById('modalDelete').classList.remove('active'); });
    document.getElementById('delConfirm').addEventListener('click', confirmDelete);
    document.getElementById('modalDelete').addEventListener('click', (e) => { if (e.target.id === 'modalDelete') { state.pendingDeleteId = null; e.currentTarget.classList.remove('active'); } });

    document.getElementById('btnToggleSidebar').addEventListener('click', () => document.getElementById('shell').classList.toggle('sidebar-collapsed'));

    try {
        await refreshAll();
    } catch (err) {
        showToast('info', 'fas fa-circle-info', err.message || 'Failed to load advances');
    }
    renderAll();
});
