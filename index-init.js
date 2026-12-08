// ── Auth guard + project load on startup ──────────────────────────────────────
(function _loadGateHelpers() {
    window._dismissLoadGate = function() {
        var gate = document.getElementById('auth-gate');
        if (gate) gate.remove();
        window._pendingProjectLoad = false;
    };
    window._setLoadGateMessage = function(text) {
        var el = document.getElementById('auth-gate-msg');
        if (el) el.textContent = text;
    };
})();

(async function _authInit() {
    // 1. Require login — redirects to login.html if no session
    var ok = await Auth.requireAuth();
    if (!ok) return; // requireAuth already redirected — gate stays visible

    // 2. Check subscription / trial status — redirect to projects.html if expired
    try {
        var subStatus = await Auth.isSubscriptionActive();
        if (subStatus && !subStatus.active) {
            // Trial expired or subscription inactive — projects.html shows the paywall
            window.location.href = 'projects.html';
            return;
        }
    } catch(e) {
        console.warn('[auth] Could not check subscription status:', e);
        // On error, allow access — don't block the user
    }

    // Kitchen preset is app-admin only — reveal button after session is known
    try {
        if (typeof window._initKitchenAdminGate === 'function') {
            await window._initKitchenAdminGate();
        }
    } catch (e) {
        console.warn('[kitchen] admin gate:', e);
    }

    // Auth passed — show app unless a project is loading from URL
    var projectId = new URLSearchParams(window.location.search).get('project');
    if (projectId) {
        window._setLoadGateMessage('טוען פרויקט...');
    } else {
        window._dismissLoadGate();
    }

    // 2. Load user info and inject into top-bar
    var user = await Auth.getUser();
    if (user) {
        var name = (user.user_metadata && user.user_metadata.full_name)
            ? user.user_metadata.full_name
            : user.email;
        var initials = name.trim().split(/\s+/).slice(0,2).map(function(w){return w[0];}).join('').toUpperCase();

        var toolbar = document.getElementById('left-sidebar-toolbar');
        if (toolbar) {
            var userBar = document.createElement('div');
            userBar.id = 'user-bar';
            userBar.style.cssText =
                'display:flex;align-items:center;gap:8px;margin-right:auto;';
            userBar.innerHTML =
                '<div style="display:flex;align-items:center;gap:6px;background:rgba(30,58,95,0.07);' +
                'border-radius:20px;padding:4px 10px 4px 7px;font-size:0.78rem;color:var(--text-dark);font-weight:600;">' +
                    '<div style="width:22px;height:22px;background:#f59e0b;border-radius:50%;display:flex;' +
                    'align-items:center;justify-content:center;font-size:0.62rem;font-weight:700;color:#1e3a5f;flex-shrink:0;">' +
                        initials +
                    '</div>' +
                    '<span>' + _escHtml(name) + '</span>' +
                '</div>' +
                '<button onclick="window._confirmLeave(null, function(){ Auth.logout(); })" title="יציאה" style="background:transparent;' +
                'border:1px solid var(--border);color:var(--text-light);border-radius:7px;padding:4px 9px;' +
                'font-size:0.75rem;cursor:pointer;font-family:inherit;display:flex;align-items:center;gap:4px;">' +
                    '<i class="fa-solid fa-right-from-bracket"></i> יציאה' +
                '</button>' +
                '<a href="projects.html" onclick="event.preventDefault();window._confirmLeave(\'projects.html\')" title="הפרויקטים שלי" style="background:transparent;' +
                'border:1px solid var(--border);color:var(--text-light);border-radius:7px;padding:4px 9px;' +
                'font-size:0.75rem;cursor:pointer;font-family:inherit;display:flex;align-items:center;gap:4px;' +
                'text-decoration:none;">' +
                    '<i class="fa-solid fa-folder-open"></i> פרויקטים' +
                '</a>';
            toolbar.appendChild(userBar);
        }
    }

    // 3. Load features first — needed to decide empty carpenter vs market designer defaults
    var _features = await loadFeatures();
    var _planInfo  = window._plan;
    // App-admin flag (private.app_admins) — always allowed for CNC; others need canExportCnc override
    window._isAppAdmin = false;
    try {
        if (window.Auth && typeof Auth.isAppAdmin === 'function') {
            window._isAppAdmin = !!(await Auth.isAppAdmin());
        }
    } catch (eAdmin) { window._isAppAdmin = false; }

    // 3b. Load pricing config from Supabase for this user
    var _sb_init = null;
    if (user) {
        try {
            _sb_init = window._supabase || (window.supabase && window.supabase.createClient
                ? window.supabase.createClient(
                    'https://meqxnsjycvfgfhdepguo.supabase.co',
                    'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6Im1lcXhuc2p5Y3ZmZ2ZoZGVwZ3VvIiwicm9sZSI6ImFub24iLCJpYXQiOjE3NzY3MDA5NDAsImV4cCI6MjA5MjI3Njk0MH0.w63bl0-1-Rgt9Nx6sVW5ueEGMojiMaxoehlPXlPH2N0'
                  )
                : null);
            if (_sb_init) {
                var _pricingUserId = user.id;
                try {
                    if (window.Auth && Auth.getBillingUserId) {
                        _pricingUserId = await Auth.getBillingUserId() || user.id;
                    }
                } catch (eBill) {}
                var { data: _pricingRow } = await _sb_init
                    .from('pricing_configs')
                    .select('config')
                    .eq('user_id', _pricingUserId)
                    .single();
                if (_pricingRow && _pricingRow.config && Object.keys(_pricingRow.config).length > 0) {
                    window._pricingConfig = _pricingRow.config;
                    if (typeof window.normalizePricingConfig === 'function') {
                        window.normalizePricingConfig(window._pricingConfig);
                    } else if (typeof window.normalizeCabinetTypes === 'function') {
                        window._pricingConfig.cabinetTypes = window.normalizeCabinetTypes(window._pricingConfig);
                    }
                    console.log('[pricing] Loaded user pricing config from Supabase');
                } else {
                    // Carpenters start empty and enter their own costs; designers keep market consumer defaults
                    if ((_planInfo && _planInfo.userType === 'carpenter') ||
                        (typeof window._isCarpenterPricingUser === 'function' && window._isCarpenterPricingUser())) {
                        window._pricingConfig = (typeof window._getEmptyPricingConfig === 'function')
                            ? window._getEmptyPricingConfig()
                            : (window.EMPTY_PRICING_CONFIG || null);
                        console.log('[pricing] No personal pricing — carpenter empty list');
                    } else {
                        window._pricingConfig = null;
                        console.log('[pricing] No custom pricing config — using market defaults');
                    }
                }
            }
        } catch(e) {
            console.warn('[pricing] Could not load pricing config:', e);
            window._pricingConfig = null;
        }
    }

    if (typeof window.applyCabinetTypeSelects === 'function') {
        var _typesCfg = window._pricingConfig
            || ((typeof window._getPricingCfg === 'function') ? window._getPricingCfg() : null)
            || window.DEFAULT_PRICING_CONFIG;
        window.applyCabinetTypeSelects(_typesCfg);
    }
    if (window.StockMaterials && typeof window.StockMaterials.refresh === 'function') {
        try { window.StockMaterials.refresh(); } catch (eStock) {}
    }

    // 3c. Load user logo
    if (user && _sb_init) {
        try {
            var _logoUserId = user.id;
            try {
                if (window.Auth && Auth.getBillingUserId) {
                    _logoUserId = await Auth.getBillingUserId() || user.id;
                }
            } catch (eLogo) {}
            var { data: _profileRow } = await _sb_init
                .from('profiles')
                .select('logo_url, phone, business_info')
                .eq('id', _logoUserId)
                .single();
            window._userLogoUrl = (_profileRow && _profileRow.logo_url) ? _profileRow.logo_url : null;
            var _biz = (_profileRow && _profileRow.business_info) ? _profileRow.business_info : {};
            window._userBusinessName = (_biz && _biz.name) ? _biz.name : '';
            window._userBusinessPhone = (_profileRow && _profileRow.phone) ? _profileRow.phone : '';
        } catch(e) {
            window._userLogoUrl = null;
            window._userBusinessName = '';
            window._userBusinessPhone = '';
        }
    }

    // 4. Apply UI gates based on plan features
    // price-boxes-row and sidebar-pricing-summary start hidden — show only if showPricing is true
    window._showPricing = (_features && _features.showPricing === true);
    // Designers see consumer/market prices only; cost/רכש is carpenter+company
    window._showCostPricing = (_features && _features.showCostPricing === true);
    if (window._showPricing) {
        var priceBoxesRow = document.getElementById('price-boxes-row');
        if (priceBoxesRow) priceBoxesRow.style.display = 'flex';
        var pricingSummary = document.getElementById('sidebar-pricing-summary');
        if (pricingSummary) pricingSummary.style.display = 'block';
    }
    if (typeof window.updateLeftSidebar === 'function') window.updateLeftSidebar();

    // All feature buttons start hidden in HTML — show them based on plan features
    if (_features && _features.canExportCarpenter) {
        var btnFactory = document.getElementById('btn-factory-order');
        if (btnFactory) btnFactory.style.display = 'flex';
    }

    if (_features && _features.canViewCustomerReport) {
        var btnReport = document.getElementById('btn-customer-report');
        if (btnReport) btnReport.style.display = 'flex';
    }

    var _canQuickCalc = !!(_features && _features.showPricing !== false && _features.canQuickCalc !== false);
    if (_canQuickCalc) {
        var btnCalc = document.getElementById('btn-quick-calc-open');
        if (btnCalc) btnCalc.style.display = 'flex';
    } else {
        var mBtnCalc = document.getElementById('mobile-btn-quick-calc');
        if (mBtnCalc) mBtnCalc.style.display = 'none';
    }

    if (_features && _features.isCompany) {
        ['btn-save-json', 'btn-load-json'].forEach(function(id) {
            var b = document.getElementById(id);
            if (b) b.style.display = 'flex';
        });
        var mJson = document.getElementById('mobile-json-file-section');
        if (mJson) mJson.style.display = 'block';
    }

    if (_features && (_features.canExportBlueprint || _features.canExportCarpenter)) {
        var btnMvbp = document.getElementById('btn-multiview-blueprint');
        if (btnMvbp) btnMvbp.style.display = 'inline-flex';
    }

    if (window.Projects && Projects.applyPlanStatuses && Projects.applyPlanStatuses(_planInfo)) {
        window._syncOrderStatusUI();
    }
    _applyPlanEditorGates(_planInfo, _features || {});

    // Note: btn-3d-view is always available — it now enters presentation mode (free-orbit + room).

    // 4. Load project from URL param ?project=<id>
    var _thumbOnly = new URLSearchParams(window.location.search).get('thumbOnly') === '1';
    if (_thumbOnly) {
        document.documentElement.classList.add('thumb-only-mode');
    }
    if (projectId) {
        var proj = await Projects.load(projectId);
        if (proj && proj.project_data) {
            window._currentProjectId   = proj.id;
            window._currentProjectName = proj.name;
            if (typeof window._syncBrowserTabTitle === 'function') window._syncBrowserTabTitle(proj.name);
            window._needsThumbnailBackfill = !proj.thumbnail && !_thumbOnly;
            try {
                var snap = typeof proj.project_data === 'string'
                    ? JSON.parse(proj.project_data)
                    : proj.project_data;
                var _validStatuses = (Projects && Projects.ORDER_STATUS_KEYS) || ['quote', 'measured', 'ordered', 'production', 'service', 'installed'];
                var _loadedStatus = proj.order_status || (snap && snap.orderStatus) || 'quote';
                window._currentOrderStatus = _validStatuses.indexOf(_loadedStatus) !== -1 ? _loadedStatus : 'quote';
                if (typeof window._syncOrderStatusUI === 'function') window._syncOrderStatusUI();
                if (snap && typeof state !== 'undefined') {
                    // Restore wings FIRST (before proxy fields) to avoid writing flat fields
                    // to the wrong wing via the proxy setters
                    if (snap.wings) {
                        if (typeof window._restoreWingsFromSaved === 'function') {
                            window._restoreWingsFromSaved(snap.wings);
                        } else {
                            state.wings.center = snap.wings.center || state.wings.center;
                            state.wings.left   = snap.wings.left   || null;
                            state.wings.right  = snap.wings.right  || null;
                        }
                    }
                    if (snap.activeWing) state.activeWing = snap.activeWing;
                    if (snap.presetId)   state.presetId   = snap.presetId;
                    if (snap.tambourPalette) {
                        state.tambourPalette = snap.tambourPalette;
                        if (typeof window._syncTambourPalette === 'function') {
                            window._syncTambourPalette(state.tambourPalette);
                        }
                    }
                    if (snap.bluranPalette) {
                        state.bluranPalette = snap.bluranPalette;
                        if (typeof window._syncBluranPalette === 'function') {
                            window._syncBluranPalette(state.bluranPalette);
                        }
                    }
                    if (snap.formexPalette) {
                        state.formexPalette = snap.formexPalette;
                        if (typeof window._syncFormexPalette === 'function') {
                            window._syncFormexPalette(state.formexPalette);
                        }
                    }
                    if (snap.blueprintCutouts) {
                        state.blueprintCutouts = snap.blueprintCutouts;
                    } else if (!state.blueprintCutouts) {
                        state.blueprintCutouts = [];
                    }
                    if (snap.blueprintCellDimOffsets) {
                        state.blueprintCellDimOffsets = snap.blueprintCellDimOffsets;
                    } else if (!state.blueprintCellDimOffsets) {
                        state.blueprintCellDimOffsets = {};
                    }
                    if (snap.blueprintDimOffsets) {
                        state.blueprintDimOffsets = snap.blueprintDimOffsets;
                    } else if (!state.blueprintDimOffsets) {
                        state.blueprintDimOffsets = {};
                    }
                    state.blueprintInternalDimsDefault = snap.blueprintInternalDimsDefault !== false;
                    state.blueprintCellDimShown = snap.blueprintCellDimShown || {};
                    state.blueprintColWidthDimsDefault = snap.blueprintColWidthDimsDefault !== false;
                    state.blueprintColWidthDimShown = snap.blueprintColWidthDimShown || {};
                    state.blueprintHeightDimsDefault = snap.blueprintHeightDimsDefault !== false;
                    // Restore room wall position
                    if (snap.roomWall) {
                        state.roomWall   = snap.roomWall;
                        window._roomWall = snap.roomWall;
                    } else {
                        state.roomWall   = 'center';
                        window._roomWall = 'center';
                    }
                    // Room dimensions (custom W/D/H — 0 = auto)
                    window._roomWidth  = (typeof snap.roomWidth  === 'number' && snap.roomWidth  > 0) ? snap.roomWidth  : 0;
                    window._roomDepth  = (typeof snap.roomDepth  === 'number' && snap.roomDepth  > 0) ? snap.roomDepth  : 0;
                    window._roomHeight = (typeof snap.roomHeight === 'number' && snap.roomHeight > 0) ? snap.roomHeight : 0;
                    if (typeof window._syncRoomSizeUI === 'function') window._syncRoomSizeUI();
                    // Room door + windows
                    if (snap.roomDoor && typeof snap.roomDoor === 'object') {
                        window._roomDoor = Object.assign({
                            wall: 'front', t: 0.5, width: 90, height: 210, hinge: 'left', swing: 'in', visible: true
                        }, snap.roomDoor);
                    }
                    window._roomExtraDoors = Array.isArray(snap.roomExtraDoors)
                        ? snap.roomExtraDoors.filter(function(d) { return d && d.id; }).map(function(d) {
                            return {
                                id: String(d.id), wall: d.wall, t: Number(d.t), width: Number(d.width), height: Number(d.height),
                                hinge: d.hinge === 'right' ? 'right' : 'left', swing: d.swing === 'out' ? 'out' : 'in'
                            };
                        })
                        : [];
                    window._roomDoorSeq = window._roomExtraDoors.reduce(function(mx, d) {
                        var m = String(d.id).match(/^room-door-(\d+)$/);
                        return m ? Math.max(mx, parseInt(m[1], 10) || 0) : mx;
                    }, 0);
                    if (typeof window._normRoomFloorStyle === 'function') {
                        window._roomFloorStyle = window._normRoomFloorStyle(snap.roomFloorStyle);
                    }
                    var wc = snap.roomWallColor;
                    window._roomWallColor = (wc && typeof wc.hex === 'string' && /^#[0-9a-f]{3,8}$/i.test(wc.hex))
                        ? { id: String(wc.id || ''), name: String(wc.name || ''), hex: wc.hex } : null;
                    if (typeof window._syncRoomFinishesUI === 'function') window._syncRoomFinishesUI();
                    window._roomWindows = Array.isArray(snap.roomWindows)
                        ? snap.roomWindows.filter(function(w) { return w && w.id; }).map(function(w) {
                            return { id: String(w.id), wall: w.wall, t: Number(w.t), width: Number(w.width), height: Number(w.height), sill: Number(w.sill) };
                        })
                        : [];
                    window._roomWindowSeq = window._roomWindows.reduce(function(mx, w) {
                        var m = String(w.id).match(/^room-win-(\d+)$/);
                        return m ? Math.max(mx, parseInt(m[1], 10) || 0) : mx;
                    }, 0);
                    window._roomWallFeatures = Array.isArray(snap.roomWallFeatures)
                        ? snap.roomWallFeatures.filter(function(f) { return f && f.id; }).map(function(f) {
                            return {
                                id: String(f.id), type: f.type === 'niche' ? 'niche' : 'pillar',
                                wall: f.wall, t: Number(f.t), width: Number(f.width), depth: Number(f.depth),
                                sill: f.sill != null && isFinite(Number(f.sill)) ? Number(f.sill) : 0,
                                height: f.height != null && isFinite(Number(f.height)) ? Number(f.height) : null
                            };
                        })
                        : [];
                    window._roomWallFeatureSeq = window._roomWallFeatures.reduce(function(mx, f) {
                        var m = String(f.id).match(/^room-feat-(\d+)$/);
                        return m ? Math.max(mx, parseInt(m[1], 10) || 0) : mx;
                    }, 0);
                    // Shared rooms between project items (new format); legacy list migrated after cart restore
                    window._roomLinks = Array.isArray(snap.roomLinks)
                        ? JSON.parse(JSON.stringify(snap.roomLinks)).filter(function(g) { return g && g.poses; })
                        : null;
                    // Restore extra project cabinets placed in the room (legacy single list)
                    if (Array.isArray(snap.roomExtraCabinets)) {
                        window._roomExtraCabinets = snap.roomExtraCabinets.map(function(p, i) {
                            return {
                                id: p.id || ('room-cab-' + (i + 1)),
                                cartIndex: typeof p.cartIndex === 'number' ? p.cartIndex : -1,
                                x: typeof p.x === 'number' ? p.x : 250,
                                z: typeof p.z === 'number' ? p.z : 280,
                                rotation: typeof p.rotation === 'number' ? p.rotation : 0
                            };
                        }).filter(function(p) { return p.cartIndex >= 0; });
                        var _maxCabSeq = 0;
                        window._roomExtraCabinets.forEach(function(p) {
                            var m = String(p.id || '').match(/^room-cab-(\d+)$/);
                            if (m) _maxCabSeq = Math.max(_maxCabSeq, parseInt(m[1], 10) || 0);
                        });
                        window._roomExtraCabinetSeq = Math.max(window._roomExtraCabinetSeq || 0, _maxCabSeq);
                    } else {
                        window._roomExtraCabinets = [];
                    }
                    // Room furniture visibility + poses (bed/chair/desk/custom)
                    var rf = snap.roomFurniture || {};
                    window._bedVisible = rf.bedVisible !== false;
                    window._chairVisible = rf.chairVisible !== false;
                    window._nightstandVisible = !!rf.nightstandVisible;
                    window._roomDeskVisible = !!rf.roomDeskVisible;
                    if (rf.bedPos && typeof rf.bedPos.x === 'number' && typeof rf.bedPos.z === 'number') {
                        window._bedPos = { x: rf.bedPos.x, z: rf.bedPos.z };
                    }
                    if (typeof rf.bedRotation === 'number') window._bedRotation = rf.bedRotation;
                    if (typeof rf.bedWidthCm === 'number' && rf.bedWidthCm > 0) window._bedWidthCm = rf.bedWidthCm;
                    if (rf.chairPosOverride && typeof rf.chairPosOverride.x === 'number') {
                        window._chairPosOverride = {
                            x: rf.chairPosOverride.x,
                            z: rf.chairPosOverride.z,
                            rotation: Number(rf.chairPosOverride.rotation) || 0
                        };
                    } else if (Object.prototype.hasOwnProperty.call(rf, 'chairPosOverride') && rf.chairPosOverride === null) {
                        window._chairPosOverride = null;
                    }
                    if (typeof rf.chairVariantIdx === 'number' && rf.chairVariantIdx >= 0) {
                        window._chairVariantIdx = rf.chairVariantIdx;
                    }
                    if (rf.nightstandPos && typeof rf.nightstandPos.x === 'number') {
                        window._nightstandPos = { x: rf.nightstandPos.x, z: rf.nightstandPos.z };
                    }
                    if (typeof rf.nightstandRotation === 'number') window._nightstandRotation = rf.nightstandRotation;
                    if (rf.roomDeskPos && typeof rf.roomDeskPos.x === 'number') {
                        window._roomDeskPos = { x: rf.roomDeskPos.x, z: rf.roomDeskPos.z };
                    }
                    if (typeof rf.roomDeskRotation === 'number') window._roomDeskRotation = rf.roomDeskRotation;
                    if (Array.isArray(rf.customRoomItems)) {
                        window._customRoomItems = rf.customRoomItems.filter(function(it) { return it && it.id; }).map(function(it) {
                            return {
                                id: String(it.id), name: String(it.name || 'פריט'),
                                w: Number(it.w) || 80, d: Number(it.d) || 40, h: Number(it.h) || 50,
                                x: Number(it.x) || 0, z: Number(it.z) || 0,
                                rotation: Number(it.rotation) || 0, color: it.color
                            };
                        });
                        window._customRoomItemSeq = window._customRoomItems.reduce(function(mx, it) {
                            var m = String(it.id).match(/^custom-(\d+)$/);
                            return m ? Math.max(mx, parseInt(m[1], 10) || 0) : mx;
                        }, 0);
                    }
                    if (typeof window._updateRoomPropsUI === 'function') window._updateRoomPropsUI();
                    // Restore closure panel settings
                    window._closureEnabled    = true;
                    window._closureWidth      = snap.closureWidth      || 1.8;
                    window._closureWidthRight = snap.closureWidthRight || 1.8;
                    window._closureCeilWidth  = snap.closureCeilWidth  || 1.8;
                    window._closureDepthWidth = snap.closureDepthWidth || 1.8;
                    window._closureFrontLine  = snap.closureFrontLine  || 'cabinet';
                    // Restore non-wing global fields
                    if (snap.viewMode)   state.viewMode   = snap.viewMode;
                    if (snap.partColors) state.partColors = snap.partColors;
                    // Restore per-cabinet part colors from cart items (backward compat)
                    if (snap.orderCart && typeof window._importLocalPartColors === 'function') {
                        snap.orderCart.forEach(function(item, i) {
                            if (item && item.rawState && item.rawState.partColors) {
                                window._importLocalPartColors('cart' + i, item.rawState.partColors);
                            }
                        });
                    }
                    if (typeof window._syncPartColorScope === 'function') window._syncPartColorScope();
                    // Restore cart (multiple cabinets) and customer info
                    if (snap.orderCart) {
                        state.orderCart = snap.orderCart;
                        state.orderCart.forEach(function(it) {
                            if (!it) return;
                            if (!it.spacePairId && it.rawState && it.rawState.spacePairId) {
                                it.spacePairId = it.rawState.spacePairId;
                                it.spaceSlot = it.rawState.spaceSlot;
                                it.spaceOffset = it.rawState.spaceOffset;
                            }
                            if (!it.onHold && it.rawState && it.rawState.onHold) it.onHold = true;
                        });
                        var cc = document.getElementById('cart-count');
                        if (cc) cc.innerText = state.orderCart.length;
                    }
                    state.cartTrash = Array.isArray(snap.cartTrash) ? snap.cartTrash : [];
                    if (typeof window._updateCartTrashBadge === 'function') window._updateCartTrashBadge();
                    var _snapHostIdx = (typeof snap.editingCartIndex === 'number') ? snap.editingCartIndex : 0;
                    if (!window._roomLinks && typeof window._roomLinksFromLegacy === 'function') {
                        window._roomLinksFromLegacy(window._roomExtraCabinets || [], _snapHostIdx);
                    }
                    if (!window._roomLinks) window._roomLinks = [];
                    if (snap.roomLinksV !== 2 && typeof window._roomLinksMigrateV1 === 'function') {
                        window._roomLinksMigrateV1();
                    }
                    window._roomExtraHostIdx = -1;
                    if (snap.customer) {
                        state.customer = snap.customer;
                    }
                    if (proj.delivery_estimate && !state.customer.deliveryDate) {
                        state.customer.deliveryDate = String(proj.delivery_estimate).slice(0, 10);
                    }
                    if (snap.customer || proj.delivery_estimate) {
                        if (typeof window._fillCustomerForm === 'function') {
                            window._fillCustomerForm();
                        } else {
                            var custFields = [['cust-name','name'],['cust-phone','phone'],['cust-order-num','orderNum'],['cust-address','address'],['cust-delivery','deliveryDate']];
                            custFields.forEach(function(f) {
                                var el = document.getElementById(f[0]);
                                if (!el) return;
                                var val = state.customer[f[1]] || '';
                                if (f[0] === 'cust-delivery' && typeof window._isoToDisplayDate === 'function') {
                                    val = window._isoToDisplayDate(val);
                                }
                                el.value = val;
                            });
                        }
                    }
                    if (snap.orderForm) state.orderForm = snap.orderForm;
                    buildCabinet();
                    window._cabinetBuiltOnce = true;
                    if (typeof window._ensureCabinetSelected === 'function') {
                        window._ensureCabinetSelected(
                            (typeof snap.editingCartIndex === 'number') ? snap.editingCartIndex : 0
                        );
                    }
                    if (typeof window._roomLinksLoadForHost === 'function') {
                        window._roomLinksLoadForHost(state.editingCartIndex);
                    }
                    if (typeof window._restorePresetUI === 'function') window._restorePresetUI();
                    if (typeof updateLeftSidebar === 'function') updateLeftSidebar();
                    // Restore cabinet-chat history synced from THIS project only
                    window._projectCabinetChat = snap.cabinetChat || null;
                    window._projectCabinetChatForId = proj.id;
                    if (window.CabinetChat && typeof window.CabinetChat.reload === 'function') {
                        try { window.CabinetChat.reload(); } catch (eChat) { console.warn('[Load] cabinet chat:', eChat); }
                    }
                    if (typeof window._normalizeCartUids === 'function') window._normalizeCartUids();
                    // Drop the previous project's stacks before seeding / loading this one
                    if (typeof window._resetHistoryBags === 'function') window._resetHistoryBags();
                    if (typeof window._switchHistoryToCabinet === 'function') {
                        window._switchHistoryToCabinet(window._cartUidAt(state.editingCartIndex));
                    } else {
                        saveHistoryState();
                    }
                    // Continue the project's saved undo history; otherwise start fresh from the loaded state
                    var _hasSavedHistory = !_thumbOnly && typeof window._loadPersistedUndoHistory === 'function' &&
                        await window._loadPersistedUndoHistory(proj.id);
                    if (!_hasSavedHistory && state.history.length > 1) {
                        state.history = state.history.slice(-1);
                        state.historyIndex = 0;
                        if (state._historyActiveUid && state._historyByUid) {
                            state._historyByUid[state._historyActiveUid] = {
                                history: state.history,
                                historyIndex: state.historyIndex
                            };
                        }
                        if (typeof updateUndoRedoUI === 'function') updateUndoRedoUI();
                    }
                }
            } catch(e) {
                console.warn('Could not restore project data:', e);
            }
            // If this project already has a share token, restore the share URL and start chat listener
            if (proj.share_token) {
                window._currentShareToken = proj.share_token;
                var _base = window.location.href.replace(/\/[^/]*$/, '/');
                window._currentShareUrl   = _base + 'viewer.html?token=' + proj.share_token;
                // Start notes listener so designer sees client notes in real-time
                setTimeout(function() {
                    if (typeof window._startDesignerNotesListener === 'function') {
                        window._startDesignerNotesListener(proj.share_token);
                    }
                    var floatBtn = document.getElementById('designer-notes-float-btn');
                    if (floatBtn) floatBtn.style.display = 'flex';
                    var notesBtn = document.getElementById('btn-designer-notes');
                    if (notesBtn) notesBtn.style.display = 'flex';
                }, 500);
            }
            // Generate thumbnail for projects page (iframe backfill mode)
            if (_thumbOnly) {
                setTimeout(function() { _runThumbOnlyCapture(); }, 2500);
            } else if (window._needsThumbnailBackfill) {
                setTimeout(function() { _backfillProjectThumbnail(); }, 2000);
            }
        }
        window._dismissLoadGate();
        if (!window._cabinetBuiltOnce && typeof window._runDeferredDefaultInit === 'function') {
            window._runDeferredDefaultInit();
            if (typeof calcQuickPrice === 'function') calcQuickPrice(true);
        }
    }

    async function _backfillProjectThumbnail() {
        if (!window._currentProjectId || typeof window.captureProjectThumbnail !== 'function') return;
        var thumb = window.captureProjectThumbnail();
        if (!thumb) return;
        var res = await Projects.updateThumbnail(window._currentProjectId, thumb);
        if (!res || res.error) console.warn('[Thumbnail] backfill failed:', res && res.error);
        else window._needsThumbnailBackfill = false;
    }

    async function _runThumbOnlyCapture() {
        if (!window._currentProjectId || typeof window.captureProjectThumbnail !== 'function') return;
        var thumb = window.captureProjectThumbnail();
        if (thumb) {
            await Projects.updateThumbnail(window._currentProjectId, thumb);
            try {
                window.parent.postMessage({ type: 'project-thumbnail', id: window._currentProjectId, thumbnail: thumb }, '*');
            } catch (e) {}
        }
    }

    // 5. Auto-save logic
    // ─ Regular auto-save: debounced 60s (doesn't spam Supabase)
    // ─ Live push: when share is active, also saves after 800ms debounce so client sees updates fast
    var _autoSaveTimer  = null;
    var _livePushTimer  = null;

    // Debounced project save without touching undo history (room furniture toggles, etc.)
    window._scheduleProjectSave = function() {
        if (!window._currentProjectId) return;
        clearTimeout(_autoSaveTimer);
        _autoSaveTimer = setTimeout(function() { _doSave('AutoSave'); }, 1200);
        if (window._currentShareToken) {
            clearTimeout(_livePushTimer);
            _livePushTimer = setTimeout(function() { _doSave('LivePush'); }, 800);
        }
    };

    // Helper: build a lightweight snapshot of current state
    function _lightCartSpecForSave(spec) {
        if (!spec) return spec;
        var lightSpec = Object.assign({}, spec);
        if (!lightSpec.imgDoorsManual) delete lightSpec.imgDoors;
        if (!lightSpec.imgOpenManual) delete lightSpec.imgOpen;
        if (!lightSpec.imgSpaceDoorsManual) delete lightSpec.imgSpaceDoors;
        if (!lightSpec.imgSpaceOpenManual) delete lightSpec.imgSpaceOpen;
        delete lightSpec.imgDoorsAuto;
        delete lightSpec.imgOpenAuto;
        delete lightSpec.imgSpaceDoorsAuto;
        delete lightSpec.imgSpaceOpenAuto;
        delete lightSpec.imgBlueprint;
        delete lightSpec.multiViewSVG;
        delete lightSpec.multiViewPages;
        // Corner 45° shots are regenerated on demand — never persist multi‑MB base64 in project_data
        if (lightSpec.cornerAngle && typeof lightSpec.cornerAngle === 'object') {
            var ca = Object.assign({}, lightSpec.cornerAngle);
            if (!ca.imgDoorsManual) delete ca.imgDoors;
            if (!ca.imgOpenManual) delete ca.imgOpen;
            delete ca.imgDoorsAuto;
            delete ca.imgOpenAuto;
            lightSpec.cornerAngle = (ca.imgDoors || ca.imgOpen) ? ca : null;
        }
        if (Array.isArray(lightSpec.wingPreviews)) {
            lightSpec.wingPreviews = lightSpec.wingPreviews.map(function(w) {
                if (!w) return w;
                var nw = Object.assign({}, w);
                if (!nw.imgDoorsManual) delete nw.imgDoors;
                if (!nw.imgOpenManual) delete nw.imgOpen;
                delete nw.imgDoorsAuto;
                delete nw.imgOpenAuto;
                return nw;
            });
        }
        return lightSpec;
    }

    function _buildSnap() {
        var lightCart = (state.orderCart || []).map(function(item) {
            if (!item || !item.spec) return item;
            return {
                spec: _lightCartSpecForSave(item.spec),
                rawState: item.rawState,
                printSpecEdits: item.printSpecEdits || null,
                spacePairId: item.spacePairId || (item.rawState && item.rawState.spacePairId) || undefined,
                spaceSlot: (item.spaceSlot != null) ? item.spaceSlot : (item.rawState && item.rawState.spaceSlot),
                spaceOffset: item.spaceOffset || (item.rawState && item.rawState.spaceOffset) || undefined,
                onHold: !!(item.onHold || (item.rawState && item.rawState.onHold)) || undefined
            };
        });
        // Keep the actively edited cabinet's rawState in sync for LIVE viewer follow/browse
        var editIdx = (typeof state.editingCartIndex === 'number' && state.editingCartIndex >= 0)
            ? state.editingCartIndex : -1;
        if (editIdx >= 0 && lightCart[editIdx] && typeof window._buildCurrentCabinetCompareRaw === 'function') {
            try {
                var liveRaw = window._buildCurrentCabinetCompareRaw();
                lightCart[editIdx] = Object.assign({}, lightCart[editIdx], { rawState: liveRaw });
                if (liveRaw && liveRaw.onHold) lightCart[editIdx].onHold = true;
                if (lightCart[editIdx].spec) {
                    if (state.cabinetName) lightCart[editIdx].spec.customName = state.cabinetName;
                    var _cw = state.width, _cd = state.depth;
                    var _ch = state.globalHeight;
                    if (typeof window._wingBodyHeightFromData === 'function') {
                        _ch = window._wingBodyHeightFromData(
                            { columns: state.columns, globalHeight: state.globalHeight },
                            state.globalHeight
                        );
                    } else if (state.columns && state.columns.length) {
                        _ch = Math.max.apply(null, state.columns.map(function(c) {
                            return Math.max(0, Math.round((c.height || state.globalHeight) - (c.floorOffset || 0)));
                        }));
                    }
                    if (_cw || _ch || _cd) {
                        lightCart[editIdx].spec.dimsStr = 'רוחב: ' + _cw + ' ס"מ | גובה: ' + _ch + ' ס"מ | עומק: ' + _cd + ' ס"מ';
                    }
                }
            } catch (e) {
                console.warn('[Save] live cart sync failed:', e);
            }
        }
        return JSON.parse(JSON.stringify({
            globalWidth:   state.globalWidth,
            globalHeight:  state.globalHeight,
            globalDepth:   state.globalDepth,
            plinthHeight:  state.plinthHeight,
            thickness:     state.thickness,
            boardMaterial: state.boardMaterial,
            doorMaterial:  state.doorMaterial,
            placement:     state.placement,
            columns:       state.columns,
            wings:         state.wings,
            activeWing:    state.activeWing,
            presetId:      state.presetId,
            orderCart:         lightCart,
            cartTrash:         (typeof window._purgeCartTrash === 'function') ? window._purgeCartTrash() : (state.cartTrash || []),
            editingCartIndex:  (typeof state.editingCartIndex === 'number' && state.editingCartIndex >= 0) ? state.editingCartIndex : 0,
            customer:          state.customer,
            orderForm:         state.orderForm || { factory: { title: '', notes: '' }, customer: { title: '', notes: '' } },
            orderStatus:       window._currentOrderStatus || 'quote',
            statusMode:        (window.Projects && Projects.simpleStatuses) ? 'simple' : 'full',
            roomWall:          window._roomWall || state.roomWall || 'center',
            roomWidth:         (window._roomWidth  > 0) ? window._roomWidth  : 0,
            roomDepth:         (window._roomDepth  > 0) ? window._roomDepth  : 0,
            roomHeight:        (window._roomHeight > 0) ? window._roomHeight : 0,
            roomDoor: window._roomDoor ? {
                wall: window._roomDoor.wall, t: window._roomDoor.t,
                width: window._roomDoor.width, height: window._roomDoor.height,
                hinge: window._roomDoor.hinge || 'left', swing: window._roomDoor.swing || 'in',
                visible: window._roomDoor.visible !== false
            } : null,
            roomExtraDoors: (window._roomExtraDoors || []).map(function(d) {
                return { id: d.id, wall: d.wall, t: d.t, width: d.width, height: d.height, hinge: d.hinge || 'left', swing: d.swing || 'in' };
            }),
            roomFloorStyle: window._roomFloorStyle ? Object.assign({}, window._roomFloorStyle) : null,
            roomWallColor: window._roomWallColor ? Object.assign({}, window._roomWallColor) : null,
            roomWindows: (window._roomWindows || []).map(function(w) {
                return { id: w.id, wall: w.wall, t: w.t, width: w.width, height: w.height, sill: w.sill };
            }),
            roomWallFeatures: (window._roomWallFeatures || []).map(function(f) {
                return {
                    id: f.id, type: f.type, wall: f.wall, t: f.t, width: f.width, depth: f.depth,
                    sill: f.sill != null ? f.sill : 0,
                    height: f.height != null ? f.height : null
                };
            }),
            roomLinksV: 2,
            roomLinks: (window._roomLinks || []).filter(function(g) {
                return g && g.poses && Object.keys(g.poses).length >= 1;
            }).map(function(g) {
                var poses = {};
                Object.keys(g.poses).forEach(function(k) {
                    var p = g.poses[k] || {};
                    poses[k] = { x: Number(p.x) || 0, z: Number(p.z) || 0, rotation: Number(p.rotation) || 0 };
                });
                return { poses: poses };
            }),
            roomExtraCabinets: (window._roomExtraCabinets || []).map(function(p) {
                return {
                    id: p.id,
                    cartIndex: p.cartIndex,
                    x: p.x,
                    z: p.z,
                    rotation: p.rotation || 0
                };
            }),
            roomFurniture: {
                bedVisible: window._bedVisible !== false,
                chairVisible: window._chairVisible !== false,
                nightstandVisible: !!window._nightstandVisible,
                roomDeskVisible: !!window._roomDeskVisible,
                bedPos: window._bedPos ? { x: Number(window._bedPos.x) || 0, z: Number(window._bedPos.z) || 0 } : null,
                bedRotation: Number(window._bedRotation) || 0,
                bedWidthCm: Number(window._bedWidthCm) || 160,
                chairPosOverride: window._chairPosOverride
                    ? { x: Number(window._chairPosOverride.x) || 0, z: Number(window._chairPosOverride.z) || 0, rotation: Number(window._chairPosOverride.rotation) || 0 }
                    : null,
                chairVariantIdx: Number(window._chairVariantIdx) || 0,
                nightstandPos: window._nightstandPos ? { x: Number(window._nightstandPos.x) || 0, z: Number(window._nightstandPos.z) || 0 } : null,
                nightstandRotation: Number(window._nightstandRotation) || 0,
                roomDeskPos: window._roomDeskPos ? { x: Number(window._roomDeskPos.x) || 0, z: Number(window._roomDeskPos.z) || 0 } : null,
                roomDeskRotation: Number(window._roomDeskRotation) || 0,
                customRoomItems: Array.isArray(window._customRoomItems)
                    ? window._customRoomItems.map(function(it) {
                        return {
                            id: it.id, name: it.name, w: it.w, d: it.d, h: it.h,
                            x: it.x, z: it.z, rotation: it.rotation || 0, color: it.color
                        };
                    })
                    : []
            },
            closureEnabled:    (window._closureEnabled !== undefined) ? window._closureEnabled : true,
            closureWidth:      window._closureWidth      || 1.8,
            closureWidthRight: window._closureWidthRight || 1.8,
            closureCeilWidth:  window._closureCeilWidth  || 1.8,
            closureDepthWidth: window._closureDepthWidth || 1.8,
            closureFrontLine:  window._closureFrontLine  || 'cabinet',
            tambourPalette:            state.tambourPalette || {},
            bluranPalette:             state.bluranPalette || {},
            formexPalette:             state.formexPalette || {},
            blueprintCutouts:          state.blueprintCutouts || [],
            blueprintCellDimOffsets:   state.blueprintCellDimOffsets || {},
            blueprintDimOffsets:       state.blueprintDimOffsets || {},
            blueprintInternalDimsDefault: state.blueprintInternalDimsDefault !== false,
            blueprintCellDimShown:     state.blueprintCellDimShown || {},
            blueprintColWidthDimsDefault: state.blueprintColWidthDimsDefault !== false,
            blueprintColWidthDimShown: state.blueprintColWidthDimShown || {},
            blueprintHeightDimsDefault: state.blueprintHeightDimsDefault !== false,
            partColors:                state.partColors || {},
            // Cross-device chat — only for THIS project (exportState returns null if history belongs elsewhere)
            cabinetChat: (window.CabinetChat && typeof window.CabinetChat.exportState === 'function')
                ? window.CabinetChat.exportState()
                : null
        }));
    }
    window._lightCartSpecForSave = _lightCartSpecForSave;
    window._buildProjectSnap = _buildSnap;

    var _saveInFlight = null;

    async function _doSave(label) {
        if (!window._currentProjectId) return;
        // Coalesce overlapping LivePush/AutoSave while a large PATCH is still running
        if (_saveInFlight) {
            if (label === 'LivePush' || label === 'AutoSave') {
                window._pendingSaveLabel = label;
                return;
            }
            try { await _saveInFlight; } catch (e) { /* continue with forced save */ }
        }
        var snap;
        try { snap = _buildSnap(); } catch(e) { console.error('[Save] Serialization error:', e); return; }
        var thumb = null;
        try {
            if (typeof window.captureProjectThumbnail === 'function') thumb = window.captureProjectThumbnail();
        } catch (e) { console.warn('[Save] Thumbnail capture failed:', e); }
        console.log('[' + label + '] Saving, size:', Math.round(JSON.stringify(snap).length/1024) + 'KB');
        var run = (async function() {
            var result = await Projects.save(window._currentProjectId, window._currentProjectName, snap, thumb);
            if (result && result.error) {
                console.error('[' + label + '] Failed:', result.error);
                if (typeof _showToast === 'function') _showToast('⚠️ שגיאה בשמירת הפרויקט: ' + result.error, 5000);
            } else {
                window._isDirty = false;
                if (typeof window._persistUndoHistory === 'function') {
                    window._persistUndoHistory(window._currentProjectId, { force: label !== 'LivePush' });
                }
            }
            return result;
        })();
        _saveInFlight = run;
        try {
            await run;
        } finally {
            _saveInFlight = null;
            if (window._pendingSaveLabel) {
                var pending = window._pendingSaveLabel;
                window._pendingSaveLabel = null;
                _doSave(pending);
            }
        }
    }

    var _origSaveHistory = window.saveHistoryState;
    if (typeof _origSaveHistory === 'function') {
        window.saveHistoryState = function() {
            _origSaveHistory.apply(this, arguments);
            // Mark project as having unsaved changes
            window._isDirty = true;
            if (!window._currentProjectId) return;

            // Regular auto-save — every 60s debounce
            clearTimeout(_autoSaveTimer);
            _autoSaveTimer = setTimeout(function() { _doSave('AutoSave'); }, 60000);

            // Live push — only when share is active, 800ms debounce
            if (window._currentShareToken) {
                clearTimeout(_livePushTimer);
                _livePushTimer = setTimeout(function() { _doSave('LivePush'); }, 800);
            }
        };
    }

    // ── Unsaved-changes guard ─────────────────────────────────────────────────
    // 1. Native browser dialog for F5 / tab close / external navigation
    // Clear ?project= from URL before unload so a reload opens a blank editor
    window.addEventListener('beforeunload', function(e) {
        if (window._currentProjectId && history.replaceState) {
            history.replaceState(null, '', 'index.html');
        }
        if (!window._isDirty) return;
        e.preventDefault();
        e.returnValue = ''; // required for Chrome
    });

    // 2. Custom Hebrew dialog for internal SPA-style navigation links
    //    (logo → projects.html, "פרויקטים" button, logout)
    window._confirmLeave = async function(destination, action) {
        if (!window._isDirty) {
            if (typeof action === 'function') action();
            else if (destination) window.location.href = destination;
            return;
        }
        // Build modal
        var overlay = document.createElement('div');
        overlay.style.cssText = 'position:fixed;inset:0;z-index:999999;background:rgba(0,0,0,0.55);display:flex;align-items:center;justify-content:center;';
        overlay.innerHTML =
            '<div style="background:#fff;border-radius:16px;padding:28px 28px 22px;max-width:360px;width:90%;box-shadow:0 8px 40px rgba(0,0,0,0.3);text-align:center;direction:rtl;">' +
                '<div style="font-size:2rem;margin-bottom:10px;">💾</div>' +
                '<h3 style="margin:0 0 8px;font-size:1.1rem;color:#1e3a5f;">יש שינויים שלא נשמרו</h3>' +
                '<p style="margin:0 0 22px;font-size:0.88rem;color:#64748b;line-height:1.5;">האם לשמור את השינויים לפני היציאה?</p>' +
                '<div style="display:flex;flex-direction:column;gap:8px;">' +
                    '<button id="_leave-save" style="padding:10px;border-radius:9px;border:none;background:#6366f1;color:#fff;font-size:0.92rem;font-weight:700;cursor:pointer;font-family:inherit;">💾 שמור וצא</button>' +
                    '<button id="_leave-discard" style="padding:10px;border-radius:9px;border:1.5px solid #e2e8f0;background:#f8fafc;color:#374151;font-size:0.92rem;font-weight:600;cursor:pointer;font-family:inherit;">🗑️ לצאת ללא שמירה</button>' +
                    '<button id="_leave-cancel" style="padding:10px;border-radius:9px;border:none;background:transparent;color:#94a3b8;font-size:0.88rem;cursor:pointer;font-family:inherit;">ביטול</button>' +
                '</div>' +
            '</div>';
        document.body.appendChild(overlay);

        function _close() { if (overlay.parentNode) overlay.parentNode.removeChild(overlay); }

        document.getElementById('_leave-cancel').onclick = _close;
        overlay.addEventListener('click', function(e) { if (e.target === overlay) _close(); });

        document.getElementById('_leave-discard').onclick = function() {
            _close();
            window._isDirty = false;
            if (typeof action === 'function') action();
            else if (destination) window.location.href = destination;
        };

        document.getElementById('_leave-save').onclick = async function() {
            _close();
            await window._saveProjectNow();
            window._isDirty = false;
            if (typeof action === 'function') action();
            else if (destination) window.location.href = destination;
        };
    };
})();

// ── Desk drawers toggle buttons ──────────────────────────────────────────────
window._setDeskDrawers = function(hasDrawers) {
    var cb = document.getElementById('inp-desk-drawers');
    if (cb) {
        cb.checked = hasDrawers;
        cb.dispatchEvent(new Event('change'));
    }
    // Sync mobile checkbox too
    var mobCb = document.getElementById('mobile-inp-desk-drawers');
    if (mobCb) mobCb.checked = hasDrawers;
    // Update button active states (CSS handles styling via .active class)
    document.querySelectorAll('.desk-drawers-btn').forEach(function(b) {
        b.classList.toggle('active', (b.dataset.drawers === 'true') === hasDrawers);
    });
    // Show/hide drawer count row
    var dcRow = document.getElementById('side-desk-drawer-count-row');
    if (dcRow) {
        var w = (typeof getWing === 'function') ? getWing() : null;
        var hasSide = w && w.desk && w.desk.side !== 'none';
        dcRow.style.display = (hasDrawers && hasSide) ? 'block' : 'none';
    }
    if (!hasDrawers && typeof window._clearDeskMergeFlags === 'function') {
        window._clearDeskMergeFlags();
    }
    if (typeof window._syncDeskMergeUI === 'function') window._syncDeskMergeUI();
};

// ── Side cabinet side toggle buttons ─────────────────────────────────────────
window._toggleSCside = function(side) {
    // Read current state from hidden checkboxes
    var chkRight = document.getElementById('sc-chk-right');
    var chkLeft  = document.getElementById('sc-chk-left');
    if (!chkRight || !chkLeft) return;
    if (side === 'right') {
        // Toggle right; ensure at least one side remains active
        var newRight = !chkRight.checked;
        if (!newRight && !chkLeft.checked) return; // can't deselect both
        chkRight.checked = newRight;
        updateSideCabinet('sideRight', newRight);
    } else {
        var newLeft = !chkLeft.checked;
        if (!newLeft && !chkRight.checked) return; // can't deselect both
        chkLeft.checked = newLeft;
        updateSideCabinet('sideLeft', newLeft);
    }
    // Sync button active states
    _syncSCsideBtns();
};

window._syncSCsideBtns = function() {
    var chkRight = document.getElementById('sc-chk-right');
    var chkLeft  = document.getElementById('sc-chk-left');
    var btnRight = document.getElementById('sc-btn-right');
    var btnLeft  = document.getElementById('sc-btn-left');
    // CSS handles styling via .active class
    if (btnRight && chkRight) btnRight.classList.toggle('active', chkRight.checked);
    if (btnLeft  && chkLeft)  btnLeft.classList.toggle('active',  chkLeft.checked);
};

// ── Manual "Save Project" button ─────────────────────────────────────────────
window._saveProjectNow = async function() {
    // If no project is open yet, ask for a name and create one
    if (!window._currentProjectId) {
        var el = document.getElementById('sidebar-project-name');
        var sidebarName = el ? (el.textContent || '').replace(/\s+/g, ' ').trim() : '';
        var projectName = sidebarName || window._currentProjectName || state.cabinetName || 'פרויקט חדש';
        if (!sidebarName) {
            projectName = window.prompt('שם הפרויקט החדש:', projectName);
            if (!projectName) return;
        }
        projectName = projectName.trim() || 'פרויקט חדש';
        window._currentProjectName = projectName;
        if (typeof window._syncBrowserTabTitle === 'function') window._syncBrowserTabTitle(projectName);
        if (el) { el.textContent = projectName; el.title = projectName + ' — לחץ לעריכה'; }
        // Will be assigned after first save below (projectId = null → insert)
    }

    var btn = document.getElementById('btn-save-project-sidebar');
    var origHTML = btn ? btn.innerHTML : '';
    if (btn) { btn.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i> שומר...'; btn.disabled = true; }

    try {
        var snap;
        if (typeof window._buildProjectSnap === 'function') {
            snap = window._buildProjectSnap();
        } else {
            var lightCart = (state.orderCart || []).map(function(item) {
                if (!item || !item.spec) return item;
                return {
                    spec: (typeof window._lightCartSpecForSave === 'function' ? window._lightCartSpecForSave(item.spec) : item.spec),
                    rawState: item.rawState,
                    printSpecEdits: item.printSpecEdits || null,
                    spacePairId: item.spacePairId || (item.rawState && item.rawState.spacePairId) || undefined,
                    spaceSlot: (item.spaceSlot != null) ? item.spaceSlot : (item.rawState && item.rawState.spaceSlot),
                    spaceOffset: item.spaceOffset || (item.rawState && item.rawState.spaceOffset) || undefined,
                    onHold: !!(item.onHold || (item.rawState && item.rawState.onHold)) || undefined
                };
            });
            snap = JSON.parse(JSON.stringify({
                globalWidth:   state.globalWidth,
                globalHeight:  state.globalHeight,
                globalDepth:   state.globalDepth,
                plinthHeight:  state.plinthHeight,
                thickness:     state.thickness,
                boardMaterial: state.boardMaterial,
                doorMaterial:  state.doorMaterial,
                placement:     state.placement,
                columns:       state.columns,
                wings:         state.wings,
                activeWing:    state.activeWing,
                presetId:      state.presetId,
                orderCart:     lightCart,
                cartTrash:     (typeof window._purgeCartTrash === 'function') ? window._purgeCartTrash() : (state.cartTrash || []),
                editingCartIndex: (typeof state.editingCartIndex === 'number' && state.editingCartIndex >= 0) ? state.editingCartIndex : 0,
                customer:      state.customer,
                orderForm:     state.orderForm || { factory: { title: '', notes: '' }, customer: { title: '', notes: '' } },
                orderStatus:   window._currentOrderStatus || 'quote',
                statusMode:    (window.Projects && Projects.simpleStatuses) ? 'simple' : 'full',
                tambourPalette: state.tambourPalette || {},
                bluranPalette:  state.bluranPalette || {},
                formexPalette:  state.formexPalette || {},
                blueprintCutouts: state.blueprintCutouts || [],
                blueprintCellDimOffsets: state.blueprintCellDimOffsets || {},
                blueprintDimOffsets:     state.blueprintDimOffsets || {},
                blueprintInternalDimsDefault: state.blueprintInternalDimsDefault !== false,
                blueprintCellDimShown:   state.blueprintCellDimShown || {},
                blueprintColWidthDimsDefault: state.blueprintColWidthDimsDefault !== false,
                blueprintColWidthDimShown: state.blueprintColWidthDimShown || {},
                blueprintHeightDimsDefault: state.blueprintHeightDimsDefault !== false,
                partColors:              state.partColors || {}
            }));
        }
        console.log('[SaveNow] Saving project "' + window._currentProjectName + '", payload size:', Math.round(JSON.stringify(snap).length/1024) + 'KB, cart items:', (snap.orderCart || []).length);
        var thumb = null;
        try {
            if (typeof window.captureProjectThumbnail === 'function') thumb = window.captureProjectThumbnail();
        } catch (e) { console.warn('[SaveNow] Thumbnail capture failed:', e); }
        var result = await Projects.save(window._currentProjectId, window._currentProjectName, snap, thumb);
        if (result && result.error) {
            console.error('[SaveNow] Failed:', result.error);
            if (typeof _showToast === 'function') _showToast('⚠️ שגיאה בשמירה: ' + result.error, 5000);
            if (btn) { btn.innerHTML = origHTML; btn.disabled = false; }
        } else {
            // If this was a new project, store the returned ID so future saves update it
            if (!window._currentProjectId && result && result.data && result.data.id) {
                window._currentProjectId = result.data.id;
                console.log('[SaveNow] New project created with id:', window._currentProjectId);
            }
            console.log('[SaveNow] Saved successfully');
            window._isDirty = false;
            if (typeof window._persistUndoHistory === 'function') {
                window._persistUndoHistory(window._currentProjectId, { force: true });
            }
            if (btn) { btn.innerHTML = '<i class="fa-solid fa-check"></i> נשמר!'; btn.disabled = false; }
            setTimeout(function() { if (btn) btn.innerHTML = origHTML; }, 2000);
            if (typeof _showToast === 'function') _showToast('✅ הפרויקט נשמר בהצלחה', 3000);
            if (typeof updateLeftSidebar === 'function') updateLeftSidebar();
        }
    } catch(e) {
        console.error('[SaveNow] Exception:', e);
        if (typeof _showToast === 'function') _showToast('⚠️ שגיאה בשמירה: ' + e.message, 5000);
        if (btn) { btn.innerHTML = origHTML; btn.disabled = false; }
    }
};

function _escHtml(str) {
    return String(str || '')
        .replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;')
        .replace(/"/g,'&quot;').replace(/'/g,'&#39;');
}

window._currentOrderStatus = window._currentOrderStatus || 'quote';

// ── Plan-based editor gates (designer Basic / Premium) ──────────────────────
var _CORNER_PRESETS = ['corner-right', 'corner-left', 'walkin'];

window._showPlanUpsell = function(what) {
    var msg = '🔒 ' + what + ' זמין במנוי פרימיום';
    if (typeof _showToast === 'function') _showToast(msg, 4500);
    else alert(msg);
};

function _applyPlanEditorGates(plan, features) {
    if (features.canQuote === false) {
        var q = document.getElementById('btn-customer-quote');
        if (q) q.style.display = 'none';
        var mq = document.getElementById('mobile-btn-customer-quote');
        if (mq) {
            mq.innerHTML = '<i class="fa-solid fa-file-invoice"></i> סיכום ללקוח';
            mq.setAttribute('onclick', 'printCustomerSummary(); closeMobilePanel();');
        }
    }

    if (features.canCornerCabinets === false) {
        document.documentElement.classList.add('plan-no-corners');
        document.querySelectorAll('.preset-btn').forEach(function(btn) {
            var m = (btn.getAttribute('onclick') || '').match(/applyPreset\('([^']+)'\)/);
            if (m && _CORNER_PRESETS.indexOf(m[1]) !== -1) btn.classList.add('plan-locked');
        });
        var origApplyPreset = window.applyPreset;
        window.applyPreset = function(presetId) {
            if (_CORNER_PRESETS.indexOf(presetId) !== -1) {
                window._showPlanUpsell(presetId === 'walkin' ? 'חדר ארונות' : 'ארון פינתי');
                return;
            }
            return origApplyPreset.apply(this, arguments);
        };
        var origAddWing = window.addWing;
        window.addWing = function(side) {
            if ((side === 'left' || side === 'right') && !(state.wings && state.wings[side])) {
                window._showPlanUpsell('ארון פינתי');
                return;
            }
            return origAddWing.apply(this, arguments);
        };
    }

    if (features.canTemplates === false) {
        document.documentElement.classList.add('plan-no-templates');
        ['openColumnTemplatesSheet', 'openCabinetTemplatesSheet'].forEach(function(fn) {
            window[fn] = function() { window._showPlanUpsell('תבניות עמודה וארון'); };
        });
    }

    if (features.fullTambourPalette === false && typeof window._setTambourCuratedMode === 'function') {
        window._setTambourCuratedMode(true);
    }

    if (typeof window._syncSpacePairTabs === 'function') window._syncSpacePairTabs();
}

function _orderStatusLabel(status) {
    var map = (Projects && Projects.ORDER_STATUSES) || {
        quote: 'הצעת מחיר', measured: 'נשלחה מדידה', ordered: 'נסגרה עסקה',
        production: 'נשלח לייצור', service: 'קריאת שירות', installed: 'התקנה הושלמה'
    };
    var keys = (Projects && Projects.ORDER_STATUS_KEYS) || ['quote', 'measured', 'ordered', 'production', 'service', 'installed'];
    return map[keys.indexOf(status) !== -1 ? status : 'quote'] || map.quote;
}

function _orderStatusIconClass(status) {
    if (window.Projects && Projects.simpleStatuses) {
        return status === 'installed' ? 'fa-circle-check' : 'fa-briefcase';
    }
    var icons = {
        quote: 'fa-file-invoice-dollar',
        measured: 'fa-ruler-combined',
        ordered: 'fa-circle-check',
        production: 'fa-industry',
        service: 'fa-screwdriver-wrench',
        installed: 'fa-house-circle-check'
    };
    var keys = (Projects && Projects.ORDER_STATUS_KEYS) || ['quote', 'measured', 'ordered', 'production', 'service', 'installed'];
    var s = keys.indexOf(status) !== -1 ? status : 'quote';
    return icons[s] || icons.quote;
}

window._syncOrderStatusUI = function() {
    var status = window._currentOrderStatus || 'quote';
    var lbl = document.getElementById('sidebar-order-status-label');
    var icon = document.getElementById('sidebar-order-status-icon');
    var trigger = document.getElementById('sidebar-order-status-trigger');
    if (lbl) lbl.textContent = _orderStatusLabel(status);
    if (icon) icon.className = 'fa-solid ' + _orderStatusIconClass(status);
    if (trigger) {
        trigger.className = 'sidebar-status-current status-' + status;
        trigger.dataset.status = status;
    }
    document.querySelectorAll('#order-status-modal-options .order-status-option, #order-status-modal-picklist .order-status-option').forEach(function(btn) {
        btn.classList.toggle('selected', btn.dataset.status === status);
    });
};

window._openOrderStatusModal = function() {
    window._syncOrderStatusUI();
    var modal = document.getElementById('order-status-modal');
    if (modal) modal.classList.add('open');
};

window._closeOrderStatusModal = function() {
    var modal = document.getElementById('order-status-modal');
    if (modal) modal.classList.remove('open');
};

window._pickOrderStatus = async function(status) {
    window._closeOrderStatusModal();
    await window._setProjectOrderStatus(status);
};

window._setProjectOrderStatus = async function(status) {
    var valid = (Projects && Projects.ORDER_STATUS_KEYS) || ['quote', 'measured', 'ordered', 'production', 'service', 'installed'];
    if (valid.indexOf(status) === -1) return;
    if (status === window._currentOrderStatus) return;

    window._currentOrderStatus = status;
    window._syncOrderStatusUI();

    if (window._currentProjectId && typeof Projects !== 'undefined' && Projects.updateOrderStatus) {
        var result = await Projects.updateOrderStatus(window._currentProjectId, status);
        if (result && result.error) {
            if (typeof _showToast === 'function') _showToast('⚠️ שגיאה בעדכון סטטוס: ' + result.error, 5000);
            return;
        }
    }

    window._isDirty = true;
    if (typeof _showToast === 'function') _showToast('סטטוס: ' + _orderStatusLabel(status), 2500);
};

window._syncOrderStatusUI();

// ── Inline project name editor (left sidebar) ───────────────────────────────
window._commitProjectNameEdit = async function() {
    var el = document.getElementById('sidebar-project-name');
    if (!el) return;
    var name = (el.textContent || '').replace(/\s+/g, ' ').trim();
    if (!name) name = 'פרויקט חדש';
    if (name.length > 80) name = name.slice(0, 80);
    var prev = (window._projectNameBeforeEdit || window._currentProjectName || '').trim() || 'פרויקט חדש';
    el.textContent = name;
    el.title = name + ' — לחץ לעריכה';
    window._currentProjectName = name;
    if (typeof window._syncBrowserTabTitle === 'function') window._syncBrowserTabTitle(name);
    if (name === prev) return;
    window._isDirty = true;
    if (window._currentProjectId && typeof Projects !== 'undefined' && Projects.rename) {
        var result = await Projects.rename(window._currentProjectId, name);
        if (result && result.error) {
            window._currentProjectName = prev;
            el.textContent = prev;
            el.title = prev + ' — לחץ לעריכה';
            if (typeof window._syncBrowserTabTitle === 'function') window._syncBrowserTabTitle(prev);
            if (typeof _showToast === 'function') _showToast('לא ניתן לעדכן שם: ' + result.error, 4000);
        }
    }
};

(function _initProjectNameEditor() {
    var el = document.getElementById('sidebar-project-name');
    if (!el || el.dataset.nameEditBound) return;
    el.dataset.nameEditBound = '1';

    el.addEventListener('focus', function() {
        window._projectNameBeforeEdit = (window._currentProjectName || el.textContent || '').trim() || 'פרויקט חדש';
    });

    el.addEventListener('blur', function() {
        window._commitProjectNameEdit();
    });

    el.addEventListener('input', function() {
        if (typeof window._syncBrowserTabTitle === 'function') {
            window._syncBrowserTabTitle(el.textContent);
        }
    });

    el.addEventListener('keydown', function(e) {
        if (e.key === 'Enter') {
            e.preventDefault();
            el.blur();
        } else if (e.key === 'Escape') {
            e.preventDefault();
            var prev = (window._projectNameBeforeEdit || 'פרויקט חדש').trim() || 'פרויקט חדש';
            el.textContent = prev;
            el.blur();
        }
    });

    el.addEventListener('paste', function(e) {
        e.preventDefault();
        var text = ((e.clipboardData || window.clipboardData).getData('text') || '').replace(/\s+/g, ' ').trim();
        if (text.length > 80) text = text.slice(0, 80);
        if (document.queryCommandSupported && document.queryCommandSupported('insertText')) {
            document.execCommand('insertText', false, text);
        } else {
            el.textContent = text;
        }
    });

    el.addEventListener('input', function() {
        if ((el.textContent || '').length > 80) {
            el.textContent = el.textContent.slice(0, 80);
            var range = document.createRange();
            range.selectNodeContents(el);
            range.collapse(false);
            var sel = window.getSelection();
            if (sel) { sel.removeAllRanges(); sel.addRange(range); }
        }
    });
})();