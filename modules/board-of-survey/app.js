/**
 * Batticaloa MC Staff Portal — Board of Survey (Accounts branch).
 * Backed by the real `staff` database via staff_backend/api/board_of_survey_*.php
 * and board_of_survey_item_*.php.
 *
 * A Board of Survey is the periodic physical verification of stores /
 * assets against book records. Each survey is created with its header
 * (date, section, board members), then verified items are added one at
 * a time — book qty vs physical qty vs condition — with the survey
 * moving through Draft → Completed → Approved.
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

const CONDITIONS = ['Good', 'Damaged', 'Obsolete', 'Missing'];
const STATUSES = ['Draft', 'Completed', 'Approved'];

const state = {
    search: '',
    statusFilter: 'all',
    activeId: null,
    pendingDeleteId: null,
};
const charts = {};

/* ---------------------------------------------------------------
   Data cache
   --------------------------------------------------------------- */
let SURVEYS = [];
async function refreshSurveys() { SURVEYS = await apiGet('board_of_survey_list.php'); }
function loadSurveys() { return SURVEYS; }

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
   Create survey (frequent action)
   --------------------------------------------------------------- */
async function handleBosSubmit(e) {
    e.preventDefault();
    const date = document.getElementById('b-date').value;
    const section = document.getElementById('b-section').value.trim();
    const boardMembers = document.getElementById('b-members').value.trim();
    if (!date || !section || !boardMembers) { showToast('info', 'fas fa-circle-info', 'Please fill all fields.'); return; }

    try {
        const result = await apiPost('board_of_survey_create.php', { date, section, boardMembers });
        await refreshSurveys();
        showToast('success', 'fas fa-circle-check', `${result.ref} created`);
        document.getElementById('bosForm').reset();
        document.getElementById('b-date').value = todayISO();
        renderAll();
    } catch (err) {
        showToast('info', 'fas fa-circle-info', err.message || 'Failed to create survey');
    }
}

/* ---------------------------------------------------------------
   Table
   --------------------------------------------------------------- */
function filteredSurveys() {
    const q = state.search.trim().toLowerCase();
    return loadSurveys()
        .filter((s) => state.statusFilter === 'all' || s.status === state.statusFilter)
        .filter((s) => !q || (s.ref || '').toLowerCase().includes(q) || s.section.toLowerCase().includes(q))
        .sort((a, b) => b.date.localeCompare(a.date) || b.createdAt.localeCompare(a.createdAt));
}
function renderTable() {
    const list = filteredSurveys();
    const tbody = document.getElementById('tableBody');
    document.getElementById('recordsMeta').textContent = `${list.length} of ${loadSurveys().length} survey${loadSurveys().length === 1 ? '' : 's'}`;

    if (!list.length) {
        tbody.innerHTML = `<tr><td colspan="7" class="empty-state"><i class="fas fa-clipboard" style="font-size:1.4rem;display:block;margin-bottom:8px;color:var(--text-light);"></i>No survey records found.</td></tr>`;
        return;
    }
    tbody.innerHTML = list.map((s) => `
        <tr data-open="${s.id}">
            <td class="ref-cell">${escapeHtml(s.ref)}</td>
            <td>${formatDate(s.date)}</td>
            <td>${escapeHtml(s.section)}</td>
            <td>${escapeHtml(s.boardMembers).slice(0, 40)}${s.boardMembers.length > 40 ? '…' : ''}</td>
            <td class="num-cell">${s.items.length}</td>
            <td><span class="badge st-${s.status}">${s.status}</span></td>
            <td><div class="action-cell"><button class="icon-btn del" data-del="${s.id}" title="Delete"><i class="fas fa-trash"></i></button></div></td>
        </tr>
    `).join('');

    tbody.querySelectorAll('[data-open]').forEach((row) => row.addEventListener('click', (e) => { if (e.target.closest('[data-del]')) return; openDetail(Number(row.dataset.open)); }));
    tbody.querySelectorAll('[data-del]').forEach((b) => b.addEventListener('click', (e) => { e.stopPropagation(); requestDelete(Number(b.dataset.del)); }));
}

/* ---------------------------------------------------------------
   Detail modal — item verification + status
   --------------------------------------------------------------- */
function openDetail(id) {
    id = Number(id);
    const s = loadSurveys().find((x) => Number(x.id) === id);
    if (!s) return;
    state.activeId = id;

    document.getElementById('detailRef').textContent = s.ref;
    document.getElementById('detailMeta').textContent = `${s.section} · ${formatDate(s.date)}`;
    document.getElementById('detailHeader').innerHTML = `
        <div class="detail-label">Board Members</div><div class="detail-value">${escapeHtml(s.boardMembers)}</div>
        <div class="detail-label">Status</div><div class="detail-value"><span class="badge st-${s.status}">${s.status}</span></div>
        ${s.status === 'Approved' ? `<div class="detail-label">Approved By</div><div class="detail-value">${escapeHtml(s.approvedBy) || '&mdash;'} ${s.approvedDate ? '(' + formatDate(s.approvedDate) + ')' : ''}</div>` : ''}
    `;
    document.getElementById('st-new').value = s.status;
    document.getElementById('st-approver').value = s.approvedBy || '';

    renderItemsTable(s);
    document.getElementById('modalDetail').classList.add('active');
}
function closeDetail() {
    document.getElementById('modalDetail').classList.remove('active');
    state.activeId = null;
}

function renderItemsTable(survey) {
    const table = document.getElementById('itemsTable');
    if (!survey.items.length) {
        table.innerHTML = `<tr><td style="color:var(--text-light);padding:6px 0;">No items verified yet.</td></tr>`;
        return;
    }
    table.innerHTML = `
        <thead><tr><th>Item</th><th>Code</th><th>Book</th><th>Physical</th><th>Variance</th><th>Condition</th><th>Remarks</th><th></th></tr></thead>
        <tbody>${survey.items.map((it) => {
            const variance = Number(it.physicalQty) - Number(it.bookQty);
            const vClass = variance > 0 ? 'variance-pos' : variance < 0 ? 'variance-neg' : 'variance-zero';
            return `<tr>
                <td>${escapeHtml(it.itemName)}</td>
                <td>${escapeHtml(it.code) || '&mdash;'}</td>
                <td>${it.bookQty}</td>
                <td>${it.physicalQty}</td>
                <td class="${vClass}">${variance > 0 ? '+' : ''}${variance}</td>
                <td><span class="badge cond-${it.condition}">${it.condition}</span></td>
                <td>${escapeHtml(it.remarks) || '&mdash;'}</td>
                <td><button class="mini-del" data-del-item="${it.id}" title="Remove"><i class="fas fa-xmark"></i></button></td>
            </tr>`;
        }).join('')}</tbody>
    `;
    table.querySelectorAll('[data-del-item]').forEach((b) => b.addEventListener('click', () => removeSurveyItem(Number(b.dataset.delItem))));
}

async function addSurveyItem() {
    if (!state.activeId) return;
    const itemName = document.getElementById('bi-name').value.trim();
    const code = document.getElementById('bi-code').value.trim();
    const bookQty = Number(document.getElementById('bi-book').value || 0);
    const physicalQty = Number(document.getElementById('bi-physical').value || 0);
    const condition = document.getElementById('bi-condition').value;
    const remarks = document.getElementById('bi-remarks').value.trim();

    if (!itemName) { showToast('info', 'fas fa-circle-info', 'Enter an item name.'); return; }

    try {
        await apiPost('board_of_survey_item_add.php', { surveyId: state.activeId, itemName, code, bookQty, physicalQty, condition, remarks });
        await refreshSurveys();
        const s = loadSurveys().find((x) => Number(x.id) === Number(state.activeId));

        document.getElementById('bi-name').value = '';
        document.getElementById('bi-code').value = '';
        document.getElementById('bi-book').value = '';
        document.getElementById('bi-physical').value = '';
        document.getElementById('bi-remarks').value = '';
        showToast('success', 'fas fa-circle-check', 'Item added to survey');
        renderItemsTable(s);
        renderAll();
    } catch (err) {
        showToast('info', 'fas fa-circle-info', err.message || 'Failed to add item');
    }
}
async function removeSurveyItem(itemId) {
    if (!state.activeId) return;
    try {
        await apiPost('board_of_survey_item_delete.php', { id: itemId });
        await refreshSurveys();
        const s = loadSurveys().find((x) => Number(x.id) === Number(state.activeId));
        showToast('info', 'fas fa-trash', 'Item removed');
        renderItemsTable(s);
        renderAll();
    } catch (err) {
        showToast('info', 'fas fa-circle-info', err.message || 'Failed to remove item');
    }
}

async function updateStatus() {
    if (!state.activeId) return;
    const newStatus = document.getElementById('st-new').value;
    const approver = document.getElementById('st-approver').value.trim();
    const s = loadSurveys().find((x) => Number(x.id) === Number(state.activeId));
    if (!s) return;

    try {
        await apiPost('board_of_survey_update_status.php', { id: s.id, status: newStatus, approvedBy: approver });
        await refreshSurveys();
        showToast('success', 'fas fa-circle-check', `Status updated to ${newStatus}`);
        openDetail(s.id);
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
        await apiPost('board_of_survey_delete.php', { id: state.pendingDeleteId });
        await refreshSurveys();
        if (Number(state.activeId) === Number(state.pendingDeleteId)) closeDetail();
        state.pendingDeleteId = null;
        document.getElementById('modalDelete').classList.remove('active');
        showToast('info', 'fas fa-trash', 'Survey deleted');
        renderAll();
    } catch (err) {
        showToast('info', 'fas fa-circle-info', err.message || 'Failed to delete survey');
    }
}

/* ---------------------------------------------------------------
   KPIs
   --------------------------------------------------------------- */
function renderKpis() {
    const all = loadSurveys();
    document.getElementById('kpiTotal').textContent = all.length;
    document.getElementById('kpiDraft').textContent = all.filter((s) => s.status === 'Draft').length;

    let varianceCount = 0, missingDamaged = 0;
    all.forEach((s) => s.items.forEach((it) => {
        if (Number(it.physicalQty) !== Number(it.bookQty)) varianceCount++;
        if (it.condition === 'Missing' || it.condition === 'Damaged') missingDamaged++;
    }));
    document.getElementById('kpiVariance').textContent = varianceCount;
    document.getElementById('kpiMissing').textContent = missingDamaged;
}

/* ---------------------------------------------------------------
   Charts
   --------------------------------------------------------------- */
function destroyChart(key) { if (charts[key]) { charts[key].destroy(); delete charts[key]; } }
function renderCharts() {
    if (typeof Chart === 'undefined') return;

    const all = loadSurveys();
    const statusCounts = STATUSES.map((st) => all.filter((s) => s.status === st).length);
    destroyChart('status');
    charts.status = new Chart(document.getElementById('statusChart'), {
        type: 'doughnut',
        data: { labels: STATUSES, datasets: [{ data: statusCounts, backgroundColor: ['#e67e22', '#2980b9', '#2e7d4f'], borderWidth: 2, borderColor: '#fff' }] },
        options: { responsive: true, maintainAspectRatio: false, cutout: '58%', plugins: { legend: { position: 'bottom', labels: { usePointStyle: true, boxWidth: 8, font: { size: 10 } } } } },
    });

    const allItems = all.flatMap((s) => s.items);
    const condCounts = CONDITIONS.map((c) => allItems.filter((it) => it.condition === c).length);
    destroyChart('condition');
    charts.condition = new Chart(document.getElementById('conditionChart'), {
        type: 'bar',
        data: { labels: CONDITIONS, datasets: [{ data: condCounts, backgroundColor: ['#2e7d4f', '#e67e22', '#6c4fa1', '#c0392b'], borderRadius: 6, maxBarThickness: 40 }] },
        options: { responsive: true, maintainAspectRatio: false, plugins: { legend: { display: false } }, scales: { y: { beginAtZero: true, ticks: { precision: 0 } } } },
    });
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

    document.getElementById('b-date').value = todayISO();

    document.getElementById('bosForm').addEventListener('submit', handleBosSubmit);

    document.getElementById('searchInput').addEventListener('input', (e) => { state.search = e.target.value; renderTable(); });
    document.getElementById('statusFilter').addEventListener('change', (e) => { state.statusFilter = e.target.value; renderTable(); });
    document.getElementById('btnResetFilters').addEventListener('click', () => {
        state.search = ''; state.statusFilter = 'all';
        document.getElementById('searchInput').value = '';
        document.getElementById('statusFilter').value = 'all';
        renderTable();
    });

    document.getElementById('detailClose').addEventListener('click', closeDetail);
    document.getElementById('modalDetail').addEventListener('click', (e) => { if (e.target.id === 'modalDetail') closeDetail(); });
    document.getElementById('btnAddSurveyItem').addEventListener('click', addSurveyItem);
    document.getElementById('btnUpdateStatus').addEventListener('click', updateStatus);
    document.getElementById('btnDeleteFromDetail').addEventListener('click', () => { const id = state.activeId; closeDetail(); requestDelete(id); });

    document.getElementById('delCancel').addEventListener('click', () => { state.pendingDeleteId = null; document.getElementById('modalDelete').classList.remove('active'); });
    document.getElementById('delConfirm').addEventListener('click', confirmDelete);
    document.getElementById('modalDelete').addEventListener('click', (e) => { if (e.target.id === 'modalDelete') { state.pendingDeleteId = null; e.currentTarget.classList.remove('active'); } });

    document.getElementById('btnToggleSidebar').addEventListener('click', () => document.getElementById('shell').classList.toggle('sidebar-collapsed'));

    try {
        await refreshSurveys();
    } catch (err) {
        showToast('info', 'fas fa-circle-info', err.message || 'Failed to load surveys');
    }
    renderAll();
});
