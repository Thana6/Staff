/**
 * Batticaloa Municipal Council — Counter Console.
 *
 * Backed by the real `staff` database via staff_backend/api/tokens_*.php —
 * NOT localStorage. This is the physically separate PC at each counter, so
 * it has to learn about tokens issued from the front-desk dashboard (and
 * vice versa) over the network, not a browser-local store; a 5s poll here
 * keeps it in sync with app.js's own 10s poll and the public TV board.
 *
 * Each physical counter picks its own branch once; the choice is
 * remembered per-browser (bmc_counter_branch, a genuinely local UI
 * preference — not shared queue state, so this one key still belongs in
 * localStorage) so reloading the page at that counter's PC keeps it on the
 * right branch.
 *
 * BRANCHES / getBranch() come from ../../assets/branches-data.js
 * (loaded before this file) — the single source of truth for the
 * council's branch directory, shared with app.js and TokenDisplay.html.
 */

const API_BASE = '../../../staff_backend/api/';
const BRANCH_PREF_KEY = 'bmc_counter_branch';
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
function loadTokens() { return TOKENS; }
async function refreshTokensCache() { TOKENS = await apiGet('tokens_list.php'); }

function escapeHtml(str) {
    const div = document.createElement('div');
    div.textContent = str == null ? '' : str;
    return div.innerHTML;
}

let currentBranch = localStorage.getItem(BRANCH_PREF_KEY) || '';
let activeTokenId = null;
let selectedOutcome = null;

function updateDateTime() {
    const opts = { weekday: 'short', year: 'numeric', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Colombo' };
    document.getElementById('datetime').textContent = new Date().toLocaleString('en-GB', opts);
}
function showToast(message, type = 'info') {
    const container = document.getElementById('toastContainer');
    const toast = document.createElement('div');
    toast.className = `toast ${type}`;
    toast.innerHTML = `<i class="fas ${type === 'success' ? 'fa-check-circle' : 'fa-info-circle'}"></i> ${message}`;
    container.appendChild(toast);
    setTimeout(() => {
        toast.style.animation = 'toastOut 0.3s ease-in forwards';
        setTimeout(() => toast.remove(), 300);
    }, 3200);
}

function populateBranchSelect() {
    const sel = document.getElementById('branchSelect');
    sel.innerHTML = '<option value="">Select branch…</option>' + Object.entries(BRANCHES).map(([code, b]) => `<option value="${code}">${escapeHtml(b.name)}</option>`).join('');
    sel.value = currentBranch;
}

function statusMessage(t) {
    if (t.status !== 'done') {
        return `Hello ${t.name}, this is Batticaloa Municipal Council. Your token ${t.tokenId} (${t.service}) is now being served — please proceed to the counter.`;
    }
    const b = getBranch(t.branchCode);
    const base = {
        completed: `Your request (Token ${t.tokenId}, ${t.service}) has been completed. Thank you for visiting Batticaloa Municipal Council.\n\nRate our Services on https://batticaloa.mc.gov.lk/mcweb/Feedback`,
        pending: `Your request (Token ${t.tokenId}, ${t.service}) is still being processed. We will update you once it's ready.`,
        visit_again: `Please visit the ${b.name} counter again regarding Token ${t.tokenId} (${t.service}).`,
        doc_insufficient: `Your submitted documents for Token ${t.tokenId} (${t.service}) were insufficient.${t.outcomeNote ? ' Please bring: ' + t.outcomeNote + '.' : ''}`,
        other: t.outcomeNote || `There's an update on your Token ${t.tokenId} (${t.service}) — please contact the council office.`,
    };
    return `Hello ${t.name}, this is Batticaloa Municipal Council. ${base[t.outcome]}`;
}

function currentServingToken() {
    return loadTokens()
        .filter((t) => t.branchCode === currentBranch && t.status === 'called')
        .sort((a, b) => (b.calledAt || '').localeCompare(a.calledAt || ''))[0] || null;
}
function waitingQueue() {
    return loadTokens()
        .filter((t) => t.branchCode === currentBranch && t.status === 'waiting')
        .sort((a, b) => a.createdAt.localeCompare(b.createdAt));
}

function render() {
    const notice = document.getElementById('noBranchNotice');
    const content = document.getElementById('counterContent');
    if (!currentBranch || !BRANCHES[currentBranch]) {
        notice.style.display = 'block';
        content.style.display = 'none';
        return;
    }
    notice.style.display = 'none';
    content.style.display = 'block';

    const b = BRANCHES[currentBranch];
    document.documentElement.style.setProperty('--branch', b.color);
    document.getElementById('nsBranchName').textContent = b.name;
    document.getElementById('nsCounter').textContent = b.counter;

    const serving = currentServingToken();
    const queue = waitingQueue();

    if (serving) {
        document.getElementById('nsNumber').textContent = serving.tokenId;
        document.getElementById('nsNumber').classList.remove('empty');
        document.getElementById('nsCitizen').textContent = `${serving.name} — ${serving.service}`;
        document.getElementById('btnComplete').disabled = false;
        document.getElementById('btnNotify').disabled = false;
    } else {
        document.getElementById('nsNumber').textContent = 'No one currently';
        document.getElementById('nsNumber').classList.add('empty');
        document.getElementById('nsCitizen').textContent = ' ';
        document.getElementById('btnComplete').disabled = true;
        document.getElementById('btnNotify').disabled = true;
    }
    // One token at a time per counter: don't let staff call the next person
    // while someone is still being served — without this, a second "Call
    // Next" click before Complete just re-sorts currentServingToken() onto
    // the new call and silently strands the still-`called` earlier token,
    // invisible in this UI even though it's still sitting live in the DB.
    document.getElementById('btnCallNext').disabled = queue.length === 0 || !!serving;

    const today = new Date().toISOString().slice(0, 10);
    const servedToday = loadTokens().filter((t) => t.branchCode === currentBranch && t.status === 'done' && (t.doneAt || '').slice(0, 10) === today).length;
    document.getElementById('statWaiting').textContent = queue.length;
    document.getElementById('statServedToday').textContent = servedToday;
    document.getElementById('statNext').textContent = queue[0] ? queue[0].tokenId : '—';

    const list = document.getElementById('queueList');
    if (!queue.length) {
        list.innerHTML = '<li class="queue-empty">No one waiting right now.</li>';
    } else {
        list.innerHTML = queue.map((t) => `
            <li class="queue-row">
                <span class="q-num">${escapeHtml(t.tokenId)}</span>
                <span class="q-name">${escapeHtml(t.name)}<div class="q-service">${escapeHtml(t.service)}</div></span>
            </li>
        `).join('');
    }
}

async function refreshAndRender() {
    await refreshTokensCache();
    render();
}

async function callNext() {
    if (currentServingToken()) { showToast('Complete the current token before calling the next one.', 'info'); return; }
    const queue = waitingQueue();
    if (!queue.length) { showToast('No one is waiting.', 'info'); return; }
    const t = queue[0];
    try {
        // Sent as BOTH id and tokenId — the live server's tokens_call.php
        // has been observed expecting each of these at different times
        // (looks like the local staff_backend/ source here and whatever's
        // actually deployed have drifted and been re-synced mid-flight).
        // require_fields() only checks presence, so sending both is
        // harmless and keeps this call working across either version.
        await apiPost('tokens_call.php', { id: t.id, tokenId: t.tokenId });
        await refreshAndRender();
        showToast(`${t.tokenId} called to ${getBranch(t.branchCode).counter}`, 'success');
    } catch (err) {
        showToast(err.message || 'Could not call token', 'info');
    }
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

function notifyCurrent() {
    const t = currentServingToken();
    if (!t) return;
    const message = statusMessage(t);
    const phone = toWhatsAppNumber(t.phone);
    window.open(`https://wa.me/${phone}?text=${encodeURIComponent(message)}`, '_blank', 'noopener');
    showToast(`WhatsApp opened for ${t.tokenId}`, 'success');
}

function openDoneModal() {
    const t = currentServingToken();
    if (!t) return;
    activeTokenId = t.id;
    selectedOutcome = null;
    document.getElementById('doneRefLabel').textContent = `Token: ${t.tokenId} — ${t.name} — ${t.service}`;
    document.querySelectorAll('.outcome-pill').forEach((p) => p.classList.remove('selected'));
    document.getElementById('outcomeNote').value = '';
    document.getElementById('outcomeNoteWrap').classList.remove('visible');
    document.getElementById('modal-done').classList.add('active');
}
function closeDoneModal() { document.getElementById('modal-done').classList.remove('active'); }

async function confirmDone() {
    if (!selectedOutcome) { showToast('Please choose an outcome first.', 'info'); return; }
    const t = loadTokens().find((x) => String(x.id) === String(activeTokenId));
    if (!t) return;
    const outcomeNote = document.getElementById('outcomeNote').value.trim() || null;

    try {
        // Both id and tokenId — see the comment in callNext() above.
        await apiPost('tokens_done.php', { id: t.id, tokenId: t.tokenId, outcome: selectedOutcome, outcomeNote });
        closeDoneModal();

        const updated = { ...t, status: 'done', outcome: selectedOutcome, outcomeNote, doneAt: new Date().toISOString() };
        const message = statusMessage(updated);
        try {
            await apiPost('tokens_log_message.php', { tokenId: t.tokenId, outcome: selectedOutcome, message });
        } catch (err) {
            console.warn('Could not log WhatsApp activity', err);
        }

        await refreshAndRender();
        showToast(`${t.tokenId} marked ${OUTCOME_LABELS[selectedOutcome]} — notifying citizen`, 'success');

        const phone = toWhatsAppNumber(t.phone);
        window.open(`https://wa.me/${phone}?text=${encodeURIComponent(message)}`, '_blank', 'noopener');
    } catch (err) {
        showToast(err.message || 'Could not close token', 'info');
    }
}

document.addEventListener('DOMContentLoaded', async () => {
    updateDateTime();
    setInterval(updateDateTime, 30000);
    // Picks up tokens issued from the front-desk dashboard (or another
    // counter) on a different PC — see header comment.
    setInterval(() => { refreshAndRender().catch((err) => console.warn('Token refresh failed', err)); }, 5000);

    populateBranchSelect();

    document.getElementById('branchSelect').addEventListener('change', (e) => {
        currentBranch = e.target.value;
        localStorage.setItem(BRANCH_PREF_KEY, currentBranch);
        render();
    });

    document.getElementById('btnCallNext').addEventListener('click', callNext);
    document.getElementById('btnComplete').addEventListener('click', openDoneModal);
    document.getElementById('btnNotify').addEventListener('click', notifyCurrent);

    document.getElementById('doneClose').addEventListener('click', closeDoneModal);
    document.getElementById('doneCancel').addEventListener('click', closeDoneModal);
    document.getElementById('modal-done').addEventListener('click', (e) => { if (e.target.id === 'modal-done') closeDoneModal(); });
    document.getElementById('outcome-grid').addEventListener('click', (e) => {
        const pill = e.target.closest('.outcome-pill');
        if (!pill) return;
        document.querySelectorAll('.outcome-pill').forEach((p) => p.classList.remove('selected'));
        pill.classList.add('selected');
        selectedOutcome = pill.dataset.outcome;
        document.getElementById('outcomeNoteWrap').classList.toggle('visible', ['other', 'doc_insufficient', 'visit_again'].includes(selectedOutcome));
    });
    document.getElementById('doneConfirm').addEventListener('click', confirmDone);

    try {
        await refreshAndRender();
    } catch (err) {
        showToast(err.message || 'Failed to load token data', 'info');
    }
});
