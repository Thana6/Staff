/**
 * Batticaloa MC Staff Portal — Utility Bills Dashboard.
 * Backed by the real `staff` database via staff_backend/api/utility_accounts_*.php
 * and utility_bills_*.php.
 *
 * Two record types, matching how utility billing actually works:
 *  - Accounts (utility_accounts): account number/name/bill type,
 *    entered once when a utility account is first set up.
 *  - Bills (utility_bills): one entry per account per month
 *    (period, amount, units, status) — the recurring monthly action.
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

const BILL_TYPES = ['Electricity', 'Water', 'Telephone', 'SMS', 'Other'];
const STATUSES = ['Paid', 'Pending', 'Overdue'];
const UNIT_TYPES = ['Electricity', 'Water'];

const TYPE_HEX = { Electricity: '#c9a227', Water: '#2980b9', Telephone: '#6c4fa1', SMS: '#1a2e5a', Other: '#8a96ab' };
const STATUS_HEX = { Paid: '#2e7d4f', Pending: '#e67e22', Overdue: '#c0392b' };

const state = {
    search: '',
    typeFilter: 'all',
    statusFilter: 'all',
    sort: 'period',
    desc: true,
    editingBillId: null,
    pendingDeleteBillId: null,
    pendingDeleteAccountId: null,
};
const charts = {};

/* ---------------------------------------------------------------
   Server-backed cache
   --------------------------------------------------------------- */
let ACCOUNTS = [];
let BILLS = [];
async function refreshAccounts() { ACCOUNTS = await apiGet('utility_accounts_list.php'); }
async function refreshBills() { BILLS = await apiGet('utility_bills_list.php'); }
function loadAccounts() { return ACCOUNTS; }
function loadBills() { return BILLS; }

/* ---------------------------------------------------------------
   Helpers
   --------------------------------------------------------------- */
function escapeHtml(str) {
    const div = document.createElement('div');
    div.textContent = str == null ? '' : str;
    return div.innerHTML;
}
function typeSlug(type) { return (type || '').toLowerCase(); }
function statusSlug(status) { return (status || '').toLowerCase(); }
function formatMoney(n) { return 'LKR ' + Number(n || 0).toLocaleString('en-LK', { minimumFractionDigits: 2, maximumFractionDigits: 2 }); }
function formatPeriod(period) {
    if (!period) return '&mdash;';
    const [y, m] = period.split('-').map(Number);
    return new Date(y, m - 1, 1).toLocaleDateString('en-GB', { month: 'short', year: 'numeric' });
}
function accountById(id) { return loadAccounts().find((a) => a.id === Number(id)); }

function billsWithAccount() {
    const accounts = loadAccounts();
    return loadBills().map((b) => ({ ...b, account: accounts.find((a) => a.id === b.accountId) })).filter((b) => b.account);
}

function filteredBills() {
    const q = state.search.trim().toLowerCase();
    let list = billsWithAccount()
        .filter((b) => state.typeFilter === 'all' || b.account.billType === state.typeFilter)
        .filter((b) => state.statusFilter === 'all' || b.status === state.statusFilter)
        .filter((b) => !q || b.account.accountNumber.toLowerCase().includes(q) || b.account.accountName.toLowerCase().includes(q));

    list.sort((a, b) => {
        if (state.sort === 'amount') return a.amount - b.amount;
        if (state.sort === 'type') return a.account.billType.localeCompare(b.account.billType);
        if (state.sort === 'account') return a.account.accountNumber.localeCompare(b.account.accountNumber);
        if (state.sort === 'status') return a.status.localeCompare(b.status);
        return a.billingPeriod.localeCompare(b.billingPeriod);
    });
    if (state.desc) list.reverse();
    return list;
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
   Accounts (one-time setup)
   --------------------------------------------------------------- */
function populateAccountSelect() {
    const select = document.getElementById('b-account');
    const accounts = loadAccounts();
    const hint = document.getElementById('noAccountsHint');

    if (!accounts.length) {
        select.innerHTML = '';
        select.disabled = true;
        hint.style.display = 'block';
        setBillFormEnabled(false);
        return;
    }
    hint.style.display = 'none';
    select.disabled = false;
    setBillFormEnabled(true);

    const previous = select.value;
    select.innerHTML = accounts.map((a) => `<option value="${a.id}">${escapeHtml(a.accountNumber)} &mdash; ${escapeHtml(a.accountName)} (${a.billType})</option>`).join('');
    if (accounts.some((a) => String(a.id) === previous)) select.value = previous;
    syncUnitsVisibility();
    checkDuplicatePeriod();
}
function setBillFormEnabled(enabled) {
    document.getElementById('b-period').disabled = !enabled;
    document.getElementById('b-amount').disabled = !enabled;
    document.getElementById('b-units').disabled = !enabled;
    document.getElementById('b-status').disabled = !enabled;
    document.getElementById('btnSubmitBill').disabled = !enabled;
}

function renderAccountsList() {
    const ul = document.getElementById('accountsList');
    const empty = document.getElementById('accountsEmpty');
    const accounts = loadAccounts();
    if (!accounts.length) {
        ul.innerHTML = '';
        empty.style.display = 'block';
        return;
    }
    empty.style.display = 'none';
    ul.innerHTML = accounts.map((a) => `
        <li>
            <div class="ac-info"><strong>${escapeHtml(a.accountNumber)}</strong><span>${escapeHtml(a.accountName)} &middot; ${a.billType}</span></div>
            <button type="button" data-del-account="${a.id}" title="Delete account"><i class="fas fa-xmark"></i></button>
        </li>
    `).join('');
    ul.querySelectorAll('[data-del-account]').forEach((btn) => btn.addEventListener('click', () => requestDeleteAccount(Number(btn.dataset.delAccount))));
}

async function handleAccountSubmit(e) {
    e.preventDefault();
    const billType = document.getElementById('a-type').value;
    const accountNumber = document.getElementById('a-number').value.trim();
    const accountName = document.getElementById('a-name').value.trim();
    if (!billType || !accountNumber || !accountName) return;

    try {
        await apiPost('utility_accounts_create.php', { billType, accountNumber, accountName });
        await refreshAccounts();
        document.getElementById('accountForm').reset();
        showToast('success', 'fas fa-circle-check', `Account ${accountNumber} created`);
        populateAccountSelect();
        renderAccountsList();
    } catch (err) {
        showToast('info', 'fas fa-circle-info', err.message || 'Could not create account.');
    }
}

function requestDeleteAccount(id) {
    state.pendingDeleteAccountId = id;
    document.getElementById('modalDeleteAccount').classList.add('active');
}
async function confirmDeleteAccount() {
    if (!state.pendingDeleteAccountId) return;
    try {
        await apiPost('utility_accounts_delete.php', { id: state.pendingDeleteAccountId });
        await Promise.all([refreshAccounts(), refreshBills()]);
        state.pendingDeleteAccountId = null;
        document.getElementById('modalDeleteAccount').classList.remove('active');
        showToast('info', 'fas fa-trash', 'Account and its bills deleted');
        populateAccountSelect();
        renderAccountsList();
        renderAll();
    } catch (err) {
        showToast('info', 'fas fa-circle-info', err.message || 'Could not delete account.');
    }
}

/* ---------------------------------------------------------------
   Bills (monthly entry)
   --------------------------------------------------------------- */
function syncUnitsVisibility() {
    const acc = accountById(document.getElementById('b-account').value);
    const show = acc && UNIT_TYPES.includes(acc.billType);
    document.getElementById('unitsField').classList.toggle('hidden', !show);
}
function checkDuplicatePeriod() {
    const accountId = Number(document.getElementById('b-account').value);
    const period = document.getElementById('b-period').value;
    const hint = document.getElementById('periodHint');
    if (!accountId || !period) { hint.textContent = ''; hint.classList.remove('warn'); return; }
    const dup = loadBills().find((b) => b.accountId === accountId && b.billingPeriod === period && b.id !== state.editingBillId);
    if (dup) {
        hint.textContent = 'A bill for this account and period already exists — submitting adds another entry.';
        hint.classList.add('warn');
    } else {
        hint.textContent = '';
        hint.classList.remove('warn');
    }
}

function resetBillFormToCreateMode() {
    document.getElementById('billForm').reset();
    document.getElementById('billId').value = '';
    const now = new Date();
    document.getElementById('b-period').value = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
    document.getElementById('b-status').value = 'Pending';
    state.editingBillId = null;
    document.getElementById('editBanner').classList.remove('visible');
    document.getElementById('btnSubmitBill').innerHTML = '<i class="fas fa-check"></i> Add Bill';
    syncUnitsVisibility();
    checkDuplicatePeriod();
}

function editBill(id) {
    const b = loadBills().find((x) => x.id === id);
    if (!b) return;
    state.editingBillId = id;
    document.getElementById('billId').value = b.id;
    document.getElementById('b-account').value = b.accountId;
    document.getElementById('b-period').value = b.billingPeriod;
    document.getElementById('b-amount').value = b.amount;
    document.getElementById('b-units').value = b.units == null ? '' : b.units;
    document.getElementById('b-status').value = b.status;
    syncUnitsVisibility();
    checkDuplicatePeriod();
    document.getElementById('editBanner').classList.add('visible');
    document.getElementById('btnSubmitBill').innerHTML = '<i class="fas fa-check"></i> Update Bill';

    if (document.getElementById('shell').classList.contains('sidebar-collapsed')) {
        document.getElementById('shell').classList.remove('sidebar-collapsed');
    }
    document.getElementById('formSidebar').scrollIntoView({ behavior: 'smooth', block: 'start' });
}

async function handleBillSubmit(e) {
    e.preventDefault();
    const accountId = Number(document.getElementById('b-account').value);
    const billingPeriod = document.getElementById('b-period').value;
    const amount = parseFloat(document.getElementById('b-amount').value);
    const status = document.getElementById('b-status').value;
    if (!accountId || !billingPeriod || isNaN(amount) || !status) return;

    const acc = accountById(accountId);
    const unitsShown = acc && UNIT_TYPES.includes(acc.billType);
    const unitsVal = document.getElementById('b-units').value;
    const units = unitsShown && unitsVal !== '' ? parseFloat(unitsVal) : null;

    const payload = { accountId, billingPeriod, amount, units, status };
    try {
        if (state.editingBillId) {
            await apiPost('utility_bills_update.php', { ...payload, id: state.editingBillId });
            showToast('success', 'fas fa-circle-check', 'Bill updated');
        } else {
            await apiPost('utility_bills_create.php', payload);
            showToast('success', 'fas fa-circle-check', 'Bill added');
        }
        await refreshBills();
        resetBillFormToCreateMode();
        renderAll();
    } catch (err) {
        showToast('info', 'fas fa-circle-info', err.message || 'Could not save bill.');
    }
}

function requestDeleteBill(id) {
    state.pendingDeleteBillId = id;
    document.getElementById('modalDelete').classList.add('active');
}
async function confirmDeleteBill() {
    if (!state.pendingDeleteBillId) return;
    try {
        await apiPost('utility_bills_delete.php', { id: state.pendingDeleteBillId });
        await refreshBills();
        if (state.editingBillId === state.pendingDeleteBillId) resetBillFormToCreateMode();
        state.pendingDeleteBillId = null;
        document.getElementById('modalDelete').classList.remove('active');
        showToast('info', 'fas fa-trash', 'Bill deleted');
        renderAll();
    } catch (err) {
        showToast('info', 'fas fa-circle-info', err.message || 'Could not delete bill.');
    }
}

/* ---------------------------------------------------------------
   Table
   --------------------------------------------------------------- */
function renderTable(list) {
    const tbody = document.getElementById('tableBody');
    if (!list.length) {
        tbody.innerHTML = `<tr><td colspan="7" class="empty-state"><i class="fas fa-file-invoice-dollar" style="font-size:1.4rem;display:block;margin-bottom:8px;color:var(--text-light);"></i>No bill records found.</td></tr>`;
        return;
    }
    tbody.innerHTML = list.map((b) => `
        <tr>
            <td class="acc-cell"><strong>${escapeHtml(b.account.accountNumber)}</strong><span>${escapeHtml(b.account.accountName)}</span></td>
            <td><span class="badge type-${typeSlug(b.account.billType)}">${b.account.billType}</span></td>
            <td>${formatPeriod(b.billingPeriod)}</td>
            <td class="amount-cell">${formatMoney(b.amount)}</td>
            <td>${b.units != null ? b.units : '&mdash;'}</td>
            <td><span class="badge status-${statusSlug(b.status)}">${b.status}</span></td>
            <td>
                <div class="action-cell">
                    <button class="icon-btn edit" data-edit="${b.id}" title="Edit"><i class="fas fa-pen"></i></button>
                    <button class="icon-btn del" data-del="${b.id}" title="Delete"><i class="fas fa-trash"></i></button>
                </div>
            </td>
        </tr>
    `).join('');
    tbody.querySelectorAll('[data-edit]').forEach((btn) => btn.addEventListener('click', () => editBill(Number(btn.dataset.edit))));
    tbody.querySelectorAll('[data-del]').forEach((btn) => btn.addEventListener('click', () => requestDeleteBill(Number(btn.dataset.del))));
}

/* ---------------------------------------------------------------
   KPIs
   --------------------------------------------------------------- */
function renderKpis() {
    const bills = billsWithAccount();
    document.getElementById('kpiAccounts').textContent = loadAccounts().length;
    document.getElementById('kpiTotal').textContent = formatMoney(bills.reduce((s, b) => s + b.amount, 0));
    document.getElementById('kpiPending').textContent = formatMoney(bills.filter((b) => b.status === 'Pending').reduce((s, b) => s + b.amount, 0));
    document.getElementById('kpiOverdue').textContent = formatMoney(bills.filter((b) => b.status === 'Overdue').reduce((s, b) => s + b.amount, 0));
}

/* ---------------------------------------------------------------
   Charts
   --------------------------------------------------------------- */
function destroyChart(key) { if (charts[key]) { charts[key].destroy(); delete charts[key]; } }

function renderCharts() {
    if (typeof Chart === 'undefined') return; // CDN blocked/offline — rest of the dashboard still works
    const bills = billsWithAccount();

    // Amount by Bill Type
    const typeData = BILL_TYPES.map((t) => bills.filter((b) => b.account.billType === t).reduce((s, b) => s + b.amount, 0));
    destroyChart('type');
    charts.type = new Chart(document.getElementById('typeChart'), {
        type: 'doughnut',
        data: { labels: BILL_TYPES, datasets: [{ data: typeData, backgroundColor: BILL_TYPES.map((t) => TYPE_HEX[t]), borderWidth: 2, borderColor: '#fff' }] },
        options: { responsive: true, maintainAspectRatio: false, cutout: '60%', plugins: { legend: { position: 'bottom', labels: { usePointStyle: true, boxWidth: 8, font: { size: 10 } } } } },
    });

    // Monthly trend — last 6 months
    const months = [];
    const now = new Date();
    for (let i = 5; i >= 0; i--) {
        const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
        months.push({ label: d.toLocaleDateString('en-GB', { month: 'short' }), key: `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}` });
    }
    const trendData = months.map((m) => bills.filter((b) => b.billingPeriod === m.key).reduce((s, b) => s + b.amount, 0));
    destroyChart('trend');
    charts.trend = new Chart(document.getElementById('trendChart'), {
        type: 'bar',
        data: { labels: months.map((m) => m.label), datasets: [{ data: trendData, backgroundColor: '#1a2e5a', borderRadius: 5, maxBarThickness: 28 }] },
        options: {
            responsive: true, maintainAspectRatio: false,
            plugins: { legend: { display: false } },
            scales: { x: { grid: { display: false }, ticks: { font: { size: 10 } } }, y: { beginAtZero: true, ticks: { font: { size: 10 } }, grid: { color: '#eef1f6' } } },
        },
    });

    // Status breakdown
    const statusData = STATUSES.map((s) => bills.filter((b) => b.status === s).length);
    destroyChart('status');
    charts.status = new Chart(document.getElementById('statusChart'), {
        type: 'doughnut',
        data: { labels: STATUSES, datasets: [{ data: statusData, backgroundColor: STATUSES.map((s) => STATUS_HEX[s]), borderWidth: 2, borderColor: '#fff' }] },
        options: { responsive: true, maintainAspectRatio: false, cutout: '60%', plugins: { legend: { position: 'bottom', labels: { usePointStyle: true, boxWidth: 8, font: { size: 10 } } } } },
    });
}

/* ---------------------------------------------------------------
   Export
   --------------------------------------------------------------- */
function exportCSV() {
    const list = filteredBills();
    const header = ['Account Number', 'Account Name', 'Bill Type', 'Billing Period', 'Amount (LKR)', 'Units', 'Status'];
    const rows = list.map((b) => [b.account.accountNumber, b.account.accountName, b.account.billType, b.billingPeriod, b.amount, b.units == null ? '' : b.units, b.status]);
    const csv = [header, ...rows].map((row) => row.map((cell) => `"${String(cell).replace(/"/g, '""')}"`).join(',')).join('\r\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `bmc-utility-bills-${new Date().toISOString().slice(0, 10)}.csv`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
    showToast('success', 'fas fa-download', 'Bill records exported to CSV');
}

/* ---------------------------------------------------------------
   Master render
   --------------------------------------------------------------- */
function renderAll() {
    const list = filteredBills();
    const all = loadBills();
    document.getElementById('recordsMeta').textContent = `${list.length} of ${all.length} record${all.length === 1 ? '' : 's'}`;
    renderKpis();
    renderTable(list);
    renderCharts();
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

    try {
        await Promise.all([refreshAccounts(), refreshBills()]);
    } catch (err) {
        showToast('info', 'fas fa-circle-info', err.message || 'Could not load utility bills from the server.');
    }
    populateAccountSelect();
    renderAccountsList();
    resetBillFormToCreateMode();

    document.getElementById('billForm').addEventListener('submit', handleBillSubmit);
    document.getElementById('btnClearBill').addEventListener('click', () => setTimeout(resetBillFormToCreateMode, 0));
    document.getElementById('b-account').addEventListener('change', () => { syncUnitsVisibility(); checkDuplicatePeriod(); });
    document.getElementById('b-period').addEventListener('change', checkDuplicatePeriod);

    document.getElementById('accountForm').addEventListener('submit', handleAccountSubmit);

    document.getElementById('searchInput').addEventListener('input', (e) => { state.search = e.target.value; renderAll(); });
    document.getElementById('typeFilter').addEventListener('change', (e) => { state.typeFilter = e.target.value; renderAll(); });
    document.getElementById('statusFilter').addEventListener('change', (e) => { state.statusFilter = e.target.value; renderAll(); });
    document.getElementById('sortSelect').addEventListener('change', (e) => { state.sort = e.target.value; renderAll(); });
    document.getElementById('btnDesc').addEventListener('click', (e) => {
        state.desc = !state.desc;
        e.currentTarget.classList.toggle('active', state.desc);
        renderAll();
    });
    document.getElementById('btnExport').addEventListener('click', exportCSV);
    document.getElementById('btnResetFilters').addEventListener('click', () => {
        state.search = ''; state.typeFilter = 'all'; state.statusFilter = 'all'; state.sort = 'period'; state.desc = true;
        document.getElementById('searchInput').value = '';
        document.getElementById('typeFilter').value = 'all';
        document.getElementById('statusFilter').value = 'all';
        document.getElementById('sortSelect').value = 'period';
        document.getElementById('btnDesc').classList.add('active');
        renderAll();
    });

    document.getElementById('btnToggleSidebar').addEventListener('click', () => {
        document.getElementById('shell').classList.toggle('sidebar-collapsed');
    });

    document.getElementById('delCancel').addEventListener('click', () => {
        state.pendingDeleteBillId = null;
        document.getElementById('modalDelete').classList.remove('active');
    });
    document.getElementById('delConfirm').addEventListener('click', confirmDeleteBill);
    document.getElementById('delAccCancel').addEventListener('click', () => {
        state.pendingDeleteAccountId = null;
        document.getElementById('modalDeleteAccount').classList.remove('active');
    });
    document.getElementById('delAccConfirm').addEventListener('click', confirmDeleteAccount);

    document.getElementById('btnDesc').classList.add('active');
    renderAll();
});
