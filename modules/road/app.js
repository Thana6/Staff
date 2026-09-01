/**
 * Batticaloa MC Staff Portal — Road & Drainage Dashboard.
 * Backed by the real `staff` database via staff_backend/api/road_works_*.php.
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

const TYPES = ['Road', 'Drainage'];
const CATEGORIES = ['New Construction', 'Resurfacing', 'Pothole Repair', 'Desilting', 'Culvert Repair', 'Other'];
const STATUSES = ['Planned', 'Ongoing', 'Delayed', 'Completed'];

const TYPE_HEX = { Road: '#e67e22', Drainage: '#2980b9' };
const STATUS_HEX = { Planned: '#8a96ab', Ongoing: '#6c4fa1', Delayed: '#c0392b', Completed: '#2e7d4f' };
const CATEGORY_PALETTE = ['#1a2e5a', '#c9a227', '#2980b9', '#6c4fa1', '#e67e22', '#2e7d4f'];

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
async function refreshEntries() { ENTRIES = await apiGet('road_works_list.php'); }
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
function formatLength(n) { return `${Number(n || 0).toLocaleString('en-LK', { maximumFractionDigits: 2 })} km`; }

function filteredEntries() {
    const q = state.search.trim().toLowerCase();
    let list = loadEntries()
        .filter((p) => state.typeFilter === 'all' || p.type === state.typeFilter)
        .filter((p) => state.statusFilter === 'all' || p.status === state.statusFilter)
        .filter((p) => !q || p.location.toLowerCase().includes(q) || (p.gnDivision || '').toLowerCase().includes(q));

    list.sort((a, b) => {
        if (state.sort === 'allocation') return a.allocation - b.allocation;
        if (state.sort === 'progress') return a.progress - b.progress;
        if (state.sort === 'length') return (a.length || 0) - (b.length || 0);
        if (state.sort === 'location') return a.location.localeCompare(b.location);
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
    document.getElementById('roadForm').reset();
    document.getElementById('entryId').value = '';
    document.getElementById('f-progress').value = 0;
    document.getElementById('progressNumLabel').textContent = '0%';
    document.getElementById('f-status').value = 'Planned';
    state.editingId = null;
    document.getElementById('editBanner').classList.remove('visible');
    document.getElementById('btnSubmit').innerHTML = '<i class="fas fa-check"></i> Add Entry';
}

function editEntry(id) {
    const p = loadEntries().find((x) => x.id === id);
    if (!p) return;
    state.editingId = id;
    document.getElementById('entryId').value = p.id;
    document.getElementById('f-type').value = p.type;
    document.getElementById('f-category').value = p.category;
    document.getElementById('f-location').value = p.location;
    document.getElementById('f-gn').value = p.gnDivision || '';
    document.getElementById('f-length').value = p.length == null ? '' : p.length;
    document.getElementById('f-allocation').value = p.allocation;
    document.getElementById('f-contractor').value = p.contractor || '';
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
    const type = document.getElementById('f-type').value;
    const category = document.getElementById('f-category').value;
    const location = document.getElementById('f-location').value.trim();
    const gnDivision = document.getElementById('f-gn').value.trim();
    const lengthVal = document.getElementById('f-length').value;
    const length = lengthVal !== '' ? parseFloat(lengthVal) : null;
    const allocation = parseFloat(document.getElementById('f-allocation').value);
    const contractor = document.getElementById('f-contractor').value.trim();
    const progress = Number(document.getElementById('f-progress').value);
    const status = document.getElementById('f-status').value;
    if (!type || !category || !location || isNaN(allocation) || !status) return;

    const payload = { type, category, location, gnDivision, length, allocation, contractor, progress, status };
    try {
        if (state.editingId) {
            await apiPost('road_works_update.php', { ...payload, id: state.editingId });
            showToast('success', 'fas fa-circle-check', 'Entry updated');
        } else {
            await apiPost('road_works_create.php', payload);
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
        await apiPost('road_works_delete.php', { id: state.pendingDeleteId });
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
        tbody.innerHTML = `<tr><td colspan="7" class="empty-state"><i class="fas fa-road" style="font-size:1.4rem;display:block;margin-bottom:8px;color:var(--text-light);"></i>No road or drainage works found.</td></tr>`;
        return;
    }
    tbody.innerHTML = list.map((p) => `
        <tr>
            <td><span class="badge type-${slug(p.type)}">${p.type}</span></td>
            <td class="loc-cell"><strong>${escapeHtml(p.location)}</strong><span>${escapeHtml(p.category)}${p.gnDivision ? ' &middot; ' + escapeHtml(p.gnDivision) : ''}</span></td>
            <td>${p.length != null ? formatLength(p.length) : '&mdash;'}</td>
            <td class="amount-cell">${formatMoney(p.allocation)}</td>
            <td>
                <div class="progress-cell">
                    <div class="progress-track"><div class="progress-fill" style="width:${p.progress}%; background:${STATUS_HEX[p.status]};"></div></div>
                    <span class="progress-pct">${p.progress}%</span>
                </div>
            </td>
            <td><span class="badge status-${slug(p.status)}">${p.status}</span></td>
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
   KPIs (Information / Summary)
   --------------------------------------------------------------- */
function renderKpis(all) {
    document.getElementById('kpiTotal').textContent = all.length;
    document.getElementById('kpiLength').textContent = formatLength(all.reduce((s, p) => s + (p.length || 0), 0));
    document.getElementById('kpiAllocation').textContent = formatMoney(all.reduce((s, p) => s + p.allocation, 0));
    document.getElementById('kpiDelayed').textContent = all.filter((p) => p.status === 'Delayed').length;
}

/* ---------------------------------------------------------------
   Charts
   --------------------------------------------------------------- */
function destroyChart(key) { if (charts[key]) { charts[key].destroy(); delete charts[key]; } }

function renderCharts(all) {
    if (typeof Chart === 'undefined') return; // CDN blocked/offline — rest of the dashboard still works

    // Road vs Drainage — by allocation
    const typeData = TYPES.map((t) => all.filter((p) => p.type === t).reduce((s, p) => s + p.allocation, 0));
    destroyChart('type');
    charts.type = new Chart(document.getElementById('typeChart'), {
        type: 'doughnut',
        data: { labels: TYPES, datasets: [{ data: typeData, backgroundColor: TYPES.map((t) => TYPE_HEX[t]), borderWidth: 2, borderColor: '#fff' }] },
        options: { responsive: true, maintainAspectRatio: false, cutout: '58%', plugins: { legend: { position: 'bottom', labels: { usePointStyle: true, boxWidth: 8, font: { size: 10 } } } } },
    });

    // Status breakdown
    const statusData = STATUSES.map((s) => all.filter((p) => p.status === s).length);
    destroyChart('status');
    charts.status = new Chart(document.getElementById('statusChart'), {
        type: 'doughnut',
        data: { labels: STATUSES, datasets: [{ data: statusData, backgroundColor: STATUSES.map((s) => STATUS_HEX[s]), borderWidth: 2, borderColor: '#fff' }] },
        options: { responsive: true, maintainAspectRatio: false, cutout: '58%', plugins: { legend: { position: 'bottom', labels: { usePointStyle: true, boxWidth: 8, font: { size: 10 } } } } },
    });

    // Works by Category
    const catData = CATEGORIES.map((c) => all.filter((p) => p.category === c).length);
    destroyChart('category');
    charts.category = new Chart(document.getElementById('categoryChart'), {
        type: 'bar',
        data: { labels: CATEGORIES, datasets: [{ data: catData, backgroundColor: CATEGORIES.map((_, i) => CATEGORY_PALETTE[i % CATEGORY_PALETTE.length]), borderRadius: 5, maxBarThickness: 22 }] },
        options: {
            responsive: true, maintainAspectRatio: false,
            plugins: { legend: { display: false } },
            scales: { x: { grid: { display: false }, ticks: { font: { size: 9 } } }, y: { beginAtZero: true, ticks: { stepSize: 1, font: { size: 10 } }, grid: { color: '#eef1f6' } } },
        },
    });
}

/* ---------------------------------------------------------------
   Export
   --------------------------------------------------------------- */
function exportCSV() {
    const list = filteredEntries();
    const header = ['Type', 'Category', 'Location', 'GN Division', 'Length (km)', 'Allocation (LKR)', 'Contractor/Officer', 'Progress (%)', 'Status'];
    const rows = list.map((p) => [p.type, p.category, p.location, p.gnDivision || '', p.length == null ? '' : p.length, p.allocation, p.contractor || '', p.progress, p.status]);
    const csv = [header, ...rows].map((row) => row.map((cell) => `"${String(cell).replace(/"/g, '""')}"`).join(',')).join('\r\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `bmc-road-drainage-${new Date().toISOString().slice(0, 10)}.csv`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
    showToast('success', 'fas fa-download', 'Records exported to CSV');
}

/* ---------------------------------------------------------------
   Master render
   --------------------------------------------------------------- */
function renderAll() {
    const all = loadEntries();
    const list = filteredEntries();
    document.getElementById('recordsMeta').textContent = `${list.length} of ${all.length} work${all.length === 1 ? '' : 's'}`;
    renderKpis(all);
    renderTable(list);
    renderCharts(all);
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

    document.getElementById('roadForm').addEventListener('submit', handleSubmit);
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

    document.getElementById('delCancel').addEventListener('click', () => {
        state.pendingDeleteId = null;
        document.getElementById('modalDelete').classList.remove('active');
    });
    document.getElementById('delConfirm').addEventListener('click', confirmDelete);

    document.getElementById('btnDesc').classList.add('active');
    try {
        await refreshEntries();
    } catch (err) {
        showToast('info', 'fas fa-circle-info', err.message || 'Could not load road works from the server.');
    }
    renderAll();
});
