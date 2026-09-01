/**
 * Batticaloa MC Staff Portal — module registry.
 * Single source of truth for the sidebar and the dashboard's module
 * launcher grid, so the two never drift out of sync.
 *
 * `live: true`  → links to a fully working dashboard already built.
 * `live: false` → links to a placeholder page (module not built yet).
 * `count`/`desc` are illustrative demo figures for the launcher cards —
 * see the note in dashboard.js about swapping these for a real fetch()
 * once the underlying modules share a backend.
 */

const PORTAL_SECTIONS = [
    {
        key: 'mywork',
        title: 'My Works',
        alwaysVisible: true,
        items: [
            { label: 'Meetings', icon: 'fa-people-group', href: 'modules/meetings/index.html', live: true, count: 12, desc: 'Schedule and manage meetings' },
            { label: 'Task Management', icon: 'fa-list-check', href: 'modules/task-management/index.html', live: true, count: 8, desc: 'Track and manage assigned tasks' },
        ],
    },
    {
        key: 'common',
        title: 'Common Services',
        alwaysVisible: true,
        items: [
            { label: 'Token System', icon: 'fa-ticket', href: 'modules/token-system/index.html', live: true, count: 156, desc: 'Issue and manage citizen tokens' },
            { label: 'Feedback Analysis', icon: 'fa-comments', href: 'modules/feedback/index.html', live: true, count: 89, desc: 'Analyze citizen feedback and ratings' },
            { label: 'File Movement Tracker', icon: 'fa-route', href: 'modules/filetracker/index.html', live: true, count: 34, desc: 'Track file movement across departments' },
            { label: 'Utility Bills', icon: 'fa-file-invoice-dollar', href: 'modules/utility-bills/index.html', live: true, count: 19, desc: 'View and manage utility billing' },
            { label: 'Complaint Management', icon: 'fa-flag', href: 'modules/complaint/index.html', live: true, count: 0, desc: 'Web & letter complaints — assign, investigate, resolve' },
        ],
    },
    {
        key: 'works',
        title: 'Works',
        accessKey: 'works',
        items: [
            { label: 'Street Light Management', icon: 'fa-lightbulb', href: 'modules/street-light/index.html', live: true, count: 22, desc: 'Report and track street light faults' },
            { label: 'Annual Implementation Programme', icon: 'fa-chart-line', href: 'modules/AIP/index.html', live: true, count: 6, desc: 'Track annual capital works progress' },
            { label: 'Works', icon: 'fa-helmet-safety', href: 'modules/works/index.html', live: true, count: 14, desc: 'Coordinate ongoing construction works' },
            { label: 'Vehicle Management', icon: 'fa-truck', href: 'modules/vehicle/index.html', live: true, count: 27, desc: 'Manage council vehicle fleet' },
            { label: 'Road Management', icon: 'fa-road', href: 'modules/road/index.html', live: true, count: 11, desc: 'Plan and track road maintenance' },
        ],
    },
    {
        key: 'health',
        title: 'Health',
        accessKey: 'health',
        items: [
            { label: 'Burial & Cremation', icon: 'fa-archway', href: 'modules/burial/index.html', live: true, count: 9, desc: 'Book cemetery and cremation services' },
            { label: 'Gully Service', icon: 'fa-truck-droplet', href: 'modules/gully-service/index.html', live: true, count: 16, desc: 'Request and schedule gully bowser visits' },
            { label: 'Solid Waste Management', icon: 'fa-dumpster', href: 'modules/SWM/index.html', live: true, count: 31, desc: 'Manage waste collection operations' },
            { label: 'GPS Vehicle', icon: 'fa-location-crosshairs', href: 'modules/gps-vehicle/index.html', live: true, count: 6, desc: 'Live tracking of garbage collection vehicles' },
            { label: 'Garbage Road Report', icon: 'fa-map-location-dot', href: 'modules/garbage-road-report/index.html', live: true, count: 12, desc: 'Manage divisions & supervisors, view coverage report' },
        ],
    },
    {
        key: 'revenue',
        title: 'Revenue',
        accessKey: 'revenue',
        items: [
            { label: 'Revenue', icon: 'fa-sack-dollar', href: 'modules/revenue/index.html', live: false, count: 24, desc: 'Track assessment tax and revenue' },
            { label: 'Reservation Calendar', icon: 'fa-calendar-days', href: 'modules/reservation/index.html', live: true, count: 58, desc: 'Book council halls and grounds' },
            { label: 'Asset Management', icon: 'fa-building-columns', href: 'modules/asset-management/index.html', live: true, count: 0, desc: 'Register council land, buildings & other assets' },
        ],
    },
    {
        key: 'admin',
        title: 'Administration',
        accessKey: 'admin',
        items: [
            { label: 'Staff Management (HRM)', icon: 'fa-users-gear', href: 'modules/HRM/index.html', live: true, count: 58, desc: 'Manage staff records and attendance' },
            { label: 'RTI', icon: 'fa-file-circle-question', href: 'modules/rti/index.html', live: true, count: 7, desc: 'Right to Information requests' },
            { label: 'Mail Management', icon: 'fa-envelope-open-text', href: 'modules/mail-management/index.html', live: true, count: 0, desc: 'Log and track incoming post, hand-delivered & e-mail correspondence' },
            { label: 'Leave Management', icon: 'fa-calendar-check', href: 'modules/leave-management/index.html', live: true, count: 0, desc: 'Mark and track staff leave on a calendar' },
            { label: 'Training Management', icon: 'fa-chalkboard-user', href: 'modules/training-management/index.html', live: true, count: 0, desc: 'Mark staff training and track coverage' },
        ],
    },
    {
        key: 'accounts',
        title: 'Accounts',
        accessKey: 'accounts',
        items: [
            { label: 'Store Management', icon: 'fa-warehouse', href: 'modules/store-management/index.html', live: true, count: 0, desc: 'Track store items, stock levels & issues' },
            { label: 'Board of Survey', icon: 'fa-clipboard-check', href: 'modules/board-of-survey/index.html', live: true, count: 0, desc: 'Physical verification of stores & assets' },
            { label: 'Advance to Public Officer', icon: 'fa-hand-holding-dollar', href: 'modules/officer-advance/index.html', live: true, count: 0, desc: 'Grant and recover staff advances' },
            { label: 'Revenue & Expenditure', icon: 'fa-scale-balanced', href: 'modules/revenue-expenditure/index.html', live: true, count: 0, desc: 'Track council income and spending' },
        ],
    },
];
