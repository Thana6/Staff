/**
 * Batticaloa MC Staff Portal — shared session handling.
 *
 * This is a lightweight, browser-only login for gating an internal
 * portal's navigation — it is NOT real authentication. The username
 * list and "123" password are exactly what was specified for this
 * portal; there is no server-side check, so anyone who opens the
 * browser console can bypass it. For a real deployment, replace this
 * with server-side sessions (PHP session + password_hash, matching
 * the auth pattern already used by the council's other tools) before
 * this goes anywhere beyond an internal, trusted network.
 */

const STAFF_USERS = {
    Admin:  { password: '123', label: 'Administrator',    access: ['works', 'health', 'revenue', 'admin', 'accounts'] },
    AR:     { password: '123', label: 'AR Branch',         access: ['revenue'] },
    MR:     { password: '123', label: 'MR Branch',         access: ['revenue'] },
    ET:     { password: '123', label: 'ET Branch',         access: [] },
    Acct:   { password: '123', label: 'Accounts Branch',   access: ['accounts'] },
    PLU:    { password: '123', label: 'PLU Branch',        access: [] },
    Health: { password: '123', label: 'Health Division',   access: ['health'] },
    Works:  { password: '123', label: 'Works Division',    access: ['works'] },
};

const SESSION_KEY = 'bmc_staff_session';

function getSession() {
    try {
        return JSON.parse(sessionStorage.getItem(SESSION_KEY) || 'null');
    } catch (e) {
        return null;
    }
}

function setSession(username, user) {
    sessionStorage.setItem(SESSION_KEY, JSON.stringify({
        username,
        role: user.label,
        access: user.access,
        loginAt: Date.now(),
    }));
}

function clearSession() {
    sessionStorage.removeItem(SESSION_KEY);
}

/** Call at the top of any page that requires login. Redirects to the
 *  login page (adjusting the relative path for pages nested under
 *  modules/) if there's no active session. */
function requireLogin(loginPath) {
    const session = getSession();
    if (!session || !session.username) {
        window.location.href = loginPath || 'index.html';
    }
    return session;
}

function initials(username) {
    return username.slice(0, 2).toUpperCase();
}
