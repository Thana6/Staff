/**
 * Batticaloa MC Staff Portal — Store Management (Accounts branch).
 * Backed by the real `staff` database via staff_backend/api/store_items_*.php
 * and store_transactions_*.php.
 *
 * Two record types:
 *  - Store Items (store_items table): the catalogue of stock items —
 *    set up once, rarely changes. Each carries a running currentStock
 *    balance updated by every transaction against it (maintained server-side).
 *  - Transactions (store_transactions table): Receipts (stock in) and
 *    Issues (stock out) — the everyday action.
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
    editingItemId: null,
    itemSearch: '',
    itemCategoryFilter: 'all',
    lowStockOnly: false,
    txnSearch: '',
    txnTypeFilter: 'all',
    pendingDelete: null, // { kind: 'item' | 'txn', id }
};
const charts = {};

/* ---------------------------------------------------------------
   Data cache
   --------------------------------------------------------------- */
let ITEMS = [];
let TXNS = [];
async function refreshItems() { ITEMS = await apiGet('store_items_list.php'); }
async function refreshTxns() { TXNS = await apiGet('store_transactions_list.php'); }
async function refreshAll() { await Promise.all([refreshItems(), refreshTxns()]); }
function loadItems() { return ITEMS; }
function loadTxns() { return TXNS; }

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
function itemName(id) { const it = loadItems().find((i) => Number(i.id) === Number(id)); return it ? it.itemName : 'Unknown Item'; }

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
   Store Items (setup)
   --------------------------------------------------------------- */
function populateItemSelect() {
    const items = loadItems().sort((a, b) => a.itemName.localeCompare(b.itemName));
    const sel = document.getElementById('tx-item');
    const prev = sel.value;
    if (!items.length) {
        sel.innerHTML = '<option value="">No items — add one below first</option>';
        sel.disabled = true;
        document.getElementById('btnSubmitTxn').disabled = true;
    } else {
        sel.disabled = false;
        document.getElementById('btnSubmitTxn').disabled = false;
        sel.innerHTML = items.map((it) => `<option value="${it.id}">${escapeHtml(it.itemCode)} — ${escapeHtml(it.itemName)} (${it.currentStock} ${escapeHtml(it.unit)})</option>`).join('');
        if (items.some((it) => String(it.id) === String(prev))) sel.value = prev;
    }
}
function populateCategoryFilter() {
    const cats = [...new Set(loadItems().map((it) => it.category).filter(Boolean))].sort();
    const sel = document.getElementById('itemCategoryFilter');
    const prev = sel.value || 'all';
    sel.innerHTML = '<option value="all">All Categories</option>' + cats.map((c) => `<option value="${escapeHtml(c)}">${escapeHtml(c)}</option>`).join('');
    sel.value = (prev === 'all' || cats.includes(prev)) ? prev : 'all';
}

function renderItemList() {
    const items = loadItems().sort((a, b) => a.itemName.localeCompare(b.itemName));
    const ul = document.getElementById('itemList');
    if (!items.length) {
        ul.innerHTML = '<li class="mini-empty">No store items yet. Add one above.</li>';
        return;
    }
    ul.innerHTML = items.map((it) => `
        <li>
            <div class="ml-info">
                <div class="ml-name">${escapeHtml(it.itemCode)} — ${escapeHtml(it.itemName)}</div>
                <div class="ml-meta">${it.currentStock} ${escapeHtml(it.unit)} in stock &middot; Reorder at ${it.reorderLevel}</div>
            </div>
            <div class="ml-actions">
                <button type="button" data-edit-item="${it.id}" title="Edit"><i class="fas fa-pen"></i></button>
                <button type="button" data-del-item="${it.id}" title="Delete"><i class="fas fa-trash"></i></button>
            </div>
        </li>
    `).join('');
    ul.querySelectorAll('[data-edit-item]').forEach((b) => b.addEventListener('click', () => editItem(Number(b.dataset.editItem))));
    ul.querySelectorAll('[data-del-item]').forEach((b) => b.addEventListener('click', () => requestDelete('item', Number(b.dataset.delItem), 'This item and its full transaction history will be permanently removed.')));
}

function resetItemForm() {
    document.getElementById('itemForm').reset();
    document.getElementById('itemId').value = '';
    document.getElementById('it-reorder').value = 0;
    document.getElementById('it-price').value = 0;
    document.getElementById('it-opening').value = 0;
    state.editingItemId = null;
    document.getElementById('btnSubmitItem').innerHTML = '<i class="fas fa-plus"></i> Add Item';
    document.getElementById('btnCancelItem').style.display = 'none';
    document.getElementById('editItemBanner').classList.remove('visible');
    document.getElementById('openingStockField').style.display = 'block';
}
function editItem(id) {
    id = Number(id);
    const it = loadItems().find((x) => Number(x.id) === id);
    if (!it) return;
    state.editingItemId = id;
    document.getElementById('itemId').value = it.id;
    document.getElementById('it-code').value = it.itemCode;
    document.getElementById('it-unit').value = it.unit;
    document.getElementById('it-name').value = it.itemName;
    document.getElementById('it-category').value = it.category || '';
    document.getElementById('it-reorder').value = it.reorderLevel;
    document.getElementById('it-price').value = it.unitPrice;
    document.getElementById('btnSubmitItem').innerHTML = '<i class="fas fa-check"></i> Update Item';
    document.getElementById('btnCancelItem').style.display = 'flex';
    document.getElementById('editItemBanner').classList.add('visible');
    document.getElementById('openingStockField').style.display = 'none';
    document.getElementById('itemsDetails').open = true;
}
async function handleItemSubmit(e) {
    e.preventDefault();
    const itemCode = document.getElementById('it-code').value.trim();
    const unit = document.getElementById('it-unit').value.trim();
    const itemName = document.getElementById('it-name').value.trim();
    const category = document.getElementById('it-category').value.trim();
    const reorderLevel = Number(document.getElementById('it-reorder').value || 0);
    const unitPrice = Number(document.getElementById('it-price').value || 0);
    const opening = Number(document.getElementById('it-opening').value || 0);

    if (!itemCode || !unit || !itemName) { showToast('info', 'fas fa-circle-info', 'Enter Item Code, Name and Unit.'); return; }

    try {
        if (state.editingItemId) {
            await apiPost('store_items_update.php', { id: state.editingItemId, itemCode, unit, itemName, category, reorderLevel, unitPrice });
            showToast('success', 'fas fa-circle-check', 'Item updated');
        } else {
            await apiPost('store_items_create.php', { itemCode, unit, itemName, category, reorderLevel, unitPrice, opening });
            showToast('success', 'fas fa-circle-check', 'Item added');
        }
        await refreshAll();
        resetItemForm();
        renderAll();
    } catch (err) {
        showToast('info', 'fas fa-circle-info', err.message || 'Failed to save item');
    }
}

/* ---------------------------------------------------------------
   Transactions (frequent action)
   --------------------------------------------------------------- */
function resetTxnForm() {
    document.getElementById('txnForm').reset();
    document.getElementById('tx-date').value = todayISO();
}
async function handleTxnSubmit(e) {
    e.preventDefault();
    const itemId = Number(document.getElementById('tx-item').value);
    const type = document.getElementById('tx-type').value;
    const quantity = Number(document.getElementById('tx-qty').value);
    const date = document.getElementById('tx-date').value;
    const reference = document.getElementById('tx-ref').value.trim();
    const party = document.getElementById('tx-party').value.trim();
    const note = document.getElementById('tx-note').value.trim();

    if (!itemId || !type || !quantity || quantity <= 0 || !date) {
        showToast('info', 'fas fa-circle-info', 'Please fill Item, Type, Quantity and Date.');
        return;
    }

    const item = loadItems().find((i) => Number(i.id) === itemId);
    if (!item) return;

    try {
        await apiPost('store_transactions_create.php', { itemId, type, quantity, date, reference, party, note });
        await refreshAll();
        showToast('success', 'fas fa-circle-check', `${type} recorded for ${item.itemName}`);
        resetTxnForm();
        renderAll();
    } catch (err) {
        showToast('info', 'fas fa-circle-exclamation', err.message || 'Failed to record transaction');
    }
}

/* ---------------------------------------------------------------
   Items table
   --------------------------------------------------------------- */
function filteredItems() {
    const q = state.itemSearch.trim().toLowerCase();
    return loadItems()
        .filter((it) => state.itemCategoryFilter === 'all' || it.category === state.itemCategoryFilter)
        .filter((it) => !state.lowStockOnly || it.currentStock <= it.reorderLevel)
        .filter((it) => !q || it.itemCode.toLowerCase().includes(q) || it.itemName.toLowerCase().includes(q))
        .sort((a, b) => a.itemName.localeCompare(b.itemName));
}
function renderItemsTable() {
    const list = filteredItems();
    const tbody = document.getElementById('itemsBody');
    document.getElementById('itemsMeta').textContent = `${list.length} of ${loadItems().length} item${loadItems().length === 1 ? '' : 's'}`;

    if (!list.length) {
        tbody.innerHTML = `<tr><td colspan="8" class="empty-state"><i class="fas fa-box-open" style="font-size:1.4rem;display:block;margin-bottom:8px;color:var(--text-light);"></i>No store items found.</td></tr>`;
        return;
    }
    tbody.innerHTML = list.map((it) => {
        const low = it.currentStock <= it.reorderLevel;
        return `
        <tr data-open-item="${it.id}">
            <td class="code-cell">${escapeHtml(it.itemCode)}</td>
            <td>${escapeHtml(it.itemName)}</td>
            <td>${escapeHtml(it.category) || '&mdash;'}</td>
            <td>${escapeHtml(it.unit)}</td>
            <td class="num-cell">${it.currentStock} <span class="badge ${low ? 'st-low' : 'st-ok'}" style="margin-left:6px;">${low ? 'Low' : 'OK'}</span></td>
            <td class="num-cell">${it.reorderLevel}</td>
            <td class="num-cell">${formatMoney(it.currentStock * it.unitPrice)}</td>
            <td>
                <div class="action-cell">
                    <button class="icon-btn view" data-view-item="${it.id}" title="Ledger"><i class="fas fa-clock-rotate-left"></i></button>
                    <button class="icon-btn edit" data-edit-item2="${it.id}" title="Edit"><i class="fas fa-pen"></i></button>
                    <button class="icon-btn del" data-del-item2="${it.id}" title="Delete"><i class="fas fa-trash"></i></button>
                </div>
            </td>
        </tr>`;
    }).join('');

    tbody.querySelectorAll('[data-open-item]').forEach((row) => row.addEventListener('click', (e) => {
        if (e.target.closest('[data-edit-item2]') || e.target.closest('[data-del-item2]')) return;
        openLedger(Number(row.dataset.openItem));
    }));
    tbody.querySelectorAll('[data-view-item]').forEach((b) => b.addEventListener('click', (e) => { e.stopPropagation(); openLedger(Number(b.dataset.viewItem)); }));
    tbody.querySelectorAll('[data-edit-item2]').forEach((b) => b.addEventListener('click', (e) => { e.stopPropagation(); editItem(Number(b.dataset.editItem2)); }));
    tbody.querySelectorAll('[data-del-item2]').forEach((b) => b.addEventListener('click', (e) => { e.stopPropagation(); requestDelete('item', Number(b.dataset.delItem2), 'This item and its full transaction history will be permanently removed.'); }));
}

function openLedger(itemId) {
    itemId = Number(itemId);
    const it = loadItems().find((x) => Number(x.id) === itemId);
    if (!it) return;
    document.getElementById('ledgerItemName').textContent = `${it.itemCode} — ${it.itemName}`;
    document.getElementById('ledgerItemMeta').textContent = `${it.category || 'Uncategorised'} · ${it.unit}`;
    document.getElementById('ledgerDetail').innerHTML = `
        <div class="detail-label">Current Stock</div><div class="detail-value">${it.currentStock} ${escapeHtml(it.unit)}</div>
        <div class="detail-label">Reorder Level</div><div class="detail-value">${it.reorderLevel}</div>
        <div class="detail-label">Unit Price</div><div class="detail-value">${formatMoney(it.unitPrice)}</div>
        <div class="detail-label">Stock Value</div><div class="detail-value">${formatMoney(it.currentStock * it.unitPrice)}</div>
    `;
    const rows = loadTxns().filter((t) => Number(t.itemId) === itemId).sort((a, b) => b.date.localeCompare(a.date) || b.createdAt.localeCompare(a.createdAt));
    const table = document.getElementById('ledgerTable');
    if (!rows.length) {
        table.innerHTML = `<tr><td style="color:var(--text-light);padding:6px 0;">No transactions recorded yet.</td></tr>`;
    } else {
        table.innerHTML = `
            <thead><tr><th>Date</th><th>Type</th><th>Qty</th><th>Balance</th><th>Ref</th></tr></thead>
            <tbody>${rows.map((t) => `<tr><td>${formatDate(t.date)}</td><td><span class="badge type-${t.type}">${t.type}</span></td><td>${t.quantity}</td><td>${t.balanceAfter}</td><td>${escapeHtml(t.reference) || '&mdash;'}</td></tr>`).join('')}</tbody>
        `;
    }
    document.getElementById('modalLedger').classList.add('active');
}

/* ---------------------------------------------------------------
   Transactions table
   --------------------------------------------------------------- */
function filteredTxns() {
    const q = state.txnSearch.trim().toLowerCase();
    return loadTxns()
        .filter((t) => state.txnTypeFilter === 'all' || t.type === state.txnTypeFilter)
        .filter((t) => !q || itemName(t.itemId).toLowerCase().includes(q) || (t.reference || '').toLowerCase().includes(q))
        .sort((a, b) => b.date.localeCompare(a.date) || b.createdAt.localeCompare(a.createdAt));
}
function renderTxnTable() {
    const list = filteredTxns();
    const tbody = document.getElementById('txnBody');
    document.getElementById('txnMeta').textContent = `${list.length} of ${loadTxns().length} transaction${loadTxns().length === 1 ? '' : 's'}`;

    if (!list.length) {
        tbody.innerHTML = `<tr><td colspan="7" class="empty-state"><i class="fas fa-clock-rotate-left" style="font-size:1.4rem;display:block;margin-bottom:8px;color:var(--text-light);"></i>No transactions found.</td></tr>`;
        return;
    }
    tbody.innerHTML = list.map((t) => `
        <tr>
            <td>${formatDate(t.date)}</td>
            <td>${escapeHtml(itemName(t.itemId))}</td>
            <td><span class="badge type-${t.type}">${t.type}</span></td>
            <td class="num-cell">${t.quantity}</td>
            <td>${escapeHtml(t.reference) || '&mdash;'}</td>
            <td>${escapeHtml(t.party) || '&mdash;'}</td>
            <td><div class="action-cell"><button class="icon-btn del" data-del-txn="${t.id}" title="Delete"><i class="fas fa-trash"></i></button></div></td>
        </tr>
    `).join('');
    tbody.querySelectorAll('[data-del-txn]').forEach((b) => b.addEventListener('click', () => requestDelete('txn', Number(b.dataset.delTxn), 'This transaction will be removed and the item\'s stock balance will be reversed.')));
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
        if (pending.kind === 'item') {
            await apiPost('store_items_delete.php', { id: pending.id });
            if (Number(state.editingItemId) === Number(pending.id)) resetItemForm();
            showToast('info', 'fas fa-trash', 'Item deleted');
        } else if (pending.kind === 'txn') {
            await apiPost('store_transactions_delete.php', { id: pending.id });
            showToast('info', 'fas fa-trash', 'Transaction removed, stock balance reversed');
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
    const items = loadItems();
    const txns = loadTxns();
    const thisMonth = todayISO().slice(0, 7);

    document.getElementById('kpiTotalItems').textContent = items.length;
    document.getElementById('kpiLowStock').textContent = items.filter((it) => it.currentStock <= it.reorderLevel).length;
    document.getElementById('kpiStockValue').textContent = formatMoney(items.reduce((sum, it) => sum + it.currentStock * it.unitPrice, 0));
    document.getElementById('kpiTxnMonth').textContent = txns.filter((t) => t.date.startsWith(thisMonth)).length;
}

/* ---------------------------------------------------------------
   Charts
   --------------------------------------------------------------- */
function destroyChart(key) { if (charts[key]) { charts[key].destroy(); delete charts[key]; } }
function renderCharts() {
    if (typeof Chart === 'undefined') return;

    const items = loadItems();
    const catMap = {};
    items.forEach((it) => { const c = it.category || 'Uncategorised'; catMap[c] = (catMap[c] || 0) + it.currentStock * it.unitPrice; });
    const catLabels = Object.keys(catMap);
    const palette = ['#1a2e5a', '#c9a227', '#2980b9', '#6c4fa1', '#e67e22', '#2e7d4f', '#c0392b'];
    destroyChart('category');
    charts.category = new Chart(document.getElementById('categoryChart'), {
        type: 'doughnut',
        data: { labels: catLabels, datasets: [{ data: catLabels.map((c) => catMap[c]), backgroundColor: catLabels.map((_, i) => palette[i % palette.length]), borderWidth: 2, borderColor: '#fff' }] },
        options: { responsive: true, maintainAspectRatio: false, cutout: '58%', plugins: { legend: { position: 'bottom', labels: { usePointStyle: true, boxWidth: 8, font: { size: 10 } } } } },
    });

    const thisMonth = todayISO().slice(0, 7);
    const monthTxns = loadTxns().filter((t) => t.date.startsWith(thisMonth));
    const receiptQty = monthTxns.filter((t) => t.type === 'Receipt').reduce((s, t) => s + t.quantity, 0);
    const issueQty = monthTxns.filter((t) => t.type === 'Issue').reduce((s, t) => s + t.quantity, 0);
    destroyChart('txnType');
    charts.txnType = new Chart(document.getElementById('txnTypeChart'), {
        type: 'bar',
        data: { labels: ['Receipts', 'Issues'], datasets: [{ data: [receiptQty, issueQty], backgroundColor: ['#2e7d4f', '#e67e22'], borderRadius: 6, maxBarThickness: 60 }] },
        options: { responsive: true, maintainAspectRatio: false, plugins: { legend: { display: false } }, scales: { y: { beginAtZero: true, ticks: { precision: 0 } } } },
    });
}

/* ---------------------------------------------------------------
   Export
   --------------------------------------------------------------- */
function exportItems() {
    const rows = filteredItems();
    const header = ['Item Code', 'Item Name', 'Category', 'Unit', 'Current Stock', 'Reorder Level', 'Unit Price', 'Stock Value'];
    const lines = [header.join(',')];
    rows.forEach((it) => {
        lines.push([it.itemCode, `"${it.itemName}"`, `"${it.category || ''}"`, it.unit, it.currentStock, it.reorderLevel, it.unitPrice, (it.currentStock * it.unitPrice).toFixed(2)].join(','));
    });
    const blob = new Blob([lines.join('\n')], { type: 'text/csv' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `bmc-store-report-${todayISO()}.csv`;
    a.click();
    URL.revokeObjectURL(url);
    showToast('success', 'fas fa-download', 'Stock report exported');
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
    populateItemSelect();
    populateCategoryFilter();
    renderItemList();
    renderKpis();
    renderCharts();
    renderItemsTable();
    renderTxnTable();
}

/* ---------------------------------------------------------------
   Init
   --------------------------------------------------------------- */
document.addEventListener('DOMContentLoaded', async () => {
    updateDateTime();
    setInterval(updateDateTime, 30000);

    resetTxnForm();
    resetItemForm();

    document.getElementById('txnForm').addEventListener('submit', handleTxnSubmit);
    document.getElementById('btnClearTxn').addEventListener('click', () => setTimeout(resetTxnForm, 0));

    document.getElementById('itemForm').addEventListener('submit', handleItemSubmit);
    document.getElementById('btnCancelItem').addEventListener('click', resetItemForm);

    document.getElementById('itemSearch').addEventListener('input', (e) => { state.itemSearch = e.target.value; renderItemsTable(); });
    document.getElementById('itemCategoryFilter').addEventListener('change', (e) => { state.itemCategoryFilter = e.target.value; renderItemsTable(); });
    document.getElementById('btnLowStockOnly').addEventListener('click', (e) => {
        state.lowStockOnly = !state.lowStockOnly;
        e.currentTarget.classList.toggle('active-sort', state.lowStockOnly);
        e.currentTarget.style.borderColor = state.lowStockOnly ? 'var(--danger)' : '';
        e.currentTarget.style.color = state.lowStockOnly ? 'var(--danger)' : '';
        renderItemsTable();
    });
    document.getElementById('btnExportItems').addEventListener('click', exportItems);

    document.getElementById('txnSearch').addEventListener('input', (e) => { state.txnSearch = e.target.value; renderTxnTable(); });
    document.getElementById('txnTypeFilter').addEventListener('change', (e) => { state.txnTypeFilter = e.target.value; renderTxnTable(); });
    document.getElementById('btnResetTxnFilters').addEventListener('click', () => {
        state.txnSearch = ''; state.txnTypeFilter = 'all';
        document.getElementById('txnSearch').value = '';
        document.getElementById('txnTypeFilter').value = 'all';
        renderTxnTable();
    });

    document.getElementById('ledgerClose').addEventListener('click', () => document.getElementById('modalLedger').classList.remove('active'));
    document.getElementById('modalLedger').addEventListener('click', (e) => { if (e.target.id === 'modalLedger') e.currentTarget.classList.remove('active'); });

    document.getElementById('delCancel').addEventListener('click', () => { state.pendingDelete = null; document.getElementById('modalDelete').classList.remove('active'); });
    document.getElementById('delConfirm').addEventListener('click', confirmDelete);
    document.getElementById('modalDelete').addEventListener('click', (e) => { if (e.target.id === 'modalDelete') { state.pendingDelete = null; e.currentTarget.classList.remove('active'); } });

    document.getElementById('btnToggleSidebar').addEventListener('click', () => document.getElementById('shell').classList.toggle('sidebar-collapsed'));

    try {
        await refreshAll();
    } catch (err) {
        showToast('info', 'fas fa-circle-info', err.message || 'Failed to load store data');
    }
    renderAll();
});
