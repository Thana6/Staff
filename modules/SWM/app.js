/**
 * Batticaloa MC Staff Portal — Waste Collection Dashboard.
 * Backed by the real `staff` database via staff_backend/api/waste_collections_*.php.
 *
 * Unlike some of the other modules, there's no persistent "entity" here
 * to set up once and update later — every collection run is its own
 * complete, standalone log entry, so this stays a straightforward
 * add/edit/delete log rather than a two-panel setup+update split.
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

const VEHICLE_TYPES = ['Compactor', 'Open Truck', 'Tractor'];
const WASTE_TYPES = ['Degradable Waste', 'Non-Degradable', 'Recyclable', 'Other/Mixed'];

/** Standard load weight (kg) per vehicle type — used to auto-fill the
 *  Weight field while "Fixed weight" is checked. Purely a data-entry
 *  convenience; the API still just receives whatever ends up in the
 *  Weight field, fixed or manually overridden. */
const VEHICLE_FIXED_WEIGHT = { Tractor: 800, Compactor: 2500, 'Open Truck': 2200 };

const VEHICLE_HEX = { Compactor: '#1a2e5a', 'Open Truck': '#e67e22', Tractor: '#2e7d4f' };
const WASTE_HEX = { 'Degradable Waste': '#2e7d4f', 'Non-Degradable': '#c0392b', Recyclable: '#2980b9', 'Other/Mixed': '#8a96ab' };
const PHI_PALETTE = ['#1a2e5a', '#c9a227', '#2980b9', '#6c4fa1', '#e67e22', '#2e7d4f', '#c0392b', '#243d7a'];

const state = {
    search: '',
    vehTypeFilter: 'all',
    wasteTypeFilter: 'all',
    editingId: null,
    pendingDeleteId: null,
};
const charts = {};

/* ---------------------------------------------------------------
   Server-backed cache
   --------------------------------------------------------------- */
let ENTRIES = [];
async function refreshEntries() { ENTRIES = await apiGet('waste_collections_list.php'); }
function loadEntries() { return ENTRIES; }

/* ---------------------------------------------------------------
   Helpers
   --------------------------------------------------------------- */
function escapeHtml(str) {
    const div = document.createElement('div');
    div.textContent = str == null ? '' : str;
    return div.innerHTML;
}
function slug(str) { return (str || '').toLowerCase().replace(/[\s/]+/g, '-'); }
function formatWeight(n) { return `${Number(n || 0).toLocaleString('en-LK', { maximumFractionDigits: 1 })} kg`; }
function todayISO() {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}
function formatDate(iso) {
    if (!iso) return '&mdash;';
    const [y, m, d] = iso.split('-').map(Number);
    return new Date(y, m - 1, d).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' });
}
function formatTime(hhmm) {
    if (!hhmm) return '&mdash;';
    let [h, m] = hhmm.split(':').map(Number);
    const ampm = h >= 12 ? 'PM' : 'AM';
    h = h % 12 || 12;
    return `${h}:${String(m).padStart(2, '0')} ${ampm}`;
}

function filteredEntries() {
    const q = state.search.trim().toLowerCase();
    return loadEntries()
        .filter((e) => state.vehTypeFilter === 'all' || e.vehicleType === state.vehTypeFilter)
        .filter((e) => state.wasteTypeFilter === 'all' || e.wasteType === state.wasteTypeFilter)
        .filter((e) => !q || e.phiDivision.toLowerCase().includes(q) || (e.vehicleNo || '').toLowerCase().includes(q))
        .sort((a, b) => `${b.collectionDate}T${b.collectionTime}`.localeCompare(`${a.collectionDate}T${a.collectionTime}`));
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
/** Vehicle Type is shown as 3 pill buttons, but #f-vehtype (a hidden
 *  native select) stays the actual form value the rest of the code reads —
 *  this keeps the buttons' active state in sync with it, whichever set it
 *  last (button click, form.reset(), or editEntry() filling it in). */
function syncVehTypeButtons() {
    const val = document.getElementById('f-vehtype').value;
    document.querySelectorAll('.veh-btn').forEach((b) => b.classList.toggle('active', b.dataset.veh === val));
}

function setWeightReadonly(readonly) {
    document.getElementById('f-weight').readOnly = readonly;
}

/** Applies (or clears) the fixed weight for whatever vehicle type is
 *  currently selected. `overwriteValue` is false when just re-displaying
 *  an existing entry (editEntry already put the real recorded weight in
 *  the field — we must not clobber it), true when the user is actively
 *  picking a vehicle type or ticking the checkbox for a fresh/edited entry. */
function applyFixedWeight(overwriteValue) {
    const vehType = document.getElementById('f-vehtype').value;
    const fixed = document.getElementById('f-weight-fixed').checked;
    const fixedKg = VEHICLE_FIXED_WEIGHT[vehType];
    setWeightReadonly(fixed);
    document.getElementById('fixedWeightHint').textContent = fixedKg != null ? `(${fixedKg} kg)` : '';
    if (fixed && overwriteValue && fixedKg != null) {
        document.getElementById('f-weight').value = fixedKg;
    }
}

function resetFormToCreateMode() {
    document.getElementById('wasteForm').reset();
    document.getElementById('entryId').value = '';
    document.getElementById('f-date').value = todayISO();
    const now = new Date();
    document.getElementById('f-time').value = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
    state.editingId = null;
    document.getElementById('editBanner').classList.remove('visible');
    document.getElementById('btnSubmit').innerHTML = '<i class="fas fa-check"></i> Add Entry';

    syncVehTypeButtons();
    document.getElementById('f-weight-fixed').checked = true;
    applyFixedWeight(true);
}

function editEntry(id) {
    const e = loadEntries().find((x) => x.id === id);
    if (!e) return;
    state.editingId = id;
    document.getElementById('entryId').value = e.id;
    document.getElementById('f-phi').value = e.phiDivision;
    document.getElementById('f-vehtype').value = e.vehicleType;
    document.getElementById('f-vehno').value = e.vehicleNo;
    document.getElementById('f-weight').value = e.weight;
    document.getElementById('f-wastetype').value = e.wasteType;
    document.getElementById('f-date').value = e.collectionDate;
    document.getElementById('f-time').value = e.collectionTime;

    syncVehTypeButtons();
    // Only show "Fixed weight" as checked if the recorded weight actually
    // matches that vehicle type's standard load — otherwise this was a
    // manual override, so leave it unchecked (editable) and keep the real
    // recorded figure on screen rather than silently replacing it.
    document.getElementById('f-weight-fixed').checked = e.weight === VEHICLE_FIXED_WEIGHT[e.vehicleType];
    applyFixedWeight(false);

    document.getElementById('editBanner').classList.add('visible');
    document.getElementById('btnSubmit').innerHTML = '<i class="fas fa-check"></i> Update Entry';

    if (document.getElementById('shell').classList.contains('sidebar-collapsed')) {
        document.getElementById('shell').classList.remove('sidebar-collapsed');
    }
    document.getElementById('formSidebar').scrollIntoView({ behavior: 'smooth', block: 'start' });
}

async function handleSubmit(e) {
    e.preventDefault();
    const phiDivision = document.getElementById('f-phi').value.trim();
    const vehicleType = document.getElementById('f-vehtype').value;
    const vehicleNo = document.getElementById('f-vehno').value.trim();
    const weight = parseFloat(document.getElementById('f-weight').value);
    const wasteType = document.getElementById('f-wastetype').value;
    const collectionDate = document.getElementById('f-date').value;
    const collectionTime = document.getElementById('f-time').value;
    if (!phiDivision || !vehicleType || !vehicleNo || isNaN(weight) || !wasteType || !collectionDate || !collectionTime) return;

    const payload = { phiDivision, vehicleType, vehicleNo, weight, wasteType, collectionDate, collectionTime };
    try {
        if (state.editingId) {
            await apiPost('waste_collections_update.php', { ...payload, id: state.editingId });
            showToast('success', 'fas fa-circle-check', 'Entry updated');
        } else {
            await apiPost('waste_collections_create.php', payload);
            showToast('success', 'fas fa-circle-check', 'Collection logged');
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
        await apiPost('waste_collections_delete.php', { id: state.pendingDeleteId });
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
        tbody.innerHTML = `<tr><td colspan="8" class="empty-state"><i class="fas fa-truck-ramp-box" style="font-size:1.4rem;display:block;margin-bottom:8px;color:var(--text-light);"></i>No waste collection records found.</td></tr>`;
        return;
    }
    tbody.innerHTML = list.map((e) => `
        <tr>
            <td>${escapeHtml(e.phiDivision)}</td>
            <td><span class="badge veh-${slug(e.vehicleType)}">${e.vehicleType}</span></td>
            <td>${escapeHtml(e.vehicleNo)}</td>
            <td class="weight-cell">${formatWeight(e.weight)}</td>
            <td><span class="badge waste-${slug(e.wasteType)}">${e.wasteType}</span></td>
            <td>${formatDate(e.collectionDate)}</td>
            <td>${formatTime(e.collectionTime)}</td>
            <td>
                <div class="action-cell">
                    <button class="icon-btn edit" data-edit="${e.id}" title="Edit"><i class="fas fa-pen"></i></button>
                    <button class="icon-btn del" data-del="${e.id}" title="Delete"><i class="fas fa-trash"></i></button>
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
    const today = todayISO();
    document.getElementById('kpiTotal').textContent = all.length;
    document.getElementById('kpiWeight').textContent = formatWeight(all.reduce((s, e) => s + e.weight, 0));
    document.getElementById('kpiToday').textContent = all.filter((e) => e.collectionDate === today).length;
    document.getElementById('kpiRecyclable').textContent = formatWeight(all.filter((e) => e.wasteType === 'Recyclable').reduce((s, e) => s + e.weight, 0));
}

/* ---------------------------------------------------------------
   Charts
   --------------------------------------------------------------- */
function destroyChart(key) { if (charts[key]) { charts[key].destroy(); delete charts[key]; } }

function renderCharts(all) {
    if (typeof Chart === 'undefined') return; // CDN blocked/offline — rest of the dashboard still works

    // Weight by Waste Type
    const wasteData = WASTE_TYPES.map((t) => all.filter((e) => e.wasteType === t).reduce((s, e) => s + e.weight, 0));
    destroyChart('wasteType');
    charts.wasteType = new Chart(document.getElementById('wasteTypeChart'), {
        type: 'doughnut',
        data: { labels: WASTE_TYPES, datasets: [{ data: wasteData, backgroundColor: WASTE_TYPES.map((t) => WASTE_HEX[t]), borderWidth: 2, borderColor: '#fff' }] },
        options: { responsive: true, maintainAspectRatio: false, cutout: '58%', plugins: { legend: { position: 'bottom', labels: { usePointStyle: true, boxWidth: 8, font: { size: 10 } } } } },
    });

    // Weight by Vehicle Type
    const vehData = VEHICLE_TYPES.map((t) => all.filter((e) => e.vehicleType === t).reduce((s, e) => s + e.weight, 0));
    destroyChart('vehType');
    charts.vehType = new Chart(document.getElementById('vehTypeChart'), {
        type: 'doughnut',
        data: { labels: VEHICLE_TYPES, datasets: [{ data: vehData, backgroundColor: VEHICLE_TYPES.map((t) => VEHICLE_HEX[t]), borderWidth: 2, borderColor: '#fff' }] },
        options: { responsive: true, maintainAspectRatio: false, cutout: '58%', plugins: { legend: { position: 'bottom', labels: { usePointStyle: true, boxWidth: 8, font: { size: 10 } } } } },
    });

    // Weight by PHI Division — dynamic
    const divisions = [...new Set(all.map((e) => e.phiDivision))].sort();
    const divData = divisions.map((d) => all.filter((e) => e.phiDivision === d).reduce((s, e) => s + e.weight, 0));
    destroyChart('phi');
    charts.phi = new Chart(document.getElementById('phiChart'), {
        type: 'bar',
        data: { labels: divisions, datasets: [{ data: divData, backgroundColor: divisions.map((_, i) => PHI_PALETTE[i % PHI_PALETTE.length]), borderRadius: 5, maxBarThickness: 26 }] },
        options: {
            responsive: true, maintainAspectRatio: false,
            plugins: { legend: { display: false } },
            scales: { x: { grid: { display: false }, ticks: { font: { size: 10 } } }, y: { beginAtZero: true, ticks: { font: { size: 10 } }, grid: { color: '#eef1f6' } } },
        },
    });

    // Daily trend — last 7 days
    const days = [];
    const now = new Date();
    for (let i = 6; i >= 0; i--) {
        const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() - i);
        days.push({ label: d.toLocaleDateString('en-GB', { day: '2-digit', month: 'short' }), key: `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}` });
    }
    const trendData = days.map((d) => all.filter((e) => e.collectionDate === d.key).reduce((s, e) => s + e.weight, 0));
    destroyChart('trend');
    charts.trend = new Chart(document.getElementById('trendChart'), {
        type: 'bar',
        data: { labels: days.map((d) => d.label), datasets: [{ data: trendData, backgroundColor: '#1a2e5a', borderRadius: 5, maxBarThickness: 30 }] },
        options: {
            responsive: true, maintainAspectRatio: false,
            plugins: { legend: { display: false } },
            scales: { x: { grid: { display: false }, ticks: { font: { size: 10 } } }, y: { beginAtZero: true, ticks: { font: { size: 10 } }, grid: { color: '#eef1f6' } } },
        },
    });
}

/* ---------------------------------------------------------------
   Export
   --------------------------------------------------------------- */
function exportCSV() {
    const list = filteredEntries();
    const header = ['PHI Division', 'Vehicle Type', 'Vehicle Number', 'Weight (kg)', 'Waste Type', 'Collection Date', 'Collection Time'];
    const rows = list.map((e) => [e.phiDivision, e.vehicleType, e.vehicleNo, e.weight, e.wasteType, e.collectionDate, e.collectionTime]);
    const csv = [header, ...rows].map((row) => row.map((cell) => `"${String(cell).replace(/"/g, '""')}"`).join(',')).join('\r\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `bmc-waste-collections-${todayISO()}.csv`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
    showToast('success', 'fas fa-download', 'Collection records exported to CSV');
}

/* ---------------------------------------------------------------
   Master render
   --------------------------------------------------------------- */
function renderAll() {
    const all = loadEntries();
    const list = filteredEntries();
    document.getElementById('recordsMeta').textContent = `${list.length} of ${all.length} record${all.length === 1 ? '' : 's'}`;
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

    document.getElementById('wasteForm').addEventListener('submit', handleSubmit);
    document.getElementById('btnClear').addEventListener('click', () => setTimeout(resetFormToCreateMode, 0));

    document.querySelectorAll('.veh-btn').forEach((btn) => btn.addEventListener('click', () => {
        document.getElementById('f-vehtype').value = btn.dataset.veh;
        syncVehTypeButtons();
        applyFixedWeight(true);
    }));
    document.getElementById('f-weight-fixed').addEventListener('change', () => applyFixedWeight(true));

    document.getElementById('searchInput').addEventListener('input', (e) => { state.search = e.target.value; renderAll(); });
    document.getElementById('vehTypeFilter').addEventListener('change', (e) => { state.vehTypeFilter = e.target.value; renderAll(); });
    document.getElementById('wasteTypeFilter').addEventListener('change', (e) => { state.wasteTypeFilter = e.target.value; renderAll(); });
    document.getElementById('btnExport').addEventListener('click', exportCSV);
    document.getElementById('btnResetFilters').addEventListener('click', () => {
        state.search = ''; state.vehTypeFilter = 'all'; state.wasteTypeFilter = 'all';
        document.getElementById('searchInput').value = '';
        document.getElementById('vehTypeFilter').value = 'all';
        document.getElementById('wasteTypeFilter').value = 'all';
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

    try {
        await refreshEntries();
    } catch (err) {
        showToast('info', 'fas fa-circle-info', err.message || 'Could not load waste collection records from the server.');
    }
    renderAll();
});
