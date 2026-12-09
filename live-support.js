// ==========================================
// תמיכה בלייב — Live Co-Browsing Support
// ==========================================
// Customer requests live support from the Help panel -> receives link + sends to Email & WhatsApp.
// Admin opens ?support=<token> -> takes live control of the customer's project.
// Customer watches in real time: visual support cursor, click ripples, highlighted buttons,
// live 3D camera & cabinet state sync, with a 1-click Disconnect button at any time.

(function () {
'use strict';

var FN_URL = 'https://meqxnsjycvfgfhdepguo.supabase.co/functions/v1/support-session';

var _role = null;       // 'customer' | 'admin' | null
var _token = null;
var _session = null;
var _channel = null;
var _applyingRemote = false;
var _hooksInstalled = false;
var _stateSyncTimer = null;
var _uiSyncTimer = null;
var _lastCursorSent = 0;
var _lastCamSent = 0;
var _cursorEl = null;
var _bannerEl = null;
var _highlightEl = null;
var _adminConnected = false;
var _uiHooksInstalled = false;

// ── Helpers ─────────────────────────────────────────────────────────────────
function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
        return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
}

async function getAccessToken() {
    var sb = window._supabase;
    if (!sb || !sb.auth) return null;
    try {
        var res = await sb.auth.getSession();
        return res && res.data && res.data.session ? res.data.session.access_token : null;
    } catch (e) {
        return null;
    }
}

async function callSupportFn(payload) {
    var jwt = await getAccessToken();
    if (!jwt) throw new Error('not_signed_in');
    var res = await fetch(FN_URL, {
        method: 'POST',
        headers: {
            'Content-Type': 'application/json',
            'Authorization': 'Bearer ' + jwt
        },
        body: JSON.stringify(payload)
    });
    var data = await res.json().catch(function () { return {}; });
    if (!res.ok) throw new Error(data.error || ('http_' + res.status));
    return data;
}

// ── Styles ──────────────────────────────────────────────────────────────────
function injectStyles() {
    if (document.getElementById('live-support-styles')) return;
    var st = document.createElement('style');
    st.id = 'live-support-styles';
    st.textContent =
        '#live-support-banner{' +
            'position:fixed;top:10px;left:50%;transform:translateX(-50%);z-index:999990;' +
            'display:flex;align-items:center;gap:10px;padding:8px 14px;border-radius:999px;' +
            'background:#0f172a;color:#fff;font-family:inherit;font-size:13px;font-weight:600;' +
            'box-shadow:0 10px 30px rgba(15,23,42,.35);direction:rtl;max-width:94vw;flex-wrap:wrap;' +
            'border:1px solid rgba(255,255,255,.15);' +
        '}' +
        '#live-support-banner.role-admin{background:linear-gradient(135deg,#4f46e5,#7c3aed);}' +
        '#live-support-banner.role-customer.connected{background:linear-gradient(135deg,#059669,#0d9488);}' +
        '#live-support-banner .ls-dot{width:9px;height:9px;border-radius:50%;background:#fbbf24;flex-shrink:0;animation:lsPulse 1.4s infinite;}' +
        '#live-support-banner.connected .ls-dot,#live-support-banner.role-admin .ls-dot{background:#4ade80;}' +
        '@keyframes lsPulse{0%,100%{opacity:1;transform:scale(1)}50%{opacity:.45;transform:scale(1.3)}}' +
        '#live-support-banner .ls-btn{' +
            'border:none;border-radius:999px;padding:5px 11px;font-size:12px;font-weight:700;' +
            'cursor:pointer;font-family:inherit;display:inline-flex;align-items:center;gap:5px;' +
            'background:rgba(255,255,255,.18);color:#fff;text-decoration:none;transition:background .15s;' +
        '}' +
        '#live-support-banner .ls-btn:hover{background:rgba(255,255,255,.3);}' +
        '#live-support-banner .ls-btn.wa{background:#25d366;color:#fff;}' +
        '#live-support-banner .ls-btn.danger{background:#ef4444;color:#fff;}' +
        '#live-support-banner .ls-btn.save{background:#10b981;color:#fff;}' +

        // Visual remote cursor
        '#live-support-cursor{' +
            'position:fixed;top:0;left:0;z-index:999999;pointer-events:none;' +
            'transform:translate3d(-200px,-200px,0);transition:transform 45ms linear;' +
            'display:none;align-items:flex-start;gap:4px;' +
            // LTR so the arrow sits at the transform origin (left) and the label is to its right.
            // Inherited dir="rtl" would put the label on the left and shift the arrow tip away from the target.
            'direction:ltr;' +
        '}' +
        '#live-support-cursor.visible{display:flex;}' +
        // The arrow path starts at (4,3) inside the 28px box; offset so the tip is exactly at the origin.
        '#live-support-cursor svg{width:28px;height:28px;margin:-3px 0 0 -4px;filter:drop-shadow(0 3px 6px rgba(0,0,0,.45));flex-shrink:0;}' +
        '#live-support-cursor .ls-cursor-tag{' +
            'background:#ef4444;color:#fff;font-size:11px;font-weight:700;padding:2px 8px;' +
            'border-radius:999px;white-space:nowrap;box-shadow:0 3px 10px rgba(239,68,68,.45);' +
            'margin-top:16px;font-family:inherit;direction:rtl;' +
        '}' +

        // Click ripple
        '.ls-click-ripple{' +
            'position:fixed;z-index:999998;pointer-events:none;width:16px;height:16px;' +
            'margin:-8px 0 0 -8px;border-radius:50%;border:3px solid #ef4444;' +
            'background:rgba(239,68,68,.22);animation:lsRipple .55s ease-out forwards;' +
        '}' +
        '@keyframes lsRipple{0%{transform:scale(.5);opacity:1}100%{transform:scale(3.4);opacity:0}}' +

        // Element highlight box
        '#live-support-highlight{' +
            'position:fixed;z-index:999997;pointer-events:none;border:2.5px solid #ef4444;' +
            'border-radius:8px;box-shadow:0 0 0 4px rgba(239,68,68,.22);' +
            'transition:opacity .25s ease;opacity:0;' +
        '}';
    document.head.appendChild(st);
}

// ── Visual Cursor & Effects (Customer side) ─────────────────────────────────
function ensureCursorDOM() {
    injectStyles();
    if (!_cursorEl) {
        _cursorEl = document.createElement('div');
        _cursorEl.id = 'live-support-cursor';
        _cursorEl.innerHTML =
            '<svg viewBox="0 0 28 28" fill="none" xmlns="http://www.w3.org/2000/svg">' +
                '<path d="M4 3L23 12.5L14.5 15.2L11.5 24L4 3Z" fill="#ef4444" stroke="#ffffff" stroke-width="2.2" stroke-linejoin="round"/>' +
            '</svg>' +
            '<span class="ls-cursor-tag">תמיכה</span>';
        document.body.appendChild(_cursorEl);
    }
    if (!_highlightEl) {
        _highlightEl = document.createElement('div');
        _highlightEl.id = 'live-support-highlight';
        document.body.appendChild(_highlightEl);
    }
}

function removeCursorDOM() {
    if (_cursorEl) { _cursorEl.remove(); _cursorEl = null; }
    if (_highlightEl) { _highlightEl.remove(); _highlightEl = null; }
}

function getElementSelector(el) {
    if (!el || el === document.body || el === document.documentElement) return null;
    if (el.id) return '#' + CSS.escape(el.id);
    // Climb up to nearest clickable with id
    var p = el.closest && el.closest('[id]');
    if (p && p.id && p.id !== 'canvas-container' && p.id !== 'live-support-banner') {
        var r = p.getBoundingClientRect();
        if (r.width > 0 && r.width < 420 && r.height > 0 && r.height < 220) {
            return '#' + CSS.escape(p.id);
        }
    }
    return null;
}

function resolveRemoteCoords(payload) {
    // Prefer exact DOM element match so different screen sizes still point to the exact button
    if (payload.sel) {
        try {
            var el = document.querySelector(payload.sel);
            if (el) {
                var r = el.getBoundingClientRect();
                if (r.width > 0 && r.height > 0) {
                    var rx = typeof payload.rx === 'number' ? payload.rx : 0.5;
                    var ry = typeof payload.ry === 'number' ? payload.ry : 0.5;
                    return {
                        x: r.left + r.width * rx,
                        y: r.top + r.height * ry,
                        el: el
                    };
                }
            }
        } catch (e) { /* ignore invalid selector */ }
    }
    return {
        x: (payload.nx || 0) * window.innerWidth,
        y: (payload.ny || 0) * window.innerHeight,
        el: null
    };
}

function showRemoteCursor(payload) {
    ensureCursorDOM();
    var pos = resolveRemoteCoords(payload);
    _cursorEl.classList.add('visible');
    _cursorEl.style.transform = 'translate3d(' + Math.round(pos.x) + 'px,' + Math.round(pos.y) + 'px,0)';
}

function showRemoteClick(payload) {
    ensureCursorDOM();
    var pos = resolveRemoteCoords(payload);
    _cursorEl.classList.add('visible');
    _cursorEl.style.transform = 'translate3d(' + Math.round(pos.x) + 'px,' + Math.round(pos.y) + 'px,0)';

    var rip = document.createElement('div');
    rip.className = 'ls-click-ripple';
    rip.style.left = Math.round(pos.x) + 'px';
    rip.style.top = Math.round(pos.y) + 'px';
    document.body.appendChild(rip);
    setTimeout(function () { rip.remove(); }, 600);

    if (pos.el && _highlightEl) {
        var r = pos.el.getBoundingClientRect();
        _highlightEl.style.left = (r.left - 3) + 'px';
        _highlightEl.style.top = (r.top - 3) + 'px';
        _highlightEl.style.width = (r.width + 6) + 'px';
        _highlightEl.style.height = (r.height + 6) + 'px';
        _highlightEl.style.opacity = '1';
        clearTimeout(_highlightEl._t);
        _highlightEl._t = setTimeout(function () {
            if (_highlightEl) _highlightEl.style.opacity = '0';
        }, 700);
    }
}

// ── UI chrome (side rail / color tabs) ──────────────────────────────────────
function captureLiveUi() {
    var ui = {};
    try {
        var layout = document.getElementById('sb-rail-layout');
        if (layout) ui.sbRail = layout.getAttribute('data-active') || null;
        if (typeof state !== 'undefined') {
            var w = (typeof getWing === 'function') ? getWing() : null;
            ui.colorPart = (w && w.activeColorPart) || state.activeColorPart || null;
            ui.activeWing = state.activeWing || null;
        }
        var wingBtn = document.querySelector('.wing-tab-btn.active');
        if (wingBtn) ui.wingTab = wingBtn.getAttribute('data-wing') || ui.activeWing;
        var edit = document.getElementById('sidebar-edit-content');
        if (edit) ui.editingSidebar = edit.style.display !== 'none';
        var leftOpen = document.getElementById('left-sidebar');
        if (leftOpen) ui.leftSidebarOpen = !leftOpen.classList.contains('collapsed');
    } catch (e) { /* ignore */ }
    return ui;
}

function applyLiveUi(ui) {
    if (!ui || typeof ui !== 'object') return;
    var prevApplying = _applyingRemote;
    _applyingRemote = true;
    try {
        if (ui.sbRail && typeof window._sbRailSelect === 'function') {
            window._sbRailSelect(ui.sbRail, { silent: true });
        }
        if (ui.colorPart) {
            if (typeof window._activateColorPartTab === 'function') {
                window._activateColorPartTab(ui.colorPart);
            } else if (typeof window._selectColorPart === 'function') {
                window._selectColorPart(ui.colorPart);
            }
            if (typeof state !== 'undefined') state.activeColorPart = ui.colorPart;
        }
        var wingId = ui.wingTab || ui.activeWing;
        if (wingId && typeof state !== 'undefined' && state.activeWing !== wingId &&
            typeof window.switchWing === 'function') {
            window.switchWing(wingId);
        }
        if (typeof window._sbRailRefresh === 'function') window._sbRailRefresh();
        if (typeof window._syncPartTabDots === 'function') window._syncPartTabDots();
    } catch (e) {
        console.warn('[live-support] apply UI error:', e);
    } finally {
        // Keep remote flag if a parent applyLiveSnapshot still owns it
        if (!prevApplying) {
            setTimeout(function () { _applyingRemote = false; }, 80);
        } else {
            _applyingRemote = true;
        }
    }
}

function broadcastUiDebounced() {
    if (!_role || !_channel || _applyingRemote) return;
    // Customer only broadcasts UI after the agent has joined
    if (_role === 'customer' && !_adminConnected) return;
    clearTimeout(_uiSyncTimer);
    _uiSyncTimer = setTimeout(function () {
        if (!_role || !_channel || _applyingRemote) return;
        if (_role === 'customer' && !_adminConnected) return;
        _channel.send({
            type: 'broadcast',
            event: 'ui_sync',
            payload: { ui: captureLiveUi(), from: _role, ts: Date.now() }
        });
    }, 90);
}

function _wrapUiFn(name, flag) {
    flag = flag || '_lsWrapped';
    var fn = window[name];
    if (typeof fn !== 'function' || fn[flag]) return;
    window[name] = function () {
        var res = fn.apply(this, arguments);
        if (!_applyingRemote) broadcastUiDebounced();
        return res;
    };
    window[name][flag] = true;
}

function onUiChromeClick(e) {
    if (_applyingRemote || !_role || !_channel) return;
    if (_role === 'customer' && !_adminConnected) return;
    var t = e.target;
    if (!t || !t.closest) return;
    if (t.closest('.sb-rail-btn') || t.closest('.part-tab-btn') || t.closest('.wing-tab-btn') ||
        t.closest('[data-sbtab]') || t.closest('#sb-rail')) {
        // Let the click handler finish updating data-active / active classes first
        setTimeout(broadcastUiDebounced, 0);
    }
}

function installUiSyncHooks() {
    // Re-try wraps: some helpers (_selectColorPart) are assigned after first paint
    _wrapUiFn('_sbRailSelect');
    _wrapUiFn('_activateColorPartTab');
    _wrapUiFn('_selectColorPart');
    _wrapUiFn('switchWing', '_lsUiWrapped');

    if (_uiHooksInstalled) return;
    _uiHooksInstalled = true;
    document.addEventListener('click', onUiChromeClick, true);
}

// ── State Snapshot & Restore ────────────────────────────────────────────────
function buildLiveSnapshot() {
    if (typeof state === 'undefined') return null;
    try {
        var snap;
        if (typeof window._buildProjectSnap === 'function') {
            snap = window._buildProjectSnap();
            snap._liveViewMode = state.viewMode;
            snap._liveActiveWing = state.activeWing;
        } else {
            snap = JSON.parse(JSON.stringify({
                wings: state.wings,
                activeWing: state.activeWing,
                presetId: state.presetId,
                viewMode: state.viewMode,
                orderCart: state.orderCart || [],
                editingCartIndex: state.editingCartIndex
            }));
        }
        snap._liveUi = captureLiveUi();
        return snap;
    } catch (e) {
        console.warn('[live-support] snapshot error:', e);
        return null;
    }
}

function applyLiveSnapshot(snap) {
    if (!snap || typeof state === 'undefined') return;
    _applyingRemote = true;
    try {
        if (snap.wings) {
            if (typeof window._restoreWingsFromSaved === 'function') {
                window._restoreWingsFromSaved(snap.wings);
            } else {
                state.wings.center = snap.wings.center || state.wings.center;
                state.wings.left = snap.wings.left || null;
                state.wings.right = snap.wings.right || null;
            }
        }
        if (snap._liveActiveWing || snap.activeWing) {
            state.activeWing = snap._liveActiveWing || snap.activeWing;
        }
        if (snap.presetId) state.presetId = snap.presetId;
        if (snap._liveViewMode || snap.viewMode) {
            state.viewMode = snap._liveViewMode || snap.viewMode;
        }
        if (Array.isArray(snap.orderCart)) {
            state.orderCart = snap.orderCart;
        }
        if (typeof snap.editingCartIndex === 'number') {
            state.editingCartIndex = snap.editingCartIndex;
        }
        if (typeof syncSidebarToWing === 'function') syncSidebarToWing();
        if (typeof buildCabinet === 'function') buildCabinet();
        if (typeof calculatePrice === 'function') calculatePrice();
        if (typeof updateLeftSidebar === 'function') updateLeftSidebar({ scrollToActive: false });
        // Side menus / color tabs — after rebuild so panels exist
        applyLiveUi(snap._liveUi);
    } catch (e) {
        console.warn('[live-support] apply snapshot error:', e);
    } finally {
        setTimeout(function () { _applyingRemote = false; }, 120);
    }
}

function broadcastStateDebounced() {
    if (_role !== 'admin' || !_channel || _applyingRemote) return;
    clearTimeout(_stateSyncTimer);
    _stateSyncTimer = setTimeout(function () {
        if (_role !== 'admin' || !_channel) return;
        var snap = buildLiveSnapshot();
        if (!snap) return;
        _channel.send({
            type: 'broadcast',
            event: 'state_sync',
            payload: { snap: snap }
        });
    }, 130);
}

// ── Admin Broadcast Listeners ───────────────────────────────────────────────
function onAdminPointerMove(e) {
    if (_role !== 'admin' || !_channel) return;
    var now = Date.now();
    if (now - _lastCursorSent < 36) return;
    _lastCursorSent = now;

    var sel = getElementSelector(e.target);
    var rx = 0.5, ry = 0.5;
    if (sel) {
        try {
            var el = document.querySelector(sel);
            if (el) {
                var r = el.getBoundingClientRect();
                if (r.width > 0 && r.height > 0) {
                    rx = Math.max(0, Math.min(1, (e.clientX - r.left) / r.width));
                    ry = Math.max(0, Math.min(1, (e.clientY - r.top) / r.height));
                }
            }
        } catch (err) { /* ignore */ }
    }
    _channel.send({
        type: 'broadcast',
        event: 'cursor',
        payload: {
            nx: e.clientX / Math.max(1, window.innerWidth),
            ny: e.clientY / Math.max(1, window.innerHeight),
            sel: sel,
            rx: rx,
            ry: ry
        }
    });
}

function onAdminClick(e) {
    if (_role !== 'admin' || !_channel) return;
    if (e.target && e.target.closest && (e.target.closest('#live-support-banner') || e.target.closest('#ls-admin-chat'))) return;
    var sel = getElementSelector(e.target);
    var rx = 0.5, ry = 0.5;
    if (sel) {
        try {
            var el = document.querySelector(sel);
            if (el) {
                var r = el.getBoundingClientRect();
                if (r.width > 0 && r.height > 0) {
                    rx = Math.max(0, Math.min(1, (e.clientX - r.left) / r.width));
                    ry = Math.max(0, Math.min(1, (e.clientY - r.top) / r.height));
                }
            }
        } catch (err) { /* ignore */ }
    }
    _channel.send({
        type: 'broadcast',
        event: 'click',
        payload: {
            nx: e.clientX / Math.max(1, window.innerWidth),
            ny: e.clientY / Math.max(1, window.innerHeight),
            sel: sel,
            rx: rx,
            ry: ry
        }
    });
    // Also trigger state sync shortly after clicks (buttons, presets, tabs, etc.)
    broadcastStateDebounced();
}

function onAdminCameraChange() {
    if (_role !== 'admin' || !_channel || !window.camera || !window.controls) return;
    var now = Date.now();
    if (now - _lastCamSent < 65) return;
    _lastCamSent = now;
    var p = window.camera.position;
    var t = window.controls.target;
    _channel.send({
        type: 'broadcast',
        event: 'camera_sync',
        payload: {
            pos: [p.x, p.y, p.z],
            target: [t.x, t.y, t.z]
        }
    });
}

function installAdminHooks() {
    if (_hooksInstalled) return;
    _hooksInstalled = true;

    document.addEventListener('pointermove', onAdminPointerMove, true);
    document.addEventListener('click', onAdminClick, true);
    document.addEventListener('change', broadcastStateDebounced, true);
    document.addEventListener('input', broadcastStateDebounced, true);

    if (window.controls && typeof window.controls.addEventListener === 'function') {
        window.controls.addEventListener('change', onAdminCameraChange);
    }
    // Wrap saveHistoryState & buildCabinet so programmatic changes also broadcast
    if (typeof window.saveHistoryState === 'function' && !window.saveHistoryState._lsWrapped) {
        var origSave = window.saveHistoryState;
        window.saveHistoryState = function () {
            var res = origSave.apply(this, arguments);
            broadcastStateDebounced();
            return res;
        };
        window.saveHistoryState._lsWrapped = true;
    }
}

function removeAdminHooks() {
    if (!_hooksInstalled) return;
    _hooksInstalled = false;
    document.removeEventListener('pointermove', onAdminPointerMove, true);
    document.removeEventListener('click', onAdminClick, true);
    document.removeEventListener('change', broadcastStateDebounced, true);
    document.removeEventListener('input', broadcastStateDebounced, true);
    if (window.controls && typeof window.controls.removeEventListener === 'function') {
        window.controls.removeEventListener('change', onAdminCameraChange);
    }
}

function removeUiSyncHooks() {
    if (!_uiHooksInstalled) return;
    _uiHooksInstalled = false;
    document.removeEventListener('click', onUiChromeClick, true);
    clearTimeout(_uiSyncTimer);
}

// ── Banners ─────────────────────────────────────────────────────────────────
function renderBanner(html, cls) {
    injectStyles();
    if (!_bannerEl) {
        _bannerEl = document.createElement('div');
        _bannerEl.id = 'live-support-banner';
        document.body.appendChild(_bannerEl);
    }
    _bannerEl.className = cls || '';
    _bannerEl.innerHTML = html;
}

function removeBanner() {
    if (_bannerEl) { _bannerEl.remove(); _bannerEl = null; }
}

function renderCustomerBanner(joinUrl, waUrl, connected) {
    var statusText = connected
        ? 'נציג תמיכה מחובר ושולט במסך'
        : 'ממתין לנציג תמיכה...';
    var html =
        '<span class="ls-dot"></span>' +
        '<span>' + statusText + '</span>' +
        (!connected && waUrl
            ? '<a class="ls-btn wa" href="' + esc(waUrl) + '" target="_blank" rel="noopener"><i class="fa-brands fa-whatsapp"></i> שלח בוואטסאפ</a>'
            : '') +
        (!connected && joinUrl
            ? '<button type="button" class="ls-btn" id="ls-copy-btn"><i class="fa-regular fa-copy"></i> העתק קישור</button>'
            : '') +
        '<button type="button" class="ls-btn danger" id="ls-end-btn"><i class="fa-solid fa-xmark"></i> נתק</button>';
    renderBanner(html, 'role-customer' + (connected ? ' connected' : ''));

    var copyBtn = document.getElementById('ls-copy-btn');
    if (copyBtn) {
        copyBtn.onclick = function () {
            if (navigator.clipboard) navigator.clipboard.writeText(joinUrl);
            copyBtn.innerHTML = '<i class="fa-solid fa-check"></i> הועתק!';
            setTimeout(function () {
                if (copyBtn) copyBtn.innerHTML = '<i class="fa-regular fa-copy"></i> העתק קישור';
            }, 1800);
        };
    }
    var endBtn = document.getElementById('ls-end-btn');
    if (endBtn) endBtn.onclick = function () { endSession(true); };
}

function renderAdminBanner(sess) {
    var who = (sess && (sess.customer_name || sess.customer_email)) || 'לקוח';
    var proj = (sess && sess.project_name) ? (' · ' + sess.project_name) : '';
    var html =
        '<span class="ls-dot"></span>' +
        '<span>תמיכה בלייב — ' + esc(who) + esc(proj) + '</span>' +
        (sess && sess.project_id
            ? '<button type="button" class="ls-btn save" id="ls-save-btn"><i class="fa-solid fa-floppy-disk"></i> שמור ללקוח</button>'
            : '') +
        '<button type="button" class="ls-btn danger" id="ls-end-btn"><i class="fa-solid fa-xmark"></i> סיים תמיכה</button>';
    renderBanner(html, 'role-admin connected');

    var saveBtn = document.getElementById('ls-save-btn');
    if (saveBtn) {
        saveBtn.onclick = async function () {
            saveBtn.disabled = true;
            saveBtn.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i> שומר...';
            try {
                var snap = buildLiveSnapshot();
                await callSupportFn({ action: 'save_project', token: _token, projectData: snap });
                saveBtn.innerHTML = '<i class="fa-solid fa-check"></i> נשמר!';
            } catch (e) {
                alert('שגיאה בשמירה ללקוח: ' + (e && e.message || e));
                saveBtn.innerHTML = '<i class="fa-solid fa-floppy-disk"></i> שמור ללקוח';
            } finally {
                saveBtn.disabled = false;
                setTimeout(function () {
                    if (saveBtn) saveBtn.innerHTML = '<i class="fa-solid fa-floppy-disk"></i> שמור ללקוח';
                }, 2000);
            }
        };
    }
    var endBtn = document.getElementById('ls-end-btn');
    if (endBtn) endBtn.onclick = function () { endSession(true); };
}

// ── Realtime Channel ────────────────────────────────────────────────────────
// ── Live chat (real-time, both sides, same channel) ─────────────────────────
function emitLiveChat(from, text) {
    try {
        window.dispatchEvent(new CustomEvent('live-chat-message', {
            detail: { from: from, text: text, self: from === _role }
        }));
    } catch (e) { /* ignore */ }
}

function sendLiveChat(text) {
    text = String(text || '').trim().slice(0, 1000);
    if (!text || !_channel || !_role) return false;
    if (_role === 'customer' && !_adminConnected) return false;
    _channel.send({ type: 'broadcast', event: 'chat', payload: { from: _role, text: text, ts: Date.now() } });
    emitLiveChat(_role, text);
    return true;
}

function onIncomingLiveChat(from, text) {
    if (!from || from === _role || !text) return;
    emitLiveChat(from, String(text).slice(0, 1000));
}

function onAdminChatEvent(e) {
    var d = e.detail || {};
    var body = document.getElementById('ls-chat-body');
    if (!body) return;
    var b = document.createElement('div');
    b.className = 'ls-m ' + (d.from === _role ? 'me' : 'them');
    b.textContent = d.text;
    body.appendChild(b);
    body.scrollTop = body.scrollHeight;
}

function ensureAdminChatPanel() {
    removeAdminChatPanel();
    if (!document.getElementById('ls-chat-style')) {
        var st = document.createElement('style');
        st.id = 'ls-chat-style';
        st.textContent =
            '#ls-admin-chat{position:fixed;bottom:16px;left:16px;width:290px;height:340px;z-index:999990;background:#fff;border-radius:14px;box-shadow:0 12px 32px rgba(15,23,42,.25);display:flex;flex-direction:column;overflow:hidden;direction:rtl;font-family:inherit;}' +
            '#ls-admin-chat .ls-chat-head{background:#4f46e5;color:#fff;font-weight:700;font-size:13px;padding:10px 12px;}' +
            '#ls-admin-chat .ls-chat-body{flex:1;overflow-y:auto;padding:10px;display:flex;flex-direction:column;gap:6px;background:#f8fafc;}' +
            '#ls-admin-chat .ls-m{max-width:80%;padding:6px 10px;border-radius:12px;font-size:13px;line-height:1.4;word-wrap:break-word;white-space:pre-wrap;}' +
            '#ls-admin-chat .ls-m.me{align-self:flex-end;background:#4f46e5;color:#fff;}' +
            '#ls-admin-chat .ls-m.them{align-self:flex-start;background:#e2e8f0;color:#0f172a;}' +
            '#ls-admin-chat .ls-chat-foot{display:flex;gap:6px;padding:8px;border-top:1px solid #e2e8f0;background:#fff;}' +
            '#ls-admin-chat .ls-chat-foot input{flex:1;border:1px solid #cbd5e1;border-radius:8px;padding:6px 8px;font:inherit;font-size:13px;}' +
            '#ls-admin-chat .ls-chat-foot button{border:none;background:#4f46e5;color:#fff;border-radius:8px;padding:6px 12px;font:inherit;font-size:13px;font-weight:700;cursor:pointer;}';
        document.head.appendChild(st);
    }
    var p = document.createElement('div');
    p.id = 'ls-admin-chat';
    var head = document.createElement('div');
    head.className = 'ls-chat-head';
    head.textContent = 'צ׳אט עם הלקוח';
    var body = document.createElement('div');
    body.className = 'ls-chat-body';
    body.id = 'ls-chat-body';
    var foot = document.createElement('div');
    foot.className = 'ls-chat-foot';
    var input = document.createElement('input');
    input.type = 'text';
    input.placeholder = 'כתבו ללקוח...';
    input.autocomplete = 'off';
    var send = document.createElement('button');
    send.type = 'button';
    send.textContent = 'שלח';
    foot.appendChild(input);
    foot.appendChild(send);
    p.appendChild(head);
    p.appendChild(body);
    p.appendChild(foot);
    document.body.appendChild(p);

    function doSend() {
        var t = input.value.trim();
        if (t && sendLiveChat(t)) input.value = '';
        input.focus();
    }
    send.onclick = doSend;
    input.addEventListener('keydown', function (e) {
        e.stopPropagation();
        if (e.key === 'Enter') { e.preventDefault(); doSend(); }
    });
    input.addEventListener('keyup', function (e) { e.stopPropagation(); });
    input.addEventListener('keypress', function (e) { e.stopPropagation(); });

    window.addEventListener('live-chat-message', onAdminChatEvent);
}

function removeAdminChatPanel() {
    window.removeEventListener('live-chat-message', onAdminChatEvent);
    var p = document.getElementById('ls-admin-chat');
    if (p) p.remove();
}

function connectChannel(token, role, meta) {
    var sb = window._supabase;
    if (!sb || typeof sb.channel !== 'function') return;
    if (_channel) {
        try { sb.removeChannel(_channel); } catch (e) { /* ignore */ }
        _channel = null;
    }

    _channel = sb.channel('live-support:' + token, {
        config: { broadcast: { self: false } }
    });

    if (role === 'customer') {
        _channel
            .on('broadcast', { event: 'admin_joined' }, function () {
                _adminConnected = true;
                renderCustomerBanner(meta.joinUrl, meta.waUrl, true);
                ensureCursorDOM();
                installUiSyncHooks();
                // Push current live editor snapshot so admin sees exact current state + open tabs
                var snap = buildLiveSnapshot();
                if (snap) {
                    _channel.send({
                        type: 'broadcast',
                        event: 'customer_snap',
                        payload: { snap: snap }
                    });
                }
                broadcastUiDebounced();
            })
            .on('broadcast', { event: 'cursor' }, function (msg) {
                if (msg && msg.payload) showRemoteCursor(msg.payload);
            })
            .on('broadcast', { event: 'click' }, function (msg) {
                if (msg && msg.payload) showRemoteClick(msg.payload);
            })
            .on('broadcast', { event: 'state_sync' }, function (msg) {
                if (msg && msg.payload && msg.payload.snap) {
                    applyLiveSnapshot(msg.payload.snap);
                }
            })
            .on('broadcast', { event: 'ui_sync' }, function (msg) {
                if (msg && msg.payload && msg.payload.ui && msg.payload.from !== _role) {
                    applyLiveUi(msg.payload.ui);
                }
            })
            .on('broadcast', { event: 'camera_sync' }, function (msg) {
                if (!msg || !msg.payload || !window.camera || !window.controls) return;
                var p = msg.payload.pos;
                var t = msg.payload.target;
                if (Array.isArray(p) && p.length === 3) window.camera.position.set(p[0], p[1], p[2]);
                if (Array.isArray(t) && t.length === 3) {
                    window.controls.target.set(t[0], t[1], t[2]);
                    window.controls.update();
                }
            })
            .on('broadcast', { event: 'session_ended' }, function () {
                endSession(false);
            });
    } else if (role === 'admin') {
        _channel
            .on('broadcast', { event: 'customer_snap' }, function (msg) {
                if (msg && msg.payload && msg.payload.snap) {
                    applyLiveSnapshot(msg.payload.snap);
                }
            })
            .on('broadcast', { event: 'ui_sync' }, function (msg) {
                if (msg && msg.payload && msg.payload.ui && msg.payload.from !== _role) {
                    applyLiveUi(msg.payload.ui);
                }
            })
            .on('broadcast', { event: 'session_ended' }, function () {
                alert('הלקוח ניתק את שיתוף המסך.');
                endSession(false);
            });
    }

    _channel.on('broadcast', { event: 'chat' }, function (msg) {
        if (msg && msg.payload) onIncomingLiveChat(msg.payload.from, msg.payload.text);
    });

    _channel.subscribe(function (status) {
        if (status === 'SUBSCRIBED') {
            installUiSyncHooks();
            if (role === 'admin') {
                _channel.send({ type: 'broadcast', event: 'admin_joined', payload: { ts: Date.now() } });
            } else if (role === 'customer') {
                // Push current side-menu tab as soon as the channel is ready
                broadcastUiDebounced();
            }
        }
    });
}

// ── Public Actions ──────────────────────────────────────────────────────────
async function startCustomerSession(note) {
    if (_role) await endSession(true);
    var res = await callSupportFn({
        action: 'create',
        projectId: window._currentProjectId || null,
        projectName: window._currentProjectName || (typeof state !== 'undefined' && state.cabinetName) || '',
        note: note || '',
        origin: window.location.origin
    });
    _role = 'customer';
    _token = res.token;
    _session = res.session;
    _adminConnected = false;

    renderCustomerBanner(res.joinUrl, res.waUrl, false);
    installUiSyncHooks();
    connectChannel(res.token, 'customer', { joinUrl: res.joinUrl, waUrl: res.waUrl });
    return res;
}

async function joinAdminSession(token) {
    try {
        var res = await callSupportFn({ action: 'join', token: token });
        _role = 'admin';
        _token = token;
        _session = res.session;

        // Load saved project if available; customer_snap will override with any unsaved live edits
        if (res.project && res.project.project_data) {
            var snap = typeof res.project.project_data === 'string'
                ? JSON.parse(res.project.project_data)
                : res.project.project_data;
            applyLiveSnapshot(snap);
        }

        renderAdminBanner(res.session);
        ensureAdminChatPanel();
        installAdminHooks();
        installUiSyncHooks();
        connectChannel(token, 'admin', {});
    } catch (e) {
        var msg = String(e && e.message || e);
        if (msg === 'admin_only') {
            alert('קישור התמיכה בלייב פתוח לאדמינים בלבד.');
        } else if (msg === 'session_ended' || msg === 'session_expired') {
            alert('קישור התמיכה פג תוקף או נסגר.');
        } else if (msg === 'not_signed_in') {
            alert('יש להתחבר כמשתמש אדמין כדי להצטרף לתמיכה בלייב.');
        } else {
            alert('לא ניתן להתחבר לתמיכה בלייב: ' + msg);
        }
    }
}

async function endSession(notifyRemote) {
    var tok = _token;
    if (notifyRemote && _channel) {
        try { _channel.send({ type: 'broadcast', event: 'session_ended', payload: {} }); } catch (e) { /* ignore */ }
    }
    if (_channel && window._supabase) {
        try { window._supabase.removeChannel(_channel); } catch (e) { /* ignore */ }
    }
    _channel = null;
    removeAdminHooks();
    removeUiSyncHooks();
    removeCursorDOM();
    removeBanner();
    removeAdminChatPanel();
    _role = null;
    _token = null;
    _session = null;
    _adminConnected = false;

    try { window.dispatchEvent(new CustomEvent('live-support-ended')); } catch (e) { /* ignore */ }

    if (notifyRemote && tok) {
        try { await callSupportFn({ action: 'end', token: tok }); } catch (e) { /* ignore */ }
    }
}

// Auto-join if URL has ?support=<token>
function checkSupportUrlParam() {
    var token = new URLSearchParams(window.location.search).get('support');
    if (!token) return;
    // Wait briefly for Supabase auth + 3D editor to initialize
    var tries = 0;
    var timer = setInterval(async function () {
        tries++;
        var jwt = await getAccessToken();
        if (jwt || tries >= 25) {
            clearInterval(timer);
            joinAdminSession(token);
        }
    }, 350);
}

window.LiveSupport = {
    startCustomerSession: startCustomerSession,
    joinAdminSession: joinAdminSession,
    endSession: endSession,
    isActive: function () { return !!_role; },
    sendChat: sendLiveChat,
    getRole: function () { return _role; }
};

if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', checkSupportUrlParam);
} else {
    checkSupportUrlParam();
}
})();
