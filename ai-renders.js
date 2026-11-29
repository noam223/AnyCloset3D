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
    toolbar.appendChild(btn);
}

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

window._generateRender = async function(isPro) {
    var tier = isPro ? 'pro' : 'standard';
    var btn = document.getElementById(tier === 'pro' ? 'btn-generate-render-pro' : 'btn-generate-render');
    if (!btn || btn.disabled) return;
    if (!window.renderer) { _showStatus('error', 'לא נמצא renderer'); return; }

    _showStatus('loading', '<i class="fa-solid fa-spinner fa-spin"></i> מצלם חזית...');
    _setRenderButtonsDisabled(true);

    // Save current camera state
    var _savedPos    = window.camera ? window.camera.position.clone() : null;
    var _savedTarget = window.controls ? window.controls.target.clone() : null;

    var cabinetW = (typeof state !== 'undefined' && state.globalWidth)  ? state.globalWidth  : 160;
    var cabinetH = (typeof state !== 'undefined' && state.globalHeight) ? state.globalHeight : 240;
    var cornerShots = _aiCornerShots();
    var frame = cornerShots ? null : _aiFramePose();

    function _shot(pos, target) {
        window.camera.position.set(pos[0], pos[1], pos[2]);
        window.controls.target.set(target[0], target[1], target[2]);
        window.controls.update();
        window.camera.updateMatrixWorld(true);
        window.renderer.render(window.scene, window.camera);
    }
    function _orbit(pos, target, deg) {
        var dx = pos[0] - target[0], dy = pos[1] - target[1], dz = pos[2] - target[2];
        var a = deg * Math.PI / 180, c = Math.cos(a), s = Math.sin(a);
        return [target[0] + dx * c - dz * s, target[1] + dy, target[2] + dx * s + dz * c];
    }

    // Screenshot 1: front — whole corner or whole group when there is one
    var imageFront;
    if (window.camera && window.controls && window.renderer && window.scene) {
        if (cornerShots) _shot(cornerShots.front.pos, cornerShots.front.target);
        else if (frame) _shot(frame.pos, frame.target);
        else {
            var targetCenterY = cabinetH / 2;
            var distFront = cabinetH * 2.5;
            _shot([0, targetCenterY, distFront], [0, targetCenterY, 0]);
        }
    }
    await new Promise(function(r) { setTimeout(r, 100); });
    try { imageFront = window.renderer.domElement.toDataURL('image/jpeg', 0.85); }
    catch(e) { _showStatus('error', 'שגיאה בצילום חזית'); _setRenderButtonsDisabled(false); await _updateQuota(); return; }

    // Screenshot 2: 3D angle left (-291, 185, 511)
    _showStatus('loading', '<i class="fa-solid fa-spinner fa-spin"></i> מצלם זווית שמאל...');
    var image3dLeft;
    try {
        if (window.camera && window.controls && window.renderer && window.scene) {
            if (cornerShots) _shot(cornerShots.left.pos, cornerShots.left.target);
            else if (frame) _shot(_orbit(frame.pos, frame.target, 16), frame.target);
            else _shot([-291, 185, 511], [0, cabinetH / 2, 0]);
        }
        await new Promise(function(r) { setTimeout(r, 100); });
        image3dLeft = window.renderer.domElement.toDataURL('image/jpeg', 0.85);
    } catch(e) { image3dLeft = imageFront; }

    // Screenshot 3: 3D angle right (344, 178, 368)
    _showStatus('loading', '<i class="fa-solid fa-spinner fa-spin"></i> מצלם זווית ימין...');
    var image3dRight;
    try {
        if (window.camera && window.controls && window.renderer && window.scene) {
            if (cornerShots) _shot(cornerShots.right.pos, cornerShots.right.target);
            else if (frame) _shot(_orbit(frame.pos, frame.target, -16), frame.target);
            else _shot([344, 178, 368], [0, cabinetH / 2, 0]);
        }
        await new Promise(function(r) { setTimeout(r, 100); });
        image3dRight = window.renderer.domElement.toDataURL('image/jpeg', 0.85);
    } catch(e) { image3dRight = imageFront; }

    // Restore original camera
    if (_savedPos && window.camera && window.controls) {
        window.camera.position.copy(_savedPos);
        window.controls.target.copy(_savedTarget);
        window.controls.update();
        window.renderer.render(window.scene, window.camera);
    }

    var image3d = image3dLeft; // keep backward compat

    _hideStatus();
    _setRenderButtonsDisabled(false);
    await _updateQuota();

    _openPromptDialog(imageFront, image3dLeft, image3dRight, _getDominantColor(), _getCabinetSpec(), tier);
};

function _aiDialogSubmitBtnHtml(isPro) {
    var bg = isPro ? 'linear-gradient(135deg,#f59e0b,#d97706)' : 'linear-gradient(135deg,#a855f7,#7c3aed)';
    var icon = isPro ? 'fa-crown' : 'fa-sparkles';
    var label = isPro ? 'צור הדמיה PRO' : 'צור הדמיה';
    return '<button onclick="window._submitRender()" style="padding:10px 24px;border-radius:9px;border:none;background:' + bg + ';color:white;font-size:0.88rem;font-weight:700;font-family:inherit;cursor:pointer;display:flex;align-items:center;gap:8px;"><i class="fa-solid ' + icon + '"></i> ' + label + '</button>';
}

// ── Prompt dialog ─────────────────────────────────────────────────────────────
var _extraImages = []; // extra user-uploaded images

function _openPromptDialog(imageFront, image3dLeft, image3dRight, hexColor, cabinetSpec, renderTier) {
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
                '<div style="font-size:0.8rem;font-weight:700;color:#64748b;margin-bottom:8px;">תמונות ייחוס <span style="font-weight:400;color:#94a3b8;">(ניתן לגרור/להוסיף נוספות)</span></div>' +
                '<div id="ai-prompt-images" style="display:flex;gap:8px;flex-wrap:wrap;align-items:flex-start;">' +
                    '<div style="position:relative;">' +
                        '<img src="'+imageFront+'" style="width:120px;height:90px;object-fit:cover;border-radius:8px;border:2px solid #e2e8f0;">' +
                        '<span style="position:absolute;bottom:4px;right:4px;background:rgba(0,0,0,0.55);color:white;font-size:0.65rem;padding:2px 6px;border-radius:4px;">חזית</span>' +
                    '</div>' +
                    '<div style="position:relative;">' +
                        '<img src="'+image3dLeft+'" style="width:120px;height:90px;object-fit:cover;border-radius:8px;border:2px solid #e2e8f0;">' +
                        '<span style="position:absolute;bottom:4px;right:4px;background:rgba(0,0,0,0.55);color:white;font-size:0.65rem;padding:2px 6px;border-radius:4px;">זווית שמאל</span>' +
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

function _aiRoomContext(presetId, scene, spec) {
    scene = scene || _aiDefaultScene(presetId);
    spec = spec || {};
    var shell = ' הקירות, הרצפה, התקרה והפתחים נשארים כמו בתמונות הייחוס.';
    var back = ' אל תוסיף רהיט שאינו בתמונות הייחוס.';
    if (scene === 'bathroom') return 'מיקום: חדר אמבטיה נקי. כיור ומראה רק אם הם חלק מהארון או מהייחוס.' + shell + back;
    if (scene === 'entrance') return 'מיקום: כניסה לבית / מבואה. דלת הכניסה רק אם היא נראית בייחוס.' + shell + back;
    if (scene === 'kitchen' || presetId === 'kitchen') {
        return 'מיקום: מטבח ביתי. זו שורת ארונות מטבח, לא ארון בגדים ולא חדר שינה. אין מיטה ואין חדר הלבשה.' + shell + back;
    }
    if (scene === 'kids') return 'מיקום: חדר ילדים. בלי צעצועים על הארון או בתוכו.' + shell + back;
    if (scene === 'tvwall') {
        if (spec.hasTvCell) return 'מיקום: סלון. הטלוויזיה שכבר בארון נשארת במקומה ובגודל שלה, מסך כבוי. בלי טלוויזיה נוספת.' + shell + back;
        return 'מיקום: סלון, קיר טלוויזיה. רק בשטח שכבר פתוח בייחוס — טלוויזיה שטוחה על הקיר, מסך כבוי, בגודל הפתח, בלי להזיז או להסיר אף חלק של הארון. אם אין שטח פתוח, אל תוסיף טלוויזיה.' + shell + back;
    }
    if (presetId === 'sliding' || presetId === 'walkin') return 'מיקום: חדר הלבשה / חדר שינה, ארון בגדים מובנה לאורך הקיר.' + shell + back;
    if (presetId === 'corner-left' || presetId === 'corner-right' || presetId === 'corner-unit') return 'מיקום: פינת חדר. הארון יושב בפינה כמו בייחוס.' + shell + back;
    if (presetId === 'writing-desk') return 'מיקום: פינת עבודה. השולחן הוא הרהיט הראשי.' + shell + back;
    if (presetId === 'floating-shelf') return 'מיקום: קיר נקי. המדף הצף הוא הנושא. בלי ארון שלא בייחוס.' + shell + back;
    return 'מיקום: חדר שינה, הארון צמוד לקיר האחורי.' + shell + back;
}

window._aiSelectScene = function(scene) {
    var dlg = document.getElementById('ai-prompt-dialog');
    if (!dlg || dlg._scene === scene) return;
    var spec = dlg._cabinetSpec || {};
    var presetId = spec.presetId;
    var ta = document.getElementById('ai-prompt-text');
    var oldLine = _aiRoomContext(presetId, dlg._scene, spec);
    var newLine = _aiRoomContext(presetId, scene, spec);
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

var _AI_NO_CLOSURE = 'ללא סגירה לתקרה וללא פסי סגירה בצדדים: אל תוסיף לוח, "כובע" או מסגרת מעל הארון או לצדיו. גובה הארון מסתיים בקו העליון של הגוף.';

/** Side strips and ceiling filler actually drawn for this design. */
function _aiClosureLineFromState() {
    try {
        if (typeof state === 'undefined') return _AI_NO_CLOSURE;
        var preset = state.presetId || 'linear';
        var isLS = preset === 'linear' || preset === 'sliding';
        var rw = isLS ? (window._roomWall || state.roomWall || 'center') : 'center';
        var autoOn = typeof window._autoClosuresActive === 'function' && window._autoClosuresActive();
        var opts = typeof window._orderOpts === 'function' ? window._orderOpts(state.wings) : null;
        if (autoOn) {
            var ceil = opts && opts.closureCeiling !== 'no';
            return 'סגירות לקיר: פס אנכי דק בגוון הגוף בכל צד שצמוד לקיר, בדיוק כמו בייחוס. ' +
                (ceil
                    ? 'יש גם לוח אנכי מקו העליון של הארון עד תקרת החדר, באותו גוון.'
                    : 'בלי סגירה לתקרה: אל תוסיף לוח מעל הארון.');
        }
        if (isLS && rw !== 'center' && window._closureEnabled !== false) {
            var sides = [];
            if (rw === 'left' || rw === 'both') sides.push('שמאל');
            if (rw === 'right' || rw === 'both') sides.push('ימין');
            return 'פסי סגירה דקים בגוון הגוף בצד ' + sides.join(' ו') +
                ', ולוח תקרה דק מעל הארון עד התקרה. העתק את הרוחב מהייחוס. אל תוסיף פס בצד שאין בו.';
        }
    } catch (e) { /* fall through */ }
    return _AI_NO_CLOSURE;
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

    var grouped = spec.groupLines && spec.groupLines.length;
    var subjectNoun = grouped ? 'כל קבוצת הארונות' : (isKitchen ? 'אותה שורת ארונות מטבח' : 'אותו ארון');
    L.push(single
        ? 'תמונת הייחוס המצורפת היא מודל תלת-ממד של ' + subjectNoun + ' מתוכנת התכנון.'
        : 'תמונות הייחוס המצורפות הן מודל תלת-ממד של ' + subjectNoun + ' מתוכנת התכנון: ' +
          (hasRight ? '(1) חזית, (2) זווית משמאל, (3) זווית מימין.' : '(1) חזית, (2) זווית תלת-ממד.') +
          ' תמונת החזית קובעת את החלוקה והפרופורציות; הזוויות מראות עומק, פינות וארונות סמוכים, וכולן צולמו מול החזיתות ולא מאחורי אגף פינתי. אם יש סתירה — החזית קובעת.');
    var twoViews = spec.presetId !== 'floating-shelf';
    L.push('');
    L.push(twoViews
        ? 'משימה: תמונה פוטוריאליסטית אחת, מחולקת לשני פאנלים שווים זה לצד זה, של ' + subjectNoun + '. הפאנל הימני: חוץ, דלתות סגורות, כמו בייחוס. הפאנל השמאלי: פנים, אותן דלתות פתוחות על הציר ורואים את הפנים האמיתי. שני הפאנלים מראים את אותה צורה: אם זה L, U או כמה ארונות — כך בשניהם, בלי ליישר לפינה חסרה ובלי להשמיט ארון. רווח דק בין הפאנלים. בלי כיתוב, בלי מסגרת ובלי קו מפריד עבה. זה לא עיצוב מחדש.'
        : 'משימה: צילום פוטוריאליסטי אחד של ' + subjectNoun + ' בדיוק, מותקן בחדר אמיתי. זה לא עיצוב מחדש.');

    L.push('');
    L.push(grouped ? 'הקבוצה והמבנה:' : (isKitchen ? 'מבנה יחידת המטבח:' : 'מבנה הארון:'));
    (spec.groupLines || []).forEach(line);
    line(spec.typeLine);
    line(spec.shapeLine);
    line(spec.frontLine);
    if (spec.presetId === 'floating-shelf') {
        line('מדף צף: אורך ' + (spec.widthCm || '?') + ' ס"מ, עומק ' + (spec.depthCm || '?') + ' ס"מ' +
            (spec.shelfMm ? ', עובי ' + spec.shelfMm + ' מ"מ' : '') + '. בלי דלתות, מגירות או גוף ארון.');
    } else {
        var dims = [
            spec.widthCm && ('רוחב ' + spec.widthCm),
            spec.heightCm && ('גובה ' + spec.heightCm),
            spec.depthCm && ('עומק ' + spec.depthCm)
        ].filter(Boolean).join(' × ');
        if (dims) line('מידות חיצוניות (ס"מ): ' + dims + '.');
    }
    (spec.wingDimLines || []).forEach(line);
    if (isKitchen) {
        line('ארונות תחתונים בגובה העבודה שבתכנון (כולל צוקל), לא ארון גבוה. ארונות עליונים רק אם הם מפורטים למטה.');
        line(_aiKitchenCountertopNote());
    }
    if (spec.frontsLayout && spec.frontsLayout.length > 1) {
        line('הארון מחולק לאגפים. מספר העמודות ורוחבן מפורטים למטה — אל תאחד אגפים.');
    } else if (spec.columns) {
        line(spec.columns + ' עמודות אנכיות, ברוחבים שמפורטים למטה.');
    }
    line(spec.plinthText ? spec.plinthText + '.' : null);
    line(spec.sideDeskLine);
    (spec.featureLines || []).forEach(line);
    line(spec.closureLine || _AI_NO_CLOSURE);

    L.push('');
    L.push('חזיתות — חלוקה מדויקת (משמאל לימין כפי שרואים את הארון מלפנים):');
    if (spec.numSlidingDoors) {
        line('ארון הזזה: בדיוק ' + spec.numSlidingDoors + ' דלתות הזזה על מסילה עליונה ותחתונה, ללא צירים וללא ידיות בולטות.');
        line(spec.slidingProfile ? 'פרופיל אלומיניום בגוון ' + spec.slidingProfile + '.' : null);
        (spec.slidingDoorLines || []).forEach(line);
        (spec.slidingNotes || []).forEach(line);
    } else if (spec.frontsLayout && spec.frontsLayout.length) {
        spec.frontsLayout.forEach(function(w) {
            if (w.title) L.push(w.title + ':');
            w.columns.forEach(function(c) { line(c); });
        });
    }
    if (!spec.numSlidingDoors) {
        var totals = [];
        if (spec.doorCount != null) totals.push(spec.doorCount === 0 ? 'ללא דלתות' : (spec.doorCount === 1 ? 'בדיוק כנף דלת אחת' : 'בדיוק ' + spec.doorCount + ' כנפי דלת'));
        if (spec.extDrawerCount) totals.push(spec.extDrawerCount === 1 ? 'מגירה חיצונית אחת' : spec.extDrawerCount + ' מגירות חיצוניות');
        if (spec.shoeDrawerCount) totals.push(spec.shoeDrawerCount === 1 ? 'מגירת נעליים אחת' : spec.shoeDrawerCount + ' מגירות נעליים');
        if (spec.frontOpenCells) totals.push(spec.frontOpenCells === 1 ? 'תא פתוח אחד' : spec.frontOpenCells + ' תאים פתוחים');
        if (totals.length) line('סה"כ בחזית: ' + totals.join(', ') + '. אל תוסיף ואל תחסיר אף דלת, מגירה או תא.');
        var styleKeys = Object.keys(spec.doorStyles || {});
        if (styleKeys.length === 1) line('סוג כל הדלתות: ' + (_AI_DOOR_STYLE_HE[styleKeys[0]] || _AI_DOOR_STYLE_HE.solid) + '.');
        if (spec.mainHandle) line('ידיות (אלא אם צוין אחרת בעמודה): ' + spec.mainHandle + '. באותו צד ובאותו גובה כמו בייחוס.');
    }
    if (!(spec.frontsLayout && spec.frontsLayout.length)) {
        line(spec.hasShoeDrawers ? 'מגירות נעליים: מדפים נשלפים ללא חזית, עם גדר מוטות מתכת נמוכה סביב המשטח.' : null);
        var openNote = _aiOpenCellsNote(spec);
        if (openNote) L.push(openNote);
    }

    L.push('');
    L.push('גוונים וחומרים (העתק את הגוון והטקסטורה בדיוק מהתמונות):');
    var bodyKey = spec.materialBody || spec.materialExternal;
    line(spec.colorBodyLabel ? 'גוף הארון: ' + spec.colorBodyLabel + (hexColor ? ' (~' + hexColor + ')' : '') + '.'
        : (bodyKey && _AI_MATERIAL_HE[bodyKey] ? 'גוף הארון: ' + _AI_MATERIAL_HE[bodyKey] + '.' : null));
    line(spec.colorFrontsLabel ? 'חזיתות (דלתות ומגירות): ' + spec.colorFrontsLabel + '.' : null);
    line(spec.colorInternalLabel && spec.showInternal ? 'פנים התאים הגלויים: ' + spec.colorInternalLabel + '.' : null);
    (spec.materialExtraLines || []).forEach(line);
    line('גימור מלמין/עץ אמיתי עם טקסטורה עדינה — לא פלסטיק מבריק ולא משטח שטוח של רינדור.');

    if (spec.roomLines && spec.roomLines.length) {
        L.push('');
        L.push('החדר (רק מה שקיים בתכנון):');
        spec.roomLines.forEach(line);
    }

    L.push('');
    L.push('כללי דיוק — חובה:');
    line('מספר העמודות, הדלתות, המגירות, הכוורות והתאים הפתוחים, וסדרם משמאל לימין — זהים לתמונת החזית.');
    line('כל דלת נשארת בסוג שלה (חלקה / מסגרת / זכוכית / מראה) ובכיוון הציר שלה. ידיות רק היכן שמצוין, ובסוג ובגוון שמצוין; בחזית טאצ\' — אין ידית כלל.');
    if (spec.presetId === 'floating-shelf') {
        line('כל הדלתות והמגירות סגורות. אל תוסיף דלתות לתאים פתוחים ואל תסגור תאים פתוחים.');
        line('פנים (מדפים, מוט תלייה, סורבטו, מגירות פנימיות, כוורת, לד, מוצרי חשמל) רק היכן שכתוב למעלה או שנראה בייחוס.');
    } else {
        line('פאנל ימין (חוץ): כל הדלתות והמגירות סגורות. אל תוסיף דלת לתא פתוח ואל תסגור תא פתוח. מאחורי דלת אטומה לא רואים את הפנים.');
        line('פאנל שמאל (פנים): אותו ארון ואותה חלוקה. הדלתות פתוחות על הציר לכיוון שנכתב, בלי לשנות את מספרן. רואים מדפים, מוטות, סורבטו, מגירות פנימיות, כוורת, לד ומוצרי חשמל רק לפי מה שכתוב למעלה. מגירות חיצוניות נשארות סגורות.');
        if (spec.colorInternalLabel) line('בפאנל הפנים הדפנות והמדפים בגוון ' + spec.colorInternalLabel + '.');
    }
    line('על מוט תלייה ועל סורבטו תלויים בגדים אמיתיים על קולבים (חולצות, מכנסיים, שמלות), בלי הדפס, בלי לוגו ובלי טקסט על הבד.');
    line('בכוורת, בכוורת צד ובמדפים גלויים: מעט נוי בלבד, פריט או שניים בכל תא (ספר בלי כריכה קריאה, קופסה חלקה, כלי קטן או צמח קטן). התא נשאר בעיקר ריק, והנוי לא מסתיר את המדפים. במגירות סגורות ובמגירות נעליים אין נוי.');
    line(grouped
        ? 'כל ארון בקבוצה נשאר, במקומו ובסיבוב שלו. אל תמזג ארונות, אל תיישר פינה לקו ישר, ואל תוסיף רהיט, חלון, דלת, נישה או עמוד שאינם בייחוס.'
        : (spec.shapeLine
            ? 'שמור על צורת הפינה (L או U) כמו בייחוס. אל תיישר אותה לארון ישר, ואל תוסיף רהיט, חלון, דלת, נישה או עמוד שאינם בייחוס.'
            : 'אל תוסיף רהיט, חלון, דלת, נישה או עמוד שאינם בייחוס, ואל תשנה את מיקום הארון בחדר.'));
    line('ללא טקסט, מידות, לוגו, אייקונים או סימני מים בתמונה.');

    L.push('');
    L.push('סביבה וצילום:');
    line(_aiRoomContext(spec.presetId, opts.scene, spec));
    var light = spec.hasRoomWindow
        ? 'אור יום רך מהחלונות שכבר בחדר, צללים טבעיים. ללא פלאש וללא חלון נוסף.'
        : 'תאורה רכה ומפוזרת כמו אור יום, בלי לצייר חלון. צללים טבעיים, ללא פלאש.';
    if (isKitchen) {
        line(subject + ' צמודה לקיר ואף רהיט או חפץ לא מסתיר אותה. בכל פאנל כל השורה בפריים — מהרצפה ועד מעל משטח העבודה.');
        line('אל תצייר מיטה, כסא משרדי, ארון בגדים גבוה או חדר שינה.');
        line(light);
        line('פאנל החוץ: מצלמה בגובה מותניים/חזה, זווית 3/4 קדמית קלה. פאנל הפנים: מבט חזיתי מעט קרוב יותר אל הארונות הפתוחים. עדשה בתחושת 35mm, קווים אנכיים ישרים.');
    } else if (spec.presetId === 'floating-shelf') {
        line('המדף כולו בפריים, צמוד לקיר, בלי ארון סביבו.');
        line(light);
        line('מצלמה בגובה המדף, זווית 3/4 קדמית קלה, עדשה בתחושת 35mm.');
    } else {
        line(grouped
            ? 'בשני הפאנלים אותו חדר ואותה תאורה. כל הקבוצה בפריים, כל ארון במקומו, ואף חפץ לא מסתיר אותה.'
            : (spec.shapeLine
                ? 'בשני הפאנלים אותו חדר ואותה תאורה. כל הפינה בפריים, כולל האגף שנמשך לעומק, מהרצפה עד מעל הקצה העליון.'
                : 'בשני הפאנלים אותו חדר ואותה תאורה. הארון צמוד לקיר, מלא בפריים מהרצפה עד מעל הקצה העליון, ואף רהיט לא מסתיר אותו.'));
        line(light);
        line('פאנל החוץ: מצלמה בגובה עיניים, זווית 3/4 קדמית קלה. פאנל הפנים: מבט חזיתי מעט קרוב יותר אל תוך הארון הפתוח. עדשה בתחושת 35mm, קווים אנכיים ישרים.');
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

var _AI_GLASS_STYLES = { glass_melamine: 1, glass_black: 1, glass_gold: 1 };
var _AI_APPLIANCE_HE = {
    washer: 'מכונת כביסה', dryer: 'מייבש כביסה', robotvac: 'שואב רובוטי עם תחנת עגינה',
    sink: 'כיור', dishwasher: 'מדיח כלים', oven: 'תנור', fridge: 'מקרר'
};

function _aiTypePhrase(type, comp) {
    var n = (comp && comp.count) || 1;
    if (type === 'hanging' || type === 'cross_hanging') return 'מוט תלייה אופקי עם בגדים תלויים על קולבים';
    if (type === 'sorbet') return 'מתלה סורבטו נשלף מלמעלה, עם בגדים תלויים עליו';
    if (type === 'internal_drawers') return (n === 1 ? 'מגירה פנימית אחת בלי חזית' : n + ' מגירות פנימיות בלי חזית');
    if (type === 'external_drawers') return (n === 1 ? 'מגירה חיצונית אחת' : n + ' מגירות חיצוניות');
    if (type === 'shoe_drawers') return (n === 1 ? 'מגירת נעליים אחת' : n + ' מגירות נעליים') + ': מדף נשלף עם גדר מוטות מתכת, בלי חזית אטומה';
    if (type === 'open_cell' || type === 'honeycomb') return 'כוורת פתוחה עם מעט נוי (ספר, קופסה חלקה או כלי קטן), בלי למלא את התא';
    if (type === 'side_open_cell') return 'כוורת פתוחה גם מהצד (בלי דופן), עם מעט נוי, בלי למלא את התא';
    if (type === 'empty' || !type) return 'מדפים (העתק את המספר והמרווחים מהייחוס), עם פריט נוי אחד או שניים על חלק מהמדפים';
    return null;
}

/** Visible contents of one cell. Hidden behind a solid door unless reveal is true. */
function _aiInteriorPhrase(comp, reveal) {
    if (!comp) return '';
    var robot = Array.isArray(comp.appliances) && comp.appliances.indexOf('robotvac') >= 0;
    if (!reveal) return robot ? 'פתח יציאה נמוך בתחתית הדלת לשואב רובוטי, תחנה בפנים כמו בייחוס' : '';
    var bits = [];
    if (comp.partition && Array.isArray(comp.subCells) && comp.subCells.length) {
        bits.push('מחיצה אנכית — ' + comp.subCells.map(function(sub, i) {
            var types = (sub && Array.isArray(sub.zonesType) && sub.zonesType.length) ? sub.zonesType : [sub && sub.type];
            var labels = types.map(function(t) { return _aiTypePhrase(t, sub); }).filter(Boolean);
            return 'טור ' + (i + 1) + ': ' + (labels.join(' / ') || 'ריק');
        }).join(' | '));
        if (Array.isArray(comp.zoneDoorGroups) && comp.zoneDoorGroups.some(function(g) { return g && g.type && g.type !== 'empty'; })) {
            bits.push('לחלק מהטורים יש דלת משלהם — העתק סוג ומיקום מהייחוס');
        }
    } else {
        var main = _aiTypePhrase(comp.type, comp);
        if (main) bits.push(main);
    }
    if (Array.isArray(comp.appliances)) {
        comp.appliances.forEach(function(a) { if (_AI_APPLIANCE_HE[a]) bits.push(_AI_APPLIANCE_HE[a]); });
    }
    if (comp.tv && comp.tv.inch) bits.push('טלוויזיה ' + comp.tv.inch + ' אינץ׳, מסך כבוי' + (comp.tv.floating ? ', תלויה' : ', בתוך התא'));
    return bits.join('; ');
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
    if (_AI_GLASS_STYLES[style]) {
        parts.push('גוון זכוכית: ' + ((wing && wing.glassTint === 'smoked') ? 'אנטי סאן (כהה)' : 'שקופה'));
    }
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
            var deskN = col.hasDrawers ? (col.deskDrawerCount != null ? col.deskDrawerCount : ((col.width || 0) <= 80 ? 1 : 2)) : 0;
            push('עמדת שולחן משולבת: משטח בגובה ' + Math.round(col.deskHeight || 75) + ' ס"מ, חלל פתוח לרגליים' +
                (deskN ? ', ' + deskN + ' מגירות מתחת למשטח' : ', בלי מגירות מתחת למשטח') +
                (col.deskHoneycomb ? ', כוורת פתוחה מעל החלל עם מעט נוי' : '') +
                (col.deskMirror ? ', מראה על הגב מעל המשטח' : ''));
        }
        var comps = col.compartments || [];
        var doors = hasDoors ? (col.doors || []).filter(Boolean) : [];
        for (var r = comps.length - 1; r >= 0; r--) {
            var comp = comps[r];
            var door = doors.find(function(d) { return r >= d.startRow && r <= d.endRow; });
            if (door) {
                if (r !== door.endRow) continue;
                var dt = _aiDoorText(door, wing);
                totals.doors += dt.leaves;
                totals.doorStyles[dt.style] = (totals.doorStyles[dt.style] || 0) + dt.leaves;
                var glass = !!_AI_GLASS_STYLES[dt.style];
                var inner = [];
                for (var rr = door.startRow; rr <= door.endRow; rr++) {
                    var seen = _aiInteriorPhrase(comps[rr], true);
                    if (seen && inner.indexOf(seen) < 0) inner.push(seen);
                }
                var span = door.endRow - door.startRow + 1;
                var behind = inner.length ? inner.join('; ') : '';
                push((span === comps.length && comps.length > 1 ? 'לכל גובה העמודה: ' : '') + dt.text +
                    (glass && behind ? '. בפאנל החוץ הדלת סגורה ומבעדה רואים: ' + behind : '. בפאנל החוץ הדלת סגורה') +
                    (behind ? '. בפאנל הפנים הדלת פתוחה על הציר ורואים: ' + behind : '. בפאנל הפנים הדלת פתוחה על הציר'));
                continue;
            }
            if (!comp) continue;
            if (comp.type === 'external_drawers') {
                var n = comp.count || 1;
                totals.drawers += n;
                var hd = _aiHandleText(comp, wing);
                var appl = [];
                if (Array.isArray(comp.appliances)) {
                    comp.appliances.forEach(function(a) { if (_AI_APPLIANCE_HE[a]) appl.push(_AI_APPLIANCE_HE[a]); });
                }
                if (comp.tv && comp.tv.inch) appl.push('טלוויזיה ' + comp.tv.inch + ' אינץ׳, מסך כבוי');
                push((n === 1 ? 'מגירה חיצונית אחת' : n + ' מגירות חיצוניות') + (hd ? ' (ידית: ' + hd + ')' : '') + (appl.length ? '. גם: ' + appl.join(', ') : ''));
            } else {
                if (comp.type === 'open_cell' || comp.type === 'side_open_cell') totals.openCells++;
                if (comp.type === 'shoe_drawers') totals.shoe = (totals.shoe || 0) + (comp.count || 1);
                var phrase = _aiInteriorPhrase(comp, true);
                if (phrase) push((comp.type === 'open_cell' || comp.type === 'side_open_cell' ? 'בלי דלת: ' : 'בלי דלת, גלוי: ') + phrase);
                else if (col.type !== 'desk') push('תא פתוח — העתק את התכולה מהייחוס');
            }
        }
        var led = '';
        if (Array.isArray(col.leds) && col.leds.length) {
            led = '. תאורת לד חמה על שתי הדפנות הפנימיות (' + col.leds.map(function(g) {
                var a = (g.startRow || 0) + 1, b = (g.endRow != null ? g.endRow : g.startRow) + 1;
                return a === b ? 'תא ' + a + ' מלמטה' : 'תאים ' + a + '–' + b + ' מלמטה';
            }).join(', ') + '). נראית רק בתא פתוח או מבעד לזכוכית';
        }
        return 'עמודה ' + (ci + 1) + ' (רוחב ' + Math.round(col.width || 0) + ' ס"מ): ' + (segs.length ? (segs.length > 1 ? 'מלמעלה למטה — ' : '') + segs.map(function(s) {
            return s.n > 1 ? s.n + ' × [' + s.t + '] זה מעל זה' : s.t;
        }).join('; מתחת: ') : 'ללא חזיתות') + led;
    });
}

/** Frame a corner or a shared-space group so the reference shots include every wing and cabinet. */
function _aiFramePose() {
    try {
        if (typeof state === 'undefined') return null;
        var info = (typeof window._getSpacePairInfo === 'function') ? window._getSpacePairInfo() : null;
        if (info && info.count >= 2 && typeof window._computeSpacePairCaptureView === 'function') {
            var view = window._computeSpacePairCaptureView(info);
            if (view && view.camPos && view.camTarget) return { pos: view.camPos.slice(), target: view.camTarget.slice() };
        }
    } catch (e) {}
    return null;
}

/** Three cameras that stay in front of an L or U. A side shot must not sit behind the return wing. */
function _aiCornerShots() {
    try {
        if (typeof state === 'undefined' || !state.wings) return null;
        var info = (typeof window._getSpacePairInfo === 'function') ? window._getSpacePairInfo() : null;
        if (info && info.count >= 2) return null;
        var preset = state.presetId || '';
        var wings = state.wings;
        var hasL = wings.left && wings.left.columns && wings.left.columns.length;
        var hasR = wings.right && wings.right.columns && wings.right.columns.length;
        var walk = preset === 'walkin' || (hasL && hasR);
        var cornerL = !walk && (preset === 'corner-left' || (hasL && !hasR));
        var cornerR = !walk && (preset === 'corner-right' || (hasR && !hasL));
        if (!walk && !cornerL && !cornerR) return null;

        var h = state.globalHeight || (wings.center && wings.center.globalHeight) || 240;
        var cW = (wings.center && wings.center.width) || state.width || 160;
        var cD = (wings.center && wings.center.depth) || state.depth || 56;
        var extra = (hasL ? (wings.left.width || 100) : 0) + (hasR ? (wings.right.width || 100) : 0);
        var dist = Math.max(h * 2.3, (cW + extra) * 1.2);
        var y = h * 0.85;
        var ty = h * 0.45;
        var tz = -cD * 0.25;
        if (walk) {
            var inset = Math.min(cW * 0.22, 70);
            return {
                front: { pos: [0, y, dist], target: [0, ty, tz] },
                left:  { pos: [-inset, y * 1.05, dist * 0.9], target: [-cW * 0.06, ty, 0] },
                right: { pos: [inset, y * 1.05, dist * 0.9], target: [cW * 0.06, ty, 0] }
            };
        }
        var open = cornerR ? -1 : 1;
        var lookX = -open * cW * 0.12;
        var mild = Math.min(cW * 0.28, 55);
        return {
            front: { pos: [lookX, y, dist], target: [lookX, ty, tz] },
            left: cornerR
                ? { pos: [-dist * 0.42, y * 1.08, dist * 0.72], target: [cW * 0.12, ty, 0] }
                : { pos: [-mild, y, dist * 0.92], target: [-cW * 0.1, ty, tz] },
            right: cornerR
                ? { pos: [mild, y, dist * 0.92], target: [cW * 0.12, ty, tz] }
                : { pos: [dist * 0.42, y * 1.08, dist * 0.72], target: [-cW * 0.12, ty, 0] }
        };
    } catch (e2) { return null; }
}

function _aiGroupLines() {
    try {
        var info = (typeof window._getSpacePairInfo === 'function') ? window._getSpacePairInfo() : null;
        if (!info || info.count < 2 || !state.orderCart) return [];
        var parts = info.members.map(function(m) {
            var item = state.orderCart[m.index];
            var rs = (item && item.rawState) || {};
            var c = (rs.wings && rs.wings.center) || {};
            var fp = (typeof window._spaceCabinetFootprint === 'function') ? window._spaceCabinetFootprint(m.slot) : null;
            var off = (typeof window._spaceOffsetForSlot === 'function') ? (window._spaceOffsetForSlot(m.slot) || {}) : {};
            return {
                active: m.index === info.activeIndex,
                preset: rs.presetId || 'linear',
                w: Math.round((fp && fp.w) || c.width || 0),
                d: Math.round((fp && fp.d) || c.depth || 0),
                h: Math.round((fp && fp.h) || c.globalHeight || 0),
                rot: ((off.rot || 0) % 360 + 360) % 360,
                cx: (off.x || 0) + ((fp && fp.cx) || 0)
            };
        });
        parts.sort(function(a, b) { return a.cx - b.cx; });
        var face = {
            0: 'החזית פונה קדימה',
            90: 'מסובב 90°, החזית פונה ימינה',
            180: 'מסובב 180°, החזית פונה אחורה',
            270: 'מסובב 270°, החזית פונה שמאלה'
        };
        var lines = ['קבוצה של ' + parts.length + ' ארונות באותו חלל. כולם חלק מהתכנון. אל תמזג אותם לארון אחד, אל תיישר פינה לקו ישר, ואל תסיר אף ארון. שמור על הסדר, הרווחים והסיבוב כמו בייחוס.'];
        parts.forEach(function(p, i) {
            var where = i === 0 ? 'השמאלי בקבוצה' : ('מימין לקודם, כ-' + Math.round(p.cx - parts[0].cx) + ' ס"מ ימינה מהשמאלי');
            lines.push((i + 1) + '. ' + (_AI_PRESET_HE[p.preset] || 'ארון') + (p.active ? ' — זה הארון שמפורט למטה' : '') +
                ': ' + p.w + '×' + p.h + '×' + p.d + ' ס"מ (רוחב×גובה×עומק), ' + where + ', ' +
                (face[p.rot] || ('סיבוב ' + p.rot + '°')) + '.');
        });
        return lines;
    } catch (e2) { return []; }
}

function _aiShapeLine() {
    var preset = (typeof state !== 'undefined' && state.presetId) || '';
    var wings = (state && state.wings) || {};
    var left = wings.left, right = wings.right;
    var hasL = left && left.columns && left.columns.length;
    var hasR = right && right.columns && right.columns.length;
    var fc = '';
    ['left', 'right'].forEach(function(s) {
        var w = wings[s];
        if (w && w.wingPosition === 'full_corner' && w.fullCorner) {
            fc += ' כולל בלוק פינה מלא בצלע ' + Math.round(w.fullCorner.size || 100) + ' ס"מ בצד ' + (s === 'left' ? 'שמאל' : 'ימין') + '.';
        }
    });
    if (preset === 'walkin' || (hasL && hasR)) {
        return 'צורה: U. הגוף המרכזי על הקיר האחורי, אגף שמאל לאורך הקיר השמאלי ואגף ימין לאורך הקיר הימני, שניהם ממשיכים לעומק. אל תיישר את זה לקו אחד.' + fc;
    }
    if (preset === 'corner-left' || (hasL && !hasR && preset !== 'corner-right')) {
        return 'צורה: L. הגוף המרכזי על הקיר האחורי. האגף השמאלי פונה לקיר השמאלי וממשיך לעומק החדר. אל תעביר אותו לימין ואל תיישר את הפינה.' + fc;
    }
    if (preset === 'corner-right' || hasR) {
        return 'צורה: L. הגוף המרכזי על הקיר האחורי. האגף הימני פונה לקיר הימני וממשיך לעומק החדר. אל תעביר אותו לשמאל ואל תיישר את הפינה.' + fc;
    }
    if (preset === 'corner-unit') {
        return 'יחידת פינה קטנה. השאר אותה בפינה שבייחוס, צמודה לארון שלידה אם יש, בלי להפוך אותה לארון קיר ישר.';
    }
    return fc || null;
}

var _AI_PRESET_HE = {
    linear: 'ארון קיר ישר',
    'corner-left': 'ארון פינתי בצורת L, האגף הניצב בצד שמאל',
    'corner-right': 'ארון פינתי בצורת L, האגף הניצב בצד ימין',
    walkin: 'חדר ארונות בצורת U',
    sliding: 'ארון הזזה',
    bathroom: 'ארון אמבטיה',
    kitchen: 'מטבח — ארונות תחתונים',
    'writing-desk': 'שולחן כתיבה',
    'floating-shelf': 'מדף צף',
    'space-appliance': 'מוצר חשמל עומד',
    'corner-unit': 'יחידת פינה עצמאית'
};

function _aiSpecExtras(center, slidingDoor, colorOf, hasOpenCells) {
    var preset = state.presetId || 'linear';
    var featureLines = [];
    var materialExtraLines = [];
    var fs = (center && center.frontStyle) || state.frontStyle || 'external';
    var face = (center && center.frontFaceStyle) || state.frontFaceStyle || 'solid';
    var frontLine = face === 'profile'
        ? 'כל החזיתות עם מסגרת מלמין (פרופיל) סביב פנל אטום.'
        : (fs === 'internal' ? 'חזיתות פנימיות, שקועות בין הדפנות.' : 'חזיתות חיצוניות שמכסות את שולי הגוף.');

    var ph = Math.round(state.plinthHeight || 0);
    var ps = (center && center.plinthStyle) || state.plinthStyle ||
        (typeof window._inferPlinthStyle === 'function' ? window._inferPlinthStyle(center || state) : 'regular');
    var plinthText = null;
    if (preset !== 'writing-desk' && preset !== 'floating-shelf') {
        if (preset === 'bathroom') {
            plinthText = (center && center.bathroomStyle === 'hanging') ? null
                : 'רגלי ניקל בגובה ' + (ph || 15) + ' ס"מ, בלי צוקל אטום';
        } else if (preset === 'kitchen') {
            plinthText = ph > 0 ? 'צוקל חיצוני דק בגובה ' + ph + ' ס"מ, ורגלי פילוס שחורות מאחוריו' : null;
        } else if (ps === 'legs') {
            plinthText = 'רגלי ניקל (גליל) בגובה ' + (ph || 10) + ' ס"מ עם פלטה מעליהן, בלי צוקל אטום';
        } else if (ps === 'floating') {
            plinthText = 'הארון מורם מהרצפה, בלי צוקל אטום';
        } else if (ps === 'recessed') {
            plinthText = ph > 0 ? 'צוקל נסתר (שקוע פנימה) בגובה ' + ph + ' ס"מ' : null;
        } else if (ph > 0) {
            plinthText = 'צוקל רגיל בקו החזית, בגובה ' + ph + ' ס"מ';
        }
    }

    var sideDeskLine = null;
    if (state.desk && state.desk.side && state.desk.side !== 'none' && preset !== 'writing-desk') {
        var sdSide = { left: 'שמאל', right: 'ימין', both: 'שני הצדדים' }[state.desk.side] || state.desk.side;
        sideDeskLine = 'שולחן צד בצד ' + sdSide + ', רוחב ' + Math.round(state.desk.width || 100) +
            ' ס"מ, גובה משטח ' + Math.round(state.desk.height || 80) + ' ס"מ' +
            (state.desk.hasDrawers === false ? ', בלי מגירות' : ', עם מגירות') + '.';
    }

    if (preset === 'bathroom' && center) {
        var tops = {
            integral: 'כיור אינטגרלי במשטח',
            butcher26: 'משטח בוצ׳ר בעובי 2.6 ס"מ וכיור מונח',
            butcher40: 'משטח בוצ׳ר בעובי 4 ס"מ וכיור מונח',
            corian12: 'משטח קוריאן בעובי 1.2 ס"מ וכיור מונח'
        };
        var grooves = { h_grooves: 'חזיתות עם פסים אופקיים', v_grooves: 'חזיתות עם פסים אנכיים', waves: 'חזיתות עם חריצי גל' };
        var g = grooves[center.doorGrooveStyle];
        featureLines.push((center.bathroomStyle === 'hanging'
            ? 'ארון אמבטיה תלוי, כ-50 ס"מ מעל הרצפה'
            : 'ארון אמבטיה עומד על הרצפה') + '. ' + (tops[center.countertopType] || 'משטח כיור') +
            '. ' + (g || 'חזיתות חלקות') + '.');
    }
    if (preset === 'writing-desk' && center) {
        var wd = center.writingDesk || {};
        featureLines.push('שולחן כתיבה, גובה משטח ' + Math.round(wd.height || state.globalHeight || 75) + ' ס"מ' +
            (wd.hasDrawers === false ? ', בלי מגירות' : ', ' + (wd.drawerCount || 2) + ' מגירות מתחת למשטח') + '.');
    }
    if (preset === 'corner-unit' && center && center.corner) {
        featureLines.push('יחידת פינה עצמאית (' + (center.corner.type === 'desk' ? 'שולחן' : 'מגירות') +
            '). הפתח פונה לחזית כמו בייחוס.');
    }
    if (preset !== 'corner-unit' && center && center.corner && center.corner.side && center.corner.side !== 'none') {
        var cu = center.corner;
        var cuKind = { desk: 'שולחן פינתי', drawers: 'מגירות פינה', shelves: 'מדפי פינה' }[cu.type] || 'יחידת פינה';
        featureLines.push(cuKind + ' בצד ' + (cu.side === 'left' ? 'שמאל' : 'ימין') + ': ' +
            Math.round(cu.width || 60) + '×' + Math.round(cu.height || 90) + ' ס"מ, עומק ' + Math.round(cu.depth || 54) + ' ס"מ.');
    }
    if (center && center.sideCabinet && center.sideCabinet.side && center.sideCabinet.side !== 'none') {
        var sc = center.sideCabinet;
        var scSide = { left: 'שמאל', right: 'ימין', both: 'שמאל וימין' }[sc.side] || sc.side;
        featureLines.push('ארון צד בולט ב' + scSide + ', רוחב כ-' + Math.round(sc.width || sc.widthLeft || 40) + ' ס"מ.');
    }
    ['left', 'right', 'center'].forEach(function(s) {
        var w = state.wings && state.wings[s];
        if (w && w.wingPosition === 'full_corner' && w.fullCorner) {
            featureLines.push((s === 'left' ? 'אגף שמאל' : s === 'right' ? 'אגף ימין' : 'האגף') +
                ' הוא פינה מלאה בצורת L, צלע ' + Math.round(w.fullCorner.size || 100) + ' ס"מ.');
        }
    });
    var upperN = 0;
    ['center', 'left', 'right'].forEach(function(s) {
        var u = state.wings && state.wings['upperUnit_' + s];
        if (u && u.columns && u.columns.length) upperN += u.columns.length;
    });
    if (upperN) featureLines.push('ארונות עליונים: ' + upperN + ' עמודות מעל השיש. העתק גובה, רוחב ודלתות מהייחוס.');
    else if (preset === 'kitchen') featureLines.push('אין ארונות עליונים בתכנון — רק היחידה התחתונה.');

    var opts = typeof window._orderOpts === 'function' ? window._orderOpts(state.wings) : null;
    if (opts && opts.shelfThickness === 28 && preset !== 'floating-shelf') featureLines.push('המדפים בעובי 28 מ"מ.');

    var hasTvCell = false;
    var hasLed = false;
    var scanCols = function(cols) {
        (cols || []).forEach(function(col) {
            if (col && Array.isArray(col.leds) && col.leds.length) hasLed = true;
            (col && col.compartments || []).forEach(function(c) {
                if (c && c.tv && c.tv.inch) hasTvCell = true;
            });
        });
    };
    ['left', 'center', 'right'].forEach(function(s) {
        var w = state.wings && state.wings[s];
        if (w) scanCols(w.columns);
    });
    if (!state.wings && center) scanCols(center.columns);

    var props = [];
    try {
        props = (typeof window._getSpaceProps === 'function') ? (window._getSpaceProps() || []) : (state.spaceProps || []);
    } catch (e) { props = []; }
    if (props.length) {
        featureLines.push('מוצרים עומדים ליד הארון (לא חלק מהגוף): ' + props.map(function(p) {
            var lbl = (typeof window._spaceApplianceLabel === 'function') ? window._spaceApplianceLabel(p.type) : (p.type || 'מוצר');
            return lbl + (p.inch ? ' ' + p.inch + ' אינץ׳' : '');
        }).join(', ') + '. השאר אותם במקום מהייחוס.');
    }

    var wingDimLines = [];
    var wingNames = { left: 'אגף שמאל', center: 'גוף מרכזי', right: 'אגף ימין' };
    var dimSides = ['left', 'center', 'right'].filter(function(s) {
        var w = state.wings && state.wings[s];
        return w && Array.isArray(w.columns) && w.columns.length;
    });
    if (dimSides.length > 1) {
        wingDimLines = dimSides.map(function(s) {
            var w = state.wings[s];
            return wingNames[s] + ': רוחב ' + Math.round(w.width || 0) + ' ס"מ, עומק ' + Math.round(w.depth || 0) +
                ' ס"מ, גובה ' + Math.round(w.globalHeight || 0) + ' ס"מ';
        });
    }

    var bm = { melamine: 'מלמין', sandwich: "סנדוויץ'", mdf: 'MDF' }[(center && center.boardMaterial) || state.boardMaterial];
    if (bm) materialExtraLines.push('חומר הלוח: ' + bm + '.');
    if (hasOpenCells && center && center.materialOpenCell && center.materialOpenCell !== (center.materialBody || state.materialBody)) {
        var oc = colorOf(center.materialOpenCell);
        if (oc) materialExtraLines.push('גוון הכוורת / התאים הפתוחים: ' + oc + '.');
    }
    if (center && center.materialDesk && center.materialDesk !== (center.materialBody || state.materialBody) &&
        (preset === 'writing-desk' || preset === 'corner-unit' || sideDeskLine)) {
        var dk = colorOf(center.materialDesk);
        if (dk) materialExtraLines.push('גוון משטח השולחן: ' + dk + '.');
    }
    ['left', 'right'].forEach(function(s) {
        var w = state.wings && state.wings[s];
        if (!w || !w.materialBody || !center || w.materialBody === center.materialBody) return;
        var lbl = colorOf(w.materialBody);
        if (lbl) materialExtraLines.push('גוף ' + wingNames[s] + ': ' + lbl + '.');
    });

    var slidingProfile = null, slidingDoorLines = [], slidingNotes = [], slidingHasGlass = false;
    if (slidingDoor) {
        var prof = { nickel: 'ניקל', black: 'שחור', white: 'לבן', cream: 'קרם', gold_matte: 'זהב מט' };
        slidingProfile = prof[slidingDoor.profileColor] || slidingDoor.profileColor || 'ניקל';
        var n = slidingDoor.numDoors || 2;
        var panels = slidingDoor.doorPanels || [];
        var colors = slidingDoor.doorColors || [];
        var tints = slidingDoor.doorGlassTints || [];
        var panelHe = { solid: 'פנל אטום', glass: 'זכוכית', mirror: 'מראה', mirror_dark: 'מראה חומה' };
        var anyGlass = false;
        for (var i = 0; i < n; i++) {
            var p = panels[i] || slidingDoor.doorPanelType || 'solid';
            var bit = 'דלת ' + (i + 1) + ': ' + (panelHe[p] || panelHe.solid);
            if (p === 'glass') {
                anyGlass = true;
                slidingHasGlass = true;
                var tk = tints[i] || (center && center.glassTint) || 'clear';
                bit += tk === 'smoked' ? ' אנטי סאן' : ' שקופה';
            } else if (p === 'solid') {
                var ck = colorOf(colors[i] || (center && (center.materialExternal || center.materialBody)));
                if (ck) bit += ' בגוון ' + ck;
            }
            slidingDoorLines.push(bit + '.');
        }
        if (anyGlass) slidingNotes.push('בפאנל החוץ דלת זכוכית מראה את הפנים, ופנל אטום או מראה לא.');
        slidingNotes.push('פאנל החוץ: דלתות ההזזה סגורות. פאנל הפנים: אותן דלתות מוסטות על המסילה כך שרואים את הפנים, בלי להוסיף דלת. על מוט תלייה ועל סורבטו יש בגדים תלויים.');
        if (hasLed) slidingNotes.push('תאורת לד חמה נראית בפאנל הפנים. בפאנל החוץ היא נראית רק מבעד לדלת זכוכית.');
    }

    var roomLines = [];
    var hasRoomWindow = false;
    try {
        var isLS = preset === 'linear' || preset === 'sliding';
        if (isLS) {
            var rw = window._roomWall || state.roomWall || 'center';
            var pos = { left: 'הארון צמוד לקיר השמאלי', right: 'הארון צמוד לקיר הימני', both: 'הארון ממלא את הקיר מקצה לקצה', center: 'הארון במרכז הקיר' };
            if (pos[rw]) roomLines.push(pos[rw] + '.');
        }
        var wall = window._roomWallColor;
        roomLines.push(wall && (wall.name || wall.hex)
            ? 'צבע קירות: ' + (wall.name || wall.hex) + (wall.hex ? ' (' + wall.hex + ')' : '') + '.'
            : 'צבע קירות: הגוון הבהיר שבייחוס. אל תחליף אותו.');
        var fl = typeof window._normRoomFloorStyle === 'function' ? window._normRoomFloorStyle(window._roomFloorStyle) : null;
        if (fl && fl.kind === 'tile') {
            var fin = (window.ROOM_TILE_FINISHES || []).filter(function(t) { return t.id === fl.finish; })[0];
            roomLines.push('ריצוף: גרניט פורצלן ' + (fin ? fin.label : fl.finish) + ', אריח ' + String(fl.size).replace('x', '×') +
                ' ס"מ, ' + (fl.gloss === 'matte' ? 'מט' : 'מבריק') + '.');
        } else if (fl) {
            var tone = (window.ROOM_PARQUET_TONES || []).filter(function(t) { return t.id === fl.tone; })[0];
            roomLines.push('ריצוף: פרקט ' + (tone ? tone.label : 'אלון') + '.');
        }
        var wins = window._roomWindows || [];
        if (wins.length) {
            hasRoomWindow = true;
            roomLines.push((wins.length === 1 ? 'חלון אחד: ' : wins.length + ' חלונות: ') + wins.slice(0, 4).map(function(w) {
                return Math.round(w.width || 120) + '×' + Math.round(w.height || 120) + ' ס"מ, סף ' + Math.round(w.sill != null ? w.sill : 90) + ' ס"מ';
            }).join('; ') + '. אל תוסיף חלון.');
        }
        var feats = window._roomWallFeatures || [];
        var niches = feats.filter(function(f) { return f && f.type === 'niche'; });
        var pillars = feats.filter(function(f) { return f && f.type !== 'niche'; });
        if (niches.length) roomLines.push((niches.length === 1 ? 'נישה אחת בקיר: ' : niches.length + ' נישות בקיר: ') + niches.slice(0, 3).map(function(f) {
            return 'רוחב ' + Math.round(f.width || 80) + ' ס"מ, עומק ' + Math.round(f.depth || 40) + ' ס"מ';
        }).join('; ') + '.');
        if (pillars.length) roomLines.push((pillars.length === 1 ? 'עמוד אחד בולט לתוך החדר: ' : pillars.length + ' עמודים בולטים לתוך החדר: ') + pillars.slice(0, 3).map(function(f) {
            return 'רוחב ' + Math.round(f.width || 40) + ' ס"מ, עומק ' + Math.round(f.depth || 30) + ' ס"מ';
        }).join('; ') + '.');
        var rwCm = window._roomWidth > 0 ? Math.round(window._roomWidth) : 0;
        var rdCm = window._roomDepth > 0 ? Math.round(window._roomDepth) : 0;
        var rhCm = window._roomHeight > 0 ? Math.round(window._roomHeight) : 0;
        if (rwCm || rdCm || rhCm) {
            roomLines.push('מידות חדר שנקבעו (ס"מ): ' +
                [rwCm && ('רוחב ' + rwCm), rdCm && ('עומק ' + rdCm), rhCm && ('גובה ' + rhCm)].filter(Boolean).join(', ') + '.');
        }
    } catch (e2) { /* room globals missing */ }

    var shelfMm = null;
    if (preset === 'floating-shelf') {
        shelfMm = (center && center.floatingShelf && center.floatingShelf.thicknessMm) ||
            (typeof window._fsThicknessMm === 'function' ? window._fsThicknessMm(center) : null);
        if (shelfMm) shelfMm = Math.round(shelfMm);
    }

    return {
        typeLine: 'סוג: ' + (_AI_PRESET_HE[preset] || 'ארון') + '.',
        shapeLine: _aiShapeLine(),
        groupLines: _aiGroupLines(),
        frontLine: preset === 'floating-shelf' || preset === 'writing-desk' ? null : frontLine,
        plinthText: plinthText,
        closureLine: _aiClosureLineFromState(),
        featureLines: featureLines,
        wingDimLines: wingDimLines,
        sideDeskLine: sideDeskLine,
        materialExtraLines: materialExtraLines,
        roomLines: roomLines,
        slidingProfile: slidingProfile,
        slidingDoorLines: slidingDoorLines,
        slidingNotes: slidingNotes,
        slidingHasGlass: slidingHasGlass,
        hasTvCell: hasTvCell,
        hasRoomWindow: hasRoomWindow,
        shelfMm: shelfMm
    };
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

        var frontTotals = { doors: 0, drawers: 0, openCells: 0, shoe: 0, doorStyles: {} };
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
        var extras = _aiSpecExtras(centerWing || wing, slidingDoor, colorOf, hasOpenCells);
        var plinthText = extras.plinthText;

        return {
            presetId:         state.presetId,
            cabinetModel:     state.cabinetModel || null,
            widthCm:          Math.round(state.globalWidth || state.width || 0) || null,
            heightCm:         Math.round(state.globalHeight || 0) || null,
            depthCm:          Math.round(state.globalDepth || state.depth || 58),
            shelfMm:          extras.shelfMm,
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
            hasSideDesk:      !!extras.sideDeskLine,
            hasTvCell:        extras.hasTvCell,
            hasRoomWindow:    extras.hasRoomWindow,
            numSlidingDoors:  slidingDoor ? (slidingDoor.numDoors || 2) : null,
            slidingPanelType: slidingDoor ? (slidingDoor.doorPanelType || 'solid') : null,
            slidingPanels:    slidingDoor ? (slidingDoor.doorPanels || []).slice(0, slidingDoor.numDoors || 2) : null,
            slidingProfile:   extras.slidingProfile,
            slidingDoorLines: extras.slidingDoorLines,
            slidingNotes:     extras.slidingNotes,
            frontsLayout:     frontsLayout,
            doorCount:        frontTotals.doors,
            doorStyles:       frontTotals.doorStyles,
            extDrawerCount:   frontTotals.drawers,
            shoeDrawerCount:  frontTotals.shoe,
            frontOpenCells:   frontTotals.openCells,
            showInternal:     frontTotals.openCells > 0 || extras.slidingHasGlass ||
                ['glass_melamine', 'glass_black', 'glass_gold'].some(function(k) { return frontTotals.doorStyles[k]; }),
            mainHandle:       wing ? _aiHandleText(null, wing) : null,
            colorBodyLabel:   colorOf(state.materialBody),
            colorFrontsLabel: colorOf(state.materialExternal),
            colorInternalLabel: colorOf(state.materialInternal),
            plinthText:       plinthText,
            typeLine:         extras.typeLine,
            shapeLine:        extras.shapeLine,
            groupLines:       extras.groupLines,
            frontLine:        extras.frontLine,
            closureLine:      extras.closureLine,
            featureLines:     extras.featureLines,
            wingDimLines:     extras.wingDimLines,
            sideDeskLine:     extras.sideDeskLine,
            materialExtraLines: extras.materialExtraLines,
            roomLines:        extras.roomLines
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
    `;
    document.head.appendChild(s);
}

// expose for projects page use
window._aiRendersLoaded = true;

})();