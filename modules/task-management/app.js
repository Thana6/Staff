/**
 * Batticaloa MC Staff Portal — Task Manager module.
 * Backed by the real `staff` database via staff_backend/api/tasks_*.php.
 *
 * Branch scoping: STAFF_USERS usernames (Admin, AR, MR, ET, Acct, PLU,
 * Health, Works) map 1:1 to task branches. Admin sees and can create
 * tasks for any branch; every other login is hard-scoped to their own
 * branch only — tasks_list.php/create/update/delete/toggle_subtask.php
 * all enforce this server-side too, not just in this UI.
 */

const API_BASE = '../../../staff_backend/api/';
const BRANCHES = ['Admin', 'ET', 'Acct', 'Works', 'Health', 'PLU', 'AR', 'MR'];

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
const IMPORTANCE_ORDER = { 'Urgent': 4, 'High': 3, 'Medium': 2, 'Low': 1 };

function getSession() {
    try {
        return JSON.parse(sessionStorage.getItem('bmc_staff_session') || 'null');
    } catch (e) {
        return null;
    }
}
const session = getSession();
const isAdmin = !!session && session.username === 'Admin';
const myBranch = session ? session.username : null;

const state = {
    view: 'grid',
    sort: 'importance',
    desc: false,
    branchFilter: 'all',
    editingId: null,
    pendingDeleteId: null,
    subtaskDraft: [], // [{text, done}]
};

/* ---------------------------------------------------------------
   Server-backed cache
   --------------------------------------------------------------- */
let TASKS = [];
async function refreshTasks() { TASKS = await apiGet('tasks_list.php'); }
function loadTasks() { return TASKS; }

/* ---------------------------------------------------------------
   Helpers
   --------------------------------------------------------------- */
function escapeHtml(str) {
    const div = document.createElement('div');
    div.textContent = str == null ? '' : str;
    return div.innerHTML;
}
function importanceClass(level) {
    return 'imp-' + level.toLowerCase();
}

/* Every list read goes through this — the branch hard-scope lives here,
   not just in the UI filter, so a non-admin can never see another
   branch's tasks regardless of what the (hidden, for them) filter is set to. */
function scopedTasks() {
    let list = loadTasks();
    if (!isAdmin) {
        list = list.filter((t) => t.branch === myBranch);
    } else if (state.branchFilter !== 'all') {
        list = list.filter((t) => t.branch === state.branchFilter);
    }
    return list;
}

function sortedTasks(list) {
    const field = state.sort;
    const sorted = [...list].sort((a, b) => {
        if (field === 'importance') return (IMPORTANCE_ORDER[b.importance] || 0) - (IMPORTANCE_ORDER[a.importance] || 0);
        if (field === 'title') return a.title.localeCompare(b.title);
        if (field === 'dateDuration') return (a.dateDuration || '').localeCompare(b.dateDuration || '');
        if (field === 'branch') return a.branch.localeCompare(b.branch);
        return 0;
    });
    return state.desc ? sorted.reverse() : sorted;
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
   Sub-task draft list (inside the Create/Edit Task form)
   --------------------------------------------------------------- */
function renderSubtaskDraft() {
    const ul = document.getElementById('subtaskList');
    const empty = document.getElementById('subtaskEmpty');
    if (!state.subtaskDraft.length) {
        ul.innerHTML = '';
        empty.style.display = 'block';
        return;
    }
    empty.style.display = 'none';
    ul.innerHTML = state.subtaskDraft.map((s, i) => `
        <li><span>${escapeHtml(s.text)}</span><button type="button" data-remove="${i}" title="Remove"><i class="fas fa-xmark"></i></button></li>
    `).join('');
    ul.querySelectorAll('[data-remove]').forEach((btn) => {
        btn.addEventListener('click', () => {
            state.subtaskDraft.splice(Number(btn.dataset.remove), 1);
            renderSubtaskDraft();
        });
    });
}
function addSubtaskFromInput() {
    const input = document.getElementById('f-subtask-input');
    const text = input.value.trim();
    if (!text) return;
    state.subtaskDraft.push({ text, done: false });
    input.value = '';
    input.focus();
    renderSubtaskDraft();
}

/* ---------------------------------------------------------------
   Form: create / edit / delete
   --------------------------------------------------------------- */
function applyBranchLock() {
    const branchField = document.getElementById('f-branch');
    const hint = document.getElementById('branchLockHint');
    const branchFilter = document.getElementById('branchFilter');
    if (!isAdmin) {
        branchField.value = myBranch;
        branchField.disabled = true;
        hint.textContent = `Locked to your branch (${myBranch})`;
        branchFilter.style.display = 'none';
    }
}

function resetFormToCreateMode() {
    document.getElementById('taskForm').reset();
    document.getElementById('taskId').value = '';
    if (!isAdmin) document.getElementById('f-branch').value = myBranch;
    state.subtaskDraft = [];
    renderSubtaskDraft();
    state.editingId = null;
    document.getElementById('editBanner').classList.remove('visible');
    document.getElementById('btnSubmit').innerHTML = '<i class="fas fa-check"></i> Create Main Task';
}

function editTask(id) {
    const t = loadTasks().find((x) => x.id === id);
    if (!t) return;
    if (!isAdmin && t.branch !== myBranch) return; // defense in depth
    state.editingId = id;
    document.getElementById('taskId').value = t.id;
    document.getElementById('f-branch').value = t.branch;
    document.getElementById('f-title').value = t.title;
    document.getElementById('f-dateduration').value = t.dateDuration || '';
    document.getElementById('f-supervisor').value = t.supervisor || '';
    document.getElementById('f-officer').value = t.officer || '';
    document.getElementById('f-importance').value = t.importance;
    state.subtaskDraft = (t.subtasks || []).map((s) => ({ ...s }));
    renderSubtaskDraft();
    document.getElementById('editBanner').classList.add('visible');
    document.getElementById('btnSubmit').innerHTML = '<i class="fas fa-check"></i> Update Task';

    if (document.getElementById('schedulerShell').classList.contains('sidebar-collapsed')) {
        document.getElementById('schedulerShell').classList.remove('sidebar-collapsed');
    }
    document.getElementById('formSidebar').scrollIntoView({ behavior: 'smooth', block: 'start' });
}

async function handleSubmit(e) {
    e.preventDefault();
    const branch = isAdmin ? document.getElementById('f-branch').value : myBranch;
    const title = document.getElementById('f-title').value.trim();
    const importance = document.getElementById('f-importance').value;
    if (!branch || !title || !importance) return;

    const payload = {
        branch, title,
        dateDuration: document.getElementById('f-dateduration').value.trim(),
        supervisor: document.getElementById('f-supervisor').value.trim(),
        officer: document.getElementById('f-officer').value.trim(),
        importance,
        subtasks: state.subtaskDraft.filter((s) => s.text.trim()).map((s) => ({ text: s.text.trim(), done: !!s.done })),
    };

    try {
        if (state.editingId) {
            await apiPost('tasks_update.php', { ...payload, id: state.editingId });
        } else {
            await apiPost('tasks_create.php', payload);
        }
        await refreshTasks();
        showToast('success', 'fa-circle-check', state.editingId ? 'Task updated' : 'Task created');
        resetFormToCreateMode();
        renderAll();
    } catch (err) {
        showToast('info', 'fa-circle-info', err.message || 'Could not save task.');
    }
}

function requestDelete(id) {
    state.pendingDeleteId = id;
    document.getElementById('modalDelete').classList.add('active');
}
async function confirmDelete() {
    if (!state.pendingDeleteId) return;
    try {
        await apiPost('tasks_delete.php', { id: state.pendingDeleteId });
        await refreshTasks();
        if (state.editingId === state.pendingDeleteId) resetFormToCreateMode();
        state.pendingDeleteId = null;
        document.getElementById('modalDelete').classList.remove('active');
        showToast('info', 'fa-trash', 'Task deleted');
        renderAll();
    } catch (err) {
        showToast('info', 'fa-circle-info', err.message || 'Could not delete task.');
    }
}

async function toggleSubtaskDone(taskId, index) {
    const t = loadTasks().find((x) => x.id === taskId);
    if (!t || !t.subtasks[index]) return;
    if (!isAdmin && t.branch !== myBranch) return;
    try {
        await apiPost('tasks_toggle_subtask.php', { taskId, index });
        await refreshTasks();
        renderAll();
    } catch (err) {
        showToast('info', 'fa-circle-info', err.message || 'Could not update sub-task.');
    }
}

/* ---------------------------------------------------------------
   Card markup (shared by grid + display)
   --------------------------------------------------------------- */
function subtaskListHtml(task, interactive) {
    if (!task.subtasks || !task.subtasks.length) {
        return `<div class="task-subtasks-empty">No sub-task points added.</div>`;
    }
    return `<ul class="task-subtasks">${task.subtasks.map((s, i) => `
        <li class="${s.done ? 'done' : ''}">
            ${interactive
                ? `<input type="checkbox" ${s.done ? 'checked' : ''} data-toggle="${task.id}|${i}">`
                : `<i class="fas ${s.done ? 'fa-square-check' : 'fa-square'}"></i>`}
            <span>${escapeHtml(s.text)}</span>
        </li>
    `).join('')}</ul>`;
}

function taskCardHtml(t) {
    return `
        <div class="task-card">
            <div class="task-card-top">
                <span class="badge branch-badge">${escapeHtml(t.branch)}</span>
                <span class="badge ${importanceClass(t.importance)}">${t.importance}</span>
            </div>
            <div class="task-title">${escapeHtml(t.title)}</div>
            <div class="task-meta-row">
                ${t.dateDuration ? `<span><i class="fas fa-calendar-days"></i>${escapeHtml(t.dateDuration)}</span>` : ''}
                ${t.supervisor ? `<span><i class="fas fa-user-tie"></i>${escapeHtml(t.supervisor)}</span>` : ''}
                ${t.officer ? `<span><i class="fas fa-user-gear"></i>${escapeHtml(t.officer)}</span>` : ''}
            </div>
            ${subtaskListHtml(t, true)}
            <div class="task-card-actions">
                <button class="icon-btn edit" data-edit="${t.id}" title="Edit"><i class="fas fa-pen"></i></button>
                <button class="icon-btn del" data-del="${t.id}" title="Delete"><i class="fas fa-trash"></i></button>
            </div>
        </div>
    `;
}

function wireCardEvents(root) {
    root.querySelectorAll('[data-edit]').forEach((btn) => btn.addEventListener('click', () => editTask(Number(btn.dataset.edit))));
    root.querySelectorAll('[data-del]').forEach((btn) => btn.addEventListener('click', () => requestDelete(Number(btn.dataset.del))));
    root.querySelectorAll('[data-toggle]').forEach((cb) => cb.addEventListener('change', () => {
        const [taskId, idx] = cb.dataset.toggle.split('|');
        toggleSubtaskDone(Number(taskId), Number(idx));
    }));
}

/* ---------------------------------------------------------------
   Grid view
   --------------------------------------------------------------- */
function renderGrid(list) {
    const wrap = document.getElementById('gridView');
    if (!list.length) {
        wrap.innerHTML = `<div class="empty-state"><i class="fas fa-clipboard" style="font-size:1.4rem;display:block;margin-bottom:8px;color:var(--text-light);"></i>No tasks yet.</div>`;
        return;
    }
    wrap.innerHTML = list.map(taskCardHtml).join('');
    wireCardEvents(wrap);
}

/* ---------------------------------------------------------------
   List view (compact table)
   --------------------------------------------------------------- */
function renderList(list) {
    const tbody = document.getElementById('tableBody');
    if (!list.length) {
        tbody.innerHTML = `<tr><td colspan="8" class="empty-state">No tasks yet.</td></tr>`;
        return;
    }
    tbody.innerHTML = list.map((t) => {
        const done = (t.subtasks || []).filter((s) => s.done).length;
        return `
        <tr>
            <td><span class="badge branch-badge">${escapeHtml(t.branch)}</span></td>
            <td>${escapeHtml(t.title)}</td>
            <td>${escapeHtml(t.dateDuration) || '&mdash;'}</td>
            <td>${escapeHtml(t.supervisor) || '&mdash;'}</td>
            <td>${escapeHtml(t.officer) || '&mdash;'}</td>
            <td><span class="badge ${importanceClass(t.importance)}">${t.importance}</span></td>
            <td>${t.subtasks && t.subtasks.length ? `${done}/${t.subtasks.length}` : '&mdash;'}</td>
            <td>
                <div class="action-cell">
                    <button class="icon-btn edit" data-edit="${t.id}" title="Edit"><i class="fas fa-pen"></i></button>
                    <button class="icon-btn del" data-del="${t.id}" title="Delete"><i class="fas fa-trash"></i></button>
                </div>
            </td>
        </tr>
    `;
    }).join('');
    wireCardEvents(tbody);
}

/* ---------------------------------------------------------------
   View switching + master render
   --------------------------------------------------------------- */
function setView(view) {
    state.view = view;
    document.getElementById('gridView').style.display = view === 'grid' ? 'grid' : 'none';
    document.getElementById('listView').style.display = view === 'list' ? 'block' : 'none';
    document.getElementById('btnViewGrid').classList.toggle('active', view === 'grid');
    document.getElementById('btnViewList').classList.toggle('active', view === 'list');
}

function renderAll() {
    const list = sortedTasks(scopedTasks());
    document.getElementById('recordsMeta').textContent = `${list.length} task${list.length === 1 ? '' : 's'}${!isAdmin ? ` · ${myBranch} branch` : ''}`;
    renderGrid(list);
    renderList(list);
    if (document.getElementById('displayMode').classList.contains('active')) renderDisplay();
}

/* ---------------------------------------------------------------
   TV Display mode
   --------------------------------------------------------------- */
function renderDisplay() {
    const wrap = document.getElementById('dmGrid');
    const list = sortedTasks(scopedTasks());
    if (!list.length) {
        wrap.innerHTML = `<div class="dm-empty">No tasks to display.</div>`;
        return;
    }
    wrap.innerHTML = list.map((t) => `
        <div class="dm-card">
            <div class="dm-title">${escapeHtml(t.title)}</div>
            <div class="dm-meta">
                <span><i class="fas fa-building"></i> ${escapeHtml(t.branch)}</span>
                <span><i class="fas fa-flag"></i> ${t.importance}</span>
                ${t.dateDuration ? `<span><i class="fas fa-calendar-days"></i> ${escapeHtml(t.dateDuration)}</span>` : ''}
            </div>
            ${subtaskListHtml(t, false)}
        </div>
    `).join('');
}
function openDisplayMode() {
    document.getElementById('displayMode').classList.add('active');
    renderDisplay();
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
    const list = sortedTasks(scopedTasks());
    const header = ['Branch', 'Title', 'Date/Duration', 'Supervisor', 'Officer', 'Importance', 'Sub-tasks'];
    const rows = list.map((t) => [
        t.branch, t.title, t.dateDuration || '', t.supervisor || '', t.officer || '', t.importance,
        (t.subtasks || []).map((s) => `${s.done ? '[x]' : '[ ]'} ${s.text}`).join('; '),
    ]);
    const csv = [header, ...rows]
        .map((row) => row.map((cell) => `"${String(cell).replace(/"/g, '""')}"`).join(','))
        .join('\r\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `bmc-tasks-${new Date().toISOString().slice(0, 10)}.csv`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
    showToast('success', 'fa-download', 'Tasks exported to CSV');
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

    document.getElementById('branchChip').innerHTML = `<i class="fas fa-building"></i> ${isAdmin ? 'All Branches (Admin)' : myBranch + ' Branch'}`;
    applyBranchLock();
    resetFormToCreateMode();

    document.getElementById('taskForm').addEventListener('submit', handleSubmit);
    document.getElementById('btnClear').addEventListener('click', () => setTimeout(resetFormToCreateMode, 0));
    document.getElementById('btnAddSubtask').addEventListener('click', addSubtaskFromInput);
    document.getElementById('f-subtask-input').addEventListener('keydown', (e) => {
        if (e.key === 'Enter') { e.preventDefault(); addSubtaskFromInput(); }
    });

    document.getElementById('branchFilter').addEventListener('change', (e) => {
        state.branchFilter = e.target.value;
        renderAll();
    });
    document.getElementById('sortSelect').addEventListener('change', (e) => {
        state.sort = e.target.value;
        renderAll();
    });
    document.getElementById('btnDesc').addEventListener('click', (e) => {
        state.desc = !state.desc;
        e.currentTarget.classList.toggle('active', state.desc);
        renderAll();
    });
    document.getElementById('btnViewGrid').addEventListener('click', () => setView('grid'));
    document.getElementById('btnViewList').addEventListener('click', () => setView('list'));

    document.getElementById('btnToggleSidebar').addEventListener('click', (e) => {
        document.getElementById('schedulerShell').classList.toggle('sidebar-collapsed');
        e.currentTarget.classList.toggle('active');
    });
    document.getElementById('btnFullscreen').addEventListener('click', toggleFullscreen);
    document.getElementById('btnExport').addEventListener('click', exportCSV);
    document.getElementById('btnPrint').addEventListener('click', () => window.print());
    document.getElementById('btnDisplayMode').addEventListener('click', openDisplayMode);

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
        await refreshTasks();
    } catch (err) {
        showToast('info', 'fa-circle-info', err.message || 'Could not load tasks from the server.');
    }
    renderAll();
});
