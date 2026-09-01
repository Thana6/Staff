/**
 * Batticaloa MC Staff Portal — council branch & service directory.
 * Single source of truth for "which branch handles which citizen
 * service" — used by the Token System (Dashboard, Counter Console,
 * TV Display) and intended for reuse by any other module that needs
 * the same branch/service list (assign-to pickers, routing, etc.),
 * matching how modules-data.js is the single source for the portal's
 * own navigation.
 *
 * BRANCHES: code -> { name, counter, color }. Codes double as the
 * token-number prefix (e.g. PLU-001) and the short "service code"
 * shown on the TV display.
 *
 * SERVICE_BRANCH_MAP: every citizen-facing service -> the branch code
 * that handles it. SERVICES is just its keys, kept in the grouped
 * order below (not alphabetical) so dropdowns read the way staff
 * actually think about them, branch by branch.
 */

const BRANCHES = {
    PLU: { name: 'Planning Unit', counter: 'Counter 1', color: '#1a2e5a' },
    WRK: { name: 'Works Branch', counter: 'Counter 2', color: '#2e7d4f' },
    PHD: { name: 'Public Health', counter: 'Counter 3', color: '#2980b9' },
    AR: { name: 'Assessment Revenue', counter: 'Counter 4', color: '#c9a227' },
    MR: { name: 'Miscellaneous Revenue', counter: 'Counter 5', color: '#6c4fa1' },
    FOF: { name: 'Front Office', counter: 'Counter 6', color: '#c0392b' },
};

const SERVICE_BRANCH_MAP = {
    // 1. Planning Unit
    'Building Plan (BA)': 'PLU',
    'Survey Plan Approval (PM)': 'PLU',
    'Land Subdivision (SD)': 'PLU',
    'Land Amalgamation (AL)': 'PLU',
    'Certificate of Conformity (CofC)': 'PLU',
    'Fire Clearance Certificate': 'PLU',
    'Street Line Certificate / Building Line Certificate': 'PLU',

    // 2. Works Branch
    'Complaints': 'WRK',
    'Street Light': 'WRK',
    'Road Construction': 'WRK',
    'Drainage Construction': 'WRK',
    'Road Cutting – Water Supply Connection': 'WRK',
    'Vehicle Rent': 'WRK',
    'Water Request': 'WRK',
    'Cutting Trees': 'WRK',

    // 3. Public Health
    'Environment Protection License (EPL)': 'PHD',
    'Solid Waste Disposal': 'PHD',
    'Waste Water Removal / Toilet Waste Removal': 'PHD',
    'Cremation': 'PHD',
    'Burial': 'PHD',
    'Memorial Pillar': 'PHD',
    'Registration of Food Premises': 'PHD',
    'Compost Sale': 'PHD',
    'Dog, Cat, Rabies Vaccination': 'PHD',
    'Dog, Cat – Birth Control Surgery': 'PHD',
    'Slaughter House Service': 'PHD',

    // 4. Assessment Revenue (AR)
    'Pay Assessment Tax': 'AR',
    'Assessment Name Change (ATD)': 'AR',
    'New Assessment Number': 'AR',
    'Ownership Certificate': 'AR',
    'Non-Vesting Certificate': 'AR',

    // 5. Miscellaneous Revenue (MR)
    'Trade Tax': 'MR',
    'Trade License': 'MR',
    'Advertisement Tax': 'MR',
    'MC Shop Lease and Rent': 'MR',
    'Hall, Ground Reservation': 'MR',
    'Promotional Tax': 'MR',
    'Entertainment Tax': 'MR',
    'Bicycle License': 'MR',

    // Front Office
    'Meet Hon. Mayor': 'FOF',
    'Meet Commissioner': 'FOF',
    'Pay Tax': 'FOF',
    'RTI': 'FOF',
};

const SERVICES = Object.keys(SERVICE_BRANCH_MAP);

/** Defensive lookup — falls back to a neutral placeholder instead of
 *  throwing if a token references a branch code no longer in the map
 *  (e.g. old data from before a branch list change). */
function getBranch(code) {
    return BRANCHES[code] || { name: 'Unknown Branch', counter: '—', color: '#8a96ab' };
}
