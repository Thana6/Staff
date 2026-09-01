/**
 * Batticaloa MC Staff Portal — Meeting Scheduler module.
 * Backed by the real `staff` database via staff_backend/api/meetings_*.php.
 */

const API_BASE = '../../../staff_backend/api/';
const MONTH_NAMES = ['January','February','March','April','May','June','July','August','September','October','November','December'];
const DOW_NAMES = ['Sun','Mon','Tue','Wed','Thu','Fri','Sat'];

const TYPE_ICONS = {
    'Meeting': 'fa-people-group',
    'Event': 'fa-calendar-days',
    'Court Case': 'fa-gavel',
    'Presentation': 'fa-chalkboard-user',
    'Council Meeting': 'fa-landmark',
    'Zoom Meeting': 'fa-video',
    'Closing Date': 'fa-hourglass-end',
};

const state = {
    view: 'list',
    showPast: false,
    editingId: null,
    pendingDeleteId: null,
    calYear: new Date().getFullYear(),
    calMonth: new Date().getMonth(),
    dmShowPast: false,
};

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

/* ---------------------------------------------------------------
   Server-backed cache
   --------------------------------------------------------------- */
let MEETINGS = [];
async function refreshMeetings() { MEETINGS = await apiGet('meetings_list.php'); }
function loadMeetings() { return MEETINGS; }

/* ---------------------------------------------------------------
   Helpers
   --------------------------------------------------------------- */
function todayISO() {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}
function isPast(meeting) {
    return meeting.date < todayISO();
}
function formatDate(iso) {
    const [y, m, d] = iso.split('-').map(Number);
    return `${MONTH_NAMES[m - 1].slice(0, 3)} ${d}, ${y}`;
}
function formatTime(hhmm) {
    if (!hhmm) return '';
    let [h, m] = hhmm.split(':').map(Number);
    const ampm = h >= 12 ? 'PM' : 'AM';
    h = h % 12;
    if (h === 0) h = 12;
    return `${h}:${String(m).padStart(2, '0')} ${ampm}`;
}
function typeSlug(type) {
    return (type || '').toLowerCase().replace(/\s+/g, '-');
}
function sortedMeetings(list) {
    return [...list].sort((a, b) => {
        if (a.date !== b.date) return b.date < a.date ? -1 : 1; // latest date first
        return (a.time || '00:00').localeCompare(b.time || '00:00');
    });
}
function filteredMeetings(showPast) {
    const all = loadMeetings();
    return sortedMeetings(showPast ? all : all.filter((m) => !isPast(m)));
}
function escapeHtml(str) {
    const div = document.createElement('div');
    div.textContent = str;
    return div.innerHTML;
}

/* ---------------------------------------------------------------
   Toast
   --------------------------------------------------------------- */
function showToast(type, icon, message) {
    const container = document.getElementById('toastContainer');
    const toast = document.createElement('div');
    toast.className = `toast ${type}`;
    toast.innerHTML = `<i class="fas ${icon}"></i><span>${message}</span>`;
    container.appendChild(toast);
    setTimeout(() => {
        toast.style.animation = 'toastOut 0.25s ease-in forwards';
        setTimeout(() => toast.remove(), 250);
    }, 2600);
}

/* ---------------------------------------------------------------
   List (table) view
   --------------------------------------------------------------- */
function renderList() {
    const tbody = document.getElementById('tableBody');
    const list = filteredMeetings(state.showPast);
    document.getElementById('recordsMeta').textContent = `Latest first · ${list.length} record${list.length === 1 ? '' : 's'}`;

    if (!list.length) {
        tbody.innerHTML = `<tr class="empty-row"><td colspan="6"><i class="fas fa-calendar-xmark" style="font-size:1.4rem;display:block;margin-bottom:8px;color:var(--text-light);"></i>No meetings ${state.showPast ? 'recorded yet' : 'scheduled'}.</td></tr>`;
        return;
    }

    tbody.innerHTML = list.map((m) => `
        <tr class="${isPast(m) ? 'is-past' : ''}">
            <td class="date-cell">${formatDate(m.date)}</td>
            <td>${m.fullDay ? 'Full Day' : formatTime(m.time)}</td>
            <td class="title-cell"><strong>${escapeHtml(m.title)}</strong></td>
            <td>${escapeHtml(m.venue)}</td>
            <td><span class="badge type-${typeSlug(m.type)}"><i class="fas ${TYPE_ICONS[m.type] || 'fa-circle'}"></i> ${m.type}</span></td>
            <td>
                <div class="action-cell">
                    <button class="icon-btn edit" data-edit="${m.id}" title="Edit"><i class="fas fa-pen"></i></button>
                    <button class="icon-btn del" data-del="${m.id}" title="Delete"><i class="fas fa-trash"></i></button>
                </div>
            </td>
        </tr>
    `).join('');

    tbody.querySelectorAll('[data-edit]').forEach((btn) => btn.addEventListener('click', () => editMeeting(Number(btn.dataset.edit))));
    tbody.querySelectorAll('[data-del]').forEach((btn) => btn.addEventListener('click', () => requestDelete(Number(btn.dataset.del))));
}

/* ---------------------------------------------------------------
   Calendar view
   --------------------------------------------------------------- */
function renderCalendar() {
    const { calYear, calMonth } = state;
    document.getElementById('calTitle').textContent = `${MONTH_NAMES[calMonth]} ${calYear}`;

    const all = loadMeetings();
    const byDate = {};
    all.forEach((m) => { (byDate[m.date] = byDate[m.date] || []).push(m); });

    const firstOfMonth = new Date(calYear, calMonth, 1);
    const startOffset = firstOfMonth.getDay();
    const gridStart = new Date(calYear, calMonth, 1 - startOffset);
    const today = todayISO();

    const grid = document.getElementById('calGrid');
    let html = DOW_NAMES.map((d) => `<div class="cal-dow">${d}</div>`).join('');

    for (let i = 0; i < 42; i++) {
        const cellDate = new Date(gridStart.getFullYear(), gridStart.getMonth(), gridStart.getDate() + i);
        const iso = `${cellDate.getFullYear()}-${String(cellDate.getMonth() + 1).padStart(2, '0')}-${String(cellDate.getDate()).padStart(2, '0')}`;
        const outside = cellDate.getMonth() !== calMonth;
        const dayMeetings = sortedMeetings(byDate[iso] || []).reverse(); // ascending time within a day
        const shown = dayMeetings.slice(0, 3);
        const extra = dayMeetings.length - shown.length;

        html += `
            <div class="cal-cell ${outside ? 'outside' : ''} ${iso === today ? 'is-today' : ''}">
                <div class="cal-daynum">${cellDate.getDate()}</div>
                ${shown.map((m) => `<div class="cal-chip type-${typeSlug(m.type)}" data-edit="${m.id}" title="${escapeHtml(m.title)}">${m.fullDay ? '' : formatTime(m.time) + ' &middot; '}${escapeHtml(m.title)}</div>`).join('')}
                ${extra > 0 ? `<div class="cal-more">+${extra} more</div>` : ''}
            </div>
        `;
    }
    grid.innerHTML = html;
    grid.querySelectorAll('[data-edit]').forEach((chip) => chip.addEventListener('click', () => editMeeting(Number(chip.dataset.edit))));
}

/* ---------------------------------------------------------------
   View switching
   --------------------------------------------------------------- */
function setView(view) {
    state.view = view;
    document.getElementById('listView').style.display = view === 'list' ? 'block' : 'none';
    document.getElementById('calendarView').style.display = view === 'calendar' ? 'block' : 'none';
    document.getElementById('btnViewList').classList.toggle('active', view === 'list');
    document.getElementById('btnViewCalendar').classList.toggle('active', view === 'calendar');
    if (view === 'calendar') renderCalendar();
}

/* ---------------------------------------------------------------
   Form: create / edit / delete
   --------------------------------------------------------------- */
function toggleTimeField() {
    const fullDay = document.getElementById('f-fullday').checked;
    const timeField = document.getElementById('timeField');
    const timeInput = document.getElementById('f-time');
    timeField.classList.toggle('hidden', fullDay);
    timeInput.required = !fullDay;
}

function resetFormToCreateMode() {
    document.getElementById('meetingForm').reset();
    document.getElementById('meetingId').value = '';
    document.getElementById('f-time').value = '09:00';
    toggleTimeField();
    state.editingId = null;
    document.getElementById('editBanner').classList.remove('visible');
    document.getElementById('btnSubmit').innerHTML = '<i class="fas fa-check"></i> Submit';
}

function editMeeting(id) {
    const m = loadMeetings().find((x) => x.id === id);
    if (!m) return;
    state.editingId = id;
    document.getElementById('meetingId').value = m.id;
    document.getElementById('f-date').value = m.date;
    document.getElementById('f-fullday').checked = !!m.fullDay;
    document.getElementById('f-time').value = m.time || '09:00';
    document.getElementById('f-title').value = m.title;
    document.getElementById('f-venue').value = m.venue;
    document.getElementById('f-type').value = m.type;
    toggleTimeField();
    document.getElementById('editBanner').classList.add('visible');
    document.getElementById('btnSubmit').innerHTML = '<i class="fas fa-check"></i> Update';

    if (document.getElementById('schedulerShell').classList.contains('sidebar-collapsed')) {
        document.getElementById('schedulerShell').classList.remove('sidebar-collapsed');
    }
    document.getElementById('formSidebar').scrollIntoView({ behavior: 'smooth', block: 'start' });
}

async function handleSubmit(e) {
    e.preventDefault();
    const fullDay = document.getElementById('f-fullday').checked;
    const meeting = {
        date: document.getElementById('f-date').value,
        fullDay,
        time: fullDay ? null : document.getElementById('f-time').value,
        title: document.getElementById('f-title').value.trim(),
        venue: document.getElementById('f-venue').value.trim(),
        type: document.getElementById('f-type').value,
    };
    if (!meeting.date || !meeting.title || !meeting.venue || !meeting.type || (!fullDay && !meeting.time)) return;

    try {
        if (state.editingId) {
            await apiPost('meetings_update.php', { ...meeting, id: state.editingId });
        } else {
            await apiPost('meetings_create.php', meeting);
        }
        await refreshMeetings();
        showToast('success', 'fa-circle-check', state.editingId ? 'Meeting updated' : 'Meeting added');
        resetFormToCreateMode();
        renderList();
        if (state.view === 'calendar') renderCalendar();
    } catch (err) {
        showToast('info', 'fa-circle-info', err.message || 'Could not save meeting.');
    }
}

function requestDelete(id) {
    state.pendingDeleteId = id;
    document.getElementById('modalDelete').classList.add('active');
}
async function confirmDelete() {
    if (!state.pendingDeleteId) return;
    try {
        await apiPost('meetings_delete.php', { id: state.pendingDeleteId });
        await refreshMeetings();
        if (state.editingId === state.pendingDeleteId) resetFormToCreateMode();
        state.pendingDeleteId = null;
        document.getElementById('modalDelete').classList.remove('active');
        showToast('info', 'fa-trash', 'Meeting deleted');
        renderList();
        if (state.view === 'calendar') renderCalendar();
    } catch (err) {
        showToast('info', 'fa-circle-info', err.message || 'Could not delete meeting.');
    }
}

/* ---------------------------------------------------------------
   TV Display mode
   --------------------------------------------------------------- */
function renderDisplayList() {
    const tbody = document.getElementById('dmTableBody');
    const list = filteredMeetings(state.dmShowPast);
    if (!list.length) {
        tbody.innerHTML = `<tr><td colspan="5" class="dm-empty">No meetings ${state.dmShowPast ? 'recorded yet' : 'scheduled'}.</td></tr>`;
        return;
    }
    tbody.innerHTML = list.map((m) => `
        <tr class="${isPast(m) ? 'is-past' : ''}">
            <td>${formatDate(m.date)}</td>
            <td>${m.fullDay ? 'Full Day' : formatTime(m.time)}</td>
            <td>${escapeHtml(m.title)}</td>
            <td>${escapeHtml(m.venue)}</td>
            <td><span class="badge type-${typeSlug(m.type)}">${m.type}</span></td>
        </tr>
    `).join('');
}

function openDisplayMode() {
    document.getElementById('displayMode').classList.add('active');
    renderDisplayList();
}
function closeDisplayMode() {
    document.getElementById('displayMode').classList.remove('active');
}

/* ---------------------------------------------------------------
   Fullscreen / Export / Print
   --------------------------------------------------------------- */
function toggleFullscreen() {
    if (!document.fullscreenElement) {
        document.documentElement.requestFullscreen().catch(() => {});
    } else {
        document.exitFullscreen();
    }
}

function exportCSV() {
    const list = sortedMeetings(loadMeetings());
    const header = ['Date', 'Time', 'Title', 'Venue', 'Type'];
    const rows = list.map((m) => [
        m.date,
        m.fullDay ? 'Full Day' : (m.time || ''),
        m.title, m.venue, m.type,
    ]);
    const csv = [header, ...rows]
        .map((row) => row.map((cell) => `"${String(cell).replace(/"/g, '""')}"`).join(','))
        .join('\r\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `bmc-meetings-${todayISO()}.csv`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
    showToast('success', 'fa-download', 'Meetings exported to CSV');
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

    document.getElementById('f-date').value = todayISO();
    toggleTimeField();
    document.getElementById('f-fullday').addEventListener('change', toggleTimeField);
    document.getElementById('meetingForm').addEventListener('submit', handleSubmit);
    document.getElementById('btnClear').addEventListener('click', () => setTimeout(resetFormToCreateMode, 0));

    document.getElementById('btnShowPast').addEventListener('click', (e) => {
        state.showPast = !state.showPast;
        e.currentTarget.classList.toggle('active', state.showPast);
        renderList();
    });
    document.getElementById('btnViewList').addEventListener('click', () => setView('list'));
    document.getElementById('btnViewCalendar').addEventListener('click', () => setView('calendar'));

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

    document.getElementById('btnToggleSidebar').addEventListener('click', (e) => {
        document.getElementById('schedulerShell').classList.toggle('sidebar-collapsed');
        e.currentTarget.classList.toggle('active');
    });
    document.getElementById('btnFullscreen').addEventListener('click', toggleFullscreen);
    document.getElementById('btnExport').addEventListener('click', exportCSV);
    document.getElementById('btnPrint').addEventListener('click', () => window.print());
    document.getElementById('btnDisplayMode').addEventListener('click', openDisplayMode);

    document.getElementById('dmShowPast').addEventListener('click', (e) => {
        state.dmShowPast = !state.dmShowPast;
        e.currentTarget.classList.toggle('active', state.dmShowPast);
        renderDisplayList();
    });
    document.getElementById('dmFullscreen').addEventListener('click', toggleFullscreen);
    document.getElementById('dmExit').addEventListener('click', closeDisplayMode);
    document.querySelectorAll('.dm-font-group button').forEach((btn) => {
        btn.addEventListener('click', () => {
            document.querySelectorAll('.dm-font-group button').forEach((b) => b.classList.remove('active'));
            btn.classList.add('active');
            const dm = document.getElementById('displayMode');
            dm.classList.remove('font-sm', 'font-md', 'font-lg');
            dm.classList.add(`font-${btn.dataset.size}`);
        });
    });

    document.getElementById('delCancel').addEventListener('click', () => {
        state.pendingDeleteId = null;
        document.getElementById('modalDelete').classList.remove('active');
    });
    document.getElementById('delConfirm').addEventListener('click', confirmDelete);

    try {
        await refreshMeetings();
    } catch (err) {
        showToast('info', 'fa-circle-info', err.message || 'Could not load meetings from the server.');
    }
    renderList();
});
