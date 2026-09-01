/**
 * Batticaloa MC Staff Portal — Training Management (Admin branch).
 * Backed by the real `staff` database via staff_backend/api/training_types_*.php
 * and training_records_*.php.
 *
 * Staff come from the HRM module's own API (hrm_staff_list.php /
 * hrm_cadres_list.php) — this page only READS that data, it never writes
 * to it, so Staff Management (HRM) stays the single source of truth for
 * who's on the establishment (same read-only relationship Leave
 * Management already uses).
 *
 * Two record types of its own:
 *  - Training Types (training_types): the catalogue of trainings the
 *    council runs — set up once, rarely changes.
 *  - Training Records (training_records): one entry per staff member
 *    per training attended — the everyday action (date + hours marked
 *    each time someone completes a session).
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
    editingRecordId: null,
    editingTypeId: null,
    recSearch: '',
    recTypeFilter: 'all',
    repSearch: '',
    sortField: 'name',
    sortDir: 'asc',
    pendingDelete: null, // { kind: 'record' | 'type', id }
};
const charts = {};

/* ---------------------------------------------------------------
   Server-backed cache
   --------------------------------------------------------------- */
let HRM_STAFF = [], HRM_CADRES = [], TYPES = [], RECORDS = [];
async function refreshAll() {
    [HRM_STAFF, HRM_CADRES, TYPES, RECORDS] = await Promise.all([
        apiGet('hrm_staff_list.php'), apiGet('hrm_cadres_list.php'), apiGet('training_types_list.php'), apiGet('training_records_list.php'),
    ]);
}
function loadHrmStaff() { return HRM_STAFF; }
function loadHrmCadres() { return HRM_CADRES; }
function loadTypes() { return TYPES; }
function loadRecords() { return RECORDS; }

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
function round1(n) { return Math.round(n * 10) / 10; }

function enrichedActiveStaff() {
    const cadres = loadHrmCadres();
    return loadHrmStaff()
        .filter((s) => s.status === 'Active')
        .map((s) => {
            const c = cadres.find((c) => c.id === s.cadreId);
            return { ...s, postName: c ? c.post : 'Unassigned' };
        });
}
function typeName(id) {
    const t = loadTypes().find((x) => x.id === id);
    return t ? t.name : 'Unknown Training';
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
   Training Types (setup)
   --------------------------------------------------------------- */
function populateTypeSelects() {
    const types = loadTypes();
    const staffSel = document.getElementById('t-type');
    const filterSel = document.getElementById('recTypeFilter');
    const hint = document.getElementById('noTypeHint');

    if (!types.length) {
        staffSel.innerHTML = '';
        staffSel.disabled = true;
        hint.style.display = 'block';
        document.getElementById('btnSubmit').disabled = true;
    } else {
        hint.style.display = 'none';
        staffSel.disabled = false;
        document.getElementById('btnSubmit').disabled = false;
        const prev = staffSel.value;
        staffSel.innerHTML = types.map((t) => `<option value="${t.id}">${escapeHtml(t.name)}</option>`).join('');
        if (types.some((t) => String(t.id) === prev)) staffSel.value = prev;
    }

    const prevFilter = filterSel.value || 'all';
    filterSel.innerHTML = '<option value="all">All Types</option>' + types.map((t) => `<option value="${t.id}">${escapeHtml(t.name)}</option>`).join('');
    filterSel.value = (prevFilter === 'all' || types.some((t) => String(t.id) === prevFilter)) ? prevFilter : 'all';
}

function renderTypeList() {
    const types = loadTypes();
    const staffCount = enrichedActiveStaff().length;
    const records = loadRecords();
    const ul = document.getElementById('typeList');

    if (!types.length) {
        ul.innerHTML = '<li class="type-empty">No training types yet. Add one above.</li>';
        return;
    }
    ul.innerHTML = types.map((t) => {
        const attendees = new Set(records.filter((r) => r.trainingTypeId === t.id).map((r) => r.staffId)).size;
        const pct = staffCount ? Math.round((attendees / staffCount) * 100) : 0;
        return `<li>
            <div class="tl-info">
                <div class="tl-name">${escapeHtml(t.name)}</div>
                <div class="tl-meta">${escapeHtml(t.category || 'General')} &middot; ${attendees}/${staffCount} staff (${pct}%)</div>
            </div>
            <div class="tl-actions">
                <button type="button" data-edit-type="${t.id}" title="Edit"><i class="fas fa-pen"></i></button>
                <button type="button" data-del-type="${t.id}" title="Delete"><i class="fas fa-trash"></i></button>
            </div>
        </li>`;
    }).join('');

    ul.querySelectorAll('[data-edit-type]').forEach((b) => b.addEventListener('click', () => editType(Number(b.dataset.editType))));
    ul.querySelectorAll('[data-del-type]').forEach((b) => b.addEventListener('click', () => requestDelete('type', Number(b.dataset.delType), 'This training type and every training record under it will be permanently removed.')));
}

function resetTypeForm() {
    document.getElementById('typeForm').reset();
    document.getElementById('typeId').value = '';
    state.editingTypeId = null;
    document.getElementById('btnTypeSubmit').innerHTML = '<i class="fas fa-plus"></i> Add Type';
    document.getElementById('btnTypeCancel').style.display = 'none';
}
function editType(id) {
    const t = loadTypes().find((x) => x.id === id);
    if (!t) return;
    state.editingTypeId = id;
    document.getElementById('typeId').value = t.id;
    document.getElementById('tt-name').value = t.name;
    document.getElementById('tt-category').value = t.category || '';
    document.getElementById('btnTypeSubmit').innerHTML = '<i class="fas fa-check"></i> Update Type';
    document.getElementById('btnTypeCancel').style.display = 'flex';
    document.getElementById('typesDetails').open = true;
}
async function handleTypeSubmit(e) {
    e.preventDefault();
    const name = document.getElementById('tt-name').value.trim();
    const category = document.getElementById('tt-category').value.trim();
    if (!name) { showToast('info', 'fas fa-circle-info', 'Enter a training name'); return; }

    try {
        if (state.editingTypeId) {
            await apiPost('training_types_update.php', { id: state.editingTypeId, name, category });
            showToast('success', 'fas fa-circle-check', 'Training type updated');
        } else {
            await apiPost('training_types_create.php', { name, category });
            showToast('success', 'fas fa-circle-check', 'Training type added');
        }
        TYPES = await apiGet('training_types_list.php');
        resetTypeForm();
        renderAll();
    } catch (err) {
        showToast('info', 'fas fa-circle-info', err.message || 'Could not save training type.');
    }
}

/* ---------------------------------------------------------------
   Mark Training (frequent action)
   --------------------------------------------------------------- */
function populateStaffSelect() {
    const staff = enrichedActiveStaff().sort((a, b) => a.name.localeCompare(b.name));
    const sel = document.getElementById('t-staff');
    const prev = sel.value;
    if (!staff.length) {
        sel.innerHTML = '<option value="">No active staff — add staff in HRM first</option>';
        sel.disabled = true;
    } else {
        sel.disabled = false;
        sel.innerHTML = staff.map((s) => `<option value="${s.id}">${escapeHtml(s.name)} — ${escapeHtml(s.postName)}</option>`).join('');
        if (staff.some((s) => String(s.id) === prev)) sel.value = prev;
    }
}

function resetTrainingForm() {
    document.getElementById('trainingForm').reset();
    document.getElementById('recordId').value = '';
    document.getElementById('t-date').value = todayISO();
    state.editingRecordId = null;
    document.getElementById('editBanner').classList.remove('visible');
    document.getElementById('btnSubmit').innerHTML = '<i class="fas fa-check"></i> Mark Training';
}

function editRecord(id) {
    const r = loadRecords().find((x) => x.id === id);
    if (!r) return;
    state.editingRecordId = id;
    document.getElementById('recordId').value = r.id;
    document.getElementById('t-staff').value = r.staffId;
    document.getElementById('t-type').value = r.trainingTypeId;
    document.getElementById('t-date').value = r.date;
    document.getElementById('t-hours').value = r.hours;
    document.getElementById('t-note').value = r.note || '';
    document.getElementById('editBanner').classList.add('visible');
    document.getElementById('btnSubmit').innerHTML = '<i class="fas fa-check"></i> Update Record';

    if (document.getElementById('shell').classList.contains('sidebar-collapsed')) {
        document.getElementById('shell').classList.remove('sidebar-collapsed');
    }
    document.getElementById('formSidebar').scrollIntoView({ behavior: 'smooth', block: 'start' });
}

async function handleTrainingSubmit(e) {
    e.preventDefault();
    const staffId = Number(document.getElementById('t-staff').value);
    const trainingTypeId = Number(document.getElementById('t-type').value);
    const date = document.getElementById('t-date').value;
    const hours = Number(document.getElementById('t-hours').value);
    const note = document.getElementById('t-note').value.trim();

    if (!staffId || !trainingTypeId || !date || !hours || hours <= 0) {
        showToast('info', 'fas fa-circle-info', 'Please fill Staff, Training Type, Date and Hours.');
        return;
    }

    const payload = { staffId, trainingTypeId, date, hours, note };
    try {
        if (state.editingRecordId) {
            await apiPost('training_records_update.php', { ...payload, id: state.editingRecordId });
            showToast('success', 'fas fa-circle-check', 'Training record updated');
        } else {
            await apiPost('training_records_create.php', payload);
            showToast('success', 'fas fa-circle-check', 'Training marked');
        }
        RECORDS = await apiGet('training_records_list.php');
        resetTrainingForm();
        renderAll();
    } catch (err) {
        showToast('info', 'fas fa-circle-info', err.message || 'Could not save training record.');
    }
}

/* ---------------------------------------------------------------
   Shared delete confirmation
   --------------------------------------------------------------- */
function requestDelete(kind, id, msg) {
    state.pendingDelete = { kind, id };
    document.getElementById('deleteMessage').textContent = msg || 'This record will be permanently removed.';
    document.getElementById('modalDelete').classList.add('active');
}
async function confirmDelete() {
    const pending = state.pendingDelete;
    if (!pending) return;
    try {
        if (pending.kind === 'record') {
            await apiPost('training_records_delete.php', { id: pending.id });
            if (state.editingRecordId === pending.id) resetTrainingForm();
            showToast('info', 'fas fa-trash', 'Training record deleted');
        } else if (pending.kind === 'type') {
            await apiPost('training_types_delete.php', { id: pending.id }); // cascades its records too
            if (state.editingTypeId === pending.id) resetTypeForm();
            showToast('info', 'fas fa-trash', 'Training type deleted');
        }
        await Promise.all([
            (async () => { TYPES = await apiGet('training_types_list.php'); })(),
            (async () => { RECORDS = await apiGet('training_records_list.php'); })(),
        ]);
        state.pendingDelete = null;
        document.getElementById('modalDelete').classList.remove('active');
        renderAll();
    } catch (err) {
        showToast('info', 'fas fa-circle-info', err.message || 'Could not delete record.');
    }
}

/* ---------------------------------------------------------------
   Training Records table
   --------------------------------------------------------------- */
function enrichedRecords() {
    const staff = enrichedActiveStaff();
    return loadRecords().map((r) => {
        const s = staff.find((s) => s.id === r.staffId);
        return { ...r, staffName: s ? s.name : 'Unknown Staff', postName: s ? s.postName : '—', typeLabel: typeName(r.trainingTypeId) };
    });
}
function filteredRecords() {
    const q = state.recSearch.trim().toLowerCase();
    return enrichedRecords()
        .filter((r) => state.recTypeFilter === 'all' || String(r.trainingTypeId) === state.recTypeFilter)
        .filter((r) => !q || r.staffName.toLowerCase().includes(q) || r.typeLabel.toLowerCase().includes(q))
        .sort((a, b) => b.date.localeCompare(a.date));
}
function renderRecordsTable() {
    const list = filteredRecords();
    const tbody = document.getElementById('recordsBody');
    document.getElementById('recordsMeta').textContent = `${list.length} of ${loadRecords().length} record${loadRecords().length === 1 ? '' : 's'}`;

    if (!list.length) {
        tbody.innerHTML = `<tr><td colspan="7" class="empty-state"><i class="fas fa-chalkboard" style="font-size:1.4rem;display:block;margin-bottom:8px;color:var(--text-light);"></i>No training records found.</td></tr>`;
        return;
    }
    tbody.innerHTML = list.map((r) => `
        <tr>
            <td><strong>${escapeHtml(r.staffName)}</strong></td>
            <td>${escapeHtml(r.postName)}</td>
            <td><span class="badge type-badge">${escapeHtml(r.typeLabel)}</span></td>
            <td>${formatDate(r.date)}</td>
            <td class="num-cell">${r.hours}</td>
            <td>${escapeHtml(r.note) || '&mdash;'}</td>
            <td>
                <div class="action-cell">
                    <button class="icon-btn edit" data-edit-rec="${r.id}" title="Edit"><i class="fas fa-pen"></i></button>
                    <button class="icon-btn del" data-del-rec="${r.id}" title="Delete"><i class="fas fa-trash"></i></button>
                </div>
            </td>
        </tr>
    `).join('');

    tbody.querySelectorAll('[data-edit-rec]').forEach((b) => b.addEventListener('click', () => editRecord(Number(b.dataset.editRec))));
    tbody.querySelectorAll('[data-del-rec]').forEach((b) => b.addEventListener('click', () => requestDelete('record', Number(b.dataset.delRec), 'This training record will be permanently removed.')));
}

function exportRecordsCsv() {
    const rows = filteredRecords();
    const header = ['Staff Name', 'Post', 'Training Type', 'Date', 'Hours', 'Notes'];
    const lines = [header.join(',')];
    rows.forEach((r) => {
        lines.push([`"${r.staffName}"`, `"${r.postName}"`, `"${r.typeLabel}"`, r.date, r.hours, `"${(r.note || '').replace(/"/g, '""')}"`].join(','));
    });
    const blob = new Blob([lines.join('\n')], { type: 'text/csv' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `bmc-training-records-${todayISO()}.csv`;
    a.click();
    URL.revokeObjectURL(url);
    showToast('success', 'fas fa-download', 'Training records exported');
}

/* ---------------------------------------------------------------
   KPIs
   --------------------------------------------------------------- */
function renderKpis() {
    const staff = enrichedActiveStaff();
    const types = loadTypes();
    const records = loadRecords();

    const totalHours = records.reduce((sum, r) => sum + Number(r.hours || 0), 0);
    const trainedStaffIds = new Set(records.map((r) => r.staffId));
    const coveragePct = staff.length ? Math.round((trainedStaffIds.size / staff.length) * 100) : 0;

    document.getElementById('kpiTotalStaff').textContent = staff.length;
    document.getElementById('kpiTypes').textContent = types.length;
    document.getElementById('kpiHours').textContent = round1(totalHours);
    document.getElementById('kpiCoverage').textContent = `${coveragePct}%`;
}

/* ---------------------------------------------------------------
   Charts
   --------------------------------------------------------------- */
function destroyChart(key) { if (charts[key]) { charts[key].destroy(); delete charts[key]; } }

function renderCharts() {
    if (typeof Chart === 'undefined') return; // CDN blocked/offline — rest of the dashboard still works

    const types = loadTypes();
    const records = loadRecords();
    const staff = enrichedActiveStaff();

    const labels = types.map((t) => t.name.length > 18 ? t.name.slice(0, 18) + '…' : t.name);
    const attendCounts = types.map((t) => new Set(records.filter((r) => r.trainingTypeId === t.id).map((r) => r.staffId)).size);
    destroyChart('type');
    charts.type = new Chart(document.getElementById('typeChart'), {
        type: 'bar',
        data: { labels, datasets: [{ label: 'Staff Attended', data: attendCounts, backgroundColor: '#1a2e5a', borderRadius: 5, maxBarThickness: 26 }] },
        options: {
            responsive: true, maintainAspectRatio: false,
            plugins: { legend: { display: false } },
            scales: { y: { beginAtZero: true, ticks: { precision: 0, font: { size: 10 } } }, x: { ticks: { font: { size: 9 } } } },
        },
    });

    const trainedStaffIds = new Set(records.map((r) => r.staffId));
    const trained = staff.filter((s) => trainedStaffIds.has(s.id)).length;
    const untrained = staff.length - trained;
    destroyChart('coverage');
    charts.coverage = new Chart(document.getElementById('coverageChart'), {
        type: 'doughnut',
        data: { labels: ['Trained (≥1 session)', 'Not Yet Trained'], datasets: [{ data: [trained, untrained], backgroundColor: ['#2e7d4f', '#e67e22'], borderWidth: 2, borderColor: '#fff' }] },
        options: { responsive: true, maintainAspectRatio: false, cutout: '58%', plugins: { legend: { position: 'bottom', labels: { usePointStyle: true, boxWidth: 8, font: { size: 10 } } } } },
    });
}

/* ---------------------------------------------------------------
   Full Training Report — office staff coverage %
   --------------------------------------------------------------- */
function reportRows() {
    const q = state.repSearch.trim().toLowerCase();
    const types = loadTypes();
    const records = loadRecords();

    const rows = enrichedActiveStaff()
        .filter((s) => !q || s.name.toLowerCase().includes(q))
        .map((s) => {
            const own = records.filter((r) => r.staffId === s.id);
            const typesDoneSet = new Set(own.map((r) => r.trainingTypeId));
            const hours = round1(own.reduce((sum, r) => sum + Number(r.hours || 0), 0));
            const pct = types.length ? Math.round((typesDoneSet.size / types.length) * 100) : 0;
            return { id: s.id, name: s.name, post: s.postName, count: own.length, hours, typesDone: typesDoneSet.size, pct };
        });

    const dir = state.sortDir === 'asc' ? 1 : -1;
    rows.sort((a, b) => {
        const av = a[state.sortField], bv = b[state.sortField];
        if (typeof av === 'string') return av.localeCompare(bv) * dir;
        return (av - bv) * dir;
    });
    return rows;
}

function renderReportTable() {
    const rows = reportRows();
    const tbody = document.getElementById('reportBody');
    document.getElementById('reportMeta').textContent = `${rows.length} staff · ${loadTypes().length} training type${loadTypes().length === 1 ? '' : 's'} in catalogue`;

    if (!rows.length) {
        tbody.innerHTML = `<tr><td colspan="6" class="empty-state"><i class="fas fa-user-slash" style="font-size:1.4rem;display:block;margin-bottom:8px;color:var(--text-light);"></i>No staff match this filter.</td></tr>`;
        return;
    }
    tbody.innerHTML = rows.map((r) => `
        <tr>
            <td><strong>${escapeHtml(r.name)}</strong></td>
            <td>${escapeHtml(r.post)}</td>
            <td class="num-cell">${r.count}</td>
            <td class="num-cell">${r.hours}</td>
            <td class="num-cell">${r.typesDone}</td>
            <td>
                <div class="coverage-bar-wrap">
                    <div class="coverage-bar-track"><div class="coverage-bar-fill" style="width:${r.pct}%;"></div></div>
                    <span class="coverage-pct">${r.pct}%</span>
                </div>
            </td>
        </tr>
    `).join('');
}

function updateSortHeaderUI() {
    document.querySelectorAll('.tr-table th[data-sort]').forEach((th) => {
        const icon = th.querySelector('i');
        if (!icon) return;
        if (th.dataset.sort === state.sortField) {
            icon.className = state.sortDir === 'asc' ? 'fas fa-arrow-up-short-wide' : 'fas fa-arrow-down-wide-short';
        } else {
            icon.className = 'fas fa-sort';
        }
    });
    document.getElementById('sortDirLabel').textContent = state.sortDir === 'asc' ? 'Ascending' : 'Descending';
    document.getElementById('btnSortDir').querySelector('i').className = state.sortDir === 'asc' ? 'fas fa-arrow-down-a-z' : 'fas fa-arrow-up-z-a';
}

function exportReportCsv() {
    const rows = reportRows();
    const header = ['Staff Name', 'Post', 'Trainings Attended', 'Total Hours', 'Types Completed', 'Coverage %'];
    const lines = [header.join(',')];
    rows.forEach((r) => {
        lines.push([`"${r.name}"`, `"${r.post}"`, r.count, r.hours, r.typesDone, r.pct].join(','));
    });
    const blob = new Blob([lines.join('\n')], { type: 'text/csv' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `bmc-training-report-${todayISO()}.csv`;
    a.click();
    URL.revokeObjectURL(url);
    showToast('success', 'fas fa-download', 'Full training report exported');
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
    populateTypeSelects();
    renderTypeList();
    renderKpis();
    renderCharts();
    renderRecordsTable();
    renderReportTable();
    updateSortHeaderUI();
}

/* ---------------------------------------------------------------
   Init
   --------------------------------------------------------------- */
document.addEventListener('DOMContentLoaded', async () => {
    updateDateTime();
    setInterval(updateDateTime, 30000);

    resetTrainingForm();

    document.getElementById('trainingForm').addEventListener('submit', handleTrainingSubmit);
    document.getElementById('btnClear').addEventListener('click', () => setTimeout(resetTrainingForm, 0));

    document.getElementById('typeForm').addEventListener('submit', handleTypeSubmit);
    document.getElementById('btnTypeCancel').addEventListener('click', resetTypeForm);

    document.getElementById('recSearch').addEventListener('input', (e) => { state.recSearch = e.target.value; renderRecordsTable(); });
    document.getElementById('recTypeFilter').addEventListener('change', (e) => { state.recTypeFilter = e.target.value; renderRecordsTable(); });
    document.getElementById('btnResetRecFilters').addEventListener('click', () => {
        state.recSearch = ''; state.recTypeFilter = 'all';
        document.getElementById('recSearch').value = '';
        document.getElementById('recTypeFilter').value = 'all';
        renderRecordsTable();
    });
    document.getElementById('btnExportRecords').addEventListener('click', exportRecordsCsv);

    document.getElementById('repSearch').addEventListener('input', (e) => { state.repSearch = e.target.value; renderReportTable(); });
    document.getElementById('btnSortDir').addEventListener('click', () => { state.sortDir = state.sortDir === 'asc' ? 'desc' : 'asc'; renderReportTable(); updateSortHeaderUI(); });
    document.getElementById('btnExportReport').addEventListener('click', exportReportCsv);

    document.querySelectorAll('.tr-table th[data-sort]').forEach((th) => th.addEventListener('click', () => {
        const field = th.dataset.sort;
        if (state.sortField === field) { state.sortDir = state.sortDir === 'asc' ? 'desc' : 'asc'; }
        else { state.sortField = field; state.sortDir = 'asc'; }
        renderReportTable();
        updateSortHeaderUI();
    }));

    document.getElementById('btnToggleSidebar').addEventListener('click', () => document.getElementById('shell').classList.toggle('sidebar-collapsed'));

    document.getElementById('delCancel').addEventListener('click', () => {
        state.pendingDelete = null;
        document.getElementById('modalDelete').classList.remove('active');
    });
    document.getElementById('delConfirm').addEventListener('click', confirmDelete);
    document.getElementById('modalDelete').addEventListener('click', (e) => { if (e.target.id === 'modalDelete') { state.pendingDelete = null; e.currentTarget.classList.remove('active'); } });

    try {
        await refreshAll();
    } catch (err) {
        showToast('info', 'fas fa-circle-info', err.message || 'Could not load training data from the server.');
    }
    renderAll();
});
