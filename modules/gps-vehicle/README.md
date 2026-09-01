# Batticaloa MC — GPS Report Dashboard (HTML + CSS + JS + PHP)

A self-contained web dashboard for garbage truck GPS reports, hosted on
your own Windows Server. Pick a date range, view the report in-browser,
and export it to Excel.

Reports 5 fields per vehicle per day:
1. **Vehicle start time**
2. **Vehicle end time**
3. **KM travelled**
4. **Waiting/idle stops over 15 minutes** (count + total minutes)
5. **Number of loads dropped at Thiruperumthurai Dumping Ground**

It talks directly to ProTrack365's own [Open API](https://www.protrack365.com/api.jsp)
from the **server side** (PHP) — your password never touches the browser
and is never exposed to visitors of the page.

## Folder structure

```
gps-dashboard/
├── index.html          ← the dashboard page (open this in a browser)
├── assets/
│   ├── style.css
│   └── app.js
├── api/
│   ├── protrack_lib.php   ← shared functions (no changes needed)
│   ├── data.php            ← JSON endpoint the dashboard calls
│   ├── export.php          ← Excel download endpoint
│   └── config.example.php  ← copy to config.php and fill in
├── composer.json
└── web.config           ← for IIS (blocks direct access to config.php)
```

## 1. Install PHP + a web server on Windows Server

Easiest path: install **IIS** (Windows feature) plus PHP via the
[Microsoft Web Platform Installer](https://www.iis.net/downloads/microsoft/web-platform-installer)
or manually via [IIS + FastCGI + PHP](https://learn.microsoft.com/iis/application-frameworks/scenario-build-a-php-website-on-iis/configuring-step-1-install-iis-and-php).

Alternative (quicker to get running for testing): install
[XAMPP for Windows](https://www.apachefriends.org/) which bundles Apache
+ PHP together — just drop this folder into `C:\xampp\htdocs\gps-dashboard`.

Either way, confirm PHP works:
```
php -v
```

## 2. Install Composer & dependencies

Install Composer from https://getcomposer.org/Composer-Setup.exe, then in
this folder run:

```
composer install
```

(This pulls in PhpSpreadsheet, used only by the Excel export button.)

## 3. Configure

```
cd api
copy config.example.php config.php
```

Edit `api/config.php` and fill in:

| Field | How to get it |
|---|---|
| `account` / `password` | Your ProTrack365 login (`mcbatticaloa` / your password) |
| `vehicles[].imei` | ProTrack365 → Device list (or `/api/device/list`) — each truck's GPS unit has a unique IMEI |
| `vehicles[].plateNumber` | The truck's plate number |
| `dumpingGround.latitude/longitude` | Right-click the dumping ground location in Google Maps to copy its coordinates |
| `dumpingGround.radiusMeters` | Default 150m — widen if the site is large |

**`config.php` contains your password — never place a copy in a public
folder, never email it, never commit it to version control.** The included
`web.config` blocks direct browser access to it as an extra safeguard.
Since that password was shared in chat earlier, rotate it in ProTrack365
once this is set up.

## 4. Open the dashboard

Point your browser at wherever IIS/XAMPP is serving the folder, e.g.:

```
http://localhost/gps-dashboard/
```

or, if this server has a hostname reachable by council staff:

```
http://your-server-name/gps-dashboard/
```

Staff pick a range (Yesterday, Today, This month, Last month, or a custom
date range), click **Generate Report**, and can click **Export to Excel**
to download the same data as a formatted `.xlsx` file.

## Notes

- **Large ranges are capped at 31 days** in one request (ProTrack365's own
  playback API returns a lot of data per vehicle per day — a whole year at
  once would be slow and heavy). For year-end reporting, run a few
  month-sized custom ranges and combine the Excel exports, or ask me and
  I can add multi-month batching.
- **How the numbers are calculated** — same logic as the report script:
  start/end = first & last GPS point of the day; KM = ProTrack365's own
  mileage endpoint; waiting = continuous stretches of speed ≤2 km/h lasting
  15+ minutes; dumping ground loads = GPS track crossing from outside to
  inside the configured radius.

## Troubleshooting

- **Blank page / "config.php not found"** — you haven't copied
  `config.example.php` to `config.php` yet.
- **"Authorization failed (code 20001)"** — wrong account/password in
  `config.php`.
- **Export button downloads an error page instead of a file** — check that
  `composer install` was run (PhpSpreadsheet must be present in `vendor/`).
- **Dashboard loads but never finishes "Fetching…"** — check the PHP error
  log; likely the server can't reach `api.protrack365.com` (firewall/proxy
  blocking outbound HTTPS).
