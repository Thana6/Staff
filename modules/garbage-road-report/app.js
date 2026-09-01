/**
 * Garbage Road Administration — Admin dashboard.
 * Backed by the real `staff` database via staff_backend/api/garbage_*.php.
 * Mirrors the 3-role design of the reference PHP app: Admin manages
 * Divisions & Health Supervisors / Roads / Shops / Waste Types here, and
 * views a statistical coverage report. Health Supervisors mark roads/shops
 * via garbage-road-supervisor.html (their own login, separate from staff
 * accounts); citizens check coverage via garbage-road-public.html. All
 * three pages now read/write the same database instead of localStorage.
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

function escapeHtml(str) { return String(str == null ? '' : str).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])); }
function todayISO() { return new Date().toISOString().slice(0, 10); }
function zoneLetters(count) { const n = Math.max(1, Math.min(26, Number(count) || 1)); return 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'.slice(0, n).split(''); }
function formatTime(iso) { if (!iso) return ''; const d = new Date(iso); if (isNaN(d)) return ''; return d.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' }); }
function showMsg(text, ok) { const m = document.getElementById('msg'); m.textContent = text; m.style.color = ok ? 'var(--success)' : 'var(--danger)'; if (text) setTimeout(() => { if (m.textContent === text) m.textContent = ''; }, 3500); }

// ---------- server-backed cache (Manage tabs) ----------
let DIVISIONS = [], ROADS = [], SHOPS = [], WASTE_TYPES = [];
async function refreshDivisions() { DIVISIONS = await apiGet('garbage_divisions_list.php'); }
async function refreshRoads() { ROADS = await apiGet('garbage_roads_list.php'); }
async function refreshShops() { SHOPS = await apiGet('garbage_shops_list.php'); }
async function refreshWasteTypes() { WASTE_TYPES = await apiGet('garbage_waste_types_list.php'); }
async function refreshAllData() {
    await Promise.all([refreshDivisions(), refreshRoads(), refreshShops(), refreshWasteTypes()]);
}

// ---------- state ----------
const state = { tab: 'division', editDivisionId: null, editRoadId: null, editShopId: null, editWasteId: null };

// ---------- tabs ----------
function bindTabs() {
    document.querySelectorAll('.tab-btn').forEach(btn => {
        btn.addEventListener('click', () => {
            document.querySelectorAll('.tab-btn').forEach(b => b.classList.remove('active'));
            btn.classList.add('active');
            state.tab = btn.dataset.tab;
            renderManage();
        });
    });
}

function renderManage() {
    if (state.tab === 'division') renderDivisionManage();
    else if (state.tab === 'road') renderLocationManage('road');
    else if (state.tab === 'shop') renderLocationManage('shop');
    else renderWasteManage();
}

// ---------- Divisions & Health Supervisors ----------
function renderDivisionManage() {
    const editing = DIVISIONS.find(d => d.id === state.editDivisionId) || null;
    const panel = document.getElementById('managePanel');
    panel.innerHTML = `
        <h3><i class="fas fa-sitemap" style="color:var(--gold);"></i> Divisions &amp; Health Supervisors</h3>
        <div class="muted">Each division has its own Health Supervisor login used on the Supervisor Portal.</div>

        <div class="manage-block">
            <div class="manage-title add-title">${editing ? 'Edit Division' : 'Add Division'}</div>
            <div class="manage-body">
                <div class="form-grid">
                    <input type="text" id="divName" placeholder="Division / Ward name" value="${editing ? escapeHtml(editing.name) : ''}">
                    <input type="number" id="divZoneCount" min="1" max="26" placeholder="Number of zones (1-26)" value="${editing ? editing.zoneCount : ''}">
                    <input type="text" id="divSupervisorName" placeholder="Health Supervisor name" value="${editing ? escapeHtml(editing.supervisorName || '') : ''}">
                    <input type="text" id="divSupervisorPhone" placeholder="Supervisor phone" value="${editing ? escapeHtml(editing.supervisorPhone || '') : ''}">
                    <input type="text" id="divSupervisorUsername" placeholder="Supervisor login username" value="${editing ? escapeHtml(editing.supervisorUsername || '') : ''}">
                    <input type="password" id="divSupervisorPassword" placeholder="${editing ? 'New password (leave blank to keep current)' : 'Supervisor login password'}" autocomplete="new-password">
                </div>
                <div class="form-actions">
                    <button class="btn btn-primary" id="divSaveBtn"><i class="fas fa-floppy-disk"></i> ${editing ? 'Update Division' : 'Add Division'}</button>
                    ${editing ? '<button class="btn" id="divCancelBtn" style="background:var(--surface-alt);color:var(--text-muted);">Cancel</button>' : ''}
                </div>
            </div>
        </div>

        <div class="manage-block">
            <div class="manage-title view-title">View &amp; Manage Divisions (${DIVISIONS.length})</div>
            <div class="manage-body table-scroll">
                <table>
                    <thead><tr><th>#</th><th>Division</th><th>Zones</th><th>Supervisor</th><th>Login Username</th><th class="hide-m">Phone</th><th>Actions</th></tr></thead>
                    <tbody>
                        ${DIVISIONS.length === 0 ? '<tr><td colspan="7" class="empty-state">No divisions yet.</td></tr>' : DIVISIONS.map((d, i) => `
                            <tr>
                                <td>${i + 1}</td>
                                <td>${escapeHtml(d.name)}</td>
                                <td>${zoneLetters(d.zoneCount).join(', ')}</td>
                                <td>${escapeHtml(d.supervisorName || '-')}</td>
                                <td>${escapeHtml(d.supervisorUsername || '-')}</td>
                                <td class="hide-m">${escapeHtml(d.supervisorPhone || '-')}</td>
                                <td>
                                    <button class="btn btn-light" data-edit-div="${d.id}" style="padding:0.35rem 0.6rem;font-size:0.72rem;"><i class="fas fa-pen"></i></button>
                                    <button class="btn btn-danger" data-del-div="${d.id}" style="padding:0.35rem 0.6rem;font-size:0.72rem;"><i class="fas fa-trash"></i></button>
                                </td>
                            </tr>`).join('')}
                    </tbody>
                </table>
            </div>
        </div>
    `;

    document.getElementById('divSaveBtn').addEventListener('click', saveDivision);
    const cancelBtn = document.getElementById('divCancelBtn');
    if (cancelBtn) cancelBtn.addEventListener('click', () => { state.editDivisionId = null; renderDivisionManage(); });
    panel.querySelectorAll('[data-edit-div]').forEach(b => b.addEventListener('click', () => { state.editDivisionId = Number(b.dataset.editDiv); renderDivisionManage(); }));
    panel.querySelectorAll('[data-del-div]').forEach(b => b.addEventListener('click', () => deleteDivision(Number(b.dataset.delDiv))));
}

async function saveDivision() {
    const name = document.getElementById('divName').value.trim();
    const zoneCount = parseInt(document.getElementById('divZoneCount').value, 10);
    const supervisorName = document.getElementById('divSupervisorName').value.trim();
    const supervisorPhone = document.getElementById('divSupervisorPhone').value.trim();
    const supervisorUsername = document.getElementById('divSupervisorUsername').value.trim();
    const supervisorPassword = document.getElementById('divSupervisorPassword').value;

    if (!name || !zoneCount || zoneCount < 1 || zoneCount > 26 || !supervisorUsername || (!state.editDivisionId && !supervisorPassword)) {
        showMsg('Please fill Division name, Zones (1-26), Supervisor username and password.', false);
        return;
    }

    const payload = { name, zoneCount, supervisorName, supervisorPhone, supervisorUsername, supervisorPassword };
    try {
        if (state.editDivisionId) {
            await apiPost('garbage_divisions_update.php', { ...payload, id: state.editDivisionId });
            showMsg('Division updated.', true);
        } else {
            await apiPost('garbage_divisions_create.php', payload);
            showMsg('Division added.', true);
        }
        await refreshDivisions();
        state.editDivisionId = null;
        renderDivisionManage();
        populateDivisionFilter();
        renderSummary();
    } catch (err) {
        showMsg(err.message || 'Could not save division.', false);
    }
}

async function deleteDivision(id) {
    const locCount = ROADS.filter(l => l.divisionId === id).length + SHOPS.filter(l => l.divisionId === id).length;
    if (!confirm(`Delete this division${locCount ? ` and its ${locCount} road/shop record(s)` : ''}? This cannot be undone.`)) return;
    try {
        await apiPost('garbage_divisions_delete.php', { id }); // ON DELETE CASCADE removes its roads/shops/logs too
        await refreshAllData();
        showMsg('Division deleted.', true);
        renderDivisionManage();
        populateDivisionFilter();
        renderSummary();
    } catch (err) {
        showMsg(err.message || 'Could not delete division.', false);
    }
}

// ---------- Roads / Shops (generic by locationType) ----------
function renderLocationManage(type) {
    const locations = type === 'road' ? ROADS : SHOPS;
    const editId = type === 'road' ? state.editRoadId : state.editShopId;
    const editing = locations.find(l => l.id === editId) || null;
    const label = type === 'road' ? 'Road' : 'Shop';
    const panel = document.getElementById('managePanel');

    if (DIVISIONS.length === 0) {
        panel.innerHTML = `<h3><i class="fas fa-${type === 'road' ? 'road' : 'store'}" style="color:var(--gold);"></i> ${label}s</h3>
            <div class="empty-state">Add a Division first before adding ${label.toLowerCase()}s.</div>`;
        return;
    }

    panel.innerHTML = `
        <h3><i class="fas fa-${type === 'road' ? 'road' : 'store'}" style="color:var(--gold);"></i> ${label}s</h3>
        <div class="muted">${label}s belong to a Division${type === 'road' ? ' and a zone' : ''}.</div>

        <div class="manage-block">
            <div class="manage-title add-title">${editing ? `Edit ${label}` : `Add ${label}`}</div>
            <div class="manage-body">
                <div class="form-grid">
                    <select id="locDivision">
                        ${DIVISIONS.map(d => `<option value="${d.id}" ${editing && editing.divisionId === d.id ? 'selected' : ''}>${escapeHtml(d.name)}</option>`).join('')}
                    </select>
                    ${type === 'road' ? `<select id="locCategory"></select>` : ''}
                    <input type="text" id="locName" placeholder="${label} name" value="${editing ? escapeHtml(editing.name) : ''}">
                </div>
                <div class="form-actions">
                    <button class="btn btn-primary" id="locSaveBtn"><i class="fas fa-floppy-disk"></i> ${editing ? `Update ${label}` : `Add ${label}`}</button>
                    ${editing ? '<button class="btn" id="locCancelBtn" style="background:var(--surface-alt);color:var(--text-muted);">Cancel</button>' : ''}
                </div>
            </div>
        </div>

        <div class="manage-block">
            <div class="manage-title view-title">View &amp; Manage ${label}s (${locations.length})</div>
            <div class="manage-body table-scroll">
                <table>
                    <thead><tr><th>#</th><th>Division</th>${type === 'road' ? '<th>Zone</th>' : ''}<th>${label} Name</th><th>Actions</th></tr></thead>
                    <tbody>
                        ${locations.length === 0 ? `<tr><td colspan="${type === 'road' ? 4 : 3}" class="empty-state">No ${label.toLowerCase()}s yet.</td></tr>` : locations.map((l, i) => {
                            const div = DIVISIONS.find(d => d.id === l.divisionId);
                            return `<tr>
                                <td>${i + 1}</td>
                                <td>${div ? escapeHtml(div.name) : '<span style="color:var(--text-light);">Unknown</span>'}</td>
                                ${type === 'road' ? `<td>${escapeHtml(l.zone || '-')}</td>` : ''}
                                <td>${escapeHtml(l.name)}</td>
                                <td>
                                    <button class="btn btn-light" data-edit-loc="${l.id}" style="padding:0.35rem 0.6rem;font-size:0.72rem;"><i class="fas fa-pen"></i></button>
                                    <button class="btn btn-danger" data-del-loc="${l.id}" style="padding:0.35rem 0.6rem;font-size:0.72rem;"><i class="fas fa-trash"></i></button>
                                </td>
                            </tr>`;
                        }).join('')}
                    </tbody>
                </table>
            </div>
        </div>
    `;

    if (type === 'road') {
        const catSelect = document.getElementById('locCategory');
        const fillCategories = () => {
            const div = DIVISIONS.find(d => d.id === Number(document.getElementById('locDivision').value)) || DIVISIONS[0];
            const zones = zoneLetters(div ? div.zoneCount : 1);
            catSelect.innerHTML = zones.map(z => `<option value="${z}" ${editing && editing.zone === z ? 'selected' : ''}>${z}</option>`).join('');
        };
        document.getElementById('locDivision').addEventListener('change', fillCategories);
        fillCategories();
    }

    document.getElementById('locSaveBtn').addEventListener('click', () => saveLocation(type));
    const cancelBtn = document.getElementById('locCancelBtn');
    if (cancelBtn) cancelBtn.addEventListener('click', () => { if (type === 'road') state.editRoadId = null; else state.editShopId = null; renderLocationManage(type); });
    panel.querySelectorAll('[data-edit-loc]').forEach(b => b.addEventListener('click', () => { if (type === 'road') state.editRoadId = Number(b.dataset.editLoc); else state.editShopId = Number(b.dataset.editLoc); renderLocationManage(type); }));
    panel.querySelectorAll('[data-del-loc]').forEach(b => b.addEventListener('click', () => deleteLocation(Number(b.dataset.delLoc), type)));
}

async function saveLocation(type) {
    const divisionId = Number(document.getElementById('locDivision').value);
    const zone = type === 'road' ? document.getElementById('locCategory').value : undefined;
    const name = document.getElementById('locName').value.trim();
    const editId = type === 'road' ? state.editRoadId : state.editShopId;
    const label = type === 'road' ? 'Road' : 'Shop';

    if (!divisionId || !name) { showMsg(`Please choose a Division and enter a ${label.toLowerCase()} name.`, false); return; }

    const endpoint = type === 'road' ? 'garbage_roads' : 'garbage_shops';
    const payload = type === 'road' ? { divisionId, zone, name } : { divisionId, name };
    try {
        if (editId) {
            await apiPost(`${endpoint}_update.php`, { ...payload, id: editId });
            showMsg(`${label} updated.`, true);
        } else {
            await apiPost(`${endpoint}_create.php`, payload);
            showMsg(`${label} added.`, true);
        }
        if (type === 'road') { await refreshRoads(); state.editRoadId = null; } else { await refreshShops(); state.editShopId = null; }
        renderLocationManage(type);
        renderSummary();
    } catch (err) {
        showMsg(err.message || `Could not save ${label.toLowerCase()}.`, false);
    }
}

async function deleteLocation(id, type) {
    if (!confirm(`Delete this ${type}? Its collection records will also be removed.`)) return;
    const endpoint = type === 'road' ? 'garbage_roads' : 'garbage_shops';
    try {
        await apiPost(`${endpoint}_delete.php`, { id });
        if (type === 'road') await refreshRoads(); else await refreshShops();
        showMsg(`${type === 'road' ? 'Road' : 'Shop'} deleted.`, true);
        renderLocationManage(type);
        renderSummary();
    } catch (err) {
        showMsg(err.message || `Could not delete ${type}.`, false);
    }
}

// ---------- Waste Types ----------
function renderWasteManage() {
    const editing = WASTE_TYPES.find(w => w.id === state.editWasteId) || null;
    const panel = document.getElementById('managePanel');
    panel.innerHTML = `
        <h3><i class="fas fa-recycle" style="color:var(--gold);"></i> Waste Types</h3>
        <div class="muted">Waste types shown as marking buttons on the Supervisor Portal.</div>

        <div class="manage-block">
            <div class="manage-title add-title">${editing ? 'Edit Waste Type' : 'Add Waste Type'}</div>
            <div class="manage-body">
                <div class="form-grid">
                    <input type="text" id="wtName" placeholder="Waste type name" value="${editing ? escapeHtml(editing.typeName) : ''}">
                    <input type="color" id="wtColor" value="${editing ? editing.colorHex : '#2e7d4f'}" style="height:42px;padding:4px;">
                </div>
                <div class="form-actions">
                    <button class="btn btn-primary" id="wtSaveBtn"><i class="fas fa-floppy-disk"></i> ${editing ? 'Update Waste Type' : 'Add Waste Type'}</button>
                    ${editing ? '<button class="btn" id="wtCancelBtn" style="background:var(--surface-alt);color:var(--text-muted);">Cancel</button>' : ''}
                </div>
            </div>
        </div>

        <div class="manage-block">
            <div class="manage-title view-title">View &amp; Manage Waste Types (${WASTE_TYPES.length})</div>
            <div class="manage-body table-scroll">
                <table>
                    <thead><tr><th>#</th><th>Waste Type</th><th>Color</th><th>Actions</th></tr></thead>
                    <tbody>
                        ${WASTE_TYPES.length === 0 ? '<tr><td colspan="4" class="empty-state">No waste types yet.</td></tr>' : WASTE_TYPES.map((w, i) => `
                            <tr>
                                <td>${i + 1}</td>
                                <td><span class="color-dot" style="background:${w.colorHex};"></span>${escapeHtml(w.typeName)}</td>
                                <td>${w.colorHex}</td>
                                <td>
                                    <button class="btn btn-light" data-edit-wt="${w.id}" style="padding:0.35rem 0.6rem;font-size:0.72rem;"><i class="fas fa-pen"></i></button>
                                    <button class="btn btn-danger" data-del-wt="${w.id}" style="padding:0.35rem 0.6rem;font-size:0.72rem;"><i class="fas fa-trash"></i></button>
                                </td>
                            </tr>`).join('')}
                    </tbody>
                </table>
            </div>
        </div>
    `;

    document.getElementById('wtSaveBtn').addEventListener('click', saveWasteType);
    const cancelBtn = document.getElementById('wtCancelBtn');
    if (cancelBtn) cancelBtn.addEventListener('click', () => { state.editWasteId = null; renderWasteManage(); });
    panel.querySelectorAll('[data-edit-wt]').forEach(b => b.addEventListener('click', () => { state.editWasteId = Number(b.dataset.editWt); renderWasteManage(); }));
    panel.querySelectorAll('[data-del-wt]').forEach(b => b.addEventListener('click', () => deleteWasteType(Number(b.dataset.delWt))));
}

async function saveWasteType() {
    const typeName = document.getElementById('wtName').value.trim();
    const colorHex = document.getElementById('wtColor').value;
    if (!typeName) { showMsg('Please enter a waste type name.', false); return; }

    try {
        if (state.editWasteId) {
            await apiPost('garbage_waste_types_update.php', { id: state.editWasteId, typeName, colorHex });
            showMsg('Waste type updated.', true);
        } else {
            await apiPost('garbage_waste_types_create.php', { typeName, colorHex });
            showMsg('Waste type added.', true);
        }
        await refreshWasteTypes();
        state.editWasteId = null;
        renderWasteManage();
        renderSummary();
    } catch (err) {
        showMsg(err.message || 'Could not save waste type.', false);
    }
}

async function deleteWasteType(id) {
    if (!confirm('Delete this waste type? Any existing marks using it will show as an unknown type.')) return;
    try {
        await apiPost('garbage_waste_types_delete.php', { id });
        await refreshWasteTypes();
        showMsg('Waste type deleted.', true);
        renderWasteManage();
        renderSummary();
    } catch (err) {
        showMsg(err.message || 'Could not delete waste type.', false);
    }
}

// ---------- Statistical Report ----------
function populateDivisionFilter() {
    const sel = document.getElementById('summaryDivision');
    const current = sel.value;
    sel.innerHTML = '<option value="">All Divisions</option>' + DIVISIONS.map(d => `<option value="${d.id}">${escapeHtml(d.name)}</option>`).join('');
    if (DIVISIONS.some(d => String(d.id) === current)) sel.value = current;
}

function statusTagFor(typeName, hasMark) {
    if (!hasMark) return { cls: 'tag-pending', label: 'Pending' };
    const n = (typeName || '').toLowerCase();
    if (n.includes('non-degradable') || n.includes('non degradable')) return { cls: 'tag-collected-non', label: 'Collected' };
    if (n.includes('degradable')) return { cls: 'tag-collected-deg', label: 'Collected' };
    return { cls: 'tag-collected', label: 'Collected' };
}

let statusChart, wasteChart, divisionChart;

async function renderSummary() {
    const date = document.getElementById('summaryDate').value || todayISO();
    const divisionId = document.getElementById('summaryDivision').value ? Number(document.getElementById('summaryDivision').value) : '';

    let data;
    try {
        data = await apiGet(`garbage_public_coverage.php?date=${encodeURIComponent(date)}`);
    } catch (err) {
        showMsg(err.message || 'Could not load the coverage report.', false);
        return;
    }
    const divisions = data.divisions;
    const wasteTypes = data.wasteTypes;
    const marksByKey = {};
    data.marks.forEach(m => { marksByKey[m.roadId ? 'road:' + m.roadId : 'shop:' + m.shopId] = m; });

    const allLocations = [
        ...data.roads.map(r => ({ ...r, locationType: 'road', category: r.zone, key: 'road:' + r.id })),
        ...data.shops.map(s => ({ ...s, locationType: 'shop', category: '', key: 'shop:' + s.id })),
    ];

    const locations = divisionId ? allLocations.filter(l => l.divisionId === divisionId) : allLocations;
    const roads = allLocations.filter(l => l.locationType === 'road' && (!divisionId || l.divisionId === divisionId));
    const shops = allLocations.filter(l => l.locationType === 'shop' && (!divisionId || l.divisionId === divisionId));
    const collectedRoadsToday = roads.filter(l => { const m = marksByKey[l.key]; return m && m.wasteTypeId; }).length;

    // KPI cards
    document.getElementById('kpiDivisions').textContent = divisionId ? 1 : divisions.length;
    document.getElementById('kpiRoads').textContent = roads.length;
    document.getElementById('kpiShops').textContent = shops.length;
    document.getElementById('kpiCollectedToday').textContent = collectedRoadsToday;

    // Summary table
    const rows = locations.map(l => {
        const div = divisions.find(d => d.id === l.divisionId);
        const mark = marksByKey[l.key];
        const wt = mark && mark.wasteTypeId ? wasteTypes.find(w => w.id === mark.wasteTypeId) : null;
        return { loc: l, div, mark, wt };
    }).sort((a, b) => (a.div ? a.div.name : '').localeCompare(b.div ? b.div.name : '') || a.loc.name.localeCompare(b.loc.name));

    const tbody = document.getElementById('summaryBody');
    if (rows.length === 0) {
        tbody.innerHTML = '<tr><td colspan="9" class="empty-state">No roads or shops match this filter.</td></tr>';
    } else {
        tbody.innerHTML = rows.map((r, i) => {
            const tag = statusTagFor(r.wt ? r.wt.typeName : '', !!(r.mark && r.mark.wasteTypeId));
            return `<tr>
                <td>${i + 1}</td>
                <td>${r.div ? escapeHtml(r.div.name) : '-'}</td>
                <td>${escapeHtml(r.loc.name)}</td>
                <td><span class="type-tag">${r.loc.locationType === 'road' ? 'Road' : 'Shop'}</span></td>
                <td>${escapeHtml(r.loc.category || '-')}</td>
                <td>${r.wt ? `<span class="color-dot" style="background:${r.wt.colorHex};"></span>${escapeHtml(r.wt.typeName)}` : '-'}</td>
                <td><span class="tag ${tag.cls}">${tag.label}</span></td>
                <td>${date}</td>
                <td class="hide-m">${r.mark ? formatTime(r.mark.updatedAt) : '-'}</td>
            </tr>`;
        }).join('');
    }

    renderCharts(locations, marksByKey, wasteTypes, divisions, divisionId);
}

function renderCharts(locations, marksByKey, wasteTypes, divisions, filterDivisionId) {
    if (typeof Chart === 'undefined') return;

    const collected = locations.filter(l => { const m = marksByKey[l.key]; return m && m.wasteTypeId; }).length;
    const pending = locations.length - collected;

    const statusCtx = document.getElementById('statusChart');
    if (statusChart) statusChart.destroy();
    statusChart = new Chart(statusCtx, {
        type: 'doughnut',
        data: { labels: ['Collected', 'Pending'], datasets: [{ data: [collected, pending], backgroundColor: ['#2e7d4f', '#e67e22'], borderWidth: 0 }] },
        options: { responsive: true, maintainAspectRatio: false, plugins: { legend: { position: 'bottom', labels: { font: { size: 11 }, boxWidth: 12 } } } }
    });

    const wasteCounts = wasteTypes.map(w => ({
        label: w.typeName, color: w.colorHex,
        count: locations.filter(l => { const m = marksByKey[l.key]; return m && m.wasteTypeId === w.id; }).length
    }));
    const wasteCtx = document.getElementById('wasteChart');
    if (wasteChart) wasteChart.destroy();
    wasteChart = new Chart(wasteCtx, {
        type: 'doughnut',
        data: { labels: wasteCounts.map(w => w.label), datasets: [{ data: wasteCounts.map(w => w.count), backgroundColor: wasteCounts.map(w => w.color), borderWidth: 0 }] },
        options: { responsive: true, maintainAspectRatio: false, plugins: { legend: { position: 'bottom', labels: { font: { size: 11 }, boxWidth: 12 } } } }
    });

    const divList = filterDivisionId ? divisions.filter(d => d.id === filterDivisionId) : divisions;
    const divCounts = divList.map(d => {
        const divRoads = locations.filter(l => l.divisionId === d.id && l.locationType === 'road');
        const divCollected = divRoads.filter(l => { const m = marksByKey[l.key]; return m && m.wasteTypeId; }).length;
        return { name: d.name, count: divCollected };
    });
    const divCtx = document.getElementById('divisionChart');
    if (divisionChart) divisionChart.destroy();
    divisionChart = new Chart(divCtx, {
        type: 'bar',
        data: { labels: divCounts.map(d => d.name), datasets: [{ label: 'Roads Collected', data: divCounts.map(d => d.count), backgroundColor: '#1a2e5a', borderRadius: 5, maxBarThickness: 34 }] },
        options: { responsive: true, maintainAspectRatio: false, plugins: { legend: { display: false } }, scales: { y: { beginAtZero: true, ticks: { precision: 0, font: { size: 10 } } }, x: { ticks: { font: { size: 10 } } } } }
    });
}

// ---------- clock ----------
function startClock() {
    const el = document.getElementById('datetime');
    const tick = () => { el.textContent = new Date().toLocaleString('en-GB', { weekday: 'short', day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit' }); };
    tick();
    setInterval(tick, 1000);
}

// ---------- init ----------
document.addEventListener('DOMContentLoaded', async () => {
    startClock();
    bindTabs();

    try {
        await refreshAllData();
    } catch (err) {
        showMsg(err.message || 'Could not load garbage road data from the server.', false);
    }
    renderManage();

    document.getElementById('summaryDate').value = todayISO();
    populateDivisionFilter();
    document.getElementById('summaryDate').addEventListener('change', renderSummary);
    document.getElementById('summaryDivision').addEventListener('change', renderSummary);
    document.getElementById('summaryReloadBtn').addEventListener('click', () => { populateDivisionFilter(); renderSummary(); });

    renderSummary();
});
