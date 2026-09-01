/**
 * Batticaloa Municipal Council — GPS Garbage Tracking Reports
 *
 * DEMO DATA: this dashboard has no source form to build a data model from
 * — the page it replaces just embeds a third-party live-map iframe. The
 * vehicle/zone/stop model below is a reasonable fleet-tracking shape
 * constructed for this report, not derived from any real schema — treat
 * VEHICLES and the generated logs as a starting point to replace with
 * your actual GPS vendor's data.
 *
 * Replace loadDailyLog() / loadMonthlyLog() with calls to your GPS
 * provider's reporting API (the same system behind the live map at
 * https://batticaloa.mc.gov.lk/GPStrack/, if it exposes one) — everything
 * downstream (KPIs, charts, tables, print, export) already reacts to the
 * in-memory LOGS array.
 */

const DAILY_LOG_API = '../api/gps_daily_log.php';
const MONTHLY_LOG_API = '../api/gps_monthly_log.php';

function mulberry32(seed) {
    return function () {
        seed |= 0; seed = (seed + 0x6D2B79F5) | 0;
        let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
        t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
}
const rand = mulberry32(20260731);
function pick(arr) { return arr[Math.floor(rand() * arr.length)]; }
function randInt(min, max) { return Math.floor(rand() * (max - min + 1)) + min; }
function randFloat(min, max) { return rand() * (max - min) + min; }

const VEHICLES = [
    { id: 'WM-01', driver: 'K. Sivakumar', zone: 'Zone A (Wards 1–5)' },
    { id: 'WM-02', driver: 'N. Rasheed', zone: 'Zone B (Wards 6–10)' },
    { id: 'WM-03', driver: 'A. Perera', zone: 'Zone C (Wards 11–15)' },
    { id: 'WM-04', driver: 'R. Devi', zone: 'Zone D (Wards 16–20)' },
    { id: 'WM-05', driver: 'M. Fernando', zone: 'Central Market & Beach' },
    { id: 'WM-06', driver: 'S. Jeyakumar', zone: 'Out Area Collection' },
];

function daysFromToday(offset) { const d = new Date(); d.setDate(d.getDate() + offset); d.setHours(0, 0, 0, 0); return d; }
function dateKey(d) { return d.toISOString().slice(0, 10); }
function monthKey(d) { return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`; }
function monthLabel(d) { return d.toLocaleDateString('en-GB', { month: 'long', year: 'numeric' }); }

function statusFor(coveragePct) {
    if (coveragePct >= 95) return 'completed';
    if (coveragePct >= 70) return 'partial';
    return 'missed';
}
function statusLabel(s) { return { completed: 'Completed', partial: 'Partial', missed: 'Missed' }[s]; }

// Generate ~90 days of per-vehicle logs. Most days a vehicle runs its
// route reasonably well; occasionally coverage dips (breakdown, holiday,
// short-staffed) so the "missed/partial" states have real examples.
function generateLogs() {
    const logs = [];
    for (let dayOffset = -89; dayOffset <= 0; dayOffset++) {
        const date = daysFromToday(dayOffset);
        const isSunday = date.getDay() === 0;
        VEHICLES.forEach((v) => {
            // Skip Sundays for most vehicles (no collection), except the
            // beach/market route which still runs light duty.
            if (isSunday && v.id !== 'WM-05') return;

            const scheduledStops = randInt(35, 60);
            const roll = rand();
            let coveragePct;
            if (roll < 0.72) coveragePct = randInt(93, 100);
            else if (roll < 0.92) coveragePct = randInt(70, 92);
            else coveragePct = randInt(20, 69);

            const completedStops = Math.round((scheduledStops * coveragePct) / 100);
            const distanceKm = +(randFloat(18, 42) * (coveragePct / 100) + randFloat(2, 6)).toFixed(1);
            const startHour = 6 + randInt(0, 1);
            const startMin = randInt(0, 59);
            const durationMin = randInt(180, 340) * (coveragePct / 100);
            const start = new Date(date); start.setHours(startHour, startMin, 0, 0);
            const end = new Date(start.getTime() + durationMin * 60000);

            logs.push({
                date,
                vehicleId: v.id,
                driver: v.driver,
                zone: v.zone,
                distanceKm,
                scheduledStops,
                completedStops,
                coveragePct,
                status: statusFor(coveragePct),
                startTime: start,
                endTime: end,
            });
        });
    }
    return logs;
}

let LOGS = generateLogs();
let charts = {};
let currentTab = 'daily';

function updateDateTime() {
    const now = new Date();
    const opts = { weekday: 'short', year: 'numeric', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Colombo' };
    document.getElementById('datetime').textContent = now.toLocaleString('en-GB', opts);
}

function switchTab(tab) {
    currentTab = tab;
    document.getElementById('tab-daily-btn').classList.toggle('active', tab === 'daily');
    document.getElementById('tab-monthly-btn').classList.toggle('active', tab === 'monthly');
    document.getElementById('panel-daily').classList.toggle('active', tab === 'daily');
    document.getElementById('panel-monthly').classList.toggle('active', tab === 'monthly');
}

function statusColor(s) { return { completed: '#2e7d4f', partial: '#e67e22', missed: '#c0392b' }[s]; }

// ── DAILY REPORT ─────────────────────────────────────────────────────────
function populateDailyControls() {
    const dateInput = document.getElementById('d-date');
    dateInput.value = dateKey(daysFromToday(0));
    dateInput.max = dateKey(daysFromToday(0));
    dateInput.min = dateKey(daysFromToday(-89));

    document.getElementById('d-vehicle').innerHTML = '<option value="all">All Vehicles</option>' +
        VEHICLES.map((v) => `<option value="${v.id}">${v.id} — ${v.driver}</option>`).join('');
}

function getDailyLogs() {
    const dateVal = document.getElementById('d-date').value;
    const vehicleVal = document.getElementById('d-vehicle').value;
    return LOGS.filter((l) => dateKey(l.date) === dateVal && (vehicleVal === 'all' || l.vehicleId === vehicleVal));
}

function renderDailyKpis(logs) {
    const active = logs.length;
    const totalDistance = logs.reduce((s, l) => s + l.distanceKm, 0);
    const totalStops = logs.reduce((s, l) => s + l.completedStops, 0);
    const totalScheduled = logs.reduce((s, l) => s + l.scheduledStops, 0);
    const avgCoverage = logs.length ? logs.reduce((s, l) => s + l.coveragePct, 0) / logs.length : 0;

    document.getElementById('d-kpi-active').textContent = `${active} / ${VEHICLES.length}`;
    document.getElementById('d-kpi-distance').textContent = totalDistance.toFixed(1);
    document.getElementById('d-kpi-stops').textContent = totalStops;
    document.getElementById('d-kpi-stops-sub').textContent = `of ${totalScheduled} scheduled`;
    document.getElementById('d-kpi-coverage').textContent = `${avgCoverage.toFixed(0)}%`;
}

function renderDailyCharts(logs) {
    if (typeof Chart === 'undefined') return; // CDN blocked/offline — rest of the dashboard still works
    if (charts.dailyDistance) charts.dailyDistance.destroy();
    charts.dailyDistance = new Chart(document.getElementById('dailyDistanceChart'), {
        type: 'bar',
        data: { labels: logs.map((l) => l.vehicleId), datasets: [{ data: logs.map((l) => l.distanceKm), backgroundColor: '#1a2e5a', borderRadius: 5, maxBarThickness: 34 }] },
        options: { responsive: true, maintainAspectRatio: false, plugins: { legend: { display: false } }, scales: { x: { grid: { display: false }, ticks: { font: { size: 10 } } }, y: { beginAtZero: true, ticks: { font: { size: 10 } }, grid: { color: '#eef1f6' } } } },
    });

    if (charts.dailyCoverage) charts.dailyCoverage.destroy();
    charts.dailyCoverage = new Chart(document.getElementById('dailyCoverageChart'), {
        type: 'bar',
        data: { labels: logs.map((l) => l.vehicleId), datasets: [{ data: logs.map((l) => l.coveragePct), backgroundColor: logs.map((l) => statusColor(l.status)), borderRadius: 5, maxBarThickness: 34 }] },
        options: { responsive: true, maintainAspectRatio: false, plugins: { legend: { display: false } }, scales: { x: { grid: { display: false }, ticks: { font: { size: 10 } } }, y: { min: 0, max: 100, ticks: { font: { size: 10 } }, grid: { color: '#eef1f6' } } } },
    });
}

function renderDailyTable(logs) {
    document.getElementById('d-table-count').textContent = `${logs.length} record${logs.length === 1 ? '' : 's'}`;
    const tbody = document.getElementById('d-table-body');
    if (!logs.length) {
        tbody.innerHTML = `<tr><td colspan="7" style="text-align:center;padding:36px;color:var(--text-light);">No vehicle activity logged for this date.</td></tr>`;
        return;
    }
    tbody.innerHTML = logs.map((l) => `
        <tr>
            <td class="veh-cell">${l.vehicleId}<small>${l.driver}</small></td>
            <td>${l.zone}</td>
            <td>${l.startTime.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })} &ndash; ${l.endTime.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })}</td>
            <td>${l.distanceKm.toFixed(1)} km</td>
            <td>${l.completedStops} / ${l.scheduledStops}</td>
            <td>
                <div class="coverage-bar-wrap">
                    <div class="coverage-bar-track"><div class="coverage-bar-fill" style="width:${l.coveragePct}%;background:${statusColor(l.status)};"></div></div>
                    <span class="coverage-pct">${l.coveragePct}%</span>
                </div>
            </td>
            <td><span class="badge st-${l.status}">${statusLabel(l.status)}</span></td>
        </tr>
    `).join('');
}

function refreshDaily() {
    const logs = getDailyLogs().sort((a, b) => a.vehicleId.localeCompare(b.vehicleId));
    renderDailyKpis(logs);
    renderDailyCharts(logs);
    renderDailyTable(logs);
}

// ── MONTHLY REPORT ───────────────────────────────────────────────────────
function populateMonthlyControls() {
    const months = Array.from(new Set(LOGS.map((l) => monthKey(l.date)))).sort().reverse();
    document.getElementById('m-month').innerHTML = months.map((m) => {
        const sample = LOGS.find((l) => monthKey(l.date) === m);
        return `<option value="${m}">${monthLabel(sample.date)}</option>`;
    }).join('');

    document.getElementById('m-vehicle').innerHTML = '<option value="all">All Vehicles</option>' +
        VEHICLES.map((v) => `<option value="${v.id}">${v.id} — ${v.driver}</option>`).join('');
}

function getMonthlyLogs() {
    const monthVal = document.getElementById('m-month').value;
    const vehicleVal = document.getElementById('m-vehicle').value;
    return LOGS.filter((l) => monthKey(l.date) === monthVal && (vehicleVal === 'all' || l.vehicleId === vehicleVal));
}

function renderMonthlyKpis(logs) {
    const totalDistance = logs.reduce((s, l) => s + l.distanceKm, 0);
    const totalStops = logs.reduce((s, l) => s + l.completedStops, 0);
    const avgCoverage = logs.length ? logs.reduce((s, l) => s + l.coveragePct, 0) / logs.length : 0;

    const monthVal = document.getElementById('m-month').value;
    const [y, m] = monthVal.split('-').map(Number);
    const daysInMonth = new Date(y, m, 0).getDate();
    const vehicleVal = document.getElementById('m-vehicle').value;
    const vehicleCount = vehicleVal === 'all' ? VEHICLES.length : 1;
    const possibleDays = daysInMonth * vehicleCount;
    const activeDays = logs.length;
    const utilization = possibleDays ? Math.round((activeDays / possibleDays) * 100) : 0;

    document.getElementById('m-kpi-distance').textContent = totalDistance.toFixed(0);
    document.getElementById('m-kpi-stops').textContent = totalStops;
    document.getElementById('m-kpi-coverage').textContent = `${avgCoverage.toFixed(0)}%`;
    document.getElementById('m-kpi-utilization').textContent = `${utilization}%`;
    document.getElementById('m-kpi-utilization-sub').textContent = `${activeDays} active / ${possibleDays} possible vehicle-days`;
}

function renderMonthlyCharts(logs) {
    if (typeof Chart === 'undefined') return; // CDN blocked/offline — rest of the dashboard still works
    // Daily distance trend across the month
    const monthVal = document.getElementById('m-month').value;
    const [y, m] = monthVal.split('-').map(Number);
    const daysInMonth = new Date(y, m, 0).getDate();
    const dayTotals = Array.from({ length: daysInMonth }, () => 0);
    logs.forEach((l) => { dayTotals[l.date.getDate() - 1] += l.distanceKm; });

    if (charts.monthlyTrend) charts.monthlyTrend.destroy();
    charts.monthlyTrend = new Chart(document.getElementById('monthlyTrendChart'), {
        type: 'line',
        data: { labels: Array.from({ length: daysInMonth }, (_, i) => i + 1), datasets: [{ label: 'Distance (km)', data: dayTotals, borderColor: '#1a2e5a', backgroundColor: 'rgba(26,46,90,0.08)', fill: true, tension: 0.3, pointRadius: 2 }] },
        options: { responsive: true, maintainAspectRatio: false, plugins: { legend: { display: false } }, scales: { x: { grid: { display: false }, ticks: { font: { size: 10 }, maxTicksLimit: 15 } }, y: { beginAtZero: true, ticks: { font: { size: 11 } }, grid: { color: '#eef1f6' } } } },
    });

    // Day-level status breakdown (using the day's average coverage across active vehicles)
    const dayStatusCounts = { completed: 0, partial: 0, missed: 0 };
    const byDate = {};
    logs.forEach((l) => { (byDate[dateKey(l.date)] = byDate[dateKey(l.date)] || []).push(l); });
    Object.values(byDate).forEach((dayLogs) => {
        const avg = dayLogs.reduce((s, l) => s + l.coveragePct, 0) / dayLogs.length;
        dayStatusCounts[statusFor(avg)]++;
    });
    if (charts.monthlyStatus) charts.monthlyStatus.destroy();
    charts.monthlyStatus = new Chart(document.getElementById('monthlyStatusChart'), {
        type: 'doughnut',
        data: { labels: ['Completed', 'Partial', 'Missed'], datasets: [{ data: [dayStatusCounts.completed, dayStatusCounts.partial, dayStatusCounts.missed], backgroundColor: ['#2e7d4f', '#e67e22', '#c0392b'], borderWidth: 2, borderColor: '#fff' }] },
        options: { responsive: true, maintainAspectRatio: false, cutout: '62%', plugins: { legend: { position: 'bottom', labels: { usePointStyle: true, boxWidth: 8, font: { size: 11 } } } } },
    });

    // Total distance by vehicle
    const byVehicle = {};
    VEHICLES.forEach((v) => { byVehicle[v.id] = 0; });
    logs.forEach((l) => { byVehicle[l.vehicleId] += l.distanceKm; });
    if (charts.monthlyVehicle) charts.monthlyVehicle.destroy();
    charts.monthlyVehicle = new Chart(document.getElementById('monthlyVehicleChart'), {
        type: 'bar',
        data: { labels: Object.keys(byVehicle), datasets: [{ data: Object.values(byVehicle).map((v) => +v.toFixed(0)), backgroundColor: '#1a2e5a', borderRadius: 5, maxBarThickness: 22 }] },
        options: { indexAxis: 'y', responsive: true, maintainAspectRatio: false, plugins: { legend: { display: false } }, scales: { x: { beginAtZero: true, ticks: { font: { size: 10 } }, grid: { color: '#eef1f6' } }, y: { ticks: { font: { size: 10 } }, grid: { display: false } } } },
    });

    // Total distance by zone
    const byZone = {};
    VEHICLES.forEach((v) => { byZone[v.zone] = 0; });
    logs.forEach((l) => { const v = VEHICLES.find((x) => x.id === l.vehicleId); byZone[v.zone] += l.distanceKm; });
    if (charts.monthlyZone) charts.monthlyZone.destroy();
    charts.monthlyZone = new Chart(document.getElementById('monthlyZoneChart'), {
        type: 'bar',
        data: { labels: Object.keys(byZone), datasets: [{ data: Object.values(byZone).map((v) => +v.toFixed(0)), backgroundColor: '#c9a227', borderRadius: 5, maxBarThickness: 22 }] },
        options: { indexAxis: 'y', responsive: true, maintainAspectRatio: false, plugins: { legend: { display: false } }, scales: { x: { beginAtZero: true, ticks: { font: { size: 9 } }, grid: { color: '#eef1f6' } }, y: { ticks: { font: { size: 9 } }, grid: { display: false } } } },
    });

    // Average coverage by vehicle
    const covByVehicle = {};
    VEHICLES.forEach((v) => { covByVehicle[v.id] = []; });
    logs.forEach((l) => { covByVehicle[l.vehicleId].push(l.coveragePct); });
    const covAvg = Object.entries(covByVehicle).map(([id, arr]) => arr.length ? arr.reduce((s, x) => s + x, 0) / arr.length : 0);
    if (charts.monthlyCoverage) charts.monthlyCoverage.destroy();
    charts.monthlyCoverage = new Chart(document.getElementById('monthlyCoverageChart'), {
        type: 'bar',
        data: { labels: Object.keys(covByVehicle), datasets: [{ data: covAvg.map((v) => +v.toFixed(0)), backgroundColor: covAvg.map((v) => statusColor(statusFor(v))), borderRadius: 5, maxBarThickness: 22 }] },
        options: { indexAxis: 'y', responsive: true, maintainAspectRatio: false, plugins: { legend: { display: false } }, scales: { x: { min: 0, max: 100, ticks: { font: { size: 10 } }, grid: { color: '#eef1f6' } }, y: { ticks: { font: { size: 10 } }, grid: { display: false } } } },
    });
}

function renderMonthlyTable(logs) {
    const summary = VEHICLES.map((v) => {
        const vLogs = logs.filter((l) => l.vehicleId === v.id);
        const totalDistance = vLogs.reduce((s, l) => s + l.distanceKm, 0);
        const totalStops = vLogs.reduce((s, l) => s + l.completedStops, 0);
        const avgCoverage = vLogs.length ? vLogs.reduce((s, l) => s + l.coveragePct, 0) / vLogs.length : 0;
        const daysActive = vLogs.length;
        const daysMissed = vLogs.filter((l) => l.status === 'missed').length;
        return { ...v, totalDistance, totalStops, avgCoverage, daysActive, daysMissed };
    }).filter((v) => v.daysActive > 0 || document.getElementById('m-vehicle').value === v.id);

    document.getElementById('m-table-count').textContent = `${summary.length} vehicle${summary.length === 1 ? '' : 's'}`;
    const tbody = document.getElementById('m-table-body');
    if (!summary.length) {
        tbody.innerHTML = `<tr><td colspan="8" style="text-align:center;padding:36px;color:var(--text-light);">No activity logged for this month.</td></tr>`;
        return;
    }
    tbody.innerHTML = summary.map((v) => `
        <tr>
            <td class="veh-cell">${v.id}<small>${v.driver}</small></td>
            <td>${v.zone}</td>
            <td>${v.totalDistance.toFixed(1)} km</td>
            <td>${v.daysActive ? (v.totalDistance / v.daysActive).toFixed(1) : '0.0'} km</td>
            <td>${v.totalStops}</td>
            <td>
                <div class="coverage-bar-wrap">
                    <div class="coverage-bar-track"><div class="coverage-bar-fill" style="width:${v.avgCoverage}%;background:${statusColor(statusFor(v.avgCoverage))};"></div></div>
                    <span class="coverage-pct">${v.avgCoverage.toFixed(0)}%</span>
                </div>
            </td>
            <td>${v.daysActive}</td>
            <td>${v.daysMissed}</td>
        </tr>
    `).join('');
}

function refreshMonthly() {
    const logs = getMonthlyLogs();
    renderMonthlyKpis(logs);
    renderMonthlyCharts(logs);
    renderMonthlyTable(logs);
}

// ── Print & export ───────────────────────────────────────────────────────
function printDaily() {
    const logs = getDailyLogs().sort((a, b) => a.vehicleId.localeCompare(b.vehicleId));
    document.getElementById('pr-title').textContent = 'Batticaloa Municipal Council — GPS Garbage Tracking: Daily Report';
    document.getElementById('pr-meta').textContent = `Date: ${document.getElementById('d-date').value} — Generated ${new Date().toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short' })}`;
    document.getElementById('pr-thead').innerHTML = '<tr><th>Vehicle</th><th>Driver</th><th>Zone</th><th>Distance (km)</th><th>Stops</th><th>Coverage</th><th>Status</th></tr>';
    document.getElementById('pr-tbody').innerHTML = logs.map((l) => `
        <tr><td>${l.vehicleId}</td><td>${l.driver}</td><td>${l.zone}</td><td>${l.distanceKm.toFixed(1)}</td><td>${l.completedStops}/${l.scheduledStops}</td><td>${l.coveragePct}%</td><td>${statusLabel(l.status)}</td></tr>
    `).join('');
    setTimeout(() => window.print(), 200);
}

function printMonthly() {
    const logs = getMonthlyLogs();
    const monthVal = document.getElementById('m-month').value;
    document.getElementById('pr-title').textContent = 'Batticaloa Municipal Council — GPS Garbage Tracking: Monthly Report';
    document.getElementById('pr-meta').textContent = `Month: ${monthVal} — Generated ${new Date().toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short' })}`;
    document.getElementById('pr-thead').innerHTML = '<tr><th>Vehicle</th><th>Driver</th><th>Zone</th><th>Total Distance (km)</th><th>Total Stops</th><th>Avg Coverage</th><th>Days Active</th><th>Days Missed</th></tr>';
    const summary = VEHICLES.map((v) => {
        const vLogs = logs.filter((l) => l.vehicleId === v.id);
        const totalDistance = vLogs.reduce((s, l) => s + l.distanceKm, 0);
        const totalStops = vLogs.reduce((s, l) => s + l.completedStops, 0);
        const avgCoverage = vLogs.length ? vLogs.reduce((s, l) => s + l.coveragePct, 0) / vLogs.length : 0;
        return { ...v, totalDistance, totalStops, avgCoverage, daysActive: vLogs.length, daysMissed: vLogs.filter((l) => l.status === 'missed').length };
    });
    document.getElementById('pr-tbody').innerHTML = summary.map((v) => `
        <tr><td>${v.id}</td><td>${v.driver}</td><td>${v.zone}</td><td>${v.totalDistance.toFixed(1)}</td><td>${v.totalStops}</td><td>${v.avgCoverage.toFixed(0)}%</td><td>${v.daysActive}</td><td>${v.daysMissed}</td></tr>
    `).join('');
    setTimeout(() => window.print(), 200);
}

function exportDailyCsv() {
    const logs = getDailyLogs();
    const header = ['Date', 'Vehicle', 'Driver', 'Zone', 'Distance (km)', 'Stops Completed', 'Stops Scheduled', 'Coverage %', 'Status', 'Start', 'End'];
    const lines = [header.join(',')];
    logs.forEach((l) => {
        lines.push([dateKey(l.date), l.vehicleId, `"${l.driver}"`, `"${l.zone}"`, l.distanceKm, l.completedStops, l.scheduledStops, l.coveragePct, l.status, l.startTime.toISOString(), l.endTime.toISOString()].join(','));
    });
    downloadCsv(lines.join('\n'), `bmc-gps-daily-${document.getElementById('d-date').value}.csv`);
}

function exportMonthlyCsv() {
    const logs = getMonthlyLogs();
    const header = ['Date', 'Vehicle', 'Driver', 'Zone', 'Distance (km)', 'Stops Completed', 'Stops Scheduled', 'Coverage %', 'Status'];
    const lines = [header.join(',')];
    logs.forEach((l) => {
        lines.push([dateKey(l.date), l.vehicleId, `"${l.driver}"`, `"${l.zone}"`, l.distanceKm, l.completedStops, l.scheduledStops, l.coveragePct, l.status].join(','));
    });
    downloadCsv(lines.join('\n'), `bmc-gps-monthly-${document.getElementById('m-month').value}.csv`);
}

function downloadCsv(content, filename) {
    const blob = new Blob([content], { type: 'text/csv' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    a.click();
    URL.revokeObjectURL(url);
}

document.addEventListener('DOMContentLoaded', () => {
    updateDateTime();
    setInterval(updateDateTime, 60000);

    populateDailyControls();
    populateMonthlyControls();
    refreshDaily();
    refreshMonthly();

    document.getElementById('d-date').addEventListener('change', refreshDaily);
    document.getElementById('d-vehicle').addEventListener('change', refreshDaily);
    document.getElementById('m-month').addEventListener('change', refreshMonthly);
    document.getElementById('m-vehicle').addEventListener('change', refreshMonthly);

    document.getElementById('d-print').addEventListener('click', printDaily);
    document.getElementById('m-print').addEventListener('click', printMonthly);
    document.getElementById('d-export').addEventListener('click', exportDailyCsv);
    document.getElementById('m-export').addEventListener('click', exportMonthlyCsv);
});
