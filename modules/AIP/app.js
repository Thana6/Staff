/**
 * Batticaloa MC Staff Portal — Annual Implementation Programme (AIP) Dashboard.
 * Backed by the real `staff` database via staff_backend/api/aip_*.php.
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

const TYPES = ['Council Fund', 'PSDG', 'AMP', 'CBG', 'Tourism', 'Sports', 'Green SL', 'MRF', 'Other Dept'];
const STATUSES = ['Not Started', 'Ongoing', 'Delayed', 'Completed'];

const TYPE_HEX = {
    'Council Fund': '#1a2e5a',
    'PSDG': '#243d7a',
    'AMP': '#c9a227',
    'CBG': '#e8bf45',
    'Tourism': '#2980b9',
    'Sports': '#6c4fa1',
    'Green SL': '#2e7d4f',
    'MRF': '#e67e22',
    'Other Dept': '#8a96ab',
};
const STATUS_HEX = { 'Not Started': '#8a96ab', 'Ongoing': '#2980b9', 'Delayed': '#c0392b', 'Completed': '#2e7d4f' };

const state = {
    search: '',
    typeFilter: 'all',
    statusFilter: 'all',
    sort: 'allocation',
    desc: true,
    editingId: null,
    pendingDeleteId: null,
};
const charts = {};

/* ---------------------------------------------------------------
   Server-backed cache
   --------------------------------------------------------------- */
let ENTRIES = [];
async function refreshEntries() { ENTRIES = await apiGet('aip_list.php'); }
function loadEntries() { return ENTRIES; }

/* ---------------------------------------------------------------
   Helpers
   --------------------------------------------------------------- */
function escapeHtml(str) {
    const div = document.createElement('div');
    div.textContent = str == null ? '' : str;
    return div.innerHTML;
}
function slug(str) { return (str || '').toLowerCase().replace(/\s+/g, '-'); }
function formatMoney(n) { return 'LKR ' + Number(n || 0).toLocaleString('en-LK', { minimumFractionDigits: 2, maximumFractionDigits: 2 }); }

function filteredEntries() {
    const q = state.search.trim().toLowerCase();
    let list = loadEntries()
        .filter((p) => state.typeFilter === 'all' || p.projectType === state.typeFilter)
        .filter((p) => state.statusFilter === 'all' || p.status === state.statusFilter)
        .filter((p) => !q || p.activity.toLowerCase().includes(q) || p.service.toLowerCase().includes(q) || (p.gnDivision || '').toLowerCase().includes(q));

    list.sort((a, b) => {
        if (state.sort === 'allocation') return a.allocation - b.allocation;
        if (state.sort === 'progress') return a.progress - b.progress;
        if (state.sort === 'type') return a.projectType.localeCompare(b.projectType);
        if (state.sort === 'activity') return a.activity.localeCompare(b.activity);
        if (state.sort === 'status') return a.status.localeCompare(b.status);
        return 0;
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
   Form: create / edit / delete
   --------------------------------------------------------------- */
function resetFormToCreateMode() {
    document.getElementById('aipForm').reset();
    document.getElementById('entryId').value = '';
    document.getElementById('f-progress').value = 0;
    document.getElementById('progressNumLabel').textContent = '0%';
    document.getElementById('f-status').value = 'Not Started';
    state.editingId = null;
    document.getElementById('editBanner').classList.remove('visible');
    document.getElementById('btnSubmit').innerHTML = '<i class="fas fa-check"></i> Add Entry';
}

function editEntry(id) {
    const p = loadEntries().find((x) => x.id === id);
    if (!p) return;
    state.editingId = id;
    document.getElementById('entryId').value = p.id;
    document.getElementById('f-type').value = p.projectType;
    document.getElementById('f-activity').value = p.activity;
    document.getElementById('f-service').value = p.service;
    document.getElementById('f-allocation').value = p.allocation;
    document.getElementById('f-gn').value = p.gnDivision || '';
    document.getElementById('f-progress').value = p.progress;
    document.getElementById('progressNumLabel').textContent = `${p.progress}%`;
    document.getElementById('f-status').value = p.status;
    document.getElementById('editBanner').classList.add('visible');
    document.getElementById('btnSubmit').innerHTML = '<i class="fas fa-check"></i> Update Entry';

    if (document.getElementById('shell').classList.contains('sidebar-collapsed')) {
        document.getElementById('shell').classList.remove('sidebar-collapsed');
    }
    document.getElementById('formSidebar').scrollIntoView({ behavior: 'smooth', block: 'start' });
}

async function handleSubmit(e) {
    e.preventDefault();
    const projectType = document.getElementById('f-type').value;
    const activity = document.getElementById('f-activity').value.trim();
    const service = document.getElementById('f-service').value.trim();
    const allocation = parseFloat(document.getElementById('f-allocation').value);
    const gnDivision = document.getElementById('f-gn').value.trim();
    const progress = Number(document.getElementById('f-progress').value);
    const status = document.getElementById('f-status').value;
    if (!projectType || !activity || !service || isNaN(allocation) || !status) return;

    const payload = { projectType, activity, service, allocation, gnDivision, progress, status };
    try {
        if (state.editingId) {
            await apiPost('aip_update.php', { ...payload, id: state.editingId });
            showToast('success', 'fas fa-circle-check', 'Entry updated');
        } else {
            await apiPost('aip_create.php', payload);
            showToast('success', 'fas fa-circle-check', 'Entry added');
        }
        await refreshEntries();
        resetFormToCreateMode();
        renderAll();
    } catch (err) {
        showToast('info', 'fas fa-circle-info', err.message || 'Could not save entry.');
    }
}

function requestDelete(id) {
    state.pendingDeleteId = id;
    document.getElementById('modalDelete').classList.add('active');
}
async function confirmDelete() {
    if (!state.pendingDeleteId) return;
    try {
        await apiPost('aip_delete.php', { id: state.pendingDeleteId });
        await refreshEntries();
        if (state.editingId === state.pendingDeleteId) resetFormToCreateMode();
        state.pendingDeleteId = null;
        document.getElementById('modalDelete').classList.remove('active');
        showToast('info', 'fas fa-trash', 'Entry deleted');
        renderAll();
    } catch (err) {
        showToast('info', 'fas fa-circle-info', err.message || 'Could not delete entry.');
    }
}

/* ---------------------------------------------------------------
   Table
   --------------------------------------------------------------- */
function renderTable(list) {
    const tbody = document.getElementById('tableBody');
    if (!list.length) {
        tbody.innerHTML = `<tr><td colspan="7" class="empty-state"><i class="fas fa-diagram-project" style="font-size:1.4rem;display:block;margin-bottom:8px;color:var(--text-light);"></i>No AIP entries found.</td></tr>`;
        return;
    }
    tbody.innerHTML = list.map((p) => `
        <tr>
            <td><span class="badge type-${slug(p.projectType)}">${escapeHtml(p.projectType)}</span></td>
            <td class="activity-cell"><strong>${escapeHtml(p.activity)}</strong><span>${escapeHtml(p.service)}</span></td>
            <td class="amount-cell">${formatMoney(p.allocation)}</td>
            <td>${escapeHtml(p.gnDivision) || '&mdash;'}</td>
            <td>
                <div class="progress-cell">
                    <div class="progress-track"><div class="progress-fill" style="width:${p.progress}%; background:${STATUS_HEX[p.status]};"></div></div>
                    <span class="progress-pct">${p.progress}%</span>
                </div>
            </td>
            <td><span class="badge status-${slug(p.status)}">${escapeHtml(p.status)}</span></td>
            <td>
                <div class="action-cell">
                    <button class="icon-btn edit" data-edit="${p.id}" title="Edit"><i class="fas fa-pen"></i></button>
                    <button class="icon-btn del" data-del="${p.id}" title="Delete"><i class="fas fa-trash"></i></button>
                </div>
            </td>
        </tr>
    `).join('');
    tbody.querySelectorAll('[data-edit]').forEach((btn) => btn.addEventListener('click', () => editEntry(Number(btn.dataset.edit))));
    tbody.querySelectorAll('[data-del]').forEach((btn) => btn.addEventListener('click', () => requestDelete(Number(btn.dataset.del))));
}

/* ---------------------------------------------------------------
   KPIs
   --------------------------------------------------------------- */
function renderKpis(all) {
    document.getElementById('kpiTotal').textContent = all.length;
    document.getElementById('kpiAllocation').textContent = formatMoney(all.reduce((s, p) => s + p.allocation, 0));
    document.getElementById('kpiProgress').textContent = all.length ? `${Math.round(all.reduce((s, p) => s + p.progress, 0) / all.length)}%` : '0%';
    document.getElementById('kpiDelayed').textContent = all.filter((p) => p.status === 'Delayed').length;
}

/* ---------------------------------------------------------------
   Charts
   --------------------------------------------------------------- */
function destroyChart(key) { if (charts[key]) { charts[key].destroy(); delete charts[key]; } }

function renderCharts(all) {
    if (typeof Chart === 'undefined') return; // CDN blocked/offline — rest of the dashboard still works

    // Allocation by Project Type
    const typeData = TYPES.map((t) => all.filter((p) => p.projectType === t).reduce((s, p) => s + p.allocation, 0));
    destroyChart('type');
    charts.type = new Chart(document.getElementById('typeChart'), {
        type: 'doughnut',
        data: { labels: TYPES, datasets: [{ data: typeData, backgroundColor: TYPES.map((t) => TYPE_HEX[t]), borderWidth: 2, borderColor: '#fff' }] },
        options: { responsive: true, maintainAspectRatio: false, cutout: '58%', plugins: { legend: { position: 'bottom', labels: { usePointStyle: true, boxWidth: 8, font: { size: 9 } } } } },
    });

    // Status breakdown
    const statusData = STATUSES.map((s) => all.filter((p) => p.status === s).length);
    destroyChart('status');
    charts.status = new Chart(document.getElementById('statusChart'), {
        type: 'doughnut',
        data: { labels: STATUSES, datasets: [{ data: statusData, backgroundColor: STATUSES.map((s) => STATUS_HEX[s]), borderWidth: 2, borderColor: '#fff' }] },
        options: { responsive: true, maintainAspectRatio: false, cutout: '58%', plugins: { legend: { position: 'bottom', labels: { usePointStyle: true, boxWidth: 8, font: { size: 10 } } } } },
    });

    // Progress by project — horizontal bar, colored by status
    const top = [...all].sort((a, b) => b.progress - a.progress).slice(0, 10);
    destroyChart('progress');
    charts.progress = new Chart(document.getElementById('progressChart'), {
        type: 'bar',
        data: {
            labels: top.map((p) => p.activity.length > 22 ? p.activity.slice(0, 22) + '…' : p.activity),
            datasets: [{ data: top.map((p) => p.progress), backgroundColor: top.map((p) => STATUS_HEX[p.status]), borderRadius: 4, maxBarThickness: 16 }],
        },
        options: {
            indexAxis: 'y', responsive: true, maintainAspectRatio: false,
            plugins: { legend: { display: false } },
            scales: { x: { beginAtZero: true, max: 100, ticks: { font: { size: 10 } }, grid: { color: '#eef1f6' } }, y: { ticks: { font: { size: 9 } }, grid: { display: false } } },
        },
    });
}

/* ---------------------------------------------------------------
   Export
   --------------------------------------------------------------- */
function exportCSV() {
    const list = filteredEntries();
    const header = ['Project Type', 'Activity', 'Service', 'Allocation (LKR)', 'GN Division', 'Progress (%)', 'Status'];
    const rows = list.map((p) => [p.projectType, p.activity, p.service, p.allocation, p.gnDivision || '', p.progress, p.status]);
    const csv = [header, ...rows].map((row) => row.map((cell) => `"${String(cell).replace(/"/g, '""')}"`).join(',')).join('\r\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `bmc-aip-${new Date().toISOString().slice(0, 10)}.csv`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
    showToast('success', 'fas fa-download', 'AIP entries exported to CSV');
}

/* ---------------------------------------------------------------
   Presentation View
   --------------------------------------------------------------- */
function renderPresentation() {
    const all = loadEntries();
    document.getElementById('pmKpiRow').innerHTML = `
        <div class="pm-kpi"><div class="pm-kpi-value">${all.length}</div><div class="pm-kpi-label">Total Projects</div></div>
        <div class="pm-kpi"><div class="pm-kpi-value">${formatMoney(all.reduce((s, p) => s + p.allocation, 0))}</div><div class="pm-kpi-label">Total Allocation</div></div>
        <div class="pm-kpi"><div class="pm-kpi-value">${all.length ? Math.round(all.reduce((s, p) => s + p.progress, 0) / all.length) : 0}%</div><div class="pm-kpi-label">Average Progress</div></div>
        <div class="pm-kpi"><div class="pm-kpi-value">${all.filter((p) => p.status === 'Delayed').length}</div><div class="pm-kpi-label">Delayed Projects</div></div>
    `;

    const grid = document.getElementById('pmGrid');
    if (!all.length) {
        grid.innerHTML = `<div class="pm-empty">No AIP entries to present yet.</div>`;
        return;
    }
    grid.innerHTML = [...all].sort((a, b) => b.allocation - a.allocation).map((p) => `
        <div class="pm-card">
            <div class="pm-title">${escapeHtml(p.activity)}</div>
            <div class="pm-meta">
                <span><i class="fas fa-tag"></i> ${escapeHtml(p.projectType)}</span>
                <span><i class="fas fa-sack-dollar"></i> ${formatMoney(p.allocation)}</span>
                ${p.gnDivision ? `<span><i class="fas fa-location-dot"></i> ${escapeHtml(p.gnDivision)}</span>` : ''}
            </div>
            <div class="pm-progress-track"><div class="pm-progress-fill" style="width:${p.progress}%; background:${STATUS_HEX[p.status]};"></div></div>
            <div class="pm-progress-label">${p.progress}% &middot; ${escapeHtml(p.status)}</div>
        </div>
    `).join('');
}
function openPresentation() {
    document.getElementById('presentMode').classList.add('active');
    renderPresentation();
}
function closePresentation() {
    document.getElementById('presentMode').classList.remove('active');
}

function toggleFullscreen() {
    if (!document.fullscreenElement) {
        document.documentElement.requestFullscreen().catch(() => {});
    } else {
        document.exitFullscreen();
    }
}

/* ---------------------------------------------------------------
   Master render
   --------------------------------------------------------------- */
function renderAll() {
    const all = loadEntries();
    const list = filteredEntries();
    document.getElementById('recordsMeta').textContent = `${list.length} of ${all.length} project${all.length === 1 ? '' : 's'}`;
    renderKpis(all);
    renderTable(list);
    renderCharts(all);
    if (document.getElementById('presentMode').classList.contains('active')) renderPresentation();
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

    resetFormToCreateMode();

    document.getElementById('aipForm').addEventListener('submit', handleSubmit);
    document.getElementById('btnClear').addEventListener('click', () => setTimeout(resetFormToCreateMode, 0));
    document.getElementById('f-progress').addEventListener('input', (e) => {
        document.getElementById('progressNumLabel').textContent = `${e.target.value}%`;
    });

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
        state.search = ''; state.typeFilter = 'all'; state.statusFilter = 'all'; state.sort = 'allocation'; state.desc = true;
        document.getElementById('searchInput').value = '';
        document.getElementById('typeFilter').value = 'all';
        document.getElementById('statusFilter').value = 'all';
        document.getElementById('sortSelect').value = 'allocation';
        document.getElementById('btnDesc').classList.add('active');
        renderAll();
    });

    document.getElementById('btnToggleSidebar').addEventListener('click', () => {
        document.getElementById('shell').classList.toggle('sidebar-collapsed');
    });

    document.getElementById('btnPresent').addEventListener('click', openPresentation);
    document.getElementById('pmExit').addEventListener('click', closePresentation);
    document.getElementById('pmFullscreen').addEventListener('click', toggleFullscreen);
    document.querySelectorAll('.pm-font-group button').forEach((btn) => {
        btn.addEventListener('click', () => {
            document.querySelectorAll('.pm-font-group button').forEach((b) => b.classList.remove('active'));
            btn.classList.add('active');
            const pm = document.getElementById('presentMode');
            pm.classList.remove('font-sm', 'font-md', 'font-lg');
            pm.classList.add(`font-${btn.dataset.size}`);
        });
    });

    document.getElementById('delCancel').addEventListener('click', () => {
        state.pendingDeleteId = null;
        document.getElementById('modalDelete').classList.remove('active');
    });
    document.getElementById('delConfirm').addEventListener('click', confirmDelete);

    document.getElementById('btnDesc').classList.add('active');
    try {
        await refreshEntries();
    } catch (err) {
        showToast('info', 'fas fa-circle-info', err.message || 'Could not load AIP entries from the server.');
    }
    renderAll();
});
