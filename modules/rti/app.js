/**
 * Batticaloa MC Staff Portal — RTI Dashboard.
 * Backed by the real `staff` database via staff_backend/api/rti_*.php
 * (kiosk/mcweb rti-request.html post into the same table).
 *
 * "Digital service only" — sending is via wa.me (WhatsApp) and mailto:
 * (Email) deep links. Neither actually dispatches anything on its own;
 * they open the message ready to go and the staff member presses send.
 * There's no file hosting here, so the response field is a link/note
 * that gets included in that message rather than a real attachment.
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

const STATUSES = [
    'Request Received',
    'Under Review',
    'Additional Information Required',
    'Document Ready',
    'Sent to Requester',
    'Rejected',
];
const STATUS_COLOR = {
    'Request Received': 'info',
    'Under Review': 'purple',
    'Additional Information Required': 'warning',
    'Document Ready': 'gold',
    'Sent to Requester': 'success',
    'Rejected': 'danger',
};
const PENDING_BUCKET = ['Request Received', 'Under Review', 'Document Ready'];

const state = {
    search: '',
    statusFilter: 'all',
    activeId: null,
    pendingDeleteId: null,
};

/* ---------------------------------------------------------------
   Server-backed cache
   --------------------------------------------------------------- */
let REQUESTS = [];
async function refreshRequests() { REQUESTS = await apiGet('rti_list.php'); }
function loadRequests() { return REQUESTS; }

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
function formatDate(iso) {
    if (!iso) return '&mdash;';
    return new Date(iso).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' });
}

function filteredRequests() {
    const q = state.search.trim().toLowerCase();
    return loadRequests()
        .filter((r) => state.statusFilter === 'all' || r.status === state.statusFilter)
        .filter((r) => !q || (r.refNumber || '').toLowerCase().includes(q) || r.name.toLowerCase().includes(q) || (r.nic || '').toLowerCase().includes(q))
        .sort((a, b) => (b.submittedAt || '').localeCompare(a.submittedAt || ''));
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
   Table
   --------------------------------------------------------------- */
function renderTable(list) {
    const tbody = document.getElementById('tableBody');
    if (!list.length) {
        tbody.innerHTML = `<tr><td colspan="7" class="empty-state"><i class="fas fa-file-circle-question" style="font-size:1.4rem;display:block;margin-bottom:8px;color:var(--text-light);"></i>No RTI requests found.</td></tr>`;
        return;
    }
    tbody.innerHTML = list.map((r) => `
        <tr data-open="${r.id}">
            <td class="ref-cell">${escapeHtml(r.refNumber)}</td>
            <td>${escapeHtml(r.name)}</td>
            <td class="doc-cell" title="${escapeHtml(r.documentRequest)}">${escapeHtml(r.documentRequest)}</td>
            <td><span class="badge method-badge">${escapeHtml(r.deliveryMethod)}</span></td>
            <td><span class="badge ${statusBadgeClass(r.status)}">${escapeHtml(r.status)}</span></td>
            <td>${formatDate(r.submittedAt)}</td>
            <td>
                <div class="action-cell">
                    <button class="icon-btn" data-open-btn="${r.id}" title="Open"><i class="fas fa-eye"></i></button>
                    <button class="icon-btn del" data-del="${r.id}" title="Delete"><i class="fas fa-trash"></i></button>
                </div>
            </td>
        </tr>
    `).join('');

    tbody.querySelectorAll('[data-open]').forEach((row) => row.addEventListener('click', (e) => {
        if (e.target.closest('[data-del]')) return;
        openProcessModal(Number(row.dataset.open));
    }));
    tbody.querySelectorAll('[data-del]').forEach((btn) => btn.addEventListener('click', (e) => { e.stopPropagation(); requestDelete(Number(btn.dataset.del)); }));
}

/* ---------------------------------------------------------------
   KPIs
   --------------------------------------------------------------- */
function renderKpis(all) {
    document.getElementById('kpiTotal').textContent = all.length;
    document.getElementById('kpiPending').textContent = all.filter((r) => PENDING_BUCKET.includes(r.status)).length;
    document.getElementById('kpiNeedsInfo').textContent = all.filter((r) => r.status === 'Additional Information Required').length;
    document.getElementById('kpiSent').textContent = all.filter((r) => r.status === 'Sent to Requester').length;
    document.getElementById('kpiRejected').textContent = all.filter((r) => r.status === 'Rejected').length;
}

/* ---------------------------------------------------------------
   Process / detail modal
   --------------------------------------------------------------- */
function populateStatusSelect() {
    document.getElementById('p-status').innerHTML = STATUSES.map((s) => `<option value="${escapeHtml(s)}">${escapeHtml(s)}</option>`).join('');
}

function openProcessModal(id) {
    const r = loadRequests().find((x) => x.id === id);
    if (!r) return;
    state.activeId = id;

    document.getElementById('modalRefTitle').textContent = r.refNumber;
    document.getElementById('modalSubmittedLabel').textContent = `Submitted ${formatDateTime(r.submittedAt)}`;
    document.getElementById('dName').textContent = r.name;
    document.getElementById('dNic').textContent = r.nic;
    document.getElementById('dPhone').textContent = r.phone || '—';
    document.getElementById('dEmail').textContent = r.email || '—';
    document.getElementById('dAddress').textContent = r.address || '—';
    document.getElementById('dDelivery').textContent = r.deliveryMethod;
    document.getElementById('dDoc').textContent = r.documentRequest;
    document.getElementById('p-status').value = r.status;
    document.getElementById('p-note').value = r.responseNote || '';

    document.getElementById('btnSendWhatsapp').disabled = !r.phone;
    document.getElementById('btnSendEmail').disabled = !r.email;

    const items = [...r.history].reverse();
    document.getElementById('histTimeline').innerHTML = items.map((h) => `
        <li><div class="t-status">${escapeHtml(h.status)}</div><div class="t-time">${formatDateTime(h.at)}</div></li>
    `).join('');

    document.getElementById('modalProcess').classList.add('active');
}
function closeProcessModal() {
    document.getElementById('modalProcess').classList.remove('active');
    state.activeId = null;
}

async function saveStatusAndNote() {
    if (!state.activeId) return;
    const r = loadRequests().find((x) => x.id === state.activeId);
    if (!r) return;

    const newStatus = document.getElementById('p-status').value;
    const newNote = document.getElementById('p-note').value.trim();

    try {
        await apiPost('rti_update_status.php', { refNumber: r.refNumber, status: newStatus, responseNote: newNote });
        await refreshRequests();
        showToast('success', 'fas fa-circle-check', 'Request updated');
        openProcessModal(r.id); // refresh modal (history, disabled states unaffected)
        renderAll();
    } catch (err) {
        showToast('info', 'fas fa-circle-info', err.message || 'Could not update request.');
    }
}

function buildMessage(r) {
    let msg = `Batticaloa Municipal Council — Right to Information\nReference: ${r.refNumber}\nStatus: ${r.status}\n\nRequested: ${r.documentRequest}`;
    if (r.responseNote) msg += `\n\n${r.responseNote}`;
    return msg;
}

function sendViaWhatsapp() {
    if (!state.activeId) return;
    const r = loadRequests().find((x) => x.id === state.activeId);
    if (!r || !r.phone) return;
    const digits = r.phone.replace(/[^\d]/g, '');
    window.open(`https://wa.me/${digits}?text=${encodeURIComponent(buildMessage(r))}`, '_blank', 'noopener');
    showToast('success', 'fab fa-whatsapp', `WhatsApp message prepared for ${r.refNumber}`);
}
function sendViaEmail() {
    if (!state.activeId) return;
    const r = loadRequests().find((x) => x.id === state.activeId);
    if (!r || !r.email) return;
    const subject = `RTI Request ${r.refNumber} — ${r.status}`;
    window.location.href = `mailto:${r.email}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(buildMessage(r))}`;
    showToast('success', 'fas fa-envelope', `Email prepared for ${r.refNumber}`);
}

/* ---------------------------------------------------------------
   Delete
   --------------------------------------------------------------- */
function requestDelete(id) {
    state.pendingDeleteId = id;
    document.getElementById('modalDelete').classList.add('active');
}
async function confirmDelete() {
    if (!state.pendingDeleteId) return;
    try {
        await apiPost('rti_delete.php', { id: state.pendingDeleteId });
        await refreshRequests();
        if (state.activeId === state.pendingDeleteId) closeProcessModal();
        state.pendingDeleteId = null;
        document.getElementById('modalDelete').classList.remove('active');
        showToast('info', 'fas fa-trash', 'Request deleted');
        renderAll();
    } catch (err) {
        showToast('info', 'fas fa-circle-info', err.message || 'Could not delete request.');
    }
}

/* ---------------------------------------------------------------
   Master render
   --------------------------------------------------------------- */
function renderAll() {
    const all = loadRequests();
    const list = filteredRequests();
    document.getElementById('recordsMeta').textContent = `${list.length} of ${all.length} request${all.length === 1 ? '' : 's'}`;
    renderKpis(all);
    renderTable(list);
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

    populateStatusSelect();
    document.getElementById('statusFilter').innerHTML = '<option value="all">All Statuses</option>' + STATUSES.map((s) => `<option value="${escapeHtml(s)}">${escapeHtml(s)}</option>`).join('');

    document.getElementById('searchInput').addEventListener('input', (e) => { state.search = e.target.value; renderAll(); });
    document.getElementById('statusFilter').addEventListener('change', (e) => { state.statusFilter = e.target.value; renderAll(); });
    document.getElementById('btnResetFilters').addEventListener('click', () => {
        state.search = ''; state.statusFilter = 'all';
        document.getElementById('searchInput').value = '';
        document.getElementById('statusFilter').value = 'all';
        renderAll();
    });

    document.getElementById('processClose').addEventListener('click', closeProcessModal);
    document.getElementById('modalProcess').addEventListener('click', (e) => { if (e.target.id === 'modalProcess') closeProcessModal(); });
    document.getElementById('btnSaveStatus').addEventListener('click', saveStatusAndNote);
    document.getElementById('btnSendWhatsapp').addEventListener('click', sendViaWhatsapp);
    document.getElementById('btnSendEmail').addEventListener('click', sendViaEmail);

    document.getElementById('delCancel').addEventListener('click', () => {
        state.pendingDeleteId = null;
        document.getElementById('modalDelete').classList.remove('active');
    });
    document.getElementById('delConfirm').addEventListener('click', confirmDelete);

    try {
        await refreshRequests();
    } catch (err) {
        showToast('info', 'fas fa-circle-info', err.message || 'Could not load RTI requests from the server.');
    }
    renderAll();
});
