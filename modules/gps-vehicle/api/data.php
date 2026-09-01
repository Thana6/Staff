<?php
/**
 * api/data.php — returns the daily report + monthly summary as JSON.
 *
 * Query params:
 *   mode = today | yesterday | thisMonth | lastMonth | custom
 *   start, end = YYYY-MM-DD  (only used when mode=custom)
 */

header('Content-Type: application/json');

require __DIR__ . '/protrack_lib.php';

try {
    $config = loadConfig();

    $mode = $_GET['mode'] ?? 'yesterday';
    $start = $_GET['start'] ?? null;
    $end = $_GET['end'] ?? null;

    $dates = buildDateRange($mode, $start, $end);

    if (count($dates) > 31) {
        http_response_code(400);
        echo json_encode(['error' => 'Date range too large — please pick 31 days or fewer.']);
        exit;
    }

    $dailyRows = buildReport($config, $dates);
    $monthlyRows = buildMonthlySummary($dailyRows);

    echo json_encode([
        'dailyRows' => $dailyRows,
        'monthlyRows' => $monthlyRows,
        'dumpingGroundName' => $config['dumpingGround']['name'],
    ]);
} catch (Throwable $e) {
    http_response_code(500);
    echo json_encode(['error' => $e->getMessage()]);
}
