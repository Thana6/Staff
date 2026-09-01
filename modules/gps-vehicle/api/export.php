<?php
/**
 * api/export.php — same data as data.php, but streams it as a downloadable
 * .xlsx file. Same query params: mode, start, end.
 */

require __DIR__ . '/../vendor/autoload.php';
require __DIR__ . '/protrack_lib.php';

use PhpOffice\PhpSpreadsheet\Spreadsheet;
use PhpOffice\PhpSpreadsheet\Writer\Xlsx;

try {
    $config = loadConfig();

    $mode = $_GET['mode'] ?? 'yesterday';
    $start = $_GET['start'] ?? null;
    $end = $_GET['end'] ?? null;

    $dates = buildDateRange($mode, $start, $end);
    if (count($dates) > 31) {
        http_response_code(400);
        die('Date range too large — please pick 31 days or fewer.');
    }

    $dailyRows = buildReport($config, $dates);
    $monthlyRows = buildMonthlySummary($dailyRows);

    $spreadsheet = new Spreadsheet();

    $daily = $spreadsheet->getActiveSheet();
    $daily->setTitle('Daily Report');
    $dailyHeaders = ['Date', 'Vehicle', 'Plate Number', 'Start Time', 'End Time', 'KM',
        'Waiting Stops (>15min)', 'Total Waiting Minutes', 'Dumping Ground Loads'];
    $daily->fromArray($dailyHeaders, null, 'A1');
    $daily->getStyle('A1:I1')->getFont()->setBold(true);

    $r = 2;
    foreach ($dailyRows as $row) {
        $daily->fromArray([
            $row['date'], $row['vehicleName'], $row['plateNumber'], $row['startTime'], $row['endTime'],
            $row['km'], $row['waitingEvents'], $row['waitingTotalMinutes'], $row['dumpingVisits'],
        ], null, "A$r");
        $r++;
    }
    foreach (range('A', 'I') as $col) $daily->getColumnDimension($col)->setAutoSize(true);
    $daily->setAutoFilter('A1:I1');

    $monthly = $spreadsheet->createSheet();
    $monthly->setTitle('Monthly Summary');
    $monthlyHeaders = ['Month', 'Vehicle', 'Plate Number', 'Days Reported', 'Total KM',
        'Total Waiting Stops (>15min)', 'Total Waiting Minutes', 'Total Dumping Ground Loads'];
    $monthly->fromArray($monthlyHeaders, null, 'A1');
    $monthly->getStyle('A1:H1')->getFont()->setBold(true);

    $r = 2;
    foreach ($monthlyRows as $row) {
        $monthly->fromArray([
            $row['month'], $row['vehicleName'], $row['plateNumber'], $row['daysReported'],
            $row['totalKm'], $row['totalWaitingEvents'], $row['totalWaitingMinutes'], $row['totalDumpingVisits'],
        ], null, "A$r");
        $r++;
    }
    foreach (range('A', 'H') as $col) $monthly->getColumnDimension($col)->setAutoSize(true);
    $monthly->setAutoFilter('A1:H1');

    $filename = 'gps_report_' . implode('_to_', [$dates[0], end($dates)]) . '.xlsx';

    header('Content-Type: application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    header('Content-Disposition: attachment;filename="' . $filename . '"');
    header('Cache-Control: max-age=0');

    $writer = new Xlsx($spreadsheet);
    $writer->save('php://output');
} catch (Throwable $e) {
    http_response_code(500);
    header('Content-Type: text/plain');
    die('Export failed: ' . $e->getMessage());
}
