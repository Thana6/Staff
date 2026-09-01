/**
 * Batticaloa Municipal Council — Token Management Dashboard
 *
 * Backed by the real `staff` database via staff_backend/api/tokens_*.php and
 * token_create.php — NOT localStorage. This matters here specifically
 * (unlike a purely single-user module) because three pages need to agree on
 * the same live queue from different physical PCs at the same time:
 *  - This dashboard (issue tokens from the front desk, monitor/manage).
 *  - counter.html — the per-branch operator console (call next, complete).
 *  - ../../TokenDisplay.html — the public waiting-room TV board.
 * localStorage is per-browser and can't do that; the API + a 10s poll here
 * (and counter.js's own 5s poll) is what keeps all three in sync instead.
 *
 * BRANCHES / SERVICE_BRANCH_MAP / SERVICES / getBranch() come from
 * ../../assets/branches-data.js (loaded before this file) — the single
 * source of truth for the council's branch & service directory, shared
 * with counter.js and TokenDisplay.html so all three always agree.
 */

const API_BASE = '../../../staff_backend/api/';
const OUTCOME_LABELS = { completed: 'Completed', pending: 'Pending', visit_again: 'Visit Again', doc_insufficient: 'Document Not Enough', other: 'Other' };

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

// ── Data cache ──────────────────────────────────────────────────────────────
let TOKENS = [];
let ACTIVITY = [];
function loadTokens() { return TOKENS; }
function loadActivity() { return ACTIVITY; }
/** Looks up a token by id — String()-coerced on both sides because `id` here
 *  always arrives as a string (it's read out of an inline onclick="...('id')"
 *  attribute), while TOKENS[].id came back from tokens_list.php as a native
 *  JSON number (PDO native-typed fetch, not stringified). */
function findToken(id) { return loadTokens().find((x) => String(x.id) === String(id)); }
async function refreshTokensCache() { TOKENS = await apiGet('tokens_list.php'); }
async function refreshActivityCache() { ACTIVITY = await apiGet('tokens_activity_list.php'); }

function todayISO() {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

// ── Filter + pagination state ──────────────────────────────────────────────
const state = { date: 'all', branch: 'all', status: 'all', outcome: 'all', search: '', page: 1, pageSize: 10, waitingOnly: false };
let charts = {};
let activeTokenId = null;
let selectedOutcome = null;
let pendingDeleteId = null;

// ── Clock ───────────────────────────────────────────────────────────────────
function updateDateTime() {
    const now = new Date();
    const opts = { weekday: 'short', year: 'numeric', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Colombo' };
    document.getElementById('datetime').textContent = now.toLocaleString('en-GB', opts);
}

// ── Toast ───────────────────────────────────────────────────────────────────
function showToast(message, type = 'info') {
    const container = document.getElementById('toastContainer');
    const toast = document.createElement('div');
    toast.className = `toast ${type}`;
    const icon = type === 'success' ? 'fa-check-circle' : 'fa-info-circle';
    toast.innerHTML = `<i class="fas ${icon}"></i> ${message}`;
    container.appendChild(toast);
    setTimeout(() => {
        toast.style.animation = 'toastOut 0.3s ease-in forwards';
        setTimeout(() => toast.remove(), 300);
    }, 3200);
}

// ── Helpers ─────────────────────────────────────────────────────────────────
function escapeHtml(str) {
    const div = document.createElement('div');
    div.textContent = str == null ? '' : str;
    return div.innerHTML;
}
function statusLabel(s) { return { waiting: 'Waiting', called: 'Now Serving', done: 'Done' }[s]; }
function isWaitingLong(t) {
    if (t.status !== 'waiting') return false;
    return (Date.now() - new Date(t.createdAt).getTime()) > 30 * 60 * 1000;
}

// ── Setup selects ───────────────────────────────────────────────────────────
function populateServiceSelect() {
    document.getElementById('i-service').innerHTML = SERVICES.map((s) => `<option value="${escapeHtml(s)}">${escapeHtml(s)}</option>`).join('');
}
function updateBranchPreview() {
    const service = document.getElementById('i-service').value;
    const branchCode = SERVICE_BRANCH_MAP[service];
    const b = BRANCHES[branchCode];
    const preview = document.getElementById('branchPreview');
    if (!b) { preview.classList.remove('visible'); return; }
    preview.classList.add('visible');
    document.getElementById('branchPreviewDot').style.background = b.color;
    document.getElementById('branchPreviewText').textContent = `${b.name} — ${b.counter}`;
}
function populateFilters() {
    const days = Array.from(new Set(loadTokens().map((t) => t.createdAt.slice(0, 10)))).sort().reverse();
    const dateSelect = document.getElementById('f-date');
    const prevDate = dateSelect.value || 'all';
    dateSelect.innerHTML = '<option value="all">All Time</option>' +
        days.map((d) => `<option value="${d}">${new Date(d + 'T00:00:00').toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' })}</option>`).join('');
    dateSelect.value = (prevDate === 'all' || days.includes(prevDate)) ? prevDate : 'all';

    const branchSelect = document.getElementById('f-branch');
    if (!branchSelect.options.length || branchSelect.options.length === 1) {
        branchSelect.innerHTML = '<option value="all">All Branches</option>' +
            Object.entries(BRANCHES).map(([code, b]) => `<option value="${code}">${b.name}</option>`).join('');
    }
}

// ── Issue Token (frequent action) ───────────────────────────────────────────
async function handleIssueSubmit(e) {
    e.preventDefault();
    const name = document.getElementById('i-name').value.trim();
    const phone = document.getElementById('i-phone').value.trim();
    const nic = document.getElementById('i-nic').value.trim();
    const service = document.getElementById('i-service').value;
    const branchCode = SERVICE_BRANCH_MAP[service];

    if (!name || !phone || !service || !branchCode) {
        showToast('Please fill Citizen Name, Phone and Service.', 'info');
        return;
    }

    try {
        const created = await apiPost('token_create.php', { name, nic, phone, service });

        document.getElementById('issuedBannerText').textContent = `${created.tokenId} issued — ${BRANCHES[created.branchCode].name}`;
        document.getElementById('issuedBanner').classList.add('visible');
        setTimeout(() => document.getElementById('issuedBanner').classList.remove('visible'), 4000);

        document.getElementById('issueForm').reset();
        updateBranchPreview();
        showToast(`${created.tokenId} issued for ${BRANCHES[created.branchCode].name}`, 'success');
        await refreshAll();

        const t = loadTokens().find((x) => x.tokenId === created.tokenId);
        if (t) printTokenSlip(t.id);
    } catch (err) {
        showToast(err.message || 'Could not issue token', 'info');
    }
}

// ── Print token slip (auto-triggered right after Issue Token; also
//    reusable as a manual "reprint" from any row in the table below) ───────
/**
 * Prints via a throwaway hidden <iframe> with its own tiny, self-contained
 * document — NOT the old "hide the rest of the dashboard with @media print
 * CSS" approach. That kept breaking in different ways (extra blank pages,
 * then a genuinely blank slip) depending on the browser's *interactive*
 * print-preview pipeline specifically, even after the CSS was verified
 * correct via headless print-to-pdf — something about this page's own
 * layout (sticky sidebar, its size/complexity) seems to trip up that
 * pipeline in a way a full page reload doesn't reproduce. An iframe with
 * nothing in it but the slip's own markup and a handful of hardcoded rules
 * can't be affected by any of that, by construction.
 */
function printTokenSlip(id) {
    const t = findToken(id);
    if (!t) return;
    const b = getBranch(t.branchCode);
    const issued = new Date(t.createdAt).toLocaleString('en-GB', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });

    // Render the QR code into a detached, off-DOM container first so it can
    // be handed to the iframe as a plain <img> (a fresh QRCode() call inside
    // the iframe would need the qrcodejs script loaded there too).
    let qrHtml = '';
    if (window.QRCode) {
        const qrHolder = document.createElement('div');
        new QRCode(qrHolder, {
            text: `Token: ${t.tokenId}\nName: ${t.name}\nNIC: ${t.nic || '-'}\nPhone: ${t.phone}\nService: ${t.service}`,
            width: 130, height: 130, colorDark: b.color, colorLight: '#ffffff',
        });
        const canvas = qrHolder.querySelector('canvas');
        qrHtml = canvas ? `<img src="${canvas.toDataURL('image/png')}" width="130" height="130" alt="">` : qrHolder.innerHTML;
    }

    const slipHtml = `
        <div class="token-slip-ticket">
            <div class="token-slip-header">
                <div class="ts-council">Batticaloa Municipal Council</div>
                <div class="ts-branch">${escapeHtml(b.name)}</div>
                <div class="ts-counter">${escapeHtml(b.counter)}</div>
            </div>
            <div class="token-slip-id-label">Your Token Number</div>
            <div class="token-slip-id">${escapeHtml(t.tokenId)}</div>
            <div class="token-slip-qr">${qrHtml}</div>
            <div class="token-slip-detail"><label>Name:</label><span>${escapeHtml(t.name)}</span></div>
            <div class="token-slip-detail"><label>NIC:</label><span>${escapeHtml(t.nic || '—')}</span></div>
            <div class="token-slip-detail"><label>Phone:</label><span>${escapeHtml(t.phone)}</span></div>
            <div class="token-slip-detail"><label>Service:</label><span>${escapeHtml(t.service)}</span></div>
            <div class="token-slip-detail"><label>Issued:</label><span>${escapeHtml(issued)}</span></div>
            <div class="token-slip-footer">Please keep this token and wait for your number to be called.</div>
        </div>
    `;

    const iframe = document.createElement('iframe');
    iframe.style.cssText = 'position:fixed; right:0; bottom:0; width:0; height:0; border:0; visibility:hidden;';
    document.body.appendChild(iframe);

    const doc = iframe.contentWindow.document;
    doc.open();
    // Colors hardcoded (not var(--primary) etc.) — this document has no
    // access to the host page's :root custom properties, it's a completely
    // separate document tree.
    doc.write(`<!DOCTYPE html><html><head><meta charset="UTF-8"><title>${escapeHtml(t.tokenId)}</title><style>
        * { margin: 0; padding: 0; box-sizing: border-box; }
        body { font-family: 'Inter', Arial, sans-serif; }
        .token-slip-ticket { width: 100%; max-width: 380px; margin: 0 auto; padding: 22px; border: 2px solid #1a2e5a; border-radius: 10px; background: #fff; text-align: center; }
        .token-slip-header { padding-bottom: 12px; margin-bottom: 12px; border-bottom: 1px dashed #ccc; }
        .token-slip-header .ts-council { font-weight: 800; color: #1a2e5a; font-size: 0.92rem; }
        .token-slip-header .ts-branch { font-family: Georgia, serif; color: #1a2e5a; font-size: 1.15rem; margin-top: 5px; }
        .token-slip-header .ts-counter { color: #5a6a85; font-size: 0.8rem; }
        .token-slip-id-label { font-size: 0.74rem; text-transform: uppercase; letter-spacing: 1.2px; color: #8a96ab; font-weight: 700; margin-top: 8px; }
        .token-slip-id { font-family: 'Courier New', monospace; font-size: 3.3rem; font-weight: 800; color: #1a2e5a; line-height: 1.1; margin: 4px 0 12px; }
        .token-slip-qr { display: flex; justify-content: center; margin: 8px 0 14px; }
        .token-slip-detail { display: flex; justify-content: space-between; gap: 12px; font-size: 0.85rem; padding: 5px 2px; border-bottom: 1px dotted #e2e2e2; text-align: left; }
        .token-slip-detail label { font-weight: 700; color: #555; flex-shrink: 0; }
        .token-slip-detail span { color: #111; text-align: right; word-break: break-word; }
        .token-slip-footer { margin-top: 14px; font-size: 0.77rem; color: #5a6a85; font-style: italic; }
        @page { margin: 10mm; }
    </style></head><body>${slipHtml}</body></html>`);
    doc.close();

    // Give the injected image a beat to decode before snapshotting for print.
    setTimeout(() => {
        iframe.contentWindow.focus();
        iframe.contentWindow.print();
        setTimeout(() => iframe.remove(), 1000);
    }, 250);
}

// ── Derived / filters ───────────────────────────────────────────────────────
function getFiltered() {
    return loadTokens().filter((t) => {
        if (state.waitingOnly && !isWaitingLong(t)) return false;
        if (state.date !== 'all' && t.createdAt.slice(0, 10) !== state.date) return false;
        if (state.branch !== 'all' && t.branchCode !== state.branch) return false;
        if (state.status !== 'all' && t.status !== state.status) return false;
        if (state.outcome !== 'all' && t.outcome !== state.outcome) return false;
        if (state.search) {
            const q = state.search.toLowerCase();
            if (!t.tokenId.toLowerCase().includes(q) && !t.name.toLowerCase().includes(q) && !String(t.nic || '').toLowerCase().includes(q) && !t.phone.includes(q)) return false;
        }
        return true;
    }).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

// ── KPIs ────────────────────────────────────────────────────────────────────
function renderKpis() {
    const today = todayISO();
    const all = loadTokens();
    const todays = all.filter((t) => t.createdAt.slice(0, 10) === today);

    document.getElementById('kpi-total').textContent = todays.length;
    document.getElementById('kpi-waiting').textContent = todays.filter((t) => t.status === 'waiting').length;
    document.getElementById('kpi-called').textContent = todays.filter((t) => t.status === 'called').length;
    const done = todays.filter((t) => t.status === 'done');
    document.getElementById('kpi-done').textContent = done.length;
    const completed = done.filter((t) => t.outcome === 'completed').length;
    const rate = done.length ? Math.round((completed / done.length) * 100) : 0;
    document.getElementById('kpi-done-rate').textContent = `${rate}% fully completed`;

    const waitingLong = all.filter(isWaitingLong);
    document.getElementById('overdue-count').textContent = waitingLong.length;
    document.getElementById('overdue-banner').classList.toggle('hidden', waitingLong.length === 0);
}

// ── Branch overview ("Now Serving" board) ───────────────────────────────────
function renderBranchGrid() {
    const all = loadTokens();
    const grid = document.getElementById('branch-grid');
    grid.innerHTML = Object.entries(BRANCHES).map(([code, b]) => {
        const branchTokens = all.filter((t) => t.branchCode === code);
        const waitingCount = branchTokens.filter((t) => t.status === 'waiting').length;
        const nowServing = branchTokens.filter((t) => t.status === 'called').sort((a, b2) => b2.createdAt.localeCompare(a.createdAt))[0];
        return `
            <div class="branch-card ${state.branch === code ? 'active-filter' : ''}" style="--branch-color:${b.color};" data-branch="${code}" title="Show ${escapeHtml(b.name)} tokens">
                <div class="b-name">${escapeHtml(b.name)}</div>
                <div class="b-counter">${escapeHtml(b.counter)}</div>
                <div class="b-serving-label">Now Serving</div>
                <div class="b-serving-value ${nowServing ? '' : 'empty'}">${nowServing ? nowServing.tokenId : 'No one currently'}</div>
                <div class="b-waiting"><i class="fas fa-user-clock"></i> <strong>${waitingCount}</strong> waiting</div>
            </div>
        `;
    }).join('');
    grid.querySelectorAll('[data-branch]').forEach((card) => card.addEventListener('click', () => filterByBranch(card.dataset.branch)));
}

// ── Charts ──────────────────────────────────────────────────────────────────
function renderBranchChart() {
    if (typeof Chart === 'undefined') return;
    const all = loadTokens();
    const counts = {};
    Object.keys(BRANCHES).forEach((c) => { counts[c] = 0; });
    all.forEach((t) => { if (counts[t.branchCode] !== undefined) counts[t.branchCode]++; });
    if (charts.branch) charts.branch.destroy();
    charts.branch = new Chart(document.getElementById('branchChart'), {
        type: 'bar',
        data: {
            labels: Object.keys(counts).map((c) => BRANCHES[c].name),
            datasets: [{ data: Object.values(counts), backgroundColor: Object.keys(counts).map((c) => BRANCHES[c].color), borderRadius: 5, maxBarThickness: 26 }],
        },
        options: {
            responsive: true, maintainAspectRatio: false,
            plugins: { legend: { display: false } },
            scales: { x: { ticks: { font: { size: 10 } }, grid: { display: false } }, y: { beginAtZero: true, ticks: { precision: 0, font: { size: 10 } }, grid: { color: '#eef1f6' } } },
        },
    });
}

function renderOutcomeChart() {
    if (typeof Chart === 'undefined') return;
    const all = loadTokens();
    const counts = { completed: 0, pending: 0, visit_again: 0, doc_insufficient: 0, other: 0 };
    all.forEach((t) => { if (t.outcome) counts[t.outcome]++; });
    if (charts.outcome) charts.outcome.destroy();
    charts.outcome = new Chart(document.getElementById('outcomeChart'), {
        type: 'doughnut',
        data: {
            labels: Object.values(OUTCOME_LABELS),
            datasets: [{ data: Object.keys(OUTCOME_LABELS).map((k) => counts[k]), backgroundColor: ['#2e7d4f', '#2980b9', '#e67e22', '#c0392b', '#6c4fa1'], borderWidth: 2, borderColor: '#fff' }],
        },
        options: { responsive: true, maintainAspectRatio: false, cutout: '62%', plugins: { legend: { position: 'bottom', labels: { usePointStyle: true, boxWidth: 8, font: { family: 'Inter', size: 10 } } } } },
    });
}

function renderAllCharts() {
    renderBranchChart();
    renderOutcomeChart();
}

// ── Activity feed (messages sent after completion) ─────────────────────────
function timeAgo(iso) {
    const secs = Math.floor((Date.now() - new Date(iso).getTime()) / 1000);
    if (secs < 60) return 'just now';
    const mins = Math.floor(secs / 60);
    if (mins < 60) return `${mins}m ago`;
    const hrs = Math.floor(mins / 60);
    if (hrs < 24) return `${hrs}h ago`;
    return `${Math.floor(hrs / 24)}d ago`;
}
function renderActivity() {
    const feed = document.getElementById('activity-feed');
    const items = loadActivity();
    if (!items.length) {
        feed.innerHTML = '<div class="activity-empty">No messages sent yet — completing a token sends one automatically.</div>';
        return;
    }
    feed.innerHTML = items.slice(0, 10).map((a) => `
        <div class="activity-row">
            <span class="activity-dot out-${a.outcome}"></span>
            <span class="a-ref">${escapeHtml(a.tokenId)}</span>
            <span class="a-text"><i class="fab fa-whatsapp a-icon"></i> ${escapeHtml(a.message)}</span>
            <span class="a-time">${timeAgo(a.at)}</span>
        </div>
    `).join('');
}

// ── Table ───────────────────────────────────────────────────────────────────
function renderTable() {
    const filtered = getFiltered();
    const totalPages = Math.max(1, Math.ceil(filtered.length / state.pageSize));
    state.page = Math.min(state.page, totalPages);
    const startIdx = (state.page - 1) * state.pageSize;
    const pageItems = filtered.slice(startIdx, startIdx + state.pageSize);

    document.getElementById('table-count').textContent = `${filtered.length} record${filtered.length === 1 ? '' : 's'}`;

    const tbody = document.getElementById('table-body');
    if (!pageItems.length) {
        tbody.innerHTML = `<tr><td colspan="7" style="text-align:center;padding:40px;color:var(--text-light);">No tokens match these filters.</td></tr>`;
    } else {
        tbody.innerHTML = pageItems.map((t) => {
            const b = getBranch(t.branchCode);
            const created = new Date(t.createdAt);
            return `
            <tr>
                <td class="ref-cell">${escapeHtml(t.tokenId)}<br><span style="font-weight:400;color:var(--text-light);font-size:0.72rem;">${created.toLocaleDateString('en-GB', { day: '2-digit', month: 'short' })}, ${created.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })}${isWaitingLong(t) ? '<span class="overdue-flag">LONG WAIT</span>' : ''}</span></td>
                <td class="cat-cell">${escapeHtml(t.name)}<small>${escapeHtml(t.phone)}</small></td>
                <td class="cat-cell">${escapeHtml(t.service)}</td>
                <td><span class="badge branch-badge" style="background:${b.color};">${escapeHtml(b.name)}</span></td>
                <td><span class="badge status-${t.status}">${statusLabel(t.status)}</span></td>
                <td>${t.outcome ? `<span class="badge out-${t.outcome}">${OUTCOME_LABELS[t.outcome]}</span>` : '<span style="color:var(--text-light);">&mdash;</span>'}</td>
                <td>
                    <div class="action-cell">
                        <button class="icon-btn call" title="Call to counter" onclick="callToken('${t.id}')" ${t.status !== 'waiting' ? 'disabled' : ''}><i class="fas fa-volume-high"></i></button>
                        <button class="icon-btn done" title="Complete / Done" onclick="openDone('${t.id}')" ${t.status === 'done' ? 'disabled' : ''}><i class="fas fa-flag-checkered"></i></button>
                        <button class="icon-btn whatsapp" title="Send WhatsApp update" onclick="sendWhatsApp('${t.id}')"><i class="fab fa-whatsapp"></i></button>
                        <button class="icon-btn view" title="View details" onclick="openView('${t.id}')"><i class="fas fa-eye"></i></button>
                        <button class="icon-btn print" title="Reprint token slip" onclick="printTokenSlip('${t.id}')"><i class="fas fa-print"></i></button>
                    </div>
                </td>
            </tr>
        `;
        }).join('');
    }

    document.getElementById('page-info').textContent = filtered.length
        ? `Showing ${startIdx + 1}-${Math.min(startIdx + state.pageSize, filtered.length)} of ${filtered.length}`
        : 'Showing 0-0 of 0';

    syncFilterHighlights();

    const pageBtns = document.getElementById('page-btns');
    let btns = `<button ${state.page === 1 ? 'disabled' : ''} onclick="gotoPage(${state.page - 1})"><i class="fas fa-chevron-left"></i></button>`;
    for (let p = 1; p <= totalPages; p++) {
        if (p === 1 || p === totalPages || Math.abs(p - state.page) <= 1) {
            btns += `<button class="${p === state.page ? 'active' : ''}" onclick="gotoPage(${p})">${p}</button>`;
        } else if (Math.abs(p - state.page) === 2) {
            btns += `<button disabled>&hellip;</button>`;
        }
    }
    btns += `<button ${state.page === totalPages ? 'disabled' : ''} onclick="gotoPage(${state.page + 1})"><i class="fas fa-chevron-right"></i></button>`;
    pageBtns.innerHTML = btns;
}
function gotoPage(p) { state.page = p; renderTable(); }

// ── Clickable KPI cards / branch cards act as quick filters ────────────────
function syncFilterUI() {
    document.getElementById('f-date').value = state.date;
    document.getElementById('f-branch').value = state.branch;
    document.getElementById('f-status').value = state.status;
    document.getElementById('f-outcome').value = state.outcome;
    document.getElementById('f-search').value = state.search;
}
/** Highlights whichever KPI card matches the current filter — kept in
 *  sync on every renderTable() call, whether the filter changed via a
 *  card click or the filter-bar selects directly. */
function syncFilterHighlights() {
    document.querySelectorAll('.kpi-card[data-filter-status]').forEach((card) => {
        const fs = card.dataset.filterStatus;
        const active = fs === 'all' ? (state.status === 'all' && state.branch === 'all' && !state.waitingOnly) : state.status === fs;
        card.classList.toggle('active-filter', active);
    });
}
function resetFilterState() {
    state.date = 'all'; state.branch = 'all'; state.status = 'all'; state.outcome = 'all'; state.search = ''; state.waitingOnly = false; state.page = 1;
}
function filterByStatus(status) {
    resetFilterState();
    state.status = status;
    syncFilterUI();
    renderTable();
    renderBranchGrid();
    document.querySelector('.table-card').scrollIntoView({ behavior: 'smooth' });
}
function filterByBranch(code) {
    resetFilterState();
    state.branch = code;
    syncFilterUI();
    renderTable();
    renderBranchGrid();
    document.querySelector('.table-card').scrollIntoView({ behavior: 'smooth' });
    showToast(`Showing ${getBranch(code).name} tokens`, 'info');
}

// ── Refresh everything (re-fetches from the server, then redraws) ──────────
async function refreshAll() {
    await Promise.all([refreshTokensCache(), refreshActivityCache()]);
    populateFilters();
    renderKpis();
    renderBranchGrid();
    renderAllCharts();
    renderActivity();
    renderTable();
}

// ── Actions: Call ───────────────────────────────────────────────────────────
async function callToken(id) {
    const t = findToken(id);
    if (!t) return;
    try {
        // Sent as BOTH id and tokenId — the live server's tokens_call.php
        // has been observed expecting each of these at different times
        // (looks like the local staff_backend/ source here and whatever's
        // actually deployed have drifted and been re-synced mid-flight).
        // require_fields() only checks presence, so sending both is
        // harmless and keeps this call working across either version.
        await apiPost('tokens_call.php', { id: t.id, tokenId: t.tokenId });
        await refreshAll();
        showToast(`${t.tokenId} called to ${getBranch(t.branchCode).counter}`, 'success');
    } catch (err) {
        showToast(err.message || 'Could not call token', 'info');
    }
}

// ── Actions: WhatsApp ───────────────────────────────────────────────────────
function statusMessage(t) {
    if (t.status !== 'done') {
        const phrase = t.status === 'called' ? 'is now being served — please proceed to the counter' : 'is in the queue, waiting to be called';
        return `Hello ${t.name}, this is Batticaloa Municipal Council. Your token ${t.tokenId} (${t.service}) ${phrase}.`;
    }
    const base = {
        completed: `Your request (Token ${t.tokenId}, ${t.service}) has been completed. Thank you for visiting Batticaloa Municipal Council.\n\nRate our Services on https://batticaloa.mc.gov.lk/mcweb/Feedback`,
        pending: `Your request (Token ${t.tokenId}, ${t.service}) is still being processed. We will update you once it's ready.`,
        visit_again: `Please visit the ${getBranch(t.branchCode).name} counter again regarding Token ${t.tokenId} (${t.service}).`,
        doc_insufficient: `Your submitted documents for Token ${t.tokenId} (${t.service}) were insufficient.${t.outcomeNote ? ' Please bring: ' + t.outcomeNote + '.' : ''}`,
        other: t.outcomeNote || `There's an update on your Token ${t.tokenId} (${t.service}) — please contact the council office.`,
    };
    return `Hello ${t.name}, this is Batticaloa Municipal Council. ${base[t.outcome]}`;
}

// wa.me needs the full international number with NO leading zero — stored
// phone numbers are inconsistently "0771234567" (local), "771234567" (bare,
// no prefix), or "94771234567" (already international), so a naive
// digit-strip alone produces an invalid link for the local-format majority —
// that's what "opens WhatsApp but doesn't land on that contact" actually was.
function toWhatsAppNumber(raw) {
    let digits = (raw || '').replace(/\D/g, '');
    if (digits.startsWith('94')) digits = digits.slice(2);
    else if (digits.startsWith('0')) digits = digits.slice(1);
    return '94' + digits;
}

async function sendWhatsApp(id) {
    const t = findToken(id);
    if (!t) return;
    const message = statusMessage(t);
    const phone = toWhatsAppNumber(t.phone);
    const url = `https://wa.me/${phone}?text=${encodeURIComponent(message)}`;
    window.open(url, '_blank', 'noopener');
    showToast(`WhatsApp opened for ${t.tokenId}`, 'success');
    if (t.status === 'done') {
        try {
            await apiPost('tokens_log_message.php', { tokenId: t.tokenId, outcome: t.outcome || 'other', message });
            await refreshActivityCache();
            renderActivity();
        } catch (err) {
            console.warn('Could not log WhatsApp activity', err);
        }
    }
}

// ── Actions: Done (branch closes the token with an outcome) ────────────────
function openDone(id) {
    activeTokenId = id;
    selectedOutcome = null;
    const t = findToken(id);
    if (!t) return;
    document.getElementById('done-ref-label').textContent = `Token: ${t.tokenId} — ${t.name} — ${t.service}`;
    document.querySelectorAll('.outcome-pill').forEach((p) => p.classList.remove('selected'));
    document.getElementById('outcome-note').value = '';
    document.getElementById('outcome-note-wrap').classList.remove('visible');
    document.getElementById('modal-done').classList.add('active');
}

async function confirmDone() {
    const t = findToken(activeTokenId);
    if (!t || !selectedOutcome) {
        showToast('Please choose an outcome first.', 'info');
        return;
    }
    const outcomeNote = document.getElementById('outcome-note').value.trim() || null;

    try {
        // Both id and tokenId — see the comment in callToken() above.
        await apiPost('tokens_done.php', { id: t.id, tokenId: t.tokenId, outcome: selectedOutcome, outcomeNote });
        closeModal('modal-done');

        // Compose the notification from the token's post-close state directly
        // (rather than waiting on refreshAll()) so it's ready before the
        // WhatsApp link opens below.
        const updated = { ...t, status: 'done', outcome: selectedOutcome, outcomeNote, doneAt: new Date().toISOString() };
        const message = statusMessage(updated);
        try {
            await apiPost('tokens_log_message.php', { tokenId: t.tokenId, outcome: selectedOutcome, message });
        } catch (err) {
            console.warn('Could not log WhatsApp activity', err);
        }

        await refreshAll();
        showToast(`${t.tokenId} marked ${OUTCOME_LABELS[selectedOutcome]} — opening WhatsApp to notify citizen`, 'success');

        const phone = toWhatsAppNumber(t.phone);
        window.open(`https://wa.me/${phone}?text=${encodeURIComponent(message)}`, '_blank', 'noopener');
    } catch (err) {
        showToast(err.message || 'Could not close token', 'info');
    }
}

// ── Actions: View ───────────────────────────────────────────────────────────
function openView(id) {
    activeTokenId = id;
    const t = findToken(id);
    if (!t) return;
    const b = getBranch(t.branchCode);
    document.getElementById('view-ref-label').textContent = `Token: ${t.tokenId}`;
    document.getElementById('view-detail-grid').innerHTML = `
        <div class="detail-label">Citizen</div><div class="detail-value">${escapeHtml(t.name)}${t.nic ? ' (NIC ' + escapeHtml(t.nic) + ')' : ''}</div>
        <div class="detail-label">Phone</div><div class="detail-value">${escapeHtml(t.phone)}</div>
        <div class="detail-label">Service</div><div class="detail-value">${escapeHtml(t.service)}</div>
        <div class="detail-label">Branch</div><div class="detail-value">${escapeHtml(b.name)} — ${escapeHtml(b.counter)}</div>
        <div class="detail-label">Status</div><div class="detail-value">${statusLabel(t.status)}</div>
        <div class="detail-label">Outcome</div><div class="detail-value">${t.outcome ? OUTCOME_LABELS[t.outcome] : 'Not yet closed'}${t.outcomeNote ? ' — ' + escapeHtml(t.outcomeNote) : ''}</div>
        <div class="detail-label">Issued</div><div class="detail-value">${new Date(t.createdAt).toLocaleString('en-GB', { day: '2-digit', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit' })}</div>
    `;
    document.getElementById('modal-view').classList.add('active');
}

// ── Actions: Delete ──────────────────────────────────────────────────────────
function requestDelete(id) {
    pendingDeleteId = id;
    document.getElementById('modal-delete').classList.add('active');
}
async function confirmDeleteToken() {
    if (!pendingDeleteId) return;
    const t = findToken(pendingDeleteId);
    if (!t) return;
    try {
        // Both id and tokenId — see the comment in callToken() above.
        await apiPost('tokens_delete.php', { id: t.id, tokenId: t.tokenId });
        closeModal('modal-delete');
        closeModal('modal-view');
        showToast('Token deleted', 'info');
        pendingDeleteId = null;
        await refreshAll();
    } catch (err) {
        showToast(err.message || 'Could not delete token', 'info');
    }
}

// ── Modal close ──────────────────────────────────────────────────────────────
function closeModal(id) { document.getElementById(id).classList.remove('active'); }

// ── Export CSV ───────────────────────────────────────────────────────────────
function exportCsv() {
    const rows = getFiltered();
    const header = ['Token ID', 'Name', 'NIC', 'Phone', 'Service', 'Branch', 'Status', 'Outcome', 'Note', 'Created'];
    const lines = [header.join(',')];
    rows.forEach((t) => {
        const row = [t.tokenId, `"${t.name}"`, t.nic || '', t.phone, `"${t.service}"`, getBranch(t.branchCode).name, t.status, t.outcome || '', `"${t.outcomeNote || ''}"`, t.createdAt];
        lines.push(row.join(','));
    });
    const blob = new Blob([lines.join('\n')], { type: 'text/csv' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `bmc-tokens-${todayISO()}.csv`;
    a.click();
    URL.revokeObjectURL(url);
    showToast('CSV exported', 'success');
}

// ── Wire up ──────────────────────────────────────────────────────────────────
document.addEventListener('DOMContentLoaded', async () => {
    updateDateTime();
    setInterval(updateDateTime, 60000);
    // Picks up tokens/calls/completions made from the Counter Console or a
    // different front-desk PC — see the header comment for why this has to
    // be a server round trip rather than a localStorage read.
    setInterval(() => { refreshAll().catch((err) => console.warn('Token refresh failed', err)); }, 10000);

    populateServiceSelect();
    updateBranchPreview();

    document.getElementById('issueForm').addEventListener('submit', handleIssueSubmit);
    document.getElementById('i-service').addEventListener('change', updateBranchPreview);
    document.getElementById('btnToggleSidebar').addEventListener('click', () => document.getElementById('shell').classList.toggle('sidebar-collapsed'));

    document.getElementById('f-date').addEventListener('change', (e) => { state.date = e.target.value; state.page = 1; renderTable(); });
    document.getElementById('f-branch').addEventListener('change', (e) => { state.branch = e.target.value; state.page = 1; renderTable(); renderBranchGrid(); });
    document.getElementById('f-status').addEventListener('change', (e) => { state.status = e.target.value; state.page = 1; renderTable(); });
    document.getElementById('f-outcome').addEventListener('change', (e) => { state.outcome = e.target.value; state.page = 1; renderTable(); });
    document.getElementById('f-search').addEventListener('input', (e) => { state.search = e.target.value.trim(); state.page = 1; renderTable(); });

    document.getElementById('reset-filters').addEventListener('click', () => {
        resetFilterState();
        syncFilterUI();
        renderTable();
        renderBranchGrid();
    });

    document.getElementById('export-csv').addEventListener('click', exportCsv);

    document.getElementById('overdue-action').addEventListener('click', () => {
        resetFilterState();
        state.waitingOnly = true;
        syncFilterUI();
        renderTable();
        document.querySelector('.table-card').scrollIntoView({ behavior: 'smooth' });
        showToast('Showing tokens waiting more than 30 minutes', 'info');
    });

    // Clickable KPI cards — each acts as a quick filter on the table below.
    document.querySelectorAll('.kpi-card[data-filter-status]').forEach((card) => {
        card.addEventListener('click', () => filterByStatus(card.dataset.filterStatus));
    });

    document.getElementById('outcome-grid').addEventListener('click', (e) => {
        const pill = e.target.closest('.outcome-pill');
        if (!pill) return;
        document.querySelectorAll('.outcome-pill').forEach((p) => p.classList.remove('selected'));
        pill.classList.add('selected');
        selectedOutcome = pill.dataset.outcome;
        const noteWrap = document.getElementById('outcome-note-wrap');
        noteWrap.classList.toggle('visible', selectedOutcome === 'other' || selectedOutcome === 'doc_insufficient' || selectedOutcome === 'visit_again');
    });
    document.getElementById('done-confirm').addEventListener('click', confirmDone);
    document.getElementById('btnDeleteFromView').addEventListener('click', () => requestDelete(activeTokenId));
    document.getElementById('delete-confirm').addEventListener('click', confirmDeleteToken);

    document.querySelectorAll('[data-close]').forEach((btn) => {
        btn.addEventListener('click', () => closeModal(btn.dataset.close));
    });
    document.querySelectorAll('.modal-overlay').forEach((overlay) => {
        overlay.addEventListener('click', (e) => { if (e.target === overlay) overlay.classList.remove('active'); });
    });

    try {
        await refreshAll();
    } catch (err) {
        showToast(err.message || 'Failed to load token data', 'info');
    }
});
