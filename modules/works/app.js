/**
 * Batticaloa MC Staff Portal — Works Management Dashboard.
 * Backed by the real `staff` database via staff_backend/api/work_staff_*.php
 * and work_jobs_*.php.
 *
 * Two record types: Staff (the roster — Technical Officers, Supervisors,
 * Labours — set up once, rarely changes) and Jobs (the frequent,
 * everyday action). Assignment (assignedTO / assignedSupervisors /
 * assignedLabours) is stored server-side in work_job_assignments and
 * folded back onto each job by work_jobs_list.php, so it's read here
 * exactly as it was from localStorage.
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

const STATUSES = ['Not Started', 'Ongoing', 'Delayed', 'Completed'];
const ROLES = ['Technical Officer', 'Supervisor', 'Labour'];
const STATUS_HEX = { 'Not Started': '#8a96ab', Ongoing: '#2980b9', Delayed: '#c0392b', Completed: '#2e7d4f' };
const ROLE_HEX = { 'Technical Officer': '#1a2e5a', Supervisor: '#6c4fa1', Labour: '#c9a227' };

const state = {
    view: 'list',
    search: '',
    statusFilter: 'all',
    editingJobId: null,
    calYear: new Date().getFullYear(),
    calMonth: new Date().getMonth(),
    assigningJobId: null,
    pendingDelete: null, // { type, id }
};
const charts = {};

/* ---------------------------------------------------------------
   Server-backed cache
   --------------------------------------------------------------- */
let JOBS = [];
let WORK_STAFF = [];
async function refreshJobs() { JOBS = await apiGet('work_jobs_list.php'); }
async function refreshStaffList() { WORK_STAFF = await apiGet('work_staff_list.php'); }
function loadJobs() { return JOBS; }
function loadStaffList() { return WORK_STAFF; }

/* ---------------------------------------------------------------
   Helpers
   --------------------------------------------------------------- */
function escapeHtml(str) {
    const div = document.createElement('div');
    div.textContent = str == null ? '' : str;
    return div.innerHTML;
}
function slug(str) { return (str || '').toLowerCase().replace(/\s+/g, '-'); }
function toISO(date) { return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`; }
function todayISO() { return toISO(new Date()); }
function addDays(iso, n) {
    const [y, m, d] = iso.split('-').map(Number);
    const date = new Date(y, m - 1, d);
    date.setDate(date.getDate() + n);
    return toISO(date);
}
function formatDate(iso) {
    if (!iso) return '&mdash;';
    const [y, m, d] = iso.split('-').map(Number);
    return new Date(y, m - 1, d).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' });
}
function staffById(id) { return loadStaffList().find((s) => s.id === id); }
function staffName(id) { const s = staffById(id); return s ? s.name : 'Unknown'; }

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
   Add Staff (roster setup, rarely touched)
   --------------------------------------------------------------- */
function renderStaffList() {
    const list = loadStaffList();
    const ul = document.getElementById('staffList');
    if (!list.length) { ul.innerHTML = '<li>No staff added yet.</li>'; return; }
    ul.innerHTML = list.map((s) => `<li>
        <div class="staff-row-top"><strong>${escapeHtml(s.name)}</strong>
            <div class="staff-row-actions">
                <button type="button" data-edit-staff="${s.id}" title="Edit"><i class="fas fa-pen"></i></button>
                <button type="button" data-del-staff="${s.id}" title="Delete"><i class="fas fa-trash"></i></button>
            </div>
        </div>
        <div class="staff-row-meta"><span class="badge role-${slug(s.role)}">${s.role}</span> ${s.designation ? '&middot; ' + escapeHtml(s.designation) : ''}</div>
    </li>`).join('');
    ul.querySelectorAll('[data-edit-staff]').forEach((b) => b.addEventListener('click', () => editStaffMember(Number(b.dataset.editStaff))));
    ul.querySelectorAll('[data-del-staff]').forEach((b) => b.addEventListener('click', () => requestDelete('staff', Number(b.dataset.delStaff), 'This staff member will be removed from the roster and unassigned from any jobs.')));
}
function resetStaffForm() {
    document.getElementById('staffForm').reset();
    document.getElementById('st-id').value = '';
}
function editStaffMember(id) {
    const s = staffById(id);
    if (!s) return;
    document.getElementById('st-id').value = s.id;
    document.getElementById('st-role').value = s.role;
    document.getElementById('st-name').value = s.name;
    document.getElementById('st-designation').value = s.designation || '';
}
async function handleStaffSubmit(e) {
    e.preventDefault();
    const id = document.getElementById('st-id').value;
    const role = document.getElementById('st-role').value;
    const name = document.getElementById('st-name').value.trim();
    const designation = document.getElementById('st-designation').value.trim();
    if (!role || !name) { showToast('info', 'fas fa-circle-info', 'Enter a name and role'); return; }
    try {
        if (id) {
            await apiPost('work_staff_update.php', { id: Number(id), role, name, designation });
        } else {
            await apiPost('work_staff_create.php', { role, name, designation });
        }
        await refreshStaffList();
        showToast('success', 'fas fa-circle-check', 'Staff saved');
        resetStaffForm();
        renderStaffList();
        renderAll();
    } catch (err) {
        showToast('info', 'fas fa-circle-info', err.message || 'Could not save staff.');
    }
}

/* ---------------------------------------------------------------
   Create Job (everyday action)
   --------------------------------------------------------------- */
function resetJobFormToCreateMode() {
    document.getElementById('jobForm').reset();
    document.getElementById('jobId').value = '';
    document.getElementById('j-start').value = todayISO();
    document.getElementById('j-end').value = todayISO();
    document.getElementById('j-progress').value = 0;
    document.getElementById('progressNumLabel').textContent = '0%';
    document.getElementById('j-status').value = 'Not Started';
    state.editingJobId = null;
    document.getElementById('editBanner').classList.remove('visible');
    document.getElementById('btnSubmit').innerHTML = '<i class="fas fa-check"></i> Create Job';
}
function editJob(id) {
    const j = loadJobs().find((x) => x.id === id);
    if (!j) return;
    state.editingJobId = id;
    document.getElementById('jobId').value = j.id;
    document.getElementById('j-title').value = j.title;
    document.getElementById('j-start').value = j.startDate;
    document.getElementById('j-end').value = j.endDate;
    document.getElementById('j-labours').value = j.labourersNeeded;
    document.getElementById('j-location').value = j.location || '';
    document.getElementById('j-progress').value = j.progress;
    document.getElementById('progressNumLabel').textContent = `${j.progress}%`;
    document.getElementById('j-status').value = j.status;
    document.getElementById('editBanner').classList.add('visible');
    document.getElementById('btnSubmit').innerHTML = '<i class="fas fa-check"></i> Update Job';

    if (document.getElementById('shell').classList.contains('sidebar-collapsed')) {
        document.getElementById('shell').classList.remove('sidebar-collapsed');
    }
    document.getElementById('formSidebar').scrollIntoView({ behavior: 'smooth', block: 'start' });
}
async function handleJobSubmit(e) {
    e.preventDefault();
    const title = document.getElementById('j-title').value.trim();
    const startDate = document.getElementById('j-start').value;
    const endDate = document.getElementById('j-end').value;
    const labourersNeeded = Math.max(0, Number(document.getElementById('j-labours').value || 0));
    const location = document.getElementById('j-location').value.trim();
    const progress = Number(document.getElementById('j-progress').value);
    const status = document.getElementById('j-status').value;
    if (!title || !startDate || !endDate || !status) return;

    const payload = { title, startDate, endDate, labourersNeeded, location, progress, status };
    try {
        if (state.editingJobId) {
            await apiPost('work_jobs_update.php', { ...payload, id: state.editingJobId });
            showToast('success', 'fas fa-circle-check', 'Job updated');
        } else {
            await apiPost('work_jobs_create.php', payload);
            showToast('success', 'fas fa-circle-check', 'Job created');
        }
        await refreshJobs();
        resetJobFormToCreateMode();
        renderAll();
    } catch (err) {
        showToast('info', 'fas fa-circle-info', err.message || 'Could not save job.');
    }
}

/* ---------------------------------------------------------------
   Assign TO / Supervisors / Labours to a job
   --------------------------------------------------------------- */
function openAssignModal(jobId) {
    const job = loadJobs().find((j) => j.id === jobId);
    if (!job) return;
    state.assigningJobId = jobId;
    const staffList = loadStaffList();

    document.getElementById('assignJobTitle').textContent = job.title;
    document.getElementById('assignJobMeta').textContent = `${formatDate(job.startDate)} – ${formatDate(job.endDate)} (up to completion)`;

    const tos = staffList.filter((s) => s.role === 'Technical Officer');
    const toSel = document.getElementById('assignTO');
    toSel.innerHTML = '<option value="">— None —</option>' + tos.map((s) => `<option value="${s.id}">${escapeHtml(s.name)}${s.designation ? ' — ' + escapeHtml(s.designation) : ''}</option>`).join('');
    toSel.value = job.assignedTO || '';

    const supervisors = staffList.filter((s) => s.role === 'Supervisor');
    document.getElementById('assignSupervisors').innerHTML = supervisors.length
        ? supervisors.map((s) => `<label class="assign-check"><input type="checkbox" value="${s.id}" ${job.assignedSupervisors.includes(s.id) ? 'checked' : ''}> ${escapeHtml(s.name)}${s.designation ? ' — ' + escapeHtml(s.designation) : ''}</label>`).join('')
        : '<div class="assign-empty">No supervisors in the roster yet.</div>';

    const labours = staffList.filter((s) => s.role === 'Labour');
    document.getElementById('assignLabourCount').textContent = `(needs ${job.labourersNeeded})`;
    document.getElementById('assignLabours').innerHTML = labours.length
        ? labours.map((s) => `<label class="assign-check"><input type="checkbox" value="${s.id}" ${job.assignedLabours.includes(s.id) ? 'checked' : ''}> ${escapeHtml(s.name)}${s.designation ? ' — ' + escapeHtml(s.designation) : ''}</label>`).join('')
        : '<div class="assign-empty">No labours in the roster yet.</div>';

    document.getElementById('modalAssign').classList.add('active');
}
async function saveAssignment() {
    const jobId = state.assigningJobId;
    if (!jobId) return;

    const assignedTO = document.getElementById('assignTO').value ? Number(document.getElementById('assignTO').value) : null;
    const assignedSupervisors = [...document.querySelectorAll('#assignSupervisors input:checked')].map((cb) => Number(cb.value));
    const assignedLabours = [...document.querySelectorAll('#assignLabours input:checked')].map((cb) => Number(cb.value));

    try {
        await apiPost('work_jobs_assign.php', { jobId, assignedTO, assignedSupervisors, assignedLabours });
        await refreshJobs();
        document.getElementById('modalAssign').classList.remove('active');
        state.assigningJobId = null;
        showToast('success', 'fas fa-circle-check', 'Assignment saved');
        renderAll();
    } catch (err) {
        showToast('info', 'fas fa-circle-info', err.message || 'Could not save assignment.');
    }
}

/* ---------------------------------------------------------------
   Shared delete confirmation (jobs, staff)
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
        if (type === 'job') {
            await apiPost('work_jobs_delete.php', { id });
            if (state.editingJobId === id) resetJobFormToCreateMode();
        } else if (type === 'staff') {
            // FK ON DELETE CASCADE on work_job_assignments unassigns this
            // person from every job server-side too.
            await apiPost('work_staff_delete.php', { id });
        }
        await Promise.all([refreshJobs(), refreshStaffList()]);
        state.pendingDelete = null;
        document.getElementById('modalDelete').classList.remove('active');
        showToast('info', 'fas fa-trash', 'Deleted');
        renderStaffList();
        renderAll();
    } catch (err) {
        showToast('info', 'fas fa-circle-info', err.message || 'Could not delete record.');
    }
}

/* ---------------------------------------------------------------
   List view (table)
   --------------------------------------------------------------- */
function filteredJobs() {
    const q = state.search.trim().toLowerCase();
    return loadJobs()
        .filter((j) => state.statusFilter === 'all' || j.status === state.statusFilter)
        .filter((j) => !q || j.title.toLowerCase().includes(q) || (j.location || '').toLowerCase().includes(q))
        .sort((a, b) => (a.startDate || '').localeCompare(b.startDate || ''));
}
function renderTable(list) {
    const tbody = document.getElementById('tableBody');
    if (!list.length) {
        tbody.innerHTML = `<tr><td colspan="6" class="empty-state"><i class="fas fa-helmet-safety" style="font-size:1.4rem;display:block;margin-bottom:8px;color:var(--text-light);"></i>No jobs found.</td></tr>`;
        return;
    }
    tbody.innerHTML = list.map((j) => `
        <tr>
            <td class="title-cell"><strong>${escapeHtml(j.title)}</strong><span>${j.location ? escapeHtml(j.location) : 'No location set'}</span></td>
            <td>${formatDate(j.startDate)} &ndash; ${formatDate(j.endDate)}</td>
            <td>${j.assignedLabours.length} / ${j.labourersNeeded}</td>
            <td>
                <div class="progress-cell">
                    <div class="progress-track"><div class="progress-fill" style="width:${j.progress}%; background:${STATUS_HEX[j.status]};"></div></div>
                    <span class="progress-pct">${j.progress}%</span>
                </div>
            </td>
            <td><span class="badge status-${slug(j.status)}">${j.status}</span></td>
            <td>
                <div class="action-cell">
                    <button class="icon-btn assign" data-assign="${j.id}" title="Assign Staff"><i class="fas fa-people-group"></i></button>
                    <button class="icon-btn edit" data-edit="${j.id}" title="Edit"><i class="fas fa-pen"></i></button>
                    <button class="icon-btn del" data-del="${j.id}" title="Delete"><i class="fas fa-trash"></i></button>
                </div>
            </td>
        </tr>
    `).join('');
    tbody.querySelectorAll('[data-assign]').forEach((b) => b.addEventListener('click', () => openAssignModal(Number(b.dataset.assign))));
    tbody.querySelectorAll('[data-edit]').forEach((b) => b.addEventListener('click', () => editJob(Number(b.dataset.edit))));
    tbody.querySelectorAll('[data-del]').forEach((b) => b.addEventListener('click', () => requestDelete('job', Number(b.dataset.del), 'This job and its staff assignments will be permanently removed.')));
}

/* ---------------------------------------------------------------
   Calendar view — job chips span every day between start and end
   --------------------------------------------------------------- */
function renderCalendar() {
    const { calYear, calMonth } = state;
    document.getElementById('calTitle').textContent = new Date(calYear, calMonth, 1).toLocaleDateString('en-GB', { month: 'long', year: 'numeric' });

    const jobs = loadJobs();
    const firstOfMonth = new Date(calYear, calMonth, 1);
    const gridStart = new Date(calYear, calMonth, 1 - firstOfMonth.getDay());
    const today = todayISO();
    const dowNames = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

    let html = dowNames.map((d) => `<div class="cal-dow">${d}</div>`).join('');
    for (let i = 0; i < 42; i++) {
        const cellDate = new Date(gridStart.getFullYear(), gridStart.getMonth(), gridStart.getDate() + i);
        const iso = toISO(cellDate);
        const outside = cellDate.getMonth() !== calMonth;
        const dayJobs = jobs.filter((j) => j.startDate <= iso && iso <= j.endDate);
        const shown = dayJobs.slice(0, 3);
        const extra = dayJobs.length - shown.length;

        html += `
            <div class="cal-cell ${outside ? 'outside' : ''} ${iso === today ? 'is-today' : ''}">
                <div class="cal-daynum">${cellDate.getDate()}</div>
                ${shown.map((j) => `<div class="cal-chip status-${slug(j.status)}" data-edit="${j.id}" title="${escapeHtml(j.title)}">${escapeHtml(j.title)}</div>`).join('')}
                ${extra > 0 ? `<div class="cal-more">+${extra} more</div>` : ''}
            </div>
        `;
    }
    const grid = document.getElementById('calGrid');
    grid.innerHTML = html;
    grid.querySelectorAll('[data-edit]').forEach((chip) => chip.addEventListener('click', () => editJob(Number(chip.dataset.edit))));
}
function setView(view) {
    state.view = view;
    document.getElementById('listView').style.display = view === 'list' ? 'block' : 'none';
    document.getElementById('calendarView').style.display = view === 'calendar' ? 'block' : 'none';
    document.getElementById('btnViewList').classList.toggle('active', view === 'list');
    document.getElementById('btnViewCalendar').classList.toggle('active', view === 'calendar');
    if (view === 'calendar') renderCalendar();
}

/* ---------------------------------------------------------------
   3-Day Jobs TV View
   --------------------------------------------------------------- */
function renderTvView() {
    const jobs = loadJobs();
    const today = todayISO();
    const days = [0, 1, 2].map((n) => addDays(today, n));
    const dayLabels = days.map((d, i) => i === 0 ? `Today — ${formatDate(d)}` : i === 1 ? `Tomorrow — ${formatDate(d)}` : formatDate(d));

    const wrap = document.getElementById('tvBody');
    wrap.innerHTML = days.map((dayIso, i) => {
        const dayJobs = jobs.filter((j) => j.startDate <= dayIso && dayIso <= j.endDate);
        const cards = dayJobs.length ? dayJobs.map((j) => `
            <div class="tv-card">
                <div class="tv-title">${escapeHtml(j.title)}</div>
                <div class="tv-meta">
                    ${j.location ? `<span><i class="fas fa-location-dot"></i> ${escapeHtml(j.location)}</span>` : ''}
                    <span><i class="fas fa-users"></i> ${j.assignedLabours.length}/${j.labourersNeeded} labours</span>
                </div>
                <div class="tv-progress-track"><div class="tv-progress-fill" style="width:${j.progress}%; background:${STATUS_HEX[j.status]};"></div></div>
                <div class="tv-staff-line"><i class="fas fa-user-tie"></i> TO: ${j.assignedTO ? escapeHtml(staffName(j.assignedTO)) : 'Not assigned'}</div>
                <div class="tv-staff-line"><i class="fas fa-user-shield"></i> Supervisors: ${j.assignedSupervisors.length ? j.assignedSupervisors.map((id) => escapeHtml(staffName(id))).join(', ') : 'Not assigned'}</div>
                <div class="tv-staff-line"><i class="fas fa-flag"></i> ${j.progress}% &middot; ${j.status}</div>
            </div>
        `).join('') : '<div class="tv-empty">No jobs scheduled.</div>';
        return `<div class="tv-day-block"><div class="tv-day-title">${dayLabels[i]}</div><div class="tv-grid">${cards}</div></div>`;
    }).join('');
}
function openTvMode() {
    document.getElementById('tvMode').classList.add('active');
    renderTvView();
}
function closeTvMode() {
    document.getElementById('tvMode').classList.remove('active');
}
function toggleFullscreen() {
    if (!document.fullscreenElement) document.documentElement.requestFullscreen().catch(() => {});
    else document.exitFullscreen();
}

/* ---------------------------------------------------------------
   KPIs
   --------------------------------------------------------------- */
function renderKpis(jobs, staffList) {
    document.getElementById('kpiTotal').textContent = jobs.length;
    document.getElementById('kpiOngoing').textContent = jobs.filter((j) => j.status === 'Ongoing').length;
    document.getElementById('kpiStaff').textContent = staffList.length;
    document.getElementById('kpiDelayed').textContent = jobs.filter((j) => j.status === 'Delayed').length;
}

/* ---------------------------------------------------------------
   Charts
   --------------------------------------------------------------- */
function destroyChart(key) { if (charts[key]) { charts[key].destroy(); delete charts[key]; } }

function renderCharts(jobs, staffList) {
    if (typeof Chart === 'undefined') return; // CDN blocked/offline — rest of the dashboard still works

    const statusData = STATUSES.map((s) => jobs.filter((j) => j.status === s).length);
    destroyChart('status');
    charts.status = new Chart(document.getElementById('statusChart'), {
        type: 'doughnut',
        data: { labels: STATUSES, datasets: [{ data: statusData, backgroundColor: STATUSES.map((s) => STATUS_HEX[s]), borderWidth: 2, borderColor: '#fff' }] },
        options: { responsive: true, maintainAspectRatio: false, cutout: '58%', plugins: { legend: { position: 'bottom', labels: { usePointStyle: true, boxWidth: 8, font: { size: 10 } } } } },
    });

    const roleData = ROLES.map((r) => staffList.filter((s) => s.role === r).length);
    destroyChart('role');
    charts.role = new Chart(document.getElementById('roleChart'), {
        type: 'doughnut',
        data: { labels: ROLES, datasets: [{ data: roleData, backgroundColor: ROLES.map((r) => ROLE_HEX[r]), borderWidth: 2, borderColor: '#fff' }] },
        options: { responsive: true, maintainAspectRatio: false, cutout: '58%', plugins: { legend: { position: 'bottom', labels: { usePointStyle: true, boxWidth: 8, font: { size: 10 } } } } },
    });

    const top = [...jobs].sort((a, b) => b.progress - a.progress).slice(0, 10);
    destroyChart('progress');
    charts.progress = new Chart(document.getElementById('progressChart'), {
        type: 'bar',
        data: {
            labels: top.map((j) => j.title.length > 20 ? j.title.slice(0, 20) + '…' : j.title),
            datasets: [{ data: top.map((j) => j.progress), backgroundColor: top.map((j) => STATUS_HEX[j.status]), borderRadius: 4, maxBarThickness: 16 }],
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
    const list = filteredJobs();
    const header = ['Title', 'Start Date', 'Completion Date', 'Location', 'Labours Needed', 'Labours Assigned', 'Technical Officer', 'Supervisors', 'Progress (%)', 'Status'];
    const rows = list.map((j) => [
        j.title, j.startDate, j.endDate, j.location || '', j.labourersNeeded, j.assignedLabours.length,
        j.assignedTO ? staffName(j.assignedTO) : '', j.assignedSupervisors.map((id) => staffName(id)).join('; '),
        j.progress, j.status,
    ]);
    const csv = [header, ...rows].map((row) => row.map((cell) => `"${String(cell).replace(/"/g, '""')}"`).join(',')).join('\r\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `bmc-works-jobs-${todayISO()}.csv`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
    showToast('success', 'fas fa-download', 'Jobs exported to CSV');
}

/* ---------------------------------------------------------------
   Master render
   --------------------------------------------------------------- */
function renderAll() {
    const jobs = loadJobs();
    const staffList = loadStaffList();
    const list = filteredJobs();
    document.getElementById('recordsMeta').textContent = `${list.length} of ${jobs.length} job${jobs.length === 1 ? '' : 's'}`;
    renderKpis(jobs, staffList);
    renderTable(list);
    renderCharts(jobs, staffList);
    if (state.view === 'calendar') renderCalendar();
    if (document.getElementById('tvMode').classList.contains('active')) renderTvView();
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

    resetJobFormToCreateMode();

    document.getElementById('jobForm').addEventListener('submit', handleJobSubmit);
    document.getElementById('btnClear').addEventListener('click', () => setTimeout(resetJobFormToCreateMode, 0));
    document.getElementById('j-progress').addEventListener('input', (e) => {
        document.getElementById('progressNumLabel').textContent = `${e.target.value}%`;
    });

    document.getElementById('staffForm').addEventListener('submit', handleStaffSubmit);
    document.getElementById('btnClearStaff').addEventListener('click', resetStaffForm);

    document.getElementById('searchInput').addEventListener('input', (e) => { state.search = e.target.value; renderAll(); });
    document.getElementById('statusFilter').addEventListener('change', (e) => { state.statusFilter = e.target.value; renderAll(); });
    document.getElementById('btnViewList').addEventListener('click', () => setView('list'));
    document.getElementById('btnViewCalendar').addEventListener('click', () => setView('calendar'));
    document.getElementById('btnExport').addEventListener('click', exportCSV);
    document.getElementById('btnResetFilters').addEventListener('click', () => {
        state.search = ''; state.statusFilter = 'all';
        document.getElementById('searchInput').value = '';
        document.getElementById('statusFilter').value = 'all';
        renderAll();
    });

    document.getElementById('calPrev').addEventListener('click', () => {
        state.calMonth--;
        if (state.calMonth < 0) { state.calMonth = 11; state.calYear--; }
        renderCalendar();
    });
    document.getElementById('calNext').addEventListener('click', () => {
        state.calMonth++;
        if (state.calMonth > 11) { state.calMonth = 0; state.calYear++; }
        renderCalendar();
    });
    document.getElementById('calToday').addEventListener('click', () => {
        const now = new Date();
        state.calYear = now.getFullYear();
        state.calMonth = now.getMonth();
        renderCalendar();
    });

    document.getElementById('btnTvView').addEventListener('click', openTvMode);
    document.getElementById('tvExit').addEventListener('click', closeTvMode);
    document.getElementById('tvFullscreen').addEventListener('click', toggleFullscreen);

    document.getElementById('assignClose').addEventListener('click', () => document.getElementById('modalAssign').classList.remove('active'));
    document.getElementById('assignCancel').addEventListener('click', () => document.getElementById('modalAssign').classList.remove('active'));
    document.getElementById('assignSave').addEventListener('click', saveAssignment);

    document.getElementById('btnToggleSidebar').addEventListener('click', () => {
        document.getElementById('shell').classList.toggle('sidebar-collapsed');
    });

    document.getElementById('delCancel').addEventListener('click', () => {
        state.pendingDelete = null;
        document.getElementById('modalDelete').classList.remove('active');
    });
    document.getElementById('delConfirm').addEventListener('click', confirmDelete);

    try {
        await Promise.all([refreshJobs(), refreshStaffList()]);
    } catch (err) {
        showToast('info', 'fas fa-circle-info', err.message || 'Could not load works data from the server.');
    }
    renderStaffList();
    renderAll();
});
