// ── AI Renders — generate & display photorealistic renders ────────────────────

(function() {

var _sbRenders = null;
var _currentUserId = null;
var _panelOpen = false;
var _projectRenders = [];  // renders for current project
var _lightboxIndex = -1;

// ── Init ──────────────────────────────────────────────────────────────────────
window._initAiRenders = async function() {
    var sb = window._supabase;
    if (!sb) return;
    _sbRenders = sb;

    var { data: { user } } = await sb.auth.getUser();
    if (!user) return;
    _currentUserId = user.id;

    _injectStyles();
    _injectPanel();
    _injectToolbarBtn();
    // Camera-angle capture UI hidden for now — logic kept; call window._showCamCaptureTool() to restore
    if (_CAM_CAPTURE_UI_ENABLED) _injectCamCaptureTool();
    _injectLightbox();
};

// ── Toolbar button ─────────────────────────────────────────────────────────
function _injectToolbarBtn() {
    var toolbar = document.querySelector('.top-controls');
    if (!toolbar || document.getElementById('btn-ai-render')) return;

    var btn = document.createElement('button');
    btn.id = 'btn-ai-render';
    btn.className = 'view-btn';
    btn.title = 'הדמיה פוטוריאליסטית';
    btn.innerHTML = '<i class="fa-solid fa-wand-magic-sparkles"></i> <span style="font-size:0.82rem;">הדמיה</span>';
    btn.onclick = _togglePanel;
    // Place beside "ערוך חדר 2D" (immediately before it in the top-controls row)
    var roomBtn = document.getElementById('btn-room-plan');
    if (roomBtn && roomBtn.parentNode === toolbar) toolbar.insertBefore(btn, roomBtn);
    else toolbar.appendChild(btn);
}

// ── Camera-angle capture (3 slots → copy JSON for AI pose tuning) ───────────
// UI gated off; poses/resolve/hardcoded defaults still used by AI render capture.
var _CAM_CAPTURE_UI_ENABLED = false;
var _camCapturePoses = { front: null, left: null, right: null };
var _CAM_CAPTURE_SLOTS = [
    { key: 'front', label: 'חזית', hint: 'מבט חזית ישר לארון' },
    { key: 'left',  label: 'שמאל 3D', hint: 'זווית אלכסונית משמאל' },
    { key: 'right', label: 'ימין 3D', hint: 'זווית אלכסונית מימין' }
];

function _injectCamCaptureTool() {
    if (!_CAM_CAPTURE_UI_ENABLED) return;
    var toolbar = document.querySelector('.top-controls');
    if (!toolbar || document.getElementById('btn-cam-capture')) return;

    var btn = document.createElement('button');
    btn.id = 'btn-cam-capture';
    btn.className = 'view-btn';
    btn.title = 'צלם 3 זוויות מצלמה להדמיה — העתק JSON';
    btn.innerHTML = '<i class="fa-solid fa-camera"></i> <span style="font-size:0.82rem;">זוויות</span>';
    btn.onclick = window._toggleCamCapturePanel;

    var aiBtn = document.getElementById('btn-ai-render');
    if (aiBtn && aiBtn.parentNode === toolbar) toolbar.insertBefore(btn, aiBtn);
    else {
        var roomBtn = document.getElementById('btn-room-plan');
        if (roomBtn && roomBtn.parentNode === toolbar) toolbar.insertBefore(btn, roomBtn);
        else toolbar.appendChild(btn);
    }

    if (document.getElementById('cam-capture-panel')) return;
    var panel = document.createElement('div');
    panel.id = 'cam-capture-panel';
    panel.className = 'cam-capture-panel';
    panel.innerHTML =
        '<div class="cam-capture-header">' +
            '<div style="display:flex;align-items:center;gap:8px;">' +
                '<i class="fa-solid fa-camera" style="color:#0ea5e9;"></i>' +
                '<span style="font-weight:700;font-size:0.95rem;">צילום 3 זוויות להדמיה</span>' +
            '</div>' +
            '<button type="button" onclick="window._toggleCamCapturePanel(false)" style="background:none;border:none;cursor:pointer;color:#94a3b8;font-size:1.05rem;padding:4px;" title="סגור">' +
                '<i class="fa-solid fa-xmark"></i>' +
            '</button>' +
        '</div>' +
        '<p class="cam-capture-help">מקמו את המצלמה, לחצו «צלם» לכל אחת מ־3 הזוויות. בהדמיה: חזית עם דלתות + אותה חזית בלי דלתות; פלט ראשי מזווית 2; תמונת פנים לפי החזית הפתוחה. בסיום העתיקו JSON ושלחו בצ׳אט.</p>' +
        '<div id="cam-capture-slots" class="cam-capture-slots"></div>' +
        '<textarea id="cam-capture-json" class="cam-capture-json" readonly rows="8" placeholder="הזוויות יופיעו כאן אחרי הצילום..."></textarea>' +
        '<div class="cam-capture-actions">' +
            '<button type="button" class="cam-capture-copy" onclick="window._copyCamCaptureJson()"><i class="fa-solid fa-copy"></i> העתק JSON</button>' +
            '<button type="button" class="cam-capture-clear" onclick="window._clearCamCapturePoses()">נקה</button>' +
        '</div>' +
        '<div id="cam-capture-toast" class="cam-capture-toast" style="display:none;"></div>';
    document.body.appendChild(panel);
    _renderCamCaptureSlots();
}

function _snapshotLiveCameraPose() {
    var cam = window.camera;
    var ctrl = window.controls;
    if (!cam || !ctrl) return null;
    var round = function(n) { return Math.round(n * 100) / 100; };
    return {
        camPos: [round(cam.position.x), round(cam.position.y), round(cam.position.z)],
        camTarget: [round(ctrl.target.x), round(ctrl.target.y), round(ctrl.target.z)],
        fov: cam.fov != null ? round(cam.fov) : null
    };
}

function _camCaptureJsonText() {
    var out = {
        note: 'AI הדמיה camera poses — paste back to the agent',
        capturedAt: new Date().toISOString(),
        cabinet: {
            width: (typeof state !== 'undefined' && state.width) || null,
            height: (typeof state !== 'undefined' && (state.globalHeight || state.height)) || null,
            depth: (typeof state !== 'undefined' && state.depth) || null,
            presetId: (typeof state !== 'undefined' && state.presetId) || null
        },
        poses: {
            front: _camCapturePoses.front,
            left: _camCapturePoses.left,
            right: _camCapturePoses.right
        },
        currentHardcoded: _aiHardcodedPosesSummary()
    };
    return JSON.stringify(out, null, 2);
}

function _refreshCamCaptureJson() {
    var ta = document.getElementById('cam-capture-json');
    if (ta) ta.value = _camCaptureJsonText();
    _renderCamCaptureSlots();
}

function _renderCamCaptureSlots() {
    var host = document.getElementById('cam-capture-slots');
    if (!host) return;
    host.innerHTML = '';
    _CAM_CAPTURE_SLOTS.forEach(function(slot) {
        var pose = _camCapturePoses[slot.key];
        var row = document.createElement('div');
        row.className = 'cam-capture-slot' + (pose ? ' has-pose' : '');
        var preview = pose
            ? ('pos [' + pose.camPos.join(', ') + '] → [' + pose.camTarget.join(', ') + ']')
            : 'עדיין לא צולם';
        row.innerHTML =
            '<div class="cam-capture-slot-main">' +
                '<div class="cam-capture-slot-title">' +
                    '<strong>' + slot.label + '</strong>' +
                    '<span class="cam-capture-slot-hint">' + slot.hint + '</span>' +
                '</div>' +
                '<div class="cam-capture-slot-preview">' + preview + '</div>' +
            '</div>' +
            '<button type="button" class="cam-capture-shot" data-slot="' + slot.key + '" title="צלם את הזווית הנוכחית">' +
                '<i class="fa-solid fa-camera"></i> צלם' +
            '</button>';
        host.appendChild(row);
    });
    host.querySelectorAll('.cam-capture-shot').forEach(function(b) {
        b.addEventListener('click', function() {
            window._captureCamSlot(b.getAttribute('data-slot'));
        });
    });
}

window._toggleCamCapturePanel = function(force) {
    var panel = document.getElementById('cam-capture-panel');
    var btn = document.getElementById('btn-cam-capture');
    if (!panel) return;
    var open = (force === true) ? true : (force === false) ? false : !panel.classList.contains('open');
    panel.classList.toggle('open', open);
    if (btn) btn.classList.toggle('active', open);
    if (open) {
        // Free orbit while framing reference shots for AI renders
        window._orbitFree = true;
        if (window.controls) window.controls.enableRotate = true;
        if (typeof document !== 'undefined' && document.body) document.body.classList.add('orbit-free');
        _refreshCamCaptureJson();
    }
};

window._captureCamSlot = function(key) {
    if (!_camCapturePoses.hasOwnProperty(key)) return;
    var pose = _snapshotLiveCameraPose();
    if (!pose) {
        _camCaptureToast('אין מצלמה פעילה', true);
        return;
    }
    // Free orbit so the user can frame freely before each shot
    if (typeof window._orbitFree !== 'undefined') window._orbitFree = true;
    if (window.controls) window.controls.enableRotate = true;
    _camCapturePoses[key] = pose;
    _refreshCamCaptureJson();
    var label = (_CAM_CAPTURE_SLOTS.find(function(s) { return s.key === key; }) || {}).label || key;
    _camCaptureToast('נשמרה זווית «' + label + '»');
};

window._clearCamCapturePoses = function() {
    _camCapturePoses = { front: null, left: null, right: null };
    _refreshCamCaptureJson();
    _camCaptureToast('נוקו כל הזוויות');
};

window._copyCamCaptureJson = async function() {
    var text = _camCaptureJsonText();
    var ta = document.getElementById('cam-capture-json');
    if (ta) ta.value = text;
    try {
        if (navigator.clipboard && navigator.clipboard.writeText) {
            await navigator.clipboard.writeText(text);
        } else if (ta) {
            ta.focus();
            ta.select();
            document.execCommand('copy');
        }
        _camCaptureToast('הועתק ללוח — אפשר להדביק בצ׳אט');
    } catch (e) {
        if (ta) { ta.focus(); ta.select(); }
        _camCaptureToast('ההעתקה נכשלה — סמנו ידנית בתיבה והעתיקו', true);
    }
};

function _camCaptureToast(msg, isErr) {
    var el = document.getElementById('cam-capture-toast');
    if (!el) return;
    el.textContent = msg;
    el.style.display = 'block';
    el.style.color = isErr ? '#dc2626' : '#0369a1';
    clearTimeout(el._t);
    el._t = setTimeout(function() { el.style.display = 'none'; }, 2600);
}

/** Re-enable the hidden «זוויות» toolbar UI (kept for future reuse). */
window._showCamCaptureTool = function() {
    _CAM_CAPTURE_UI_ENABLED = true;
    _injectCamCaptureTool();
};

// ── Side panel ────────────────────────────────────────────────────────────────
function _injectPanel() {
    if (document.getElementById('ai-renders-panel')) return;

    var panel = document.createElement('div');
    panel.id = 'ai-renders-panel';
    panel.className = 'ai-renders-panel';
    panel.innerHTML = `
        <div class="ai-renders-panel-header">
            <div style="display:flex;align-items:center;gap:8px;">
                <i class="fa-solid fa-wand-magic-sparkles" style="color:#a855f7;"></i>
                <span style="font-weight:700;font-size:1rem;">הדמיות פוטוריאליסטיות</span>
            </div>
            <button onclick="window._closeAiPanel()" style="background:none;border:none;cursor:pointer;color:#94a3b8;font-size:1.1rem;padding:4px;">
                <i class="fa-solid fa-xmark"></i>
            </button>
        </div>
        <div class="ai-renders-quota-bar" id="ai-renders-quota-bar">
            <span id="ai-renders-quota-text" style="font-size:0.8rem;color:#64748b;">טוען...</span>
            <div class="ai-renders-quota-track">
                <div class="ai-renders-quota-fill" id="ai-renders-quota-fill" style="width:0%"></div>
            </div>
        </div>
        <div class="ai-renders-generate-btns">
            <button id="btn-generate-render" class="btn-generate-render" onclick="window._generateRender(false)" title="Nano Banana 2.1 — מהיר">
                <i class="fa-solid fa-sparkles"></i> צור הדמיה חדשה
            </button>
            <button id="btn-generate-render-pro" class="btn-generate-render btn-generate-render-pro" onclick="window._generateRenderPro()" title="Nano Banana Pro — איכות מקסימלית">
                <i class="fa-solid fa-crown"></i> צור הדמיה PRO
            </button>
        </div>
        <div id="ai-renders-status" class="ai-renders-status" style="display:none;"></div>
        <div id="ai-renders-grid" class="ai-renders-grid"></div>
    `;
    document.body.appendChild(panel);
}

// ── Lightbox ──────────────────────────────────────────────────────────────────
function _injectLightbox() {
    if (document.getElementById('ai-lightbox')) return;
    var lb = document.createElement('div');
    lb.id = 'ai-lightbox';
    lb.className = 'ai-lightbox';
    lb.onclick = function(e) { if (e.target === lb) window._closeAiLightbox(); };
    lb.innerHTML = `
        <div class="ai-lightbox-inner">
            <button onclick="window._closeAiLightbox()" class="ai-lightbox-close"><i class="fa-solid fa-xmark"></i></button>
            <button onclick="window._lightboxNav(-1)" class="ai-lightbox-nav ai-lightbox-prev"><i class="fa-solid fa-chevron-right"></i></button>
            <img id="ai-lightbox-img" src="" alt="הדמיה פוטוריאליסטית">
            <button onclick="window._lightboxNav(1)" class="ai-lightbox-nav ai-lightbox-next"><i class="fa-solid fa-chevron-left"></i></button>
            <div class="ai-lightbox-footer">
                <span id="ai-lightbox-date" style="font-size:0.82rem;color:#94a3b8;"></span>
                <a id="ai-lightbox-download" href="#" download="render.jpg" target="_blank"
                   style="font-size:0.82rem;color:#a855f7;text-decoration:none;display:flex;align-items:center;gap:5px;">
                    <i class="fa-solid fa-download"></i> הורד תמונה
                </a>
                <button id="ai-lightbox-edit" onclick="window._toggleRenderEdit()"
                        style="background:none;border:none;cursor:pointer;color:#a855f7;font-size:0.82rem;display:flex;align-items:center;gap:5px;font-family:inherit;">
                    <i class="fa-solid fa-pen-to-square"></i> תקן תמונה
                </button>
                <button id="ai-lightbox-delete" onclick="window._deleteCurrentRender()"
                        style="background:none;border:none;cursor:pointer;color:#ef4444;font-size:0.82rem;display:flex;align-items:center;gap:5px;">
                    <i class="fa-solid fa-trash"></i> מחק
                </button>
            </div>
            <div id="ai-render-edit-box" class="ai-render-edit-box">
                <textarea id="ai-render-edit-text" rows="2" placeholder="מה לתקן? למשל: החלף את הרצפה לפרקט בהיר, הסר את העציץ, הוסף שטיח..."></textarea>
                <div class="ai-render-edit-actions">
                    <button type="button" class="ai-render-edit-send" onclick="window._submitRenderEdit()"><i class="fa-solid fa-wand-magic-sparkles"></i> שלח תיקון</button>
                    <button type="button" class="ai-render-edit-cancel" onclick="window._toggleRenderEdit(false)">ביטול</button>
                    <span id="ai-render-edit-status"></span>
                </div>
            </div>
        </div>
    `;
    document.body.appendChild(lb);
}

// ── Toggle panel ──────────────────────────────────────────────────────────────
window._togglePanel = function() {
    _panelOpen ? window._closeAiPanel() : window._openAiPanel();
};

window._openAiPanel = async function() {
    _panelOpen = true;
    var panel = document.getElementById('ai-renders-panel');
    if (panel) panel.classList.add('open');
    await _loadProjectRenders();
};

window._closeAiPanel = function() {
    _panelOpen = false;
    var panel = document.getElementById('ai-renders-panel');
    if (panel) panel.classList.remove('open');
};

// ── Load renders for current project ──────────────────────────────────────────
async function _loadProjectRenders() {
    if (!_sbRenders || !_currentUserId) return;

    var projectId = window._currentProjectId || null;
    var query = _sbRenders.from('ai_renders')
        .select('id, image_url, hex_color, created_at, project_id')
        .eq('user_id', _currentUserId)
        .order('created_at', { ascending: false });

    if (projectId) query = query.eq('project_id', projectId);

    var { data, error } = await query.limit(50);
    if (error) { console.error('[ai-renders] load error:', error); return; }

    _projectRenders = data || [];
    _renderGrid();
    await _updateQuota();
}

async function _updateQuota() {
    if (!_sbRenders) return;
    var [countRes, profileRes] = await Promise.all([
        _sbRenders.rpc('get_ai_renders_count_this_month', { p_user_id: _currentUserId }),
        _sbRenders.from('profiles').select('ai_renders_quota, subscription_status').eq('id', _currentUserId).single()
    ]);
    var used = countRes.data ?? 0;
    var profile = profileRes.data || {};
    var isTrial = profile.subscription_status === 'trial';
    var planQuota = (window._plan && window._plan.aiRendersQuota) || 50;
    var limit = isTrial ? 5 : (profile.ai_renders_quota ?? planQuota);
    var pct = Math.min(100, Math.round(used / limit * 100));

    var text = document.getElementById('ai-renders-quota-text');
    var fill = document.getElementById('ai-renders-quota-fill');
    if (text) text.textContent = 'השתמשת ב-' + used + ' מתוך ' + limit + ' הדמיות החודש';
    if (fill) { fill.style.width = pct + '%'; fill.style.background = pct >= 90 ? '#ef4444' : pct >= 70 ? '#f59e0b' : '#a855f7'; }

    var overQuota = used >= limit;
    ['btn-generate-render', 'btn-generate-render-pro'].forEach(function(id) {
        var b = document.getElementById(id);
        if (!b) return;
        b.disabled = overQuota;
        if (overQuota) {
            b.title = 'הגעת למכסה החודשית';
        } else if (id === 'btn-generate-render-pro') {
            b.title = 'Nano Banana Pro — איכות גבוהה (45–90 שניות)';
        } else {
            b.title = 'Nano Banana — הדמיה מהירה (15–30 שניות)';
        }
    });
}

function _setRenderButtonsDisabled(disabled) {
    ['btn-generate-render', 'btn-generate-render-pro', 'btn-layout-render'].forEach(function(id) {
        var el = document.getElementById(id);
        if (el) el.disabled = disabled;
    });
}

// ── Render grid ───────────────────────────────────────────────────────────────
function _renderGrid() {
    var grid = document.getElementById('ai-renders-grid');
    if (!grid) return;

    if (!_projectRenders.length) {
        grid.innerHTML = '<div style="text-align:center;padding:40px 20px;color:#94a3b8;"><i class="fa-solid fa-image" style="font-size:2.5rem;opacity:0.3;margin-bottom:12px;display:block;"></i><div style="font-size:0.88rem;">אין הדמיות עדיין<br>לחץ "צור הדמיה חדשה" כדי להתחיל</div></div>';
        return;
    }

    grid.innerHTML = '';
    _projectRenders.forEach(function(r, i) {
        var thumb = document.createElement('div');
        thumb.className = 'ai-render-thumb';
        thumb.onclick = function() { window._openAiLightbox(i); };
        var date = new Date(r.created_at).toLocaleDateString('he-IL', { day:'2-digit', month:'2-digit' });
        thumb.innerHTML = '<img src="' + r.image_url + '" loading="lazy" alt="הדמיה ' + (i+1) + '">' +
            '<div class="ai-render-thumb-overlay"><span>' + date + '</span></div>';
        grid.appendChild(thumb);
    });
}

// ── Generate: step 1 — capture screenshots then open prompt dialog ────────────
window._generateRenderPro = function() {
    return window._generateRender(true);
};

/** Captured 2026-11-30 — corner-right, junction front (~45°/45°), left/right from room into corner. */
var _AI_POSES_CORNER_RIGHT = {
    front: {
        camPos: [-309.34, 214.19, 525.76],
        camTarget: [122.93, 122.24, 82.93],
        fov: 45
    },
    left: {
        camPos: [-456.32, 193.76, 233.5],
        camTarget: [153.63, 125.34, 112.25],
        fov: 45
    },
    right: {
        camPos: [-62.78, 236.52, 639.32],
        camTarget: [77.96, 111.21, 42.74],
        fov: 45
    }
};

function _aiMirrorPoseX(pose) {
    if (!pose) return null;
    return {
        camPos: [-pose.camPos[0], pose.camPos[1], pose.camPos[2]],
        camTarget: [-pose.camTarget[0], pose.camTarget[1], pose.camTarget[2]],
        fov: pose.fov
    };
}

function _aiHardcodedPosesSummary() {
    var pid = (typeof state !== 'undefined' && state.presetId) || '';
    if (pid === 'corner-right' || pid === 'corner-left') {
        return {
            note: 'corner junction front + room-side left/right (captured 2026-11-30)',
            front: _AI_POSES_CORNER_RIGHT.front,
            left: _AI_POSES_CORNER_RIGHT.left,
            right: _AI_POSES_CORNER_RIGHT.right,
            mirroredFor: pid === 'corner-left' ? 'corner-left (X mirrored)' : null
        };
    }
    return {
        front: 'computed: (0, H/2, H*2.5) → (0, H/2, 0)',
        left: { camPos: [-291, 185, 511], camTarget: 'H/2 on Y' },
        right: { camPos: [344, 178, 368], camTarget: 'H/2 on Y' }
    };
}

function _aiDefaultPose(key, cabinetH) {
    var h = cabinetH || 240;
    var pid = (typeof state !== 'undefined' && state.presetId) || '';

    if (pid === 'corner-right' || pid === 'corner-left') {
        var srcKey = key;
        // After mirroring across X, swap left↔right so labels stay viewer-relative
        if (pid === 'corner-left') {
            if (key === 'left') srcKey = 'right';
            else if (key === 'right') srcKey = 'left';
        }
        var src = _AI_POSES_CORNER_RIGHT[srcKey] || _AI_POSES_CORNER_RIGHT.front;
        var pose = {
            camPos: src.camPos.slice(),
            camTarget: src.camTarget.slice(),
            fov: src.fov
        };
        return pid === 'corner-left' ? _aiMirrorPoseX(pose) : pose;
    }

    if (key === 'front') {
        return { camPos: [0, h / 2, h * 2.5], camTarget: [0, h / 2, 0] };
    }
    if (key === 'left') {
        return { camPos: [-291, 185, 511], camTarget: [0, h / 2, 0] };
    }
    return { camPos: [344, 178, 368], camTarget: [0, h / 2, 0] };
}

function _aiResolvePose(key, cabinetH) {
    var saved = _camCapturePoses && _camCapturePoses[key];
    if (saved && saved.camPos && saved.camTarget) {
        return { camPos: saved.camPos.slice(), camTarget: saved.camTarget.slice(), fov: saved.fov };
    }
    return _aiDefaultPose(key, cabinetH);
}

function _aiApplyPose(pose) {
    if (!pose || !window.camera || !window.controls) return;
    window.camera.position.set(pose.camPos[0], pose.camPos[1], pose.camPos[2]);
    window.controls.target.set(pose.camTarget[0], pose.camTarget[1], pose.camTarget[2]);
    if (pose.fov != null && isFinite(pose.fov)) {
        window.camera.fov = pose.fov;
        window.camera.updateProjectionMatrix();
    }
    window.controls.update();
    window.camera.updateMatrixWorld(true);
}

async function _aiCaptureJpeg(label) {
    if (window.renderer && window.scene && window.camera) {
        if (typeof window._renderCaptureFrame === 'function') window._renderCaptureFrame(window.renderer, window.scene, window.camera, 1);
        else window.renderer.render(window.scene, window.camera);
    }
    await new Promise(function(r) { setTimeout(r, 80); });
    if (window.renderer && window.scene && window.camera) {
        if (typeof window._renderCaptureFrame === 'function') window._renderCaptureFrame(window.renderer, window.scene, window.camera, 1);
        else window.renderer.render(window.scene, window.camera);
    }
    try {
        return window.renderer.domElement.toDataURL('image/jpeg', 0.85);
    } catch (e) {
        console.warn('[ai-renders] capture failed', label, e);
        return null;
    }
}

/** When «הצג חדר» is on, include the room backdrop in AI reference shots. */
function _aiBeginRoomCapture() {
    var wantRoom = !!window._roomVisible && !(typeof state !== 'undefined' && state.wingEditMode) &&
        !(typeof state !== 'undefined' && state.presetId === 'kitchen');
    window._captureShowRoom = wantRoom;
    if (!wantRoom) return false;
    if (typeof _buildRoom === 'function' && (!window._roomGroup || !window._roomGroup.children.length)) {
        _buildRoom();
    }
    if (window._roomGroup) window._roomGroup.visible = true;
    if (typeof window._syncRoomLighting === 'function') window._syncRoomLighting();
    return true;
}

function _aiEndRoomCapture() {
    window._captureShowRoom = false;
}

window._generateRender = async function(isPro) {
    var tier = isPro ? 'pro' : 'standard';
    var btn = document.getElementById(tier === 'pro' ? 'btn-generate-render-pro' : 'btn-generate-render');
    if (!btn || btn.disabled) return;
    if (!window.renderer) { _showStatus('error', 'לא נמצא renderer'); return; }

    _showStatus('loading', '<i class="fa-solid fa-spinner fa-spin"></i> מצלם חזית...');
    _setRenderButtonsDisabled(true);

    var _savedPos    = window.camera ? window.camera.position.clone() : null;
    var _savedTarget = window.controls ? window.controls.target.clone() : null;
    var _savedFov    = window.camera ? window.camera.fov : null;
    var _savedDoors  = window._doorsVisible !== false;

    var cabinetH = (typeof state !== 'undefined' && (state.globalHeight || state.height)) ? (state.globalHeight || state.height) : 240;

    var poseFront = _aiResolvePose('front', cabinetH);
    var poseLeft  = _aiResolvePose('left', cabinetH);
    var poseRight = _aiResolvePose('right', cabinetH);

    var withRoom = _aiBeginRoomCapture();
    if (withRoom) {
        _showStatus('loading', '<i class="fa-solid fa-spinner fa-spin"></i> מצלם חזית (עם חדר)...');
    }

    var imageFront = null;
    var image3dOpen = null;
    var image3dLeft = null;
    var image3dRight = null;

    try {
        // Front WITH doors — proportions of closed fronts
        if (typeof window._setDoorsVisible === 'function') window._setDoorsVisible(true);
        _aiApplyPose(poseFront);
        imageFront = await _aiCaptureJpeg('front');
        if (!imageFront) {
            _showStatus('error', 'שגיאה בצילום חזית');
            _setRenderButtonsDisabled(false);
            await _updateQuota();
            return;
        }

        // Same front pose WITHOUT doors — interior structure for output image #2
        _showStatus('loading', '<i class="fa-solid fa-spinner fa-spin"></i> מצלם חזית (בלי דלתות)...');
        if (typeof window._setDoorsVisible === 'function') window._setDoorsVisible(false);
        _aiApplyPose(poseFront);
        image3dOpen = await _aiCaptureJpeg('front-open') || imageFront;

        _showStatus('loading', '<i class="fa-solid fa-spinner fa-spin"></i> מצלם זווית 2 (עם דלתות)...');
        if (typeof window._setDoorsVisible === 'function') window._setDoorsVisible(true);
        _aiApplyPose(poseLeft);
        image3dLeft = await _aiCaptureJpeg('left') || imageFront;

        _showStatus('loading', '<i class="fa-solid fa-spinner fa-spin"></i> מצלם זווית ימין...');
        _aiApplyPose(poseRight);
        image3dRight = await _aiCaptureJpeg('right') || imageFront;
    } finally {
        _aiEndRoomCapture();
    }

    // Restore camera + doors
    if (typeof window._setDoorsVisible === 'function') window._setDoorsVisible(_savedDoors);
    if (_savedPos && window.camera && window.controls) {
        window.camera.position.copy(_savedPos);
        window.controls.target.copy(_savedTarget);
        if (_savedFov != null) {
            window.camera.fov = _savedFov;
            window.camera.updateProjectionMatrix();
        }
        window.controls.update();
        window.renderer.render(window.scene, window.camera);
    }

    _hideStatus();
    _setRenderButtonsDisabled(false);
    await _updateQuota();

    _openPromptDialog(imageFront, image3dLeft, image3dRight, _getDominantColor(), _getCabinetSpec(), tier, image3dOpen);
};

function _aiDialogSubmitBtnHtml(isPro) {
    var bg = isPro ? 'linear-gradient(135deg,#f59e0b,#d97706)' : 'linear-gradient(135deg,#a855f7,#7c3aed)';
    var icon = isPro ? 'fa-crown' : 'fa-sparkles';
    var label = isPro ? 'צור הדמיה PRO' : 'צור הדמיה';
    return '<button onclick="window._submitRender()" style="padding:10px 24px;border-radius:9px;border:none;background:' + bg + ';color:white;font-size:0.88rem;font-weight:700;font-family:inherit;cursor:pointer;display:flex;align-items:center;gap:8px;"><i class="fa-solid ' + icon + '"></i> ' + label + '</button>';
}

// ── Prompt dialog ─────────────────────────────────────────────────────────────
var _extraImages = []; // extra user-uploaded images

function _openPromptDialog(imageFront, image3dLeft, image3dRight, hexColor, cabinetSpec, renderTier, image3dOpen) {
    renderTier = renderTier || 'standard';
    var isPro = renderTier === 'pro';
    var existing = document.getElementById('ai-prompt-dialog');
    if (existing) existing.remove();
    _extraImages = [];

    // Build default prompt for textarea
    var spec = cabinetSpec || {};
    var scene = _aiDefaultScene(spec.presetId);
    var defaultPrompt = _buildAiRenderPrompt(spec, {
        singleView: false,
        hasRightImage: !!image3dRight,
        hasOpenImage: !!image3dOpen,
        hexColor: hexColor,
        scene: scene
    });
    var sceneChips = _AI_SCENES.map(function(s) {
        return '<button type="button" class="ai-scene-chip' + (s.id === scene ? ' active' : '') + '" data-scene="' + s.id + '" onclick="window._aiSelectScene(\'' + s.id + '\')"><i class="fa-solid ' + s.icon + '"></i> ' + s.label + '</button>';
    }).join('');

    var dlg = document.createElement('div');
    dlg.id = 'ai-prompt-dialog';
    dlg.style.cssText = 'position:fixed;inset:0;z-index:2000;background:rgba(0,0,0,0.6);display:flex;align-items:center;justify-content:center;padding:16px;';
    dlg.innerHTML =
        '<div style="background:#fff;border-radius:16px;width:100%;max-width:640px;max-height:90vh;overflow-y:auto;direction:rtl;box-shadow:0 8px 40px rgba(0,0,0,0.25);">' +
            '<div style="padding:20px 22px 0;display:flex;align-items:center;justify-content:space-between;">' +
                '<div style="font-size:1rem;font-weight:800;color:#1e3a5f;display:flex;align-items:center;gap:8px;"><i class="fa-solid fa-wand-magic-sparkles" style="color:#a855f7;"></i> הגדרות הדמיה' + (isPro ? ' <span class="ai-render-tier-badge">PRO</span>' : '') + '</div>' +
                '<button onclick="document.getElementById(\'ai-prompt-dialog\').remove()" style="background:none;border:none;cursor:pointer;color:#94a3b8;font-size:1.2rem;"><i class="fa-solid fa-xmark"></i></button>' +
            '</div>' +
            // Images row
            '<div style="padding:16px 22px 0;">' +
                '<div style="font-size:0.8rem;font-weight:700;color:#64748b;margin-bottom:8px;">תמונות ייחוס <span style="font-weight:400;color:#94a3b8;">(פלט אחד: דיפטיך — צר זה-ליד-זה / רחב אחת-מעל-השנייה)</span></div>' +
                '<div id="ai-prompt-images" style="display:flex;gap:8px;flex-wrap:wrap;align-items:flex-start;">' +
                    '<div style="position:relative;">' +
                        '<img src="'+imageFront+'" style="width:120px;height:90px;object-fit:cover;border-radius:8px;border:2px solid #e2e8f0;">' +
                        '<span style="position:absolute;bottom:4px;right:4px;background:rgba(0,0,0,0.55);color:white;font-size:0.65rem;padding:2px 6px;border-radius:4px;">חזית · דלתות</span>' +
                    '</div>' +
                    (image3dOpen
                        ? ('<div style="position:relative;">' +
                            '<img src="'+image3dOpen+'" style="width:120px;height:90px;object-fit:cover;border-radius:8px;border:2px solid #7dd3fc;">' +
                            '<span style="position:absolute;bottom:4px;right:4px;background:rgba(2,132,199,0.85);color:white;font-size:0.65rem;padding:2px 6px;border-radius:4px;">חזית · בלי דלתות</span>' +
                          '</div>')
                        : '') +
                    '<div style="position:relative;">' +
                        '<img src="'+image3dLeft+'" style="width:120px;height:90px;object-fit:cover;border-radius:8px;border:2px solid #a855f7;">' +
                        '<span style="position:absolute;bottom:4px;right:4px;background:rgba(124,58,237,0.9);color:white;font-size:0.65rem;padding:2px 6px;border-radius:4px;">זווית 2 · דלתות</span>' +
                    '</div>' +
                    '<div style="position:relative;">' +
                        '<img src="'+image3dRight+'" style="width:120px;height:90px;object-fit:cover;border-radius:8px;border:2px solid #e2e8f0;">' +
                        '<span style="position:absolute;bottom:4px;right:4px;background:rgba(0,0,0,0.55);color:white;font-size:0.65rem;padding:2px 6px;border-radius:4px;">זווית ימין</span>' +
                    '</div>' +
                    '<label style="width:90px;height:90px;border:2px dashed #cbd5e1;border-radius:8px;display:flex;flex-direction:column;align-items:center;justify-content:center;cursor:pointer;color:#94a3b8;font-size:0.72rem;gap:4px;transition:border-color 0.2s;" onmouseover="this.style.borderColor=\'#a855f7\'" onmouseout="this.style.borderColor=\'#cbd5e1\'">' +
                        '<i class="fa-solid fa-plus" style="font-size:1.2rem;"></i>הוסף תמונה' +
                        '<input type="file" accept="image/*" multiple style="display:none;" onchange="window._aiAddExtraImages(this)">' +
                    '</label>' +
                    '<div id="ai-extra-images-row" style="display:flex;gap:8px;flex-wrap:wrap;"></div>' +
                '</div>' +
            '</div>' +
            // Scene picker
            '<div style="padding:14px 22px 0;">' +
                '<div style="font-size:0.8rem;font-weight:700;color:#64748b;margin-bottom:8px;">סצנת מיקום</div>' +
                '<div class="ai-scene-chips">' + sceneChips + '</div>' +
            '</div>' +
            // Prompt textarea
            '<div style="padding:14px 22px 0;">' +
                '<div style="font-size:0.8rem;font-weight:700;color:#64748b;margin-bottom:6px;">פרומפט <span style="font-weight:400;color:#94a3b8;">(ניתן לערוך)</span></div>' +
                '<textarea id="ai-prompt-text" style="width:100%;height:220px;border:1.5px solid #e2e8f0;border-radius:10px;padding:12px;font-size:0.83rem;font-family:inherit;resize:vertical;outline:none;line-height:1.6;direction:rtl;text-align:right;" onfocus="this.style.borderColor=\'#a855f7\'" onblur="this.style.borderColor=\'#e2e8f0\'">' + defaultPrompt + '</textarea>' +
            '</div>' +
            // Actions
            '<div style="padding:16px 22px 20px;display:flex;gap:10px;justify-content:flex-end;">' +
                '<button onclick="document.getElementById(\'ai-prompt-dialog\').remove()" style="padding:10px 20px;border-radius:9px;border:1.5px solid #e2e8f0;background:#f8fafc;color:#374151;font-size:0.88rem;font-weight:600;font-family:inherit;cursor:pointer;">ביטול</button>' +
                _aiDialogSubmitBtnHtml(isPro) +
            '</div>' +
        '</div>';

    // Store data for submit
    dlg._imageFront   = imageFront;
    dlg._image3dLeft  = image3dLeft;
    dlg._image3dRight = image3dRight;
    dlg._image3dOpen  = image3dOpen || null;
    dlg._hexColor     = hexColor;
    dlg._cabinetSpec  = cabinetSpec;
    dlg._renderTier   = renderTier;
    dlg._scene        = scene;
    document.body.appendChild(dlg);
}

// Add extra user images
window._aiAddExtraImages = function(input) {
    var row = document.getElementById('ai-extra-images-row');
    Array.from(input.files).forEach(function(file) {
        var reader = new FileReader();
        reader.onload = function(e) {
            var b64 = e.target.result;
            _extraImages.push(b64);
            var idx = _extraImages.length - 1;
            var wrap = document.createElement('div');
            wrap.style.cssText = 'position:relative;';
            wrap.innerHTML = '<img src="'+b64+'" style="width:90px;height:90px;object-fit:cover;border-radius:8px;border:2px solid #e2e8f0;">' +
                '<button onclick="window._aiRemoveExtra('+idx+',this.parentNode)" style="position:absolute;top:-6px;left:-6px;width:20px;height:20px;border-radius:50%;background:#ef4444;border:none;color:white;font-size:0.7rem;cursor:pointer;display:flex;align-items:center;justify-content:center;"><i class="fa-solid fa-xmark"></i></button>';
            if (row) row.appendChild(wrap);
        };
        reader.readAsDataURL(file);
    });
    input.value = '';
};

window._aiRemoveExtra = function(idx, el) {
    _extraImages[idx] = null;
    if (el) el.remove();
};

// ── Submit render ─────────────────────────────────────────────────────────────
window._submitRender = async function() {
    var dlg = document.getElementById('ai-prompt-dialog');
    if (!dlg) return;

    var imageFront   = dlg._imageFront;
    var image3dLeft  = dlg._image3dLeft;
    var image3dRight = dlg._image3dRight;
    var image3dOpen  = dlg._image3dOpen || null;
    var singleView   = !!dlg._singleView;
    var hexColor     = dlg._hexColor;
    var cabinetSpec  = dlg._cabinetSpec;
    var renderTier   = dlg._renderTier || 'standard';
    var isPro        = renderTier === 'pro';
    var customPrompt = document.getElementById('ai-prompt-text').value.trim();
    var extras = _extraImages.filter(Boolean);

    if (singleView && !customPrompt) {
        if (typeof window._showToast === 'function') window._showToast('נא להזין פרומפט לפני יצירת ההדמיה', 2800);
        return;
    }

    dlg.remove();

    _setRenderButtonsDisabled(true);
    var waitMsg = isPro ? 'שולח ל-Nano Banana PRO... (45–90 שניות)' : 'שולח ל-AI... (15–30 שניות)';
    if (_panelOpen) {
        _showStatus('loading', '<i class="fa-solid fa-spinner fa-spin"></i> ' + waitMsg);
    } else if (typeof window._showToast === 'function') {
        window._showToast(waitMsg, isPro ? 5000 : 4000);
    }

    try {
        var sb = window._supabase;
        var { data: { session } } = await sb.auth.getSession();

        var res = await fetch(
            'https://meqxnsjycvfgfhdepguo.supabase.co/functions/v1/generate-render',
            {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                    'Authorization': 'Bearer ' + session.access_token,
                },
                body: JSON.stringify({
                    image_front:     imageFront,
                    image_3d:        singleView ? undefined : image3dLeft,
                    image_3d_right:  singleView ? undefined : image3dRight,
                    image_3d_open:   singleView ? undefined : (image3dOpen || undefined),
                    open_interior:   singleView ? undefined : !!image3dOpen,
                    single_view:     singleView || undefined,
                    extra_images:    extras.length ? extras : undefined,
                    hex_color:     hexColor,
                    project_id:    window._currentProjectId || null,
                    preset_id:     (typeof state !== 'undefined') ? state.presetId : null,
                    cabinet_spec:  cabinetSpec,
                    custom_prompt: customPrompt || undefined,
                    model_tier:    renderTier,
                })
            }
        );

        var data = await res.json();

        if (!res.ok) {
            if (data.error === 'quota_exceeded') {
                var quotaMsg = 'הגעת למכסה החודשית של ' + data.limit + ' הדמיות';
                if (_panelOpen) _showStatus('error', quotaMsg);
                else if (typeof window._showToast === 'function') window._showToast(quotaMsg, 3500);
            } else if (data.error === 'ai_disabled' || data.error === 'trial_expired') {
                var disabledMsg = data.error === 'trial_expired'
                    ? 'תקופת הניסיון הסתיימה. שדרג למנוי כדי להמשיך ליצור הדמיות.'
                    : 'פיצ\'ר ההדמיות אינו זמין עבור חשבונך';
                if (_panelOpen) _showStatus('error', disabledMsg);
                else if (typeof window._showToast === 'function') window._showToast(disabledMsg, 3500);
            } else {
                var errMsg = 'שגיאה: ' + (data.error || 'תקשורת עם השרת נכשלה');
                if (_panelOpen) _showStatus('error', errMsg);
                else if (typeof window._showToast === 'function') window._showToast(errMsg, 3500);
            }
            _setRenderButtonsDisabled(false);
            await _updateQuota();
            return;
        }

        if (_panelOpen) {
            _showStatus('success', '<i class="fa-solid fa-check"></i> ההדמיה נוצרה בהצלחה!');
            setTimeout(function() { _hideStatus(); }, 3000);
        } else if (typeof window._showToast === 'function') {
            window._showToast('ההדמיה נוצרה בהצלחה!', 3000);
        }

        // Primary (closed) first, then optional open-interior second image
        if (data.image_url_open) {
            _projectRenders.unshift({ id: data.id_open || (data.id + '-open'), image_url: data.image_url_open, created_at: data.created_at });
        }
        _projectRenders.unshift({ id: data.id, image_url: data.image_url, created_at: data.created_at });
        _renderGrid();
        await _updateQuota();
        window._openAiLightbox(0);

    } catch(e) {
        console.error('[ai-renders] generate error:', e);
        if (_panelOpen) _showStatus('error', 'שגיאת תקשורת: ' + e.message);
        else if (typeof window._showToast === 'function') window._showToast('שגיאת תקשורת: ' + e.message, 3500);
    } finally {
        _setRenderButtonsDisabled(false);
        await _updateQuota();
    }
};

// ── Delete ─────────────────────────────────────────────────────────────────────
window._deleteCurrentRender = async function() {
    var r = _projectRenders[_lightboxIndex];
    if (!r || !r.id) return;
    if (!confirm('למחוק הדמיה זו לצמיתות מהשרת?')) return;
    var id = r.id;
    window._closeAiLightbox();
    try {
        var sessionRes = await _sbRenders.auth.getSession();
        var session = sessionRes.data && sessionRes.data.session;
        if (!session) throw new Error('לא מחובר');
        var res = await fetch(
            'https://meqxnsjycvfgfhdepguo.supabase.co/functions/v1/delete-render',
            {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                    'Authorization': 'Bearer ' + session.access_token,
                },
                body: JSON.stringify({ id: id }),
            }
        );
        var data = await res.json();
        if (!res.ok) throw new Error(data.error || 'מחיקה נכשלה');
        _projectRenders = _projectRenders.filter(function(x) { return x.id !== id; });
        _renderGrid();
        await _updateQuota();
    } catch (e) {
        console.error('[ai-renders] delete error:', e);
        if (typeof window._showToast === 'function') window._showToast('שגיאה במחיקה: ' + (e.message || e), 3500);
        else alert('שגיאה במחיקה: ' + (e.message || e));
        await _loadProjectRenders();
    }
};

// ── Lightbox ──────────────────────────────────────────────────────────────────
window._openAiLightbox = function(index) {
    _lightboxIndex = index;
    var r = _projectRenders[index];
    if (!r) return;
    var lb = document.getElementById('ai-lightbox');
    var img = document.getElementById('ai-lightbox-img');
    var date = document.getElementById('ai-lightbox-date');
    var dl = document.getElementById('ai-lightbox-download');
    if (img) img.src = r.image_url;
    if (date) date.textContent = new Date(r.created_at).toLocaleString('he-IL');
    if (dl) dl.href = r.image_url;
    if (lb) lb.classList.add('open');
    _updateLightboxNav();
};

window._closeAiLightbox = function() {
    var lb = document.getElementById('ai-lightbox');
    if (lb) lb.classList.remove('open');
    window._toggleRenderEdit(false);
};

var _renderEditBusy = false;

window._toggleRenderEdit = function(show) {
    var box = document.getElementById('ai-render-edit-box');
    if (!box || _renderEditBusy) return;
    var open = show === undefined ? !box.classList.contains('open') : !!show;
    box.classList.toggle('open', open);
    var lb = document.getElementById('ai-lightbox');
    if (lb) lb.classList.toggle('editing', open);
    if (open) {
        var ta = document.getElementById('ai-render-edit-text');
        if (ta) ta.focus();
    }
};

window._submitRenderEdit = async function() {
    var r = _projectRenders[_lightboxIndex];
    var ta = document.getElementById('ai-render-edit-text');
    var status = document.getElementById('ai-render-edit-status');
    var sendBtn = document.querySelector('.ai-render-edit-send');
    var instruction = ta ? ta.value.trim() : '';
    if (!r || !r.image_url || _renderEditBusy) return;
    if (!instruction) { if (ta) ta.focus(); return; }

    _renderEditBusy = true;
    if (sendBtn) sendBtn.disabled = true;
    if (ta) ta.disabled = true;
    if (status) status.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i> מתקן את התמונה... (15–30 שניות)';
    try {
        var sessionRes = await _sbRenders.auth.getSession();
        var session = sessionRes.data && sessionRes.data.session;
        if (!session) throw new Error('לא מחובר');
        var res = await fetch(
            'https://meqxnsjycvfgfhdepguo.supabase.co/functions/v1/generate-render',
            {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                    'Authorization': 'Bearer ' + session.access_token,
                },
                body: JSON.stringify({
                    edit_image_url:   r.image_url,
                    edit_instruction: instruction,
                    hex_color:        r.hex_color || null,
                    project_id:       r.project_id || window._currentProjectId || null,
                    preset_id:        (typeof state !== 'undefined') ? state.presetId : null,
                    model_tier:       'standard',
                }),
            }
        );
        var data = await res.json();
        if (!res.ok) {
            throw new Error(data.error === 'quota_exceeded'
                ? 'הגעת למכסה החודשית של ' + data.limit + ' הדמיות'
                : (data.error || 'התיקון נכשל'));
        }
        _projectRenders.unshift({ id: data.id, image_url: data.image_url, created_at: data.created_at, project_id: r.project_id, hex_color: r.hex_color });
        _renderGrid();
        if (ta) ta.value = '';
        if (status) status.textContent = '';
        _renderEditBusy = false;
        window._toggleRenderEdit(false);
        window._openAiLightbox(0);
        if (typeof window._showToast === 'function') window._showToast('התמונה תוקנה — נשמרה כהדמיה חדשה', 3000);
    } catch (e) {
        console.error('[ai-renders] edit error:', e);
        if (status) status.textContent = 'שגיאה: ' + (e.message || e);
    } finally {
        _renderEditBusy = false;
        if (sendBtn) sendBtn.disabled = false;
        if (ta) ta.disabled = false;
        await _updateQuota();
    }
};

window._lightboxNav = function(dir) {
    var next = _lightboxIndex + dir;
    if (next < 0 || next >= _projectRenders.length) return;
    window._openAiLightbox(next);
};

function _updateLightboxNav() {
    var prev = document.querySelector('.ai-lightbox-prev');
    var next = document.querySelector('.ai-lightbox-next');
    if (prev) prev.style.opacity = _lightboxIndex >= _projectRenders.length - 1 ? '0.3' : '1';
    if (next) next.style.opacity = _lightboxIndex <= 0 ? '0.3' : '1';
}

// ── Helpers ───────────────────────────────────────────────────────────────────
var _AI_MATERIAL_HE = {
    white_matte: 'לבן מט', white_gloss: 'לבן מבריק', black_matte: 'שחור מט',
    gray_light: 'אפור בהיר', gray_dark: 'אפור כהה', beige: 'בז\'',
    brown_light: 'חום בהיר', brown_dark: 'חום כהה', oak: 'אלון', walnut: 'אגוז', pine: 'אורן'
};

var _AI_SCENES = [
    { id: 'bedroom',  label: 'חדר שינה',   icon: 'fa-bed' },
    { id: 'entrance', label: 'כניסה לבית', icon: 'fa-door-open' },
    { id: 'bathroom', label: 'חדר אמבטיה', icon: 'fa-bath' },
    { id: 'kitchen',  label: 'מטבח',       icon: 'fa-kitchen-set' },
    { id: 'kids',     label: 'חדר ילדים',  icon: 'fa-children' },
    { id: 'tvwall',   label: 'קיר טלוויזיה', icon: 'fa-tv' }
];

function _aiDefaultScene(presetId) {
    if (presetId === 'bathroom') return 'bathroom';
    if (presetId === 'kitchen') return 'kitchen';
    return 'bedroom';
}

function _aiKitchenCountertopNote() {
    var brand = null;
    try {
        if (typeof window._kitchenCountertopBrand === 'function') brand = window._kitchenCountertopBrand();
    } catch (e) {}
    if (brand && brand.label) {
        return 'על הארונות משטח עבודה רציף בסגנון ' + brand.label +
            (brand.kind ? ' (' + brand.kind + ')' : '') +
            ' — גוון וטקסטורה עדינים של שיש/פורצלן/קוורץ, בלי לוגו ובלי טקסט מותג.';
    }
    return 'על הארונות משטח עבודה רציף (שיש / פורצלן / קוורץ) בגוון ניטרלי מודרני, חלק ועמיד למראה — בלי לוגו ובלי טקסט.';
}

function _aiRoomContext(presetId, scene) {
    scene = scene || _aiDefaultScene(presetId);
    if (scene === 'bathroom') return 'מיקום: חדר אמבטיה מודרני ונקי, עם כיור ומראה ברקע (לא מסתירים את הארון).';
    if (scene === 'entrance') return 'מיקום: כניסה לבית / מבואה מעוצבת — הארון ממוקם ליד דלת הכניסה כארון כניסה, רצפה מעוצבת ותאורה חמה ומזמינה.';
    if (scene === 'kitchen' || presetId === 'kitchen') {
        return 'מיקום: מטבח ביתי מודרני — שורת ארונות מטבח תחתונים (base cabinets) לאורך הקיר, לא ארון בגדים ולא חדר שינה. ' +
            'אין מיטה, אין כסא משרדי, אין חדר הלבשה. ' +
            'ריצוף לפי החלל (פרקט או גרניט פורצלן — אל תכפה סוג מסוים). ' +
            'ברקע אפשר רמז עדין למטבח (חלון, קיר נקי, אולי מדף/צמחייה רחוקה) בלי להסתיר את הארונות.';
    }
    if (scene === 'kids') return 'מיקום: חדר ילדים מעוצב, צבעוני ועליז — מיטת ילד, שטיח רך וצעצועים בודדים בחדר, בלי להסתיר את הארון.';
    if (scene === 'tvwall') return 'מיקום: סלון מעוצב, קיר טלוויזיה — בשטח הריק / הפתוח בתוך הארון תלויה על הקיר טלוויזיה שטוחה גדולה (מסך כבוי, שחור), כך שהארון מקיף אותה. התאם את גודל הטלוויזיה לשטח הפתוח, בלי לשנות, להזיז או להסיר אף חלק של הארון. ספה ושולחן קפה מול הקיר, בלי להסתיר את הארון.';
    if (presetId === 'sliding' || presetId === 'walkin') return 'מיקום: חדר הלבשה / חדר שינה גדול עם ארון בגדים מובנה לאורך הקיר.';
    if (presetId === 'corner-left' || presetId === 'corner-right') return 'מיקום: פינת חדר שינה מעוצבת עם הארון בפינה.';
    return 'מיקום: חדר שינה מעוצב ואיכותי, הארון צמוד לקיר האחורי.';
}

window._aiSelectScene = function(scene) {
    var dlg = document.getElementById('ai-prompt-dialog');
    if (!dlg || dlg._scene === scene) return;
    var presetId = dlg._cabinetSpec && dlg._cabinetSpec.presetId;
    var ta = document.getElementById('ai-prompt-text');
    var oldLine = _aiRoomContext(presetId, dlg._scene);
    var newLine = _aiRoomContext(presetId, scene);
    if (ta) ta.value = ta.value.indexOf(oldLine) >= 0 ? ta.value.replace(oldLine, newLine) : ta.value + '\n- ' + newLine;
    dlg._scene = scene;
    dlg.querySelectorAll('.ai-scene-chip').forEach(function(b) {
        b.classList.toggle('active', b.getAttribute('data-scene') === scene);
    });
};

function _computeSideOpenCellViewDir(colIdx, columns, rowIdx) {
    // Mirrors engine-core.js openDir — from front-view / user perspective (שמאל = viewer's left)
    var col = columns[colIdx];
    if (!col) return null;
    var numCols = columns.length;
    var t = (typeof state !== 'undefined' && state.thickness) ? state.thickness : 1.7;
    var plinthH = (typeof state !== 'undefined' && state.plinthHeight) ? state.plinthHeight : 0;
    var baseY = (col.type === 'desk')
        ? (col.deskHeight || 80) + (col.deskClearance || 80)
        : plinthH;
    var bottomY = (rowIdx === 0)
        ? baseY + t
        : ((col.shelvesY && col.shelvesY[rowIdx - 1]) ? col.shelvesY[rowIdx - 1] : baseY) + t / 2;

    var leftNeighbor = colIdx > 0 ? columns[colIdx - 1] : null;
    var rightNeighbor = colIdx < numCols - 1 ? columns[colIdx + 1] : null;
    var opensLeft = colIdx === 0
        || (leftNeighbor && leftNeighbor.height <= bottomY + 0.5)
        || (leftNeighbor && (leftNeighbor.floorOffset || 0) > bottomY + 0.5);
    var opensRight = colIdx === numCols - 1
        || (rightNeighbor && rightNeighbor.height <= bottomY + 0.5)
        || (rightNeighbor && (rightNeighbor.floorOffset || 0) > bottomY + 0.5);

    if (opensLeft && opensRight) {
        if (col && (col.sideOpenSide === 'left' || col.sideOpenSide === 'right')) return col.sideOpenSide;
        return colIdx < numCols / 2 ? 'left' : 'right';
    }
    if (opensLeft) return 'left';
    if (opensRight) return 'right';
    return null;
}

function _aiClosureCeilingNote() {
    return '- ללא סגירה לתקרה: אל תוסיף לוח אופקי, "כובע" או מסגרת מעל הארון. גובה הארון מסתיים בקו העליון של גוף הארון בלבד.';
}

function _aiOpenCellsNote(spec) {
    if (!spec || !spec.hasOpenCells) return '';
    var cnt = spec.openCellCount || 1;
    if (spec.hasSideOpenCells) {
        var dirMap = { left: 'שמאל', right: 'ימין', both: 'שני הצדדים' };
        var dirHe = spec.sideOpenDir ? (dirMap[spec.sideOpenDir] || '') : '';
        var sideDesc = dirHe
            ? ' הדופן הפתוחה בצד ' + dirHe + ' (מבט חזית — מהעמדה שלך, כפי שרואים את הארון).'
            : ' הדופן הצדדית פתוחה (מבט חזית).';
        return cnt === 1
            ? '- תא פתוח אחד ללא דלת — פתוח מהחזית ומהצד (ללא לוח צד).' + sideDesc
            : '- ' + cnt + ' תאים פתוחים ללא דלתות, חלקם פתוחים גם מהצד.' + sideDesc;
    }
    return cnt === 1
        ? '- תא פתוח אחד ללא דלת — הצג אותו פתוח לחלוטין.'
        : '- ' + cnt + ' תאים פתוחים ללא דלתות — הצג את כולם פתוחים.';
}

function _buildAiRenderPrompt(spec, opts) {
    opts = opts || {};
    spec = spec || {};
    var single = !!opts.singleView;
    var hasRight = !!opts.hasRightImage;
    var hexColor = opts.hexColor;
    var isKitchen = spec.presetId === 'kitchen' || opts.scene === 'kitchen';
    var subject = isKitchen ? 'יחידת המטבח התחתונה' : 'הארון';
    var L = [];
    var line = function(t) { if (t) L.push('- ' + t); };

    var hasOpen = !!opts.hasOpenImage;
    L.push(single
        ? 'תמונת הייחוס המצורפת היא מודל תלת-ממד של ' + (isKitchen ? 'ארונות המטבח התחתונים' : 'הארון') + ' מתוכנת התכנון.'
        : 'תמונות הייחוס המצורפות הן מודל תלת-ממד של ' + (isKitchen ? 'אותה שורת ארונות מטבח תחתונים' : 'אותו ארון') + ' מתוכנת התכנון: ' +
          (hasOpen
            ? '(1) חזית עם דלתות — פרופורציות, (2) אותה חזית בלי דלתות — מבנה פנימי, (3) זווית 2 עם דלתות — זווית המצלמה, ' + (hasRight ? '(4) זווית משלימה מימין.' : '.')
            : (hasRight ? '(1) חזית, (2) זווית 2 משמאל — זווית הפלט הראשית, (3) זווית מימין.' : '(1) חזית, (2) זווית תלת-ממד — זווית הפלט.')) +
          ' תמונות החזית קובעות את החלוקה, הפרופורציות והמבנה הפנימי; זווית 2 קובעת את זווית המצלמה. אם יש סתירה במבנה — החזית קובעת.');
    L.push('');
    if (hasOpen) {
        var wCm = Number(spec.widthCm) || 0;
        var doorsN = Number(spec.doorCount) || 0;
        var colsN = Number(spec.columns) || 0;
        var sideBySide = (wCm > 0 && wCm <= 240) ||
            (doorsN > 0 && doorsN <= 4 && (wCm === 0 || wCm <= 280)) ||
            (colsN > 0 && colsN <= 4 && (wCm === 0 || wCm <= 260));
        if (sideBySide) {
            L.push(isKitchen
                ? 'משימה: צור תמונה אחת — דיפטיך אופקי (זה לצד זה) של אותה יחידת מטבח תחתונה במטבח אמיתי:'
                : 'משימה: צור תמונה אחת — דיפטיך אופקי (זה לצד זה) של אותו ארון בחדר אמיתי:');
            L.push('חצי שמאל (50%): דלתות סגורות, מזווית ייחוס (3). חצי ימין (50%): אותה זווית בלי דלתות, מבנה פנימי לפי חזית פתוחה (2).');
            L.push('אותה סביבה ותאורה בשני הפאנלים. הארון צר יחסית — סידור זה-ליד-זה מתאים. בלי טקסט/מסגרת. תמונה אחת בלבד.');
        } else {
            L.push(isKitchen
                ? 'משימה: צור תמונה אחת — דיפטיך אנכי (אחת מעל השנייה) של אותה יחידת מטבח תחתונה במטבח אמיתי, ביחס landscape:'
                : 'משימה: צור תמונה אחת — דיפטיך אנכי (אחת מעל השנייה) של אותו ארון בחדר אמיתי, ביחס landscape:');
            L.push('חצי עליון (50%): דלתות סגורות, מזווית ייחוס (3). חצי תחתון (50%): אותה זווית בלי דלתות, מבנה פנימי לפי חזית פתוחה (2).');
            L.push('אותה סביבה ותאורה בשני הפאנלים. חלוקה אופקית באמצע הגובה. הארון רחב — אל תסדר זה ליד זה (כופה ריבוע). בלי טקסט/מסגרת. תמונה אחת בלבד.');
        }
    } else {
        L.push(isKitchen
            ? 'משימה: צילום פנים פוטוריאליסטי אחד של שורת ארונות מטבח תחתונים זו בדיוק, מותקנת במטבח אמיתי. זה לא עיצוב מחדש ולא ארון בגדים — זו העתקה מדויקת ליחידת מטבח תחתונה עם משטח עבודה. זווית המצלמה = ייחוס (2).'
            : 'משימה: צילום פנים פוטוריאליסטי אחד של הארון הזה בדיוק, מותקן בחדר אמיתי. זה לא עיצוב מחדש — זו העתקה מדויקת של הארון לצילום מציאותי. זווית המצלמה = ייחוס (2).');
    }

    L.push('');
    L.push(isKitchen ? 'מבנה יחידת המטבח:' : 'מבנה הארון:');
    var dims = [
        spec.widthCm && ('רוחב ' + spec.widthCm),
        spec.heightCm && ('גובה ' + spec.heightCm),
        spec.depthCm && ('עומק ' + spec.depthCm)
    ].filter(Boolean).join(' × ');
    if (dims) line('מידות חיצוניות (ס"מ): ' + dims + '.');
    if (isKitchen) {
        line('ארונות מטבח תחתונים (base) בגובה עבודה טיפוסי (~80–95 ס"מ כולל צוקל), לא ארון גבוה ולא עליון.');
        line(_aiKitchenCountertopNote());
    }
    if (spec.columns) line(spec.columns + ' עמודות אנכיות' + (spec.frontsLayout && spec.frontsLayout.length > 1 ? ' בגוף המרכזי' : '') + ', ברוחבים שמפורטים למטה.');
    line(spec.plinthText ? spec.plinthText + '.' : null);
    line(spec.hasSideDesk ? 'שולחן צד משולב בצד הארון — באותו מיקום וגובה כמו בייחוס.' : null);

    L.push('');
    L.push('חזיתות — חלוקה מדויקת (משמאל לימין כפי שרואים את הארון מלפנים):');
    if (spec.numSlidingDoors) {
        var panelHe = { solid: 'פנל אטום', glass: 'זכוכית', mirror: 'מראה רגילה', mirror_dark: 'מראה חומה' };
        line('ארון הזזה: בדיוק ' + spec.numSlidingDoors + ' דלתות הזזה על מסילה עליונה ותחתונה, ללא צירים וללא ידיות בולטות.');
        if (spec.slidingPanels && spec.slidingPanels.length) {
            line(spec.slidingPanels.map(function(p, i) { return 'דלת ' + (i + 1) + ': ' + (panelHe[p] || panelHe.solid); }).join(', ') + '.');
        }
    } else if (spec.frontsLayout && spec.frontsLayout.length) {
        spec.frontsLayout.forEach(function(w) {
            if (w.title) L.push(w.title + ':');
            w.columns.forEach(function(c) { line(c); });
        });
    }
    if (!spec.numSlidingDoors) {
        var totals = [];
        if (spec.doorCount != null) totals.push(spec.doorCount === 0 ? 'ללא דלתות' : 'בדיוק ' + spec.doorCount + ' כנפי דלת');
        if (spec.extDrawerCount) totals.push(spec.extDrawerCount + ' מגירות חיצוניות');
        if (spec.frontOpenCells) totals.push(spec.frontOpenCells + ' תאים פתוחים');
        if (totals.length) line('סה"כ בחזית: ' + totals.join(', ') + '. אל תוסיף ואל תחסיר אף דלת, מגירה או תא.');
        var styleKeys = Object.keys(spec.doorStyles || {});
        if (styleKeys.length === 1) line('סוג כל הדלתות: ' + (_AI_DOOR_STYLE_HE[styleKeys[0]] || _AI_DOOR_STYLE_HE.solid) + '.');
        if (spec.mainHandle) line('ידיות (אלא אם צוין אחרת בעמודה): ' + spec.mainHandle + '.');
    }
    line(spec.hasShoeDrawers ? 'מגירות נעליים: מדפים נשלפים ללא חזית, עם גדר מוטות מתכת נמוכה סביב המשטח.' : null);
    var openNote = (spec.frontsLayout && spec.frontsLayout.length) ? '' : _aiOpenCellsNote(spec);
    if (openNote) L.push(openNote);

    L.push('');
    L.push('גוונים וחומרים (העתק את הגוון והטקסטורה בדיוק מהתמונות):');
    var bodyKey = spec.materialBody || spec.materialExternal;
    line(spec.colorBodyLabel ? 'גוף הארון: ' + spec.colorBodyLabel + (hexColor ? ' (~' + hexColor + ')' : '') + '.'
        : (bodyKey && _AI_MATERIAL_HE[bodyKey] ? 'גוף הארון: ' + _AI_MATERIAL_HE[bodyKey] + '.' : null));
    line(spec.colorFrontsLabel ? 'חזיתות (דלתות ומגירות): ' + spec.colorFrontsLabel + '.' : null);
    line(spec.colorInternalLabel && spec.frontOpenCells ? 'פנים התאים הפתוחים: ' + spec.colorInternalLabel + '.' : null);
    line('גימור מלמין/עץ אמיתי עם טקסטורה עדינה — לא פלסטיק מבריק ולא משטח שטוח של רינדור.');

    L.push('');
    L.push('כללי דיוק — חובה:');
    line('מספר העמודות, הדלתות, המגירות והתאים הפתוחים, וסדרם משמאל לימין — זהים לתמונת החזית.');
    line('כל דלת נשארת בסוג שלה (חלקה / מסגרת / זכוכית / מראה). ידיות רק היכן שמצוין, ובסוג ובגוון שמצוין; בחזית טאצ\' — אין ידית כלל.');
    if (hasOpen) {
        if (sideBySide) {
            line('בחצי השמאלי: כל הדלתות והמגירות סגורות. בחצי הימני: בלי דלתות — מבנה פנימי כמו בייחוס החזית הפתוחה.');
        } else {
            line('בחצי העליון: כל הדלתות והמגירות סגורות. בחצי התחתון: בלי דלתות — מבנה פנימי כמו בייחוס החזית הפתוחה.');
        }
        line('אל תוסיף דלתות לתאים שפתוחים בייחוס החזית, ואל תשנה את חלוקת העמודות.');
    } else {
        line('כל הדלתות והמגירות סגורות. אל תוסיף דלתות לתאים פתוחים ואל תסגור תאים פתוחים.');
    }
    line(_aiClosureCeilingNote().replace(/^- /, ''));
    line('ללא טקסט, מידות, לוגו, אייקונים או סימני מים בתמונה.');

    L.push('');
    L.push('סביבה וצילום:');
    line(_aiRoomContext(spec.presetId, opts.scene));
    if (isKitchen) {
        line(subject + ' צמודה לקיר ואף רהיט או חפץ לא מסתיר אותה. כל השורה בתוך הפריים — מהרצפה ועד מעל משטח העבודה.');
        line('אל תצייר מיטה, כסא משרדי, ארון בגדים גבוה או חדר שינה.');
        line('אור יום רך מחלון בצד, צללים טבעיים ומגע עדין של הארונות ברצפה. ללא פלאש קשה.');
        line('זווית מצלמה זהה לייחוס (2) — אל תשנה לזווית חזית ישרה או לזווית אחרת.');
        line('עדשה בתחושת 35mm, קווים אנכיים ישרים.');
    } else {
        line('הארון צמוד לקיר ואף רהיט או חפץ לא מסתיר אותו. הארון כולו בתוך הפריים, מהרצפה ועד מעל קצהו העליון.');
        line('אור יום רך מחלון בצד, צללים טבעיים ומגע עדין של הארון ברצפה. ללא פלאש קשה.');
        line('זווית מצלמה זהה לייחוס (2) — אל תשנה לזווית חזית ישרה או לזווית אחרת.');
        line('עדשה בתחושת 35mm, קווים אנכיים ישרים.');
    }
    return L.join('\n');
}

var _AI_DOOR_STYLE_HE = {
    solid: 'חזית חלקה (פנל אחיד, ללא מסגרת וללא זכוכית)',
    framed_melamine: 'חזית עם מסגרת מלמין רחבה סביב פנל אטום',
    glass_melamine: 'זכוכית שקופה במסגרת מלמין',
    glass_black: 'זכוכית שקופה במסגרת אלומיניום שחורה דקה',
    glass_gold: 'זכוכית שקופה במסגרת אלומיניום זהב דקה',
    glass_mirror: 'מראה מלאה (כל הדלת מראה, ללא מסגרת וללא ידית)'
};

function _aiHandleText(obj, wing) {
    var style = (obj && obj.handleStyle) || (typeof _wingDefaultHandleStyle === 'function' ? _wingDefaultHandleStyle(wing, state) : (wing && wing.handleStyle)) || 'pipe';
    if (style === 'touch') return "ללא ידית — פתיחת טאצ' בלחיצה (אסור לצייר ידית)";
    if (style === 'none') return 'ללא ידית';
    if (typeof window._handleStyleLabel !== 'function') return null;
    return window._handleStyleLabel(style,
        (obj && obj.handleVariant) || (wing && wing.handleVariant) || state.handleVariant,
        '',
        (obj && obj.ridingColor) || (wing && wing.ridingColor) || state.ridingColor)
        + (style === 'riding' ? ' (פרופיל מתכת דק הרוכב על קצה הדלת)' : '');
}

function _aiDoorText(door, wing) {
    var leaves = door.type === 'double' ? 2 : 1;
    var kind = door.type === 'double' ? 'דלת כפולה (2 כנפיים נפתחות לצדדים)'
        : door.type === 'left' ? 'דלת אחת, ציר בצד שמאל'
        : door.type === 'right' ? 'דלת אחת, ציר בצד ימין'
        : door.type === 'flap' ? 'דלת קלפה אופקית (נפתחת כלפי מעלה)'
        : 'דלת';
    var style = door.style || 'solid';
    var parts = [kind, _AI_DOOR_STYLE_HE[style] || _AI_DOOR_STYLE_HE.solid];
    if (style !== 'glass_mirror') {
        var h = _aiHandleText(door, wing);
        if (h) parts.push('ידית: ' + h);
    }
    return { text: parts.join(' · '), leaves: leaves, style: style };
}

/** Front layout of one wing, column by column (viewer's left → right), each column top → bottom. */
function _aiDescribeWingFronts(wing, totals) {
    if (!wing || !Array.isArray(wing.columns)) return [];
    var hasDoors = wing.hasDoors !== false;
    return wing.columns.map(function(col, ci) {
        var segs = [];
        var push = function(t) {
            if (!t) return;
            var last = segs[segs.length - 1];
            if (last && last.t === t) last.n++;
            else segs.push({ t: t, n: 1 });
        };
        if (col.type === 'desk') {
            push('עמדת שולחן עבודה משולבת: משטח כתיבה וחלל פתוח לרגליים מתחתיו' + (col.deskHoneycomb ? ', כוורת פתוחה מעליו' : '') + (col.deskMirror ? ', מראה על הגב מעליו' : ''));
        }
        var comps = col.compartments || [];
        var doors = hasDoors ? (col.doors || []).filter(Boolean) : [];
        for (var r = comps.length - 1; r >= 0; r--) {
            var door = doors.find(function(d) { return r >= d.startRow && r <= d.endRow; });
            if (door) {
                if (r === door.endRow) {
                    var dt = _aiDoorText(door, wing);
                    totals.doors += dt.leaves;
                    totals.doorStyles[dt.style] = (totals.doorStyles[dt.style] || 0) + dt.leaves;
                    var span = door.endRow - door.startRow + 1;
                    push((span === comps.length && comps.length > 1 ? 'לכל גובה העמודה: ' : '') + dt.text);
                }
                continue;
            }
            var comp = comps[r];
            if (!comp) continue;
            if (comp.partition && Array.isArray(comp.subCells)) {
                push('תא מחולק ל-' + comp.subCells.length + ' תתי-תאים — העתק בדיוק מתמונת החזית');
            } else if (comp.type === 'external_drawers') {
                var n = comp.count || 1;
                totals.drawers += n;
                var hd = _aiHandleText(comp, wing);
                push(n + ' מגירות חיצוניות' + (hd ? ' (ידית: ' + hd + ')' : ''));
            } else if (comp.type === 'side_open_cell') {
                totals.openCells++;
                push('תא פתוח ללא דלת, פתוח גם מהצד (ללא דופן צד)');
            } else if (comp.type === 'open_cell') {
                totals.openCells++;
                push('תא פתוח ללא דלת (כוורת)');
            } else if (col.type !== 'desk') {
                push('תא ללא דלת — התכולה גלויה' + (comp.type === 'hanging' ? ' (מוט תלייה)' : comp.type === 'internal_drawers' ? ' (מגירות פנימיות)' : ' (מדפים)'));
            }
        }
        return 'עמודה ' + (ci + 1) + ' (רוחב ' + Math.round(col.width || 0) + ' ס"מ): ' + (segs.length ? (segs.length > 1 ? 'מלמעלה למטה — ' : '') + segs.map(function(s) {
            return s.n > 1 ? s.n + ' × [' + s.t + '] זה מעל זה' : s.t;
        }).join('; מתחת: ') : 'ללא חזיתות');
    });
}

function _getDominantColor() {
    try {
        if (typeof state === 'undefined') return null;
        var wing = typeof getWing === 'function' ? getWing() : null;
        if (!wing) return null;
        var mat = wing.materialBody || wing.materialExternal || null;
        if (!mat) return null;
        // Map material name to approximate hex (basic mapping)
        var colorMap = {
            'white_matte':'#F5F5F5', 'white_gloss':'#FFFFFF', 'black_matte':'#2a2a2a',
            'gray_light':'#D1D5DB', 'gray_dark':'#4B5563', 'beige':'#E8DCC8',
            'brown_light':'#C4A882', 'brown_dark':'#7C5C3E', 'oak':'#B8935A',
            'walnut':'#6B4C2A', 'pine':'#D4A86A'
        };
        return colorMap[mat] || null;
    } catch(e) { return null; }
}

function _getCabinetSpec() {
    try {
        if (typeof state === 'undefined') return null;
        var wing = typeof getWing === 'function' ? getWing() : null;

        // Detect open cells from compartments
        var hasOpenCells = false;
        var hasSideOpenCells = false;
        var openCellCount = 0;
        var sideOpenDir = null; // 'left', 'right', or 'both'
        if (wing && wing.columns) {
            wing.columns.forEach(function(col, colIdx) {
                if (col.type === 'desk' && col.deskHoneycomb) {
                    hasOpenCells = true;
                    openCellCount++;
                }
                if (col.compartments) {
                    col.compartments.forEach(function(comp, rowIdx) {
                        if (comp && comp.type === 'open_cell') {
                            hasOpenCells = true;
                            openCellCount++;
                        }
                        if (comp && comp.type === 'side_open_cell') {
                            hasOpenCells = true;
                            hasSideOpenCells = true;
                            openCellCount++;
                            var dir = _computeSideOpenCellViewDir(colIdx, wing.columns, rowIdx);
                            if (dir) {
                                if (!sideOpenDir) sideOpenDir = dir;
                                else if (sideOpenDir !== dir) sideOpenDir = 'both';
                            }
                        }
                    });
                }
            });
        }

        // Detect drawers
        var hasDrawers = false;
        var hasShoeDrawers = false;
        var _isShoe = function(c) {
            if (!c) return false;
            if (c.type === 'shoe_drawers') return true;
            return !!(c.partition && Array.isArray(c.subCells) && c.subCells.some(function(s) {
                return s && (s.type === 'shoe_drawers' || (Array.isArray(s.zonesType) && s.zonesType.indexOf('shoe_drawers') >= 0));
            }));
        };
        if (wing && wing.columns) {
            wing.columns.forEach(function(col) {
                if (col.type === 'desk' || (col.compartments && col.compartments.some(function(c) { return c && c.type === 'drawer'; }))) {
                    hasDrawers = true;
                }
                if (col.compartments && col.compartments.some(_isShoe)) hasShoeDrawers = true;
            });
        }

        var centerWing = (state.wings && state.wings.center) ? state.wings.center : null;
        var slidingDoor = (state.presetId === 'sliding' && centerWing && centerWing.slidingDoor && centerWing.slidingDoor.enabled)
            ? centerWing.slidingDoor : null;

        var frontTotals = { doors: 0, drawers: 0, openCells: 0, doorStyles: {} };
        var frontsLayout = [];
        if (!slidingDoor) {
            var wingNames = { center: 'גוף מרכזי', left: 'אגף שמאלי', right: 'אגף ימני' };
            var wingSides = ['left', 'center', 'right'].filter(function(s) {
                return state.wings && state.wings[s] && Array.isArray(state.wings[s].columns) && state.wings[s].columns.length;
            });
            if (!wingSides.length && wing) wingSides = [null];
            wingSides.forEach(function(s) {
                var w = s ? state.wings[s] : wing;
                var lines = _aiDescribeWingFronts(w, frontTotals);
                if (!lines.length) return;
                frontsLayout.push({ title: wingSides.length > 1 ? wingNames[s] : null, columns: lines });
            });
        }
        var colorOf = function(k) { return (k && typeof _colorKeyLabel === 'function') ? _colorKeyLabel(k) : null; };
        var plinthText = state.presetId === 'writing-desk' ? null
            : state.cabinetModel === 'regalim' ? 'רגלי ניקל בגובה 10 ס"מ'
            : state.cabinetModel === 'c9' ? 'צוקל רגיל בגובה ' + Math.round(state.plinthHeight || 0) + ' ס"מ, בקו החזית'
            : (state.plinthHeight > 0 ? 'צוקל נסתר (שקוע פנימה) בגובה ' + Math.round(state.plinthHeight) + ' ס"מ' : null);

        return {
            presetId:         state.presetId,
            cabinetModel:     state.cabinetModel || null,
            widthCm:          Math.round(state.globalWidth || state.width || 0) || null,
            heightCm:         Math.round(state.globalHeight || 0) || null,
            depthCm:          Math.round(state.globalDepth || state.depth || 58),
            plinthHeightCm:   Math.round(state.plinthHeight || 0),
            material:         wing ? (wing.boardMaterial || state.boardMaterial) : state.boardMaterial,
            materialBody:     wing ? wing.materialBody : null,
            materialExternal: wing ? wing.materialExternal : null,
            hasDoors:         wing ? wing.hasDoors : true,
            hasOpenCells:     hasOpenCells,
            hasSideOpenCells: hasSideOpenCells,
            sideOpenDir:      sideOpenDir,
            openCellCount:    openCellCount,
            hasDrawers:       hasDrawers,
            hasShoeDrawers:   hasShoeDrawers,
            columns:          wing ? wing.columns.length : null,
            hasSideDesk:      !!(state.desk && state.desk.side && state.desk.side !== 'none'),
            numSlidingDoors:  slidingDoor ? (slidingDoor.numDoors || 2) : null,
            slidingPanelType: slidingDoor ? (slidingDoor.doorPanelType || 'solid') : null,
            slidingPanels:    slidingDoor ? (slidingDoor.doorPanels || []).slice(0, slidingDoor.numDoors || 2) : null,
            frontsLayout:     frontsLayout,
            doorCount:        frontTotals.doors,
            doorStyles:       frontTotals.doorStyles,
            extDrawerCount:   frontTotals.drawers,
            frontOpenCells:   frontTotals.openCells,
            mainHandle:       wing ? _aiHandleText(null, wing) : null,
            colorBodyLabel:   colorOf(state.materialBody),
            colorFrontsLabel: colorOf(state.materialExternal),
            colorInternalLabel: colorOf(state.materialInternal),
            plinthText:       plinthText,
        };
    } catch(e) { return null; }
}

function _showStatus(type, html) {
    var el = document.getElementById('ai-renders-status');
    if (!el) return;
    el.style.display = 'flex';
    el.className = 'ai-renders-status ai-renders-status--' + type;
    el.innerHTML = html;
}

function _hideStatus() {
    var el = document.getElementById('ai-renders-status');
    if (el) el.style.display = 'none';
}

// ── CSS ───────────────────────────────────────────────────────────────────────
function _injectStyles() {
    if (document.getElementById('ai-renders-styles')) return;
    var s = document.createElement('style');
    s.id = 'ai-renders-styles';
    s.textContent = `
        .ai-renders-panel {
            position: fixed; top: 0; left: 0; width: 320px; height: 100vh;
            background: #fff; z-index: 1100; display: flex; flex-direction: column;
            box-shadow: 4px 0 24px rgba(0,0,0,0.13); border-right: 1px solid #e2e8f0;
            transform: translateX(-100%); transition: transform 0.28s cubic-bezier(.4,0,.2,1);
            direction: rtl;
        }
        .ai-renders-panel.open { transform: translateX(0); }

        .ai-renders-panel-header {
            display: flex; align-items: center; justify-content: space-between;
            padding: 16px 18px; border-bottom: 1px solid #f1f5f9;
            background: linear-gradient(135deg,#faf5ff,#f3e8ff);
        }
        .ai-renders-quota-bar { padding: 12px 18px 8px; }
        .ai-renders-quota-track {
            height: 6px; background: #f1f5f9; border-radius: 99px; margin-top: 6px; overflow: hidden;
        }
        .ai-renders-quota-fill { height: 100%; border-radius: 99px; transition: width 0.4s, background 0.3s; }

        .ai-renders-generate-btns {
            display: flex; flex-direction: column; gap: 8px;
            margin: 8px 16px 12px;
        }
        .ai-renders-generate-btns .btn-generate-render { margin: 0; }

        .btn-generate-render {
            padding: 12px; border-radius: 10px; border: none; cursor: pointer;
            background: linear-gradient(135deg,#a855f7,#7c3aed); color: white;
            font-size: 0.92rem; font-weight: 700; font-family: inherit;
            display: flex; align-items: center; justify-content: center; gap: 8px;
            transition: opacity 0.2s, transform 0.15s;
        }
        .ai-scene-chips { display: flex; gap: 8px; flex-wrap: wrap; }
        .ai-scene-chip {
            padding: 8px 14px; border-radius: 999px; border: 1.5px solid #e2e8f0; background: #f8fafc;
            color: #374151; font-size: 0.82rem; font-weight: 600; font-family: inherit; cursor: pointer;
            display: flex; align-items: center; gap: 6px; transition: all 0.15s;
        }
        .ai-scene-chip:hover { border-color: #a855f7; }
        .ai-scene-chip.active { background: #f3e8ff; border-color: #a855f7; color: #6d28d9; }
        .btn-generate-render-pro {
            background: linear-gradient(135deg,#f59e0b,#d97706);
            box-shadow: 0 2px 12px rgba(245,158,11,0.35);
        }
        .ai-render-tier-badge {
            font-size: 0.72rem; background: linear-gradient(135deg,#f59e0b,#d97706);
            color: white; padding: 2px 8px; border-radius: 6px; font-weight: 700;
        }
        .btn-generate-render:hover:not(:disabled) { opacity: 0.92; transform: translateY(-1px); }
        .btn-generate-render:disabled { opacity: 0.45; cursor: not-allowed; transform: none; }

        .ai-renders-status {
            margin: 0 16px 10px; padding: 10px 14px; border-radius: 8px;
            font-size: 0.83rem; font-weight: 600; display: flex; align-items: center; gap: 8px;
        }
        .ai-renders-status--loading { background: #f0f9ff; color: #0369a1; }
        .ai-renders-status--success { background: #f0fdf4; color: #166534; }
        .ai-renders-status--error   { background: #fef2f2; color: #dc2626; }

        .ai-renders-grid {
            flex: 1; overflow-y: auto; padding: 4px 12px 20px;
            display: grid; grid-template-columns: 1fr 1fr;
            column-gap: 10px; row-gap: 10px; align-content: start;
        }
        .ai-render-thumb {
            position: relative; border-radius: 10px; overflow: hidden;
            cursor: pointer; background: #f1f5f9;
            box-shadow: 0 2px 8px rgba(0,0,0,0.08);
            transition: transform 0.18s, box-shadow 0.18s;
        }
        .ai-render-thumb:hover { transform: translateY(-2px); box-shadow: 0 6px 18px rgba(0,0,0,0.14); }
        .ai-render-thumb img { width: 100%; height: auto; display: block; }
        .ai-render-thumb-overlay {
            position: absolute; bottom: 0; left: 0; right: 0;
            background: linear-gradient(transparent, rgba(0,0,0,0.55));
            padding: 6px 8px 5px; color: white; font-size: 0.72rem;
        }

        /* Lightbox */
        .ai-lightbox {
            position: fixed; inset: 0; z-index: 9999; background: rgba(0,0,0,0.88);
            display: none; align-items: center; justify-content: center;
        }
        .ai-lightbox.open { display: flex; }
        .ai-lightbox-inner {
            position: relative; max-width: 90vw; max-height: 90vh;
            display: flex; flex-direction: column; align-items: center; gap: 12px;
        }
        .ai-lightbox-inner img {
            max-width: 90vw; max-height: 80vh; border-radius: 12px;
            object-fit: contain; box-shadow: 0 8px 40px rgba(0,0,0,0.5);
        }
        .ai-lightbox-close {
            position: absolute; top: -14px; right: -14px; width: 34px; height: 34px;
            border-radius: 50%; background: white; border: none; cursor: pointer;
            font-size: 1rem; color: #374151; box-shadow: 0 2px 8px rgba(0,0,0,0.3);
            display: flex; align-items: center; justify-content: center;
        }
        .ai-lightbox-nav {
            position: absolute; top: 50%; transform: translateY(-50%);
            width: 38px; height: 38px; border-radius: 50%; background: rgba(255,255,255,0.15);
            border: none; cursor: pointer; color: white; font-size: 1rem;
            display: flex; align-items: center; justify-content: center;
            transition: background 0.2s, opacity 0.2s;
        }
        .ai-lightbox-nav:hover { background: rgba(255,255,255,0.28); }
        .ai-lightbox-prev { right: calc(100% + 12px); }
        .ai-lightbox-next { left:  calc(100% + 12px); }
        .ai-lightbox-footer {
            display: flex; align-items: center; gap: 18px;
            background: rgba(255,255,255,0.07); border-radius: 8px; padding: 8px 16px;
        }

        .ai-render-edit-box {
            display: none; width: min(560px, 90vw); flex-direction: column; gap: 8px;
            background: #fff; border-radius: 10px; padding: 10px 12px; direction: rtl;
        }
        .ai-render-edit-box.open { display: flex; }
        .ai-lightbox.editing .ai-lightbox-inner img { max-height: 60vh; }
        .ai-render-edit-box textarea {
            width: 100%; box-sizing: border-box; border: 1.5px solid #e2e8f0; border-radius: 8px; padding: 8px 10px;
            font-size: 0.85rem; font-family: inherit; resize: vertical; outline: none; direction: rtl;
        }
        .ai-render-edit-box textarea:focus { border-color: #a855f7; }
        .ai-render-edit-actions { display: flex; align-items: center; gap: 8px; }
        .ai-render-edit-send {
            padding: 7px 16px; border-radius: 8px; border: none; color: #fff; font-weight: 700;
            background: linear-gradient(135deg,#a855f7,#7c3aed); font-family: inherit; cursor: pointer;
            display: flex; align-items: center; gap: 6px; font-size: 0.82rem;
        }
        .ai-render-edit-send:disabled { opacity: 0.5; cursor: wait; }
        .ai-render-edit-cancel {
            padding: 7px 14px; border-radius: 8px; border: 1.5px solid #e2e8f0; background: #f8fafc;
            color: #374151; font-family: inherit; cursor: pointer; font-size: 0.82rem;
        }
        #ai-render-edit-status { font-size: 0.8rem; color: #64748b; }

        /* Toolbar button */
        #btn-ai-render {
            background: linear-gradient(135deg,#faf5ff,#f3e8ff) !important;
            color: #7c3aed !important; border: 1.5px solid #ddd6fe !important;
            display: flex; align-items: center; gap: 5px;
        }
        #btn-ai-render:hover { background: linear-gradient(135deg,#f3e8ff,#ede9fe) !important; }

        #btn-cam-capture {
            background: linear-gradient(135deg,#f0f9ff,#e0f2fe) !important;
            color: #0284c7 !important; border: 1.5px solid #bae6fd !important;
            display: flex; align-items: center; gap: 5px;
        }
        #btn-cam-capture:hover, #btn-cam-capture.active {
            background: linear-gradient(135deg,#e0f2fe,#bae6fd) !important;
        }

        .cam-capture-panel {
            position: fixed; top: 64px; left: 16px; width: min(420px, calc(100vw - 32px));
            z-index: 9200; display: none; flex-direction: column; gap: 10px;
            background: rgba(255,255,255,0.98); border: 1px solid #e2e8f0; border-radius: 14px;
            box-shadow: 0 12px 40px rgba(15,23,42,0.18); padding: 14px 14px 12px; direction: rtl;
            font-family: inherit;
        }
        .cam-capture-panel.open { display: flex; }
        .cam-capture-header { display: flex; align-items: center; justify-content: space-between; }
        .cam-capture-help { margin: 0; font-size: 0.78rem; color: #64748b; line-height: 1.45; }
        .cam-capture-slots { display: flex; flex-direction: column; gap: 8px; }
        .cam-capture-slot {
            display: flex; align-items: center; gap: 10px; padding: 10px;
            border: 1.5px solid #e2e8f0; border-radius: 10px; background: #f8fafc;
        }
        .cam-capture-slot.has-pose { border-color: #7dd3fc; background: #f0f9ff; }
        .cam-capture-slot-main { flex: 1; min-width: 0; }
        .cam-capture-slot-title { display: flex; flex-direction: column; gap: 2px; }
        .cam-capture-slot-title strong { font-size: 0.88rem; color: #0f172a; }
        .cam-capture-slot-hint { font-size: 0.72rem; color: #94a3b8; }
        .cam-capture-slot-preview {
            margin-top: 4px; font-size: 0.7rem; color: #475569; font-family: ui-monospace, monospace;
            white-space: nowrap; overflow: hidden; text-overflow: ellipsis; direction: ltr; text-align: left;
        }
        .cam-capture-shot {
            flex-shrink: 0; padding: 8px 12px; border-radius: 8px; border: none; cursor: pointer;
            background: linear-gradient(135deg,#0ea5e9,#0284c7); color: #fff; font-weight: 700;
            font-size: 0.8rem; font-family: inherit; display: flex; align-items: center; gap: 6px;
        }
        .cam-capture-shot:hover { filter: brightness(1.06); }
        .cam-capture-json {
            width: 100%; box-sizing: border-box; border: 1.5px solid #e2e8f0; border-radius: 10px;
            padding: 8px 10px; font-size: 0.72rem; font-family: ui-monospace, monospace;
            direction: ltr; text-align: left; resize: vertical; background: #0f172a; color: #e2e8f0;
            min-height: 140px;
        }
        .cam-capture-actions { display: flex; gap: 8px; align-items: center; }
        .cam-capture-copy {
            flex: 1; padding: 9px 12px; border-radius: 9px; border: none; cursor: pointer;
            background: linear-gradient(135deg,#0369a1,#0ea5e9); color: #fff; font-weight: 700;
            font-size: 0.85rem; font-family: inherit; display: flex; align-items: center; justify-content: center; gap: 7px;
        }
        .cam-capture-clear {
            padding: 9px 12px; border-radius: 9px; border: 1.5px solid #e2e8f0; background: #fff;
            color: #64748b; font-family: inherit; cursor: pointer; font-size: 0.82rem;
        }
        .cam-capture-toast { font-size: 0.8rem; font-weight: 600; }
    `;
    document.head.appendChild(s);
}

// expose for projects page use
window._aiRendersLoaded = true;

})();