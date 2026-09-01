/**
 * Batticaloa MC Staff Portal — dashboard.html logic.
 * Depends on session.js (auth) and modules-data.js (PORTAL_SECTIONS)
 * being loaded first.
 *
 * The stat row and every module card read entirely from the one snapshot
 * fetched from staff_backend/api/dashboard_stats.php (every module now
 * shares the `staff` database — see its moduleCounts/mail/leave/etc. keys).
 * If that fetch fails (offline/DB down), cards fall back to the static
 * illustrative numbers in modules-data.js instead of stale client state.
 */

const DASHBOARD_STATS_API = '../staff_backend/api/dashboard_stats.php';
let DASHBOARD_STATS = null;

const session = requireLogin('index.html');

document.addEventListener('DOMContentLoaded', async () => {
    if (!session) return; // requireLogin() is already redirecting

    renderUserChip();
    renderSidebar();

    try {
        const response = await fetch(DASHBOARD_STATS_API, { credentials: 'same-origin' });
        if (response.status === 401) { clearSession(); window.location.href = 'index.html'; return; }
        const result = await response.json().catch(() => null);
        if (response.ok && result && result.ok) DASHBOARD_STATS = result.data;
    } catch (e) {
        // Offline/DB down — fall through to the illustrative/localStorage data below.
    }

    renderStatRow();
    renderModuleSections();
    tickClock();
    setInterval(tickClock, 1000);

    document.getElementById('logout-btn').addEventListener('click', () => {
        fetch('../staff_backend/api/auth_logout.php', { method: 'POST', credentials: 'same-origin' })
            .catch(() => {}) // best-effort — clear the client session either way
            .finally(() => {
                clearSession();
                window.location.href = 'index.html';
            });
    });

    const toggle = document.getElementById('sidebar-toggle');
    const sidebar = document.getElementById('sidebar');
    toggle.addEventListener('click', () => sidebar.classList.toggle('open'));
});

function tickClock() {
    const now = new Date();
    const opts = { weekday: 'short', year: 'numeric', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit', timeZone: 'Asia/Colombo' };
    document.getElementById('topbar-clock').textContent = now.toLocaleString('en-GB', opts);
}

function renderUserChip() {
    document.getElementById('user-avatar').textContent = initials(session.username);
    document.getElementById('user-name').textContent = session.username;
    document.getElementById('user-role').textContent = session.role;
    document.getElementById('welcome-title').textContent = `Welcome back, ${session.username}`;
}

function sectionVisible(section) {
    return section.alwaysVisible || (session.access || []).includes(section.accessKey);
}

function renderSidebar() {
    const nav = document.getElementById('sidebar-nav');
    nav.innerHTML = PORTAL_SECTIONS.filter(sectionVisible).map((section) => `
        <div class="nav-section">
            <div class="nav-section-title">${section.title}</div>
            ${section.items.map((item) => `
                <a class="nav-item" href="${item.href}">
                    <i class="fas ${item.icon}"></i>
                    <span>${item.label}</span>
                    ${item.live ? '' : '<span class="badge-soon">Soon</span>'}
                </a>
            `).join('')}
        </div>
    `).join('');
}

/* ---------------------------------------------------------------
   Top stat row. When dashboard_stats.php answered, every card is a real
   count from the `staff` database; STAT_CARDS below is only the fallback
   shown if that fetch failed (offline/DB down), so the row still renders
   something rather than going blank.
   --------------------------------------------------------------- */
const STAT_CARDS = [
    { label: 'Total Tokens', value: '156', delta: '+12%', dir: 'up', color: 'warning' },
    { label: 'Open Complaints', value: '45', delta: '-8%', dir: 'down', color: 'danger' },
    { label: 'Files in Transit', value: '34', delta: '+3%', dir: 'up', color: 'info' },
    { label: 'Pending Tasks', value: '28', delta: '0%', dir: 'flat', color: 'primary' },
    { label: 'Feedback Score', value: '4.2', delta: '+0.3', dir: 'up', color: 'purple' },
    { label: 'Active Staff', value: '58', delta: '+2', dir: 'up', color: 'success' },
];
const DELTA_ICON = { up: 'fa-arrow-trend-up', down: 'fa-arrow-trend-down', flat: 'fa-minus' };

function getLiveTopStatCards() {
    if (!DASHBOARD_STATS || !DASHBOARD_STATS.stats) return null;
    const s = DASHBOARD_STATS.stats;
    return [
        { label: 'Total Tokens', value: String(s.totalTokens), color: 'warning', live: true },
        { label: 'Open Complaints', value: String(s.openComplaints), color: 'danger', live: true },
        { label: 'Files in Transit', value: String(s.filesInTransit), color: 'info', live: true },
        { label: 'Pending Tasks', value: String(s.pendingTasks), color: 'primary', live: true },
        { label: 'Feedback Score', value: String(s.feedbackScore), color: 'purple', live: true },
        { label: 'Active Staff', value: String(s.activeStaff), color: 'success', live: true },
    ];
}

function formatMoneyShort(n) {
    const v = Number(n || 0);
    if (v >= 1000000) return `Rs. ${(v / 1000000).toFixed(1)}M`;
    if (v >= 1000) return `Rs. ${(v / 1000).toFixed(1)}K`;
    return `Rs. ${v.toLocaleString('en-LK')}`;
}

function getLiveStatCards() {
    // advance/store moved to the staff_backend API — read the live snapshot
    // dashboard_stats.php already computed rather than a (now dead) localStorage key.
    const outstanding = DASHBOARD_STATS && DASHBOARD_STATS.advance ? DASHBOARD_STATS.advance.outstanding : 0;
    const lowStock = DASHBOARD_STATS && DASHBOARD_STATS.store ? DASHBOARD_STATS.store.lowStock : 0;

    return [
        { label: 'Outstanding Advances', value: formatMoneyShort(outstanding), color: 'danger', live: true },
        { label: 'Low Stock Items', value: String(lowStock), color: 'warning', live: true },
    ];
}

function renderStatRow() {
    const wrap = document.getElementById('stat-row');
    const cards = [...(getLiveTopStatCards() || STAT_CARDS), ...getLiveStatCards()];
    wrap.innerHTML = cards.map((s) => `
        <div class="stat-card ${s.live ? 'is-live' : ''}" style="--accent: var(--${s.color});">
            <div class="stat-label">${s.label}</div>
            <div class="stat-value">${s.value}</div>
            ${s.live
                ? `<div class="stat-delta is-live"><i class="fas fa-circle"></i> Live</div>`
                : `<div class="stat-delta dir-${s.dir}"><i class="fas ${DELTA_ICON[s.dir]}"></i> ${s.delta} vs last week</div>`}
        </div>
    `).join('');
}

/* ---------------------------------------------------------------
   Live snippets for Meetings and Task Management — what staff check
   most often, so their cards show real upcoming/urgent data pulled
   from the dashboard_stats.php snapshot rather than the static
   illustrative count.
   --------------------------------------------------------------- */
function escapeHtml(str) {
    const div = document.createElement('div');
    div.textContent = str == null ? '' : str;
    return div.innerHTML;
}
function todayISO() {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}
function formatTime12(hhmm) {
    if (!hhmm) return '';
    let [h, m] = hhmm.split(':').map(Number);
    const ampm = h >= 12 ? 'PM' : 'AM';
    h = h % 12 || 12;
    return `${h}:${String(m).padStart(2, '0')} ${ampm}`;
}
function formatShortDate(iso) {
    const [y, m, d] = iso.split('-').map(Number);
    return new Date(y, m - 1, d).toLocaleDateString('en-GB', { day: '2-digit', month: 'short' });
}

function getMeetingsCardData() {
    // meetings moved to the staff_backend API — this reads the live snapshot
    // dashboard_stats.php already computed rather than a (now dead) localStorage key.
    const m = DASHBOARD_STATS && DASHBOARD_STATS.meetings;
    if (!m) return { count: 0, desc: 'No meetings scheduled' };
    if (m.todaysCount) {
        const when = m.next && m.next.fullDay ? 'Full day' : formatTime12(m.next ? m.next.time : '');
        return { count: m.todaysCount, desc: m.next ? `Today: ${escapeHtml(m.next.title)} (${when})` : 'Today' };
    }
    if (m.upcomingCount && m.next) {
        const next = m.next;
        return { count: m.upcomingCount, desc: `Next: ${escapeHtml(next.title)} — ${formatShortDate(next.date)}` };
    }
    return { count: 0, desc: 'No upcoming meetings' };
}

function getTaskCardData() {
    // tasks moved to the staff_backend API — this reads the live per-branch
    // snapshot dashboard_stats.php already computed rather than a (now dead)
    // localStorage key. Same branch privacy rule as the Task Manager itself —
    // a non-Admin login only ever sees its own branch's tasks.
    if (!DASHBOARD_STATS) return { count: 0, desc: '0 urgent, 0 very important' };
    let urgent, high;
    if (session.username === 'Admin') {
        urgent = DASHBOARD_STATS.tasksUrgentTotal || 0;
        high = DASHBOARD_STATS.tasksHighTotal || 0;
    } else {
        urgent = (DASHBOARD_STATS.tasksUrgentByBranch || {})[session.username] || 0;
        high = (DASHBOARD_STATS.tasksHighByBranch || {})[session.username] || 0;
    }
    return { count: urgent + high, desc: `${urgent} urgent, ${high} very important` };
}

/* ---------------------------------------------------------------
   Live snippets for the Administration / Revenue / Accounts modules —
   all read from the dashboard_stats.php snapshot fetched once above,
   same pattern as getComplaintCardData().
   --------------------------------------------------------------- */
function getMailCardData() {
    const m = DASHBOARD_STATS && DASHBOARD_STATS.mail;
    if (!m || !m.total) return { count: 0, desc: 'No mail logged yet' };
    return { count: m.total, desc: `${m.pending} pending` };
}

function getLeaveCardData() {
    const l = DASHBOARD_STATS && DASHBOARD_STATS.leave;
    if (!l || !l.total) return { count: 0, desc: 'No leave marked yet' };
    return { count: l.onLeaveToday, desc: `${l.markedThisMonth} marked this month` };
}

function getTrainingCardData() {
    const t = DASHBOARD_STATS && DASHBOARD_STATS.training;
    if (!t || !t.total) return { count: 0, desc: 'No training logged yet' };
    const activeStaff = DASHBOARD_STATS.stats ? DASHBOARD_STATS.stats.activeStaff : 0;
    const pct = activeStaff ? Math.round((t.trainedStaff / activeStaff) * 100) : 0;
    return { count: t.total, desc: activeStaff ? `${pct}% staff trained` : `${t.total} sessions logged` };
}

function getAssetCardData() {
    const a = DASHBOARD_STATS && DASHBOARD_STATS.asset;
    if (!a || !a.total) return { count: 0, desc: 'No assets registered yet' };
    return { count: a.total, desc: `${formatMoneyShort(a.totalValuation)} total valuation` };
}

function getStoreCardData() {
    const s = DASHBOARD_STATS && DASHBOARD_STATS.store;
    if (!s || !s.total) return { count: 0, desc: 'No store items yet' };
    return { count: s.total, desc: `${s.lowStock} low stock` };
}

function getBoardOfSurveyCardData() {
    const b = DASHBOARD_STATS && DASHBOARD_STATS.boardOfSurvey;
    if (!b || !b.total) return { count: 0, desc: 'No surveys yet' };
    return { count: b.total, desc: `${b.draft} draft / pending` };
}

function getAdvanceCardData() {
    const a = DASHBOARD_STATS && DASHBOARD_STATS.advance;
    if (!a || !a.total) return { count: 0, desc: 'No advances yet' };
    return { count: a.total, desc: `${formatMoneyShort(a.outstanding)} outstanding` };
}

function getHrmCardData() {
    const h = DASHBOARD_STATS && DASHBOARD_STATS.hrm;
    if (!h || !h.total) return { count: 0, desc: 'No staff records yet' };
    return { count: h.active, desc: `${h.vacant} vacant position${h.vacant === 1 ? '' : 's'}` };
}

function getComplaintCardData() {
    // complaints moved to the staff_backend API — this reads the live count
    // dashboard_stats.php already computed rather than a (now dead) localStorage key.
    const count = DASHBOARD_STATS && DASHBOARD_STATS.moduleCounts ? DASHBOARD_STATS.moduleCounts.complaint : 0;
    return { count, desc: count ? `${count} open (new/assigned)` : 'No open complaints' };
}

function getFinanceCardData() {
    const f = DASHBOARD_STATS && DASHBOARD_STATS.finance;
    if (!f || !f.total) return { count: 0, desc: 'No entries yet' };
    return { count: f.total, desc: `Net ${formatMoneyShort(f.netThisYear)} this year` };
}

/** href → live-data provider, checked once per render in renderModuleSections(). */
const CARD_DATA_PROVIDERS = {
    'modules/meetings/index.html': getMeetingsCardData,
    'modules/task-management/index.html': getTaskCardData,
    'modules/complaint/index.html': getComplaintCardData,
    'modules/HRM/index.html': getHrmCardData,
    'modules/mail-management/index.html': getMailCardData,
    'modules/leave-management/index.html': getLeaveCardData,
    'modules/training-management/index.html': getTrainingCardData,
    'modules/asset-management/index.html': getAssetCardData,
    'modules/store-management/index.html': getStoreCardData,
    'modules/board-of-survey/index.html': getBoardOfSurveyCardData,
    'modules/officer-advance/index.html': getAdvanceCardData,
    'modules/revenue-expenditure/index.html': getFinanceCardData,
};

/* ---------------------------------------------------------------
   Module launcher — cards grouped by portal section.
   --------------------------------------------------------------- */
const ACCENTS = ['primary', 'gold', 'success', 'danger', 'warning', 'info', 'purple'];

function renderModuleSections() {
    const wrap = document.getElementById('module-sections');
    const sections = PORTAL_SECTIONS.filter(sectionVisible);
    let colorIndex = 0;

    wrap.innerHTML = sections.map((section) => {
        const cards = section.items.map((item) => {
            const accent = ACCENTS[colorIndex % ACCENTS.length];
            colorIndex++;

            let count = item.count;
            let desc = item.desc;
            const provider = CARD_DATA_PROVIDERS[item.href];
            if (provider) {
                const live = provider();
                count = live.count;
                desc = live.desc;
            } else {
                // No per-module provider (no custom "Next: ..." style description) —
                // still swap in the real count from dashboard_stats.php when that
                // module's key is one it reports, so illustrative numbers don't
                // linger on modules that already share the real database.
                const moduleKey = (item.href.match(/^modules\/([^/]+)\//) || [])[1];
                if (moduleKey && DASHBOARD_STATS && DASHBOARD_STATS.moduleCounts && DASHBOARD_STATS.moduleCounts[moduleKey] !== undefined) {
                    count = DASHBOARD_STATS.moduleCounts[moduleKey];
                }
            }

            return `
                <a class="module-card" href="${item.href}" style="--accent: var(--${accent});">
                    <div class="mc-top">
                        <div class="mc-icon"><i class="fas ${item.icon}"></i></div>
                        ${item.live ? '<span class="mc-dot"></span>' : '<span class="mc-soon">Soon</span>'}
                    </div>
                    <div class="mc-name">${item.label}</div>
                    <div class="mc-category">${section.title}</div>
                    <div class="mc-number">${count}</div>
                    <div class="mc-desc">${desc}</div>
                </a>
            `;
        }).join('');

        return `
            <div class="module-section" data-section="${section.key}">
                <div class="module-section-header">
                    <span class="msh-bar" style="background:var(--${ACCENTS[sections.indexOf(section) % ACCENTS.length]});"></span>
                    <span class="msh-title">${section.title}</span>
                    <span class="msh-meta">${section.items.length} module${section.items.length === 1 ? '' : 's'}</span>
                </div>
                <div class="module-grid">${cards}</div>
            </div>
        `;
    }).join('');
}
