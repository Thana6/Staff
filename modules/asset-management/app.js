/**
 * Batticaloa MC Staff Portal — Asset Management (Revenue branch).
 * Backed by the real `staff` database via staff_backend/api/revenue_assets_*.php
 * and revenue_assets_valuation_*.php.
 *
 * Registers council-owned Land / Building / Other assets with their
 * ownership documents (Deed, Vesting Order, Survey Plan, Building Plan),
 * a map location, a photo, a valuation history (one entry per year), and
 * a current-position status (Lease / Rent / Not in Use / MC Usage / ...)
 * with its own change history — same "setup vs. everyday action" and
 * "history trail" patterns already used across this portal.
 *
 * Photos are downsized client-side (canvas, max 900px wide) and sent to
 * the API as a JPEG data: URL, stored in `revenue_assets.photo_data_url` —
 * same representation as the old localStorage version, just server-side now.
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

const ASSET_TYPES = ['Land', 'Building', 'Other'];
const POSITIONS = ['Lease', 'Rent', 'Not in Use', 'MC Usage', 'Under Construction', 'Encroached', 'Other'];
const REVENUE_POSITIONS = ['Lease', 'Rent'];

const state = {
    editingId: null,
    search: '',
    typeFilter: 'all',
    positionFilter: 'all',
    activeId: null,       // asset open in the detail modal
    pendingDeleteId: null,
    photoDataUrl: '',
};
const charts = {};

/* ---------------------------------------------------------------
   Data cache
   --------------------------------------------------------------- */
let ASSETS = [];
async function refreshAssets() { ASSETS = await apiGet('revenue_assets_list.php'); }
function loadAssets() { return ASSETS; }

/* ---------------------------------------------------------------
   Helpers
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
function formatDate(iso) {
    if (!iso) return '&mdash;';
    const [y, m, d] = iso.split('-').map(Number);
    return new Date(y, m - 1, d).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' });
}
function formatDateTimeIso(iso) {
    if (!iso) return '&mdash;';
    return new Date(iso).toLocaleString('en-GB', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });
}
function formatMoney(n) {
    return 'Rs. ' + Number(n || 0).toLocaleString('en-LK', { maximumFractionDigits: 0 });
}
function positionSlug(pos) { return (pos || '').replace(/\s+/g, '-'); }

function latestValuation(asset) {
    if (!asset.valuations || !asset.valuations.length) return null;
    return [...asset.valuations].sort((a, b) => b.year - a.year || b.addedAt.localeCompare(a.addedAt))[0];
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
   Photo upload (resize client-side, store as data URL)
   --------------------------------------------------------------- */
function handlePhotoFile(file) {
    if (!file || !file.type.startsWith('image/')) return;
    const reader = new FileReader();
    reader.onload = (e) => {
        const img = new Image();
        img.onload = () => {
            const maxW = 900;
            const scale = Math.min(1, maxW / img.width);
            const canvas = document.createElement('canvas');
            canvas.width = Math.round(img.width * scale);
            canvas.height = Math.round(img.height * scale);
            const ctx = canvas.getContext('2d');
            ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
            state.photoDataUrl = canvas.toDataURL('image/jpeg', 0.72);
            document.getElementById('photoPreview').src = state.photoDataUrl;
            document.getElementById('photoPreview').style.display = 'block';
            document.getElementById('photoHint').style.display = 'none';
        };
        img.src = e.target.result;
    };
    reader.readAsDataURL(file);
}

/* ---------------------------------------------------------------
   Add / Edit form
   --------------------------------------------------------------- */
function resetAssetForm() {
    document.getElementById('assetForm').reset();
    document.getElementById('assetId').value = '';
    document.getElementById('a-valYear').value = new Date().getFullYear();
    document.getElementById('a-position').value = 'Not in Use';
    state.editingId = null;
    state.photoDataUrl = '';
    document.getElementById('photoPreview').style.display = 'none';
    document.getElementById('photoHint').style.display = 'block';
    document.getElementById('editBanner').classList.remove('visible');
    document.getElementById('btnSubmit').innerHTML = '<i class="fas fa-check"></i> Register Asset';
}

function loadIntoForm(id) {
    id = Number(id);
    const a = loadAssets().find((x) => Number(x.id) === id);
    if (!a) return;
    state.editingId = id;
    document.getElementById('assetId').value = a.id;
    document.getElementById('a-type').value = a.assetType;
    document.getElementById('a-name').value = a.name;
    document.getElementById('a-deed').value = a.ownership.deedNo || '';
    document.getElementById('a-deedDate').value = a.ownership.deedDate || '';
    document.getElementById('a-vesting').value = a.ownership.vestingOrderNo || '';
    document.getElementById('a-vestingDate').value = a.ownership.vestingOrderDate || '';
    document.getElementById('a-survey').value = a.ownership.surveyPlanNo || '';
    document.getElementById('a-surveyDate').value = a.ownership.surveyPlanDate || '';
    document.getElementById('a-bplan').value = a.ownership.buildingPlanNo || '';
    document.getElementById('a-bplanDate').value = a.ownership.buildingPlanDate || '';
    document.getElementById('a-locDesc').value = a.location.description || '';
    document.getElementById('a-lat').value = a.location.lat ?? '';
    document.getElementById('a-lng').value = a.location.lng ?? '';

    state.photoDataUrl = a.photo || '';
    if (a.photo) {
        document.getElementById('photoPreview').src = a.photo;
        document.getElementById('photoPreview').style.display = 'block';
        document.getElementById('photoHint').style.display = 'none';
    } else {
        document.getElementById('photoPreview').style.display = 'none';
        document.getElementById('photoHint').style.display = 'block';
    }

    const latest = latestValuation(a);
    document.getElementById('a-valYear').value = latest ? latest.year : new Date().getFullYear();
    document.getElementById('a-valAmount').value = latest ? latest.amount : '';

    document.getElementById('a-position').value = a.currentPosition;
    document.getElementById('a-positionNote').value = a.positionNote || '';

    document.getElementById('editBanner').classList.add('visible');
    document.getElementById('btnSubmit').innerHTML = '<i class="fas fa-check"></i> Update Asset';

    closeDetailModal();
    if (document.getElementById('shell').classList.contains('sidebar-collapsed')) {
        document.getElementById('shell').classList.remove('sidebar-collapsed');
    }
    document.getElementById('formSidebar').scrollIntoView({ behavior: 'smooth', block: 'start' });
}

async function handleAssetSubmit(e) {
    e.preventDefault();
    const assetType = document.getElementById('a-type').value;
    const name = document.getElementById('a-name').value.trim();
    const deedNo = document.getElementById('a-deed').value.trim();
    const deedDate = document.getElementById('a-deedDate').value;
    const vestingOrderNo = document.getElementById('a-vesting').value.trim();
    const vestingOrderDate = document.getElementById('a-vestingDate').value;
    const surveyPlanNo = document.getElementById('a-survey').value.trim();
    const surveyPlanDate = document.getElementById('a-surveyDate').value;
    const buildingPlanNo = document.getElementById('a-bplan').value.trim();
    const buildingPlanDate = document.getElementById('a-bplanDate').value;
    const locDescription = document.getElementById('a-locDesc').value.trim();
    const lat = document.getElementById('a-lat').value;
    const lng = document.getElementById('a-lng').value;
    const valYear = Number(document.getElementById('a-valYear').value);
    const valAmount = Number(document.getElementById('a-valAmount').value);
    const currentPosition = document.getElementById('a-position').value;
    const positionNote = document.getElementById('a-positionNote').value.trim();

    if (!assetType || !name || !valYear || valAmount === '' || isNaN(valAmount) || !currentPosition) {
        showToast('info', 'fas fa-circle-info', 'Please fill Asset Type, Name, Valuation Year/Value and Current Position.');
        return;
    }

    const payload = {
        assetType, name,
        deedNo, deedDate, vestingOrderNo, vestingOrderDate, surveyPlanNo, surveyPlanDate, buildingPlanNo, buildingPlanDate,
        locDescription, lat: lat === '' ? null : Number(lat), lng: lng === '' ? null : Number(lng),
        photo: state.photoDataUrl,
        currentPosition, positionNote,
    };

    try {
        if (state.editingId) {
            const list = loadAssets();
            const a = list.find((x) => Number(x.id) === Number(state.editingId));
            if (!a) return;
            await apiPost('revenue_assets_update.php', { id: state.editingId, ...payload });
            showToast('success', 'fas fa-circle-check', `${a.refNo} updated`);
        } else {
            payload.valYear = valYear;
            payload.valAmount = valAmount;
            const result = await apiPost('revenue_assets_create.php', payload);
            showToast('success', 'fas fa-circle-check', `${result.refNo} registered`);
        }
        await refreshAssets();
        resetAssetForm();
        renderAll();
    } catch (err) {
        showToast('info', 'fas fa-circle-info', err.message || 'Failed to save asset');
    }
}

/* ---------------------------------------------------------------
   Filters / table
   --------------------------------------------------------------- */
function filteredAssets() {
    const q = state.search.trim().toLowerCase();
    return loadAssets()
        .filter((a) => state.typeFilter === 'all' || a.assetType === state.typeFilter)
        .filter((a) => state.positionFilter === 'all' || a.currentPosition === state.positionFilter)
        .filter((a) => !q || a.refNo.toLowerCase().includes(q) || a.name.toLowerCase().includes(q) || (a.location.description || '').toLowerCase().includes(q))
        .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
}

function renderTable() {
    const list = filteredAssets();
    const tbody = document.getElementById('tableBody');
    document.getElementById('recordsMeta').textContent = `${list.length} of ${loadAssets().length} asset${loadAssets().length === 1 ? '' : 's'}`;

    if (!list.length) {
        tbody.innerHTML = `<tr><td colspan="7" class="empty-state"><i class="fas fa-building-circle-xmark" style="font-size:1.4rem;display:block;margin-bottom:8px;color:var(--text-light);"></i>No assets found.</td></tr>`;
        return;
    }
    tbody.innerHTML = list.map((a) => {
        const latest = latestValuation(a);
        return `
        <tr data-open="${a.id}">
            <td>${a.photo ? `<img class="thumb-cell" src="${a.photo}">` : `<div class="thumb-placeholder"><i class="fas fa-image"></i></div>`}</td>
            <td class="ref-cell">${escapeHtml(a.refNo)}</td>
            <td><span class="badge type-${a.assetType}">${a.assetType}</span></td>
            <td class="name-cell"><strong>${escapeHtml(a.name)}</strong><span>${escapeHtml(a.location.description || 'No location set')}</span></td>
            <td><span class="badge pos-${positionSlug(a.currentPosition)}">${escapeHtml(a.currentPosition)}</span></td>
            <td>${latest ? `${latest.year}: ${formatMoney(latest.amount)}` : '&mdash;'}</td>
            <td>
                <div class="action-cell">
                    <button class="icon-btn view" data-view="${a.id}" title="View"><i class="fas fa-eye"></i></button>
                    <button class="icon-btn edit" data-edit="${a.id}" title="Edit"><i class="fas fa-pen"></i></button>
                    <button class="icon-btn del" data-del="${a.id}" title="Delete"><i class="fas fa-trash"></i></button>
                </div>
            </td>
        </tr>`;
    }).join('');

    tbody.querySelectorAll('[data-open]').forEach((row) => row.addEventListener('click', (e) => {
        if (e.target.closest('[data-del]') || e.target.closest('[data-edit]')) return;
        openDetailModal(Number(row.dataset.open));
    }));
    tbody.querySelectorAll('[data-view]').forEach((b) => b.addEventListener('click', (e) => { e.stopPropagation(); openDetailModal(Number(b.dataset.view)); }));
    tbody.querySelectorAll('[data-edit]').forEach((b) => b.addEventListener('click', (e) => { e.stopPropagation(); loadIntoForm(Number(b.dataset.edit)); }));
    tbody.querySelectorAll('[data-del]').forEach((b) => b.addEventListener('click', (e) => { e.stopPropagation(); requestDelete(Number(b.dataset.del)); }));
}

function populateFilters() {
    document.getElementById('typeFilter').innerHTML = '<option value="all">All Types</option>' + ASSET_TYPES.map((t) => `<option value="${t}">${t}</option>`).join('');
    document.getElementById('positionFilter').innerHTML = '<option value="all">All Positions</option>' + POSITIONS.map((p) => `<option value="${escapeHtml(p)}">${escapeHtml(p)}</option>`).join('');
}

/* ---------------------------------------------------------------
   KPIs
   --------------------------------------------------------------- */
function renderKpis() {
    const all = loadAssets();
    document.getElementById('kpiTotal').textContent = all.length;
    document.getElementById('kpiRevenue').textContent = all.filter((a) => REVENUE_POSITIONS.includes(a.currentPosition)).length;
    document.getElementById('kpiIdle').textContent = all.filter((a) => a.currentPosition === 'Not in Use').length;
    const totalVal = all.reduce((sum, a) => { const l = latestValuation(a); return sum + (l ? Number(l.amount) : 0); }, 0);
    document.getElementById('kpiValuation').textContent = formatMoney(totalVal);
}

/* ---------------------------------------------------------------
   Charts
   --------------------------------------------------------------- */
function destroyChart(key) { if (charts[key]) { charts[key].destroy(); delete charts[key]; } }

function renderCharts() {
    if (typeof Chart === 'undefined') return; // CDN blocked/offline — rest of the dashboard still works

    const all = loadAssets();

    const typeCounts = ASSET_TYPES.map((t) => all.filter((a) => a.assetType === t).length);
    destroyChart('type');
    charts.type = new Chart(document.getElementById('typeChart'), {
        type: 'doughnut',
        data: { labels: ASSET_TYPES, datasets: [{ data: typeCounts, backgroundColor: ['#2e7d4f', '#2980b9', '#6c4fa1'], borderWidth: 2, borderColor: '#fff' }] },
        options: { responsive: true, maintainAspectRatio: false, cutout: '58%', plugins: { legend: { position: 'bottom', labels: { usePointStyle: true, boxWidth: 8, font: { size: 10 } } } } },
    });

    const posCounts = POSITIONS.map((p) => all.filter((a) => a.currentPosition === p).length);
    destroyChart('position');
    charts.position = new Chart(document.getElementById('positionChart'), {
        type: 'bar',
        data: { labels: POSITIONS, datasets: [{ label: 'Assets', data: posCounts, backgroundColor: '#c9a227', borderRadius: 5, maxBarThickness: 30 }] },
        options: {
            responsive: true, maintainAspectRatio: false,
            plugins: { legend: { display: false } },
            scales: { y: { beginAtZero: true, ticks: { precision: 0, font: { size: 10 } } }, x: { ticks: { font: { size: 9 } } } },
        },
    });
}

/* ---------------------------------------------------------------
   Detail modal — ownership, location, valuation history, position
   --------------------------------------------------------------- */
function openDetailModal(id) {
    id = Number(id);
    const a = loadAssets().find((x) => Number(x.id) === id);
    if (!a) return;
    state.activeId = id;

    const photoEl = document.getElementById('detailPhoto');
    if (a.photo) { photoEl.src = a.photo; photoEl.style.display = 'block'; } else { photoEl.style.display = 'none'; }

    document.getElementById('detailRef').textContent = a.refNo;
    document.getElementById('detailName').textContent = `${a.assetType} — ${a.name}`;

    document.getElementById('detailOwnership').innerHTML = `
        <div class="detail-label">Deed</div><div class="detail-value">${escapeHtml(a.ownership.deedNo) || '&mdash;'}${a.ownership.deedDate ? ' (' + formatDate(a.ownership.deedDate) + ')' : ''}</div>
        <div class="detail-label">Vesting Order</div><div class="detail-value">${escapeHtml(a.ownership.vestingOrderNo) || '&mdash;'}${a.ownership.vestingOrderDate ? ' (' + formatDate(a.ownership.vestingOrderDate) + ')' : ''}</div>
        <div class="detail-label">Survey Plan</div><div class="detail-value">${escapeHtml(a.ownership.surveyPlanNo) || '&mdash;'}${a.ownership.surveyPlanDate ? ' (' + formatDate(a.ownership.surveyPlanDate) + ')' : ''}</div>
        <div class="detail-label">Building Plan</div><div class="detail-value">${escapeHtml(a.ownership.buildingPlanNo) || '&mdash;'}${a.ownership.buildingPlanDate ? ' (' + formatDate(a.ownership.buildingPlanDate) + ')' : ''}</div>
    `;

    document.getElementById('detailLocation').innerHTML = `
        <div class="detail-label">Address</div><div class="detail-value">${escapeHtml(a.location.description) || '&mdash;'}</div>
        <div class="detail-label">Coordinates</div><div class="detail-value">${a.location.lat != null && a.location.lng != null ? `${a.location.lat}, ${a.location.lng}` : '&mdash;'}</div>
    `;
    const mapLink = document.getElementById('detailMapLink');
    const mapFrame = document.getElementById('detailMapFrame');
    if (a.location.lat != null && a.location.lng != null) {
        mapLink.href = `https://www.google.com/maps?q=${a.location.lat},${a.location.lng}`;
        mapLink.style.display = 'inline-flex';
        mapFrame.src = `https://www.google.com/maps?q=${a.location.lat},${a.location.lng}&output=embed`;
        mapFrame.style.display = 'block';
    } else {
        mapLink.style.display = 'none';
        mapFrame.style.display = 'none';
        mapFrame.src = '';
    }

    renderValuationTable(a);

    document.getElementById('detailPosition').innerHTML = `<span class="badge pos-${positionSlug(a.currentPosition)}">${escapeHtml(a.currentPosition)}</span>`;
    document.getElementById('detailPositionNote').textContent = a.positionNote || '—';
    document.getElementById('pos-new').value = a.currentPosition;
    document.getElementById('pos-note').value = '';
    renderPositionTimeline(a);

    document.getElementById('modalDetail').classList.add('active');
}
function closeDetailModal() {
    document.getElementById('modalDetail').classList.remove('active');
    state.activeId = null;
}

function renderValuationTable(asset) {
    const rows = [...asset.valuations].sort((a, b) => b.year - a.year);
    const table = document.getElementById('valuationTable');
    if (!rows.length) {
        table.innerHTML = `<tr><td style="color:var(--text-light);padding:6px 0;">No valuation recorded yet.</td></tr>`;
        return;
    }
    table.innerHTML = `
        <thead><tr><th>Year</th><th>Value</th><th>Note</th><th></th></tr></thead>
        <tbody>${rows.map((v) => `
            <tr>
                <td>${v.year}</td>
                <td>${formatMoney(v.amount)}</td>
                <td>${escapeHtml(v.note) || '&mdash;'}</td>
                <td><button class="mini-del" data-del-val="${v.id}" title="Remove"><i class="fas fa-xmark"></i></button></td>
            </tr>`).join('')}</tbody>
    `;
    table.querySelectorAll('[data-del-val]').forEach((b) => b.addEventListener('click', () => removeValuation(Number(b.dataset.delVal))));
}

async function addValuation() {
    if (!state.activeId) return;
    const year = Number(document.getElementById('v-year').value);
    const amount = Number(document.getElementById('v-amount').value);
    const note = document.getElementById('v-note').value.trim();
    if (!year || isNaN(amount)) { showToast('info', 'fas fa-circle-info', 'Enter a year and value.'); return; }

    try {
        await apiPost('revenue_assets_valuation_add.php', { assetId: state.activeId, year, amount, note });
        await refreshAssets();
        const a = loadAssets().find((x) => Number(x.id) === Number(state.activeId));

        document.getElementById('v-year').value = '';
        document.getElementById('v-amount').value = '';
        document.getElementById('v-note').value = '';
        showToast('success', 'fas fa-circle-check', 'Valuation added');
        renderValuationTable(a);
        renderAll();
    } catch (err) {
        showToast('info', 'fas fa-circle-info', err.message || 'Failed to add valuation');
    }
}
async function removeValuation(valId) {
    if (!state.activeId) return;
    try {
        await apiPost('revenue_assets_valuation_delete.php', { id: valId });
        await refreshAssets();
        const a = loadAssets().find((x) => Number(x.id) === Number(state.activeId));
        showToast('info', 'fas fa-trash', 'Valuation removed');
        renderValuationTable(a);
        renderAll();
    } catch (err) {
        showToast('info', 'fas fa-circle-info', err.message || 'Failed to remove valuation');
    }
}

function renderPositionTimeline(asset) {
    const items = [...(asset.positionHistory || [])].reverse();
    document.getElementById('positionTimeline').innerHTML = items.map((h) => `
        <li><div class="t-status">${escapeHtml(h.position)}</div>${h.note ? `<div class="t-note">${escapeHtml(h.note)}</div>` : ''}<div class="t-time">${formatDateTimeIso(h.at)}</div></li>
    `).join('');
}

async function updatePosition() {
    if (!state.activeId) return;
    const newPosition = document.getElementById('pos-new').value;
    const note = document.getElementById('pos-note').value.trim();
    const a = loadAssets().find((x) => Number(x.id) === Number(state.activeId));
    if (!a) return;

    try {
        await apiPost('revenue_assets_update.php', {
            id: a.id, assetType: a.assetType, name: a.name,
            deedNo: a.ownership.deedNo, deedDate: a.ownership.deedDate,
            vestingOrderNo: a.ownership.vestingOrderNo, vestingOrderDate: a.ownership.vestingOrderDate,
            surveyPlanNo: a.ownership.surveyPlanNo, surveyPlanDate: a.ownership.surveyPlanDate,
            buildingPlanNo: a.ownership.buildingPlanNo, buildingPlanDate: a.ownership.buildingPlanDate,
            locDescription: a.location.description, lat: a.location.lat, lng: a.location.lng,
            photo: a.photo,
            currentPosition: newPosition, positionNote: note,
        });
        await refreshAssets();
        showToast('success', 'fas fa-circle-check', `Position updated to ${newPosition}`);
        openDetailModal(a.id);
        renderAll();
    } catch (err) {
        showToast('info', 'fas fa-circle-info', err.message || 'Failed to update position');
    }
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
        await apiPost('revenue_assets_delete.php', { id: state.pendingDeleteId });
        await refreshAssets();
        if (Number(state.activeId) === Number(state.pendingDeleteId)) closeDetailModal();
        if (Number(state.editingId) === Number(state.pendingDeleteId)) resetAssetForm();
        state.pendingDeleteId = null;
        document.getElementById('modalDelete').classList.remove('active');
        showToast('info', 'fas fa-trash', 'Asset deleted');
        renderAll();
    } catch (err) {
        showToast('info', 'fas fa-circle-info', err.message || 'Failed to delete asset');
    }
}

/* ---------------------------------------------------------------
   Export
   --------------------------------------------------------------- */
function exportReport() {
    const rows = filteredAssets();
    const header = ['Ref No', 'Type', 'Name', 'Location', 'Latitude', 'Longitude', 'Deed No', 'Vesting Order No', 'Survey Plan No', 'Building Plan No', 'Latest Valuation Year', 'Latest Valuation (Rs.)', 'Current Position', 'Position Notes'];
    const lines = [header.join(',')];
    rows.forEach((a) => {
        const latest = latestValuation(a);
        lines.push([
            a.refNo, a.assetType, `"${a.name}"`, `"${a.location.description || ''}"`,
            a.location.lat ?? '', a.location.lng ?? '',
            `"${a.ownership.deedNo || ''}"`, `"${a.ownership.vestingOrderNo || ''}"`, `"${a.ownership.surveyPlanNo || ''}"`, `"${a.ownership.buildingPlanNo || ''}"`,
            latest ? latest.year : '', latest ? latest.amount : '',
            a.currentPosition, `"${(a.positionNote || '').replace(/"/g, '""')}"`,
        ].join(','));
    });
    const blob = new Blob([lines.join('\n')], { type: 'text/csv' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `bmc-asset-report-${todayISO()}.csv`;
    link.click();
    URL.revokeObjectURL(url);
    showToast('success', 'fas fa-download', 'Asset report exported');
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
    renderCharts();
    renderTable();
}

/* ---------------------------------------------------------------
   Init
   --------------------------------------------------------------- */
document.addEventListener('DOMContentLoaded', async () => {
    updateDateTime();
    setInterval(updateDateTime, 30000);

    populateFilters();
    resetAssetForm();

    document.getElementById('assetForm').addEventListener('submit', handleAssetSubmit);
    document.getElementById('btnClear').addEventListener('click', () => setTimeout(resetAssetForm, 0));

    document.getElementById('photoDrop').addEventListener('click', () => document.getElementById('a-photo').click());
    document.getElementById('a-photo').addEventListener('change', (e) => handlePhotoFile(e.target.files[0]));

    document.getElementById('searchInput').addEventListener('input', (e) => { state.search = e.target.value; renderTable(); });
    document.getElementById('typeFilter').addEventListener('change', (e) => { state.typeFilter = e.target.value; renderTable(); });
    document.getElementById('positionFilter').addEventListener('change', (e) => { state.positionFilter = e.target.value; renderTable(); });
    document.getElementById('btnResetFilters').addEventListener('click', () => {
        state.search = ''; state.typeFilter = 'all'; state.positionFilter = 'all';
        document.getElementById('searchInput').value = '';
        document.getElementById('typeFilter').value = 'all';
        document.getElementById('positionFilter').value = 'all';
        renderTable();
    });
    document.getElementById('btnExport').addEventListener('click', exportReport);

    document.getElementById('detailClose').addEventListener('click', closeDetailModal);
    document.getElementById('modalDetail').addEventListener('click', (e) => { if (e.target.id === 'modalDetail') closeDetailModal(); });
    document.getElementById('btnAddValuation').addEventListener('click', addValuation);
    document.getElementById('btnUpdatePosition').addEventListener('click', updatePosition);
    document.getElementById('btnEditFromDetail').addEventListener('click', () => loadIntoForm(state.activeId));
    document.getElementById('btnDeleteFromDetail').addEventListener('click', () => { const id = state.activeId; closeDetailModal(); requestDelete(id); });

    document.getElementById('delCancel').addEventListener('click', () => {
        state.pendingDeleteId = null;
        document.getElementById('modalDelete').classList.remove('active');
    });
    document.getElementById('delConfirm').addEventListener('click', confirmDelete);
    document.getElementById('modalDelete').addEventListener('click', (e) => { if (e.target.id === 'modalDelete') { state.pendingDeleteId = null; e.currentTarget.classList.remove('active'); } });

    document.getElementById('btnToggleSidebar').addEventListener('click', () => document.getElementById('shell').classList.toggle('sidebar-collapsed'));

    try {
        await refreshAssets();
    } catch (err) {
        showToast('info', 'fas fa-circle-info', err.message || 'Failed to load assets');
    }
    renderAll();
});
