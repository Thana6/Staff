<?php
/**
 * Copy this file to config.php (same folder) and fill in your real values.
 * config.php is only ever loaded server-side via `require` — never share it
 * or place a copy anywhere inside a public web folder other than here.
 */
return [
    'account' => 'mcbatticaloa',
    'password' => 'l@lK5EUMAGm8Kd9f',

    'timezoneOffsetHours' => 5.5,

    'vehicles' => [
        ['imei' => '883651138000786', 'plateNumber' => 'RF-8441', 'name' => 'Puliyantheevu-MCB-108'],
		['imei' => '883651138000777', 'plateNumber' => 'ZB-0146', 'name' => 'Puliyantheevu-MCB-109'],
		['imei' => '883651138000922', 'plateNumber' => 'LF-3213', 'name' => 'Puliyantheevu-MCB-68'],
		['imei' => '883651138000888', 'plateNumber' => 'ZB-0147', 'name' => 'Kooddamunai-MCB-61'],
		['imei' => '883651138000779', 'plateNumber' => 'RE-1030', 'name' => 'Kooddamunai-MCB-94'],
		['imei' => '883651138000782', 'plateNumber' => 'RA-9467', 'name' => 'Veddukkadu-MCB-77'],
		['imei' => '883651138000780', 'plateNumber' => 'RE-2275', 'name' => 'Veddukkadu-MCB-96'],
		['imei' => '883651138000785', 'plateNumber' => 'RB-9395', 'name' => 'Mamanagam-MCB-80'],
		['imei' => '883651138000787', 'plateNumber' => 'RF-8439', 'name' => 'Mamanagam-MCB-106'],
		['imei' => '883651138000776', 'plateNumber' => 'RF-8438', 'name' => 'Iruthayapuram-MCB-105'],
		['imei' => '883651138000920', 'plateNumber' => 'RE-2285', 'name' => 'Iruthayapuram-MCB-74'],
		['imei' => '883651138000783', 'plateNumber' => 'RE-2295', 'name' => 'Kallady-MCB-97'],
		['imei' => '883651138000778', 'plateNumber' => 'RF-8440', 'name' => 'Navatkudah-MCB-107'],
		['imei' => '883651138000775', 'plateNumber' => 'RA-1455', 'name' => 'Kokkuvil-MCB-74'],
		
    ],

    'dumpingGround' => [
        'name' => 'Dumping Ground 1',
        'latitude' => 7.7231543,
        'longitude' => 81.6747954,
        'radiusMeters' => 100,
    ],

    'waitingThresholdMinutes' => 15,
    'stoppedSpeedKmh' => 2,
];
