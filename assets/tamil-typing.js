/**
 * Batticaloa MC Staff Portal — Tamil (Bamini layout) typing assistant.
 *
 * Drop this one script tag onto any page and it self-attaches to every
 * plain text field on it (text inputs, search boxes, textareas — including
 * search/filter bars) so staff and citizens can switch a field between
 * English and Tamil typing with Ctrl+Space, without touching their OS
 * input language. While in Tamil mode, the same physical keys used by the
 * well-known "Bamini" Tamil keyboard produce proper Tamil Unicode text
 * (not a legacy Bamini font glyph) — so the value saved to the database is
 * normal Tamil Unicode, readable anywhere.
 *
 * Usage (this is all that's needed on almost every page — point the src
 * at wherever this file lives relative to the page, e.g. "assets/
 * tamil-typing.js" from a staff/ root page, "../../assets/tamil-typing.js"
 * from a staff/modules/<name>/ page, or plain "tamil-typing.js" for the
 * sibling copies in kiosk/ and mcweb/):
 *   <script src="assets/tamil-typing.js"></script>
 *
 * It automatically finds and wires up every eligible <input type="text">,
 * <input type="search"> (no `type` at all counts as text too) and
 * <textarea> already on the page, and keeps watching for ones added later
 * (e.g. dynamically-rendered modals/rows). Fields that clearly aren't free
 * text — phone/NIC/email/reference-number/amount/coordinate-style fields
 * (by `type` or by a recognised id/name token — see EXCLUDE_TOKENS), plus
 * anything `readonly`/`disabled` — are skipped automatically. Add
 * `data-no-tamil` to any field to opt it out explicitly, or call
 * `BMCTamilTyping.attach(el)` yourself for anything the heuristic misses.
 *
 * Key mapping source: the open-source "Suratha Bamini" Keyman keyboard
 * (thamizha_bamini, thamizha.com / SIL Global) — the standard Bamini-layout
 * Tamil Unicode keyboard used in Sri Lanka. Only the letter/punctuation
 * keys actually used for Tamil text are remapped; digits and all other
 * punctuation always pass through untouched, exactly as typed.
 */
(function (global) {
    'use strict';

    // ── Tamil Unicode building blocks ──────────────────────────────────────
    const PULLI = '்';   // ்
    const AYTHAM = 'ஃ';  // ஃ
    const VS_I = 'ி';    // ி
    const VS_II = 'ீ';   // ீ
    const VS_AA = 'ா';   // ா
    const VS_U = 'ு';    // ு
    const VS_UU = 'ூ';   // ூ
    const VS_E = 'ெ';    // ெ
    const VS_EE = 'ே';   // ே
    const VS_AI = 'ை';   // ை
    const VS_O = 'ொ';    // ொ
    const VS_OO = 'ோ';   // ோ
    const VS_AU = 'ௌ';   // ௌ
    const V_O = 'ஒ';     // ஒ
    const V_AU = 'ஔ';    // ஔ

    // Plain consonants (implicit "a" sound) — the core Bamini letter keys.
    const CONSONANTS = {
        f: 'க', // க
        q: 'ங', // ங
        r: 'ச', // ச
        '[': 'ஜ', // ஜ
        Q: 'ஞ', // ஞ
        l: 'ட', // ட
        z: 'ண', // ண
        j: 'த', // த
        e: 'ந', // ந
        d: 'ன', // ன
        g: 'ப', // ப
        k: 'ம', // ம
        a: 'ய', // ய
        u: 'ர', // ர
        w: 'ற', // ற
        y: 'ல', // ல
        s: 'ள', // ள
        o: 'ழ', // ழ
        t: 'வ', // வ
        '\\': 'ஷ', // ஷ
        ']': 'ஸ', // ஸ
        '`': 'ஹ', // ஹ
    };
    const PLAIN_CONSONANT_CHARS = new Set(Object.values(CONSONANTS));

    // Shift+letter shortcuts for consonant + short "u" (ு) — e.g. F => கு,
    // matching the exact same keystroke Bamini-font typists already use in
    // Word (this is not a general "add a matra" key — it's these specific
    // 16 shift positions only).
    const CONSONANT_U = {
        F: 'கு', R: 'சு', L: 'டு', Z: 'ணு',
        J: 'து', E: 'நு', D: 'னு', G: 'பு',
        K: 'மு', A: 'யு', U: 'ரு', W: 'று',
        Y: 'லு', S: 'ளு', O: 'ழு', T: 'வு',
    };

    // A handful of dedicated single-key shortcuts for common consonant +
    // matra combinations, exactly as the Bamini font keyboard assigns them
    // in Word — not derivable from the general rules above.
    const EXTRA_SHORTCUTS = {
        H: 'ர்',  // ர + பிள்ளை (pulli)
        b: 'டி',  // ட + ி
        B: 'டீ',  // ட + ீ
        '^': 'டூ', // ட + ூ
        '#': 'சூ', // ச + ூ
        $: 'கூ',  // க + ூ
        '%': 'மூ', // ம + ூ
        '&': 'ரூ', // ர + ூ
    };

    // Independent vowels (word-initial / standalone).
    const VOWELS = {
        m: 'அ', M: 'ஆ', ',': 'இ', '<': 'ஈ',
        c: 'உ', C: 'ஊ', v: 'எ', V: 'ஏ',
        I: 'ஐ', x: 'ஒ', X: 'ஓ',
    };

    // ── Per-field state ─────────────────────────────────────────────────────
    const stateMap = new WeakMap();
    function getState(el) {
        let s = stateMap.get(el);
        if (!s) { s = { mode: 'en', pending: null }; stateMap.set(el, s); }
        return s;
    }

    // ── Low-level text editing helpers (cursor-relative, selection-aware) ──
    function charBeforeCursor(el) {
        const start = el.selectionStart;
        if (start == null || start < 1) return '';
        return el.value.charAt(start - 1);
    }
    function hasSelection(el) {
        return el.selectionStart == null || el.selectionStart !== el.selectionEnd;
    }
    function insertAtCursor(el, text) {
        const start = el.selectionStart ?? el.value.length;
        const end = el.selectionEnd ?? el.value.length;
        const val = el.value;
        el.value = val.slice(0, start) + text + val.slice(end);
        const pos = start + text.length;
        el.setSelectionRange(pos, pos);
        el.dispatchEvent(new Event('input', { bubbles: true }));
    }
    function replaceLastChar(el, newChar) {
        const start = el.selectionStart ?? el.value.length;
        if (start < 1) { insertAtCursor(el, newChar); return; }
        const val = el.value;
        el.value = val.slice(0, start - 1) + newChar + val.slice(start);
        const pos = start - 1 + newChar.length;
        el.setSelectionRange(pos, pos);
        el.dispatchEvent(new Event('input', { bubbles: true }));
    }
    // Consonant + a pending front vowel sign (ெ/ே/ை, typed *before* the
    // consonant per Bamini convention) combine as [consonant][vowel-sign] —
    // that is the correct Unicode storage order even though the vowel sign
    // then renders to the *left* of the consonant on screen.
    function insertConsonant(state, el, consonantChar) {
        if (state.pending) {
            insertAtCursor(el, consonantChar + state.pending);
            state.pending = null;
        } else {
            insertAtCursor(el, consonantChar);
        }
    }
    function flushPending(state, el) {
        if (state.pending) { insertAtCursor(el, state.pending); state.pending = null; }
    }

    // ── Key handling ─────────────────────────────────────────────────────
    function handleTamilKey(state, el, key) {
        // Keys that extend/promote a pending front vowel sign.
        if (key === 'n') { state.pending = (state.pending === VS_E) ? VS_EE : VS_E; return true; }
        if (key === 'N') { state.pending = VS_EE; return true; }
        if (key === 'i') { state.pending = VS_AI; return true; }

        // Any other key: a pending vowel sign that isn't being consumed by a
        // following consonant gets flushed in as a standalone character
        // first (better than silently dropping what the user typed).
        const isConsonant = Object.prototype.hasOwnProperty.call(CONSONANTS, key);
        if (state.pending && !isConsonant) flushPending(state, el);

        const noSel = !hasSelection(el);

        if (isConsonant) { insertConsonant(state, el, CONSONANTS[key]); return true; }
        if (Object.prototype.hasOwnProperty.call(CONSONANT_U, key)) { insertAtCursor(el, CONSONANT_U[key]); return true; }
        if (Object.prototype.hasOwnProperty.call(EXTRA_SHORTCUTS, key)) { insertAtCursor(el, EXTRA_SHORTCUTS[key]); return true; }
        if (Object.prototype.hasOwnProperty.call(VOWELS, key)) { insertAtCursor(el, VOWELS[key]); return true; }

        if (key === ';') { insertAtCursor(el, PULLI); return true; }
        if (key === '/') { insertAtCursor(el, AYTHAM); return true; }

        if (key === 'p') {
            if (noSel && charBeforeCursor(el) === VS_I) replaceLastChar(el, VS_II);
            else insertAtCursor(el, VS_I);
            return true;
        }
        if (key === 'P') { insertAtCursor(el, VS_II); return true; }

        if (key === 'h') {
            const cb = noSel ? charBeforeCursor(el) : '';
            if (cb === VS_E) replaceLastChar(el, VS_O);
            else if (cb === VS_EE) replaceLastChar(el, VS_OO);
            else insertAtCursor(el, VS_AA);
            return true;
        }

        if (key === 's') {
            const cb = noSel ? charBeforeCursor(el) : '';
            if (cb === VS_E) replaceLastChar(el, VS_AU);
            else if (cb === V_O) replaceLastChar(el, V_AU);
            else insertConsonant(state, el, CONSONANTS.s);
            return true;
        }

        if (key === '-') {
            const cb = noSel ? charBeforeCursor(el) : '';
            if (PLAIN_CONSONANT_CHARS.has(cb)) insertAtCursor(el, VS_U);
            else if (cb === VS_U) replaceLastChar(el, VS_UU);
            else insertAtCursor(el, '-');
            return true;
        }

        return false; // not a mapped key — let the browser handle it natively
    }

    // ── Mode toggle ─────────────────────────────────────────────────────
    function setMode(el, mode) {
        const state = getState(el);
        if (state.pending) flushPending(state, el);
        state.mode = mode;
        el.classList.toggle('tamil-typing-active', mode === 'ta');
        el.setAttribute('lang', mode === 'ta' ? 'ta' : 'en');
    }
    function toggleMode(el) {
        const state = getState(el);
        setMode(el, state.mode === 'ta' ? 'en' : 'ta');
    }

    let styleInjected = false;
    function injectStyleOnce() {
        if (styleInjected) return;
        styleInjected = true;
        const style = document.createElement('style');
        style.textContent = `
            .tamil-typing-active { font-family: 'Noto Sans Tamil', 'Latha', 'InaiMathi', Inter, sans-serif; }
        `;
        document.head.appendChild(style);
    }

    // ── Public API ───────────────────────────────────────────────────────
    function attach(target) {
        const els = typeof target === 'string' ? document.querySelectorAll(target)
            : (target instanceof NodeList || Array.isArray(target)) ? target : [target];

        els.forEach((el) => {
            if (!el || stateMap.has(el)) return;
            const state = getState(el);
            injectStyleOnce();

            el.addEventListener('keydown', (e) => {
                // Ctrl+Space toggles the mode regardless of current state.
                if (e.ctrlKey && e.code === 'Space' && !e.altKey && !e.metaKey) {
                    e.preventDefault();
                    toggleMode(el);
                    return;
                }

                if (state.mode !== 'ta') return; // English: fully native behaviour
                if (e.ctrlKey || e.altKey || e.metaKey) return; // let browser shortcuts through (copy/paste/undo…)

                if (e.key === 'Backspace') {
                    if (state.pending) { state.pending = null; e.preventDefault(); }
                    return; // otherwise, normal backspace
                }

                if (e.key.length !== 1) return; // Tab/Enter/arrows/etc. pass through

                const handled = handleTamilKey(state, el, e.key);
                if (handled) e.preventDefault();
            });

            el.addEventListener('blur', () => flushPending(state, el));
        });
    }

    function getMode(el) { return getState(el).mode; }
    function setLanguage(el, mode) { setMode(el, mode === 'ta' ? 'ta' : 'en'); }

    // ── Auto-attach: find every eligible field on the page, and any added later ──
    // id/name tokens (split on non-alphanumeric characters, matched whole —
    // "t-ref" → {t, ref}) that mark a field as *not* free text, even when
    // its `type` attribute is plain "text".
    const EXCLUDE_TOKENS = new Set([
        'nic', 'passport', 'phone', 'tel', 'mobile', 'fax', 'email', 'mail', 'otp', 'pin',
        'pwd', 'password', 'captcha', 'code', 'ref', 'reference', 'amount', 'price', 'cost',
        'fee', 'qty', 'quantity', 'count', 'url', 'website', 'link', 'account', 'iban', 'swift',
        'bic', 'zip', 'postal', 'pincode', 'lat', 'lng', 'latitude', 'longitude', 'coordinate',
        'coordinates', 'hex', 'color', 'colour', 'username', 'ip', 'mac', 'serial', 'imei', 'vat', 'pan',
    ]);
    function isEligibleField(el) {
        if (!(el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement)) return false;
        if (el.hasAttribute('data-no-tamil') || el.disabled || el.readOnly) return false;
        if (el instanceof HTMLInputElement) {
            const t = (el.getAttribute('type') || 'text').toLowerCase();
            if (t !== 'text' && t !== 'search') return false;
        }
        const tokens = ((el.id || '') + ' ' + (el.name || '')).toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
        return !tokens.some((tok) => EXCLUDE_TOKENS.has(tok));
    }
    function autoAttachWithin(root) {
        root.querySelectorAll('input, textarea').forEach((el) => { if (isEligibleField(el)) attach(el); });
    }
    function initAutoAttach() {
        autoAttachWithin(document);
        if (typeof MutationObserver === 'undefined' || !document.body) return;
        const observer = new MutationObserver((mutations) => {
            mutations.forEach((mutation) => {
                mutation.addedNodes.forEach((node) => {
                    if (node.nodeType !== 1) return;
                    if ((node.tagName === 'INPUT' || node.tagName === 'TEXTAREA') && isEligibleField(node)) attach(node);
                    else if (node.querySelectorAll) autoAttachWithin(node);
                });
            });
        });
        observer.observe(document.body, { childList: true, subtree: true });
    }
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', initAutoAttach);
    else initAutoAttach();

    global.BMCTamilTyping = { attach, toggle: toggleMode, getMode, setLanguage };
})(window);
