// ==========================================
// kitchen-preset.js
// Base kitchen run preset (admin-only UI).
// Loaded after state.js in index.html.
// ==========================================

const KIT_WIDTH  = 200;
const KIT_HEIGHT = 88;
const KIT_DEPTH  = 56;
const KIT_UNIT_W = 60;
const KIT_PLINTH = 10; // c9-ish
const KIT_UPPER_H = 70;
const KIT_UPPER_D = 35;
const KIT_UPPER_Y = 145; // floor → bottom of upper (tutorial)
/** Temporary kitchen quote: ₪ per linear meter (customer price). Appliances not priced. */
const KIT_PRICE_PER_METER = 1300;
window.KIT_PRICE_PER_METER = KIT_PRICE_PER_METER;

/**
 * Leading stone / porcelain / quartz countertop brands commonly sold in Israel (UI examples).
 * texture = seamless stone slab map; one image covers KIT_STONE_SLAB_CM of real worktop.
 */
window.KITCHEN_COUNTERTOP_BRANDS = [
    { id: 'caesarstone', label: 'אבן קיסר', kind: 'מניפה (96)', colorHex: 0xe8e3d9, texture: 'textures/caesarstone/thumbs/5144.jpg', slab: { w: 305, d: 144 } },
    { id: 'silestone', label: 'Silestone', kind: 'קוורץ', colorHex: 0xf2efe8, texture: 'textures/countertops/warm_white_quartz.jpg' },
    { id: 'dekton', label: 'Dekton', kind: 'פורצלן', colorHex: 0xc8cbcf, texture: 'textures/countertops/grey_porcelain.jpg' },
    { id: 'neolith', label: 'Neolith', kind: 'פורצלן', colorHex: 0xf5f5f3, texture: 'textures/countertops/statuario_marble.jpg' },
    { id: 'laminam', label: 'Laminam', kind: 'פורצלן', colorHex: 0xebe4d8, texture: 'textures/countertops/travertine_beige.jpg' },
    { id: 'infinity', label: 'Infinity', kind: 'פורצלן', colorHex: 0xdde1e5, texture: 'textures/countertops/grey_marble.jpg' },
    { id: 'sensa', label: 'Sensa', kind: 'שיש טבעי', colorHex: 0xd4c4a8, texture: 'textures/countertops/beige_granite.jpg' },
    { id: 'corian', label: 'Corian', kind: 'אקריל', colorHex: 0xf7f7f5, texture: 'textures/countertops/solid_white.jpg' },
    { id: 'compac', label: 'Compac', kind: 'קוורץ', colorHex: 0xefe8dc, texture: 'textures/countertops/cream_quartz.jpg' },
    { id: 'technistone', label: 'Technistone', kind: 'קוורץ', colorHex: 0xd5d2cc, texture: 'textures/countertops/grey_speckle_quartz.jpg' }
];
window.KIT_STONE_SLAB_CM = { w: 300, d: 150 };
// Back-compat alias if anything still reads the old name
window.KITCHEN_BRAND_EXAMPLES = window.KITCHEN_COUNTERTOP_BRANDS;

/** Near-zero width for the empty corner stub — wide stubs left a visible gap beside the main run. */
const KIT_CORNER_STUB_W = 0.2;

function _getKitWing() {
    // Prefer the active arm (center / left / right) so +60 extends the selected L leg
    if (typeof getWing === 'function') {
        const aw = getWing();
        if (aw && !aw._isUpperUnit) {
            // Empty corner stub is only an L anchor — +60 / delete must hit the L arm
            if (aw.kitchenCornerL && (!aw.columns || !aw.columns.length) && state.activeWing === 'center') {
                if (state.wings.right && state.wings.right.kitchenCornerL) return state.wings.right;
                if (state.wings.left && state.wings.left.kitchenCornerL) return state.wings.left;
            }
            return aw;
        }
    }
    return state && state.wings && state.wings.center ? state.wings.center : null;
}

/**
 * Before mutating units: if the active wing is the empty corner stub, make the
 * L arm that _getKitWing redirects to the real active wing, so the state proxy,
 * selection indices and sidebar all point at the same wing.
 */
function _kitResolveActiveWing() {
    // Editing a wall row: unit add / remove / resize act on that row, which then stops following its base
    const uuKey = state && state._activeUpperUnit;
    if (uuKey && state.wings && state.wings[uuKey]) {
        state.wings[uuKey].kitFollow = false;
        return state.wings[uuKey];
    }
    const target = _getKitWing();
    if (!target || !state || !state.wings || state._activeUpperUnit) return target;
    if (state.wings[state.activeWing] === target) return target;
    if (state.activeWing === 'full_corner_right' || state.activeWing === 'full_corner_left') return target;
    const id = Object.keys(state.wings).find(function(k) { return state.wings[k] === target; });
    if (!id) return target;
    state.activeWing = id;
    state.selection = { colIndex: -1, rows: [] };
    state.activeEditCol = -1;
    if (typeof syncSidebarToWing === 'function') syncSidebarToWing();
    return target;
}

/** Smallest kitchen carcass/filler width the UI may set (cm). */
const KIT_MIN_COL_W = 15;
window.KIT_MIN_COL_W = KIT_MIN_COL_W;
const KIT_MAX_COL_W = 150;

/**
 * Columns with no carcass of their own: a filler (front strip only) or an open
 * appliance niche (e.g. dishwasher slot). The run still reserves the 2 wall slots.
 */
window._kitColIsCarcassless = function(col) {
    return !!(col && state && state.presetId === 'kitchen' &&
        (col.kitUnitType === 'filler' || col.kitUnitType === 'openGap'));
};

/** Visible face width of a kitchen column (carcass width + its two side-wall slots). */
window._kitColFaceWidth = function(col, t) {
    t = t != null ? t : _kitThickness();
    return Math.round(((col && col.width) || KIT_UNIT_W) * 10 + 2 * t * 10) / 10;
};

window._kitMinColW = function(col) {
    return (col && col.kitUnitType === 'filler') ? 1 : KIT_MIN_COL_W;
};

/** Standard kitchen carcass widths (cm) offered in the add menu and quick edit. */
window.KIT_UNIT_WIDTHS = [30, 40, 45, 50, 60, 80, 90, 100, 120];

/** Width used by the next "+ יחידה" (session-wide, defaults to 60). */
window._kitNextUnitW = KIT_UNIT_W;

/** Wide bays get a door pair, narrow bays a single leaf. */
function _kitFitDoorsToWidth(col) {
    if (!col) return;
    const w = col.width || KIT_UNIT_W;
    (col.doors || []).forEach(function(d) {
        if (!d) return;
        if (w >= 80 && (d.type === 'left' || d.type === 'right')) d.type = 'double';
        else if (w < 50 && d.type === 'double') d.type = 'left';
    });
}

function _kitClampUnitW(w) {
    w = Math.round(Number(w));
    if (!isFinite(w) || w <= 0) return KIT_UNIT_W;
    return Math.max(KIT_MIN_COL_W, Math.min(KIT_MAX_COL_W, w));
}

window._kitSetNextUnitW = function(w) {
    window._kitNextUnitW = _kitClampUnitW(w);
    _kitSyncAddButtonsLabel();
    return window._kitNextUnitW;
};

function _kitSyncAddButtonsLabel() {
    const w = window._kitNextUnitW || KIT_UNIT_W;
    ['btn-kitchen-add-unit', 'mobile-btn-kitchen-add-unit'].forEach(function(id) {
        const btn = document.getElementById(id);
        if (btn) btn.innerHTML = '<i class="fa-solid fa-plus"></i> הוסף יחידה (' + w + ')';
    });
    ['kitchen-unit-width-sel', 'mobile-kitchen-unit-width-sel'].forEach(function(id) {
        const sel = document.getElementById(id);
        if (!sel) return;
        if (!sel.options.length) {
            window.KIT_UNIT_WIDTHS.forEach(function(v) {
                const o = document.createElement('option');
                o.value = String(v);
                o.textContent = v + ' ס"מ';
                sel.appendChild(o);
            });
            const custom = document.createElement('option');
            custom.value = 'custom';
            custom.textContent = 'רוחב אחר...';
            sel.appendChild(custom);
        }
        const hasStd = window.KIT_UNIT_WIDTHS.indexOf(w) >= 0;
        let extra = sel.querySelector('option[data-extra]');
        if (!hasStd) {
            if (!extra) {
                extra = document.createElement('option');
                extra.setAttribute('data-extra', '1');
                sel.insertBefore(extra, sel.querySelector('option[value="custom"]'));
            }
            extra.value = String(w);
            extra.textContent = w + ' ס"מ';
        } else if (extra) {
            extra.remove();
        }
        sel.value = String(w);
    });
}

/** Toggle a front-colour end panel on one end of a kitchen run (active wing by default). */
window._kitToggleEndPanel = function(side, wingId) {
    if (!window._isKitchenPreset || !window._isKitchenPreset()) return;
    const aw = (typeof getWing === 'function') ? getWing() : null;
    const wing = wingId ? (state.wings && state.wings[wingId])
        : ((aw && aw._isUpperUnit) ? aw : _kitResolveActiveWing());
    if (!wing) return;
    const key = side === 'left' ? 'kitEndPanelLeft' : 'kitEndPanelRight';
    wing[key] = !wing[key];
    if (!wing[key]) delete wing[key];
    _kitSyncEndPanelButtons();
    if (typeof buildCabinet === 'function') buildCabinet();
    if (typeof calculatePrice === 'function') calculatePrice();
    if (typeof saveHistoryState === 'function') saveHistoryState();
};

function _kitSyncEndPanelButtons() {
    const wing = (typeof getWing === 'function') ? getWing() : null;
    [['left', 'kitEndPanelLeft'], ['right', 'kitEndPanelRight']].forEach(function(p) {
        const on = !!(wing && wing[p[1]]);
        ['btn-kitchen-endpanel-' + p[0], 'mobile-btn-kitchen-endpanel-' + p[0]].forEach(function(id) {
            const btn = document.getElementById(id);
            if (!btn) return;
            btn.classList.toggle('active', on);
            btn.setAttribute('aria-pressed', on ? 'true' : 'false');
        });
    });
}

/** New kitchens get professional worktop/plinth defaults; existing projects keep legacy values. */
function _kitEnsureSettings() {
    const c = state.wings && state.wings.center;
    if (!c) return null;
    if (!c.kitchenSettings) c.kitchenSettings = Object.assign({}, window.KIT_SETTINGS_NEW);
    return c.kitchenSettings;
}

/** Like _kitEnsureSettings, but an older kitchen keeps rendering exactly as before (legacy values). */
function _kitEnsureSettingsKeep() {
    const c = state.wings && state.wings.center;
    if (!c) return null;
    if (!c.kitchenSettings) c.kitchenSettings = Object.assign({}, window.KIT_SETTINGS_LEGACY);
    return c.kitchenSettings;
}

function _kitBaseWings() {
    return Object.keys(state.wings || {}).filter(function(id) {
        const w = state.wings[id];
        return w && id.indexOf('upperUnit_') !== 0 && !w._isUpperUnit && w.kitchenRole !== 'upper';
    }).map(function(id) { return state.wings[id]; });
}

/** Kitchen-wide setting: worktopT | worktopOverhang | backsplash | plinthSetback | plinthH */
window._kitSetSetting = function(key, value) {
    if (!window._isKitchenPreset || !window._isKitchenPreset()) return;
    const ks = _kitEnsureSettings();
    if (!ks) return;
    const num = parseFloat(value);
    if (key === 'plinthH') {
        if (!(num > 0)) return;
        _kitBaseWings().forEach(function(w) { w.plinthHeight = num; });
        const aw = (typeof getWing === 'function') ? getWing() : null;
        if (aw && aw.plinthHeight != null) state.plinthHeight = aw.plinthHeight;
    } else if (key === 'backsplash') {
        ks.backsplash = (value === 'full') ? 'full' : (num > 0 ? num : 0);
    } else if (key === 'upperMode' || key === 'cooktopFuel') {
        ks[key] = String(value || '');
        if (key === 'upperMode') {
            // Re-fit wall rows to ceiling/crown/standard
            Object.keys(state.wings || {}).forEach(function(k) {
                const uu = state.wings[k];
                if (k.indexOf('upperUnit_') === 0 && uu && uu._isUpperUnit && uu.kitFollow !== false) {
                    uu._kitFollowSig = null;
                }
            });
        }
    } else {
        if (!isFinite(num)) return;
        ks[key] = num;
    }
    _kitSyncSettingsUI();
    if (typeof buildCabinet === 'function') buildCabinet();
    if (typeof calculatePrice === 'function') calculatePrice();
    if (typeof saveHistoryState === 'function') saveHistoryState();
};

function _kitSyncSettingsUI() {
    const ks = window._kitSettings();
    const base = _kitBaseWings();
    const vals = {
        worktopT: ks.worktopT,
        worktopOverhang: ks.worktopOverhang == null ? 'legacy' : ks.worktopOverhang,
        backsplash: ks.backsplash || 0,
        plinthSetback: ks.plinthSetback,
        plinthH: base.length ? base[0].plinthHeight : KIT_PLINTH,
        upperH: ks.upperH || KIT_UPPER_H,
        upperMode: ks.upperMode || 'standard',
        cooktopFuel: ks.cooktopFuel || 'gas'
    };
    document.querySelectorAll('select[data-kit-set]').forEach(function(sel) {
        const v = String(vals[sel.getAttribute('data-kit-set')]);
        if (!Array.from(sel.options).some(function(o) { return o.value === v; })) {
            const o = document.createElement('option');
            o.value = v;
            o.textContent = v === 'legacy' ? 'צמוד לגוף' : v;
            sel.appendChild(o);
        }
        sel.value = v;
    });
}

/** Room height used for ceiling / crown upper modes (cm). */
function _kitRoomH() {
    const h = Number(window._roomHeight);
    return (h > 200 && h < 400) ? h : 260;
}

/** Effective wall-cabinet carcass height for current upperMode. */
function _kitEffectiveUpperH(parent) {
    const ks = window._kitSettings ? window._kitSettings() : null;
    const mode = (ks && ks.upperMode) || 'standard';
    const baseH = (parent && parent.globalHeight) || KIT_HEIGHT;
    const gap = Math.max(20, KIT_UPPER_Y - baseH);
    if (mode === 'ceiling') {
        return Math.max(60, Math.min(140, Math.round(_kitRoomH() - baseH - gap - 1)));
    }
    return (ks && ks.upperH) || KIT_UPPER_H;
}

/** Crown fascia height above wall cabinets (0 when not in crown mode). */
function _kitCrownH(parent, upperH) {
    const ks = window._kitSettings ? window._kitSettings() : null;
    if (!ks || ks.upperMode !== 'crown') return 0;
    const baseH = (parent && parent.globalHeight) || KIT_HEIGHT;
    const gap = Math.max(20, KIT_UPPER_Y - baseH);
    const H = upperH != null ? upperH : ((ks && ks.upperH) || KIT_UPPER_H);
    return Math.max(0, Math.round(_kitRoomH() - baseH - gap - H));
}

/** Sidebar width <select> handler ("custom" prompts for a free width). */
window._kitOnUnitWidthSelect = function(sel) {
    if (!sel) return;
    if (sel.value === 'custom') {
        const raw = window.prompt('רוחב יחידה בס"מ (' + KIT_MIN_COL_W + '-' + KIT_MAX_COL_W + ')', String(window._kitNextUnitW || KIT_UNIT_W));
        if (raw == null || raw === '') { _kitSyncAddButtonsLabel(); return; }
        window._kitSetNextUnitW(raw);
        return;
    }
    window._kitSetNextUnitW(sel.value);
};

/** Quick edit: snap the selected kitchen unit to a standard (or custom) width. */
window._kitSetSelectedUnitWidth = function(value) {
    if (!window._isKitchenPreset || !window._isKitchenPreset()) return;
    const idx = (state.activeEditCol >= 0) ? state.activeEditCol
        : ((state.selection && state.selection.colIndex >= 0) ? state.selection.colIndex : -1);
    if (idx < 0 || !state.columns || !state.columns[idx]) return;
    let w = value;
    if (value === 'custom') {
        const raw = window.prompt('רוחב יחידה בס"מ (' + KIT_MIN_COL_W + '-' + KIT_MAX_COL_W + ')', String(Math.round(state.columns[idx].width)));
        if (raw == null || raw === '') { window._kitSyncQeWidthSelect(); return; }
        w = raw;
    }
    const isFiller = state.columns[idx].kitUnitType === 'filler';
    if (isFiller) {
        // Filler width is the visible strip; the carcass slot is 2 walls narrower
        const face = Math.max(3, Math.min(30, Math.round(Number(w)) || 5));
        state.columns[idx].width = Math.max(1, Math.round((face - 2 * _kitThickness()) * 10) / 10);
        window._kitchenCommitRunWidth(state.wings[state.activeWing]);
        if (typeof window._refreshAfterColumnWidthLayout === 'function') window._refreshAfterColumnWidthLayout();
        if (typeof updateQuickEditPanelUI === 'function') updateQuickEditPanelUI();
        window._kitSyncQeWidthSelect();
        return;
    }
    w = _kitClampUnitW(w);
    if (typeof window._setColumnWidthCm === 'function') window._setColumnWidthCm(idx, w);
    else state.columns[idx].width = w;
    _kitFitDoorsToWidth(state.columns[idx]);
    if (typeof window._refreshAfterColumnWidthLayout === 'function') window._refreshAfterColumnWidthLayout();
    if (typeof updateQuickEditPanelUI === 'function') updateQuickEditPanelUI();
    window._kitSyncQeWidthSelect();
};

window._kitSyncQeWidthSelect = function() {
    const sel = document.getElementById('qe-kitchen-width-sel');
    if (!sel) return;
    const idx = (state.activeEditCol >= 0) ? state.activeEditCol
        : ((state.selection && state.selection.colIndex >= 0) ? state.selection.colIndex : -1);
    const col = idx >= 0 && state.columns ? state.columns[idx] : null;
    if (!sel.options.length) {
        window.KIT_UNIT_WIDTHS.forEach(function(v) {
            const o = document.createElement('option');
            o.value = String(v);
            o.textContent = String(v);
            sel.appendChild(o);
        });
        const custom = document.createElement('option');
        custom.value = 'custom';
        custom.textContent = 'אחר...';
        sel.appendChild(custom);
    }
    let extra = sel.querySelector('option[data-extra]');
    const w = !col ? KIT_UNIT_W
        : Math.round(col.kitUnitType === 'filler' ? window._kitColFaceWidth(col) : col.width);
    if (window.KIT_UNIT_WIDTHS.indexOf(w) < 0) {
        if (!extra) {
            extra = document.createElement('option');
            extra.setAttribute('data-extra', '1');
            sel.insertBefore(extra, sel.querySelector('option[value="custom"]'));
        }
        extra.value = String(w);
        extra.textContent = String(w);
    } else if (extra) {
        extra.remove();
    }
    sel.value = String(w);
};

/** Shrink legacy empty stubs (width≈56) so the ר sits flush against adjacent runs. */
window._normalizeKitchenCornerStub = function() {
    if (!window._isKitchenPreset || !window._isKitchenPreset()) return false;
    const cw = state && state.wings && state.wings.center;
    if (!cw || !cw.kitchenCornerL) return false;
    if (cw.columns && cw.columns.length) return false;
    if (cw.width != null && cw.width <= 1) return false;
    const prevW = cw.width;
    cw.width = KIT_CORNER_STUB_W;
    if (state.activeWing === 'center') {
        try { state.columns = []; } catch (e) { /* proxy */ }
    }
    // Pull the corner toward its space neighbor by ~half the removed stub width
    if (prevW > 10 && typeof window._getSpacePairInfo === 'function' && typeof window._setSpaceOffset === 'function') {
        const info = window._getSpacePairInfo();
        if (info && info.count >= 2 && info.activeSlot > 0) {
            const side = (state.wings.right && state.wings.right.kitchenCornerL) ? 'right'
                : (state.wings.left && state.wings.left.kitchenCornerL) ? 'left' : null;
            const cur = (typeof window._spaceOffsetForSlot === 'function')
                ? window._spaceOffsetForSlot(info.activeSlot) : { x: 0, y: 0, z: 0 };
            const dx = (prevW - KIT_CORNER_STUB_W) / 2;
            const nextX = (cur.x || 0) - (side === 'left' ? -dx : dx);
            window._setSpaceOffset(nextX, cur.y || 0, {
                z: cur.z || 0,
                rot: cur.rot || 0,
                silent: true
            });
        }
    }
    return true;
};

/** True when this kitchen cabinet is a full L (ר) corner with a side arm. */
window._isKitchenCornerL = function() {
    if (!window._isKitchenPreset || !window._isKitchenPreset()) return false;
    const cw = state && state.wings && state.wings.center;
    if (!cw || !cw.kitchenCornerL) return false;
    return !!(state.wings.left || state.wings.right);
};

function _kitInitColumnsOnWing(wing, opts) {
    if (!wing) return;
    opts = opts || {};
    const t = wing.thickness || _kitThickness();
    const n = Math.max(1, opts.numCols != null ? opts.numCols : 2);
    const unitH = opts.height != null ? opts.height : KIT_HEIGHT;
    const topPanel = opts.topPanel !== false;
    const noPlinth = !!opts.noPlinth;
    const cols = [];
    for (let i = 0; i < n; i++) {
        const col = typeof _blankColumn === 'function'
            ? _blankColumn(KIT_UNIT_W, null)
            : {
                type: 'normal', width: KIT_UNIT_W, height: unitH,
                shelves: 0, splitY: null, shelvesY: [], compartments: [], doors: []
            };
        col.width = KIT_UNIT_W;
        col.height = unitH;
        col.topPanel = topPanel;
        col.sinkPanel = false;
        col.noPlinth = noPlinth;
        col.spaceBottomPanel = !!opts.spaceBottomPanel;
        col.floorOffset = 0;
        if (typeof distributeShelves === 'function') distributeShelves(col);
        cols.push(col);
    }
    wing.columns = cols;
    wing.width = window._kitchenTotalWidth(n, KIT_UNIT_W, t);
}

/** Build a kitchen side arm for the L corner (ר). */
function _makeKitchenCornerArm(side, opts) {
    opts = opts || {};
    const c = state.wings.center;
    const w = typeof createWingData === 'function' ? createWingData() : {};
    w.globalHeight = (c && c.globalHeight) || KIT_HEIGHT;
    w.depth = (c && c.depth) || KIT_DEPTH;
    w.thickness = (c && c.thickness) || 1.7;
    w.plinthHeight = KIT_PLINTH;
    w.boardMaterial = 'sandwich';
    w.cabinetModel = 'c9';
    w.cabinetTypeId = 'c9';
    w.kitchenRole = 'corner';
    w.kitchenCornerL = true;
    // Israeli-typical kitchen corner: full L corner carcass with shelves
    w.wingPosition = 'full_corner';
    w.fullCorner = {
        size: 90,
        shelves: 1,
        shelvesY: [],
        compartments: []
    };
    w.slidingDoor = w.slidingDoor || {};
    w.slidingDoor.enabled = false;
    w.orderOpts = Object.assign({}, w.orderOpts || {}, { levelingFeet: 'yes' });
    const src = opts.host || c || {};
    ['materialBody', 'materialInternal', 'materialExternal', 'materialOpenCell', 'materialBack',
        'materialTopPanel', 'handleType', 'handleStyle', 'handleVariant', 'ridingColor', 'countertopBrand'
    ].forEach(function(f) {
        if (src[f] !== undefined) w[f] = JSON.parse(JSON.stringify(src[f]));
    });
    // No return units by default — only the full corner; user extends with +60
    const nArm = opts.numCols != null ? opts.numCols : 0;
    if (nArm <= 0) {
        w.columns = [];
        w.width = (w.fullCorner && w.fullCorner.size) || 90;
    } else {
        _kitInitColumnsOnWing(w, { numCols: nArm, height: KIT_HEIGHT, topPanel: true });
    }
    if (typeof window._distributeFullCornerShelves === 'function') {
        window._distributeFullCornerShelves(w);
    }
    return w;
}

function _applyKitDim(dim, value) {
    // Width never goes through updateDim for kitchen — that path rescales units.
    if (dim === 'width') {
        const cw = _getKitWing();
        if (!cw) return;
        if (!cw.columns || !cw.columns.length) cw.width = value;
        window._kitchenCommitRunWidth(cw);
        return;
    }
    if (typeof updateDim === 'function') {
        updateDim(dim, null, value);
        return;
    }
    const cw = _getKitWing();
    if (!cw) return;
    if (dim === 'height') cw.globalHeight = value;
    if (dim === 'depth') cw.depth = value;
}

function _kitThickness() {
    const cw = _getKitWing();
    return (cw && cw.thickness) || (state && state.thickness) || 1.7;
}

/** Each kitchen unit is a separate carcass → 2 side walls per unit (double wall between units). */
window._kitchenWallCount = function(numCols) {
    const n = Math.max(1, numCols || 1);
    return 2 * n;
};

window._kitchenTotalWidth = function(numCols, unitW, thickness) {
    const n = Math.max(1, numCols || 1);
    const t = thickness != null ? thickness : _kitThickness();
    const uw = unitW != null ? unitW : KIT_UNIT_W;
    return Math.round((n * uw + window._kitchenWallCount(n) * t) * 10) / 10;
};

/** Total run width from actual column carcass widths (double side walls per unit). */
window._kitchenWidthFromColumns = function(cols, thickness) {
    const list = Array.isArray(cols) ? cols : [];
    const t = thickness != null ? thickness : _kitThickness();
    if (!list.length) return 0;
    const inner = list.reduce(function(sum, col) {
        return sum + ((col && col.width) || KIT_UNIT_W);
    }, 0);
    return Math.round((inner + window._kitchenWallCount(list.length) * t) * 10) / 10;
};

window._kitchenGapBetweenUnits = function() {
    return 2 * _kitThickness();
};

/**
 * Commit kitchen run width from columns without proportional rescale.
 * Wardrobe updateDim rescale was crushing fixed 60cm units.
 */
window._kitchenCommitRunWidth = function(wing) {
    wing = wing || _getKitWing();
    if (!wing) return 0;
    const t = wing.thickness || _kitThickness();
    const cols = wing.columns || [];
    let newW;
    if (!cols.length) {
        newW = wing.kitchenCornerL ? KIT_CORNER_STUB_W : (KIT_UNIT_W + 2 * t);
    } else {
        newW = window._kitchenWidthFromColumns(cols, t);
    }
    wing.width = newW;
    try {
        const wEl = document.getElementById('inp-width');
        const nEl = document.getElementById('inp-num-width');
        const pill = document.getElementById('dim-pill-width');
        const mobile = document.getElementById('mobile-inp-num-width');
        if (wEl) wEl.value = newW;
        if (nEl) nEl.value = newW;
        if (pill) pill.value = Math.round(newW);
        if (mobile) mobile.value = newW;
    } catch (e) { /* DOM may be unavailable during early init */ }
    return newW;
};

function _kitInitColumns(opts) {
    opts = opts || {};
    const cw = opts.wing || _getKitWing();
    if (!cw) return;
    const t = _kitThickness();
    const n = Math.max(1, opts.numCols != null ? opts.numCols : 3);
    const unitH = opts.height != null ? opts.height : KIT_HEIGHT;
    const topPanel = opts.topPanel !== false;
    const noPlinth = !!opts.noPlinth;
    const cols = [];
    for (let i = 0; i < n; i++) {
        const col = typeof _blankColumn === 'function'
            ? _blankColumn(KIT_UNIT_W, null)
            : {
                type: 'normal', width: KIT_UNIT_W, height: unitH,
                shelves: 0, splitY: null, shelvesY: [], compartments: [], doors: []
            };
        col.width = KIT_UNIT_W;
        col.height = unitH;
        col.topPanel = topPanel;
        col.sinkPanel = false;
        col.noPlinth = noPlinth;
        col.spaceBottomPanel = !!opts.spaceBottomPanel;
        col.floorOffset = 0;
        if (typeof distributeShelves === 'function') distributeShelves(col);
        cols.push(col);
    }
    cw.columns = cols;
    window._kitchenCommitRunWidth(cw);
    if (typeof _syncColumnCountInputs === 'function') _syncColumnCountInputs(n);
}

window._isKitchenPreset = function() {
    return !!(state && state.presetId === 'kitchen');
};

window._kitchenRole = function() {
    if (!window._isKitchenPreset()) return null;
    const cw = _getKitWing();
    return (cw && cw.kitchenRole) || 'base';
};

window._isKitchenUpper = function() {
    return window._kitchenRole() === 'upper';
};

window._isKitchenCorner = function() {
    return window._kitchenRole() === 'corner';
};

/** Shared kitchen carcass setup (base / upper / corner / extra base in space). */
window._configureKitchenCarcass = function(role, opts) {
    opts = opts || {};
    role = role || 'base';
    if (!window._kitchenAdminUnlocked) {
        if (typeof _showToast === 'function') _showToast('Preset מטבח זמין רק למנהל מערכת', 3500);
        return false;
    }
    // The L anchor is always the center wing; never let the stub redirect hit an existing arm.
    const cw = (role === 'corner' && state.wings && state.wings.center) ? state.wings.center : _getKitWing();
    if (!cw) return false;

    state.presetId = 'kitchen';
    cw.kitchenRole = role;
    cw.cabinetModel = 'c9';
    cw.cabinetTypeId = 'c9';
    cw.boardMaterial = 'sandwich';
    cw.slidingDoor = cw.slidingDoor || {};
    cw.slidingDoor.enabled = false;
    // Kitchen base/corner: leveling feet under carcass + external kick plinth (order note)
    if (role !== 'upper') {
        cw.orderOpts = Object.assign({}, cw.orderOpts || {}, { levelingFeet: 'yes' });
        if (typeof window._syncOrderOptsUI === 'function') window._syncOrderOptsUI();
        _kitEnsureSettings();
    }

    if (opts.host) {
        ['materialBody', 'materialInternal', 'materialExternal', 'materialOpenCell', 'materialBack',
            'handleType', 'handleStyle', 'handleVariant', 'ridingColor', 'thickness', 'countertopBrand'
        ].forEach(function(f) {
            if (opts.host[f] !== undefined) cw[f] = JSON.parse(JSON.stringify(opts.host[f]));
        });
    }

    const plinthSel = document.getElementById('inp-plinth');
    if (plinthSel) {
        plinthSel.value = typeof window.cabinetTypeSelectValue === 'function'
            ? window.cabinetTypeSelectValue('c9')
            : 'c9';
    }
    const boardSel = document.getElementById('inp-board-mat');
    if (boardSel) {
        boardSel.value = 'sandwich';
        boardSel.disabled = true;
    }
    const mobileBoard = document.getElementById('mobile-inp-board-mat');
    if (mobileBoard) {
        mobileBoard.value = 'sandwich';
        mobileBoard.disabled = true;
    }

    if (role === 'upper') {
        cw.plinthHeight = 0;
        const hostW = opts.host && opts.host.width > 0 ? opts.host.width : KIT_WIDTH;
        const t = _kitThickness();
        const n = Math.max(1, Math.round(hostW / (KIT_UNIT_W + 2 * t)) || 3);
        _applyKitDim('height', KIT_UPPER_H);
        _applyKitDim('depth', KIT_UPPER_D);
        _kitInitColumns({
            numCols: n,
            height: KIT_UPPER_H,
            topPanel: false,
            noPlinth: true,
            spaceBottomPanel: true
        });
    } else if (role === 'corner') {
        // Center anchors the L; may keep an existing straight run or stay an empty stub.
        cw.plinthHeight = KIT_PLINTH;
        cw.kitchenCornerL = true;
        _applyKitDim('height', KIT_HEIGHT);
        _applyKitDim('depth', KIT_DEPTH);
        if (opts.columns && opts.columns.length) {
            // In-place convert: keep the cabinets the user already built
            cw.columns = JSON.parse(JSON.stringify(opts.columns));
            window._kitchenCommitRunWidth(cw);
            if (typeof _syncColumnCountInputs === 'function') _syncColumnCountInputs(cw.columns.length);
        } else {
            const nCorner = opts.numCols != null ? opts.numCols : 0;
            if (nCorner <= 0) {
                cw.columns = [];
                // Tiny stub so only the full-corner L is visible and sits flush next to adjacent runs.
                cw.kitchenCornerL = true;
                window._kitchenCommitRunWidth(cw);
                if (typeof _syncColumnCountInputs === 'function') _syncColumnCountInputs(0);
            } else {
                _kitInitColumns({ wing: cw, numCols: nCorner, height: KIT_HEIGHT, topPanel: true });
            }
        }
    } else {
        cw.plinthHeight = KIT_PLINTH;
        _applyKitDim('height', KIT_HEIGHT);
        _applyKitDim('depth', KIT_DEPTH);
        if (opts.matchHostWidth && opts.host && opts.host.width > 0) {
            const t = _kitThickness();
            const n = Math.max(1, Math.round(opts.host.width / (KIT_UNIT_W + 2 * t)) || 3);
            _kitInitColumns({ numCols: n, height: KIT_HEIGHT, topPanel: true });
        } else {
            _kitInitColumns({ numCols: opts.numCols || 3, height: KIT_HEIGHT, topPanel: true });
        }
    }
    return true;
};

window._applyKitchenPreset = function() {
    if (!window._configureKitchenCarcass('base', { numCols: 3 })) {
        if (state) state.presetId = 'linear';
        return;
    }
    // Straight base run — clear any leftover L arms
    if (state.wings) {
        state.wings.left = null;
        state.wings.right = null;
        if (typeof _hideWingTab === 'function') {
            _hideWingTab('left');
            _hideWingTab('right');
        }
    }
    const cw0 = _getKitWing();
    if (cw0) delete cw0.kitchenCornerL;
    _applyKitchenRoomView();
    _updateKitchenSectionUI();
    if (typeof window._syncKitchenApplianceToolbar === 'function') {
        window._syncKitchenApplianceToolbar();
    }
};

/**
 * Convert the current kitchen cabinet into a corner L (in place).
 * Does NOT add a second space cabinet next to the existing run.
 */
window._kitchenMakeCorner = function() {
    if (!window._kitchenAdminUnlocked) {
        if (typeof _showToast === 'function') _showToast('Preset מטבח זמין רק למנהל מערכת', 3500);
        return;
    }
    const old = document.getElementById('_corner-side-popup');
    if (old) old.remove();
    const popup = document.createElement('div');
    popup.id = '_corner-side-popup';
    popup.className = 'corner-side-popup';
    popup.innerHTML =
        '<div class="corner-side-popup-title">פינת מטבח — ר מלאה עם מדפים</div>' +
        '<div class="corner-side-popup-btns">' +
        '<button type="button" data-side="right"><i class="fa-solid fa-arrow-right"></i> ר ימין</button>' +
        '<button type="button" data-side="left"><i class="fa-solid fa-arrow-left"></i> ר שמאל</button>' +
        '</div>' +
        '<button type="button" class="corner-side-popup-cancel">ביטול</button>';
    document.body.appendChild(popup);
    const close = function() {
        popup.remove();
        document.removeEventListener('mousedown', outside, true);
    };
    const outside = function(e) { if (!popup.contains(e.target)) close(); };
    popup.querySelectorAll('button[data-side]').forEach(function(b) {
        b.addEventListener('click', function() {
            close();
            const side = b.dataset.side === 'left' ? 'left' : 'right';
            // Convert the main run in place — never wipe existing units
            if (state.wings && state.wings.center) {
                state.activeWing = 'center';
                if (typeof syncSidebarToWing === 'function') syncSidebarToWing();
            }
            const host = (state.wings && state.wings.center) || _getKitWing();
            const cols = host && host.columns && host.columns.length
                ? JSON.parse(JSON.stringify(host.columns))
                : [];
            if (typeof window._configureKitchenCornerL === 'function') {
                window._configureKitchenCornerL(side, {
                    host: host,
                    columns: cols
                });
            }
            if (typeof buildCabinet === 'function') buildCabinet();
            if (typeof calculatePrice === 'function') calculatePrice();
            if (typeof saveHistoryState === 'function') saveHistoryState();
            if (typeof window._updateKitchenSectionUI === 'function') window._updateKitchenSectionUI();
            if (typeof window._syncKitchenApplianceToolbar === 'function') window._syncKitchenApplianceToolbar();
        });
    });
    popup.querySelector('.corner-side-popup-cancel').addEventListener('click', close);
    setTimeout(function() { document.addEventListener('mousedown', outside, true); }, 0);
};

/**
 * Kitchen corner (ר): full corner with shelves (IL standard).
 * Pass opts.columns to keep an existing straight run on center; arm stays empty for +60.
 * Fresh space kitchenCorner uses empty stub (no columns).
 */
window._configureKitchenCornerL = function(side, opts) {
    opts = opts || {};
    side = side === 'left' ? 'left' : 'right';
    const preserved = opts.columns && opts.columns.length
        ? JSON.parse(JSON.stringify(opts.columns))
        : null;
    const armCols = opts.armCols != null ? opts.armCols : 0;
    if (!window._configureKitchenCarcass('corner', {
        host: opts.host,
        columns: preserved || undefined,
        numCols: preserved ? preserved.length : (opts.numCols != null ? opts.numCols : 0)
    })) return false;

    const cw = state.wings.center;
    if (cw) {
        cw.kitchenRole = 'corner';
        cw.kitchenCornerL = true;
        cw.kitchenCornerSide = side;
        // Carcass may have cleared/rebuilt — restore exact units if we had them
        if (preserved && preserved.length) {
            cw.columns = preserved;
            if (typeof window._kitchenCommitRunWidth === 'function') {
                window._kitchenCommitRunWidth(cw);
            }
        }
    }

    // Clear opposite arm only when replacing / switching sides — not when building a U
    // (keepOtherArm) or when the other side is already a kitchen L return.
    const other = side === 'left' ? 'right' : 'left';
    const otherWing = state.wings[other];
    const otherIsKitL = !!(otherWing && otherWing.kitchenCornerL && otherWing.wingPosition === 'full_corner');
    if (otherWing && !opts.keepOtherArm && !otherIsKitL) {
        state.wings[other] = null;
        if (typeof _hideWingTab === 'function') _hideWingTab(other);
    } else if (otherWing && !opts.keepOtherArm && otherIsKitL && opts.replaceOtherArm) {
        state.wings[other] = null;
        if (typeof _hideWingTab === 'function') _hideWingTab(other);
    }

    const arm = _makeKitchenCornerArm(side, { host: opts.host || cw, numCols: armCols });
    arm.kitchenCornerSide = side;
    state.wings[side] = arm;
    if (typeof _showWingTab === 'function') _showWingTab(side);

    // Keep focus on the preserved run when converting in place; otherwise the L arm
    const hasRun = !!(cw && cw.columns && cw.columns.length);
    state.activeWing = hasRun ? 'center' : side;
    state.viewMode = '3d';
    window._forceCameraAnim = true;
    window._corner3dCamPositioned = false;
    if (typeof syncSidebarToWing === 'function') syncSidebarToWing();
    if (typeof _showToast === 'function') {
        _showToast(hasRun
            ? 'פינת ר נוספה — היחידות הקיימות נשמרו. הוסיפו יחידות לזרוע עם +'
            : 'פינת ר מלאה עם מדפים — הוסיפו יחידות עם + להמשך הזרועות', 4000);
    }
    return true;
};

/** Linear meters of the active kitchen (all arms). */
window._kitchenLinearMeters = function() {
    if (!window._isKitchenPreset || !window._isKitchenPreset()) return 0;
    let cm = 0;
    const _meterKeys = Object.keys(state.wings || {}).filter(function(k) {
        return k === 'center' || k === 'left' || k === 'right' || k.indexOf('gLeg_') === 0;
    });
    _meterKeys.forEach(function(s) {
        const w = state.wings && state.wings[s];
        if (!w) return;
        // Empty corner stub is only an L anchor — do not bill its width
        if (s === 'center' && w.kitchenCornerL && (!w.columns || !w.columns.length)) return;
        // Full-corner / G-leg: count L block + return units (empty arm stores size as width only once)
        if ((w.wingPosition === 'full_corner' || w.wingPosition === 'g_leg') && w.fullCorner) {
            const fc = w.fullCorner.size || 90;
            const hasCols = !!(w.columns && w.columns.length);
            cm += hasCols ? (fc + (w.width || 0)) : fc;
            return;
        }
        cm += w.width || 0;
    });
    return Math.round((cm / 100) * 100) / 100;
};

window.KIT_UPPER_Y = KIT_UPPER_Y;
window.KIT_UPPER_H = KIT_UPPER_H;
window.KIT_UPPER_D = KIT_UPPER_D;

/** Kitchen room scenery: hide bedroom furniture. Do not change floor — kitchens may use parquet or tile. */
function _applyKitchenRoomView() {
    if (!window._kitchenRoomSnapshot) {
        window._kitchenRoomSnapshot = {
            bedVisible: window._bedVisible !== false,
            chairVisible: window._chairVisible !== false
        };
    }
    window._bedVisible = false;
    window._chairVisible = false;
    if (typeof window._updateRoomPropsUI === 'function') window._updateRoomPropsUI();
    _syncKitchenRoomFurnitureUI();
    if (typeof _buildRoom === 'function' && window._roomVisible) _buildRoom();
    else if (typeof buildCabinet === 'function') buildCabinet();
}

function _leaveKitchenRoomView() {
    const snap = window._kitchenRoomSnapshot;
    if (!snap) return;
    window._kitchenRoomSnapshot = null;
    window._bedVisible = snap.bedVisible !== false;
    window._chairVisible = snap.chairVisible !== false;
    if (typeof window._updateRoomPropsUI === 'function') window._updateRoomPropsUI();
    _syncKitchenRoomFurnitureUI();
    if (typeof _buildRoom === 'function' && window._roomVisible) _buildRoom();
    else if (typeof buildCabinet === 'function') buildCabinet();
}

function _syncKitchenRoomFurnitureUI() {
    const isKit = window._isKitchenPreset && window._isKitchenPreset();
    ['room-btn-toggle-bed', 'room-btn-toggle-chair', 'bed-handles', 'room-props-row'].forEach(function(id) {
        const el = document.getElementById(id);
        if (!el) return;
        if (id === 'room-props-row') {
            // room-props-row also depends on room visibility — only force-hide in kitchen
            if (isKit) el.style.display = 'none';
            return;
        }
        el.style.display = isKit ? 'none' : '';
    });
}

window._applyKitchenRoomView = _applyKitchenRoomView;
window._leaveKitchenRoomView = _leaveKitchenRoomView;

window._kitchenAddUnit = function(side, width) {
    if (!window._isKitchenPreset()) return;
    const cw = _kitResolveActiveWing();
    if (!cw) return;
    side = side === 'left' ? 'left' : 'right';
    const unitW = _kitClampUnitW(width != null ? width : window._kitNextUnitW);
    if (!Array.isArray(cw.columns)) cw.columns = [];
    const liveCols = cw.columns;
    const template = liveCols.length
        ? (side === 'left' ? liveCols[0] : liveCols[liveCols.length - 1])
        : null;
    const newCol = typeof _blankColumn === 'function'
        ? _blankColumn(unitW, template)
        : {
            type: 'normal', width: unitW, height: cw.globalHeight || KIT_HEIGHT,
            shelves: 0, splitY: null, shelvesY: [], compartments: [], doors: [],
            floorOffset: 0, topPanel: true, sinkPanel: false, noPlinth: false
        };
    newCol.width = unitW;
    _kitFitDoorsToWidth(newCol);
    newCol.sinkPanel = false;
    newCol.height = cw.globalHeight || KIT_HEIGHT;
    // Preserve upper-unit flags — do not force base plinth/worktop onto wall cabinets
    const isUpper = cw.kitchenRole === 'upper' ||
        (typeof window._isKitchenUpper === 'function' && window._isKitchenUpper());
    if (isUpper) {
        newCol.topPanel = false;
        newCol.noPlinth = true;
        newCol.spaceBottomPanel = true;
    } else {
        newCol.topPanel = true;
        newCol.noPlinth = false;
        newCol.spaceBottomPanel = false;
    }

    cw.columns = side === 'left' ? [newCol].concat(liveCols) : liveCols.concat([newCol]);
    // Prepending shifts every existing unit one slot right
    if (side === 'left') {
        if (state.selection && state.selection.colIndex >= 0) state.selection.colIndex += 1;
        if (state.activeEditCol >= 0) state.activeEditCol += 1;
    }
    // Keep unit carcass widths intact — grow the run by 2 side walls + unit
    window._kitchenCommitRunWidth(cw);

    if (typeof _fixEdgeColumnMerges === 'function') _fixEdgeColumnMerges();
    if (typeof _syncColumnCountInputs === 'function') _syncColumnCountInputs(cw.columns.length);
    _updateKitchenSectionUI();
    if (typeof buildCabinet === 'function') buildCabinet();
    if (typeof calculatePrice === 'function') calculatePrice();
    if (typeof saveHistoryState === 'function') saveHistoryState();
};

/** Remove one kitchen unit by column index (middle units allowed — run stays one cabinet). */
window._kitchenRemoveUnitAt = function(idx) {
    if (!window._isKitchenPreset()) return false;
    const cw = _kitResolveActiveWing();
    if (!cw || !cw.columns) return false;
    const cols = cw.columns;
    if (cols.length <= 1) {
        if (typeof _showToast === 'function') _showToast('חייבת להישאר לפחות יחידה אחת', 3000);
        return false;
    }
    idx = parseInt(idx, 10);
    if (isNaN(idx) || idx < 0 || idx >= cols.length) return false;

    cw.columns = cols.slice(0, idx).concat(cols.slice(idx + 1));
    window._kitchenCommitRunWidth(cw);

    // Clear selection so UI doesn't point at a removed column
    if (state.selection) {
        if (state.selection.colIndex === idx) {
            state.selection = { colIndex: -1, rows: [] };
        } else if (state.selection.colIndex > idx) {
            state.selection.colIndex -= 1;
        }
    }
    if (state.activeEditCol === idx) state.activeEditCol = -1;
    else if (state.activeEditCol > idx) state.activeEditCol -= 1;

    if (typeof _fixEdgeColumnMerges === 'function') _fixEdgeColumnMerges();
    if (typeof _syncColumnCountInputs === 'function') _syncColumnCountInputs(cw.columns.length);
    _updateKitchenSectionUI();
    if (typeof window._syncKitchenDeleteSelectedUI === 'function') window._syncKitchenDeleteSelectedUI();
    if (typeof updateQuickEditPanelUI === 'function') updateQuickEditPanelUI();
    if (typeof buildCabinet === 'function') buildCabinet();
    if (typeof calculatePrice === 'function') calculatePrice();
    if (typeof saveHistoryState === 'function') saveHistoryState();
    return true;
};

/** Remove the currently selected kitchen unit (any position in the run). */
window._kitchenRemoveSelectedUnit = function() {
    if (!window._isKitchenPreset()) return;
    let idx = -1;
    if (state.selection && state.selection.colIndex >= 0) idx = state.selection.colIndex;
    else if (state.activeEditCol >= 0) idx = state.activeEditCol;
    if (idx < 0) {
        if (typeof _showToast === 'function') {
            _showToast('בחרו יחידה (לחיצה על העמודה) ואז מחקו אותה', 3500);
        }
        return;
    }
    window._kitchenRemoveUnitAt(idx);
};

window._kitchenRemoveUnit = function(side) {
    if (!window._isKitchenPreset()) return;
    const cw = _kitResolveActiveWing();
    if (!cw || !cw.columns || cw.columns.length <= 1) {
        if (typeof _showToast === 'function') _showToast('חייבת להישאר לפחות יחידה אחת', 3000);
        return;
    }
    // Prefer deleting the selected unit when one is selected
    const sel = (state.selection && state.selection.colIndex >= 0)
        ? state.selection.colIndex
        : (state.activeEditCol >= 0 ? state.activeEditCol : -1);
    if (sel >= 0 && sel < cw.columns.length) {
        window._kitchenRemoveUnitAt(sel);
        return;
    }
    side = side === 'left' ? 'left' : 'right';
    const idx = side === 'left' ? 0 : cw.columns.length - 1;
    window._kitchenRemoveUnitAt(idx);
};

window._syncKitchenDeleteSelectedUI = function() {
    const isKit = window._isKitchenPreset && window._isKitchenPreset();
    const hasSel = isKit && (
        (state.selection && state.selection.colIndex >= 0) ||
        (state.activeEditCol >= 0)
    );
    const qeGroup = document.getElementById('qe-kitchen-delete-group');
    if (qeGroup) qeGroup.style.display = hasSel ? '' : 'none';
    if (hasSel) window._kitSyncQeWidthSelect();
    if (typeof window._syncKitchenCutleryQE === 'function') window._syncKitchenCutleryQE();
    ['btn-kitchen-remove-selected', 'mobile-btn-kitchen-remove-selected'].forEach(function(id) {
        const btn = document.getElementById(id);
        if (!btn) return;
        btn.style.display = isKit ? 'inline-flex' : 'none';
        btn.disabled = !hasSel;
        btn.style.opacity = hasSel ? '1' : '0.45';
        btn.title = hasSel
            ? 'מחק את היחידה הנבחרת מהשורה'
            : 'בחרו יחידה בהדמיה כדי למחוק אותה';
    });
};

/** External-drawer compartments on a column that can take a cutlery-top layout (≥2 fronts). */
function _kitColCutleryDrawerComps(col) {
    if (!col || !Array.isArray(col.compartments)) return [];
    return col.compartments.filter(function(c) {
        return c && c.type === 'external_drawers' && (c.count | 0) >= 2;
    });
}

/** Show/hide + active state for the quick-edit cutlery toggle. */
window._syncKitchenCutleryQE = function() {
    const group = document.getElementById('qe-cutlery-group');
    const btn = document.getElementById('qe-btn-cutlery');
    const label = document.getElementById('qe-cutlery-label');
    if (!group || !btn) return;
    const isKit = window._isKitchenPreset && window._isKitchenPreset();
    const idx = (state.activeEditCol >= 0) ? state.activeEditCol
        : (state.selection && state.selection.colIndex >= 0 ? state.selection.colIndex : -1);
    const col = (idx >= 0 && state.columns) ? state.columns[idx] : null;
    const comps = _kitColCutleryDrawerComps(col);
    const show = !!(isKit && comps.length);
    group.style.display = show ? '' : 'none';
    if (!show) return;
    const on = comps.some(function(c) { return !!c.cutleryTop; });
    btn.classList.toggle('active', on);
    btn.setAttribute('aria-pressed', on ? 'true' : 'false');
    btn.title = on
        ? 'כבוי → מגירות שוות גובה'
        : 'הפעלה → מגירה עליונה נמוכה למגש סכו״ם';
    if (label) label.textContent = on ? 'ביטול מגירת סכו״ם' : 'מגירת סכו״ם';
};

/** Toggle cutlery-top on the selected kitchen column's external drawers. */
window._kitToggleCutleryDrawer = function() {
    if (!(window._isKitchenPreset && window._isKitchenPreset())) return;
    const idx = (state.activeEditCol >= 0) ? state.activeEditCol
        : (state.selection && state.selection.colIndex >= 0 ? state.selection.colIndex : -1);
    if (idx < 0 || !state.columns || !state.columns[idx]) return;
    const comps = _kitColCutleryDrawerComps(state.columns[idx]);
    if (!comps.length) return;
    const turnOn = !comps.some(function(c) { return !!c.cutleryTop; });
    comps.forEach(function(c) {
        if (turnOn) {
            c.cutleryTop = true;
            delete c.heights;
        } else {
            delete c.cutleryTop;
            delete c.heights; // equal fronts
        }
    });
    if (typeof buildCabinet === 'function') buildCabinet();
    if (typeof calculatePrice === 'function') calculatePrice();
    if (typeof updateQuickEditPanelUI === 'function') updateQuickEditPanelUI();
    if (typeof saveHistoryState === 'function') saveHistoryState();
};

function _syncKitchenModeClass() {
    const isKit = window._isKitchenPreset && window._isKitchenPreset();
    if (document.body) document.body.classList.toggle('kitchen-mode', !!isKit);
}

function _updateKitchenSectionUI() {
    const isKit = window._isKitchenPreset();
    _syncKitchenModeClass();
    // Kitchen must stay in free edit — wing-edit isolates an arm and drops cell overlays
    if (isKit && state && state.wingEditMode && typeof window.confirmWingEdit === 'function') {
        window.confirmWingEdit();
    }
    const section = document.getElementById('kitchen-section');
    if (section) section.style.display = isKit ? '' : 'none';

    const kitTabs = document.getElementById('kitchen-unit-tabs');
    if (kitTabs) kitTabs.style.display = isKit ? '' : 'none';
    const mKitTabs = document.getElementById('mobile-kitchen-unit-tabs');
    if (mKitTabs) mKitTabs.style.display = isKit ? '' : 'none';
    // Space-cab tabs stay available in kitchen (upper / corner / extra runs)

    const bathSection = document.getElementById('bathroom-section');
    if (isKit && bathSection) bathSection.style.display = 'none';

    const boardSel = document.getElementById('inp-board-mat');
    if (boardSel) {
        if (isKit) {
            boardSel.value = 'sandwich';
            boardSel.disabled = true;
        } else if (state && state.presetId !== 'bathroom') {
            boardSel.disabled = false;
        }
    }
    const mobileBoard = document.getElementById('mobile-inp-board-mat');
    if (mobileBoard) {
        if (isKit) {
            mobileBoard.value = 'sandwich';
            mobileBoard.disabled = true;
        } else if (state && state.presetId !== 'bathroom') {
            mobileBoard.disabled = false;
        }
    }

    const boardMatRow = document.getElementById('board-mat-row');
    if (boardMatRow) {
        const hideBoard = isKit || (state && state.presetId === 'bathroom');
        boardMatRow.style.display = hideBoard ? 'none' : '';
    }
    const plinthGrid = document.getElementById('plinth-placement-grid');
    if (plinthGrid && isKit) plinthGrid.style.display = 'none';
    else if (plinthGrid && state && state.presetId !== 'bathroom' && state.presetId !== 'writing-desk') {
        plinthGrid.style.display = '';
    }

    const suSection = document.getElementById('side-unit-section');
    if (suSection && isKit) suSection.style.display = 'none';
    const cuSection = document.getElementById('corner-unit-section');
    if (cuSection && isKit) cuSection.style.display = 'none';

    // Hide equal-column redistribute controls; kitchen uses +60 add-unit buttons
    const headerCols = document.getElementById('header-columns-card');
    if (headerCols) headerCols.style.display = isKit ? 'none' : '';
    const mobileCols = document.getElementById('mobile-columns-block');
    if (mobileCols) mobileCols.style.display = isKit ? 'none' : '';
    if (isKit) {
        _kitSyncAddButtonsLabel();
        _kitSyncEndPanelButtons();
        _kitSyncSettingsUI();
        _kitSyncUpperUI();
    }

    const cw = _getKitWing();
    const nUnits = (cw && cw.columns) ? cw.columns.length : 0;
    let nTotal = nUnits;
    if (window._isKitchenCornerL && window._isKitchenCornerL()) {
        nTotal = 0;
        ['center', 'left', 'right'].forEach(function(s) {
            const w = state.wings && state.wings[s];
            if (w && w.columns) nTotal += w.columns.length;
        });
    }
    ['kitchen-unit-count', 'kitchen-unit-count-header'].forEach(function(id) {
        const countEl = document.getElementById(id);
        if (countEl) countEl.textContent = String(nTotal || 0);
    });
    const kitHint = document.getElementById('kitchen-l-hint');
    if (kitHint) {
        const isL = window._isKitchenCornerL && window._isKitchenCornerL();
        kitHint.style.display = isL ? '' : 'none';
    }
    // Base-height band warnings are handled by the live kit-validate panel

    if (typeof window._syncKitchenApplianceToolbar === 'function') {
        window._syncKitchenApplianceToolbar();
    }
    if (typeof window._syncKitchenDeleteSelectedUI === 'function') {
        window._syncKitchenDeleteSelectedUI();
    }
    _syncKitchenCountertopBrandsPanel();
    if (isKit) {
        // Keep bedroom furniture hidden; never force a floor kind
        if (window._bedVisible !== false || window._chairVisible !== false) {
            _applyKitchenRoomView();
        } else {
            _syncKitchenRoomFurnitureUI();
        }
    } else {
        _syncKitchenRoomFurnitureUI();
        const brandPanel = document.getElementById('kitchen-countertop-brands-panel');
        if (brandPanel) brandPanel.style.display = 'none';
        if (typeof window._kitValidateAndShow === 'function') window._kitValidateAndShow();
    }
}

function _kitCountertopBrandId() {
    const cw = _getKitWing();
    return (cw && cw.countertopBrand) || (state && state.countertopBrand) || '';
}

function _syncKitchenCountertopBrandsPanel() {
    const panel = document.getElementById('kitchen-countertop-brands-panel');
    if (!panel) return;
    const isKit = window._isKitchenPreset && window._isKitchenPreset();
    const role = window._kitchenRole ? window._kitchenRole() : 'base';
    const onTopTab = !!(state && state.activeColorPart === 'materialTopPanel');
    const show = isKit && onTopTab && role !== 'upper';
    panel.style.display = show ? '' : 'none';
    if (show) _renderKitchenBrandExamples();
}

function _renderKitchenBrandExamples() {
    const host = document.getElementById('kitchen-brand-examples');
    if (!host) return;
    const brands = window.KITCHEN_COUNTERTOP_BRANDS || [];
    if (host.dataset.ready !== 'countertop-v3') {
        host.innerHTML = brands.map(function(b) {
            const thumb = b.texture
                ? '<img src="' + b.texture + '" alt="" style="width:22px;height:22px;border-radius:5px;object-fit:cover;border:1px solid rgba(0,0,0,0.12);flex-shrink:0;">'
                : '<span style="width:22px;height:22px;border-radius:5px;background:#' +
                    (b.colorHex != null ? b.colorHex.toString(16).padStart(6, '0') : 'ddd') +
                    ';border:1px solid rgba(0,0,0,0.12);flex-shrink:0;"></span>';
            return '<button type="button" class="kit-brand-chip" data-brand="' + b.id + '" ' +
                'onclick="window._setKitchenCountertopBrand(\'' + b.id + '\')" ' +
                'title="' + (b.kind || 'משטח') + '" ' +
                'style="padding:5px 9px;border-radius:10px;border:1.5px solid var(--border);background:var(--bg-light);' +
                'color:var(--text-dark);font-size:0.72rem;font-weight:700;cursor:pointer;font-family:inherit;display:inline-flex;align-items:center;gap:6px;">' +
                thumb + b.label +
                (b.kind ? '<span style="font-size:0.62rem;font-weight:600;opacity:0.65;">' + b.kind + '</span>' : '') +
                '</button>';
        }).join('');
        host.dataset.ready = 'countertop-v3';
    }
    const current = _kitCountertopBrandId();
    const isCsModel = typeof current === 'string' && current.indexOf('cs_') === 0;
    const csEntry = isCsModel ? _findCaesarstoneBrand(current) : null;
    host.querySelectorAll('.kit-brand-chip').forEach(btn => {
        const isCsBtn = btn.dataset.brand === 'caesarstone';
        const on = btn.dataset.brand === current || (isCsBtn && isCsModel);
        btn.classList.toggle('active', on);
        btn.style.borderColor = on ? 'var(--accent)' : 'var(--border)';
        btn.style.background = on ? 'rgba(99,102,241,0.12)' : 'var(--bg-light)';
        btn.style.color = on ? 'var(--accent)' : 'var(--text-dark)';
        if (isCsBtn) {
            const img = btn.querySelector('img');
            const sub = btn.querySelector('span');
            if (csEntry) {
                if (img) img.src = csEntry.thumb || csEntry.texture;
                if (sub) sub.textContent = csEntry.code + ' ' + csEntry.name;
            } else {
                if (img) img.src = 'textures/caesarstone/thumbs/5144.jpg';
                if (sub) sub.textContent = 'מניפה (' + ((window.CAESARSTONE_CATALOG || []).length || 96) + ')';
            }
        }
    });
}

function _findCaesarstoneBrand(brandId) {
    if (!brandId || typeof brandId !== 'string' || brandId.indexOf('cs_') !== 0) return null;
    const list = window.CAESARSTONE_CATALOG || [];
    const hit = list.find(function(x) { return x.id === brandId; });
    if (!hit) return null;
    return {
        id: hit.id,
        code: hit.code,
        name: hit.name,
        label: 'אבן קיסר ' + hit.code + ' ' + hit.name,
        kind: hit.material || 'קוורץ',
        finish: hit.finish || 'polished',
        slab: hit.slab || { w: 305, d: 144 },
        texture: hit.texture,
        thumb: hit.thumb,
        colorHex: 0xe8e6e1
    };
}

function _kitApplyBrandToAllArms(brandId, clear) {
    ['center', 'left', 'right'].forEach(function(s) {
        const w = state && state.wings && state.wings[s];
        if (!w) return;
        if (clear) delete w.countertopBrand;
        else w.countertopBrand = brandId;
    });
}

window._setKitchenCountertopBrand = function(brandId) {
    if (!window._isKitchenPreset()) return;
    // Clicking the main Caesarstone chip opens the categorized Caesarstone catalog modal
    if (brandId === 'caesarstone' && typeof window.openCaesarstonePicker === 'function') {
        window.openCaesarstonePicker();
        return;
    }
    const brands = window.KITCHEN_COUNTERTOP_BRANDS || [];
    const hit = _findCaesarstoneBrand(brandId) || brands.find(b => b.id === brandId);
    if (!hit) return;
    const cw = _getKitWing();
    if (!cw) return;
    if (cw.countertopBrand === brandId && brandId.indexOf('cs_') !== 0) {
        _kitApplyBrandToAllArms(brandId, true);
        if (state) delete state.countertopBrand;
    } else {
        _kitApplyBrandToAllArms(brandId, false);
        if (state) state.countertopBrand = brandId;
        // Switch colors UI to משטח and clear competing material highlight
        state.activeColorPart = 'materialTopPanel';
        document.querySelectorAll('.part-tab-btn').forEach(b => {
            b.classList.toggle('active', b.getAttribute('data-part') === 'materialTopPanel');
        });
        document.querySelectorAll('.material-btn').forEach(b => b.classList.remove('active'));
    }
    _syncKitchenCountertopBrandsPanel();
    _renderKitchenBrandExamples();
    if (typeof buildCabinet === 'function') buildCabinet();
    if (typeof saveHistoryState === 'function') saveHistoryState();
};

window._clearKitchenCountertopBrand = function() {
    _kitApplyBrandToAllArms(null, true);
    if (state) delete state.countertopBrand;
    _renderKitchenBrandExamples();
};

window._kitchenCountertopBrand = function() {
    const id = _kitCountertopBrandId();
    return _findCaesarstoneBrand(id)
        || (window.KITCHEN_COUNTERTOP_BRANDS || []).find(b => b.id === id)
        || null;
};

window._kitchenBrandLabel = function(brandId) {
    const hit = _findCaesarstoneBrand(brandId)
        || (window.KITCHEN_COUNTERTOP_BRANDS || []).find(b => b.id === brandId);
    return hit ? hit.label : '';
};

/** Load / cache a repeating stone preview map for a brand example. */
window._kitchenBrandTexture = function(brand) {
    if (!brand || !brand.texture || typeof THREE === 'undefined') return null;
    if (!window._kitCtTexCache) window._kitCtTexCache = {};
    const key = brand.texture;
    const hit = window._kitCtTexCache[key];
    if (hit && hit.map) return hit.map;
    if (hit && hit.loading) return null;
    window._kitCtTexCache[key] = { loading: true, map: null };
    const loader = new THREE.TextureLoader();
    loader.load(brand.texture + (brand.texture.indexOf('?') >= 0 ? '' : '?v=20261204stone3'), function(tex) {
        tex.wrapS = THREE.RepeatWrapping;
        tex.wrapT = THREE.RepeatWrapping;
        tex.repeat.set(1, 1);
        if (window.renderer && window.renderer.capabilities) {
            tex.anisotropy = window.renderer.capabilities.getMaxAnisotropy();
        }
        // Do NOT set sRGBEncoding — engine uses linear pipeline so JPG bytes match source swatch colors
        window._kitCtTexCache[key] = { loading: false, map: tex };
        // Rebuild so the worktop picks up the loaded map
        if (window._isKitchenPreset && window._isKitchenPreset() && typeof buildCabinet === 'function') {
            buildCabinet();
        }
    }, undefined, function() {
        window._kitCtTexCache[key] = { loading: false, map: null };
    });
    return null;
};

/** Real daylight-balanced modern room HDRI (Poly Haven / HDRI Haven brown_photostudio_02, CC0) for glossy stone reflections. */
function _kitStoneEnvMap() {
    if (window._kitStoneEnvCache) return window._kitStoneEnvCache;
    if (typeof THREE === 'undefined' || !window.renderer) return window._studioEnvMap || null;
    if (!window._kitStoneEnvLoading) {
        window._kitStoneEnvLoading = true;
        try {
            const pmrem = new THREE.PMREMGenerator(window.renderer);
            pmrem.compileEquirectangularShader();
            new THREE.TextureLoader().load('images/hdri-room.jpg?v=20261204hdr2', function(hdrTex) {
                hdrTex.encoding = THREE.sRGBEncoding;
                const env = pmrem.fromEquirectangular(hdrTex).texture;
                hdrTex.dispose();
                pmrem.dispose();
                window._kitStoneEnvCache = env;
                window._kitStoneEnvLoading = false;
                if (window._kitCtMatCache) {
                    Object.keys(window._kitCtMatCache).forEach(function(k) {
                        const m = window._kitCtMatCache[k];
                        if (m && m.userData && m.userData.kitStone && m.userData.kitPolished) {
                            m.envMap = env;
                            m.needsUpdate = true;
                        }
                    });
                }
            }, undefined, function() {
                pmrem.dispose();
                window._kitStoneEnvLoading = false;
            });
        } catch (e) {
            window._kitStoneEnvLoading = false;
        }
    }
    return window._studioEnvMap || null;
}

/** Preview material for kitchen worktop when a countertop brand example is selected. */
window._kitchenCountertopMaterial = function(fallbackMat) {
    const brand = window._kitchenCountertopBrand && window._kitchenCountertopBrand();
    if (!brand || typeof THREE === 'undefined') return fallbackMat;
    if (!window._kitCtMatCache) window._kitCtMatCache = {};
    const map = window._kitchenBrandTexture(brand);
    const isPolished = brand.kind !== 'אקריל' && brand.finish !== 'matte';
    const key = brand.id + '-' + brand.colorHex + (isPolished ? '-p' : '-m') + (map ? '-tex' : '-solid');
    if (!window._kitCtMatCache[key]) {
        const env = isPolished ? _kitStoneEnvMap() : null;
        const mat = new THREE.MeshPhysicalMaterial({
            color: map ? (isPolished ? 0xd4d8de : 0xebebeb) : brand.colorHex,
            map: map || null,
            roughness: isPolished ? 0.14 : 0.82,
            metalness: isPolished ? 0.06 : 0.0,
            clearcoat: isPolished ? 1.0 : 0.0,
            clearcoatRoughness: isPolished ? 0.05 : 1.0,
            reflectivity: isPolished ? 1.0 : 0.0,
            envMap: isPolished ? env : null,
            envMapIntensity: isPolished ? 0.65 : 0.0
        });
        mat.userData.kitStone = true;
        mat.userData.kitPolished = isPolished;
        if (brand.slab) mat.userData.kitSlab = brand.slab;
        window._kitCtMatCache[key] = mat;
    } else {
        const mat = window._kitCtMatCache[key];
        const env = isPolished ? _kitStoneEnvMap() : null;
        if (map && mat.map !== map) {
            mat.map = map;
            mat.needsUpdate = true;
        }
        if (isPolished && env && mat.envMap !== env) {
            mat.envMap = env;
            mat.needsUpdate = true;
        }
    }
    return window._kitCtMatCache[key];
};

/**
 * Real-size planar UVs for stone worktops: every face is projected in centimetres
 * onto one KIT_STONE_SLAB_CM slab, so adjacent worktop pieces continue the same
 * pattern instead of restarting the texture per board.
 */
window._kitWorktopUV = function(mesh) {
    if (!mesh || !mesh.geometry || !mesh.material || !mesh.material.userData || !mesh.material.userData.kitStone) return false;
    const geo = mesh.geometry;
    const pos = geo.attributes.position;
    if (!pos) return false;
    if (!geo.attributes.normal) geo.computeVertexNormals();
    const nrm = geo.attributes.normal;
    let uv = geo.attributes.uv;
    if (!uv || uv.count !== pos.count) {
        uv = new THREE.BufferAttribute(new Float32Array(pos.count * 2), 2);
        geo.setAttribute('uv', uv);
    }
    const slab = (mesh.material.userData && mesh.material.userData.kitSlab) || window.KIT_STONE_SLAB_CM || { w: 300, d: 150 };
    const ox = mesh.position.x, oy = mesh.position.y, oz = mesh.position.z;
    for (let i = 0; i < pos.count; i++) {
        const x = pos.getX(i) + ox, y = pos.getY(i) + oy, z = pos.getZ(i) + oz;
        const ax = Math.abs(nrm.getX(i)), ay = Math.abs(nrm.getY(i)), az = Math.abs(nrm.getZ(i));
        if (ay >= ax && ay >= az) uv.setXY(i, x / slab.w, -z / slab.d);
        else if (az >= ax) uv.setXY(i, x / slab.w, y / slab.d);
        else uv.setXY(i, z / slab.w, y / slab.d);
    }
    uv.needsUpdate = true;
    return true;
};

// Kitchen mode: grow/shrink width instead of equal redistribute
(function() {
    const _origUpdateColumns = window.updateColumns;
    window.updateColumns = function(delta) {
        if (window._isKitchenPreset && window._isKitchenPreset()) {
            if (delta > 0) window._kitchenAddUnit('right');
            else if (delta < 0) window._kitchenRemoveUnit('right');
            return;
        }
        if (typeof _origUpdateColumns === 'function') return _origUpdateColumns(delta);
    };
})();

window._updateKitchenSectionUI = _updateKitchenSectionUI;
window._renderKitchenBrandExamples = _renderKitchenBrandExamples;
window._syncKitchenCountertopBrandsPanel = _syncKitchenCountertopBrandsPanel;

window._setKitchenPresetButtonsVisible = function(visible) {
    ['preset-btn-kitchen', 'mobile-preset-btn-kitchen'].forEach(function(id) {
        const el = document.getElementById(id);
        if (el) el.style.display = visible ? '' : 'none';
    });
};

/** One 60cm kitchen bay — optional appliance + door. */
function _kitMakeShowcaseCol(spec) {
    spec = spec || {};
    const baseH = KIT_HEIGHT;
    const unitW = spec.width > 0 ? spec.width : KIT_UNIT_W;
    const col = typeof _blankColumn === 'function'
        ? _blankColumn(unitW, null)
        : {
            type: 'normal', width: unitW, height: baseH,
            shelves: 0, splitY: null, shelvesY: [], compartments: [], doors: [],
            floorOffset: 0
        };
    col.width = unitW;
    col.height = baseH;
    col.topPanel = true;
    col.sinkPanel = false;
    col.noPlinth = false;
    col.floorOffset = 0;
    if (typeof distributeShelves === 'function') distributeShelves(col);
    if (!col.compartments || !col.compartments.length) {
        col.compartments = [{ type: 'empty' }];
    }
    const appliance = spec.appliance || null;
    if (appliance) {
        const comp = col.compartments[0];
        comp.type = 'empty';
        comp.appliances = [appliance];
        delete comp.partition;
        delete comp.partitions;
        delete comp.subCells;
        delete comp.tv;
        if (appliance === 'fridge') {
            col._kitFridgePrev = { height: baseH, topPanel: true };
            col.height = (window.KITCHEN_RULES && window.KITCHEN_RULES.dims && window.KITCHEN_RULES.dims.fridge)
                ? window.KITCHEN_RULES.dims.fridge.H : 177;
            col.topPanel = false;
        }
    }
    const blocksDoor = !!(appliance && window.KITCHEN_RULES && window.KITCHEN_RULES.blocksDoor
        && window.KITCHEN_RULES.blocksDoor[appliance]);
    if (spec.door && !blocksDoor && col.compartments.length) {
        col.doors = [{
            startRow: 0,
            endRow: Math.max(0, col.compartments.length - 1),
            // Single leaves wider than ~60 sag and hit the neighbour — use a pair
            type: (unitW >= 80 && (spec.door === 'left' || spec.door === 'right')) ? 'double' : spec.door
        }];
    } else {
        col.doors = [];
    }

    if (spec.kitUnitType === 'filler' || spec.kitUnitType === 'openGap') {
        col.kitUnitType = spec.kitUnitType;
        col.shelves = 0;
        col.shelvesY = [];
        col.doors = [];
        col.compartments = [{ type: 'empty', appliances: appliance ? [appliance] : undefined }];
        if (!appliance) delete col.compartments[0].appliances;
        if (spec.kitUnitType === 'filler') {
            // spec.width is the visible strip; the two reserved wall slots are part of it
            col.width = Math.max(1, Math.round((unitW - 2 * _kitThickness()) * 10) / 10);
        }
    }

    if (spec.kitUnitType === 'blindCorner' || spec.blindCorner) {
        // Space-corner style: deep drawer stack in a wide corner bay
        col.kitUnitType = 'blindCorner';
        col.kitBlindCorner = true;
        col.compartments = [{ type: 'external_drawers', count: Math.max(2, Math.min(4, (spec.drawers | 0) || 3)) }];
        col.shelves = 0;
        col.shelvesY = [];
        col.doors = [];
        col.topPanel = true;
    }

    if (spec.drawers && !spec.kitUnitType) {
        const n = Math.max(2, Math.min(5, spec.drawers | 0));
        const drawerComp = { type: 'external_drawers', count: n };
        // Only when explicitly requested — do not apply cutlery top to every drawer bay
        if (spec.cutleryTop) drawerComp.cutleryTop = true;
        if (Array.isArray(spec.drawerHeights) && spec.drawerHeights.length === n) {
            drawerComp.heights = spec.drawerHeights.slice();
        }
        col.compartments = [drawerComp];
        col.shelves = 0;
        col.shelvesY = [];
        col.doors = [];
    }

    if (spec.kitPrepZone) col.kitPrepZone = true;
    if (spec.tall) _kitShapeTallUnit(col, spec.tall, unitW);
    if (spec.cooktop) col.kitCooktop = true;
    return col;
}

/** Floor-to-upper-line tall unit: pantry (shelves, 2 door pairs) or oven housing. */
function _kitShapeTallUnit(col, kind, unitW) {
    const t = _kitThickness();
    const doorType = unitW >= 80 ? 'double' : 'left';
    const parent = (typeof getWing === 'function') ? getWing() : (state.wings && state.wings.center);
    const uH = _kitEffectiveUpperH(parent);
    col.height = KIT_UPPER_Y + uH;
    col.topPanel = false;
    col.kitTall = kind;
    if (kind === 'oven') {
        // Floor drawers · built-in oven niche (~60cm, eye level) · door cabinet above
        const ovenH = (window.KITCHEN_RULES && window.KITCHEN_RULES.dims && window.KITCHEN_RULES.dims.oven
            && window.KITCHEN_RULES.dims.oven.H) || 60;
        const drawerTop = Math.round((KIT_HEIGHT - 4) * 10) / 10;
        const ovenTop = Math.round((drawerTop + t + ovenH + 1) * 10) / 10;
        col.shelvesY = [drawerTop, Math.min(ovenTop, col.height - t - 35)];
        col.shelves = 2;
        col.compartments = [
            { type: 'external_drawers', count: 3 },
            { type: 'empty', appliances: ['oven'] },
            { type: 'empty' }
        ];
        col.doors = [{ startRow: 2, endRow: 2, type: doorType }];
        return;
    }
    col.shelves = 5;
    col.shelvesY = [];
    if (typeof distributeShelves === 'function') distributeShelves(col);
    const rows = (col.shelvesY || []).length + 1;
    col.compartments = [];
    for (let i = 0; i < rows; i++) col.compartments.push({ type: 'empty' });
    const lowerEnd = Math.max(0, Math.floor(rows / 2) - 1);
    col.doors = [
        { startRow: 0, endRow: lowerEnd, type: doorType },
        { startRow: lowerEnd + 1, endRow: rows - 1, type: doorType }
    ];
}

// ---- Kitchen wall cabinets (one upperUnit_<arm> row per base arm + the L corner above the ר) ----

window.KIT_UPPER_HEIGHTS = [60, 70, 80, 90];

function _kitUpperH() {
    const ks = window._kitSettings ? window._kitSettings() : null;
    return (ks && ks.upperH) || KIT_UPPER_H;
}

/** Base bay that rises into the wall-cabinet zone (fridge, pantry, oven tower) — no wall cabinet above it. */
function _kitIsTallBase(pc, parent) {
    if (!pc) return false;
    const gh = (parent && parent.globalHeight) || KIT_HEIGHT;
    if (pc._kitFridgePrev || pc.kitTall || (pc.height || gh) > gh + 20) return true;
    return (pc.compartments || []).some(function(c) {
        return c && Array.isArray(c.appliances) && c.appliances.indexOf('fridge') >= 0;
    });
}

/** True when this bay sits next to an L corner block (door-swing filler zone). */
function _kitIsCornerAdjacentCol(parentId, idx, colCount) {
    if (!state || !state.wings || !(colCount > 0) || idx < 0 || idx >= colCount) return false;
    const left = state.wings.left;
    const right = state.wings.right;
    const leftL = !!(left && left.kitchenCornerL && left.wingPosition === 'full_corner');
    const rightL = !!(right && right.kitchenCornerL && right.wingPosition === 'full_corner');
    if (parentId === 'left' && leftL) return idx === colCount - 1;
    if (parentId === 'right' && rightL) return idx === 0;
    if (parentId === 'center') {
        if (leftL && idx === 0) return true;
        if (rightL && idx === colCount - 1) return true;
    }
    return false;
}

function _kitUpperColSig(pc, parent, parentId, idx) {
    const n = (parent && parent.columns && parent.columns.length) || 0;
    const cornerFiller = !!(pc && pc.kitUnitType === 'filler' &&
        _kitIsCornerAdjacentCol(parentId || '', idx == null ? -1 : idx, n));
    const cookGap = !!(pc && pc.kitCooktop);
    return Math.round(((pc && pc.width) || KIT_UNIT_W) * 10) + (_kitIsTallBase(pc, parent) ? 'T' : '') +
        (pc && pc.kitUnitType === 'filler' ? (cornerFiller ? 'Fgap' : 'F') : '') +
        (cookGap ? 'CookGap' : '');
}

function _kitUpperShelfCount(h) {
    return h >= 80 ? 2 : 1;
}

/** One wall cabinet bay; keeps the user's shelves/doors from `prev` when its size still fits. */
function _kitMakeUpperCol(uu, width, H, kind, idx, prev) {
    const col = typeof _blankColumn === 'function'
        ? _blankColumn(width, null)
        : { type: 'normal', width: width, height: H, shelves: 0, splitY: null, shelvesY: [], compartments: [], doors: [] };
    col.width = width;
    col.height = H;
    col.topPanel = false;
    col.sinkPanel = false;
    col.noPlinth = true;
    col.spaceBottomPanel = true;
    col.floorOffset = 0;
    col.splitY = null;
    if (kind === 'gap' || kind === 'filler') {
        // Open slot above a tall bay / filler strip: keeps the row aligned with the base seams
        col.kitUnitType = kind === 'gap' ? 'openGap' : 'filler';
        col.shelves = 0;
        col.shelvesY = [];
        col.compartments = [{ type: 'empty' }];
        col.doors = [];
        return col;
    }
    const reuse = prev && !prev.kitUnitType && Math.abs((prev.height || 0) - H) < 0.5 &&
        Math.abs((prev.width || 0) - width) < 0.5;
    if (reuse) {
        ['shelves', 'shelvesY', 'compartments', 'doors', 'leds'].forEach(function(f) {
            if (prev[f] !== undefined) col[f] = JSON.parse(JSON.stringify(prev[f]));
        });
        return col;
    }
    col.shelves = _kitUpperShelfCount(H);
    col.shelvesY = [];
    if (typeof _distributeShelves === 'function') _distributeShelves(col, uu);
    const rows = (col.shelvesY || []).length + 1;
    col.compartments = [];
    for (let i = 0; i < rows; i++) col.compartments.push({ type: 'empty' });
    col.doors = [{
        startRow: 0,
        endRow: rows - 1,
        type: width >= 80 ? 'double' : ((idx % 2) ? 'left' : 'right')
    }];
    return col;
}

function _kitNewUpperWing(parent, parentId) {
    const uu = typeof createWingData === 'function' ? createWingData() : {};
    uu.globalHeight = _kitUpperH();
    uu.depth = KIT_UPPER_D;
    uu.thickness = parent.thickness || _kitThickness();
    uu.plinthHeight = 0;
    uu.boardMaterial = 'sandwich';
    uu.cabinetModel = 'c9';
    uu.cabinetTypeId = 'c9';
    uu.kitchenRole = 'upper';
    uu.hasDoors = true;
    uu.wingPosition = 'front';
    uu._isUpperUnit = true;
    uu._upperOffsetX = 0;
    uu._parentWingId = parentId;
    uu.kitFollow = true;
    uu.slidingDoor = { enabled: false };
    ['materialBody', 'materialInternal', 'materialExternal', 'materialOpenCell', 'materialBack',
        'handleType', 'handleStyle', 'handleVariant', 'ridingColor'
    ].forEach(function(f) {
        if (parent[f] !== undefined) uu[f] = JSON.parse(JSON.stringify(parent[f]));
    });
    return uu;
}

/**
 * Create or re-fit the wall cabinet row of a base arm so every bay sits exactly over its base bay
 * (same widths and seams, open slot above tall units, bottom on the KIT_UPPER_Y line, flush with the wall).
 */
window._kitSyncUpperRow = function(parentId, opts) {
    opts = opts || {};
    const parent = state.wings && state.wings[parentId];
    if (!parent || parent._isUpperUnit || !parent.columns || !parent.columns.length) return null;
    const key = 'upperUnit_' + parentId;
    let uu = state.wings[key];
    if (!uu) {
        if (!opts.create) return null;
        uu = _kitNewUpperWing(parent, parentId);
        state.wings[key] = uu;
    }
    const H = opts.height || _kitEffectiveUpperH(parent);
    const prevCols = uu.columns || [];
    uu.globalHeight = H;
    uu.thickness = parent.thickness || uu.thickness || _kitThickness();
    uu._upperGap = Math.max(20, KIT_UPPER_Y - (parent.globalHeight || KIT_HEIGHT));
    uu._kitCrownH = _kitCrownH(parent, H);
    uu.columns = parent.columns.map(function(pc, i) {
        const kind = _kitIsTallBase(pc, parent) ? 'gap'
            : (pc && (pc.kitUnitType === 'filler' || pc.kitUnitType === 'blindCorner') ? 'filler' : 'unit');
        // Blind corner / tall: open gap above; fillers stay as filler strips
        let upperKind = (pc && pc.kitUnitType === 'blindCorner') ? 'gap'
            : (pc && pc.kitUnitType === 'filler' ? 'filler' : kind);
        // Corner-adjacent base סוגרים must not leave orphan filler strips on the wall row
        // (especially after turning off פינה עליונה — empty corner + leftover סוגר).
        if (upperKind === 'filler' && _kitIsCornerAdjacentCol(parentId, i, parent.columns.length)) {
            upperKind = 'gap';
        }
        // Hood clearance: never put a wall cabinet directly above cooktop
        if (pc && pc.kitCooktop) upperKind = 'gap';
        return _kitMakeUpperCol(uu, (pc && pc.width) || KIT_UNIT_W, H, upperKind, i, prevCols[i]);
    });
    uu.width = window._kitchenWidthFromColumns(uu.columns, uu.thickness);
    const mode = (window._kitSettings && window._kitSettings().upperMode) || 'standard';
    uu._kitFollowSig = parent.columns.map(function(pc, i) {
        return _kitUpperColSig(pc, parent, parentId, i);
    }).join('|') + '@' + H + '@' + mode;
    return uu;
};

/** Called at the start of every build: rows that still follow their base arm re-fit to it. */
window._kitSyncFollowingUppers = function() {
    if (!state || state.presetId !== 'kitchen' || !state.wings) return;
    window._kitMigrateUppers();
    // Wall cabinets are a kitchen-wide choice: an arm that gains units gets its row too
    if (window._kitHasAnyUpper()) {
        _kitUpperParentIds().forEach(function(id) {
            if (!state.wings['upperUnit_' + id]) window._kitSyncUpperRow(id, { create: true });
        });
    }
    Object.keys(state.wings).forEach(function(k) {
        if (k.indexOf('upperUnit_') !== 0) return;
        const uu = state.wings[k];
        if (!uu || !uu._isUpperUnit || uu.kitFollow === false) return;
        const parentId = uu._parentWingId || k.replace(/^upperUnit_/, '');
        const parent = state.wings[parentId];
        if (!parent || !parent.columns || !parent.columns.length) {
            // Base arm emptied — its wall row has nothing to hang over
            if (state._activeUpperUnit === k) {
                state._activeUpperUnit = null;
                state._activeUpperUnitParent = null;
            }
            delete state.wings[k];
            return;
        }
        const H = _kitEffectiveUpperH(parent);
        const mode = (window._kitSettings && window._kitSettings().upperMode) || 'standard';
        const sig = parent.columns.map(function(pc, i) {
            return _kitUpperColSig(pc, parent, parentId, i);
        }).join('|') + '@' + H + '@' + mode;
        if (uu._kitFollowSig !== sig) {
            window._kitSyncUpperRow(parentId);
            return;
        }
        // Base unchanged but the bays no longer match it → the user resized the wall row itself
        const ucols = uu.columns || [];
        const drifted = ucols.length !== parent.columns.length || ucols.some(function(c, i) {
            return !c || Math.abs((c.width || 0) - ((parent.columns[i] && parent.columns[i].width) || KIT_UNIT_W)) > 0.5;
        });
        if (drifted) uu.kitFollow = false;
    });
};

/** Kitchen arms that can carry a wall row, in display order. */
function _kitUpperParentIds() {
    return ['center', 'left', 'right'].filter(function(id) {
        const w = state.wings && state.wings[id];
        return !!(w && w.columns && w.columns.length && (id === 'center' || w.kitchenCornerL));
    });
}

window._kitHasAnyUpper = function() {
    return Object.keys((state && state.wings) || {}).some(function(k) {
        return k.indexOf('upperUnit_') === 0 && state.wings[k] && state.wings[k]._isUpperUnit;
    });
};

function _kitCornerSides() {
    return ['left', 'right'].filter(function(s) {
        const w = state.wings && state.wings[s];
        return !!(w && w.kitchenCornerL && w.wingPosition === 'full_corner');
    });
}

/** Toggle wall cabinets for the whole kitchen (every arm + the L corner). */
window._kitToggleUppers = function(on) {
    if (!window._isKitchenPreset || !window._isKitchenPreset()) return;
    if (on == null) on = !window._kitHasAnyUpper();
    if (on) {
        _kitUpperParentIds().forEach(function(id) { window._kitSyncUpperRow(id, { create: true }); });
        _kitCornerSides().forEach(function(s) { delete state.wings[s].kitUpperCorner; });
        // L corner alone (no straight runs yet) still gets its wall corner
        if (!window._kitHasAnyUpper()) {
            _kitCornerSides().forEach(function(s) { state.wings[s].kitUpperCorner = true; });
        }
    } else {
        Object.keys(state.wings).forEach(function(k) {
            if (k.indexOf('upperUnit_') === 0) delete state.wings[k];
        });
        _kitCornerSides().forEach(function(s) { delete state.wings[s].kitUpperCorner; });
        if (state._activeUpperUnit && typeof window._exitUpperUnitEdit === 'function') {
            window._exitUpperUnitEdit();
        }
    }
    _kitSyncUpperUI();
    if (typeof buildCabinet === 'function') buildCabinet();
    if (typeof calculatePrice === 'function') calculatePrice();
    if (typeof saveHistoryState === 'function') saveHistoryState();
};

/** Toggle the L wall cabinet above the ר on its own. */
window._kitToggleUpperCorner = function() {
    const sides = _kitCornerSides();
    if (!sides.length) return;
    sides.forEach(function(s) {
        const fw = state.wings[s];
        const shown = typeof window._kitUpperCornerSource === 'function' && !!window._kitUpperCornerSource(s);
        if (shown) fw.kitUpperCorner = false;
        else if (window._kitHasAnyUpper()) delete fw.kitUpperCorner;
        else fw.kitUpperCorner = true;
    });
    // Re-fit wall rows so corner-adjacent סוגר strips clear when the L upper is off
    Object.keys(state.wings || {}).forEach(function(k) {
        const uu = state.wings[k];
        if (k.indexOf('upperUnit_') === 0 && uu && uu._isUpperUnit && uu.kitFollow !== false) {
            uu._kitFollowSig = null;
        }
    });
    _kitSyncUpperUI();
    if (typeof buildCabinet === 'function') buildCabinet();
    if (typeof calculatePrice === 'function') calculatePrice();
    if (typeof saveHistoryState === 'function') saveHistoryState();
};

/** Re-align a row the user customized back onto its base arm. */
window._kitRealignUppers = function() {
    Object.keys(state.wings || {}).forEach(function(k) {
        const uu = state.wings[k];
        if (k.indexOf('upperUnit_') !== 0 || !uu || !uu._isUpperUnit) return;
        uu.kitFollow = true;
        uu._kitFollowSig = null;
    });
    _kitSyncUpperUI();
    if (typeof buildCabinet === 'function') buildCabinet();
    if (typeof calculatePrice === 'function') calculatePrice();
    if (typeof saveHistoryState === 'function') saveHistoryState();
};

/** Wall cabinet height for every row, the L corner and the tall units that meet their top line. */
window._kitSetUpperHeight = function(h) {
    h = Math.round(Number(h));
    if (!(h >= 40 && h <= 120)) return;
    const ks = _kitEnsureSettingsKeep();
    if (!ks) return;
    ks.upperH = h;
    Object.keys(state.wings || {}).forEach(function(k) {
        const w = state.wings[k];
        if (!w || !w.columns) return;
        if (k.indexOf('upperUnit_') === 0 && w._isUpperUnit) {
            if (w.kitFollow !== false) { w._kitFollowSig = null; return; }
            w.globalHeight = h;
            w.columns.forEach(function(c) {
                if (!c || c.kitUnitType) return;
                c.height = h;
                c.shelves = _kitUpperShelfCount(h);
                if (typeof _distributeShelves === 'function') _distributeShelves(c, w);
                const rows = (c.shelvesY || []).length + 1;
                while (c.compartments.length < rows) c.compartments.push({ type: 'empty' });
                c.compartments.length = rows;
                (c.doors || []).forEach(function(d) { d.startRow = 0; d.endRow = rows - 1; });
            });
            return;
        }
        // Tall units end on the wall-cabinet top line
        w.columns.forEach(function(c) {
            if (c && c.kitTall) _kitShapeTallUnit(c, c.kitTall, c.width);
        });
    });
    _kitSyncSettingsUI();
    if (typeof buildCabinet === 'function') buildCabinet();
    if (typeof calculatePrice === 'function') calculatePrice();
    if (typeof saveHistoryState === 'function') saveHistoryState();
};

function _kitSyncUpperUI() {
    const on = window._kitHasAnyUpper() ||
        _kitCornerSides().some(function(s) { return state.wings[s].kitUpperCorner === true; });
    ['btn-kitchen-uppers', 'mobile-btn-kitchen-uppers'].forEach(function(id) {
        const b = document.getElementById(id);
        if (!b) return;
        b.classList.toggle('active', on);
        b.setAttribute('aria-pressed', on ? 'true' : 'false');
    });
    const hasCorner = _kitCornerSides().length > 0;
    const cornerOn = hasCorner && _kitCornerSides().some(function(s) {
        return typeof window._kitUpperCornerSource === 'function' && !!window._kitUpperCornerSource(s);
    });
    ['btn-kitchen-upper-corner', 'mobile-btn-kitchen-upper-corner'].forEach(function(id) {
        const b = document.getElementById(id);
        if (!b) return;
        b.style.display = (hasCorner && on) ? '' : 'none';
        b.classList.toggle('active', cornerOn);
    });
    const custom = Object.keys(state.wings || {}).some(function(k) {
        const w = state.wings[k];
        return k.indexOf('upperUnit_') === 0 && w && w._isUpperUnit && w.kitFollow === false;
    });
    ['btn-kitchen-upper-realign', 'mobile-btn-kitchen-upper-realign'].forEach(function(id) {
        const b = document.getElementById(id);
        if (b) b.style.display = custom ? '' : 'none';
    });
}
window._kitSyncUpperUI = _kitSyncUpperUI;

/**
 * Older kitchens: wall rows built before rows followed their base arm (fixed 60 bays,
 * wardrobe-style single bay, base depth) are re-fitted once on load.
 */
window._kitMigrateUppers = function() {
    if (!state || state.presetId !== 'kitchen' || !state.wings) return false;
    let changed = false;
    Object.keys(state.wings).forEach(function(k) {
        const uu = state.wings[k];
        if (k.indexOf('upperUnit_') !== 0 || !uu || !uu._isUpperUnit) return;
        if (uu.kitFollow !== undefined) return;
        const parentId = uu._parentWingId || k.replace(/^upperUnit_/, '');
        const parent = state.wings[parentId];
        if (!parent || !parent.columns || !parent.columns.length) return;
        uu.kitchenRole = 'upper';
        uu.kitFollow = true;
        if (!(uu.depth > 0) || uu.depth > 45) uu.depth = KIT_UPPER_D;
        const ks = _kitEnsureSettingsKeep();
        if (ks && ks.upperH == null) {
            const hs = (uu.columns || []).map(function(c) { return c && c.height; }).filter(function(h) { return h > 30; });
            ks.upperH = hs.length ? Math.max.apply(null, hs) : KIT_UPPER_H;
        }
        window._kitSyncUpperRow(parentId);
        changed = true;
    });
    return changed;
};

function _kitAttachShowcaseUpper(parentId) {
    return window._kitSyncUpperRow(parentId, { create: true });
}

function _kitApplyShowcaseMaterials(wing) {
    if (!wing) return;
    wing.boardMaterial = 'sandwich';
    wing.cabinetModel = 'c9';
    wing.cabinetTypeId = 'c9';
    wing.materialBody = wing.materialBody || 'white_matte';
    wing.materialInternal = wing.materialInternal || 'white_matte';
    wing.materialExternal = wing.materialExternal || 'white_matte';
    wing.materialOpenCell = wing.materialOpenCell || 'white_matte';
    wing.materialBack = wing.materialBack || 'white_matte';
    wing.handleType = 'standard';
    wing.handleStyle = 'pipe';
    wing.handleVariant = 'pipe_black';
    wing.hasDoors = true;
    wing.orderOpts = Object.assign({}, wing.orderOpts || {}, { levelingFeet: 'yes' });
}

/**
 * Build a complete ~4m × 4m L kitchen in place:
 * fridge · cabinet · oven · cabinet · dishwasher · sink · ר + return run,
 * wall uppers on both arms, coloured stone worktop.
 */
window._buildKitchenShowcase4x4 = function() {
    if (!window._kitchenAdminUnlocked) {
        if (typeof _showToast === 'function') _showToast('Preset מטבח זמין רק למנהל מערכת', 3500);
        return false;
    }
    if (typeof window._setKitchenPresetButtonsVisible === 'function') {
        window._setKitchenPresetButtonsVisible(true);
    }
    // Seed a kitchen carcass so wings / materials exist
    if (!window._configureKitchenCarcass('base', { numCols: 1 })) {
        if (typeof _showToast === 'function') _showToast('לא ניתן לבנות מטבח לדוגמה', 3500);
        return false;
    }

    const cw = state.wings.center;
    _kitApplyShowcaseMaterials(cw);
    cw.globalHeight = KIT_HEIGHT;
    cw.depth = KIT_DEPTH;
    cw.plinthHeight = KIT_PLINTH;
    cw.cabinetName = 'מטבח 4×4';
    state.cabinetName = 'מטבח 4×4';
    state.presetId = 'kitchen';

    // Main wall ≈ 3.8m (6×60 + walls) ending at the corner; return ≈ 4.1m (ר 90 + 5×60)
    // Door types must be engine ids: left | right | double | flap
    const centerPlan = [
        { appliance: 'fridge' },
        { door: 'right' },
        { appliance: 'oven' },
        { door: 'left' },
        { appliance: 'dishwasher' },
        { appliance: 'sink', door: 'right' }
    ];
    const armPlan = [
        { door: 'left' },
        { door: 'right' },
        { door: 'left' },
        { door: 'right' },
        { door: 'left' }
    ];
    const centerCols = centerPlan.map(function(spec) { return _kitMakeShowcaseCol(spec); });

    if (!window._configureKitchenCornerL('right', {
        host: cw,
        columns: centerCols,
        armCols: 0
    })) return false;

    const arm = state.wings.right;
    if (!arm) return false;
    _kitApplyShowcaseMaterials(arm);
    arm.columns = armPlan.map(function(spec) { return _kitMakeShowcaseCol(spec); });
    window._kitchenCommitRunWidth(arm);

    // Recenter materials / brand after corner rebuild
    ['center', 'right'].forEach(function(s) {
        _kitApplyShowcaseMaterials(state.wings[s]);
    });
    if (state.wings.center) {
        state.wings.center.columns = centerCols;
        state.columns = centerCols;
        window._kitchenCommitRunWidth(state.wings.center);
    }

    _kitApplyBrandToAllArms('sensa', false);
    state.countertopBrand = 'sensa';
    state.activeColorPart = 'materialTopPanel';

    // Clear leftover uppers then attach kitchen wall cabinets
    Object.keys(state.wings || {}).forEach(function(k) {
        if (k.indexOf('upperUnit_') === 0) delete state.wings[k];
    });
    _kitAttachShowcaseUpper('center');
    _kitAttachShowcaseUpper('right');

    state.activeWing = 'center';
    state._activeUpperUnit = null;
    state._activeUpperUnitParent = null;
    state.viewMode = '3d';
    state.selection = { colIndex: -1, rows: [] };
    window._orbitFree = false;
    window._forceCameraAnim = true;
    window._corner3dCamPositioned = false;

    // Keep preset chips in sync (kitchen active, not linear)
    document.querySelectorAll('.preset-btn').forEach(function(b) { b.classList.remove('active'); });
    document.querySelectorAll('.preset-btn[data-preset="kitchen"]').forEach(function(b) {
        b.classList.add('active');
    });
    if (typeof window._syncPresetTypeTrigger === 'function') window._syncPresetTypeTrigger('kitchen');

    if (typeof syncSidebarToWing === 'function') syncSidebarToWing();
    if (typeof buildCabinet === 'function') buildCabinet();
    if (typeof updateCameraView === 'function') updateCameraView();
    if (typeof calculatePrice === 'function') calculatePrice();
    if (typeof updateLeftSidebar === 'function') updateLeftSidebar();
    if (typeof saveHistoryState === 'function') saveHistoryState();
    if (typeof window._updateKitchenSectionUI === 'function') window._updateKitchenSectionUI();
    if (typeof window._syncKitchenApplianceToolbar === 'function') window._syncKitchenApplianceToolbar();
    if (typeof _showToast === 'function') {
        const meters = (typeof window._kitchenLinearMeters === 'function')
            ? window._kitchenLinearMeters() : 0;
        _showToast('מטבח 4×4 נבנה — כיור, מדיח, תנור, מקרר, עליונים ושיש (' + meters + ' מ׳)', 5000);
    }
    return true;
};

/**
 * Built-in straight ~3m kitchen run presets (no corners).
 * Layer A hard rules:
 * - cooktop ≥30cm clear counter each side
 * - prep between sink↔cooktop ≥90cm (not soft 80)
 * - dishwasher adjacent / within 90cm of sink
 * - fridge landing ≥38cm
 * - no tall unit between sink and cooktop
 */
window.KITCHEN_RUN_PRESETS = [
    {
        id: 'straight_dw',
        name: 'מגירות סכו״ם + מדיח',
        blurb: '3.0 מ׳ · הכנה 90 עם מגירת סכו״ם עליונה · כיור · מדיח',
        meters: 3.0,
        cooktopFuel: 'gas',
        withUppers: true,
        thumb: 'images/kitchen-presets/straight_dw.jpg',
        // 30 + 60 + 90 + 60 + 60 = 300 — cutlery top only on the main prep bank
        plan: [
            { drawers: 3, width: 30 },
            { drawers: 3, cooktop: true, width: 60 },
            { drawers: 4, kitPrepZone: true, cutleryTop: true, width: 90 },
            { appliance: 'sink', door: 'right', width: 60 },
            { appliance: 'dishwasher', width: 60 }
        ]
    },
    {
        id: 'straight_fridge',
        name: 'מקרר מובנה',
        blurb: '3.15 מ׳ · מקרר · נחיתה 45 · כיריים · הכנה 90 · כיור',
        meters: 3.15,
        cooktopFuel: 'gas',
        withUppers: true,
        thumb: 'images/kitchen-presets/straight_fridge.jpg',
        // 60 + 45 + 60 + 90 + 60 = 315 — landing ≥38 (face ~48) + cooktop left ≥30
        plan: [
            { appliance: 'fridge', width: 60 },
            { drawers: 4, kitPrepZone: true, width: 45 },
            { drawers: 3, cooktop: true, width: 60 },
            { drawers: 4, kitPrepZone: true, width: 90 },
            { appliance: 'sink', door: 'left', width: 60 }
        ]
    },
    {
        id: 'straight_oven_tower',
        name: 'בית תנור גבוה',
        blurb: '3.1 מ׳ · תנור גבוה · כיריים · הכנה 90 · כיור',
        meters: 3.1,
        cooktopFuel: 'gas',
        withUppers: true,
        thumb: 'images/kitchen-presets/straight_oven_tower.jpg',
        // 60 + 40 + 60 + 90 + 60 = 310 — tall stays outside wet zone
        plan: [
            { tall: 'oven', width: 60 },
            { drawers: 3, width: 40 },
            { drawers: 3, cooktop: true, width: 60 },
            { drawers: 4, kitPrepZone: true, width: 90 },
            { appliance: 'sink', door: 'right', width: 60 }
        ]
    },
    {
        id: 'straight_space_tower',
        name: 'מזווה צר + הכנה',
        blurb: '2.9 מ׳ · Space Tower · נחיתה · כיריים · הכנה 90 · כיור',
        meters: 2.9,
        cooktopFuel: 'gas',
        withUppers: true,
        thumb: 'images/kitchen-presets/straight_space_tower.jpg',
        // 40 + 40 + 60 + 90 + 60 = 290 — tall outside wet zone, landing before cooktop
        plan: [
            { tall: 'pantry', width: 40 },
            { drawers: 3, width: 40 },
            { drawers: 3, cooktop: true, width: 60 },
            { drawers: 4, kitPrepZone: true, width: 90 },
            { appliance: 'sink', door: 'right', width: 60 }
        ]
    },
    {
        id: 'straight_induction',
        name: 'אינדוקציה + מדיח',
        blurb: '3.1 מ׳ · אינדוקציה · הכנה 90 · כיור · מדיח',
        meters: 3.1,
        cooktopFuel: 'induction',
        withUppers: true,
        thumb: 'images/kitchen-presets/straight_induction.jpg',
        // 40 + 60 + 90 + 60 + 60 = 310
        plan: [
            { drawers: 4, kitPrepZone: true, width: 40 },
            { drawers: 3, cooktop: true, width: 60 },
            { drawers: 4, kitPrepZone: true, width: 90 },
            { appliance: 'sink', door: 'right', width: 60 },
            { appliance: 'dishwasher', width: 60 }
        ]
    }
];

/** Clear L/G arms so a straight run preset starts clean. */
function _kitClearCornerArms() {
    if (!state || !state.wings) return;
    ['left', 'right'].forEach(function(side) {
        state.wings[side] = null;
        if (typeof _hideWingTab === 'function') _hideWingTab(side);
    });
    Object.keys(state.wings).forEach(function(k) {
        if (k.indexOf('gLeg_') === 0) delete state.wings[k];
        if (k.indexOf('upperUnit_') === 0) delete state.wings[k];
    });
    const cw = state.wings.center;
    if (cw) {
        delete cw.kitchenCornerL;
        delete cw.kitchenCornerSide;
        delete cw.kitUpperCorner;
        if (cw.kitchenRole === 'corner') cw.kitchenRole = 'base';
    }
}

/** Build a straight-run kitchen from a KITCHEN_RUN_PRESETS entry. opts.silent skips toasts/history. */
window._kitBuildStraightRun = function(preset, opts) {
    opts = opts || {};
    if (!preset || !preset.plan || !preset.plan.length) return false;
    if (!window._kitchenAdminUnlocked) return false;

    if (typeof window._setKitchenPresetButtonsVisible === 'function') {
        window._setKitchenPresetButtonsVisible(true);
    }
    if (!window._configureKitchenCarcass('base', { numCols: 1 })) return false;

    _kitClearCornerArms();

    const cw = state.wings.center;
    if (!cw) return false;
    _kitApplyShowcaseMaterials(cw);
    cw.globalHeight = KIT_HEIGHT;
    cw.depth = KIT_DEPTH;
    cw.plinthHeight = KIT_PLINTH;
    cw.kitchenRole = 'base';
    cw.cabinetName = preset.name || 'מטבח';
    state.cabinetName = cw.cabinetName;
    state.presetId = 'kitchen';

    const cols = preset.plan.map(function(spec) { return _kitMakeShowcaseCol(spec); });
    cw.columns = cols;
    state.columns = cols;
    window._kitchenCommitRunWidth(cw);

    const ks = _kitEnsureSettings();
    if (ks && preset.cooktopFuel) ks.cooktopFuel = preset.cooktopFuel;

    _kitApplyBrandToAllArms('sensa', false);
    state.countertopBrand = 'sensa';
    state.activeColorPart = 'materialTopPanel';

    Object.keys(state.wings || {}).forEach(function(k) {
        if (k.indexOf('upperUnit_') === 0) delete state.wings[k];
    });
    if (preset.withUppers !== false) _kitAttachShowcaseUpper('center');

    state.activeWing = 'center';
    state._activeUpperUnit = null;
    state._activeUpperUnitParent = null;
    state.viewMode = opts.viewMode || 'front';
    state.selection = { colIndex: -1, rows: [] };
    window._orbitFree = false;
    window._forceCameraAnim = !opts.silent;
    window._corner3dCamPositioned = false;

    _applyKitchenRoomView();
    if (typeof syncSidebarToWing === 'function') syncSidebarToWing();
    if (typeof buildCabinet === 'function') buildCabinet();
    if (typeof updateCameraView === 'function') updateCameraView();
    if (!opts.silent) {
        if (typeof calculatePrice === 'function') calculatePrice();
        if (typeof updateLeftSidebar === 'function') updateLeftSidebar();
        if (typeof saveHistoryState === 'function') saveHistoryState();
    }
    if (typeof window._updateKitchenSectionUI === 'function') window._updateKitchenSectionUI();
    if (typeof window._syncKitchenApplianceToolbar === 'function') window._syncKitchenApplianceToolbar();
    if (typeof window._kitSyncSettingsUI === 'function') window._kitSyncSettingsUI();
    if (typeof window._kitValidateAndShow === 'function') {
        try { window._kitValidateAndShow(); } catch (eVal) { /* ignore */ }
    }
    return true;
};

/**
 * Apply a built-in straight kitchen layout (~3m, no corners).
 * @returns {boolean}
 */
window._applyKitchenRunPreset = function(presetId) {
    if (!window._kitchenAdminUnlocked) {
        if (typeof _showToast === 'function') _showToast('Preset מטבח זמין רק למנהל מערכת', 3500);
        return false;
    }
    const preset = (window.KITCHEN_RUN_PRESETS || []).find(function(p) { return p.id === presetId; });
    if (!preset) return false;

    if (!window._kitBuildStraightRun(preset, { viewMode: '3d' })) {
        if (typeof _showToast === 'function') _showToast('לא ניתן לבנות את פריסת המטבח', 3500);
        return false;
    }

    document.querySelectorAll('.preset-btn').forEach(function(b) { b.classList.remove('active'); });
    document.querySelectorAll('.preset-btn[data-preset="kitchen"]').forEach(function(b) {
        b.classList.add('active');
    });
    if (typeof window._syncPresetTypeTrigger === 'function') window._syncPresetTypeTrigger('kitchen');
    if (typeof window._closePresetTypePopup === 'function') window._closePresetTypePopup();
    if (typeof closeCabinetTemplatesSheet === 'function') closeCabinetTemplatesSheet();

    if (typeof _showToast === 'function') {
        _showToast('הוחלה פריסת «' + preset.name + '» (~' + (preset.meters || 3) + ' מ׳)', 4000);
    }
    return true;
};

var _KIT_RUN_THUMB_LS = 'kit_run_preset_thumbs_v5';

window._kitGetRunPresetThumb = function(preset) {
    if (!preset) return null;
    if (preset._thumbData) return preset._thumbData;
    try {
        const map = JSON.parse(localStorage.getItem(_KIT_RUN_THUMB_LS) || '{}');
        if (map && map[preset.id]) {
            preset._thumbData = map[preset.id];
            return map[preset.id];
        }
    } catch (e) { /* ignore */ }
    return preset.thumb || null;
};

window._kitSaveRunPresetThumb = function(id, dataUrl) {
    if (!id || !dataUrl) return;
    const preset = (window.KITCHEN_RUN_PRESETS || []).find(function(p) { return p.id === id; });
    if (preset) preset._thumbData = dataUrl;
    try {
        const map = JSON.parse(localStorage.getItem(_KIT_RUN_THUMB_LS) || '{}');
        map[id] = dataUrl;
        localStorage.setItem(_KIT_RUN_THUMB_LS, JSON.stringify(map));
    } catch (e) { /* quota */ }
};

/** Capture front-view thumbnails for all run presets; restores the previous cabinet after. */
window._kitCaptureRunPresetThumbnails = async function(opts) {
    opts = opts || {};
    if (!window._kitchenAdminUnlocked) return false;
    if (window._kitThumbCaptureBusy) return false;
    if (typeof window._captureCabinetTemplateThumbnail !== 'function') return false;
    if (typeof window._serializeCabinetForTemplate !== 'function') return false;

    window._kitThumbCaptureBusy = true;
    const snap = window._serializeCabinetForTemplate();
    const list = window.KITCHEN_RUN_PRESETS || [];
    try {
        for (let i = 0; i < list.length; i++) {
            const p = list[i];
            if (!opts.force && window._kitGetRunPresetThumb(p) && String(window._kitGetRunPresetThumb(p)).indexOf('data:') === 0) {
                continue;
            }
            if (!window._kitBuildStraightRun(p, { silent: true, viewMode: 'front' })) continue;
            await new Promise(function(resolve) {
                requestAnimationFrame(function() {
                    requestAnimationFrame(resolve);
                });
            });
            const thumb = window._captureCabinetTemplateThumbnail();
            if (thumb) window._kitSaveRunPresetThumb(p.id, thumb);
            if (typeof opts.onProgress === 'function') opts.onProgress(p, i, list.length);
        }
    } finally {
        try {
            if (snap && typeof window._applyCabinetTemplateRawState === 'function') {
                window._applyCabinetTemplateRawState(snap);
            }
        } catch (e) {
            console.warn('[kit-thumbs] restore failed', e);
        }
        window._kitThumbCaptureBusy = false;
    }
    return true;
};

window._initKitchenAdminGate = async function() {
    let ok = false;
    try {
        if (window.Auth && typeof Auth.isAppAdmin === 'function') {
            ok = !!(await Auth.isAppAdmin());
        }
    } catch (e) {
        ok = false;
    }
    window._kitchenAdminUnlocked = ok;
    window._setKitchenPresetButtonsVisible(ok);
    // If a non-admin somehow has kitchen loaded, fall back to linear
    if (!ok && state && state.presetId === 'kitchen' && typeof window.applyPreset === 'function') {
        window.applyPreset('linear');
    }
};

// Hook applyPreset — admin guard + UI sync
(function() {
    const _origApplyPreset = window.applyPreset;
    window.applyPreset = function(presetId) {
        if (presetId === 'kitchen' && !window._kitchenAdminUnlocked) {
            if (typeof _showToast === 'function') _showToast('Preset מטבח זמין רק למנהל מערכת', 3500);
            return;
        }
        const wasKitchen = !!(state && state.presetId === 'kitchen');
        if (typeof _origApplyPreset === 'function') _origApplyPreset(presetId);
        if (wasKitchen && presetId !== 'kitchen') _leaveKitchenRoomView();
        document.querySelectorAll('.preset-btn[data-preset="kitchen"]').forEach(function(b) {
            b.classList.toggle('active', presetId === 'kitchen');
        });
        if (typeof window._syncPresetTypeTrigger === 'function') {
            window._syncPresetTypeTrigger(presetId || (state && state.presetId) || 'linear');
        }
        _updateKitchenSectionUI();
    };
})();

// Hook restore
(function() {
    const _origRestore = window._restorePresetUI;
    window._restorePresetUI = function() {
        if (typeof _origRestore === 'function') _origRestore();
        // Non-admins must not keep a kitchen run loaded from a saved project
        if (state && state.presetId === 'kitchen' && !window._kitchenAdminUnlocked) {
            if (typeof window.applyPreset === 'function') {
                window.applyPreset('linear');
                return;
            }
        }
        _updateKitchenSectionUI();
        const kitBtn = document.getElementById('preset-btn-kitchen');
        const mobileKit = document.getElementById('mobile-preset-btn-kitchen');
        if (kitBtn) kitBtn.classList.toggle('active', !!(state && state.presetId === 'kitchen'));
        if (mobileKit) mobileKit.classList.toggle('active', !!(state && state.presetId === 'kitchen'));
    };
})();

(function() {
    const _origSync = window.syncSidebarToWing;
    window.syncSidebarToWing = function() {
        if (typeof _origSync === 'function') _origSync();
        _updateKitchenSectionUI();
    };
})();

/** Built-in bay presets for the end "+" → פריסט menu. */
window.KITCHEN_UNIT_PRESETS = [
    { id: 'cabinet', label: 'ארון מדפים', icon: 'fa-solid fa-table-columns', spec: { door: 'left' } },
    { id: 'drawers2', label: '2 מגירות (סכו״ם)', icon: 'fa-solid fa-grip-lines', spec: { drawers: 2, cutleryTop: true } },
    { id: 'drawers', label: '3 מגירות (סכו״ם)', icon: 'fa-solid fa-bars', spec: { drawers: 3, cutleryTop: true } },
    { id: 'drawers4', label: '4 מגירות (סכו״ם)', icon: 'fa-solid fa-align-justify', spec: { drawers: 4, cutleryTop: true } },
    { id: 'prepZone', label: 'אזור הכנה · סכו״ם', icon: 'fa-solid fa-utensils', spec: { drawers: 4, kitPrepZone: true, cutleryTop: true, width: 60 } },
    { id: 'cooktop', label: 'מגירות + כיריים', icon: 'fa-solid fa-fire-burner', spec: { drawers: 3, cooktop: true } },
    { id: 'sink', label: 'כיור', icon: 'fa-solid fa-sink', spec: { appliance: 'sink', door: 'right' } },
    { id: 'dishwasher', label: 'מדיח בגוף', icon: 'fa-solid fa-plate-wheat', spec: { appliance: 'dishwasher' } },
    { id: 'dishwasherGap', label: 'נישת מדיח פתוחה (60)', icon: 'fa-solid fa-plate-wheat', spec: { appliance: 'dishwasher', kitUnitType: 'openGap', width: 60 } },
    { id: 'oven', label: 'תנור מתחת למשטח', icon: 'fa-solid fa-temperature-high', spec: { appliance: 'oven' } },
    { id: 'ovenTower', label: 'בית תנור גבוה', icon: 'fa-solid fa-temperature-high', spec: { tall: 'oven', width: 60 } },
    { id: 'pantry', label: 'מזווה גבוה', icon: 'fa-solid fa-door-closed', spec: { tall: 'pantry' } },
    { id: 'spaceTower', label: 'מזווה צר Space Tower', icon: 'fa-solid fa-arrows-up-down', spec: { tall: 'pantry', width: 40 } },
    { id: 'blindCorner', label: 'פינה עיוורת / Magic Corner', icon: 'fa-solid fa-border-all', spec: { kitUnitType: 'blindCorner', drawers: 3, width: 90 } },
    { id: 'fridge', label: 'מקרר', icon: 'fa-solid fa-snowflake', spec: { appliance: 'fridge' } },
    { id: 'filler5', label: 'סוגר 5 ס"מ', icon: 'fa-solid fa-grip-lines-vertical', spec: { kitUnitType: 'filler', width: 5 } },
    { id: 'filler10', label: 'סוגר 10 ס"מ', icon: 'fa-solid fa-grip-lines-vertical', spec: { kitUnitType: 'filler', width: 10 } }
];

/** Insert a filler strip next to a bay (validation one-click fix). */
window._kitInsertFillerAt = function(wingId, colIndex, faceW, where) {
    if (!window._isKitchenPreset || !window._isKitchenPreset()) return false;
    const wing = state.wings && state.wings[wingId];
    if (!wing || !Array.isArray(wing.columns)) return false;
    faceW = faceW > 0 ? faceW : 10;
    where = where === 'after' ? 'after' : 'before';
    const spec = { kitUnitType: 'filler', width: faceW };
    const col = typeof _kitMakeShowcaseCol === 'function' ? _kitMakeShowcaseCol(spec) : null;
    if (!col) return false;
    let idx = Math.max(0, Math.min(wing.columns.length, colIndex == null ? wing.columns.length : (colIndex | 0)));
    if (where === 'after') idx = Math.min(wing.columns.length, idx + 1);
    wing.columns.splice(idx, 0, col);
    if (typeof window._kitchenCommitRunWidth === 'function') window._kitchenCommitRunWidth(wing);
    if (typeof buildCabinet === 'function') buildCabinet();
    if (typeof calculatePrice === 'function') calculatePrice();
    if (typeof saveHistoryState === 'function') saveHistoryState();
    if (typeof window._updateKitchenSectionUI === 'function') window._updateKitchenSectionUI();
    return true;
};

/** Insert a prep-zone drawer bay at/near the given index (validation one-click fix). */
window._kitInsertPrepZoneNear = function(wingId, colIndex) {
    if (!window._isKitchenPreset || !window._isKitchenPreset()) return false;
    const wing = state.wings && state.wings[wingId];
    if (!wing || !Array.isArray(wing.columns)) return false;
    const spec = { drawers: 4, kitPrepZone: true, cutleryTop: true, width: 60 };
    const col = typeof _kitMakeShowcaseCol === 'function' ? _kitMakeShowcaseCol(spec) : null;
    if (!col) return false;
    // Prefer inserting between sink and cooktop when both exist
    let idx = colIndex != null ? (colIndex | 0) : wing.columns.length;
    idx = Math.max(0, Math.min(wing.columns.length, idx));
    wing.columns.splice(idx, 0, col);
    if (typeof window._kitchenCommitRunWidth === 'function') window._kitchenCommitRunWidth(wing);
    if (typeof buildCabinet === 'function') buildCabinet();
    if (typeof calculatePrice === 'function') calculatePrice();
    if (typeof saveHistoryState === 'function') saveHistoryState();
    if (typeof window._updateKitchenSectionUI === 'function') window._updateKitchenSectionUI();
    return true;
};

function _kitMidHeight(wing) {
    if (!wing) return KIT_HEIGHT / 2;
    if (wing.columns && wing.columns.length) {
        return Math.max.apply(null, wing.columns.map(function(c) { return (c && c.height) || wing.globalHeight || KIT_HEIGHT; })) / 2;
    }
    return (wing.globalHeight || KIT_HEIGHT) / 2;
}

/**
 * Free kitchen ends where a "+" can extend the run.
 * Center free ends sit on world X; after a corner the free tip sits on world Z.
 */
window._kitchenComputeEndAddAnchors = function() {
    if (!window._isKitchenPreset || !window._isKitchenPreset()) return [];
    if (state._activeUpperUnit) return []; // base-run ends only while not editing uppers
    const cw = state.wings && state.wings.center;
    if (!cw) return [];
    const left = state.wings.left;
    const right = state.wings.right;
    const hasLeftFC = !!(left && left.wingPosition === 'full_corner' && left.kitchenCornerL);
    const hasRightFC = !!(right && right.wingPosition === 'full_corner' && right.kitchenCornerL);
    const centerCols = (cw.columns && cw.columns.length) ? cw.columns.length : 0;
    const centerIsStub = !!(cw.kitchenCornerL && !centerCols);
    const centerD = cw.depth || KIT_DEPTH;
    const gap = 22;
    const anchors = [];

    function push(a) {
        if (!a || !isFinite(a.worldX) || !isFinite(a.worldY) || !isFinite(a.worldZ)) return;
        anchors.push(a);
    }

    // Straight / main run on center — free X ends where no corner consumes them
    if (centerCols > 0) {
        const y = _kitMidHeight(cw);
        const zFront = centerD / 2;
        // Corner is available on any free X tip that doesn't already have an L on that side
        // (allows first ר, and a second ר on the opposite tip for a U).
        if (!hasLeftFC) {
            push({
                id: 'center-left',
                wingId: 'center',
                end: 'left',
                axis: 'x',
                canUnit: true,
                canCorner: true,
                worldX: -cw.width / 2 - gap,
                worldY: y,
                worldZ: zFront
            });
        }
        if (!hasRightFC) {
            push({
                id: 'center-right',
                wingId: 'center',
                end: 'right',
                axis: 'x',
                canUnit: true,
                canCorner: true,
                worldX: cw.width / 2 + gap,
                worldY: y,
                worldZ: zFront
            });
        }
    } else if (centerIsStub) {
        // Empty L stub: free tip opposite the corner, still on X
        const y = _kitMidHeight(cw);
        const zFront = centerD / 2;
        if (hasRightFC && !hasLeftFC) {
            push({
                id: 'stub-left',
                wingId: 'center',
                end: 'left',
                axis: 'x',
                canUnit: true,
                canCorner: false,
                worldX: -Math.max(cw.width, KIT_CORNER_STUB_W) / 2 - gap,
                worldY: y,
                worldZ: zFront
            });
        }
        if (hasLeftFC && !hasRightFC) {
            push({
                id: 'stub-right',
                wingId: 'center',
                end: 'right',
                axis: 'x',
                canUnit: true,
                canCorner: false,
                worldX: Math.max(cw.width, KIT_CORNER_STUB_W) / 2 + gap,
                worldY: y,
                worldZ: zFront
            });
        }
    }

    // Corner return arms — free tip on Z (unit and/or 3rd corner → gLeg)
    function armFarAnchor(side, wing) {
        if (!wing) return;
        const gKey = 'gLeg_' + side;
        const hasG = !!(state.wings[gKey] && state.wings[gKey].wingPosition === 'g_leg');
        // Once a G-leg exists, the return tip is consumed by the 3rd corner
        if (hasG) return;
        const fcSize = (wing.fullCorner && wing.fullCorner.size) || 90;
        const wingD = wing.depth || KIT_DEPTH;
        const wingW = (wing.columns && wing.columns.length) ? (wing.width || 0) : 0;
        const y = _kitMidHeight(wing.columns && wing.columns.length ? wing : cw);
        const edgeX = side === 'right'
            ? (cw.width / 2)
            : (-cw.width / 2);
        const sign = side === 'right' ? 1 : -1;
        // Match engine-core full_corner placement
        const armX = edgeX + sign * fcSize - sign * wingD / 2;
        const armStartZ = -centerD / 2 + fcSize;
        const farZ = wingW > 0
            ? (armStartZ + wingW + gap)
            : (armStartZ + gap);
        push({
            id: side + '-far',
            wingId: side,
            end: side === 'right' ? 'right' : 'left',
            axis: 'z',
            canUnit: true,
            canCorner: true, // 3rd kitchen corner (G-leg)
            worldX: armX,
            worldY: y,
            worldZ: farZ
        });
    }
    if (hasRightFC) armFarAnchor('right', right);
    if (hasLeftFC) armFarAnchor('left', left);

    // G-leg free tip (continues along ±X after the 3rd corner)
    function gLegFarAnchor(parentSide) {
        const gKey = 'gLeg_' + parentSide;
        const gWing = state.wings[gKey];
        if (!gWing || gWing.wingPosition !== 'g_leg') return;
        const parent = state.wings[parentSide];
        if (!parent) return;
        const tip = window._kitchenGLegTipPose && window._kitchenGLegTipPose(parentSide);
        if (!tip) return;
        const gW = (gWing.columns && gWing.columns.length) ? (gWing.width || 0) : 0;
        const y = _kitMidHeight(gW ? gWing : cw);
        // Inward run: right parent → −X, left parent → +X
        const dir = parentSide === 'right' ? -1 : 1;
        push({
            id: gKey + '-far',
            wingId: gKey,
            // Local +X is the free tip after rot (world −X from right tip, +X from left)
            end: 'right',
            axis: 'x',
            canUnit: true,
            canCorner: false,
            worldX: tip.legStartX + dir * (gW + gap),
            worldY: y,
            worldZ: tip.legZ
        });
    }
    if (hasRightFC) gLegFarAnchor('right');
    if (hasLeftFC) gLegFarAnchor('left');

    return anchors;
};

/** Cabinet-local pose for the 3rd corner tip + G-leg on a return arm. */
window._kitchenGLegTipPose = function(parentSide) {
    const cw = state.wings && state.wings.center;
    const parent = state.wings && state.wings[parentSide];
    if (!cw || !parent) return null;
    const fcSize = (parent.fullCorner && parent.fullCorner.size) || 90;
    const centerD = cw.depth || KIT_DEPTH;
    const wingW = (parent.columns && parent.columns.length) ? (parent.width || 0) : 0;
    const gWing = state.wings['gLeg_' + parentSide];
    const gFc = (gWing && gWing.fullCorner && gWing.fullCorner.size) || fcSize;
    const gD = (gWing && gWing.depth) || parent.depth || KIT_DEPTH;
    const sign = parentSide === 'right' ? 1 : -1;
    const tipOuterX = sign * (cw.width / 2 + fcSize);
    const tipFarZ = -centerD / 2 + fcSize + wingW;
    // G L back-outer at the return tip; inward horizontal arm toward aisle center
    const originX = tipOuterX;
    const originZ = tipFarZ;
    // Leg runs inward (−X from right tip, +X from left tip), doors face into the U (−Z)
    const legStartX = tipOuterX - sign * gFc;
    const legZ = tipFarZ + gFc - gD / 2;
    return {
        parentSide: parentSide,
        sign: sign,
        gFc: gFc,
        gD: gD,
        originX: originX,
        originZ: originZ,
        // side for buildKitchenCornerUnit: right tip turns inward like a "left" L locally? 
        // Use parentSide so horizontal arm goes toward center (right L: −X, left L: +X)
        cornerSide: parentSide,
        legStartX: legStartX,
        legZ: legZ,
        tipFarZ: tipFarZ,
        tipOuterX: tipOuterX
    };
};

function _makeKitchenGLeg(parentSide, opts) {
    opts = opts || {};
    const parent = state.wings[parentSide];
    const c = state.wings.center;
    const host = opts.host || parent || c || {};
    const w = typeof createWingData === 'function' ? createWingData() : {};
    w.globalHeight = (parent && parent.globalHeight) || (c && c.globalHeight) || KIT_HEIGHT;
    w.depth = (parent && parent.depth) || (c && c.depth) || KIT_DEPTH;
    w.thickness = (parent && parent.thickness) || (c && c.thickness) || 1.7;
    w.plinthHeight = KIT_PLINTH;
    w.boardMaterial = 'sandwich';
    w.cabinetModel = 'c9';
    w.cabinetTypeId = 'c9';
    w.kitchenRole = 'corner';
    w.kitchenCornerL = true;
    w.wingPosition = 'g_leg';
    w.parentWingId = parentSide;
    w.gTurn = 'in';
    w.fullCorner = {
        size: (parent && parent.fullCorner && parent.fullCorner.size) || 90,
        shelves: 2,
        shelvesY: [],
        compartments: []
    };
    w.slidingDoor = w.slidingDoor || {};
    w.slidingDoor.enabled = false;
    w.orderOpts = Object.assign({}, w.orderOpts || {}, { levelingFeet: 'yes' });
    ['materialBody', 'materialInternal', 'materialExternal', 'materialOpenCell', 'materialBack',
        'materialTopPanel', 'handleType', 'handleStyle', 'handleVariant', 'ridingColor', 'countertopBrand'
    ].forEach(function(f) {
        if (host[f] !== undefined) w[f] = JSON.parse(JSON.stringify(host[f]));
    });
    w.columns = [];
    w.width = (w.fullCorner && w.fullCorner.size) || 90;
    if (typeof window._distributeFullCornerShelves === 'function') {
        window._distributeFullCornerShelves(w);
    }
    return w;
}

/** Attach a 3rd kitchen corner (G-leg) at the far Z tip of a return arm. */
window._configureKitchenGLeg = function(parentSide, opts) {
    opts = opts || {};
    parentSide = parentSide === 'left' ? 'left' : 'right';
    if (!window._isKitchenPreset || !window._isKitchenPreset()) return false;
    const parent = state.wings && state.wings[parentSide];
    if (!parent || parent.wingPosition !== 'full_corner' || !parent.kitchenCornerL) {
        if (typeof _showToast === 'function') _showToast('צריך קודם זרוע פינה להמשך ל־3 פינות', 3200);
        return false;
    }
    const key = 'gLeg_' + parentSide;
    if (state.wings[key] && state.wings[key].wingPosition === 'g_leg') {
        if (typeof _showToast === 'function') _showToast('כבר יש פינה שלישית בצד הזה', 2800);
        return false;
    }
    const gLeg = _makeKitchenGLeg(parentSide, { host: opts.host || parent });
    state.wings[key] = gLeg;
    state.activeWing = key;
    state.viewMode = '3d';
    window._forceCameraAnim = true;
    if (typeof syncSidebarToWing === 'function') syncSidebarToWing();
    if (typeof _showToast === 'function') {
        _showToast('פינה שלישית נוספה — הוסיפו יחידות עם + להמשך הזרוע', 4000);
    }
    return true;
};

/** Add a 60cm bay on a specific wing/end (does not redirect empty center stub to the L arm). */
window._kitchenAddUnitOnWing = function(wingId, end, presetSpec, width) {
    if (!window._isKitchenPreset || !window._isKitchenPreset()) return false;
    wingId = wingId || 'center';
    end = end === 'left' ? 'left' : 'right';
    const unitW = _kitClampUnitW(width != null ? width : window._kitNextUnitW);
    const wing = state.wings && state.wings[wingId];
    if (!wing) return false;

    if (state.activeWing !== wingId) {
        state.selection = { colIndex: -1, rows: [] };
        state.activeEditCol = -1;
    }
    state.activeWing = wingId;
    if (typeof syncSidebarToWing === 'function') syncSidebarToWing();

    if (!Array.isArray(wing.columns)) wing.columns = [];
    const liveCols = wing.columns;
    let newCol;
    if (presetSpec && typeof _kitMakeShowcaseCol === 'function') {
        // Appliance bays keep the appliance's own module width; cabinet presets follow the chosen width
        const spec = Object.assign({}, presetSpec);
        if (!(spec.width > 0)) spec.width = spec.appliance ? KIT_UNIT_W : unitW;
        newCol = _kitMakeShowcaseCol(spec);
        // Drawer preset: keep cutleryTop / heights from _kitMakeShowcaseCol (do not wipe them)
        if (presetSpec.drawers) {
            const n = Math.max(2, Math.min(5, presetSpec.drawers | 0));
            const drawerComp = { type: 'external_drawers', count: n };
            if (presetSpec.cutleryTop || (newCol.compartments && newCol.compartments[0] && newCol.compartments[0].cutleryTop)) {
                drawerComp.cutleryTop = true;
            }
            if (Array.isArray(presetSpec.drawerHeights) && presetSpec.drawerHeights.length === n) {
                drawerComp.heights = presetSpec.drawerHeights.slice();
            } else if (newCol.compartments && newCol.compartments[0] && Array.isArray(newCol.compartments[0].heights)) {
                drawerComp.heights = newCol.compartments[0].heights.slice();
            }
            newCol.compartments = [drawerComp];
            newCol.shelves = 0;
            newCol.shelvesY = [];
            newCol.doors = [];
        }
    } else {
        const template = liveCols.length
            ? (end === 'left' ? liveCols[0] : liveCols[liveCols.length - 1])
            : null;
        newCol = typeof _blankColumn === 'function'
            ? _blankColumn(unitW, template)
            : {
                type: 'normal', width: unitW, height: wing.globalHeight || KIT_HEIGHT,
                shelves: 0, splitY: null, shelvesY: [], compartments: [], doors: [],
                floorOffset: 0, topPanel: true, sinkPanel: false, noPlinth: false
            };
        newCol.width = unitW;
        newCol.sinkPanel = false;
        newCol.height = wing.globalHeight || KIT_HEIGHT;
        newCol.topPanel = true;
        newCol.noPlinth = false;
        newCol.spaceBottomPanel = false;
        if (typeof distributeShelves === 'function') distributeShelves(newCol);
    }

    wing.columns = end === 'left' ? [newCol].concat(liveCols) : liveCols.concat([newCol]);
    if (end === 'left') {
        if (state.selection && state.selection.colIndex >= 0) state.selection.colIndex += 1;
        if (state.activeEditCol >= 0) state.activeEditCol += 1;
    }
    window._kitchenCommitRunWidth(wing);

    if (typeof _fixEdgeColumnMerges === 'function') _fixEdgeColumnMerges();
    if (typeof _syncColumnCountInputs === 'function') _syncColumnCountInputs(wing.columns.length);
    if (typeof _updateKitchenSectionUI === 'function') _updateKitchenSectionUI();
    if (typeof buildCabinet === 'function') buildCabinet();
    if (typeof calculatePrice === 'function') calculatePrice();
    if (typeof saveHistoryState === 'function') saveHistoryState();
    return true;
};

/**
 * Add a kitchen corner at a free end:
 * - center X tip → 1st/2nd ר (L / U)
 * - left/right Z tip → 3rd corner (G-leg)
 */
window._kitchenAddCornerAtEnd = function(wingId, end) {
    if (!window._isKitchenPreset || !window._isKitchenPreset()) return false;

    // 3rd corner at return-arm tip
    if (wingId === 'left' || wingId === 'right') {
        if (typeof window._configureKitchenGLeg === 'function') {
            if (!window._configureKitchenGLeg(wingId)) return false;
        } else return false;
        if (typeof buildCabinet === 'function') buildCabinet();
        if (typeof calculatePrice === 'function') calculatePrice();
        if (typeof saveHistoryState === 'function') saveHistoryState();
        if (typeof window._updateKitchenSectionUI === 'function') window._updateKitchenSectionUI();
        if (typeof window._syncKitchenApplianceToolbar === 'function') window._syncKitchenApplianceToolbar();
        return true;
    }

    if (wingId !== 'center') {
        if (typeof _showToast === 'function') _showToast('לא ניתן להוסיף פינה כאן', 2800);
        return false;
    }
    const side = end === 'left' ? 'left' : 'right';
    const existing = state.wings[side];
    if (existing && existing.kitchenCornerL && existing.wingPosition === 'full_corner') {
        if (typeof _showToast === 'function') _showToast('כבר יש פינה בצד הזה', 2800);
        return false;
    }
    const host = state.wings.center;
    if (!host) return false;
    const cols = host.columns && host.columns.length
        ? JSON.parse(JSON.stringify(host.columns))
        : [];
    state.activeWing = 'center';
    if (typeof syncSidebarToWing === 'function') syncSidebarToWing();
    if (typeof window._configureKitchenCornerL === 'function') {
        // keepOtherArm: don't delete the opposite kitchen L when adding a second corner
        window._configureKitchenCornerL(side, {
            host: host,
            columns: cols,
            keepOtherArm: true
        });
    }
    if (typeof buildCabinet === 'function') buildCabinet();
    if (typeof calculatePrice === 'function') calculatePrice();
    if (typeof saveHistoryState === 'function') saveHistoryState();
    if (typeof window._updateKitchenSectionUI === 'function') window._updateKitchenSectionUI();
    if (typeof window._syncKitchenApplianceToolbar === 'function') window._syncKitchenApplianceToolbar();
    return true;
};

/** Floating menu for a kitchen end "+" button. */
window._kitchenOpenEndAddMenu = function(anchor, clientX, clientY) {
    const old = document.getElementById('kit-end-add-menu');
    if (old) old.remove();
    if (!anchor) return;

    const menu = document.createElement('div');
    menu.id = 'kit-end-add-menu';
    menu.className = 'kit-end-add-menu';
    menu.setAttribute('role', 'menu');

    const mkBtn = function(act, label, icon, disabled) {
        return '<button type="button" class="kit-end-add-item" data-act="' + act + '"' +
            (disabled ? ' disabled' : '') + '>' +
            '<i class="' + icon + '"></i><span>' + label + '</span></button>';
    };

    let html = '<div class="kit-end-add-menu-title">הוספה</div>';
    if (anchor.canUnit) {
        const curW = window._kitNextUnitW || KIT_UNIT_W;
        html += '<div class="kit-end-width-label">רוחב יחידה (ס"מ)</div><div class="kit-end-width-row">';
        (window.KIT_UNIT_WIDTHS || []).forEach(function(v) {
            html += '<button type="button" class="kit-end-width-chip' + (v === curW ? ' active' : '') +
                '" data-w="' + v + '">' + v + '</button>';
        });
        const isCustom = (window.KIT_UNIT_WIDTHS || []).indexOf(curW) < 0;
        html += '<input type="number" class="kit-end-width-input' + (isCustom ? ' active' : '') + '" min="' +
            KIT_MIN_COL_W + '" max="' + KIT_MAX_COL_W + '" placeholder="אחר" value="' + (isCustom ? curW : '') + '">';
        html += '</div>';
    }
    html += mkBtn('unit', 'יחידה', 'fa-solid fa-plus', !anchor.canUnit);
    const epWing = state.wings && state.wings[anchor.wingId];
    if (epWing && epWing.columns && epWing.columns.length) {
        const epOn = !!(anchor.end === 'left' ? epWing.kitEndPanelLeft : epWing.kitEndPanelRight);
        html += mkBtn('endPanel', epOn ? 'הסר פאנל צד' : 'פאנל צד בצבע החזית', 'fa-solid fa-square-full', false);
    }
    html += mkBtn('corner', 'פינה', 'fa-solid fa-vector-square', !anchor.canCorner);
    html += mkBtn('preset', 'פריסט', 'fa-solid fa-layer-group', !anchor.canUnit);
    html += '<button type="button" class="kit-end-add-cancel">ביטול</button>';
    menu.innerHTML = html;
    document.body.appendChild(menu);

    const pad = 10;
    const mw = menu.offsetWidth || 200;
    const mh = menu.offsetHeight || 180;
    let left = (clientX != null ? clientX : window.innerWidth / 2) - mw / 2;
    let top = (clientY != null ? clientY : window.innerHeight / 2) + 14;
    left = Math.max(pad, Math.min(window.innerWidth - mw - pad, left));
    top = Math.max(pad, Math.min(window.innerHeight - mh - pad, top));
    menu.style.left = left + 'px';
    menu.style.top = top + 'px';

    const close = function() {
        menu.remove();
        document.removeEventListener('mousedown', outside, true);
    };
    const outside = function(e) {
        if (!menu.contains(e.target) && !(e.target.closest && e.target.closest('.kit-end-add-btn'))) close();
    };

    menu.querySelector('.kit-end-add-cancel').addEventListener('click', close);
    const widthInput = menu.querySelector('.kit-end-width-input');
    const markWidth = function(w) {
        menu.querySelectorAll('.kit-end-width-chip').forEach(function(c) {
            c.classList.toggle('active', Number(c.getAttribute('data-w')) === w);
        });
        if (widthInput) widthInput.classList.toggle('active', (window.KIT_UNIT_WIDTHS || []).indexOf(w) < 0);
    };
    menu.querySelectorAll('.kit-end-width-chip').forEach(function(chip) {
        chip.addEventListener('click', function() {
            const w = window._kitSetNextUnitW(chip.getAttribute('data-w'));
            if (widthInput) widthInput.value = '';
            markWidth(w);
        });
    });
    if (widthInput) {
        widthInput.addEventListener('change', function() {
            if (widthInput.value === '') return;
            const w = window._kitSetNextUnitW(widthInput.value);
            widthInput.value = String(w);
            markWidth(w);
        });
        widthInput.addEventListener('keydown', function(e) { e.stopPropagation(); });
    }
    menu.querySelectorAll('.kit-end-add-item[data-act]').forEach(function(btn) {
        btn.addEventListener('click', function() {
            const act = btn.getAttribute('data-act');
            close();
            if (act === 'preset') {
                window._openKitchenPresetPopup(anchor);
                return;
            }
            if (act === 'endPanel') window._kitToggleEndPanel(anchor.end, anchor.wingId);
            else if (act === 'unit') window._kitchenAddUnitOnWing(anchor.wingId, anchor.end);
            else if (act === 'corner') window._kitchenAddCornerAtEnd(anchor.wingId, anchor.end);
        });
    });
    setTimeout(function() { document.addEventListener('mousedown', outside, true); }, 0);
};

/** Architectural SVG thumbnail for each kitchen bay preset. */
function _kitPresetThumbSvg(id) {
    const base = '<rect x="14" y="24" width="52" height="46" rx="2" fill="#f8fafc" stroke="#1e3a5f" stroke-width="1.8"/>' +
        '<rect x="12" y="20" width="56" height="4.5" rx="1" fill="#cbd5e1" stroke="#1e3a5f" stroke-width="1.3"/>' +
        '<rect x="17" y="70" width="46" height="6" fill="#475569"/>';
    switch (id) {
        case 'cabinet':
            return '<svg viewBox="0 0 80 84">' + base +
                '<rect x="17" y="27" width="46" height="40" rx="1" fill="#ffffff" stroke="#64748b" stroke-width="1.2"/>' +
                '<line x1="22" y1="42" x2="22" y2="52" stroke="#1e3a5f" stroke-width="2.4" stroke-linecap="round"/>' +
                '</svg>';
        case 'drawers2':
            // Shallow top = cutlery tray
            return '<svg viewBox="0 0 80 84">' + base +
                '<rect x="17" y="27" width="46" height="12" rx="1" fill="#ffffff" stroke="#64748b" stroke-width="1.2"/>' +
                '<rect x="17" y="41" width="46" height="26" rx="1" fill="#ffffff" stroke="#64748b" stroke-width="1.2"/>' +
                '<line x1="33" y1="33" x2="47" y2="33" stroke="#1e3a5f" stroke-width="2.2" stroke-linecap="round"/>' +
                '<line x1="33" y1="54" x2="47" y2="54" stroke="#1e3a5f" stroke-width="2.2" stroke-linecap="round"/>' +
                '</svg>';
        case 'drawers':
            return '<svg viewBox="0 0 80 84">' + base +
                '<rect x="17" y="27" width="46" height="9" rx="1" fill="#ffffff" stroke="#64748b" stroke-width="1.1"/>' +
                '<rect x="17" y="38" width="46" height="14" rx="1" fill="#ffffff" stroke="#64748b" stroke-width="1.1"/>' +
                '<rect x="17" y="54" width="46" height="14" rx="1" fill="#ffffff" stroke="#64748b" stroke-width="1.1"/>' +
                '<line x1="34" y1="31.5" x2="46" y2="31.5" stroke="#1e3a5f" stroke-width="2" stroke-linecap="round"/>' +
                '<line x1="34" y1="45" x2="46" y2="45" stroke="#1e3a5f" stroke-width="2" stroke-linecap="round"/>' +
                '<line x1="34" y1="61" x2="46" y2="61" stroke="#1e3a5f" stroke-width="2" stroke-linecap="round"/>' +
                '</svg>';
        case 'drawers4':
        case 'prepZone':
            return '<svg viewBox="0 0 80 84">' + base +
                '<rect x="17" y="27" width="46" height="7" rx="1" fill="#ffffff" stroke="#64748b" stroke-width="1"/>' +
                '<rect x="17" y="35.5" width="46" height="10" rx="1" fill="#ffffff" stroke="#64748b" stroke-width="1"/>' +
                '<rect x="17" y="47" width="46" height="10" rx="1" fill="#ffffff" stroke="#64748b" stroke-width="1"/>' +
                '<rect x="17" y="58.5" width="46" height="10.5" rx="1" fill="#ffffff" stroke="#64748b" stroke-width="1"/>' +
                '<line x1="35" y1="30.5" x2="45" y2="30.5" stroke="#1e3a5f" stroke-width="1.8" stroke-linecap="round"/>' +
                '<line x1="35" y1="40.5" x2="45" y2="40.5" stroke="#1e3a5f" stroke-width="1.8" stroke-linecap="round"/>' +
                '<line x1="35" y1="52" x2="45" y2="52" stroke="#1e3a5f" stroke-width="1.8" stroke-linecap="round"/>' +
                '<line x1="35" y1="63.7" x2="45" y2="63.7" stroke="#1e3a5f" stroke-width="1.8" stroke-linecap="round"/>' +
                (id === 'prepZone' ? '<text x="40" y="18" text-anchor="middle" font-size="8" font-weight="700" fill="#2563eb">הכנה</text>' : '') +
                '</svg>';
        case 'cooktop':
            return '<svg viewBox="0 0 80 84">' + base +
                '<rect x="20" y="16" width="40" height="4" rx="1" fill="#0f172a"/>' +
                '<circle cx="30" cy="14" r="3" fill="none" stroke="#ef4444" stroke-width="1.4"/>' +
                '<circle cx="50" cy="14" r="3" fill="none" stroke="#ef4444" stroke-width="1.4"/>' +
                '<rect x="17" y="27" width="46" height="10" rx="1" fill="#ffffff" stroke="#64748b" stroke-width="1.1"/>' +
                '<rect x="17" y="39" width="46" height="13" rx="1" fill="#ffffff" stroke="#64748b" stroke-width="1.1"/>' +
                '<rect x="17" y="54" width="46" height="13" rx="1" fill="#ffffff" stroke="#64748b" stroke-width="1.1"/>' +
                '<line x1="34" y1="32" x2="46" y2="32" stroke="#1e3a5f" stroke-width="2" stroke-linecap="round"/>' +
                '<line x1="34" y1="45.5" x2="46" y2="45.5" stroke="#1e3a5f" stroke-width="2" stroke-linecap="round"/>' +
                '<line x1="34" y1="60.5" x2="46" y2="60.5" stroke="#1e3a5f" stroke-width="2" stroke-linecap="round"/>' +
                '</svg>';
        case 'sink':
            return '<svg viewBox="0 0 80 84">' + base +
                '<path d="M40 20 L40 10 C40 6 47 6 47 11 L47 14" fill="none" stroke="#334155" stroke-width="2.2" stroke-linecap="round"/>' +
                '<rect x="24" y="20" width="32" height="3.5" rx="1" fill="#94a3b8"/>' +
                '<rect x="17" y="27" width="46" height="40" rx="1" fill="#ffffff" stroke="#64748b" stroke-width="1.2"/>' +
                '<line x1="58" y1="42" x2="58" y2="52" stroke="#1e3a5f" stroke-width="2.4" stroke-linecap="round"/>' +
                '</svg>';
        case 'dishwasher':
            return '<svg viewBox="0 0 80 84">' + base +
                '<rect x="17" y="27" width="46" height="8" rx="1" fill="#e2e8f0" stroke="#475569" stroke-width="1.2"/>' +
                '<circle cx="23" cy="31" r="1.4" fill="#1e3a5f"/><circle cx="28" cy="31" r="1.4" fill="#1e3a5f"/>' +
                '<rect x="46" y="29.5" width="12" height="3" rx="1" fill="#475569"/>' +
                '<rect x="17" y="36" width="46" height="31" rx="1" fill="#f1f5f9" stroke="#64748b" stroke-width="1.2"/>' +
                '</svg>';
        case 'dishwasherGap':
            return '<svg viewBox="0 0 80 84">' +
                '<rect x="12" y="20" width="56" height="4.5" rx="1" fill="#cbd5e1" stroke="#1e3a5f" stroke-width="1.3"/>' +
                '<rect x="16" y="25" width="48" height="51" rx="2" fill="#f8fafc" stroke="#94a3b8" stroke-width="1.6" stroke-dasharray="4 3"/>' +
                '<text x="40" y="54" text-anchor="middle" font-size="11" font-weight="700" fill="#64748b">60</text>' +
                '</svg>';
        case 'oven':
            return '<svg viewBox="0 0 80 84">' + base +
                '<rect x="17" y="27" width="46" height="7" fill="#1e293b"/>' +
                '<circle cx="24" cy="30.5" r="1.5" fill="#cbd5e1"/><circle cx="31" cy="30.5" r="1.5" fill="#cbd5e1"/><circle cx="56" cy="30.5" r="1.5" fill="#cbd5e1"/>' +
                '<rect x="17" y="34" width="46" height="33" rx="1" fill="#334155" stroke="#0f172a" stroke-width="1.2"/>' +
                '<rect x="22" y="39" width="36" height="22" rx="2" fill="#0f172a" stroke="#64748b" stroke-width="1"/>' +
                '<line x1="25" y1="37" x2="55" y2="37" stroke="#e2e8f0" stroke-width="1.8" stroke-linecap="round"/>' +
                '</svg>';
        case 'ovenTower':
            return '<svg viewBox="0 0 80 84">' +
                '<rect x="18" y="6" width="44" height="66" rx="2" fill="#f8fafc" stroke="#1e3a5f" stroke-width="1.8"/>' +
                '<rect x="21" y="72" width="38" height="6" fill="#475569"/>' +
                '<rect x="21" y="9" width="38" height="17" rx="1" fill="#ffffff" stroke="#64748b" stroke-width="1.1"/>' +
                '<rect x="21" y="28" width="38" height="22" rx="1" fill="#1e293b"/>' +
                '<rect x="25" y="33" width="30" height="13" rx="1.5" fill="#0f172a" stroke="#64748b" stroke-width="1"/>' +
                '<rect x="21" y="52" width="38" height="17" rx="1" fill="#ffffff" stroke="#64748b" stroke-width="1.1"/>' +
                '</svg>';
        case 'pantry':
            return '<svg viewBox="0 0 80 84">' +
                '<rect x="18" y="6" width="44" height="66" rx="2" fill="#f8fafc" stroke="#1e3a5f" stroke-width="1.8"/>' +
                '<rect x="21" y="72" width="38" height="6" fill="#475569"/>' +
                '<rect x="21" y="9" width="38" height="28" rx="1" fill="#ffffff" stroke="#64748b" stroke-width="1.1"/>' +
                '<rect x="21" y="39" width="38" height="30" rx="1" fill="#ffffff" stroke="#64748b" stroke-width="1.1"/>' +
                '<line x1="25" y1="26" x2="25" y2="34" stroke="#1e3a5f" stroke-width="2" stroke-linecap="round"/>' +
                '<line x1="25" y1="43" x2="25" y2="51" stroke="#1e3a5f" stroke-width="2" stroke-linecap="round"/>' +
                '</svg>';
        case 'spaceTower':
            return '<svg viewBox="0 0 80 84">' +
                '<rect x="28" y="6" width="24" height="66" rx="2" fill="#f8fafc" stroke="#1e3a5f" stroke-width="1.8"/>' +
                '<rect x="30" y="72" width="20" height="6" fill="#475569"/>' +
                '<rect x="31" y="10" width="18" height="12" rx="1" fill="#ffffff" stroke="#64748b" stroke-width="1"/>' +
                '<rect x="31" y="24" width="18" height="12" rx="1" fill="#ffffff" stroke="#64748b" stroke-width="1"/>' +
                '<rect x="31" y="38" width="18" height="12" rx="1" fill="#ffffff" stroke="#64748b" stroke-width="1"/>' +
                '<rect x="31" y="52" width="18" height="16" rx="1" fill="#ffffff" stroke="#64748b" stroke-width="1"/>' +
                '<text x="40" y="82" text-anchor="middle" font-size="7" font-weight="700" fill="#2563eb">40</text>' +
                '</svg>';
        case 'blindCorner':
            return '<svg viewBox="0 0 80 84">' +
                '<path d="M14 24 H50 V70 H14 Z" fill="#f8fafc" stroke="#1e3a5f" stroke-width="1.8"/>' +
                '<path d="M50 24 H66 V70 H50 Z" fill="#e2e8f0" stroke="#1e3a5f" stroke-width="1.5"/>' +
                '<rect x="18" y="30" width="28" height="10" rx="1" fill="#fff" stroke="#64748b"/>' +
                '<rect x="18" y="43" width="28" height="10" rx="1" fill="#fff" stroke="#64748b"/>' +
                '<rect x="18" y="56" width="28" height="10" rx="1" fill="#fff" stroke="#64748b"/>' +
                '<path d="M52 34 L62 38 L52 42 Z" fill="#2563eb"/>' +
                '</svg>';
        case 'fridge':
            return '<svg viewBox="0 0 80 84">' +
                '<rect x="18" y="6" width="44" height="72" rx="3" fill="#e2e8f0" stroke="#1e3a5f" stroke-width="1.8"/>' +
                '<line x1="18" y1="50" x2="62" y2="50" stroke="#64748b" stroke-width="1.4"/>' +
                '<line x1="24" y1="24" x2="24" y2="44" stroke="#334155" stroke-width="2.4" stroke-linecap="round"/>' +
                '<line x1="24" y1="56" x2="24" y2="68" stroke="#334155" stroke-width="2.4" stroke-linecap="round"/>' +
                '</svg>';
        case 'filler5':
        case 'filler10': {
            const w = id === 'filler10' ? 18 : 10;
            const x = 40 - w / 2;
            return '<svg viewBox="0 0 80 84">' +
                '<rect x="' + x + '" y="20" width="' + w + '" height="54" rx="1.5" fill="#e2e8f0" stroke="#1e3a5f" stroke-width="1.8"/>' +
                '<line x1="' + (x - 8) + '" y1="47" x2="' + (x - 2) + '" y2="47" stroke="#2563eb" stroke-width="1.6"/>' +
                '<line x1="' + (x + w + 2) + '" y1="47" x2="' + (x + w + 8) + '" y2="47" stroke="#2563eb" stroke-width="1.6"/>' +
                '</svg>';
        }
        default:
            return '<svg viewBox="0 0 80 84">' + base + '</svg>';
    }
}

/** Centered modal popup with visual thumbnails for picking a kitchen bay preset. */
window._openKitchenPresetPopup = function(anchor) {
    const prev = document.getElementById('kit-preset-modal-overlay');
    if (prev) prev.remove();

    const overlay = document.createElement('div');
    overlay.id = 'kit-preset-modal-overlay';
    overlay.className = 'kit-preset-modal-overlay';
    overlay.setAttribute('dir', 'rtl');

    let cardsHtml = '';
    (window.KITCHEN_UNIT_PRESETS || []).forEach(function(p) {
        const wBadge = (p.spec && p.spec.width) ? ('<span class="kit-preset-card-badge">' + p.spec.width + ' ס"מ</span>') : '';
        cardsHtml += '<button type="button" class="kit-preset-card" data-preset="' + p.id + '">' +
            wBadge +
            '<div class="kit-preset-card-thumb">' + _kitPresetThumbSvg(p.id) + '</div>' +
            '<div class="kit-preset-card-label">' + p.label + '</div>' +
            '</button>';
    });

    overlay.innerHTML =
        '<div class="kit-preset-modal" role="dialog" aria-modal="true" aria-label="בחר פריסט יחידת מטבח">' +
            '<div class="kit-preset-modal-header">' +
                '<div class="kit-preset-modal-title"><i class="fa-solid fa-layer-group"></i> בחר פריסט יחידת מטבח</div>' +
                '<button type="button" class="kit-preset-modal-close" aria-label="סגור"><i class="fa-solid fa-xmark"></i></button>' +
            '</div>' +
            '<div class="kit-preset-modal-grid">' + cardsHtml + '</div>' +
        '</div>';

    document.body.appendChild(overlay);

    const closeModal = function() {
        overlay.remove();
        document.removeEventListener('keydown', onKey);
    };
    const onKey = function(e) { if (e.key === 'Escape') closeModal(); };
    document.addEventListener('keydown', onKey);

    overlay.addEventListener('click', function(e) {
        if (e.target === overlay) closeModal();
    });
    overlay.querySelector('.kit-preset-modal-close').addEventListener('click', closeModal);
    overlay.querySelectorAll('.kit-preset-card').forEach(function(card) {
        card.addEventListener('click', function() {
            const id = card.getAttribute('data-preset');
            const preset = (window.KITCHEN_UNIT_PRESETS || []).find(function(p) { return p.id === id; });
            closeModal();
            if (anchor) window._kitchenAddUnitOnWing(anchor.wingId, anchor.end, preset ? preset.spec : null);
        });
    });
};

document.addEventListener('DOMContentLoaded', function() {
    window._setKitchenPresetButtonsVisible(false);
    if (window._initKitchenAdminGate) window._initKitchenAdminGate();
    _syncKitchenModeClass();
});
