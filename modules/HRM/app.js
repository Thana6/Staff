/**
 * Batticaloa MC Staff Portal — Staff Management (HRM) Dashboard.
 * Backed by the real `staff` database via staff_backend/api/hrm_*.php.
 *
 * Two record types, matching how an HR establishment actually works:
 *  - Cadre List (hrm_cadres): the approved/sanctioned posts —
 *    Post, Class, Approved Cadre count. Set up once, rarely changes.
 *  - Staff (hrm_staff): actual employees assigned under a cadre
 *    post — the frequent, everyday action (new hires, status changes).
 *
 * Only staff with status "Active" count against a post's approved
 * cadre for vacancy math — someone who retired/resigned/was
 * transferred frees the position back up.
 *
 * Complaint Management reads this same API (staffId) for its "Assign To"
 * dropdown, so HRM stays the single source of truth for who's on the
 * establishment.
 */

const API_BASE = '../../../staff_backend/api/';

const STATUSES = ['Active', 'Retired', 'Resigned', 'Interdicted', 'Transferred'];
const STATUS_HEX = { Active: '#2e7d4f', Retired: '#8a96ab', Resigned: '#e67e22', Interdicted: '#c0392b', Transferred: '#2980b9' };
const CLASS_PALETTE = ['#1a2e5a', '#c9a227', '#2980b9', '#6c4fa1', '#e67e22', '#2e7d4f', '#c0392b', '#243d7a', '#e8bf45'];

const state = {
    search: '',
    cadreFilter: 'all',
    statusFilter: 'all',
    editingStaffId: null,
    pendingDelete: null, // { type, id }
};
const charts = {};

// ── API helpers (see dashboard/modules/complaint/app.js for the pattern) ───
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
// Used only by handleStaffSubmit() (photo upload needs multipart/form-data,
// not JSON) — no Content-Type header here so the browser sets the correct
// "multipart/form-data; boundary=..." one itself.
function apiPostForm(path, formData) {
    return apiRequest(path, { method: 'POST', body: formData });
}

// hrm_staff.photo is a path relative to staff_backend/ (written by
// save_uploaded_file()) — this is the same directory apiRequest() posts to
// via API_BASE, so reuse it rather than hardcoding another '../../../'.
function photoUrl(path) { return path ? API_BASE + '../' + path : null; }

/* ---------------------------------------------------------------
   Server-backed cache
   --------------------------------------------------------------- */
let CADRES = [];
let STAFF = [];
async function refreshHrm() {
    [CADRES, STAFF] = await Promise.all([apiGet('hrm_cadres_list.php'), apiGet('hrm_staff_list.php')]);
}
function loadCadres() { return CADRES; }
function loadStaff() { return STAFF; }

/* ---------------------------------------------------------------
   Helpers
   --------------------------------------------------------------- */
function escapeHtml(str) {
    const div = document.createElement('div');
    div.textContent = str == null ? '' : str;
    return div.innerHTML;
}
function slug(str) { return (str || '').toLowerCase(); }
function formatDate(iso) {
    if (!iso) return '&mdash;';
    const [y, m, d] = iso.split('-').map(Number);
    return new Date(y, m - 1, d).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' });
}
function filledCount(cadreId, staffList) {
    return staffList.filter((s) => s.cadreId === cadreId && s.status === 'Active').length;
}
function cadreLabel(c, staffList) {
    const filled = filledCount(c.id, staffList);
    return `${c.post}${c.class ? ' — ' + c.class : ''} (${filled}/${c.approvedCount})`;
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
   Cadre List (setup, rarely touched)
   --------------------------------------------------------------- */
function renderCadreList() {
    const cadres = loadCadres();
    const staffList = loadStaff();
    const ul = document.getElementById('cadreList');
    if (!cadres.length) {
        ul.innerHTML = '<li>No cadre posts yet. Add one above.</li>';
        return;
    }
    ul.innerHTML = cadres.map((c) => {
        const filled = filledCount(c.id, staffList);
        const vacant = c.approvedCount - filled;
        const metaClass = vacant > 0 ? 'vac' : vacant < 0 ? 'over' : '';
        const metaText = vacant > 0 ? `${vacant} vacant` : vacant < 0 ? `${-vacant} over establishment` : 'fully staffed';
        return `<li>
            <div class="cadre-row-top"><strong>${escapeHtml(c.post)}${c.class ? ' — ' + escapeHtml(c.class) : ''}</strong>
                <div class="cadre-row-actions">
                    <button type="button" data-edit-cadre="${c.id}" title="Edit"><i class="fas fa-pen"></i></button>
                    <button type="button" data-del-cadre="${c.id}" title="Delete"><i class="fas fa-trash"></i></button>
                </div>
            </div>
            <div class="cadre-row-meta">Approved: ${c.approvedCount} &middot; Filled: ${filled} &middot; <span class="${metaClass}">${metaText}</span></div>
        </li>`;
    }).join('');
    ul.querySelectorAll('[data-edit-cadre]').forEach((b) => b.addEventListener('click', () => editCadre(Number(b.dataset.editCadre))));
    ul.querySelectorAll('[data-del-cadre]').forEach((b) => b.addEventListener('click', () => requestDelete('cadre', Number(b.dataset.delCadre), 'This cadre post and every staff record under it will be permanently removed.')));
}
function resetCadreForm() {
    document.getElementById('cadreForm').reset();
    document.getElementById('c-id').value = '';
}
function editCadre(id) {
    const c = loadCadres().find((x) => x.id === id);
    if (!c) return;
    document.getElementById('c-id').value = c.id;
    document.getElementById('c-post').value = c.post;
    document.getElementById('c-class').value = c.class || '';
    document.getElementById('c-approved').value = c.approvedCount;
}
async function handleCadreSubmit(e) {
    e.preventDefault();
    const id = document.getElementById('c-id').value;
    const post = document.getElementById('c-post').value.trim();
    const cls = document.getElementById('c-class').value.trim();
    const approvedCount = Math.max(0, Number(document.getElementById('c-approved').value || 0));
    if (!post) { showToast('info', 'fas fa-circle-info', 'Enter a post name'); return; }

    try {
        if (id) {
            await apiPost('hrm_cadres_update.php', { id: Number(id), post, class: cls, approvedCount });
        } else {
            await apiPost('hrm_cadres_create.php', { post, class: cls, approvedCount });
        }
        await refreshHrm();
        showToast('success', 'fas fa-circle-check', 'Cadre post saved');
        resetCadreForm();
        renderCadreList();
        populateCadreSelects();
        renderAll();
    } catch (err) {
        showToast('info', 'fas fa-circle-info', err.message || 'Could not save cadre post.');
    }
}

/* ---------------------------------------------------------------
   Add Staff Details (everyday action)
   --------------------------------------------------------------- */
function populateCadreSelects() {
    const cadres = loadCadres();
    const staffList = loadStaff();

    const staffSel = document.getElementById('s-cadre');
    const prevStaff = staffSel.value;
    const hint = document.getElementById('noCadreHint');
    if (!cadres.length) {
        staffSel.innerHTML = '';
        staffSel.disabled = true;
        hint.style.display = 'block';
        document.getElementById('btnSubmit').disabled = true;
    } else {
        hint.style.display = 'none';
        staffSel.disabled = false;
        document.getElementById('btnSubmit').disabled = false;
        staffSel.innerHTML = cadres.map((c) => `<option value="${c.id}">${escapeHtml(cadreLabel(c, staffList))}</option>`).join('');
        if (cadres.some((c) => String(c.id) === prevStaff)) staffSel.value = prevStaff;
    }

    const filterSel = document.getElementById('cadreFilter');
    const prevFilter = filterSel.value || 'all';
    filterSel.innerHTML = '<option value="all">All Posts</option>' + cadres.map((c) => `<option value="${c.id}">${escapeHtml(c.post)}${c.class ? ' — ' + escapeHtml(c.class) : ''}</option>`).join('');
    filterSel.value = (prevFilter === 'all' || cadres.some((c) => String(c.id) === prevFilter)) ? prevFilter : 'all';
}

function setPhotoPreview(url) {
    const img = document.getElementById('s-photoPreview');
    const placeholder = document.getElementById('s-photoPlaceholder');
    if (url) {
        img.src = url;
        img.classList.add('visible');
        placeholder.classList.add('hidden');
    } else {
        img.classList.remove('visible');
        img.removeAttribute('src');
        placeholder.classList.remove('hidden');
    }
}

function resetStaffFormToCreateMode() {
    document.getElementById('staffForm').reset();
    document.getElementById('staffId').value = '';
    document.getElementById('s-status').value = 'Active';
    state.editingStaffId = null;
    document.getElementById('editBanner').classList.remove('visible');
    document.getElementById('btnSubmit').innerHTML = '<i class="fas fa-check"></i> Add Staff';
    setPhotoPreview(null);
}

function editStaff(id) {
    const s = loadStaff().find((x) => x.id === id);
    if (!s) return;
    state.editingStaffId = id;
    document.getElementById('staffId').value = s.id;
    document.getElementById('s-cadre').value = s.cadreId;
    document.getElementById('s-name').value = s.name;
    document.getElementById('s-dob').value = s.dob;
    document.getElementById('s-nic').value = s.nic;
    document.getElementById('s-appt').value = s.firstAppointmentDate;
    document.getElementById('s-contact').value = s.contactNumber || '';
    document.getElementById('s-address').value = s.address || '';
    document.getElementById('s-status').value = s.status;
    document.getElementById('s-photo').value = '';
    setPhotoPreview(photoUrl(s.photo));
    document.getElementById('editBanner').classList.add('visible');
    document.getElementById('btnSubmit').innerHTML = '<i class="fas fa-check"></i> Update Staff';

    if (document.getElementById('shell').classList.contains('sidebar-collapsed')) {
        document.getElementById('shell').classList.remove('sidebar-collapsed');
    }
    document.getElementById('formSidebar').scrollIntoView({ behavior: 'smooth', block: 'start' });
}

async function handleStaffSubmit(e) {
    e.preventDefault();
    const cadreId = Number(document.getElementById('s-cadre').value);
    const name = document.getElementById('s-name').value.trim();
    const dob = document.getElementById('s-dob').value;
    const nic = document.getElementById('s-nic').value.trim();
    const firstAppointmentDate = document.getElementById('s-appt').value;
    const contactNumber = document.getElementById('s-contact').value.trim();
    const address = document.getElementById('s-address').value.trim();
    const status = document.getElementById('s-status').value;
    if (!cadreId || !name || !dob || !nic || !firstAppointmentDate || !status) return;

    // FormData, not JSON — a photo file can only travel as multipart/form-data.
    // Text fields still arrive server-side via $_POST (input() already falls
    // back to that after the JSON body), so hrm_staff_create.php/update.php
    // don't need to special-case this.
    const formData = new FormData();
    formData.append('cadreId', cadreId);
    formData.append('name', name);
    formData.append('dob', dob);
    formData.append('nic', nic);
    formData.append('firstAppointmentDate', firstAppointmentDate);
    formData.append('contactNumber', contactNumber);
    formData.append('address', address);
    formData.append('status', status);
    const photoFile = document.getElementById('s-photo').files[0];
    if (photoFile) formData.append('photo', photoFile);

    try {
        if (state.editingStaffId) {
            formData.append('id', state.editingStaffId);
            await apiPostForm('hrm_staff_update.php', formData);
            showToast('success', 'fas fa-circle-check', 'Staff record updated');
        } else {
            await apiPostForm('hrm_staff_create.php', formData);
            showToast('success', 'fas fa-circle-check', 'Staff added');
        }
        await refreshHrm();
        resetStaffFormToCreateMode();
        renderAll();
    } catch (err) {
        showToast('info', 'fas fa-circle-info', err.message || 'Could not save staff record.');
    }
}

function viewStaff(id) {
    const s = loadStaff().find((x) => x.id === id);
    if (!s) return;
    const c = loadCadres().find((c) => c.id === s.cadreId);
    const photo = photoUrl(s.photo);
    document.getElementById('viewDetailGrid').innerHTML = `
        ${photo ? `<div class="detail-label">Photo</div><div class="detail-value"><img class="view-photo" src="${photo}" alt="${escapeHtml(s.name)}"></div>` : ''}
        <div class="detail-label">Name</div><div class="detail-value">${escapeHtml(s.name)}</div>
        <div class="detail-label">Post / Class</div><div class="detail-value">${c ? escapeHtml(c.post) + (c.class ? ' — ' + escapeHtml(c.class) : '') : 'Unknown'}</div>
        <div class="detail-label">NIC No.</div><div class="detail-value">${escapeHtml(s.nic)}</div>
        <div class="detail-label">Date of Birth</div><div class="detail-value">${formatDate(s.dob)}</div>
        <div class="detail-label">First Appointment</div><div class="detail-value">${formatDate(s.firstAppointmentDate)}</div>
        <div class="detail-label">Contact Number</div><div class="detail-value">${escapeHtml(s.contactNumber) || '&mdash;'}</div>
        <div class="detail-label">Address</div><div class="detail-value">${escapeHtml(s.address) || '&mdash;'}</div>
        <div class="detail-label">Status</div><div class="detail-value"><span class="badge st-${slug(s.status)}">${s.status}</span></div>
    `;
    document.getElementById('modalView').classList.add('active');
}

/* ---------------------------------------------------------------
   Shared delete confirmation (staff, cadre)
   --------------------------------------------------------------- */
function requestDelete(type, id, msg) {
    state.pendingDelete = { type, id };
    document.getElementById('deleteMessage').textContent = msg || 'This record will be permanently removed.';
    document.getElementById('modalDelete').classList.add('active');
}
async function confirmDelete() {
    const pending = state.pendingDelete;
    if (!pending) return;
    const { type, id } = pending;
    try {
        if (type === 'staff') {
            await apiPost('hrm_staff_delete.php', { id });
            if (state.editingStaffId === id) resetStaffFormToCreateMode();
        } else if (type === 'cadre') {
            await apiPost('hrm_cadres_delete.php', { id }); // ON DELETE CASCADE removes staff under it too
        }
        await refreshHrm();
        state.pendingDelete = null;
        document.getElementById('modalDelete').classList.remove('active');
        showToast('info', 'fas fa-trash', 'Deleted');
        renderCadreList();
        populateCadreSelects();
        renderAll();
    } catch (err) {
        showToast('info', 'fas fa-circle-info', err.message || 'Could not delete record.');
    }
}

/* ---------------------------------------------------------------
   Table
   --------------------------------------------------------------- */
function enrichedStaff() {
    const cadres = loadCadres();
    return loadStaff().map((s) => {
        const c = cadres.find((c) => c.id === s.cadreId);
        return { ...s, postName: c ? c.post : 'Unknown Post', className: c ? (c.class || '') : '' };
    });
}
function filteredStaff() {
    const q = state.search.trim().toLowerCase();
    return enrichedStaff()
        .filter((s) => state.cadreFilter === 'all' || String(s.cadreId) === state.cadreFilter)
        .filter((s) => state.statusFilter === 'all' || s.status === state.statusFilter)
        .filter((s) => !q || s.name.toLowerCase().includes(q) || (s.nic || '').toLowerCase().includes(q))
        .sort((a, b) => {
            // Sheet order (the establishment register's own row order) when
            // both have it; staff added directly through this form (no
            // sheetNo) sort after every sheet-sourced record, by name.
            if (a.sheetNo != null && b.sheetNo != null) return a.sheetNo - b.sheetNo;
            if (a.sheetNo != null) return -1;
            if (b.sheetNo != null) return 1;
            return a.name.localeCompare(b.name);
        });
}
function renderTable(list) {
    const tbody = document.getElementById('tableBody');
    if (!list.length) {
        tbody.innerHTML = `<tr><td colspan="6" class="empty-state"><i class="fas fa-users" style="font-size:1.4rem;display:block;margin-bottom:8px;color:var(--text-light);"></i>No staff records found.</td></tr>`;
        return;
    }
    tbody.innerHTML = list.map((s) => {
        const photo = photoUrl(s.photo);
        const avatar = photo
            ? `<img class="avatar-thumb" src="${photo}" alt="">`
            : `<div class="avatar-placeholder"><i class="fas fa-user"></i></div>`;
        return `
        <tr>
            <td class="name-cell"><div class="name-with-photo">${avatar}<div><strong>${escapeHtml(s.name)}</strong><span>${escapeHtml(s.postName)}${s.className ? ' — ' + escapeHtml(s.className) : ''}</span></div></div></td>
            <td>${escapeHtml(s.nic)}</td>
            <td>${formatDate(s.dob)}</td>
            <td>${formatDate(s.firstAppointmentDate)}</td>
            <td><span class="badge st-${slug(s.status)}">${s.status}</span></td>
            <td>
                <div class="action-cell">
                    <button class="icon-btn view" data-view="${s.id}" title="View"><i class="fas fa-eye"></i></button>
                    <button class="icon-btn edit" data-edit="${s.id}" title="Edit"><i class="fas fa-pen"></i></button>
                    <button class="icon-btn del" data-del="${s.id}" title="Delete"><i class="fas fa-trash"></i></button>
                </div>
            </td>
        </tr>
    `;
    }).join('');
    tbody.querySelectorAll('[data-view]').forEach((b) => b.addEventListener('click', () => viewStaff(Number(b.dataset.view))));
    tbody.querySelectorAll('[data-edit]').forEach((b) => b.addEventListener('click', () => editStaff(Number(b.dataset.edit))));
    tbody.querySelectorAll('[data-del]').forEach((b) => b.addEventListener('click', () => requestDelete('staff', Number(b.dataset.del), 'This staff record will be permanently removed.')));
}

/* ---------------------------------------------------------------
   KPIs
   --------------------------------------------------------------- */
function renderKpis(cadres, staffList) {
    const approved = cadres.reduce((s, c) => s + c.approvedCount, 0);
    const active = staffList.filter((s) => s.status === 'Active').length;
    const vacant = cadres.reduce((s, c) => s + Math.max(0, c.approvedCount - filledCount(c.id, staffList)), 0);
    document.getElementById('kpiApproved').textContent = approved;
    document.getElementById('kpiActive').textContent = active;
    document.getElementById('kpiVacant').textContent = vacant;
    document.getElementById('kpiPosts').textContent = cadres.length;
}

/* ---------------------------------------------------------------
   Charts
   --------------------------------------------------------------- */
function destroyChart(key) { if (charts[key]) { charts[key].destroy(); delete charts[key]; } }

function renderCharts(cadres, staffList) {
    if (typeof Chart === 'undefined') return; // CDN blocked/offline — rest of the dashboard still works

    // Approved vs Filled by post
    const labels = cadres.map((c) => c.post.length > 16 ? c.post.slice(0, 16) + '…' : c.post);
    const approvedData = cadres.map((c) => c.approvedCount);
    const filledData = cadres.map((c) => filledCount(c.id, staffList));
    destroyChart('cadre');
    charts.cadre = new Chart(document.getElementById('cadreChart'), {
        type: 'bar',
        data: {
            labels,
            datasets: [
                { label: 'Approved', data: approvedData, backgroundColor: '#c9a227', borderRadius: 4, maxBarThickness: 22 },
                { label: 'Filled', data: filledData, backgroundColor: '#1a2e5a', borderRadius: 4, maxBarThickness: 22 },
            ],
        },
        options: {
            responsive: true, maintainAspectRatio: false,
            plugins: { legend: { position: 'bottom', labels: { usePointStyle: true, boxWidth: 8, font: { size: 10 } } } },
            scales: { x: { grid: { display: false }, ticks: { font: { size: 9 } } }, y: { beginAtZero: true, ticks: { stepSize: 1, font: { size: 10 } }, grid: { color: '#eef1f6' } } },
        },
    });

    // Staff by status
    const statusData = STATUSES.map((st) => staffList.filter((s) => s.status === st).length);
    destroyChart('status');
    charts.status = new Chart(document.getElementById('statusChart'), {
        type: 'doughnut',
        data: { labels: STATUSES, datasets: [{ data: statusData, backgroundColor: STATUSES.map((st) => STATUS_HEX[st]), borderWidth: 2, borderColor: '#fff' }] },
        options: { responsive: true, maintainAspectRatio: false, cutout: '58%', plugins: { legend: { position: 'bottom', labels: { usePointStyle: true, boxWidth: 8, font: { size: 9 } } } } },
    });

    // Active staff by class
    const classMap = {};
    staffList.filter((s) => s.status === 'Active').forEach((s) => {
        const c = cadres.find((c) => c.id === s.cadreId);
        const cls = (c && c.class) ? c.class : 'Unclassified';
        classMap[cls] = (classMap[cls] || 0) + 1;
    });
    const classLabels = Object.keys(classMap);
    destroyChart('class');
    charts.class = new Chart(document.getElementById('classChart'), {
        type: 'doughnut',
        data: { labels: classLabels, datasets: [{ data: classLabels.map((c) => classMap[c]), backgroundColor: classLabels.map((_, i) => CLASS_PALETTE[i % CLASS_PALETTE.length]), borderWidth: 2, borderColor: '#fff' }] },
        options: { responsive: true, maintainAspectRatio: false, cutout: '58%', plugins: { legend: { position: 'bottom', labels: { usePointStyle: true, boxWidth: 8, font: { size: 9 } } } } },
    });
}

/* ---------------------------------------------------------------
   Export
   --------------------------------------------------------------- */
function exportCSV() {
    const list = filteredStaff();
    const header = ['Name', 'Post', 'Class', 'NIC No.', 'Date of Birth', 'First Appointment', 'Contact', 'Address', 'Status'];
    const rows = list.map((s) => [s.name, s.postName, s.className, s.nic || '', s.dob || '', s.firstAppointmentDate || '', s.contactNumber || '', s.address || '', s.status]);
    const csv = [header, ...rows].map((row) => row.map((cell) => `"${String(cell).replace(/"/g, '""')}"`).join(',')).join('\r\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `bmc-hrm-staff-${new Date().toISOString().slice(0, 10)}.csv`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
    showToast('success', 'fas fa-download', 'Staff records exported to CSV');
}

/* ---------------------------------------------------------------
   Master render
   --------------------------------------------------------------- */
function renderAll() {
    const cadres = loadCadres();
    const staffList = loadStaff();
    const list = filteredStaff();
    document.getElementById('recordsMeta').textContent = `${list.length} of ${staffList.length} staff record${staffList.length === 1 ? '' : 's'}`;
    renderKpis(cadres, staffList);
    renderTable(list);
    renderCharts(cadres, staffList);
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

    resetStaffFormToCreateMode();

    try {
        await refreshHrm();
    } catch (err) {
        showToast('info', 'fas fa-circle-info', err.message || 'Could not load HRM data from the server.');
    }
    populateCadreSelects();
    renderCadreList();

    document.getElementById('staffForm').addEventListener('submit', handleStaffSubmit);
    document.getElementById('btnClear').addEventListener('click', () => setTimeout(resetStaffFormToCreateMode, 0));
    document.getElementById('s-photo').addEventListener('change', (e) => {
        const file = e.target.files[0];
        setPhotoPreview(file ? URL.createObjectURL(file) : photoUrl((loadStaff().find((x) => x.id === state.editingStaffId) || {}).photo));
    });

    document.getElementById('cadreForm').addEventListener('submit', handleCadreSubmit);
    document.getElementById('btnClearCadre').addEventListener('click', resetCadreForm);

    document.getElementById('searchInput').addEventListener('input', (e) => { state.search = e.target.value; renderAll(); });
    document.getElementById('cadreFilter').addEventListener('change', (e) => { state.cadreFilter = e.target.value; renderAll(); });
    document.getElementById('statusFilter').addEventListener('change', (e) => { state.statusFilter = e.target.value; renderAll(); });
    document.getElementById('btnExport').addEventListener('click', exportCSV);
    document.getElementById('btnResetFilters').addEventListener('click', () => {
        state.search = ''; state.cadreFilter = 'all'; state.statusFilter = 'all';
        document.getElementById('searchInput').value = '';
        document.getElementById('cadreFilter').value = 'all';
        document.getElementById('statusFilter').value = 'all';
        renderAll();
    });

    document.getElementById('btnToggleSidebar').addEventListener('click', () => {
        document.getElementById('shell').classList.toggle('sidebar-collapsed');
    });

    document.getElementById('viewClose').addEventListener('click', () => document.getElementById('modalView').classList.remove('active'));
    document.getElementById('modalView').addEventListener('click', (e) => { if (e.target.id === 'modalView') e.currentTarget.classList.remove('active'); });

    document.getElementById('delCancel').addEventListener('click', () => {
        state.pendingDelete = null;
        document.getElementById('modalDelete').classList.remove('active');
    });
    document.getElementById('delConfirm').addEventListener('click', confirmDelete);

    renderAll();
});
