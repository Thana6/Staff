/**
 * Batticaloa Municipal Council — Public Opinion & Feedback Dashboard
 *
 * Backed by the real `staff` database via staff_backend/api/feedback_*.php
 * (kiosk/feedback.html and mcweb/Feedback.html post into the same table).
 *
 * Unlike the other dashboards in this set, feedback here is anonymous —
 * the public form collects no name or phone number — so there is no
 * WhatsApp/Assign/case-status workflow. The only per-row action is an
 * internal "reviewed" toggle, so staff can track which comments they've
 * already read and acted on.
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

// The header's "who's logged in" pill — getSession()/initials() come from
// ../../assets/session.js. This used to be a hardcoded "S. Kumar · Admin"
// placeholder in the HTML that never reflected who was actually signed in.
function renderAdminChip() {
    const session = getSession();
    if (!session || !session.username) return;
    document.getElementById('adminChipAvatar').textContent = initials(session.username);
    document.getElementById('adminChipLabel').textContent = `${session.username} · ${session.role || 'Staff'}`;
}

/* ---------------------------------------------------------------
   Server-backed cache
   --------------------------------------------------------------- */
let FEEDBACK = [];
async function refreshFeedback() {
    const rows = await apiGet('feedback_list.php');
    FEEDBACK = rows.map((r) => ({ ...r, date: new Date(r.date) }));
}

const state = { month: 'all', service: 'all', rating: 'all', search: '', page: 1, pageSize: 10 };
let charts = {};

function updateDateTime() {
    const now = new Date();
    const opts = { weekday: 'short', year: 'numeric', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Colombo' };
    document.getElementById('datetime').textContent = now.toLocaleString('en-GB', opts);
}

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

function escapeHtml(str) {
    const div = document.createElement('div');
    div.textContent = str == null ? '' : str;
    return div.innerHTML;
}
function monthKey(d) { return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`; }
function monthLabel(d) { return d.toLocaleDateString('en-GB', { month: 'short', year: 'numeric' }); }
function sentiment(rating) { return rating >= 4 ? 'pos' : rating === 3 ? 'neu' : 'neg'; }
function sentimentLabel(s) { return { pos: 'Positive', neu: 'Neutral', neg: 'Negative' }[s]; }
function starString(rating) { return '★'.repeat(rating) + '<span class="off">' + '★'.repeat(5 - rating) + '</span>'; }
function emojiFor(rating) { return { 1: '😡', 2: '😕', 3: '😐', 4: '🙂', 5: '😍' }[rating]; }
function timeAgo(d) {
    const secs = Math.floor((Date.now() - d) / 1000);
    if (secs < 60) return 'just now';
    const mins = Math.floor(secs / 60);
    if (mins < 60) return `${mins}m ago`;
    const hrs = Math.floor(mins / 60);
    if (hrs < 24) return `${hrs}h ago`;
    return `${Math.floor(hrs / 24)}d ago`;
}

/** Distinct service names actually present in the data — replaces the old
 *  fixed demo SERVICES list, since real citizens can enter any service name
 *  via the public feedback form. */
function distinctServices() {
    return Array.from(new Set(FEEDBACK.map((f) => f.service))).sort();
}

function populateFilters() {
    const months = Array.from(new Set(FEEDBACK.map((f) => monthKey(f.date)))).sort().reverse();
    document.getElementById('f-month').innerHTML = '<option value="all">All Time</option>' +
        months.map((m) => {
            const sample = FEEDBACK.find((f) => monthKey(f.date) === m);
            return `<option value="${m}">${monthLabel(sample.date)}</option>`;
        }).join('');

    document.getElementById('f-service').innerHTML = '<option value="all">All Services</option>' +
        distinctServices().map((s) => `<option value="${escapeHtml(s)}">${escapeHtml(s)}</option>`).join('');
}

function getFiltered() {
    return FEEDBACK.filter((f) => {
        if (state.month !== 'all' && monthKey(f.date) !== state.month) return false;
        if (state.service !== 'all' && f.service !== state.service) return false;
        if (state.rating !== 'all' && String(f.rating) !== state.rating) return false;
        if (state.search) {
            const q = state.search.toLowerCase();
            if (!(f.comment || '').toLowerCase().includes(q)) return false;
        }
        return true;
    });
}

function serviceStats() {
    return distinctServices().map((name) => {
        const items = FEEDBACK.filter((f) => f.service === name);
        const avg = items.length ? items.reduce((sum, f) => sum + f.rating, 0) / items.length : 0;
        return { name, count: items.length, avg };
    });
}

function renderKpis() {
    const total = FEEDBACK.length;
    const avg = total ? FEEDBACK.reduce((sum, f) => sum + f.rating, 0) / total : 0;
    const positive = FEEDBACK.filter((f) => f.rating >= 4).length;
    const negative = FEEDBACK.filter((f) => f.rating <= 2).length;

    document.getElementById('kpi-total').textContent = total;
    document.getElementById('kpi-avg').textContent = avg.toFixed(1);
    document.getElementById('kpi-avg-stars').innerHTML = starString(Math.round(avg));
    document.getElementById('kpi-positive').textContent = total ? `${Math.round((positive / total) * 100)}%` : '0%';
    document.getElementById('kpi-negative').textContent = total ? `${Math.round((negative / total) * 100)}%` : '0%';

    const struggling = serviceStats().filter((s) => s.count >= 3 && s.avg < 3.0).sort((a, b) => a.avg - b.avg);
    const banner = document.getElementById('attention-banner');
    document.getElementById('attention-count').textContent = struggling.length;
    banner.classList.toggle('hidden', struggling.length === 0);
    document.getElementById('attention-chips').innerHTML = struggling.map((s) =>
        `<span class="banner-chip" onclick="filterByService('${s.name.replace(/'/g, "\\'")}')">${escapeHtml(s.name)} (${s.avg.toFixed(1)}★)</span>`
    ).join('');
}
function filterByService(name) {
    state.service = name;
    document.getElementById('f-service').value = name;
    state.page = 1;
    renderTable();
    document.querySelector('.table-card').scrollIntoView({ behavior: 'smooth' });
}

const CHART_COLORS = { primary: '#1a2e5a', gold: '#c9a227', success: '#2e7d4f', warning: '#e67e22', danger: '#c0392b', info: '#2980b9', neutral: '#8a96ab' };

function ratingColor(avg) {
    if (avg >= 4) return CHART_COLORS.success;
    if (avg >= 3) return CHART_COLORS.gold;
    if (avg >= 2) return CHART_COLORS.warning;
    return CHART_COLORS.danger;
}

function renderTrendChart() {
    if (typeof Chart === 'undefined') return;
    const buckets = {};
    const now = new Date();
    for (let i = 5; i >= 0; i--) {
        const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
        buckets[monthKey(d)] = { label: monthLabel(d), sum: 0, count: 0 };
    }
    FEEDBACK.forEach((f) => {
        const k = monthKey(f.date);
        if (buckets[k]) { buckets[k].sum += f.rating; buckets[k].count++; }
    });
    const keys = Object.keys(buckets);
    const avgs = keys.map((k) => (buckets[k].count ? +(buckets[k].sum / buckets[k].count).toFixed(2) : null));

    if (charts.trend) charts.trend.destroy();
    charts.trend = new Chart(document.getElementById('trendChart'), {
        type: 'line',
        data: {
            labels: keys.map((k) => buckets[k].label),
            datasets: [{ label: 'Average rating', data: avgs, borderColor: CHART_COLORS.primary, backgroundColor: 'rgba(26,46,90,0.08)', fill: true, tension: 0.35, pointRadius: 4, spanGaps: true }],
        },
        options: {
            responsive: true, maintainAspectRatio: false,
            plugins: { legend: { display: false } },
            scales: { x: { grid: { display: false }, ticks: { font: { size: 11 } } }, y: { min: 0, max: 5, ticks: { stepSize: 1, font: { size: 11 } }, grid: { color: '#eef1f6' } } },
        },
    });
}

function renderDistributionChart() {
    if (typeof Chart === 'undefined') return;
    const counts = { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 };
    FEEDBACK.forEach((f) => counts[f.rating]++);
    if (charts.distribution) charts.distribution.destroy();
    charts.distribution = new Chart(document.getElementById('distributionChart'), {
        type: 'bar',
        data: {
            labels: ['1★', '2★', '3★', '4★', '5★'],
            datasets: [{ data: [counts[1], counts[2], counts[3], counts[4], counts[5]], backgroundColor: [CHART_COLORS.danger, CHART_COLORS.warning, CHART_COLORS.neutral, '#7fb894', CHART_COLORS.success], borderRadius: 5 }],
        },
        options: {
            responsive: true, maintainAspectRatio: false,
            plugins: { legend: { display: false } },
            scales: { x: { grid: { display: false }, ticks: { font: { size: 11 } } }, y: { beginAtZero: true, ticks: { precision: 0, font: { size: 11 } }, grid: { color: '#eef1f6' } } },
        },
    });
}

function renderServiceRatingChart() {
    if (typeof Chart === 'undefined') return;
    const stats = serviceStats().filter((s) => s.count > 0).sort((a, b) => b.avg - a.avg);
    if (charts.serviceRating) charts.serviceRating.destroy();
    charts.serviceRating = new Chart(document.getElementById('serviceRatingChart'), {
        type: 'bar',
        data: { labels: stats.map((s) => s.name), datasets: [{ data: stats.map((s) => +s.avg.toFixed(2)), backgroundColor: stats.map((s) => ratingColor(s.avg)), borderRadius: 4, maxBarThickness: 14 }] },
        options: {
            indexAxis: 'y', responsive: true, maintainAspectRatio: false,
            plugins: { legend: { display: false } },
            scales: { x: { min: 0, max: 5, ticks: { stepSize: 1, font: { size: 9 } }, grid: { color: '#eef1f6' } }, y: { ticks: { font: { size: 9 } }, grid: { display: false } } },
        },
    });
}

function renderServiceVolumeChart() {
    if (typeof Chart === 'undefined') return;
    const stats = serviceStats().filter((s) => s.count > 0).sort((a, b) => b.count - a.count).slice(0, 8);
    if (charts.serviceVolume) charts.serviceVolume.destroy();
    charts.serviceVolume = new Chart(document.getElementById('serviceVolumeChart'), {
        type: 'bar',
        data: { labels: stats.map((s) => s.name), datasets: [{ data: stats.map((s) => s.count), backgroundColor: CHART_COLORS.info, borderRadius: 4, maxBarThickness: 14 }] },
        options: {
            indexAxis: 'y', responsive: true, maintainAspectRatio: false,
            plugins: { legend: { display: false } },
            scales: { x: { beginAtZero: true, ticks: { precision: 0, font: { size: 9 } }, grid: { color: '#eef1f6' } }, y: { ticks: { font: { size: 9 } }, grid: { display: false } } },
        },
    });
}

function renderSentimentChart() {
    if (typeof Chart === 'undefined') return;
    const counts = { pos: 0, neu: 0, neg: 0 };
    FEEDBACK.forEach((f) => counts[sentiment(f.rating)]++);
    if (charts.sentiment) charts.sentiment.destroy();
    charts.sentiment = new Chart(document.getElementById('sentimentChart'), {
        type: 'doughnut',
        data: { labels: ['Positive', 'Neutral', 'Negative'], datasets: [{ data: [counts.pos, counts.neu, counts.neg], backgroundColor: [CHART_COLORS.success, CHART_COLORS.neutral, CHART_COLORS.danger], borderWidth: 2, borderColor: '#fff' }] },
        options: { responsive: true, maintainAspectRatio: false, cutout: '62%', plugins: { legend: { position: 'bottom', labels: { usePointStyle: true, boxWidth: 8, font: { size: 11 } } } } },
    });
}

function renderAllCharts() {
    renderTrendChart();
    renderDistributionChart();
    renderServiceRatingChart();
    renderServiceVolumeChart();
    renderSentimentChart();
}

function renderAttentionFeed() {
    const feed = document.getElementById('attention-feed');
    const items = FEEDBACK.filter((f) => f.rating <= 2 && f.comment).slice(0, 8);
    if (!items.length) {
        feed.innerHTML = '<div class="feed-empty">No low-rated comments to review right now.</div>';
        return;
    }
    feed.innerHTML = items.map((f) => `
        <div class="feed-row">
            <span class="feed-emoji">${emojiFor(f.rating)}</span>
            <div class="feed-body">
                <div class="feed-service">${escapeHtml(f.service)}</div>
                <div class="feed-comment">${escapeHtml(f.comment)}</div>
            </div>
            <div class="feed-time">${timeAgo(f.date)}</div>
        </div>
    `).join('');
}

function renderTable() {
    const filtered = getFiltered();
    const totalPages = Math.max(1, Math.ceil(filtered.length / state.pageSize));
    state.page = Math.min(state.page, totalPages);
    const startIdx = (state.page - 1) * state.pageSize;
    const pageItems = filtered.slice(startIdx, startIdx + state.pageSize);

    document.getElementById('table-count').textContent = `${filtered.length} record${filtered.length === 1 ? '' : 's'}`;

    const tbody = document.getElementById('table-body');
    if (!pageItems.length) {
        tbody.innerHTML = `<tr><td colspan="5" style="text-align:center;padding:40px;color:var(--text-light);">No feedback matches these filters.</td></tr>`;
    } else {
        tbody.innerHTML = pageItems.map((f) => `
            <tr class="${f.reviewed ? 'is-reviewed' : ''}">
                <td>${f.date.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' })}</td>
                <td>${escapeHtml(f.service)}</td>
                <td><div class="stars-cell"><span class="stars">${starString(f.rating)}</span></div></td>
                <td><span class="rating-badge ${sentiment(f.rating)}">${sentimentLabel(sentiment(f.rating))}</span></td>
                <td class="comment-cell ${f.comment ? '' : 'empty'}">${escapeHtml(f.comment) || 'No comment provided'}</td>
            </tr>
        `).join('');
    }

    document.getElementById('page-info').textContent = filtered.length
        ? `Showing ${startIdx + 1}-${Math.min(startIdx + state.pageSize, filtered.length)} of ${filtered.length}`
        : 'Showing 0-0 of 0';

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

function refreshAll() {
    populateFilters();
    renderKpis();
    renderAllCharts();
    renderAttentionFeed();
    renderTable();
}

function printReport() {
    const stats = serviceStats().filter((s) => s.count > 0).sort((a, b) => b.avg - a.avg);
    document.getElementById('report-summary-body').innerHTML = stats.map((s) => `
        <tr><td>${escapeHtml(s.name)}</td><td>${s.count}</td><td>${s.avg.toFixed(2)} / 5</td></tr>
    `).join('');

    const rows = getFiltered();
    document.getElementById('report-meta').textContent = `Generated ${new Date().toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short' })} — ${rows.length} record(s) in current filter`;
    document.getElementById('report-body').innerHTML = rows.map((f) => `
        <tr><td>${f.date.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' })}</td><td>${escapeHtml(f.service)}</td><td>${f.rating}/5</td><td>${escapeHtml(f.comment || '')}</td></tr>
    `).join('');
    setTimeout(() => window.print(), 200);
}

function exportCsv() {
    const rows = getFiltered();
    const header = ['ID', 'Date', 'Service', 'Rating', 'Sentiment', 'Comment', 'Reviewed'];
    const lines = [header.join(',')];
    rows.forEach((f) => {
        const row = [f.id, f.date.toISOString().slice(0, 10), `"${f.service}"`, f.rating, sentimentLabel(sentiment(f.rating)), `"${(f.comment || '').replace(/"/g, '""')}"`, f.reviewed ? 'Yes' : 'No'];
        lines.push(row.join(','));
    });
    const blob = new Blob([lines.join('\n')], { type: 'text/csv' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `bmc-public-feedback-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
    showToast('CSV exported', 'success');
}

document.addEventListener('DOMContentLoaded', async () => {
    updateDateTime();
    setInterval(updateDateTime, 60000);
    renderAdminChip();

    try {
        await refreshFeedback();
    } catch (err) {
        showToast(err.message || 'Could not load feedback from the server.', 'info');
    }
    refreshAll();

    document.getElementById('f-month').addEventListener('change', (e) => { state.month = e.target.value; state.page = 1; renderTable(); });
    document.getElementById('f-service').addEventListener('change', (e) => { state.service = e.target.value; state.page = 1; renderTable(); });
    document.getElementById('f-rating').addEventListener('change', (e) => { state.rating = e.target.value; state.page = 1; renderTable(); });
    document.getElementById('f-search').addEventListener('input', (e) => { state.search = e.target.value.trim(); state.page = 1; renderTable(); });

    document.getElementById('reset-filters').addEventListener('click', () => {
        state.month = 'all'; state.service = 'all'; state.rating = 'all'; state.search = ''; state.page = 1;
        document.getElementById('f-month').value = 'all';
        document.getElementById('f-service').value = 'all';
        document.getElementById('f-rating').value = 'all';
        document.getElementById('f-search').value = '';
        renderTable();
    });

    document.getElementById('export-csv').addEventListener('click', exportCsv);
    document.getElementById('print-report').addEventListener('click', printReport);
});
