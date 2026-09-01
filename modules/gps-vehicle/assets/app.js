const modeSelect = document.getElementById('mode');
const customDates = document.getElementById('customDates');
const startDateInput = document.getElementById('startDate');
const endDateInput = document.getElementById('endDate');
const generateBtn = document.getElementById('generateBtn');
const exportBtn = document.getElementById('exportBtn');
const statusBox = document.getElementById('status');
const dailyTbody = document.querySelector('#dailyTable tbody');
const monthlyTbody = document.querySelector('#monthlyTable tbody');

modeSelect.addEventListener('change', () => {
  customDates.hidden = modeSelect.value !== 'custom';
});

function buildQuery() {
  const mode = modeSelect.value;
  const params = new URLSearchParams({ mode });
  if (mode === 'custom') {
    if (!startDateInput.value || !endDateInput.value) {
      throw new Error('Please pick both a start and end date.');
    }
    params.set('start', startDateInput.value);
    params.set('end', endDateInput.value);
  }
  return params;
}

function showStatus(message, type) {
  statusBox.hidden = false;
  statusBox.textContent = message;
  statusBox.className = 'status ' + type;
}

function hideStatus() {
  statusBox.hidden = true;
}

function renderEmptyRow(tbody, colspan, message) {
  tbody.innerHTML = `<tr><td class="empty-state" colspan="${colspan}">${message}</td></tr>`;
}

function renderDaily(rows) {
  if (!rows.length) {
    renderEmptyRow(dailyTbody, 9, 'No data for this range.');
    return;
  }
  dailyTbody.innerHTML = rows.map(r => `
    <tr>
      <td>${r.date}</td>
      <td>${r.vehicleName}</td>
      <td>${r.plateNumber}</td>
      <td>${r.startTime || '—'}</td>
      <td>${r.endTime || '—'}</td>
      <td>${r.km}</td>
      <td>${r.waitingEvents}</td>
      <td>${r.waitingTotalMinutes}</td>
      <td>${r.dumpingVisits}</td>
    </tr>
  `).join('');
}

function renderMonthly(rows) {
  if (!rows.length) {
    renderEmptyRow(monthlyTbody, 8, 'No data for this range.');
    return;
  }
  monthlyTbody.innerHTML = rows.map(r => `
    <tr>
      <td>${r.month}</td>
      <td>${r.vehicleName}</td>
      <td>${r.plateNumber}</td>
      <td>${r.daysReported}</td>
      <td>${r.totalKm}</td>
      <td>${r.totalWaitingEvents}</td>
      <td>${r.totalWaitingMinutes}</td>
      <td>${r.totalDumpingVisits}</td>
    </tr>
  `).join('');
}

async function generateReport() {
  let params;
  try {
    params = buildQuery();
  } catch (err) {
    showStatus(err.message, 'error');
    return;
  }

  showStatus('Fetching GPS data from ProTrack365 — this can take a little while for longer ranges…', 'loading');
  generateBtn.disabled = true;

  try {
    const res = await fetch('api/data.php?' + params.toString());
    const data = await res.json();

    if (!res.ok) {
      throw new Error(data.error || 'Something went wrong.');
    }

    document.getElementById('dumpingHeader').textContent =
      `${data.dumpingGroundName || 'Dumping Ground'} Loads`;

    renderDaily(data.dailyRows);
    renderMonthly(data.monthlyRows);
    hideStatus();
  } catch (err) {
    showStatus('Error: ' + err.message, 'error');
  } finally {
    generateBtn.disabled = false;
  }
}

function exportReport() {
  let params;
  try {
    params = buildQuery();
  } catch (err) {
    showStatus(err.message, 'error');
    return;
  }
  window.location = 'api/export.php?' + params.toString();
}

generateBtn.addEventListener('click', generateReport);
exportBtn.addEventListener('click', exportReport);

// Load a default (yesterday) report on page open.
generateReport();
