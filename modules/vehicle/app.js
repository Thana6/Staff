/**
 * Batticaloa MC Staff Portal — Vehicle Management Dashboard.
 * Backed by the real `staff` database via staff_backend/api/vehicles_*.php.
 *
 * Registration details (MCB No., Vehicle No., Make, Type, Color, Owner,
 * Issued By, Insurance, GPS) are entered once per vehicle. Status is the
 * field that changes day to day, so it gets its own quick "Update Vehicle
 * Status" panel — no need to re-enter the vehicle's details just to move
 * it from Running to Repair and back.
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

const STATUSES = ['Running', 'Repair', 'Major Repair', 'Unserviceable'];
const STATUS_HEX = { Running: '#2e7d4f', Repair: '#e67e22', 'Major Repair': '#c0392b', Unserviceable: '#8a96ab' };
const INSURANCE_HEX = { Full: '#2e7d4f', '3rdParty': '#e67e22' };
const TYPE_PALETTE = ['#1a2e5a', '#c9a227', '#2980b9', '#6c4fa1', '#e67e22', '#2e7d4f', '#c0392b', '#243d7a', '#e8bf45'];

const NEEDS_ATTENTION = ['Repair', 'Major Repair'];

const state = {
    search: '',
    statusFilter: 'all',
    insuranceFilter: 'all',
    gpsFilter: 'all',
    editingId: null,
    pendingDeleteId: null,
};
const charts = {};

/* ---------------------------------------------------------------
   Server-backed cache
   --------------------------------------------------------------- */
let VEHICLES = [];
async function refreshVehicles() { VEHICLES = await apiGet('vehicles_list.php'); }
function loadVehicles() { return VEHICLES; }

/* ---------------------------------------------------------------
   Helpers
   --------------------------------------------------------------- */
function escapeHtml(str) {
    const div = document.createElement('div');
    div.textContent = str == null ? '' : str;
    return div.innerHTML;
}
function slug(str) { return (str || '').toLowerCase().replace(/\s+/g, '-'); }
function insuranceLabel(v) { if (!v) return 'Unknown'; return v === '3rdParty' ? '3rd Party' : v; }

function filteredVehicles() {
    const q = state.search.trim().toLowerCase();
    return loadVehicles()
        .filter((v) => state.statusFilter === 'all' || v.status === state.statusFilter)
        .filter((v) => state.insuranceFilter === 'all' || v.insurance === state.insuranceFilter)
        .filter((v) => state.gpsFilter === 'all' || v.gps === state.gpsFilter)
        .filter((v) => !q || (v.mcbNo || '').toLowerCase().includes(q) || v.vehicleNo.toLowerCase().includes(q) || (v.make || '').toLowerCase().includes(q) || (v.owner || '').toLowerCase().includes(q))
        .sort((a, b) => (a.mcbNo || '').localeCompare(b.mcbNo || ''));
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
   Update Vehicle Status (quick, everyday action)
   --------------------------------------------------------------- */
function populateVehicleSelect() {
    const select = document.getElementById('u-vehicle');
    const previous = select.value;
    const vehicles = [...loadVehicles()].sort((a, b) => (a.mcbNo || '').localeCompare(b.mcbNo || ''));
    const hint = document.getElementById('noVehiclesHint');

    if (!vehicles.length) {
        select.innerHTML = '';
        select.disabled = true;
        document.getElementById('u-status').disabled = true;
        document.getElementById('btnUpdateStatus').disabled = true;
        hint.style.display = 'block';
        return;
    }
    hint.style.display = 'none';
    select.disabled = false;
    document.getElementById('u-status').disabled = false;
    document.getElementById('btnUpdateStatus').disabled = false;

    select.innerHTML = vehicles.map((v) => `<option value="${v.id}">${escapeHtml(v.mcbNo)} &mdash; ${escapeHtml(v.vehicleNo)} (${escapeHtml(v.make)})</option>`).join('');
    select.value = vehicles.some((v) => String(v.id) === previous) ? previous : vehicles[0].id;
    syncUpdateStatusField();
}
function syncUpdateStatusField() {
    const v = loadVehicles().find((x) => String(x.id) === document.getElementById('u-vehicle').value);
    if (v) document.getElementById('u-status').value = v.status;
}
async function updateSelectedVehicleStatus(e) {
    e.preventDefault();
    const id = Number(document.getElementById('u-vehicle').value);
    const newStatus = document.getElementById('u-status').value;
    if (!id || !newStatus) return;

    const v = loadVehicles().find((x) => x.id === id);
    if (!v) return;

    if (v.status !== newStatus) {
        try {
            await apiPost('vehicles_update_status.php', { id, status: newStatus });
            await refreshVehicles();
            showToast('success', 'fas fa-circle-check', `${v.mcbNo} status set to "${newStatus}"`);
        } catch (err) {
            showToast('info', 'fas fa-circle-info', err.message || 'Could not update status.');
            return;
        }
    }
    renderAll();
}

/* ---------------------------------------------------------------
   Add / Edit vehicle (one-time setup, rarely touched after)
   --------------------------------------------------------------- */
function resetFormToCreateMode() {
    document.getElementById('vehicleForm').reset();
    document.getElementById('vehicleId').value = '';
    document.getElementById('f-owner').value = 'Batticaloa Municipal Council';
    state.editingId = null;
    document.getElementById('editBanner').classList.remove('visible');
    document.getElementById('btnSubmit').innerHTML = '<i class="fas fa-check"></i> Add Vehicle';
}

function editVehicle(id) {
    const v = loadVehicles().find((x) => x.id === id);
    if (!v) return;
    state.editingId = id;
    document.getElementById('vehicleId').value = v.id;
    document.getElementById('f-mcb').value = v.mcbNo;
    document.getElementById('f-vno').value = v.vehicleNo;
    document.getElementById('f-make').value = v.make;
    document.getElementById('f-type').value = v.type;
    document.getElementById('f-color').value = v.color || '';
    document.getElementById('f-owner').value = v.owner;
    document.getElementById('f-issuedby').value = v.issuedBy || '';
    document.getElementById('f-insurance').value = v.insurance;
    document.getElementById('f-gps').value = v.gps;
    document.getElementById('f-status').value = v.status;
    document.getElementById('editBanner').classList.add('visible');
    document.getElementById('btnSubmit').innerHTML = '<i class="fas fa-check"></i> Update Vehicle';

    if (document.getElementById('shell').classList.contains('sidebar-collapsed')) {
        document.getElementById('shell').classList.remove('sidebar-collapsed');
    }
    document.getElementById('addVehicleDetails').open = true;
    document.getElementById('formSidebar').scrollIntoView({ behavior: 'smooth', block: 'start' });
}

async function handleSubmit(e) {
    e.preventDefault();
    const mcbNo = document.getElementById('f-mcb').value.trim();
    const vehicleNo = document.getElementById('f-vno').value.trim();
    const make = document.getElementById('f-make').value.trim();
    const type = document.getElementById('f-type').value.trim();
    const color = document.getElementById('f-color').value.trim();
    const owner = document.getElementById('f-owner').value.trim();
    const issuedBy = document.getElementById('f-issuedby').value.trim();
    const insurance = document.getElementById('f-insurance').value;
    const gps = document.getElementById('f-gps').value;
    const status = document.getElementById('f-status').value;
    if (!mcbNo || !vehicleNo || !make || !type || !owner || !insurance || !gps || !status) return;

    const payload = { mcbNo, vehicleNo, make, type, color, owner, issuedBy, insurance, gps, status };
    try {
        if (state.editingId) {
            await apiPost('vehicles_update.php', { ...payload, id: state.editingId });
            showToast('success', 'fas fa-circle-check', 'Vehicle updated');
        } else {
            await apiPost('vehicles_create.php', payload);
            showToast('success', 'fas fa-circle-check', 'Vehicle added');
        }
        await refreshVehicles();
        resetFormToCreateMode();
        renderAll();
    } catch (err) {
        showToast('info', 'fas fa-circle-info', err.message || 'Could not save vehicle.');
    }
}

function requestDelete(id) {
    state.pendingDeleteId = id;
    document.getElementById('modalDelete').classList.add('active');
}
async function confirmDelete() {
    if (!state.pendingDeleteId) return;
    try {
        await apiPost('vehicles_delete.php', { id: state.pendingDeleteId });
        await refreshVehicles();
        if (state.editingId === state.pendingDeleteId) resetFormToCreateMode();
        state.pendingDeleteId = null;
        document.getElementById('modalDelete').classList.remove('active');
        showToast('info', 'fas fa-trash', 'Vehicle deleted');
        renderAll();
    } catch (err) {
        showToast('info', 'fas fa-circle-info', err.message || 'Could not delete vehicle.');
    }
}

/* ---------------------------------------------------------------
   Table
   --------------------------------------------------------------- */
function renderTable(list) {
    const tbody = document.getElementById('tableBody');
    if (!list.length) {
        tbody.innerHTML = `<tr><td colspan="11" class="empty-state"><i class="fas fa-truck" style="font-size:1.4rem;display:block;margin-bottom:8px;color:var(--text-light);"></i>No vehicle records found.</td></tr>`;
        return;
    }
    tbody.innerHTML = list.map((v) => `
        <tr>
            <td class="mcb-cell">${escapeHtml(v.mcbNo)}</td>
            <td class="vno-cell">${escapeHtml(v.vehicleNo)}</td>
            <td>${escapeHtml(v.make)}</td>
            <td>${escapeHtml(v.type)}</td>
            <td>${v.color ? `<span class="color-swatch" style="background:${escapeHtml(v.color)};"></span>${escapeHtml(v.color)}` : '&mdash;'}</td>
            <td>${escapeHtml(v.owner)}</td>
            <td>${escapeHtml(v.issuedBy) || '&mdash;'}</td>
            <td><span class="badge ins-${slug(v.insurance)}">${insuranceLabel(v.insurance)}</span></td>
            <td><span class="badge gps-${slug(v.gps)}">${v.gps}</span></td>
            <td><span class="badge status-${slug(v.status)}">${v.status}</span></td>
            <td>
                <div class="action-cell">
                    <button class="icon-btn edit" data-edit="${v.id}" title="Edit"><i class="fas fa-pen"></i></button>
                    <button class="icon-btn del" data-del="${v.id}" title="Delete"><i class="fas fa-trash"></i></button>
                </div>
            </td>
        </tr>
    `).join('');
    tbody.querySelectorAll('[data-edit]').forEach((btn) => btn.addEventListener('click', () => editVehicle(Number(btn.dataset.edit))));
    tbody.querySelectorAll('[data-del]').forEach((btn) => btn.addEventListener('click', () => requestDelete(Number(btn.dataset.del))));
}

/* ---------------------------------------------------------------
   KPIs
   --------------------------------------------------------------- */
function renderKpis(all) {
    document.getElementById('kpiTotal').textContent = all.length;
    document.getElementById('kpiRunning').textContent = all.filter((v) => v.status === 'Running').length;
    document.getElementById('kpiRepair').textContent = all.filter((v) => NEEDS_ATTENTION.includes(v.status)).length;
    document.getElementById('kpiUnserviceable').textContent = all.filter((v) => v.status === 'Unserviceable').length;
}

/* ---------------------------------------------------------------
   Charts
   --------------------------------------------------------------- */
function destroyChart(key) { if (charts[key]) { charts[key].destroy(); delete charts[key]; } }

function renderCharts(all) {
    if (typeof Chart === 'undefined') return; // CDN blocked/offline — rest of the dashboard still works

    // Status breakdown
    const statusData = STATUSES.map((s) => all.filter((v) => v.status === s).length);
    destroyChart('status');
    charts.status = new Chart(document.getElementById('statusChart'), {
        type: 'doughnut',
        data: { labels: STATUSES, datasets: [{ data: statusData, backgroundColor: STATUSES.map((s) => STATUS_HEX[s]), borderWidth: 2, borderColor: '#fff' }] },
        options: { responsive: true, maintainAspectRatio: false, cutout: '58%', plugins: { legend: { position: 'bottom', labels: { usePointStyle: true, boxWidth: 8, font: { size: 10 } } } } },
    });

    // Vehicles by Type — dynamic, whatever types exist
    const types = [...new Set(all.map((v) => v.type))].sort();
    const typeData = types.map((t) => all.filter((v) => v.type === t).length);
    destroyChart('type');
    charts.type = new Chart(document.getElementById('typeChart'), {
        type: 'bar',
        data: { labels: types, datasets: [{ data: typeData, backgroundColor: types.map((_, i) => TYPE_PALETTE[i % TYPE_PALETTE.length]), borderRadius: 5, maxBarThickness: 26 }] },
        options: {
            responsive: true, maintainAspectRatio: false,
            plugins: { legend: { display: false } },
            scales: { x: { grid: { display: false }, ticks: { font: { size: 10 } } }, y: { beginAtZero: true, ticks: { stepSize: 1, font: { size: 10 } }, grid: { color: '#eef1f6' } } },
        },
    });

    // Insurance coverage
    const insData = ['Full', '3rdParty'].map((i) => all.filter((v) => v.insurance === i).length);
    destroyChart('insurance');
    charts.insurance = new Chart(document.getElementById('insuranceChart'), {
        type: 'doughnut',
        data: { labels: ['Full', '3rd Party'], datasets: [{ data: insData, backgroundColor: [INSURANCE_HEX.Full, INSURANCE_HEX['3rdParty']], borderWidth: 2, borderColor: '#fff' }] },
        options: { responsive: true, maintainAspectRatio: false, cutout: '58%', plugins: { legend: { position: 'bottom', labels: { usePointStyle: true, boxWidth: 8, font: { size: 10 } } } } },
    });
}

/* ---------------------------------------------------------------
   Export
   --------------------------------------------------------------- */
function exportCSV() {
    const list = filteredVehicles();
    const header = ['MCB No.', 'Vehicle No.', 'Make', 'Type', 'Color', 'Owner', 'Issued By', 'Insurance', 'GPS', 'Status'];
    const rows = list.map((v) => [v.mcbNo, v.vehicleNo, v.make, v.type, v.color || '', v.owner, v.issuedBy || '', insuranceLabel(v.insurance), v.gps, v.status]);
    const csv = [header, ...rows].map((row) => row.map((cell) => `"${String(cell).replace(/"/g, '""')}"`).join(',')).join('\r\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `bmc-vehicles-${new Date().toISOString().slice(0, 10)}.csv`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
    showToast('success', 'fas fa-download', 'Vehicle records exported to CSV');
}

/* ---------------------------------------------------------------
   Master render
   --------------------------------------------------------------- */
function renderAll() {
    const all = loadVehicles();
    const list = filteredVehicles();
    document.getElementById('recordsMeta').textContent = `${list.length} of ${all.length} vehicle${all.length === 1 ? '' : 's'}`;
    renderKpis(all);
    renderTable(list);
    renderCharts(all);
    populateVehicleSelect();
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

    document.getElementById('updateForm').addEventListener('submit', updateSelectedVehicleStatus);
    document.getElementById('u-vehicle').addEventListener('change', syncUpdateStatusField);

    document.getElementById('vehicleForm').addEventListener('submit', handleSubmit);
    document.getElementById('btnClear').addEventListener('click', () => setTimeout(resetFormToCreateMode, 0));

    document.getElementById('searchInput').addEventListener('input', (e) => { state.search = e.target.value; renderAll(); });
    document.getElementById('statusFilter').addEventListener('change', (e) => { state.statusFilter = e.target.value; renderAll(); });
    document.getElementById('insuranceFilter').addEventListener('change', (e) => { state.insuranceFilter = e.target.value; renderAll(); });
    document.getElementById('gpsFilter').addEventListener('change', (e) => { state.gpsFilter = e.target.value; renderAll(); });
    document.getElementById('btnExport').addEventListener('click', exportCSV);
    document.getElementById('btnPrint').addEventListener('click', () => window.print());
    document.getElementById('btnResetFilters').addEventListener('click', () => {
        state.search = ''; state.statusFilter = 'all'; state.insuranceFilter = 'all'; state.gpsFilter = 'all';
        document.getElementById('searchInput').value = '';
        document.getElementById('statusFilter').value = 'all';
        document.getElementById('insuranceFilter').value = 'all';
        document.getElementById('gpsFilter').value = 'all';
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
        await refreshVehicles();
    } catch (err) {
        showToast('info', 'fas fa-circle-info', err.message || 'Could not load vehicles from the server.');
    }
    renderAll();
});
