<?php
/**
 * protrack_lib.php — shared functions for talking to the ProTrack365 Open API
 * and turning raw GPS data into the 5 report fields Batticaloa MC needs.
 * Used by both api/data.php (dashboard JSON) and api/export.php (Excel download).
 */

const API_BASE = 'https://api.protrack365.com/api';

function loadConfig(): array {
    $configPath = __DIR__ . '/config.php';
    if (!file_exists($configPath)) {
        http_response_code(500);
        die(json_encode(['error' => 'config.php not found. Copy config.example.php to config.php and fill it in.']));
    }
    return require $configPath;
}

function localMidnightUnix(string $dateStr, float $tzOffsetHours): int {
    $dt = new DateTime($dateStr . ' 00:00:00', new DateTimeZone('UTC'));
    return $dt->getTimestamp() - (int) round($tzOffsetHours * 3600);
}

function addDays(string $dateStr, int $n): string {
    $dt = new DateTime($dateStr, new DateTimeZone('UTC'));
    $dt->modify("$n day");
    return $dt->format('Y-m-d');
}

function formatLocalTime(?int $unixSeconds, float $tzOffsetHours): string {
    if ($unixSeconds === null) return '';
    $dt = new DateTime('@' . ($unixSeconds + (int) round($tzOffsetHours * 3600)));
    $dt->setTimezone(new DateTimeZone('UTC'));
    return $dt->format('H:i:s');
}

function haversineMeters(float $lat1, float $lon1, float $lat2, float $lon2): float {
    $R = 6371000;
    $toRad = fn($v) => $v * M_PI / 180;
    $dLat = $toRad($lat2 - $lat1);
    $dLon = $toRad($lon2 - $lon1);
    $a = sin($dLat / 2) ** 2 + cos($toRad($lat1)) * cos($toRad($lat2)) * sin($dLon / 2) ** 2;
    return 2 * $R * asin(sqrt($a));
}

// Builds the list of YYYY-MM-DD dates for a given mode.
function buildDateRange(string $mode, ?string $startDate = null, ?string $endDate = null): array {
    $today = new DateTime('now', new DateTimeZone('UTC'));
    $todayStr = $today->format('Y-m-d');

    switch ($mode) {
        case 'today':
            return [$todayStr];

        case 'yesterday':
            return [addDays($todayStr, -1)];

        case 'thisMonth': {
            $cur = $today->format('Y-m-01');
            $dates = [];
            while ($cur <= $todayStr) {
                $dates[] = $cur;
                $cur = addDays($cur, 1);
            }
            return $dates;
        }

        case 'lastMonth': {
            $firstOfThisMonth = new DateTime($today->format('Y-m-01'), new DateTimeZone('UTC'));
            $lastOfLastMonth = clone $firstOfThisMonth;
            $lastOfLastMonth->modify('-1 day');
            $firstOfLastMonth = new DateTime($lastOfLastMonth->format('Y-m-01'), new DateTimeZone('UTC'));

            $dates = [];
            $cur = $firstOfLastMonth->format('Y-m-d');
            $end = $lastOfLastMonth->format('Y-m-d');
            while ($cur <= $end) {
                $dates[] = $cur;
                $cur = addDays($cur, 1);
            }
            return $dates;
        }

        case 'custom':
        default: {
            $dates = [];
            $cur = $startDate;
            while ($cur <= $endDate) {
                $dates[] = $cur;
                $cur = addDays($cur, 1);
            }
            return $dates;
        }
    }
}

function httpGetJson(string $url): array {
    $caInfo = __DIR__ . '/../cacert.pem';
    $ch = curl_init($url);
    curl_setopt_array($ch, [
        CURLOPT_RETURNTRANSFER => true,
        CURLOPT_TIMEOUT => 30,
        CURLOPT_SSL_VERIFYPEER => true,
        CURLOPT_CAINFO => $caInfo,
    ]);
    $body = curl_exec($ch);
    if ($body === false) {
        $err = curl_error($ch);
        $errno = curl_errno($ch);
        curl_close($ch);
        $caStatus = file_exists($caInfo) ? 'found (' . filesize($caInfo) . ' bytes)' : 'MISSING at ' . $caInfo;
        throw new RuntimeException("HTTP request failed [errno $errno]: $err (cacert.pem: $caStatus)");
    }
    curl_close($ch);
    $data = json_decode($body, true);
    if ($data === null) {
        throw new RuntimeException("Invalid JSON response from: $url");
    }
    return $data;
}

function getAccessToken(string $account, string $password): string {
    $time = time();
    $signature = md5(md5($password) . $time);
    $url = API_BASE . '/authorization?time=' . $time .
        '&account=' . urlencode($account) .
        '&signature=' . $signature;

    $data = httpGetJson($url);
    if (($data['code'] ?? -1) !== 0) {
        throw new RuntimeException('Authorization failed (code ' . ($data['code'] ?? '?') . '): ' . ($data['message'] ?? 'unknown error'));
    }
    return $data['record']['access_token'];
}

function getPlaybackPoints(string $imei, string $token, int $begintime, int $endtime): array {
    $points = [];
    $cursor = $begintime;

    while (true) {
        $url = API_BASE . "/playback?access_token=$token&imei=$imei&begintime=$cursor&endtime=$endtime";
        $data = httpGetJson($url);

        if (($data['code'] ?? -1) !== 0) {
            if (($data['code'] ?? null) === 20023) break; // No Data
            throw new RuntimeException("Playback failed for $imei (code " . ($data['code'] ?? '?') . '): ' . ($data['message'] ?? ''));
        }
        if (empty($data['record'])) break;

        $rows = array_values(array_filter(explode(';', $data['record']), fn($r) => $r !== ''));
        $parsed = array_map(function ($row) {
            [$lon, $lat, $gpstime, $speed, $course] = explode(',', $row);
            return [
                'lon' => (float) $lon, 'lat' => (float) $lat, 'time' => (int) $gpstime,
                'speed' => (float) $speed, 'course' => (float) $course,
            ];
        }, $rows);

        if (!empty($points) && !empty($parsed) && $parsed[0]['time'] === end($points)['time']) {
            array_shift($parsed);
        }
        $points = array_merge($points, $parsed);

        if (count($rows) < 1000) break;
        $lastRow = explode(',', end($rows));
        $cursor = (int) $lastRow[2];
    }

    return $points;
}

function getMileageKm(string $imei, string $token, int $begintime, int $endtime): float {
    $url = API_BASE . "/device/mileage?access_token=$token&imeis=$imei&begintime=$begintime&endtime=$endtime";
    $data = httpGetJson($url);
    if (($data['code'] ?? -1) !== 0) {
        if (($data['code'] ?? null) === 20023) return 0.0;
        throw new RuntimeException("Mileage failed for $imei (code " . ($data['code'] ?? '?') . '): ' . ($data['message'] ?? ''));
    }
    foreach (($data['record'] ?? []) as $rec) {
        if ($rec['imei'] === $imei) return (float) $rec['mileage'];
    }
    return 0.0;
}

function analyzeDay(array $points, array $dumpingGround, float $waitingThresholdMinutes, float $stoppedSpeedKmh): array {
    if (empty($points)) {
        return ['startTime' => null, 'endTime' => null, 'waitingEvents' => 0, 'waitingTotalMinutes' => 0, 'dumpingVisits' => 0];
    }

    usort($points, fn($a, $b) => $a['time'] <=> $b['time']);

    $startTime = $points[0]['time'];
    $endTime = $points[count($points) - 1]['time'];

    $waitingEvents = 0;
    $waitingTotalSeconds = 0;
    $runStart = null;
    $prevTime = null;

    foreach ($points as $p) {
        $stopped = $p['speed'] <= $stoppedSpeedKmh;
        if ($stopped) {
            if ($runStart === null) $runStart = $p['time'];
            $prevTime = $p['time'];
        } else {
            if ($runStart !== null) {
                $durationSec = $prevTime - $runStart;
                if ($durationSec >= $waitingThresholdMinutes * 60) {
                    $waitingEvents++;
                    $waitingTotalSeconds += $durationSec;
                }
                $runStart = null;
            }
        }
    }
    if ($runStart !== null) {
        $durationSec = $prevTime - $runStart;
        if ($durationSec >= $waitingThresholdMinutes * 60) {
            $waitingEvents++;
            $waitingTotalSeconds += $durationSec;
        }
    }

    $dumpingVisits = 0;
    $insideDumpingGround = false;
    foreach ($points as $p) {
        $dist = haversineMeters($p['lat'], $p['lon'], $dumpingGround['latitude'], $dumpingGround['longitude']);
        $inside = $dist <= $dumpingGround['radiusMeters'];
        if ($inside && !$insideDumpingGround) $dumpingVisits++;
        $insideDumpingGround = $inside;
    }

    return [
        'startTime' => $startTime, 'endTime' => $endTime, 'waitingEvents' => $waitingEvents,
        'waitingTotalMinutes' => (int) round($waitingTotalSeconds / 60), 'dumpingVisits' => $dumpingVisits,
    ];
}

// Runs the full report for a set of dates + vehicles. Returns daily rows.
function buildReport(array $config, array $dates): array {
    $tz = $config['timezoneOffsetHours'];
    $token = getAccessToken($config['account'], $config['password']);
    $tokenIssuedAt = time();
    $TOKEN_MAX_AGE_SEC = 90 * 60;

    $dailyRows = [];

    foreach ($dates as $date) {
        $dayStart = localMidnightUnix($date, $tz);
        $dayEnd = min(localMidnightUnix(addDays($date, 1), $tz), time());

        foreach ($config['vehicles'] as $vehicle) {
            if (time() - $tokenIssuedAt > $TOKEN_MAX_AGE_SEC) {
                $token = getAccessToken($config['account'], $config['password']);
                $tokenIssuedAt = time();
            }

            $points = getPlaybackPoints($vehicle['imei'], $token, $dayStart, $dayEnd);
            $km = getMileageKm($vehicle['imei'], $token, $dayStart, $dayEnd);
            $analysis = analyzeDay($points, $config['dumpingGround'], $config['waitingThresholdMinutes'], $config['stoppedSpeedKmh']);

            $dailyRows[] = [
                'date' => $date,
                'vehicleName' => $vehicle['name'],
                'plateNumber' => $vehicle['plateNumber'],
                'startTime' => formatLocalTime($analysis['startTime'], $tz),
                'endTime' => formatLocalTime($analysis['endTime'], $tz),
                'km' => round($km, 1),
                'waitingEvents' => $analysis['waitingEvents'],
                'waitingTotalMinutes' => $analysis['waitingTotalMinutes'],
                'dumpingVisits' => $analysis['dumpingVisits'],
            ];
        }
    }

    return $dailyRows;
}

function buildMonthlySummary(array $dailyRows): array {
    $byKey = [];
    foreach ($dailyRows as $row) {
        $month = substr($row['date'], 0, 7);
        $key = $month . '|' . $row['plateNumber'];
        if (!isset($byKey[$key])) {
            $byKey[$key] = [
                'month' => $month, 'vehicleName' => $row['vehicleName'], 'plateNumber' => $row['plateNumber'],
                'totalKm' => 0.0, 'totalWaitingEvents' => 0, 'totalWaitingMinutes' => 0,
                'totalDumpingVisits' => 0, 'daysReported' => 0,
            ];
        }
        $byKey[$key]['totalKm'] += $row['km'];
        $byKey[$key]['totalWaitingEvents'] += $row['waitingEvents'];
        $byKey[$key]['totalWaitingMinutes'] += $row['waitingTotalMinutes'];
        $byKey[$key]['totalDumpingVisits'] += $row['dumpingVisits'];
        $byKey[$key]['daysReported'] += 1;
    }
    foreach ($byKey as &$row) {
        $row['totalKm'] = round($row['totalKm'], 1);
    }
    return array_values($byKey);
}
