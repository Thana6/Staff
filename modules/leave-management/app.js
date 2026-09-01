/**
 * Batticaloa MC Staff Portal — Leave Management (Admin branch).
 * Backed by the real `staff` database via staff_backend/api/leave_records_*.php.
 *
 * Staff come from the HRM module's own API (hrm_staff_list.php /
 * hrm_cadres_list.php) — this page only READS that data, it never writes
 * to it, so Staff Management (HRM) stays the single source of truth for
 * who's on the establishment. Leave marks are this module's own record:
 * one entry per staff member per date, type Full / Half / Off.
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
    selectedStaffId: null,
    calYear: new Date().getFullYear(),
    calMonth: new Date().getMonth(), // 0-11
    dirSearch: '',
    dirPostFilter: 'all',
    reportSearch: '',
    reportPostFilter: 'all',
    reportMode: 'month', // 'month' | 'year'
    reportMonth: monthKey(new Date()),
    reportYear: new Date().getFullYear(),
    sortField: 'name',
    sortDir: 'asc',
    pendingMark: null, // { staffId, date }
    pendingMarkType: null,
};

/* ---------------------------------------------------------------
   Server-backed cache
   --------------------------------------------------------------- */
let HRM_STAFF = [], HRM_CADRES = [], LEAVES = [];
async function refreshAll() {
    [HRM_STAFF, HRM_CADRES, LEAVES] = await Promise.all([
        apiGet('hrm_staff_list.php'), apiGet('hrm_cadres_list.php'), apiGet('leave_records_list.php'),
    ]);
}
function loadHrmStaff() { return HRM_STAFF; }
function loadHrmCadres() { return HRM_CADRES; }
function loadLeaves() { return LEAVES; }

/* ---------------------------------------------------------------
   Helpers
   --------------------------------------------------------------- */
function escapeHtml(str) {
    const div = document.createElement('div');
    div.textContent = str == null ? '' : str;
    return div.innerHTML;
}
function initials(name) {
    return (name || '').trim().split(/\s+/).map((p) => p[0]).slice(0, 2).join('').toUpperCase() || '?';
}
function pad2(n) { return String(n).padStart(2, '0'); }
function dateKey(y, m, d) { return `${y}-${pad2(m + 1)}-${pad2(d)}`; }
function monthKey(date) { return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}`; }
function todayKey() { return dateKey(new Date().getFullYear(), new Date().getMonth(), new Date().getDate()); }
function monthLabel(year, month) {
    return new Date(year, month, 1).toLocaleDateString('en-GB', { month: 'long', year: 'numeric' });
}

/** Active staff only, enriched with post/class from the HRM cadre list. */
function enrichedActiveStaff() {
    const cadres = loadHrmCadres();
    return loadHrmStaff()
        .filter((s) => s.status === 'Active')
        .map((s) => {
            const c = cadres.find((c) => c.id === s.cadreId);
            return { ...s, postName: c ? c.post : 'Unassigned', className: c ? (c.class || '') : '' };
        });
}

function leavesForStaff(staffId) {
    return loadLeaves().filter((l) => l.staffId === staffId);
}
function leaveOn(staffId, date) {
    return loadLeaves().find((l) => l.staffId === staffId && l.date === date);
}

/** { full, half, off, totalLeaveDays } for one staff member within a 'YYYY-MM' month. */
function monthlyStats(staffId, ym) {
    const list = leavesForStaff(staffId).filter((l) => l.date.startsWith(ym));
    const full = list.filter((l) => l.type === 'Full').length;
    const half = list.filter((l) => l.type === 'Half').length;
    const off = list.filter((l) => l.type === 'Off').length;
    return { full, half, off, totalLeaveDays: full + half * 0.5 };
}

/** Same shape as monthlyStats, but totalled across a whole calendar year —
 *  reuses the already-loaded LEAVES cache (see refreshAll), so switching a
 *  report to "Full Year" needs no extra API call. */
function yearlyStats(staffId, year) {
    const list = leavesForStaff(staffId).filter((l) => l.date.startsWith(String(year)));
    const full = list.filter((l) => l.type === 'Full').length;
    const half = list.filter((l) => l.type === 'Half').length;
    const off = list.filter((l) => l.type === 'Off').length;
    return { full, half, off, totalLeaveDays: full + half * 0.5 };
}

/** Years to offer in the Full Year picker: every year present in the loaded
 *  leave records, plus the current year (so a brand-new deployment with no
 *  leave marked yet still has today's year to pick). Newest first. */
function reportYearOptions() {
    const years = new Set(loadLeaves().map((l) => l.date.slice(0, 4)));
    years.add(String(new Date().getFullYear()));
    return Array.from(years).sort().reverse();
}
function populateReportYearSelect() {
    const sel = document.getElementById('reportYear');
    const prev = sel.value || String(state.reportYear);
    sel.innerHTML = reportYearOptions().map((y) => `<option value="${y}">${y}</option>`).join('');
    sel.value = sel.querySelector(`option[value="${prev}"]`) ? prev : sel.options[0].value;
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
   KPIs
   --------------------------------------------------------------- */
function renderKpis() {
    const staff = enrichedActiveStaff();
    const leaves = loadLeaves();
    const today = todayKey();
    const thisMonth = monthKey(new Date());

    document.getElementById('kpiTotalStaff').textContent = staff.length;
    document.getElementById('kpiOnLeaveToday').textContent = leaves.filter((l) => l.date === today && (l.type === 'Full' || l.type === 'Half')).length;

    const monthLeaves = leaves.filter((l) => l.date.startsWith(thisMonth));
    const leaveDays = monthLeaves.filter((l) => l.type === 'Full').length + monthLeaves.filter((l) => l.type === 'Half').length * 0.5;
    document.getElementById('kpiLeaveMonth').textContent = leaveDays;
    document.getElementById('kpiOffMonth').textContent = monthLeaves.filter((l) => l.type === 'Off').length;
}

/* ---------------------------------------------------------------
   Directory (left panel)
   --------------------------------------------------------------- */
function populatePostFilters() {
    const cadres = loadHrmCadres();
    const opts = cadres.map((c) => `<option value="${escapeHtml(c.post)}">${escapeHtml(c.post)}</option>`).join('');
    document.getElementById('dirPostFilter').innerHTML = '<option value="all">All Posts</option>' + opts;
    document.getElementById('reportPostFilter').innerHTML = '<option value="all">All Posts</option>' + opts;
}

function renderDirectory() {
    const q = state.dirSearch.trim().toLowerCase();
    const thisMonth = monthKey(new Date());
    const list = enrichedActiveStaff()
        .filter((s) => state.dirPostFilter === 'all' || s.postName === state.dirPostFilter)
        .filter((s) => !q || s.name.toLowerCase().includes(q))
        .sort((a, b) => a.name.localeCompare(b.name));

    const ul = document.getElementById('dirList');
    if (!list.length) {
        ul.innerHTML = `<li class="dir-empty">No active staff found.${loadHrmStaff().length === 0 ? ' Add staff in Staff Management (HRM) first.' : ''}</li>`;
        return;
    }
    ul.innerHTML = list.map((s) => {
        const stats = monthlyStats(s.id, thisMonth);
        return `
        <li class="dir-item ${s.id === state.selectedStaffId ? 'active' : ''}" data-staff="${s.id}">
            <div class="dir-avatar">${initials(s.name)}</div>
            <div class="dir-info">
                <div class="dir-name">${escapeHtml(s.name)}</div>
                <div class="dir-post">${escapeHtml(s.postName)}</div>
            </div>
            ${stats.totalLeaveDays > 0 ? `<span class="dir-days">${stats.totalLeaveDays}d</span>` : ''}
        </li>`;
    }).join('');

    ul.querySelectorAll('[data-staff]').forEach((li) => li.addEventListener('click', () => selectStaff(Number(li.dataset.staff))));
}

function selectStaff(id) {
    state.selectedStaffId = id;
    const now = new Date();
    state.calYear = now.getFullYear();
    state.calMonth = now.getMonth();
    renderDirectory();
    renderCalendarPanel();
}

/* ---------------------------------------------------------------
   Calendar (right panel)
   --------------------------------------------------------------- */
function renderCalendarPanel() {
    const staff = enrichedActiveStaff().find((s) => s.id === state.selectedStaffId);
    const emptyState = document.getElementById('calEmptyState');
    const content = document.getElementById('calContent');

    if (!staff) {
        emptyState.style.display = 'block';
        content.style.display = 'none';
        return;
    }
    emptyState.style.display = 'none';
    content.style.display = 'block';

    document.getElementById('calStaffName').textContent = staff.name;
    document.getElementById('calStaffMeta').textContent = `${staff.postName}${staff.className ? ' — ' + staff.className : ''} · NIC ${staff.nic || '—'}`;
    document.getElementById('calMonthLabel').textContent = monthLabel(state.calYear, state.calMonth);

    renderCalendarGrid(staff.id);
    renderCalendarSummary(staff.id);
}

function renderCalendarGrid(staffId) {
    const grid = document.getElementById('calGrid');
    const year = state.calYear, month = state.calMonth;
    const firstDow = new Date(year, month, 1).getDay(); // 0=Sun
    const daysInMonth = new Date(year, month + 1, 0).getDate();
    const today = todayKey();
    const leaves = leavesForStaff(staffId);
    const leaveByDate = {};
    leaves.forEach((l) => { leaveByDate[l.date] = l; });

    const dow = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
    let html = dow.map((d) => `<div class="cal-dow">${d}</div>`).join('');

    for (let i = 0; i < firstDow; i++) html += `<div class="cal-day blank"></div>`;

    for (let d = 1; d <= daysInMonth; d++) {
        const key = dateKey(year, month, d);
        const mark = leaveByDate[key];
        const markedClass = mark ? `marked-${mark.type}` : '';
        const todayClass = key === today ? 'today' : '';
        html += `
            <div class="cal-day ${markedClass} ${todayClass}" data-date="${key}" title="${mark ? LEAVE_LABEL[mark.type] + (mark.note ? ': ' + escapeHtml(mark.note) : '') : 'Click to mark leave'}">
                <div class="cal-day-num">${d}</div>
                ${mark ? `<div class="cal-day-tag">${mark.type === 'Full' ? 'Full' : mark.type === 'Half' ? 'Half' : 'Off'}</div>` : ''}
            </div>`;
    }

    grid.innerHTML = html;
    grid.querySelectorAll('.cal-day[data-date]').forEach((cell) => cell.addEventListener('click', () => openMarkModal(staffId, cell.dataset.date)));
}

function renderCalendarSummary(staffId) {
    const ym = `${state.calYear}-${pad2(state.calMonth + 1)}`;
    const stats = monthlyStats(staffId, ym);
    const strip = document.getElementById('calSummaryStrip');
    strip.innerHTML = `
        <div class="cal-summary-chip"><div class="val">${stats.full}</div><div class="lbl">Full Days</div></div>
        <div class="cal-summary-chip"><div class="val">${stats.half}</div><div class="lbl">Half Days</div></div>
        <div class="cal-summary-chip"><div class="val">${stats.off}</div><div class="lbl">Off Days</div></div>
        <div class="cal-summary-chip"><div class="val">${stats.totalLeaveDays}</div><div class="lbl">Total Leave</div></div>
    `;
}

function shiftMonth(delta) {
    let m = state.calMonth + delta;
    let y = state.calYear;
    if (m < 0) { m = 11; y -= 1; }
    if (m > 11) { m = 0; y += 1; }
    state.calMonth = m;
    state.calYear = y;
    renderCalendarPanel();
}

const LEAVE_TYPES = ['Full', 'Half', 'Off'];
const LEAVE_LABEL = { Full: 'Full Day', Half: 'Half Day', Off: 'Off' };

/* ---------------------------------------------------------------
   Mark leave modal
   --------------------------------------------------------------- */
function openMarkModal(staffId, date) {
    state.pendingMark = { staffId, date };
    const existing = leaveOn(staffId, date);
    state.pendingMarkType = existing ? existing.type : null;

    const staff = enrichedActiveStaff().find((s) => s.id === staffId);
    const dateObj = new Date(date + 'T00:00:00');
    document.getElementById('markSubLabel').textContent = `${staff ? staff.name : ''} — ${dateObj.toLocaleDateString('en-GB', { weekday: 'long', day: '2-digit', month: 'long', year: 'numeric' })}`;
    document.getElementById('markNote').value = existing ? (existing.note || '') : '';

    document.querySelectorAll('.leave-type-opt').forEach((opt) => opt.classList.toggle('selected', opt.dataset.type === state.pendingMarkType));

    document.getElementById('modalMark').classList.add('active');
}
function closeMarkModal() {
    document.getElementById('modalMark').classList.remove('active');
    state.pendingMark = null;
    state.pendingMarkType = null;
}

async function saveMark() {
    if (!state.pendingMark) return;
    if (!state.pendingMarkType) {
        showToast('info', 'fas fa-circle-info', 'Pick a leave type first (Full / Half / Off).');
        return;
    }
    const { staffId, date } = state.pendingMark;
    const note = document.getElementById('markNote').value.trim();

    try {
        await apiPost('leave_records_mark.php', { staffId, date, type: state.pendingMarkType, note });
        LEAVES = await apiGet('leave_records_list.php');
        showToast('success', 'fas fa-circle-check', `Marked ${LEAVE_LABEL[state.pendingMarkType]} on ${date}`);
        closeMarkModal();
        renderAll();
    } catch (err) {
        showToast('info', 'fas fa-circle-info', err.message || 'Could not save mark.');
    }
}

async function clearMark() {
    if (!state.pendingMark) return;
    const { staffId, date } = state.pendingMark;
    try {
        await apiPost('leave_records_clear.php', { staffId, date });
        LEAVES = await apiGet('leave_records_list.php');
        showToast('info', 'fas fa-eraser', `Cleared mark on ${date}`);
        closeMarkModal();
        renderAll();
    } catch (err) {
        showToast('info', 'fas fa-circle-info', err.message || 'Could not clear mark.');
    }
}

/* ---------------------------------------------------------------
   Leave Report (bottom table)
   --------------------------------------------------------------- */
function reportRows() {
    const q = state.reportSearch.trim().toLowerCase();
    const rows = enrichedActiveStaff()
        .filter((s) => state.reportPostFilter === 'all' || s.postName === state.reportPostFilter)
        .filter((s) => !q || s.name.toLowerCase().includes(q))
        .map((s) => {
            const stats = state.reportMode === 'year' ? yearlyStats(s.id, state.reportYear) : monthlyStats(s.id, state.reportMonth);
            return { id: s.id, name: s.name, post: s.postName, ...stats };
        });

    const dir = state.sortDir === 'asc' ? 1 : -1;
    rows.sort((a, b) => {
        let av = a[state.sortField], bv = b[state.sortField];
        if (state.sortField === 'total') { av = a.totalLeaveDays; bv = b.totalLeaveDays; }
        if (typeof av === 'string') return av.localeCompare(bv) * dir;
        return (av - bv) * dir;
    });
    return rows;
}

/** "August 2026" for a Month report, "Full Year 2026" for a Year report —
 *  shared by the table meta line, the CSV export and its filename. */
function reportPeriodLabel() {
    return state.reportMode === 'year'
        ? `Full Year ${state.reportYear}`
        : new Date(state.reportMonth + '-01').toLocaleDateString('en-GB', { month: 'long', year: 'numeric' });
}

function renderReportTable() {
    const rows = reportRows();
    const tbody = document.getElementById('reportBody');
    document.getElementById('reportMeta').textContent = `${rows.length} staff · ${reportPeriodLabel()}`;

    if (!rows.length) {
        tbody.innerHTML = `<tr><td colspan="6" class="empty-state"><i class="fas fa-calendar-xmark" style="font-size:1.4rem;display:block;margin-bottom:8px;color:var(--text-light);"></i>No staff match this filter.</td></tr>`;
        return;
    }
    tbody.innerHTML = rows.map((r) => `
        <tr data-row-staff="${r.id}">
            <td><strong>${escapeHtml(r.name)}</strong></td>
            <td>${escapeHtml(r.post)}</td>
            <td class="num-cell">${r.full}</td>
            <td class="num-cell">${r.half}</td>
            <td class="num-cell">${r.off}</td>
            <td class="total-cell">${r.totalLeaveDays}</td>
        </tr>
    `).join('');

    tbody.querySelectorAll('[data-row-staff]').forEach((row) => row.addEventListener('click', () => {
        selectStaff(Number(row.dataset.rowStaff));
        document.getElementById('calPanel').scrollIntoView({ behavior: 'smooth', block: 'start' });
    }));
}

function updateSortHeaderUI() {
    document.querySelectorAll('.leave-table th[data-sort]').forEach((th) => {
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

function exportReport() {
    const rows = reportRows();
    const header = ['Staff Name', 'Post', 'Full Days', 'Half Days', 'Off Days', 'Total Leave Days', 'Period'];
    const periodLbl = reportPeriodLabel();
    const lines = [header.join(',')];
    rows.forEach((r) => {
        lines.push([`"${r.name}"`, `"${r.post}"`, r.full, r.half, r.off, r.totalLeaveDays, `"${periodLbl}"`].join(','));
    });
    const blob = new Blob([lines.join('\n')], { type: 'text/csv' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `bmc-leave-report-${state.reportMode === 'year' ? state.reportYear : state.reportMonth}.csv`;
    a.click();
    URL.revokeObjectURL(url);
    showToast('success', 'fas fa-download', 'Leave report exported');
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
    renderDirectory();
    renderCalendarPanel();
    renderReportTable();
    updateSortHeaderUI();
}

/* ---------------------------------------------------------------
   Init
   --------------------------------------------------------------- */
document.addEventListener('DOMContentLoaded', async () => {
    updateDateTime();
    setInterval(updateDateTime, 30000);

    document.getElementById('reportMonth').value = state.reportMonth;

    document.getElementById('dirSearch').addEventListener('input', (e) => { state.dirSearch = e.target.value; renderDirectory(); });
    document.getElementById('dirPostFilter').addEventListener('change', (e) => { state.dirPostFilter = e.target.value; renderDirectory(); });

    document.getElementById('btnPrevMonth').addEventListener('click', () => shiftMonth(-1));
    document.getElementById('btnNextMonth').addEventListener('click', () => shiftMonth(1));

    document.querySelectorAll('.leave-type-opt').forEach((opt) => opt.addEventListener('click', () => {
        state.pendingMarkType = opt.dataset.type;
        document.querySelectorAll('.leave-type-opt').forEach((o) => o.classList.toggle('selected', o === opt));
    }));
    document.getElementById('markClose').addEventListener('click', closeMarkModal);
    document.getElementById('modalMark').addEventListener('click', (e) => { if (e.target.id === 'modalMark') closeMarkModal(); });
    document.getElementById('btnSaveMark').addEventListener('click', saveMark);
    document.getElementById('btnClearMark').addEventListener('click', clearMark);

    document.getElementById('reportSearch').addEventListener('input', (e) => { state.reportSearch = e.target.value; renderReportTable(); });
    document.getElementById('reportPostFilter').addEventListener('change', (e) => { state.reportPostFilter = e.target.value; renderReportTable(); });
    document.getElementById('reportMonth').addEventListener('change', (e) => { state.reportMonth = e.target.value || monthKey(new Date()); renderReportTable(); });
    document.getElementById('reportYear').addEventListener('change', (e) => { state.reportYear = Number(e.target.value); renderReportTable(); });
    document.querySelectorAll('#reportRangeToggle [data-range]').forEach((btn) => btn.addEventListener('click', () => {
        state.reportMode = btn.dataset.range;
        document.querySelectorAll('#reportRangeToggle [data-range]').forEach((b) => b.classList.toggle('active', b === btn));
        document.getElementById('reportMonth').style.display = state.reportMode === 'year' ? 'none' : '';
        document.getElementById('reportYear').style.display = state.reportMode === 'year' ? '' : 'none';
        renderReportTable();
    }));
    document.getElementById('btnSortDir').addEventListener('click', () => { state.sortDir = state.sortDir === 'asc' ? 'desc' : 'asc'; renderReportTable(); updateSortHeaderUI(); });
    document.getElementById('btnResetFilters').addEventListener('click', () => {
        state.reportSearch = ''; state.reportPostFilter = 'all'; state.reportMode = 'month';
        state.reportMonth = monthKey(new Date()); state.reportYear = new Date().getFullYear();
        state.sortField = 'name'; state.sortDir = 'asc';
        document.getElementById('reportSearch').value = '';
        document.getElementById('reportPostFilter').value = 'all';
        document.getElementById('reportMonth').value = state.reportMonth;
        document.getElementById('reportYear').value = state.reportYear;
        document.querySelectorAll('#reportRangeToggle [data-range]').forEach((b) => b.classList.toggle('active', b.dataset.range === 'month'));
        document.getElementById('reportMonth').style.display = '';
        document.getElementById('reportYear').style.display = 'none';
        renderReportTable();
        updateSortHeaderUI();
    });
    document.getElementById('btnExportReport').addEventListener('click', exportReport);

    document.querySelectorAll('.leave-table th[data-sort]').forEach((th) => th.addEventListener('click', () => {
        const field = th.dataset.sort;
        if (state.sortField === field) { state.sortDir = state.sortDir === 'asc' ? 'desc' : 'asc'; }
        else { state.sortField = field; state.sortDir = 'asc'; }
        renderReportTable();
        updateSortHeaderUI();
    }));

    try {
        await refreshAll();
    } catch (err) {
        showToast('info', 'fas fa-circle-info', err.message || 'Could not load leave data from the server.');
    }
    populatePostFilters();
    populateReportYearSelect();
    document.getElementById('reportYear').value = state.reportYear;
    renderAll();
});
