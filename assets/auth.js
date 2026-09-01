/**
 * Batticaloa MC Staff Portal — login page logic.
 * Depends on assets/session.js being loaded first (setSession, getSession).
 *
 * Signs in against staff_backend/api/auth_login.php, which starts a real PHP
 * session (required by every staff_backend endpoint's require_staff_session()).
 * The sessionStorage session set here is just a client-side UX cache — every
 * module page's inline guard script and the topbar username read it instead
 * of round-tripping to auth_check.php on every navigation — so it's kept in
 * lockstep with the server session rather than replacing it.
 */

const AUTH_LOGIN_API = '../staff_backend/api/auth_login.php';

// Already logged in? Skip straight to the dashboard.
(function () {
    const existing = getSession();
    if (existing && existing.username) {
        window.location.href = 'dashboard.html';
    }
})();

const loginForm = document.getElementById('login-form');
const errorBox = document.getElementById('login-error');
const errorText = document.getElementById('login-error-text');

loginForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    const username = document.getElementById('username').value;
    const password = document.getElementById('password').value;
    const submitBtn = loginForm.querySelector('.login-btn');
    submitBtn.disabled = true;

    try {
        const response = await fetch(AUTH_LOGIN_API, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            credentials: 'same-origin',
            body: JSON.stringify({ username, password }),
        });
        const result = await response.json().catch(() => null);
        if (!response.ok || !result || !result.ok) {
            throw new Error((result && result.message) || 'Incorrect username or password.');
        }

        errorBox.classList.remove('visible');
        setSession(username, { label: result.data.role, access: result.data.access || [] });
        window.location.href = 'dashboard.html';
    } catch (err) {
        errorText.textContent = err.message;
        errorBox.classList.add('visible');
    } finally {
        submitBtn.disabled = false;
    }
});
