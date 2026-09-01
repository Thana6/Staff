/**
 * Batticaloa MC Staff Portal — Revenue & Expenditure Tracking (Accounts branch).
 * Backed by the real `staff` database via staff_backend/api/finance_categories_*.php
 * and finance_entries_*.php.
 *
 * Two record types:
 *  - Categories (finance_categories table): tagged Revenue or Expenditure —
 *    set up once, rarely changes. Pre-seeded with common LG categories
 *    (see staff_backend/database/schema.sql SEED DATA — same defaults this page used to seed
 *    into localStorage on first run).
 *  - Entries (finance_entries table): one row per income/spending
 *    transaction — the everyday action, auto-numbered per type/year
 *    (ref generation now happens server-side).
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

const state = {
    editingCatId: null,
    search: '',
    typeFilter: 'all',
    categoryFilter: 'all',
    pendingDeleteId: null,
};
const charts = {};

/* ---------------------------------------------------------------
   Data cache
   --------------------------------------------------------------- */
let CATS = [];
let ENTRIES = [];
async function refreshCats() { CATS = await apiGet('finance_categories_list.php'); }
async function refreshEntries() { ENTRIES = await apiGet('finance_entries_list.php'); }
async function refreshAll() { await Promise.all([refreshCats(), refreshEntries()]); }
function loadCats() { return CATS; }
function loadEntries() { return ENTRIES; }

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
function categoryName(id) { const c = loadCats().find((x) => Number(x.id) === Number(id)); return c ? c.name : 'Uncategorised'; }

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
   Categories (setup)
   --------------------------------------------------------------- */
function currentEntryType() { return document.querySelector('input[name="e-type"]:checked').value; }

function populateCategorySelect() {
    const type = currentEntryType();
    const cats = loadCats().filter((c) => c.type === type).sort((a, b) => a.name.localeCompare(b.name));
    const sel = document.getElementById('e-category');
    if (!cats.length) {
        sel.innerHTML = `<option value="">No ${type} categories — add one below</option>`;
        sel.disabled = true;
        document.getElementById('btnSubmitEntry').disabled = true;
    } else {
        sel.disabled = false;
        document.getElementById('btnSubmitEntry').disabled = false;
        sel.innerHTML = cats.map((c) => `<option value="${c.id}">${escapeHtml(c.name)}</option>`).join('');
    }
}
function populateCategoryFilter() {
    const cats = loadCats().sort((a, b) => a.name.localeCompare(b.name));
    const sel = document.getElementById('categoryFilter');
    const prev = sel.value || 'all';
    sel.innerHTML = '<option value="all">All Categories</option>' + cats.map((c) => `<option value="${c.id}">${escapeHtml(c.name)} (${c.type})</option>`).join('');
    sel.value = (prev === 'all' || cats.some((c) => String(c.id) === String(prev))) ? prev : 'all';
}

function renderCatList() {
    const cats = loadCats().sort((a, b) => a.type.localeCompare(b.type) || a.name.localeCompare(b.name));
    const ul = document.getElementById('catList');
    if (!cats.length) {
        ul.innerHTML = '<li class="mini-empty">No categories yet. Add one above.</li>';
        return;
    }
    ul.innerHTML = cats.map((c) => `
        <li>
            <div><div class="ml-name">${escapeHtml(c.name)}</div><span class="badge type-${c.type}" style="margin-top:4px;">${c.type}</span></div>
            <div class="ml-actions">
                <button type="button" data-edit-cat="${c.id}" title="Edit"><i class="fas fa-pen"></i></button>
                <button type="button" data-del-cat="${c.id}" title="Delete"><i class="fas fa-trash"></i></button>
            </div>
        </li>
    `).join('');
    ul.querySelectorAll('[data-edit-cat]').forEach((b) => b.addEventListener('click', () => editCat(Number(b.dataset.editCat))));
    ul.querySelectorAll('[data-del-cat]').forEach((b) => b.addEventListener('click', () => requestDelete('cat', Number(b.dataset.delCat), 'This category and every entry recorded under it will be permanently removed.')));
}

function resetCatForm() {
    document.getElementById('catForm').reset();
    document.getElementById('catId').value = '';
    state.editingCatId = null;
    document.getElementById('btnSubmitCat').innerHTML = '<i class="fas fa-plus"></i> Add Category';
    document.getElementById('btnCancelCat').style.display = 'none';
}
function editCat(id) {
    id = Number(id);
    const c = loadCats().find((x) => Number(x.id) === id);
    if (!c) return;
    state.editingCatId = id;
    document.getElementById('catId').value = c.id;
    document.getElementById('c-name').value = c.name;
    document.getElementById('c-type').value = c.type;
    document.getElementById('btnSubmitCat').innerHTML = '<i class="fas fa-check"></i> Update Category';
    document.getElementById('btnCancelCat').style.display = 'flex';
    document.getElementById('catDetails').open = true;
}
async function handleCatSubmit(e) {
    e.preventDefault();
    const name = document.getElementById('c-name').value.trim();
    const type = document.getElementById('c-type').value;
    if (!name) { showToast('info', 'fas fa-circle-info', 'Enter a category name.'); return; }

    try {
        if (state.editingCatId) {
            await apiPost('finance_categories_update.php', { id: state.editingCatId, name, type });
            showToast('success', 'fas fa-circle-check', 'Category updated');
        } else {
            await apiPost('finance_categories_create.php', { name, type });
            showToast('success', 'fas fa-circle-check', 'Category added');
        }
        await refreshCats();
        resetCatForm();
        renderAll();
    } catch (err) {
        showToast('info', 'fas fa-circle-info', err.message || 'Failed to save category');
    }
}

/* ---------------------------------------------------------------
   Record entry (frequent action)
   --------------------------------------------------------------- */
function applyTypeToggleUI() {
    const type = currentEntryType();
    document.getElementById('lblRev').classList.toggle('active', type === 'Revenue');
    document.getElementById('lblExp').classList.toggle('active', type === 'Expenditure');
    populateCategorySelect();
}

function resetEntryForm() {
    document.getElementById('entryForm').reset();
    document.getElementById('type-Revenue').checked = true;
    document.getElementById('e-date').value = todayISO();
    applyTypeToggleUI();
}

async function handleEntrySubmit(e) {
    e.preventDefault();
    const type = currentEntryType();
    const categoryId = Number(document.getElementById('e-category').value);
    const amount = Number(document.getElementById('e-amount').value);
    const date = document.getElementById('e-date').value;
    const voucherNo = document.getElementById('e-voucher').value.trim();
    const description = document.getElementById('e-desc').value.trim();

    if (!categoryId || !amount || amount <= 0 || !date) {
        showToast('info', 'fas fa-circle-info', 'Please fill Category, Amount and Date.');
        return;
    }

    try {
        const result = await apiPost('finance_entries_create.php', { type, categoryId, amount, date, voucherNo, description });
        await refreshEntries();
        showToast('success', 'fas fa-circle-check', `${result.ref} recorded`);
        resetEntryForm();
        renderAll();
    } catch (err) {
        showToast('info', 'fas fa-circle-info', err.message || 'Failed to record entry');
    }
}

/* ---------------------------------------------------------------
   Table
   --------------------------------------------------------------- */
function filteredEntries() {
    const q = state.search.trim().toLowerCase();
    return loadEntries()
        .filter((e) => state.typeFilter === 'all' || e.type === state.typeFilter)
        .filter((e) => state.categoryFilter === 'all' || Number(e.categoryId) === Number(state.categoryFilter))
        .filter((e) => !q || (e.description || '').toLowerCase().includes(q) || (e.voucherNo || '').toLowerCase().includes(q) || e.ref.toLowerCase().includes(q))
        .sort((a, b) => b.date.localeCompare(a.date) || b.createdAt.localeCompare(a.createdAt));
}
function renderTable() {
    const list = filteredEntries();
    const tbody = document.getElementById('tableBody');
    document.getElementById('recordsMeta').textContent = `${list.length} of ${loadEntries().length} entr${loadEntries().length === 1 ? 'y' : 'ies'}`;

    if (!list.length) {
        tbody.innerHTML = `<tr><td colspan="8" class="empty-state"><i class="fas fa-receipt" style="font-size:1.4rem;display:block;margin-bottom:8px;color:var(--text-light);"></i>No transactions found.</td></tr>`;
        return;
    }
    tbody.innerHTML = list.map((e) => `
        <tr>
            <td class="ref-cell">${escapeHtml(e.ref)}</td>
            <td>${formatDate(e.date)}</td>
            <td><span class="badge type-${e.type}">${e.type}</span></td>
            <td>${escapeHtml(categoryName(e.categoryId))}</td>
            <td>${escapeHtml(e.description) || '&mdash;'}</td>
            <td>${escapeHtml(e.voucherNo) || '&mdash;'}</td>
            <td class="${e.type === 'Revenue' ? 'amt-rev' : 'amt-exp'}">${e.type === 'Revenue' ? '+' : '-'}${formatMoney(e.amount)}</td>
            <td><div class="action-cell"><button class="icon-btn del" data-del="${e.id}" title="Delete"><i class="fas fa-trash"></i></button></div></td>
        </tr>
    `).join('');
    tbody.querySelectorAll('[data-del]').forEach((b) => b.addEventListener('click', () => requestDelete('entry', Number(b.dataset.del), 'This transaction will be permanently removed.')));
}

/* ---------------------------------------------------------------
   Delete (shared)
   --------------------------------------------------------------- */
function requestDelete(kind, id, msg) {
    state.pendingDelete = { kind, id };
    document.getElementById('deleteMessage').textContent = msg;
    document.getElementById('modalDelete').classList.add('active');
}
async function confirmDelete() {
    const pending = state.pendingDelete;
    if (!pending) return;
    try {
        if (pending.kind === 'entry') {
            await apiPost('finance_entries_delete.php', { id: pending.id });
            showToast('info', 'fas fa-trash', 'Transaction deleted');
        } else if (pending.kind === 'cat') {
            await apiPost('finance_categories_delete.php', { id: pending.id });
            if (Number(state.editingCatId) === Number(pending.id)) resetCatForm();
            showToast('info', 'fas fa-trash', 'Category deleted');
        }
        await refreshAll();
        state.pendingDelete = null;
        document.getElementById('modalDelete').classList.remove('active');
        renderAll();
    } catch (err) {
        showToast('info', 'fas fa-circle-info', err.message || 'Failed to delete');
    }
}

/* ---------------------------------------------------------------
   KPIs
   --------------------------------------------------------------- */
function renderKpis() {
    const all = loadEntries();
    const thisYear = String(new Date().getFullYear());
    const yearEntries = all.filter((e) => e.date.startsWith(thisYear));

    const revenue = yearEntries.filter((e) => e.type === 'Revenue').reduce((s, e) => s + Number(e.amount), 0);
    const expenditure = yearEntries.filter((e) => e.type === 'Expenditure').reduce((s, e) => s + Number(e.amount), 0);

    document.getElementById('kpiRevenue').textContent = formatMoney(revenue);
    document.getElementById('kpiExpenditure').textContent = formatMoney(expenditure);
    document.getElementById('kpiNet').textContent = formatMoney(revenue - expenditure);
    document.getElementById('kpiCount').textContent = all.length;
}

/* ---------------------------------------------------------------
   Charts
   --------------------------------------------------------------- */
function destroyChart(key) { if (charts[key]) { charts[key].destroy(); delete charts[key]; } }
function renderCharts() {
    if (typeof Chart === 'undefined') return;

    const all = loadEntries();
    const months = [];
    const now = new Date();
    for (let i = 5; i >= 0; i--) {
        const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
        months.push(`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`);
    }
    const monthLabels = months.map((m) => new Date(m + '-01').toLocaleDateString('en-GB', { month: 'short', year: '2-digit' }));
    const revByMonth = months.map((m) => all.filter((e) => e.type === 'Revenue' && e.date.startsWith(m)).reduce((s, e) => s + Number(e.amount), 0));
    const expByMonth = months.map((m) => all.filter((e) => e.type === 'Expenditure' && e.date.startsWith(m)).reduce((s, e) => s + Number(e.amount), 0));

    destroyChart('trend');
    charts.trend = new Chart(document.getElementById('trendChart'), {
        type: 'bar',
        data: { labels: monthLabels, datasets: [
            { label: 'Revenue', data: revByMonth, backgroundColor: '#2e7d4f', borderRadius: 5, maxBarThickness: 26 },
            { label: 'Expenditure', data: expByMonth, backgroundColor: '#c0392b', borderRadius: 5, maxBarThickness: 26 },
        ] },
        options: { responsive: true, maintainAspectRatio: false, plugins: { legend: { position: 'bottom', labels: { boxWidth: 10, font: { size: 10 } } } }, scales: { y: { beginAtZero: true, ticks: { font: { size: 9 } } }, x: { ticks: { font: { size: 9 } } } } },
    });

    const expCats = loadCats().filter((c) => c.type === 'Expenditure');
    const expSums = expCats.map((c) => all.filter((e) => Number(e.categoryId) === Number(c.id)).reduce((s, e) => s + Number(e.amount), 0));
    const palette = ['#1a2e5a', '#c9a227', '#2980b9', '#6c4fa1', '#e67e22', '#8a96ab'];
    destroyChart('category');
    charts.category = new Chart(document.getElementById('categoryChart'), {
        type: 'doughnut',
        data: { labels: expCats.map((c) => c.name), datasets: [{ data: expSums, backgroundColor: expCats.map((_, i) => palette[i % palette.length]), borderWidth: 2, borderColor: '#fff' }] },
        options: { responsive: true, maintainAspectRatio: false, cutout: '58%', plugins: { legend: { position: 'bottom', labels: { usePointStyle: true, boxWidth: 8, font: { size: 9 } } } } },
    });
}

/* ---------------------------------------------------------------
   Export
   --------------------------------------------------------------- */
function exportReport() {
    const rows = filteredEntries();
    const header = ['Ref No', 'Date', 'Type', 'Category', 'Description', 'Voucher No', 'Amount'];
    const lines = [header.join(',')];
    rows.forEach((e) => {
        lines.push([e.ref, e.date, e.type, `"${categoryName(e.categoryId)}"`, `"${(e.description || '').replace(/"/g, '""')}"`, `"${e.voucherNo || ''}"`, e.amount].join(','));
    });
    const blob = new Blob([lines.join('\n')], { type: 'text/csv' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `bmc-financial-report-${todayISO()}.csv`;
    link.click();
    URL.revokeObjectURL(url);
    showToast('success', 'fas fa-download', 'Financial report exported');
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
    populateCategorySelect();
    populateCategoryFilter();
    renderCatList();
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

    resetEntryForm();

    document.getElementById('entryForm').addEventListener('submit', handleEntrySubmit);
    document.getElementById('btnClearEntry').addEventListener('click', () => setTimeout(resetEntryForm, 0));
    document.querySelectorAll('input[name="e-type"]').forEach((r) => r.addEventListener('change', applyTypeToggleUI));

    document.getElementById('catForm').addEventListener('submit', handleCatSubmit);
    document.getElementById('btnCancelCat').addEventListener('click', resetCatForm);

    document.getElementById('searchInput').addEventListener('input', (e) => { state.search = e.target.value; renderTable(); });
    document.getElementById('typeFilter').addEventListener('change', (e) => { state.typeFilter = e.target.value; renderTable(); });
    document.getElementById('categoryFilter').addEventListener('change', (e) => { state.categoryFilter = e.target.value; renderTable(); });
    document.getElementById('btnResetFilters').addEventListener('click', () => {
        state.search = ''; state.typeFilter = 'all'; state.categoryFilter = 'all';
        document.getElementById('searchInput').value = '';
        document.getElementById('typeFilter').value = 'all';
        document.getElementById('categoryFilter').value = 'all';
        renderTable();
    });
    document.getElementById('btnExport').addEventListener('click', exportReport);

    document.getElementById('delCancel').addEventListener('click', () => { state.pendingDelete = null; document.getElementById('modalDelete').classList.remove('active'); });
    document.getElementById('delConfirm').addEventListener('click', confirmDelete);
    document.getElementById('modalDelete').addEventListener('click', (e) => { if (e.target.id === 'modalDelete') { state.pendingDelete = null; e.currentTarget.classList.remove('active'); } });

    document.getElementById('btnToggleSidebar').addEventListener('click', () => document.getElementById('shell').classList.toggle('sidebar-collapsed'));

    try {
        await refreshAll();
    } catch (err) {
        showToast('info', 'fas fa-circle-info', err.message || 'Failed to load financial data');
    }
    renderAll();
});
