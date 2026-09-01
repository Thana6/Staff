/**
 * Batticaloa MC Staff Portal — File Movement Tracker module.
 * Backed by the real `staff` database via staff_backend/api/file_movements_*.php
 * (kiosk/mcweb FileMovement.html / FileStatus.html read the same feed).
 *
 * WhatsApp notification: there's no paid WhatsApp Business API wired up
 * here, so "send the status to the customer via WhatsApp" is implemented
 * as a wa.me deep link pre-filled with the file number and new status —
 * clicking it opens WhatsApp Web/App with the message ready to go, and
 * the staff member presses send themselves. This is the same pattern as
 * a mailto: link: it prepares the message, it doesn't dispatch anything
 * on its own.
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

const TYPES = ['ATD', 'BA', 'SD', 'PM', 'TL', 'EPL'];

const STATUSES = [
    'Application Submitted',
    'Application Under Review',
    'Ready for Committee Meeting',
    'Committee Approval Pending',
    'Assigned to Technical Officer',
    'Technical Inspection Completed',
    'Assigned to Revenue Inspector',
    'Revenue Inspection Completed',
    'Assigned to Public Health Inspector',
    'Public Health Inspection Completed',
    'Request Sent to Valuation Department',
    'Valuation Report Received',
    "Preparing Commissioner's Approval",
    "Preparing Mayor's Approval",
    'Payment Pending',
    'Payment Completed',
    'Additional Documents Required',
    'Certificate Ready for Collection',
    'Application Approved',
    'Application Rejected',
    'On Hold',
    'Cancelled',
    'Completed',
];

const STATUS_COLOR = {
    'Application Submitted': 'info',
    'Application Under Review': 'info',
    'Ready for Committee Meeting': 'purple',
    'Committee Approval Pending': 'purple',
    'Assigned to Technical Officer': 'primary',
    'Technical Inspection Completed': 'primary',
    'Assigned to Revenue Inspector': 'primary',
    'Revenue Inspection Completed': 'primary',
    'Assigned to Public Health Inspector': 'primary',
    'Public Health Inspection Completed': 'primary',
    'Request Sent to Valuation Department': 'purple',
    'Valuation Report Received': 'purple',
    "Preparing Commissioner's Approval": 'gold',
    "Preparing Mayor's Approval": 'gold',
    'Payment Pending': 'warning',
    'Payment Completed': 'success',
    'Additional Documents Required': 'warning',
    'Certificate Ready for Collection': 'success',
    'Application Approved': 'success',
    'Application Rejected': 'danger',
    'On Hold': 'warning',
    'Cancelled': 'danger',
    'Completed': 'success',
};
const REJECTED_BUCKET = ['Application Rejected', 'Cancelled', 'On Hold'];

const HEX = { primary: '#1a2e5a', gold: '#c9a227', success: '#2e7d4f', danger: '#c0392b', warning: '#e67e22', info: '#2980b9', purple: '#6c4fa1' };
const TYPE_HEX = { ATD: HEX.primary, BA: HEX.gold, SD: HEX.success, PM: HEX.info, TL: HEX.purple, EPL: HEX.warning };

const state = {
    search: '',
    typeFilter: 'all',
    statusFilter: 'all',
    editingId: null,
    pendingDeleteId: null,
};
const charts = {};

/* ---------------------------------------------------------------
   Server-backed cache
   --------------------------------------------------------------- */
let FILES = [];
async function refreshFiles() { FILES = await apiGet('file_movements_list.php'); }
function loadFiles() { return FILES; }

/* ---------------------------------------------------------------
   Helpers
   --------------------------------------------------------------- */
function escapeHtml(str) {
    const div = document.createElement('div');
    div.textContent = str == null ? '' : str;
    return div.innerHTML;
}
function statusBadgeClass(status) {
    return 'st-' + (STATUS_COLOR[status] || 'info');
}
function formatDateTime(iso) {
    if (!iso) return '&mdash;';
    return new Date(iso).toLocaleString('en-GB', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });
}
function buildWaLink(file) {
    const digits = (file.whatsapp || '').replace(/[^\d]/g, '');
    const msg = `Batticaloa Municipal Council\nFile: ${file.fileNumber}\nStatus update: ${file.status}\n\nThank you for your patience.`;
    return `https://wa.me/${digits}?text=${encodeURIComponent(msg)}`;
}

function filteredFiles() {
    const q = state.search.trim().toLowerCase();
    return loadFiles()
        .filter((f) => state.typeFilter === 'all' || f.fileType === state.typeFilter)
        .filter((f) => state.statusFilter === 'all' || f.status === state.statusFilter)
        .filter((f) => !q || f.fileNumber.toLowerCase().includes(q) || (f.whatsapp || '').toLowerCase().includes(q))
        .sort((a, b) => (b.updatedAt || '').localeCompare(a.updatedAt || ''));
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
function populateSelects() {
    const statusSelect = document.getElementById('f-status');
    statusSelect.innerHTML = STATUSES.map((s) => `<option value="${escapeHtml(s)}">${escapeHtml(s)}</option>`).join('');

    const uStatus = document.getElementById('u-status');
    uStatus.innerHTML = STATUSES.map((s) => `<option value="${escapeHtml(s)}">${escapeHtml(s)}</option>`).join('');

    const typeFilter = document.getElementById('typeFilter');
    typeFilter.innerHTML = '<option value="all">All Types</option>' + TYPES.map((t) => `<option value="${t}">${t}</option>`).join('');

    const statusFilter = document.getElementById('statusFilter');
    statusFilter.innerHTML = '<option value="all">All Statuses</option>' + STATUSES.map((s) => `<option value="${escapeHtml(s)}">${escapeHtml(s)}</option>`).join('');
}

/* Keeps the "Update File Status" file picker in sync with the current
   record list, preserving the active selection across re-renders where
   possible so an in-progress update doesn't lose its place. */
function populateUpdateFileSelect() {
    const select = document.getElementById('u-file');
    const trigger = document.getElementById('u-file-trigger');
    const previous = select.value;
    const files = [...loadFiles()].sort((a, b) => a.fileNumber.localeCompare(b.fileNumber));

    if (!files.length) {
        select.innerHTML = '<option value="">No files yet — add one below</option>';
        select.disabled = true;
        trigger.disabled = true;
        document.getElementById('u-file-trigger-label').textContent = 'No files yet';
        document.getElementById('u-status').disabled = true;
        document.getElementById('btnUpdateNotify').disabled = true;
        document.getElementById('btnUpdateOnly').disabled = true;
        return;
    }
    select.disabled = false;
    trigger.disabled = false;
    document.getElementById('u-status').disabled = false;
    document.getElementById('btnUpdateNotify').disabled = false;
    document.getElementById('btnUpdateOnly').disabled = false;

    select.innerHTML = files.map((f) => `<option value="${f.id}">${escapeHtml(f.fileNumber)} &mdash; ${escapeHtml(f.status)}</option>`).join('');
    if (files.some((f) => String(f.id) === previous)) {
        select.value = previous;
    } else {
        select.value = files[0].id;
    }
    syncFileTriggerLabel();
    syncUpdateStatusToSelectedFile();
}

/* Reflects the hidden <select id="u-file">'s current selection into the
   dropdown trigger's visible label — called whenever the selection
   changes, whether that's from picking a result or a fresh render. */
function syncFileTriggerLabel() {
    const select = document.getElementById('u-file');
    const f = loadFiles().find((x) => String(x.id) === select.value);
    document.getElementById('u-file-trigger-label').textContent = f ? fileOptionLabel(f) : 'Select a file…';
}
function fileOptionLabel(f) { return `${f.fileNumber} — ${f.status}`; }

function syncUpdateStatusToSelectedFile() {
    const files = loadFiles();
    const f = files.find((x) => String(x.id) === document.getElementById('u-file').value);
    if (f) document.getElementById('u-status').value = f.status;
}

/* ---------------------------------------------------------------
   "File" search dropdown (u-file-trigger opens u-file-dropdown, which has
   a search box at the top — u-file-search — and the filtered file list
   below it) — sits in front of the real <select id="u-file">, needed
   because a plain <select> with 1800+ files has no way to search.
   Selecting a result just sets the hidden select's value and fires its
   native 'change' event, so syncUpdateStatusToSelectedFile() (already
   wired to that event) and every other u-file reference elsewhere in
   this file keep working untouched.
   --------------------------------------------------------------- */
let fileDropdownActiveIndex = -1;

function positionFileDropdown() {
    const trigger = document.getElementById('u-file-trigger');
    const dropdown = document.getElementById('u-file-dropdown');
    const rect = trigger.getBoundingClientRect();
    dropdown.style.left = `${rect.left}px`;
    dropdown.style.top = `${rect.bottom + 4}px`;
    dropdown.style.width = `${rect.width}px`;
}

/* Opens the panel: positions it under the trigger, resets the search box
   to empty (a fresh browse — not pre-filtered by whatever file happens
   to already be selected), and lists every file until the user types. */
function openFileDropdown() {
    positionFileDropdown();
    document.getElementById('u-file-trigger').classList.add('open');
    document.getElementById('u-file-dropdown').classList.add('open');
    const search = document.getElementById('u-file-search');
    search.value = '';
    renderFileOptions('');
    search.focus();
}

function closeFileDropdown() {
    document.getElementById('u-file-trigger').classList.remove('open');
    document.getElementById('u-file-dropdown').classList.remove('open');
    fileDropdownActiveIndex = -1;
}

function toggleFileDropdown() {
    if (document.getElementById('u-file-dropdown').classList.contains('open')) closeFileDropdown();
    else openFileDropdown();
}

/* Filters the file list inside the already-open panel — only touches
   #u-file-options, leaving the search box itself (and the panel's
   position) alone so typing doesn't fight the input's own cursor/focus. */
function renderFileOptions(filterText) {
    const options = document.getElementById('u-file-options');
    const q = (filterText || '').trim().toLowerCase();
    const files = [...loadFiles()].sort((a, b) => a.fileNumber.localeCompare(b.fileNumber));
    const matches = q
        ? files.filter((f) => f.fileNumber.toLowerCase().includes(q) || f.status.toLowerCase().includes(q))
        : files;

    fileDropdownActiveIndex = -1;
    if (!matches.length) {
        options.innerHTML = '<div class="combo-empty">No matching files</div>';
    } else {
        // Capped well above what anyone would actually scroll through —
        // keeps a broad/empty search from rendering all 1800+ rows at once.
        options.innerHTML = matches.slice(0, 200).map((f) => `
            <div class="combo-option" data-id="${f.id}">${escapeHtml(f.fileNumber)}<small>${escapeHtml(f.status)}</small></div>
        `).join('');
    }
}

function selectFileFromDropdown(id) {
    const select = document.getElementById('u-file');
    select.value = String(id);
    closeFileDropdown();
    syncFileTriggerLabel();
    select.dispatchEvent(new Event('change'));
}

function moveFileDropdownActive(delta) {
    const options = Array.from(document.querySelectorAll('#u-file-options .combo-option'));
    if (!options.length) return;
    fileDropdownActiveIndex = (fileDropdownActiveIndex + delta + options.length) % options.length;
    options.forEach((el, i) => el.classList.toggle('active', i === fileDropdownActiveIndex));
    options[fileDropdownActiveIndex].scrollIntoView({ block: 'nearest' });
}

async function updateSelectedFileStatus(alsoNotify) {
    const fileId = Number(document.getElementById('u-file').value);
    const newStatus = document.getElementById('u-status').value;
    if (!fileId || !newStatus) return;

    const f = loadFiles().find((x) => x.id === fileId);
    if (!f) return;

    if (f.status !== newStatus) {
        try {
            await apiPost('file_movements_update.php', { id: fileId, fileType: f.fileType, fileNumber: f.fileNumber, whatsapp: f.whatsapp, status: newStatus });
            await refreshFiles();
            showToast('success', 'fas fa-circle-check', `${f.fileNumber} moved to "${newStatus}"`);
        } catch (err) {
            showToast('info', 'fas fa-circle-info', err.message || 'Could not update file status.');
            return;
        }
    }

    renderAll(); // re-populates the file picker and preserves this selection

    if (alsoNotify) sendWhatsAppUpdate(fileId);
}

function resetFormToCreateMode() {
    document.getElementById('fileForm').reset();
    document.getElementById('fileId').value = '';
    document.getElementById('f-status').value = 'Application Submitted';
    document.getElementById('fileNumberHint').textContent = 'Format: TYPE/Number/Year';
    document.getElementById('fileNumberHint').classList.remove('warn');
    state.editingId = null;
    document.getElementById('editBanner').classList.remove('visible');
    document.getElementById('btnSubmit').innerHTML = '<i class="fas fa-check"></i> Add File Record';
}

function editFile(id) {
    const f = loadFiles().find((x) => x.id === id);
    if (!f) return;
    state.editingId = id;
    document.getElementById('fileId').value = f.id;
    document.getElementById('f-filetype').value = f.fileType;
    document.getElementById('f-filenumber').value = f.fileNumber;
    document.getElementById('f-whatsapp').value = f.whatsapp;
    document.getElementById('f-status').value = f.status;
    document.getElementById('editBanner').classList.add('visible');
    document.getElementById('btnSubmit').innerHTML = '<i class="fas fa-check"></i> Update File Record';

    if (document.getElementById('shell').classList.contains('sidebar-collapsed')) {
        document.getElementById('shell').classList.remove('sidebar-collapsed');
    }
    document.getElementById('addFileDetails').open = true;
    document.getElementById('formSidebar').scrollIntoView({ behavior: 'smooth', block: 'start' });
}

function checkFileNumberFormat() {
    const val = document.getElementById('f-filenumber').value.trim();
    const hint = document.getElementById('fileNumberHint');
    if (!val) { hint.textContent = 'Format: TYPE/Number/Year'; hint.classList.remove('warn'); return; }
    const ok = /^[A-Za-z]+\/[A-Za-z0-9]+\/\d{4}$/.test(val);
    hint.textContent = ok ? 'Format looks good' : 'Expected format: TYPE/Number/Year (e.g., BA/045/2026)';
    hint.classList.toggle('warn', !ok);
}

async function handleSubmit(e) {
    e.preventDefault();
    const fileType = document.getElementById('f-filetype').value;
    const fileNumber = document.getElementById('f-filenumber').value.trim();
    const whatsapp = document.getElementById('f-whatsapp').value.trim();
    const status = document.getElementById('f-status').value;
    if (!fileType || !fileNumber || !whatsapp || !status) return;

    const payload = { fileType, fileNumber, whatsapp, status };
    try {
        if (state.editingId) {
            await apiPost('file_movements_update.php', { ...payload, id: state.editingId });
            showToast('success', 'fas fa-circle-check', 'File record updated');
        } else {
            await apiPost('file_movements_create.php', payload);
            showToast('success', 'fas fa-circle-check', 'File record added');
        }
        await refreshFiles();
        resetFormToCreateMode();
        renderAll();
    } catch (err) {
        showToast('info', 'fas fa-circle-info', err.message || 'Could not save file record.');
    }
}

function requestDelete(id) {
    state.pendingDeleteId = id;
    document.getElementById('modalDelete').classList.add('active');
}
async function confirmDelete() {
    if (!state.pendingDeleteId) return;
    try {
        await apiPost('file_movements_delete.php', { id: state.pendingDeleteId });
        await refreshFiles();
        if (state.editingId === state.pendingDeleteId) resetFormToCreateMode();
        state.pendingDeleteId = null;
        document.getElementById('modalDelete').classList.remove('active');
        showToast('info', 'fas fa-trash', 'File record deleted');
        renderAll();
    } catch (err) {
        showToast('info', 'fas fa-circle-info', err.message || 'Could not delete file record.');
    }
}

function sendWhatsAppUpdate(id) {
    const f = loadFiles().find((x) => x.id === id);
    if (!f) return;
    window.open(buildWaLink(f), '_blank', 'noopener');
    showToast('success', 'fab fa-whatsapp', `WhatsApp message prepared for ${f.fileNumber}`);
}

function showHistory(id) {
    const f = loadFiles().find((x) => x.id === id);
    if (!f) return;
    document.getElementById('histFileLabel').textContent = `${f.fileNumber} · ${f.fileType}`;
    const items = [...f.history].reverse();
    document.getElementById('histTimeline').innerHTML = items.map((h) => `
        <li><div class="t-status">${escapeHtml(h.status)}</div><div class="t-time">${formatDateTime(h.at)}</div></li>
    `).join('');
    document.getElementById('modalHistory').classList.add('active');
}

/* ---------------------------------------------------------------
   Table
   --------------------------------------------------------------- */
function renderTable(list) {
    const tbody = document.getElementById('tableBody');
    if (!list.length) {
        tbody.innerHTML = `<tr><td colspan="6" class="empty-state"><i class="fas fa-folder-open" style="font-size:1.4rem;display:block;margin-bottom:8px;color:var(--text-light);"></i>No file records found.</td></tr>`;
        return;
    }
    tbody.innerHTML = list.map((f) => `
        <tr>
            <td class="file-number-cell">${escapeHtml(f.fileNumber)}</td>
            <td><span class="badge type-badge">${escapeHtml(f.fileType)}</span></td>
            <td class="wa-cell">${escapeHtml(f.whatsapp)}</td>
            <td><span class="badge status-badge ${statusBadgeClass(f.status)}" title="${escapeHtml(f.status)}">${escapeHtml(f.status)}</span></td>
            <td class="updated-cell">${formatDateTime(f.updatedAt)}</td>
            <td>
                <div class="action-cell">
                    <button class="icon-btn wa" data-wa="${f.id}" title="Send WhatsApp Update"><i class="fab fa-whatsapp"></i></button>
                    <button class="icon-btn hist" data-hist="${f.id}" title="Movement History"><i class="fas fa-route"></i></button>
                    <button class="icon-btn edit" data-edit="${f.id}" title="Edit"><i class="fas fa-pen"></i></button>
                    <button class="icon-btn del" data-del="${f.id}" title="Delete"><i class="fas fa-trash"></i></button>
                </div>
            </td>
        </tr>
    `).join('');

    tbody.querySelectorAll('[data-wa]').forEach((btn) => btn.addEventListener('click', () => sendWhatsAppUpdate(Number(btn.dataset.wa))));
    tbody.querySelectorAll('[data-hist]').forEach((btn) => btn.addEventListener('click', () => showHistory(Number(btn.dataset.hist))));
    tbody.querySelectorAll('[data-edit]').forEach((btn) => btn.addEventListener('click', () => editFile(Number(btn.dataset.edit))));
    tbody.querySelectorAll('[data-del]').forEach((btn) => btn.addEventListener('click', () => requestDelete(Number(btn.dataset.del))));
}

/* ---------------------------------------------------------------
   KPIs
   --------------------------------------------------------------- */
function renderKpis(all) {
    const total = all.length;
    const completed = all.filter((f) => f.status === 'Completed').length;
    const rejected = all.filter((f) => REJECTED_BUCKET.includes(f.status)).length;
    const inProgress = total - completed - rejected;
    document.getElementById('kpiTotal').textContent = total;
    document.getElementById('kpiProgress').textContent = inProgress;
    document.getElementById('kpiCompleted').textContent = completed;
    document.getElementById('kpiRejected').textContent = rejected;
}

/* ---------------------------------------------------------------
   Charts
   --------------------------------------------------------------- */
function destroyChart(key) {
    if (charts[key]) { charts[key].destroy(); delete charts[key]; }
}

function renderCharts(all) {
    // Chart.js loads from a CDN — if it's blocked (offline use, a strict
    // firewall) the rest of the dashboard (KPIs, table, CRUD) must still
    // work, so this bails out quietly instead of throwing.
    if (typeof Chart === 'undefined') return;

    // Files by Status — horizontal bar, pipeline order, zero-count statuses hidden
    const statusCounts = STATUSES.map((s) => all.filter((f) => f.status === s).length);
    const activeIdx = statusCounts.map((c, i) => (c > 0 ? i : -1)).filter((i) => i >= 0);
    const statusLabels = activeIdx.map((i) => STATUSES[i]);
    const statusData = activeIdx.map((i) => statusCounts[i]);
    const statusColors = activeIdx.map((i) => HEX[STATUS_COLOR[STATUSES[i]]] || HEX.info);

    destroyChart('status');
    charts.status = new Chart(document.getElementById('statusChart'), {
        type: 'bar',
        data: { labels: statusLabels, datasets: [{ data: statusData, backgroundColor: statusColors, borderRadius: 4, maxBarThickness: 18 }] },
        options: {
            indexAxis: 'y', responsive: true, maintainAspectRatio: false,
            plugins: { legend: { display: false } },
            scales: {
                x: { beginAtZero: true, ticks: { stepSize: 1, font: { size: 10 } }, grid: { color: '#eef1f6' } },
                y: { ticks: { font: { size: 10 } }, grid: { display: false } },
            },
        },
    });

    // Files by Type — doughnut
    const typeData = TYPES.map((t) => all.filter((f) => f.fileType === t).length);
    destroyChart('type');
    charts.type = new Chart(document.getElementById('typeChart'), {
        type: 'doughnut',
        data: { labels: TYPES, datasets: [{ data: typeData, backgroundColor: TYPES.map((t) => TYPE_HEX[t]), borderWidth: 2, borderColor: '#fff' }] },
        options: { responsive: true, maintainAspectRatio: false, cutout: '60%', plugins: { legend: { position: 'bottom', labels: { usePointStyle: true, boxWidth: 8, font: { size: 10 } } } } },
    });

    // Added — last 6 months
    const months = [];
    const now = new Date();
    for (let i = 5; i >= 0; i--) {
        const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
        months.push({ label: d.toLocaleDateString('en-GB', { month: 'short' }), year: d.getFullYear(), month: d.getMonth() });
    }
    const trendData = months.map((m) => all.filter((f) => {
        const d = new Date(f.createdAt);
        return d.getFullYear() === m.year && d.getMonth() === m.month;
    }).length);
    destroyChart('trend');
    charts.trend = new Chart(document.getElementById('trendChart'), {
        type: 'line',
        data: { labels: months.map((m) => m.label), datasets: [{ data: trendData, borderColor: HEX.primary, backgroundColor: 'rgba(26,46,90,0.08)', fill: true, tension: 0.35, pointRadius: 3 }] },
        options: {
            responsive: true, maintainAspectRatio: false,
            plugins: { legend: { display: false } },
            scales: { x: { grid: { display: false }, ticks: { font: { size: 10 } } }, y: { beginAtZero: true, ticks: { stepSize: 1, font: { size: 10 } }, grid: { color: '#eef1f6' } } },
        },
    });
}

/* ---------------------------------------------------------------
   Master render
   --------------------------------------------------------------- */
function renderAll() {
    const all = loadFiles();
    const list = filteredFiles();
    document.getElementById('recordsMeta').textContent = `${list.length} of ${all.length} record${all.length === 1 ? '' : 's'}`;
    renderKpis(all);
    renderTable(list);
    renderCharts(all);
    populateUpdateFileSelect();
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

    populateSelects();
    resetFormToCreateMode();

    try {
        await refreshFiles();
    } catch (err) {
        showToast('info', 'fas fa-circle-info', err.message || 'Could not load file records from the server.');
    }

    document.getElementById('updateForm').addEventListener('submit', (e) => { e.preventDefault(); updateSelectedFileStatus(false); });
    document.getElementById('btnUpdateNotify').addEventListener('click', () => updateSelectedFileStatus(true));
    document.getElementById('u-file').addEventListener('change', syncUpdateStatusToSelectedFile);

    document.getElementById('u-file-trigger').addEventListener('click', toggleFileDropdown);
    const uFileSearch = document.getElementById('u-file-search');
    uFileSearch.addEventListener('input', () => renderFileOptions(uFileSearch.value));
    uFileSearch.addEventListener('keydown', (e) => {
        if (e.key === 'ArrowDown') { e.preventDefault(); moveFileDropdownActive(1); }
        else if (e.key === 'ArrowUp') { e.preventDefault(); moveFileDropdownActive(-1); }
        else if (e.key === 'Enter') {
            e.preventDefault();
            const active = document.querySelector('#u-file-options .combo-option.active')
                || document.querySelector('#u-file-options .combo-option');
            if (active) selectFileFromDropdown(active.dataset.id);
        } else if (e.key === 'Escape') {
            closeFileDropdown();
            document.getElementById('u-file-trigger').focus();
        }
    });
    document.getElementById('u-file-options').addEventListener('click', (e) => {
        const option = e.target.closest('.combo-option[data-id]');
        if (option) selectFileFromDropdown(option.dataset.id);
    });
    document.addEventListener('click', (e) => {
        if (!e.target.closest('.combo')) closeFileDropdown();
    });
    // position:fixed doesn't track the trigger on scroll — just close it
    // rather than repositioning on every scroll tick.
    window.addEventListener('scroll', closeFileDropdown, true);

    document.getElementById('fileForm').addEventListener('submit', handleSubmit);
    document.getElementById('btnClear').addEventListener('click', () => setTimeout(resetFormToCreateMode, 0));
    document.getElementById('f-filenumber').addEventListener('input', checkFileNumberFormat);
    document.getElementById('f-filetype').addEventListener('change', () => {
        const numField = document.getElementById('f-filenumber');
        if (!numField.value.trim()) numField.value = document.getElementById('f-filetype').value + '/';
    });

    document.getElementById('searchInput').addEventListener('input', (e) => { state.search = e.target.value; renderAll(); });
    document.getElementById('typeFilter').addEventListener('change', (e) => { state.typeFilter = e.target.value; renderAll(); });
    document.getElementById('statusFilter').addEventListener('change', (e) => { state.statusFilter = e.target.value; renderAll(); });
    document.getElementById('btnResetFilters').addEventListener('click', () => {
        state.search = ''; state.typeFilter = 'all'; state.statusFilter = 'all';
        document.getElementById('searchInput').value = '';
        document.getElementById('typeFilter').value = 'all';
        document.getElementById('statusFilter').value = 'all';
        renderAll();
    });

    document.getElementById('btnToggleSidebar').addEventListener('click', (e) => {
        document.getElementById('shell').classList.toggle('sidebar-collapsed');
    });

    document.getElementById('histClose').addEventListener('click', () => document.getElementById('modalHistory').classList.remove('active'));
    document.getElementById('modalHistory').addEventListener('click', (e) => { if (e.target.id === 'modalHistory') e.currentTarget.classList.remove('active'); });

    document.getElementById('delCancel').addEventListener('click', () => {
        state.pendingDeleteId = null;
        document.getElementById('modalDelete').classList.remove('active');
    });
    document.getElementById('delConfirm').addEventListener('click', confirmDelete);

    renderAll();
});
