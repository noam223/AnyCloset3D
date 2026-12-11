// ==========================================
// 1. ניהול מצב (State), היסטוריה, תמחור ראשי
// ==========================================
const MAX_COL_WIDTH = 120;
const MIN_COL_WIDTH = 1;
const MIN_WARDROBE_WIDTH = 10;
window.MIN_WARDROBE_WIDTH = MIN_WARDROBE_WIDTH;
// Kitchen-wide worktop/plinth settings live on state.wings.center.kitchenSettings.
// Missing keys fall back to the legacy look so older kitchen projects render unchanged.
// worktopOverhang is measured past the door face; null = legacy worktop flush with the carcass.
window.KIT_SETTINGS_LEGACY = { worktopT: 2.8, worktopOverhang: null, plinthSetback: 0, backsplash: 0, upperH: 70, upperMode: 'standard', cooktopFuel: 'gas' };
window.KIT_SETTINGS_NEW = { worktopT: 2, worktopOverhang: 2, plinthSetback: 5, backsplash: 0, upperH: 70, upperMode: 'standard', cooktopFuel: 'gas' };
window._kitSettings = function() {
    const c = (typeof state !== 'undefined' && state.wings) ? state.wings.center : null;
    const s = (c && c.kitchenSettings) || {};
    const out = {};
    Object.keys(window.KIT_SETTINGS_LEGACY).forEach(function(k) {
        out[k] = (s[k] != null) ? s[k] : window.KIT_SETTINGS_LEGACY[k];
    });
    return out;
};
// Shelves may always touch each other (no minimum gap)
let MIN_SHELF_GAP = 0;
window.MIN_SHELF_GAP = MIN_SHELF_GAP;
const MAX_GLOBAL_HEIGHT = 370;
window.MAX_GLOBAL_HEIGHT = MAX_GLOBAL_HEIGHT;
const MAX_OVERLAY_DOOR_HEIGHT = 270;
window.MAX_OVERLAY_DOOR_HEIGHT = MAX_OVERLAY_DOOR_HEIGHT;
/** Melamine frame doors (מסגרת מלמין / חזיתות פרופיל) — hard max leaf height. */
const MAX_FRAMED_MELAMINE_DOOR_HEIGHT = 240;
window.MAX_FRAMED_MELAMINE_DOOR_HEIGHT = MAX_FRAMED_MELAMINE_DOOR_HEIGHT;
const MAX_COLUMNS = 10;
window.MAX_COLUMNS = MAX_COLUMNS;

window._framedMelamineMaxH = function() {
    return (typeof MAX_FRAMED_MELAMINE_DOOR_HEIGHT !== 'undefined') ? MAX_FRAMED_MELAMINE_DOOR_HEIGHT : 240;
};

/** true = blocked (too tall). Shows an error toast/alert. */
window._rejectFramedMelamineHeight = function(doorH) {
    const maxH = window._framedMelamineMaxH();
    if (!(doorH > maxH + 0.05)) return false;
    const msg = 'דלת מסגרת מלמין מוגבלת עד ' + maxH + ' ס"מ גובה (גובה נוכחי: ' + Math.round(doorH) + ' ס"מ)';
    if (typeof _showToast === 'function') _showToast(msg, 4500);
    else alert(msg);
    return true;
};

/** Tallest overlay / FC door that is (or would be) framed melamine on this wing. */
window._tallestFramedMelamineDoorCm = function(wing, opts) {
    opts = opts || {};
    const w = wing || (typeof getWing === 'function' ? getWing() : null) || state;
    if (!w) return 0;
    const treatAllAsFramed = !!opts.treatAllAsFramed || (w.frontFaceStyle || 'solid') === 'profile';
    let maxH = 0;
    (w.columns || []).forEach(function(col) {
        if (!col) return;
        (col.doors || []).forEach(function(door) {
            if (!door) return;
            if (!treatAllAsFramed && door.style !== 'framed_melamine') return;
            const h = (typeof overlayDoorHeightCm === 'function')
                ? overlayDoorHeightCm(col, door.startRow, door.endRow)
                : 0;
            if (h > maxH) maxH = h;
        });
        (col.compartments || []).forEach(function(comp, r) {
            if (!comp) return;
            const cellH = (typeof _compartmentBounds === 'function')
                ? (function() {
                    const b = _compartmentBounds(col, r, w);
                    return b ? Math.max(0, b.h != null ? b.h : (b.topY - b.bottomY)) : 0;
                })()
                : 0;
            if (treatAllAsFramed || comp.doorStyle === 'framed_melamine') {
                if (cellH > maxH) maxH = cellH;
            }
            if (Array.isArray(comp.zoneDoorGroups)) {
                comp.zoneDoorGroups.forEach(function(g) {
                    if (!g) return;
                    if (!treatAllAsFramed && g.style !== 'framed_melamine') return;
                    if (cellH > maxH) maxH = cellH;
                });
            }
            if (Array.isArray(comp.subCells)) {
                comp.subCells.forEach(function(sub) {
                    if (!sub || !Array.isArray(sub.zonesDoorStyle)) return;
                    for (let i = 0; i < sub.zonesDoorStyle.length; i++) {
                        if (!treatAllAsFramed && sub.zonesDoorStyle[i] !== 'framed_melamine') continue;
                        if (cellH > maxH) maxH = cellH;
                    }
                });
            }
        });
    });
    const fc = w.fullCorner;
    if (fc && Array.isArray(fc.compartments)) {
        const t = w.thickness || 1.7;
        const allY = [(w.plinthHeight || 7) + t].concat(fc.shelvesY || []).concat([(w.globalHeight || 240) - t]);
        let spanStart = -1;
        let spanStyle = null;
        const flush = function(endR) {
            if (spanStart < 0) return;
            if (!treatAllAsFramed && spanStyle !== 'framed_melamine') return;
            const y0 = allY[spanStart];
            const y1 = allY[endR + 1];
            if (y0 != null && y1 != null && (y1 - y0) > maxH) maxH = y1 - y0;
        };
        for (let r = 0; r < fc.compartments.length; r++) {
            const c = fc.compartments[r] || {};
            const door = c.door !== undefined ? c.door
                : (c.type === 'door_regular' || c.type === 'door_glass' ? 'right' : 'empty');
            const style = c.doorStyle || 'solid';
            const on = door && door !== 'empty';
            if (on) {
                if (spanStart < 0) { spanStart = r; spanStyle = style; }
                else if (style !== spanStyle) { flush(r - 1); spanStart = r; spanStyle = style; }
            } else {
                flush(r - 1);
                spanStart = -1;
                spanStyle = null;
            }
        }
        flush(fc.compartments.length - 1);
    }
    return maxH;
};

// ---- Wing factory ----
/** Infer plinthStyle from legacy cabinetModel / columns when field missing. */
window._inferPlinthStyle = function(src) {
    if (!src) return 'regular';
    if (src.plinthStyle) return src.plinthStyle;
    const m = src.cabinetModel || 'c9';
    if (m === 'maya') return 'recessed';
    if (m === 'regalim') return 'legs';
    const cols = src.columns || [];
    if (cols.some(function(c) { return c && ((c.floorOffset || 0) > 0 || c.noPlinth); })) return 'floating';
    return 'regular';
};

/** Infer frontStyle from legacy cabinetModel / plinthStyle when field missing. */
window._inferFrontStyle = function(src) {
    if (!src) return 'external';
    if (src.frontStyle) return src.frontStyle;
    const m = src.cabinetModel || 'c9';
    if (m === 'ab2' || m === 'ab2_nohoney') return 'internal';
    const ps = src.plinthStyle || window._inferPlinthStyle(src);
    // C9 (or custom_size) on legs → internal fronts
    if (ps === 'legs' && m !== 'regalim') return 'internal';
    return 'external';
};

/** Ensure plinthStyle/frontStyle/frontFaceStyle exist on a wing or state-like object. */
window._ensurePlinthFrontStyles = function(src) {
    if (!src) return src;
    if (!src.plinthStyle) src.plinthStyle = window._inferPlinthStyle(src);
    if (!src.frontStyle) src.frontStyle = window._inferFrontStyle(src);
    if (!src.frontFaceStyle) src.frontFaceStyle = 'solid';
    return src;
};

window._plinthStyleLabel = function(ps) {
    if (ps === 'recessed') return 'צוקל נסתר';
    if (ps === 'legs') return 'רגליים';
    if (ps === 'floating') return 'תלוי';
    return 'צוקל רגיל';
};

window._frontStyleLabel = function(fs) {
    return fs === 'internal' ? 'חזיתות פנימיות' : 'חזיתות חיצוניות';
};

window._frontFaceStyleLabel = function(ffs) {
    return ffs === 'profile' ? 'חזיתות פרופיל' : 'רגיל';
};

/** Value shown in סוג חזיתות select (profile overrides external/internal display). */
window._frontStyleSelectValue = function(src) {
    src = src || (typeof state !== 'undefined' ? state : null);
    if (!src) return 'external';
    if ((src.frontFaceStyle || 'solid') === 'profile') return 'profile';
    return src.frontStyle || (typeof window._inferFrontStyle === 'function' ? window._inferFrontStyle(src) : 'external');
};

/** Apply solid / framed_melamine to every door leaf on a wing (columns + zones + full-corner). */
window._applyDoorStyleToAllFronts = function(wing, style) {
    if (!wing) return;
    const st = style === 'framed_melamine' ? 'framed_melamine' : 'solid';
    (wing.columns || []).forEach(function(col) {
        if (!col) return;
        (col.doors || []).forEach(function(d) { if (d) d.style = st; });
        (col.compartments || []).forEach(function(comp) {
            if (!comp) return;
            if (comp.doorStyle) comp.doorStyle = st;
            if (Array.isArray(comp.zoneDoorGroups)) {
                comp.zoneDoorGroups.forEach(function(g) { if (g) g.style = st; });
            }
            if (Array.isArray(comp.subCells)) {
                comp.subCells.forEach(function(sub) {
                    if (!sub) return;
                    if (Array.isArray(sub.zonesDoorStyle)) {
                        for (var i = 0; i < sub.zonesDoorStyle.length; i++) {
                            if (sub.zonesDoorStyle[i]) sub.zonesDoorStyle[i] = st;
                        }
                    }
                });
            }
        });
    });
    const fc = wing.fullCorner;
    if (fc && Array.isArray(fc.compartments)) {
        fc.compartments.forEach(function(c) {
            if (c && c.doorStyle) c.doorStyle = st;
        });
    }
};

function createWingData(overrides) {
    const base = {
        cabinetModel: 'c9',
        plinthStyle: 'regular',   // regular | recessed | legs | floating
        frontStyle: 'external',   // external | internal
        frontFaceStyle: 'solid',  // solid | profile (all fronts = framed melamine)
        placement: 'wall',
        width: 160, globalHeight: 240, depth: 54,
        thickness: 1.7,
        plinthHeight: 8.75,
        hasDoors: true,
        handleType: '',
        handleStyle: 'none', // no handle chosen yet — must be picked before a customer order prints
        handleVariant: 'pipe_silver',
        ridingColor: 'black',
        hingeTypeId: 'std', // selected hinge hardware from pricing hingeTypes
        cabinetName: '',
        cabinetModelLabel: '',
        cabinetNotes: '',
        boardMaterial: 'melamine',
        materialBody: 'white_matte',
        materialInternal: 'white_matte',
        materialExternal: 'white_matte',
        materialDesk: 'white_matte',
        materialDeskDrawer: 'white_matte',
        materialOpenCell: 'white_matte',
        materialBack: 'white_matte',
        materialBackByType: { mezuzah: null, back8: null, back17: null, stretcher: null },
        materialSideCabinet: 'white_matte',
        materialTopPanel: 'white_matte',
        glassTint: 'clear',
        activeColorPart: 'materialBody',
        columns: [],
        wingPosition: 'side',
        desk: { side: 'none', width: 100, height: 80, hasDrawers: true, drawerHeight: 12, drawerCount: null, mergeDrawers: false, floating: false },
        writingDesk: { height: 75, hasDrawers: true, drawerCount: 2, drawerHeight: 12, floating: false },
        floatingShelf: { thicknessMm: 17 },
        spaceAppliance: null,
        corner: { side: 'none', width: 60, height: 90, depth: 54, type: 'shelves', shelves: 3, drawerCount: 4 },
        // size 100 → door leaf ≈ 46cm with depth 54; 2× cross_hanging (not one full-height cell)
        fullCorner: {
            size: 100, shelves: 1, shelvesY: [],
            compartments: [
                { content: 'cross_hanging', door: 'empty' },
                { content: 'cross_hanging', door: 'empty' }
            ]
        },
        sideCabinet: null,
        manualPrice: null,
        // Painted double wall around the carcass (fronts end up flush inside it); boards use materialExternal
        outerShell: { enabled: false, left: true, right: true, top: true, bottom: false },
        // Routed front design (see front-design.js) — MDF fronts only (boardMaterial mdf | schleiflack)
        frontDesign: { pattern: 'none', handle: 'none' },
        // ---- Bathroom cabinet data (enabled only when presetId === 'bathroom') ----
        bathroomStyle: 'standing',    // 'standing' | 'hanging'
        countertopType: 'integral',   // 'integral' | 'butcher26' | 'butcher40' | 'corian12'
        doorGrooveStyle: 'plain',     // 'plain' | 'h_grooves' | 'v_grooves' | 'waves'
        vesselSinkOffsetX: 0,         // cm offset from column center (for vessel sink drag)
        // ---- Sliding wardrobe data (enabled only when presetId === 'sliding') ----
        slidingDoor: {
            enabled: false,
            profileColor: 'nickel',   // 'black' | 'cream' | 'white' | 'nickel' | 'gold_matte'
            doorPanelType: 'solid',   // 'solid' | 'glass' | 'mirror' — global fallback
            doorPanels: [],           // per-door panel type: ['solid','glass','mirror',...] indexed by door number
            numDoors: 2,              // auto-calculated, can be overridden
            manualNumDoors: false     // true when user has manually set numDoors
        }
    };
    return Object.assign(base, overrides || {});
}

// ---- Helper: auto-calculate sliding door count from width ----
function _calcSlidingDoorCount(widthCm) {
    // Every 110 cm = 1 door, minimum 2
    return Math.max(2, Math.ceil(widthCm / 110));
}

// ---- Sync sliding wardrobe: numDoors + numColumns must always match ----
// Each door gets its own column. Partitions fall between every 2 doors.
function _syncSlidingColumns(wing) {
    if (!wing || !wing.slidingDoor || !wing.slidingDoor.enabled) return;
    const numDoors = wing.slidingDoor.numDoors || 2;
    const t = wing.thickness || 1.7;
    // Inner width = total width minus 2 outer walls minus (numDoors-1) partition walls
    const innerWidth = wing.width - t * 2 - t * (numDoors - 1);
    const colWidth = innerWidth / numDoors;
    wing.columns = Array.from({ length: numDoors }, () => {
        const col = {
            type: 'normal',
            width: colWidth,
            height: wing.globalHeight,
            shelves: 0,
            splitY: null,
            shelvesY: [],
            compartments: [],
            doors: [],
            floorOffset: 0,
            topPanel: false,
            sinkPanel: false,
            backType: 'mezuzah',
            backStretchers: { height: 10, count: 1, ys: [] },
            stretcherShelfIdxs: []
        };
        _distributeShelves(col, wing);
        return col;
    });
    // Sync doorPanels array length to numDoors — preserve existing per-door types
    const sd = wing.slidingDoor;
    if (!sd.doorPanels) sd.doorPanels = [];
    while (sd.doorPanels.length < numDoors) sd.doorPanels.push(sd.doorPanelType || 'solid');
    if (sd.doorPanels.length > numDoors) sd.doorPanels.length = numDoors;
}

// ---- Helper: get sliding door data for active wing ----
window.getSlidingDoor = function() {
    const w = getWing();
    if (!w) return { enabled: false, profileColor: 'nickel', doorPanelType: 'solid', doorPanels: [], doorColors: [], numDoors: 2, manualNumDoors: false };
    return w.slidingDoor || { enabled: false, profileColor: 'nickel', doorPanelType: 'solid', doorPanels: [], doorColors: [], numDoors: 2, manualNumDoors: false };
};

// ---- Update sliding door property ----
window.updateSlidingDoor = function(key, value) {
    const w = getWing();
    if (!w || !w.slidingDoor) return;
    if (key === 'numDoors') {
        const n = Math.max(2, Math.min(8, parseInt(value) || 2));
        w.slidingDoor.numDoors = n;
        w.slidingDoor.manualNumDoors = true;
        const el = document.getElementById('inp-sd-doors');
        if (el) el.value = n;
        const lbl = document.getElementById('val-sd-doors');
        if (lbl) lbl.innerText = n;
        // Sync columns to match new door count
        _syncSlidingColumns(w);
        const colInput = document.getElementById('inp-columns');
        const colLbl = document.getElementById('val-columns');
        if (colInput) colInput.value = n;
        if (colLbl) colLbl.innerText = n;
    } else if (key === 'profileColor') {
        w.slidingDoor.profileColor = value;
        // Update button highlights
        document.querySelectorAll('.sd-profile-btn').forEach(b => {
            b.style.outline = b.dataset.color === value ? '2.5px solid var(--accent)' : '';
            b.style.outlineOffset = b.dataset.color === value ? '2px' : '';
        });
    } else if (key === 'doorPanelType') {
        w.slidingDoor.doorPanelType = value;
        document.querySelectorAll('.sd-panel-btn').forEach(b => {
            b.classList.toggle('active', b.dataset.panel === value);
        });
    }
    buildCabinet(); calculatePrice(); saveHistoryState();
    // Rebuild per-door panel tabs UI after any change
    if (typeof window._rebuildDoorPanelTabs === 'function') window._rebuildDoorPanelTabs();
};

// ---- Update per-door panel type ----
window.updateSlidingDoorPanel = function(doorIndex, panelType) {
    const w = getWing();
    if (!w || !w.slidingDoor) return;
    if (!w.slidingDoor.doorPanels) w.slidingDoor.doorPanels = [];
    w.slidingDoor.doorPanels[doorIndex] = panelType;
    if (panelType === 'glass') {
        if (!w.slidingDoor.doorGlassTints) w.slidingDoor.doorGlassTints = [];
        if (!w.slidingDoor.doorGlassTints[doorIndex]) {
            w.slidingDoor.doorGlassTints[doorIndex] = w.glassTint || 'clear';
        }
    }
    // Keep color tab on this door while editing its type
    state.activeColorPart = 'slidingDoor_' + doorIndex;
    buildCabinet(); calculatePrice(); saveHistoryState();
    if (typeof window._syncSlidingDoorTypePanel === 'function') window._syncSlidingDoorTypePanel();
    if (typeof window._updateMaterialTabVisibility === 'function') window._updateMaterialTabVisibility(w);
    if (typeof window._syncPartTabDots === 'function') window._syncPartTabDots();
};

/** Per-door glass tint for sliding panels (שקופה / אנטי סאן). */
window.updateSlidingDoorGlassTint = function(doorIndex, tintKey) {
    const w = getWing();
    if (!w || !w.slidingDoor) return;
    if (!window.GLASS_TINTS || !window.GLASS_TINTS[tintKey]) return;
    if (!w.slidingDoor.doorGlassTints) w.slidingDoor.doorGlassTints = [];
    w.slidingDoor.doorGlassTints[doorIndex] = tintKey;
    // Keep wing-level tint in sync for the first glass door (hinged helpers / legacy)
    w.glassTint = tintKey;
    state.activeColorPart = 'slidingDoor_' + doorIndex;
    buildCabinet(); calculatePrice(); saveHistoryState();
    if (typeof window._syncSlidingDoorTypePanel === 'function') window._syncSlidingDoorTypePanel();
    if (typeof window._syncPartTabDots === 'function') window._syncPartTabDots();
};

// ---- Update per-door color (for solid panel type) ----
window.updateSlidingDoorColor = function(doorIndex, colorKey) {
    const w = getWing();
    if (!w || !w.slidingDoor) return;
    if (!w.slidingDoor.doorColors) w.slidingDoor.doorColors = [];
    w.slidingDoor.doorColors[doorIndex] = colorKey;
    buildCabinet(); calculatePrice(); saveHistoryState();
    if (typeof window._syncSlidingDoorTypePanel === 'function') window._syncSlidingDoorTypePanel();
    if (typeof window._syncPartTabDots === 'function') window._syncPartTabDots();
};

// ---- Helper: create a fresh sideCabinet wing-like object ----
function _createSideCabinetData(mainWing) {
    const w = mainWing || getWing();
    const scWidth = 40; // default protrusion width (cm)
    const innerW = scWidth - (w.thickness || 1.7) * 2;
    const col = {
        type: 'normal', width: innerW, height: w.globalHeight || 240,
        shelves: 3, splitY: null, shelvesY: [], compartments: [], doors: [], floorOffset: 0
    };
    _distributeShelves(col, w);
    return {
        side: 'none',          // 'left' | 'right' | 'both'
        width: scWidth,        // legacy / shared width (kept for backward compat)
        widthRight: scWidth,   // protrusion of the RIGHT side cabinet
        widthLeft: scWidth,    // protrusion of the LEFT side cabinet
        globalHeight: w.globalHeight || 240,
        depth: w.depth || 54,
        thickness: w.thickness || 1.7,
        plinthHeight: w.plinthHeight || 8.75,
        hasDoors: w.hasDoors !== false,
        handleType: w.handleType || '',
        handleStyle: w.handleStyle || 'pipe',
        handleVariant: w.handleVariant || 'pipe_silver',
        ridingColor: w.ridingColor || 'black',
        hingeTypeId: w.hingeTypeId || 'std',
        cabinetModel: w.cabinetModel || 'c9',
        boardMaterial: w.boardMaterial || 'melamine',
        materialBody: w.materialSideCabinet || 'white_matte',
        materialInternal: w.materialSideCabinet || 'white_matte',
        materialExternal: w.materialExternal || 'white_matte',
        materialDesk: w.materialSideCabinet || 'white_matte',
        materialOpenCell: w.materialSideCabinet || 'white_matte',
        materialBack: w.materialSideCabinet || 'white_matte',
        activeColorPart: 'materialBody',
        columns: [col],
        wingPosition: 'side',
        desk: { side: 'none', width: 100, height: 80, hasDrawers: false, drawerHeight: 12, drawerCount: null, mergeDrawers: false, floating: false },
        corner: { side: 'none', width: 60, height: 90, depth: 54, type: 'shelves', shelves: 3, drawerCount: 4 },
        fullCorner: {
            size: 100, shelves: 1, shelvesY: [],
            compartments: [
                { content: 'cross_hanging', door: 'empty' },
                { content: 'cross_hanging', door: 'empty' }
            ]
        },
        manualPrice: null,
        manualInstallPrice: null
    };
}

const state = {
    // ---- Global (not per-wing) ----
    presetId: 'linear',
    viewMode: 'front',
    selection: { colIndex: -1, rows: [] },
    hoveredColIndex: -1,
    activeEditCol: -1,
    dimData: [],
    bpData: [],
    blueprintCutouts: [],
    blueprintCellDimOffsets: {},
    blueprintDimOffsets: {},
    // Selective blueprint dims: default show all; per-item overrides + hide-all toggles
    blueprintInternalDimsDefault: true,
    blueprintCellDimShown: {},
    blueprintColWidthDimsDefault: true,
    blueprintColWidthDimShown: {},
    blueprintHeightDimsDefault: true,
    customer: { name: '', phone: '', orderNum: '', address: '', deliveryDate: '' },
    // Editable title + intro text on order/factory print forms
    orderForm: { factory: { title: '', notes: '' }, customer: { title: '', notes: '' } },
    orderCart: [],
    cartTrash: [],
    editingCartIndex: -1,
    currentInstallPrice: 0,
    currentCostPrice: 0,
    history: [],
    historyIndex: -1,
    /** Per-cabinet undo stacks keyed by rawState.cartUid. state.history is the active bag. */
    _historyByUid: {},
    _historyActiveUid: null,
    isRestoring: false,
    // ---- Per-part color overrides (part-paint mode): fullPartId → colorKey ----
    partColors: {},
    // ---- Room wall position: 'center' | 'left' | 'right' (linear/sliding only) ----
    roomWall: 'center',

    // ---- Wing system ----
    activeWing: 'center',
    wingEditMode: false,
    wingEditSnapshot: null,
    wings: {
        center: null, // will be set below
        left: null,
        right: null
    },
    // ---- Inline upper unit editing (no separate wing edit mode) ----
    _activeUpperUnit: null,       // e.g. 'upperUnit_center' when editing inline
    _activeUpperUnitParent: null  // e.g. 'center'
};

// Initialize center wing with default columns
(function() {
    const w = createWingData();
    // distribute 2 columns
    const innerWidth = w.width - (w.thickness * 2) - w.thickness;
    const colWidth = innerWidth / 2;
    w.columns = [0, 1].map(() => {
        const col = {
            type: 'normal', width: colWidth, height: w.globalHeight, shelves: 0, splitY: null,
            shelvesY: [], compartments: [], doors: [], floorOffset: 0,
            backType: 'mezuzah', backStretchers: { height: 10, count: 1, ys: [] }
        };
        _distributeShelves(col, w);
        return col;
    });
    state.wings.center = w;
})();

// ---- Helper: get active wing data ----
// When state._activeUpperUnit is set, returns the upper unit wing for sidebar editing.
window.getWing = function() {
    if (state._activeUpperUnit) return state.wings[state._activeUpperUnit] || null;
    const aw = state.activeWing;
    if (aw === 'full_corner_right') return state.wings.right;
    if (aw === 'full_corner_left')  return state.wings.left;
    if (aw === 'sideCabinetRight' || aw === 'sideCabinetLeft') return state.wings.center ? state.wings.center.sideCabinet : null;
    return state.wings[aw];
};

// ---- Proxy: read per-wing fields from active wing ----
// These getters/setters make existing code like state.width work transparently
const _wingFields = [
    'cabinetModel','cabinetTypeId','plinthStyle','frontStyle','frontFaceStyle','placement','width','globalHeight','depth','thickness','plinthHeight',
    'hasDoors','handleType','handleStyle','handleVariant','ridingColor','hingeTypeId','cabinetName','cabinetModelLabel','cabinetNotes','boardMaterial',
    'materialBody','materialInternal','materialExternal','materialDesk','materialDeskDrawer','materialOpenCell','materialBack',
    'materialBackByType',
    'materialSideCabinet','materialTopPanel','glassTint',
    'activeColorPart','columns','desk','corner','fullCorner','sideCabinet','manualPrice','manualInstallPrice',
    'slidingDoor','outerShell','frontDesign'
];

/** Column back types used in quick-edit + 3D + color tabs */
window._BACK_TYPE_DEFS = [
    { id: 'mezuzah', label: 'גב מזונית', shortLabel: 'מזונית', thicknessCm: 0.5, grooveInsetCm: 1 },
    { id: 'back8', label: 'גב 8 מ"מ', shortLabel: 'גב 8', thicknessCm: 0.8, grooveInsetCm: 0 },
    { id: 'back17', label: 'גב 17 מ"מ', shortLabel: 'גב 17', thicknessCm: 1.7, grooveInsetCm: 0 },
    { id: 'stretcher', label: 'קושרת', shortLabel: 'קושרת', thicknessCm: 1.7, grooveInsetCm: 0 }
];
window._BACK_TYPE_LABEL = function(id) {
    const d = (window._BACK_TYPE_DEFS || []).find(function(x) { return x.id === id; });
    return d ? d.label : 'גב מזונית';
};
window._ensureMaterialBackByType = function(wing) {
    const w = wing || (typeof getWing === 'function' ? getWing() : null);
    if (!w) return { mezuzah: null, back8: null, back17: null, stretcher: null };
    if (!w.materialBackByType || typeof w.materialBackByType !== 'object') {
        w.materialBackByType = { mezuzah: null, back8: null, back17: null, stretcher: null };
    }
    ['mezuzah', 'back8', 'back17', 'stretcher'].forEach(function(k) {
        if (w.materialBackByType[k] === undefined) w.materialBackByType[k] = null;
    });
    return w.materialBackByType;
};
window._ensureColumnBackFields = function(col) {
    if (!col) return col;
    if (!col.backType || !['mezuzah', 'back8', 'back17', 'stretcher'].includes(col.backType)) {
        col.backType = 'mezuzah';
    }
    if (!col.backStretchers || typeof col.backStretchers !== 'object') {
        col.backStretchers = { height: 10, count: 1, ys: [] };
    }
    if (!(col.backStretchers.height > 0)) col.backStretchers.height = 10;
    if (!(col.backStretchers.count > 0)) col.backStretchers.count = 1;
    if (!Array.isArray(col.backStretchers.ys)) col.backStretchers.ys = [];
    return col;
};
window._defaultBackStretcherYs = function(col, count, height) {
    const t = (typeof state !== 'undefined' && state.thickness) ? state.thickness : 1.7;
    const plinthH = (typeof state !== 'undefined' && state.plinthHeight) ? state.plinthHeight : 8.75;
    const fo = col.floorOffset || 0;
    const bottomEdge = (col.noPlinth || fo > 0)
        ? ((fo > 0 ? fo : 0) + t)
        : (plinthH + t);
    const topEdge = (col.height || 240) - t;
    const half = (height || 10) / 2;
    const lo = bottomEdge + half + 0.5;
    const hi = topEdge - half - 0.5;
    const n = Math.max(1, Math.min(6, count | 0));
    // Keep stretchers near top/bottom — not mid-cell, where height labels sit and block drag handles
    if (hi <= lo) return [Math.round(hi * 10) / 10];
    if (n === 1) return [Math.round(hi * 10) / 10];
    const ys = [];
    for (let i = 0; i < n; i++) {
        ys.push(Math.round((lo + (hi - lo) * (i / (n - 1))) * 10) / 10);
    }
    return ys;
};
window._syncBackStretcherYs = function(col) {
    window._ensureColumnBackFields(col);
    const bs = col.backStretchers;
    const n = Math.max(1, Math.min(6, Math.round(bs.count) || 1));
    bs.count = n;
    const h = bs.height || 10;
    if (!bs.ys.length) {
        bs.ys = window._defaultBackStretcherYs(col, n, h);
        return bs.ys;
    }
    // Migrate legacy single stretcher stuck at mid-column (under cell height UI)
    if (n === 1 && bs.ys.length === 1) {
        const defaults = window._defaultBackStretcherYs(col, 1, h);
        const mid = ((col.height || 240) / 2);
        if (Math.abs(bs.ys[0] - mid) < Math.max(8, h)) {
            bs.ys = defaults;
            return bs.ys;
        }
    }
    if (bs.ys.length > n) bs.ys = bs.ys.slice(0, n);
    while (bs.ys.length < n) {
        const defaults = window._defaultBackStretcherYs(col, n, h);
        const next = defaults.find(function(y) {
            return bs.ys.every(function(ex) { return Math.abs(ex - y) > h + 1; });
        });
        bs.ys.push(next != null ? next : defaults[bs.ys.length] || defaults[0]);
    }
    bs.ys.sort(function(a, b) { return a - b; });
    return bs.ys;
};
window._getBackMaterialKey = function(backType) {
    const type = backType || 'mezuzah';
    const byType = window._ensureMaterialBackByType();
    if (byType && byType[type]) return byType[type];
    return (typeof state !== 'undefined' && state.materialBack) ? state.materialBack : 'white_matte';
};
window._collectUsedBackTypes = function(columns) {
    const cols = columns || (typeof state !== 'undefined' ? state.columns : null) || [];
    const set = {};
    cols.forEach(function(col) {
        if (!col) return;
        window._ensureColumnBackFields(col);
        set[col.backType || 'mezuzah'] = true;
    });
    const order = ['mezuzah', 'back8', 'back17', 'stretcher'];
    return order.filter(function(id) { return set[id]; });
};
window._backTypeFromColorPart = function(part) {
    if (!part || typeof part !== 'string') return null;
    if (part === 'materialBack') return null;
    const m = part.match(/^materialBack_(mezuzah|back8|back17|stretcher)$/);
    return m ? m[1] : null;
};

_wingFields.forEach(field => {
    Object.defineProperty(state, field, {
        get() {
            // When editing upper unit inline, proxy reads go to the upper unit wing
            if (state._activeUpperUnit) {
                const uuW = state.wings[state._activeUpperUnit];
                return uuW ? uuW[field] : undefined;
            }
            // full_corner_right / full_corner_left → resolve to the real side's wing data
            const aw = state.activeWing;
            if (aw === 'full_corner_right') return state.wings.right ? state.wings.right[field] : undefined;
            if (aw === 'full_corner_left')  return state.wings.left  ? state.wings.left[field]  : undefined;
            if (aw === 'sideCabinetRight' || aw === 'sideCabinetLeft') {
                const sc = state.wings.center ? state.wings.center.sideCabinet : null;
                return sc ? sc[field] : undefined;
            }
            return state.wings[aw] ? state.wings[aw][field] : undefined;
        },
        set(v) {
            // When editing upper unit inline, proxy writes go to the upper unit wing
            if (state._activeUpperUnit) {
                const uuW = state.wings[state._activeUpperUnit];
                if (uuW) uuW[field] = v;
                return;
            }
            const aw = state.activeWing;
            if (aw === 'full_corner_right') { if (state.wings.right)  state.wings.right[field]  = v; return; }
            if (aw === 'full_corner_left')  { if (state.wings.left)   state.wings.left[field]   = v; return; }
            if (aw === 'sideCabinetRight' || aw === 'sideCabinetLeft') {
                const sc = state.wings.center ? state.wings.center.sideCabinet : null;
                if (sc) sc[field] = v;
                return;
            }
            if (state.wings[aw]) state.wings[aw][field] = v;
        },
        enumerable: true,
        configurable: true
    });
});

// ---- Wing switching ----
window.switchWing = function(wingId) {
    if (state.activeWing === wingId) return;
    if (!state.wings[wingId]) return;
    state.activeWing = wingId;
    // Update tab UI
    document.querySelectorAll('.wing-tab-btn').forEach(b => {
        b.classList.toggle('active', b.dataset.wing === wingId);
    });
    // Sync all sidebar inputs to new wing
    syncSidebarToWing();
    buildCabinet(); updateCameraView(); calculatePrice();
};

// ---- Add a wing (left or right) ----
window.addWing = function(side) {
    if (state.wings[side]) { switchWing(side); return; }
    const newWing = createWingData();
    // Copy dimensions from center for convenience
    const center = state.wings.center;
    newWing.globalHeight = center.globalHeight;
    newWing.depth = center.depth;
    newWing.thickness = center.thickness;
    newWing.handleStyle = center.handleStyle;
    newWing.handleVariant = center.handleVariant;
    newWing.ridingColor = center.ridingColor;
    newWing.hingeTypeId = center.hingeTypeId || 'std';
    newWing.plinthHeight = center.plinthHeight;
    newWing.boardMaterial = center.boardMaterial;
    if (center.frontDesign) newWing.frontDesign = JSON.parse(JSON.stringify(center.frontDesign));
    newWing.materialBody = center.materialBody;
    newWing.materialInternal = center.materialInternal;
    newWing.materialExternal = center.materialExternal;
    newWing.materialBack = center.materialBack;
    newWing.materialBackByType = center.materialBackByType
        ? JSON.parse(JSON.stringify(center.materialBackByType))
        : { mezuzah: null, back8: null, back17: null, stretcher: null };
    newWing.cabinetModel = center.cabinetModel;
    // Default width for side wing: ensure visible opening is at least 30cm
    // visible = innerW - centerD, so innerW = centerD + 30, width = innerW + thickness*3
    const centerD = (state.wings.center && state.wings.center.depth) || newWing.depth;
    const minInnerW = centerD + 30;
    newWing.width = Math.round(minInnerW + newWing.thickness * 3);
    const innerW = newWing.width - newWing.thickness * 3;
    newWing.columns = [{
        type: 'normal', width: innerW, height: newWing.globalHeight,
        shelves: 0, splitY: null, shelvesY: [], compartments: [], doors: [], floorOffset: 0,
        backType: 'mezuzah', backStretchers: { height: 10, count: 1, ys: [] }
    }];
    // Run distributeShelves on each col
    newWing.columns.forEach(col => _distributeShelves(col, newWing));
    state.wings[side] = newWing;
    // Show tab
    _showWingTab(side);
    switchWing(side);
};

// ---- Remove a wing ----
window.removeWing = function(side) {
    if (side === 'center') return;
    if (!state.wings[side]) return;
    if (!confirm('למחוק דופן זו?')) return;
    state.wings[side] = null;
    _hideWingTab(side);
    if (state.activeWing === side) switchWing('center');
    else { buildCabinet(); updateCameraView(); calculatePrice(); }
};

// ---- Upper Unit helpers ----
// Each wing can have its own upper unit stored as state.wings['upperUnit_'+wingId]

function _showUpperUnitTab(wingId) {
    // No-op: upper unit editing is now inline, no separate tab needed
}
function _hideUpperUnitTab(wingId) {
    // No-op: upper unit editing is now inline
}

// Enter inline upper unit edit mode (no wing edit mode banner)
// Optional parentId: if provided, use it directly (e.g. when clicking the upper unit 3D model).
// If omitted, falls back to state.activeWing (e.g. when clicking the sidebar button).
window._enterUpperUnitEdit = function(parentId) {
    const resolvedParent = parentId || state.activeWing || 'center';
    const key = 'upperUnit_' + resolvedParent;
    if (state.wings[key]) {
        state._activeUpperUnit = key;
        state._activeUpperUnitParent = resolvedParent;
        // Show on-screen banner
        const banner = document.getElementById('upper-unit-edit-banner');
        if (banner) banner.style.display = 'flex';
        state.hoveredColIndex = -1;
        syncSidebarToWing();
        buildCabinet();
        if (typeof updateCameraView === 'function') updateCameraView();
        if (typeof _setCanvasHoverLayersVisible === 'function') _setCanvasHoverLayersVisible(true);
        if (typeof updateOverlaysPosition === 'function') updateOverlaysPosition();
        if (typeof updateDragHandlesPosition === 'function') updateDragHandlesPosition();
        if (typeof window._replayCanvasPointerMove === 'function') {
            requestAnimationFrame(function() { window._replayCanvasPointerMove(); });
        }
    }
};

// Exit inline upper unit edit mode
window._exitUpperUnitEdit = function() {
    state._activeUpperUnit = null;
    state._activeUpperUnitParent = null;
    // Hide on-screen banner
    const banner = document.getElementById('upper-unit-edit-banner');
    if (banner) banner.style.display = 'none';
    state.hoveredColIndex = -1;
    syncSidebarToWing();
    buildCabinet();
    if (typeof updateCameraView === 'function') updateCameraView();
    if (typeof updateOverlaysPosition === 'function') updateOverlaysPosition();
    if (typeof window._replayCanvasPointerMove === 'function') {
        requestAnimationFrame(function() { window._replayCanvasPointerMove(); });
    }
};

window.toggleUpperUnit = function(wingId) {
    // Default to the currently active parent wing
    if (!wingId) {
        wingId = state._activeUpperUnitParent || state.activeWing || 'center';
    }
    const parentWing = state.wings[wingId];
    if (!parentWing) return;
    const key = 'upperUnit_' + wingId;
    if (state.wings[key]) {
        // Remove upper unit
        delete state.wings[key];
        _hideUpperUnitTab(wingId);
        // If we were editing this upper unit inline, exit inline edit mode
        if (state._activeUpperUnit === key) {
            state._activeUpperUnit = null;
            state._activeUpperUnitParent = null;
            const _uuBanner3 = document.getElementById('upper-unit-edit-banner');
            if (_uuBanner3) _uuBanner3.style.display = 'none';
        }
    } else {
        // Create full wing for upper unit
        const uuWing = createWingData({
            globalHeight: 40,
            width: parentWing.width,
            depth: parentWing.depth,
            thickness: parentWing.thickness || 1.7,
            plinthHeight: parentWing.thickness || 1.7,
            boardMaterial: parentWing.boardMaterial || 'melamine',
            materialBody: parentWing.materialBody || 'white_matte',
            materialInternal: parentWing.materialInternal || 'white_matte',
            materialExternal: parentWing.materialExternal || 'white_matte',
            materialBack: parentWing.materialBack || 'white_matte',
            cabinetModel: parentWing.cabinetModel || 'c9',
            handleStyle: parentWing.handleStyle || 'none',
            handleVariant: parentWing.handleVariant || 'pipe_silver',
            ridingColor: parentWing.ridingColor || 'black',
            hingeTypeId: parentWing.hingeTypeId || 'std',
            hasDoors: true,
            wingPosition: 'front', // not a side wing — prevents door/side clipping treating UU as side
            _isUpperUnit: true,
            _upperGap: 60,
            _upperOffsetX: 0,
            _parentWingId: wingId
        });
        // Distribute 1 column
        const t = uuWing.thickness || 1.7;
        const innerW = uuWing.width - t * 2;
        uuWing.columns = [{
            type: 'normal', width: innerW, height: uuWing.globalHeight,
            shelves: 0, splitY: null, shelvesY: [], compartments: [], doors: [], floorOffset: 0,
            noPlinth: true
        }];
        uuWing.columns.forEach(col => _distributeShelves(col, uuWing));
        state.wings[key] = uuWing;
        _showUpperUnitTab(wingId);
    }
    // Sync checkbox + toggle-wrap UI
    const _uuEnabled = !!state.wings['upperUnit_' + wingId];
    const cb = document.getElementById('inp-upper-unit-enabled');
    if (cb) cb.checked = _uuEnabled;
    const wrap = document.getElementById('wrap-upper-unit');
    const btn  = document.getElementById('btn-upper-unit-toggle');
    if (wrap) wrap.classList.toggle('open', _uuEnabled);
    if (btn)  btn.classList.toggle('active', _uuEnabled);
    buildCabinet(); calculatePrice(); saveHistoryState();
};

// Update gap for an upper unit
window.setUpperUnitGap = function(value) {
    // Use _activeUpperUnitParent if set (inline edit mode), otherwise fall back to activeWing
    const parentId = state._activeUpperUnitParent || state.activeWing;
    const key = 'upperUnit_' + parentId;
    const uuWing = state.wings[key];
    if (!uuWing) return;
    const parsed = parseFloat(value);
    if (isNaN(parsed)) return;
    uuWing._upperGap = Math.max(0, Math.min(200, Math.round(parsed)));
    const gapSlider = document.getElementById('inp-upper-gap');
    const gapNum = document.getElementById('inp-num-upper-gap');
    if (gapSlider) gapSlider.value = uuWing._upperGap;
    if (gapNum) gapNum.value = uuWing._upperGap;
    buildCabinet(); calculatePrice(); saveHistoryState();
};
window.updateUpperUnitGap = function(delta) {
    const parentId = state._activeUpperUnitParent || state.activeWing;
    const key = 'upperUnit_' + parentId;
    const uuWing = state.wings[key];
    if (!uuWing) return;
    window.setUpperUnitGap((uuWing._upperGap || 60) + delta);
};

// ---- Update wing position mode ----
window.updateWingPosition = function(value) {
    const w = getWing();
    if (!w) return;
    w.wingPosition = value;
    // If switching to full_corner, ensure the opposite wing exists
    if (value === 'full_corner') {
        _ensureFullCornerOppositeWing(state.activeWing);
        _applyFullCornerDefaults(w);
    }
    buildCabinet(); updateCameraView(); saveHistoryState();
};

// ---- Helper: when a wing becomes full_corner, auto-create the opposite wing ----
function _ensureFullCornerOppositeWing(side) {
    if (side === 'center') return;
    const oppSide = (side === 'left') ? 'right' : 'left';
    if (!state.wings[oppSide]) {
        const newWing = _makeWing(160, oppSide);
        newWing.wingPosition = 'side';
        state.wings[oppSide] = newWing;
        _showWingTab(oppSide);
    }
}

/** Default full-corner L: 100cm arms + two stacked double-hanging cells (not one full-height). */
function _applyFullCornerDefaults(wing) {
    if (!wing) return;
    if (!wing.fullCorner) wing.fullCorner = {};
    const fc = wing.fullCorner;
    fc.size = 100;
    fc.shelves = 1;
    fc.shelvesY = [];
    fc.compartments = [
        { content: 'cross_hanging', door: 'empty' },
        { content: 'cross_hanging', door: 'empty' }
    ];
    if (typeof window._distributeFullCornerShelves === 'function') {
        window._distributeFullCornerShelves(wing);
    } else {
        _checkFCSplit(wing);
    }
}

// ---- Helper: distribute fullCorner shelves evenly ----
window._distributeFullCornerShelves = function(wing) {
    if (!wing) wing = getWing();
    if (!wing || !wing.fullCorner) return;
    const fc = wing.fullCorner;
    const size = fc.size || 100;
    const t = wing.thickness || 1.7;
    const plinthH = wing.plinthHeight || 7;
    const colH = wing.globalHeight || 240;
    const innerH = colH - plinthH - t * 2;
    const n = fc.shelves || 0;
    fc.shelvesY = [];
    if (n > 0) {
        const spacing = innerH / (n + 1);
        for (let i = 1; i <= n; i++) {
            fc.shelvesY.push(Math.round((plinthH + t + spacing * i) * 10) / 10);
        }
    }
    // Ensure compartments array has n+1 entries
    const numComps = n + 1;
    while (fc.compartments.length < numComps) fc.compartments.push({ type: 'empty' });
    while (fc.compartments.length > numComps) fc.compartments.pop();
    if (Array.isArray(fc.leds)) {
        fc.leds = fc.leds.filter(g => g.startRow < numComps);
        fc.leds.forEach(g => { if (g.endRow > numComps - 1) g.endRow = numComps - 1; });
    }
    // Update splitY for this full corner unit
    _checkFCSplit(wing);
};

// ---- Full corner split (קושרת) logic ----
// When the full corner height exceeds the threshold (240 sandwich / 270–275 melamine),
// a split board (L-shaped) is added at the threshold position.
function _checkFCSplit(wing) {
    if (!wing || !wing.fullCorner) return;
    const fc = wing.fullCorner;
    const colH = wing.globalHeight || 240;
    const threshold = getSplitThreshold(wing);
    if (colH > threshold) {
        // Use existing splitY if already set, otherwise default to threshold - 40
        if (!fc.splitY) fc.splitY = threshold === 240 ? 200 : 240;
    } else {
        fc.splitY = null;
    }
}

// Expose so engine can call after height changes
window._checkFCSplit = _checkFCSplit;

// ---- Update fullCorner shelves count ----
window.updateFullCornerShelves = function(delta) {
    const w = getWing();
    if (!w || !w.fullCorner) return;
    const fc = w.fullCorner;
    const newS = Math.max(0, Math.min(FC_MAX_SHELVES, (fc.shelves || 0) + delta));
    fc.shelves = newS;
    window._distributeFullCornerShelves(w);
    buildCabinet(); calculatePrice(); saveHistoryState();
};

// ---- Full corner cells ----
// Row r spans allY[r]..allY[r+1] where allY = [plinthH+t, ...shelvesY, colH-t].
const FC_MAX_SHELVES = 10;
const FC_MIN_GAP = 20;

function _fcActive() {
    const w = getWing();
    if (!w || !w.fullCorner) return null;
    const fc = w.fullCorner;
    if (!Array.isArray(fc.shelvesY)) fc.shelvesY = [];
    if (!Array.isArray(fc.compartments)) fc.compartments = [];
    if (!Array.isArray(fc.leds)) fc.leds = [];
    fc.compartments.forEach(_fcMigrateComp);
    const t = w.thickness || 1.7;
    const bottom = (w.plinthHeight || 7) + t;
    const top = (w.globalHeight || 240) - t;
    return { w, fc, t, bottom, top, allY: () => [bottom, ...fc.shelvesY, top] };
}
window._fcCellBounds = function() {
    const a = _fcActive();
    return a ? a.allY() : null;
};

/** Keep a shelf clear of the split board (קושרת), which occupies splitY-t..splitY+t. */
function _fcAvoidSplit(fc, y, t, lo, hi) {
    if (!fc.splitY) return y;
    const below = fc.splitY - t - FC_MIN_GAP;
    const above = fc.splitY + t + FC_MIN_GAP;
    if (y <= below || y >= above) return y;
    const toBelow = (below >= lo) ? below : null;
    const toAbove = (above <= hi) ? above : null;
    if (toBelow == null) return toAbove != null ? toAbove : y;
    if (toAbove == null) return toBelow;
    return (y - toBelow <= toAbove - y) ? toBelow : toAbove;
}

function _fcCommit() { buildCabinet(); calculatePrice(); saveHistoryState(); }

/** Set a cell's clear height by moving the shelf above it (the shelf below for the top cell). */
window.setFullCornerCellHeight = function(row, cm) {
    const a = _fcActive();
    if (!a) return false;
    const allY = a.allY();
    const n = allY.length - 1;
    if (n < 2 || row < 0 || row >= n || !(cm > 0)) return false;
    const ys = a.fc.shelvesY;
    let si, y, lo, hi;
    if (row < n - 1) {
        si = row;
        lo = allY[row] + FC_MIN_GAP;
        hi = allY[row + 2] - FC_MIN_GAP;
        y = allY[row] + cm;
    } else {
        si = row - 1;
        lo = allY[row - 1] + FC_MIN_GAP;
        hi = allY[row + 1] - FC_MIN_GAP;
        y = allY[row + 1] - cm;
    }
    if (hi < lo) return false;
    y = Math.max(lo, Math.min(hi, y));
    y = _fcAvoidSplit(a.fc, y, a.t, lo, hi);
    ys[si] = Math.round(y * 100) / 100;
    _fcCommit();
    return true;
};

/** Split each selected cell in the middle with a new shelf. */
window.fcAddShelfInCells = function(rows) {
    const a = _fcActive();
    if (!a) return;
    const fc = a.fc;
    const sorted = [...new Set(rows)].sort((x, y) => y - x);
    let changed = false;
    sorted.forEach(r => {
        if (fc.shelvesY.length >= FC_MAX_SHELVES) return;
        const allY = a.allY();
        if (r < 0 || r >= allY.length - 1) return;
        const lo = allY[r] + FC_MIN_GAP;
        const hi = allY[r + 1] - FC_MIN_GAP;
        if (hi < lo) return;
        let mid = _fcAvoidSplit(fc, (allY[r] + allY[r + 1]) / 2, a.t, lo, hi);
        fc.shelvesY.splice(r, 0, Math.round(mid * 100) / 100);
        const src = fc.compartments[r] || { content: 'empty', door: 'empty' };
        fc.compartments.splice(r + 1, 0, {
            content: 'empty',
            door: src.door || 'empty',
            doorStyle: src.doorStyle || 'solid'
        });
        fc.leds.forEach(g => {
            if (g.startRow > r) g.startRow++;
            if (g.endRow >= r) g.endRow++;
        });
        changed = true;
    });
    if (!changed) return;
    fc.shelves = fc.shelvesY.length;
    _fcCommit();
};

/** Remove the shelf above each selected cell (below it for the top cell), merging the two cells. */
window.fcRemoveShelfInCells = function(rows) {
    const a = _fcActive();
    if (!a) return;
    const fc = a.fc;
    const sorted = [...new Set(rows)].sort((x, y) => y - x);
    let changed = false;
    sorted.forEach(r => {
        const n = fc.shelvesY.length + 1;
        if (n < 2 || r < 0 || r >= n) return;
        const si = r < n - 1 ? r : r - 1;
        fc.shelvesY.splice(si, 1);
        fc.compartments.splice(si + 1, 1);
        fc.leds.forEach(g => {
            if (g.startRow > si) g.startRow--;
            if (g.endRow > si) g.endRow--;
        });
        changed = true;
    });
    if (!changed) return;
    fc.leds = fc.leds.filter((g, i, arr) =>
        arr.findIndex(o => o.startRow === g.startRow && o.endRow === g.endRow) === i);
    fc.shelves = fc.shelvesY.length;
    _fcCommit();
};

/** Spread the existing shelves evenly. */
window.fcEqualizeCells = function() {
    const a = _fcActive();
    if (!a) return;
    a.fc.shelves = a.fc.shelvesY.length;
    window._distributeFullCornerShelves(a.w);
    _fcCommit();
};

/** Index of the LED group that covers all of `rows`, or -1. */
window._fcLedGroupIndex = function(rows) {
    const a = _fcActive();
    if (!a || !rows.length) return -1;
    const s = Math.min(...rows), e = Math.max(...rows);
    return a.fc.leds.findIndex(g => s >= g.startRow && e <= g.endRow);
};

/** LED pair over the selected cell span: toggles off when an existing group covers the span. */
window.toggleFullCornerLed = function(rows) {
    const a = _fcActive();
    if (!a || !rows.length) return;
    const fc = a.fc;
    const s = Math.min(...rows), e = Math.max(...rows);
    const hit = window._fcLedGroupIndex(rows);
    if (hit !== -1) {
        fc.leds.splice(hit, 1);
    } else {
        fc.leds = fc.leds.filter(g => g.endRow < s || g.startRow > e);
        fc.leds.push({ startRow: s, endRow: e });
        fc.leds.sort((x, y) => x.startRow - y.startRow);
    }
    _fcCommit();
};

window.setFullCornerHandleStyle = function(style) {
    const a = _fcActive();
    if (!a) return;
    a.fc.handleStyle = style;
    _fcCommit();
};

// ---- Update fullCorner compartment content (תוכן פנימי) ----
// rows: single rowIndex (number) or array of row indices
window.updateFullCornerContent = function(rows, contentType) {
    const w = getWing();
    if (!w || !w.fullCorner) return;
    const fc = w.fullCorner;
    const rowArr = Array.isArray(rows) ? rows : [rows];
    rowArr.forEach(r => {
        if (!fc.compartments[r]) fc.compartments[r] = {};
        // migrate legacy type field
        _fcMigrateComp(fc.compartments[r]);
        fc.compartments[r].content = contentType;
    });
    buildCabinet(); calculatePrice(); saveHistoryState();
};

// ---- Update fullCorner compartment door (דלת חיצונית) ----
window.updateFullCornerDoor = function(rows, doorType) {
    const w = getWing();
    if (!w || !w.fullCorner) return;
    const fc = w.fullCorner;
    const rowArr = Array.isArray(rows) ? rows : [rows];
    rowArr.forEach(r => {
        if (!fc.compartments[r]) fc.compartments[r] = {};
        _fcMigrateComp(fc.compartments[r]);
        fc.compartments[r].door = doorType;
    });
    buildCabinet(); calculatePrice(); saveHistoryState();
};

// ---- Update fullCorner door style ----
window.updateFullCornerDoorStyle = function(rows, style) {
    const w = getWing();
    if (!w || !w.fullCorner) return;
    const fc = w.fullCorner;
    const rowArr = Array.isArray(rows) ? rows : [rows];
    if (style === 'framed_melamine' && rowArr.length) {
        const t = w.thickness || 1.7;
        const allY = [(w.plinthHeight || 7) + t].concat(fc.shelvesY || []).concat([(w.globalHeight || 240) - t]);
        const startR = Math.min.apply(null, rowArr);
        const endR = Math.max.apply(null, rowArr);
        const y0 = allY[startR];
        const y1 = allY[endR + 1];
        const doorH = (y0 != null && y1 != null) ? Math.max(0, y1 - y0) : 0;
        if (typeof window._rejectFramedMelamineHeight === 'function' &&
            window._rejectFramedMelamineHeight(doorH)) return;
    }
    rowArr.forEach(r => {
        if (!fc.compartments[r]) fc.compartments[r] = {};
        _fcMigrateComp(fc.compartments[r]);
        fc.compartments[r].doorStyle = style;
    });
    buildCabinet(); calculatePrice(); saveHistoryState();
};

// ---- Migration helper: convert legacy { type } to { content, door } ----
function _fcMigrateComp(comp) {
    if (!comp) return;
    if (comp.content !== undefined) return; // already migrated
    const t = comp.type || 'empty';
    if (t === 'cross_hanging') {
        comp.content = 'cross_hanging';
        comp.door = comp.door || 'empty';
    } else if (t === 'door_regular') {
        comp.content = comp.content || 'empty';
        comp.door = comp.door || 'right';
        comp.doorStyle = comp.doorStyle || 'solid';
    } else if (t === 'door_glass') {
        comp.content = comp.content || 'empty';
        comp.door = comp.door || 'right';
        comp.doorStyle = comp.doorStyle || 'glass_melamine';
    } else {
        comp.content = 'empty';
        comp.door = comp.door || 'empty';
    }
    delete comp.type;
    delete comp.doorSpan;
}

// ---- Legacy updateFullCornerComp — kept for backward compat ----
window.updateFullCornerComp = function(rowIndex, type, span) {
    const w = getWing();
    if (!w || !w.fullCorner) return;
    const fc = w.fullCorner;
    if (!fc.compartments[rowIndex]) fc.compartments[rowIndex] = {};
    const comp = fc.compartments[rowIndex];
    _fcMigrateComp(comp);
    // Map legacy types to new fields
    if (type === 'cross_hanging') {
        comp.content = 'cross_hanging';
    } else if (type === 'door_regular') {
        comp.door = comp.door && comp.door !== 'empty' ? comp.door : 'right';
        comp.doorStyle = comp.doorStyle || 'solid';
    } else if (type === 'door_glass') {
        comp.door = comp.door && comp.door !== 'empty' ? comp.door : 'right';
        comp.doorStyle = comp.doorStyle || 'glass_melamine';
    } else if (type === 'empty') {
        comp.content = 'empty';
        comp.door = 'empty';
    }
    buildCabinet(); calculatePrice(); saveHistoryState();
};

// ---- Cabinet presets ----
let _pendingPresetId = null;
let _pendingWingPositions = { left: 'side', right: 'side' };

// Helper: create a fresh wing with shared settings from center
function _makeWing(widthCm, side) {
    const c = state.wings.center;
    const w = createWingData();
    w.globalHeight = c.globalHeight;
    w.depth = c.depth;
    w.thickness = c.thickness;
    w.plinthHeight = c.plinthHeight;
    w.boardMaterial = c.boardMaterial;
    if (c.frontDesign) w.frontDesign = JSON.parse(JSON.stringify(c.frontDesign));
    w.materialBody = c.materialBody;
    w.materialInternal = c.materialInternal;
    w.materialExternal = c.materialExternal;
    w.materialBack = c.materialBack;
    w.cabinetModel = c.cabinetModel;
    w.width = widthCm;
    // For wings wider than 120 cm, start with 2 columns so the hidden zone is visible
    const innerW = w.width - w.thickness * 3;
    const centerDep = w.depth;
    const minHiddenW = centerDep + 30;
    if (widthCm >= 100 && innerW > minHiddenW + 30) {
        const hiddenW = Math.max(minHiddenW, innerW / 2);
        const visibleW = innerW - hiddenW;
        const hiddenCol = { type: 'normal', width: hiddenW,  height: w.globalHeight, shelves: 0, splitY: null, shelvesY: [], compartments: [], doors: [], floorOffset: 0 };
        const visibleCol = { type: 'normal', width: visibleW, height: w.globalHeight, shelves: 0, splitY: null, shelvesY: [], compartments: [], doors: [], floorOffset: 0 };
        // Left wing: hidden column is LAST (rightmost in local coords = toward center cabinet)
        // Right wing: hidden column is FIRST (leftmost in local coords = toward center cabinet)
        w.columns = (side === 'left') ? [visibleCol, hiddenCol] : [hiddenCol, visibleCol];
    } else {
        w.columns = [{
            type: 'normal', width: innerW, height: w.globalHeight,
            shelves: 0, splitY: null, shelvesY: [], compartments: [], doors: [], floorOffset: 0
        }];
    }
    w.columns.forEach(col => _distributeShelves(col, w));
    return w;
}

function _applyPresetCore(presetId, rightPos, leftPos) {
    // Exit edit mode if active
    if (state.wingEditMode) {
        state.wingEditMode = false;
        state.wingEditSnapshot = null;
        const banner = document.getElementById('wing-edit-banner');
        if (banner) banner.style.display = 'none';
    }
    // Reset wings
    state.wings.left = null;
    state.wings.right = null;
    _hideWingTab('left');
    _hideWingTab('right');
    state.activeWing = 'center';
    window._orbitFree = false;
    // Keep space-pair view stable when converting the active cabinet to another
    // front-view type (linear / sliding / writing-desk) — don't feel like a full reset.
    const _keepingSpacePair = typeof window._getSpacePairInfo === 'function' &&
        !!window._getSpacePairInfo() &&
        (typeof window._isSpaceCompatiblePreset !== 'function' || window._isSpaceCompatiblePreset(presetId));
    if (!_keepingSpacePair) {
        window._forceCameraAnim = true;
        window._corner3dCamPositioned = false;
        window._frontCamPositioned = false;
        window._wingEditCamInit = false;
    }

    // Reset room wall position when switching presets
    state.roomWall = 'center';
    window._roomWall = 'center';

    if (state.presetId === 'corner-unit' && presetId !== 'corner-unit' &&
            typeof window._leaveCornerUnitPreset === 'function') {
        window._leaveCornerUnitPreset();
    }
    state.presetId = presetId;

    // Unlink only when switching to layouts that cannot share a space (e.g. bathroom).
    // Corner / walk-in / writing-desk / sliding / linear can share the same 3D space.
    if ((typeof window._isSpaceCompatiblePreset !== 'function'
            ? (presetId !== 'linear' && presetId !== 'sliding')
            : !window._isSpaceCompatiblePreset(presetId)) &&
        typeof window._unlinkSpacePair === 'function') {
        window._unlinkSpacePair();
    }

    if (presetId === 'corner-right') {
        const w = _makeWing(160, 'right');
        w.wingPosition = rightPos || 'side';
        if (w.wingPosition === 'full_corner') _applyFullCornerDefaults(w);
        state.wings.right = w;
        _showWingTab('right');
    } else if (presetId === 'corner-left') {
        const w = _makeWing(160, 'left');
        w.wingPosition = leftPos || 'side';
        if (w.wingPosition === 'full_corner') _applyFullCornerDefaults(w);
        state.wings.left = w;
        _showWingTab('left');
    } else if (presetId === 'walkin') {
        const wR = _makeWing(160, 'right'); wR.wingPosition = rightPos || 'side';
        const wL = _makeWing(160, 'left'); wL.wingPosition = leftPos || 'side';
        if (wR.wingPosition === 'full_corner') _applyFullCornerDefaults(wR);
        if (wL.wingPosition === 'full_corner') _applyFullCornerDefaults(wL);
        state.wings.right = wR;
        state.wings.left = wL;
        _showWingTab('right');
        _showWingTab('left');
    } else if (presetId === 'sliding') {
        // Sliding wardrobe: single center wing with sliding door enabled
        const cw = state.wings.center;
        if (cw) {
            if (!cw.slidingDoor) cw.slidingDoor = {};
            cw.slidingDoor.enabled = true;
            cw.slidingDoor.profileColor = cw.slidingDoor.profileColor || 'nickel';
            cw.slidingDoor.doorPanelType = cw.slidingDoor.doorPanelType || 'solid';
            cw.slidingDoor.manualNumDoors = false;
            cw.slidingDoor.numDoors = _calcSlidingDoorCount(cw.width);
            // Sliding wardrobe uses 7cm plinth (צוקל) and 60cm default depth
            cw.plinthHeight = 7;
            cw.depth = 60;
            // Sync depth slider/input in sidebar
            const depthSlider = document.getElementById('inp-depth');
            const depthNum = document.getElementById('inp-num-depth');
            if (depthSlider) depthSlider.value = 60;
            if (depthNum) depthNum.value = 60;
            const mDepthSlider = document.getElementById('ep-inp-depth');
            const mDepthNum = document.getElementById('ep-inp-num-depth');
            if (mDepthSlider) mDepthSlider.value = 60;
            if (mDepthNum) mDepthNum.value = 60;
            // Sync columns to match door count (1 column per door)
            _syncSlidingColumns(cw);
        }
    } else if (presetId === 'bathroom') {
        // Bathroom cabinet — handled by bathroom-preset.js
        if (typeof window._applyBathroomPreset === 'function') window._applyBathroomPreset();
    } else if (presetId === 'kitchen') {
        // Kitchen base run — handled by kitchen-preset.js (app-admin only)
        if (typeof window._applyKitchenPreset === 'function') window._applyKitchenPreset();
    } else if (presetId === 'writing-desk') {
        // Standalone writing desk — handled by writing-desk-preset.js
        if (typeof window._applyWritingDeskPreset === 'function') window._applyWritingDeskPreset();
    } else if (presetId === 'floating-shelf') {
        // Floating shelf board — handled by floating-shelf-preset.js
        if (typeof window._applyFloatingShelfPreset === 'function') window._applyFloatingShelfPreset();
    } else if (presetId === 'space-appliance') {
        // Freestanding appliance — handled by space-appliance-preset.js
        if (typeof window._applySpaceAppliancePreset === 'function') window._applySpaceAppliancePreset();
    } else if (presetId === 'corner-unit') {
        // Standalone corner drawers / corner desk — handled by corner-unit-preset.js
        if (typeof window._applyCornerUnitPreset === 'function') window._applyCornerUnitPreset();
    }

    // If switching away from sliding, disable it
    if (presetId !== 'sliding') {
        const cw = state.wings.center;
        if (cw && cw.slidingDoor) cw.slidingDoor.enabled = false;
    }

    // Highlight active preset button
    document.querySelectorAll('.preset-btn').forEach(btn => btn.classList.remove('active'));
    document.querySelectorAll('.preset-btn[data-preset="' + presetId + '"]').forEach(function(btn) {
        btn.classList.add('active');
    });
    const slidingBtn = document.getElementById('preset-btn-sliding');
    if (slidingBtn) slidingBtn.classList.toggle('active', presetId === 'sliding');
    if (typeof window._syncPresetTypeTrigger === 'function') window._syncPresetTypeTrigger(presetId);
    if (typeof window._closePresetTypePopup === 'function') window._closePresetTypePopup();

    // Always show multi-view blueprint button for all presets
    const mvBtn = document.getElementById('btn-multiview-blueprint');
    if (mvBtn) mvBtn.style.display = '';

    // Show/hide sliding door section and corner/side-unit sections
    const sdSection = document.getElementById('sliding-door-section');
    const sideUnitSection = document.getElementById('side-unit-section');
    const cornerSection = document.getElementById('corner-unit-section');
    const cabinetSettingsSection = document.querySelector('.section .section-title .fa-cubes')?.closest('.section');
    const plinthModelRow = document.getElementById('plinth-model-row');
    const mobilePlinthModelRow = document.getElementById('mobile-plinth-model-row');
    const _hasWings = presetId === 'corner-right' || presetId === 'corner-left' || presetId === 'walkin';
    const _isSliding = presetId === 'sliding';
    if (sdSection) sdSection.style.display = _isSliding ? '' : 'none';
    if (sideUnitSection) sideUnitSection.style.display = _isSliding ? 'none' : '';
    if (cornerSection) cornerSection.style.display = (_isSliding || _hasWings) ? 'none' : '';
    if (plinthModelRow) plinthModelRow.style.display = _isSliding ? 'none' : '';
    if (mobilePlinthModelRow) mobilePlinthModelRow.style.display = _isSliding ? 'none' : '';
    if (typeof window._syncSlidingColorsBlock === 'function') window._syncSlidingColorsBlock(_isSliding);

    // Linear/bathroom cabinet: go directly to front/edit view (no wings to orbit around)
    // Corner/walkin: stay in 3D so user sees the full layout
    state.viewMode = (presetId === 'linear' || presetId === 'sliding' || presetId === 'bathroom' || presetId === 'kitchen' || presetId === 'writing-desk' || presetId === 'corner-unit' || presetId === 'floating-shelf' || presetId === 'space-appliance') ? 'front' : '3d';
    _setFreeTabActive(true);
    syncSidebarToWing();
    if (typeof window._syncSpacePairTabs === 'function') window._syncSpacePairTabs();
    buildCabinet(); updateCameraView(); calculatePrice(); saveHistoryState();
}

/** Compact sidebar: one trigger shows the active cabinet type; popup lists all presets. */
window._PRESET_TYPE_META = {
    linear: { label: 'ארון רגיל', img: 'images/linear_closet.png' },
    'corner-right': { label: 'פינה ימין', img: 'images/right_corner.png' },
    'corner-left': { label: 'פינה שמאל', img: 'images/left_corner.png' },
    walkin: { label: 'חדר ארונות', img: 'images/U_closet.png' },
    'writing-desk': { label: 'שולחן כתיבה', icon: 'fa-solid fa-desktop' },
    sliding: { label: 'ארון הזזה', icon: 'fa-solid fa-arrows-left-right' },
    bathroom: { label: 'אמבטיה', icon: 'fa-solid fa-sink' },
    kitchen: { label: 'מטבח', icon: 'fa-solid fa-kitchen-set' },
    'corner-unit': { label: 'יחידת פינה', icon: 'fa-solid fa-border-all' },
    'floating-shelf': { label: 'מדף צף', icon: 'fa-solid fa-minus' },
    'space-appliance': { label: 'מכשיר במרחב', icon: 'fa-solid fa-plug' }
};

window._syncPresetTypeTrigger = function(presetId) {
    presetId = presetId || (state && state.presetId) || 'linear';
    const meta = window._PRESET_TYPE_META[presetId] || window._PRESET_TYPE_META.linear;
    const mediaHtml = meta.img
        ? '<img src="' + meta.img + '" alt="">'
        : '<i class="' + (meta.icon || 'fa-solid fa-cube') + '"></i>';
    [
        { label: 'preset-type-trigger-label', media: 'preset-type-trigger-media' },
        { label: 'mobile-preset-type-trigger-label', media: 'mobile-preset-type-trigger-media' }
    ].forEach(function(ids) {
        const lab = document.getElementById(ids.label);
        const med = document.getElementById(ids.media);
        if (lab) lab.textContent = meta.label;
        if (med) med.innerHTML = mediaHtml;
    });
    const wand = document.getElementById('preset-type-wand');
    if (wand) {
        const showWand = (presetId === 'linear' || presetId === 'kitchen');
        wand.style.display = showWand ? '' : 'none';
        wand.title = presetId === 'kitchen' ? 'פריסות מטבח' : 'תבניות ארון';
    }
};

window._closePresetTypePopup = function() {
    const pop = document.getElementById('cabinet-presets-popup');
    if (pop) pop.hidden = true;
    ['preset-type-trigger', 'mobile-preset-type-trigger'].forEach(function(id) {
        const t = document.getElementById(id);
        if (t) t.setAttribute('aria-expanded', 'false');
    });
    document.removeEventListener('keydown', window._presetTypePopupEsc, true);
};

window._presetTypePopupEsc = function(e) {
    if (e.key === 'Escape') window._closePresetTypePopup();
};

window._openPresetTypePopup = function() {
    const pop = document.getElementById('cabinet-presets-popup');
    if (!pop) return;
    if (typeof window._syncPresetTypeTrigger === 'function') {
        window._syncPresetTypeTrigger((state && state.presetId) || 'linear');
    }
    pop.hidden = false;
    ['preset-type-trigger', 'mobile-preset-type-trigger'].forEach(function(id) {
        const t = document.getElementById(id);
        if (t) t.setAttribute('aria-expanded', 'true');
    });
    document.addEventListener('keydown', window._presetTypePopupEsc, true);
    if (!pop._outsideBound) {
        pop._outsideBound = true;
        pop.addEventListener('click', function(e) {
            if (e.target === pop) window._closePresetTypePopup();
        });
    }
};

// Restore preset UI state after loading a project (without resetting wing data)
window._restorePresetUI = function() {
    const presetId = state.presetId || 'linear';

    // Also restore _pendingPresetId so position buttons work correctly
    _pendingPresetId = presetId;
    if (state.wings.right) _pendingWingPositions.right = state.wings.right.wingPosition || 'side';
    if (state.wings.left)  _pendingWingPositions.left  = state.wings.left.wingPosition  || 'side';

    // Show/hide wing tabs based on actual wing data (do NOT create new wings)
    ['left', 'right'].forEach(side => {
        if (state.wings[side]) _showWingTab(side); else _hideWingTab(side);
    });

    // Update active wing tab highlight
    document.querySelectorAll('.wing-tab-btn').forEach(b => {
        b.classList.toggle('active', b.dataset.wing === state.activeWing);
    });

    // Highlight active preset button
    document.querySelectorAll('.preset-btn').forEach(btn => btn.classList.remove('active'));
    document.querySelectorAll('.preset-btn[data-preset="' + presetId + '"]').forEach(function(btn) {
        btn.classList.add('active');
    });
    const slidingBtn = document.getElementById('preset-btn-sliding');
    if (slidingBtn) slidingBtn.classList.toggle('active', presetId === 'sliding');
    if (typeof window._syncPresetTypeTrigger === 'function') window._syncPresetTypeTrigger(presetId);

    // Show/hide sidebar sections
    const sdSection = document.getElementById('sliding-door-section');
    const sideUnitSection = document.getElementById('side-unit-section');
    const cornerSection = document.getElementById('corner-unit-section');
    const plinthModelRow = document.getElementById('plinth-model-row');
    const mobilePlinthModelRow = document.getElementById('mobile-plinth-model-row');
    const _hasWings = presetId === 'corner-right' || presetId === 'corner-left' || presetId === 'walkin';
    const _isSliding = presetId === 'sliding';
    if (sdSection) sdSection.style.display = _isSliding ? '' : 'none';
    if (sideUnitSection) sideUnitSection.style.display = _isSliding ? 'none' : '';
    if (cornerSection) cornerSection.style.display = (_isSliding || _hasWings) ? 'none' : '';
    if (plinthModelRow) plinthModelRow.style.display = _isSliding ? 'none' : '';
    if (mobilePlinthModelRow) mobilePlinthModelRow.style.display = _isSliding ? 'none' : '';
    if (typeof window._syncSlidingColorsBlock === 'function') window._syncSlidingColorsBlock(_isSliding);

    // Show/hide preset position menu for corner presets
    const ppm = document.getElementById('preset-position-menu');
    const ppmSingle = document.getElementById('ppm-single');
    const ppmWalkin = document.getElementById('ppm-walkin');
    if (ppm) {
        if (_hasWings) {
            ppm.style.display = 'block';
            if (ppmSingle) ppmSingle.style.display = (presetId === 'corner-right' || presetId === 'corner-left') ? 'block' : 'none';
            if (ppmWalkin) ppmWalkin.style.display = presetId === 'walkin' ? 'block' : 'none';
            // Highlight the correct position button(s)
            document.querySelectorAll('.ppm-btn').forEach(b => b.classList.remove('active'));
            if (presetId === 'corner-right' && state.wings.right) {
                const pos = state.wings.right.wingPosition || 'side';
                const btn = document.getElementById(`ppm-single-${pos}`);
                if (btn) btn.classList.add('active');
            } else if (presetId === 'corner-left' && state.wings.left) {
                const pos = state.wings.left.wingPosition || 'side';
                const btn = document.getElementById(`ppm-single-${pos}`);
                if (btn) btn.classList.add('active');
            } else if (presetId === 'walkin') {
                if (state.wings.right) {
                    const rPos = state.wings.right.wingPosition || 'side';
                    const rBtn = document.getElementById(`ppm-right-${rPos}`);
                    if (rBtn) rBtn.classList.add('active');
                }
                if (state.wings.left) {
                    const lPos = state.wings.left.wingPosition || 'side';
                    const lBtn = document.getElementById(`ppm-left-${lPos}`);
                    if (lBtn) lBtn.classList.add('active');
                }
            }
        } else {
            ppm.style.display = 'none';
        }
    }

    // Sync sidebar visibility (show edit content for linear/sliding, placeholder for corner/walkin in free mode)
    if (typeof window.syncSidebarToWing === 'function') window.syncSidebarToWing();
};

/** Restore center/left/right AND upperUnit_* (and any other extra wing keys) from saved data.
 *  Older loaders only restored center/left/right, so upper units vanished on project reload. */
window._restoreWingsFromSaved = function(savedWings, options) {
    if (!savedWings || typeof savedWings !== 'object' || typeof state === 'undefined' || !state.wings) return;
    options = options || {};

    // Drop existing extra wing keys (upperUnit_*, etc.) so stale UUs don't survive a load
    Object.keys(state.wings).forEach(function(k) {
        if (k !== 'center' && k !== 'left' && k !== 'right') delete state.wings[k];
    });

    if (savedWings.center) state.wings.center = savedWings.center;
    state.wings.left = savedWings.left || null;
    state.wings.right = savedWings.right || null;

    Object.keys(savedWings).forEach(function(k) {
        if (k === 'center' || k === 'left' || k === 'right') return;
        if (savedWings[k]) state.wings[k] = savedWings[k];
    });

    // Exit inline upper-unit edit — loaded cabinet should show the parent view
    state._activeUpperUnit = null;
    state._activeUpperUnitParent = null;
    const banner = document.getElementById('upper-unit-edit-banner');
    if (banner) banner.style.display = 'none';
};

/** Fully reset the editor to a fresh default linear cabinet (dims, materials, columns, notes). */
window._resetEditorToDefaultLinearCabinet = function() {
    state.wingEditMode = false;
    state.wingEditSnapshot = null;
    state._activeUpperUnit = null;
    state._activeUpperUnitParent = null;
    window._orbitFree = false;
    window._forceCameraAnim = true;
    window._corner3dCamPositioned = false;
    window._frontCamPositioned = false;
    window._wingEditCamInit = false;

    // Drop any upper-unit / extra wing keys
    Object.keys(state.wings || {}).forEach(function(k) {
        if (k !== 'center' && k !== 'left' && k !== 'right') {
            delete state.wings[k];
        }
    });

    const w = createWingData();
    const innerWidth = w.width - (w.thickness * 2) - w.thickness;
    const colWidth = innerWidth / 2;
    w.columns = [0, 1].map(function() {
        const col = {
            type: 'normal', width: colWidth, height: w.globalHeight,
            shelves: 0, splitY: null, shelvesY: [], compartments: [], doors: [], floorOffset: 0
        };
        _distributeShelves(col, w);
        return col;
    });
    state.wings.center = w;
    state.wings.left = null;
    state.wings.right = null;
    state.activeWing = 'center';
    state.presetId = 'linear';
    state.viewMode = 'front';
    state.selection = { colIndex: -1, rows: [] };
    state.hoveredColIndex = -1;
    state.activeEditCol = -1;
    state.blueprintCutouts = [];
    state.blueprintCellDimOffsets = {};
    state.blueprintDimOffsets = {};
    state.blueprintInternalDimsDefault = true;
    state.blueprintCellDimShown = {};
    state.blueprintColWidthDimsDefault = true;
    state.blueprintColWidthDimShown = {};
    state.blueprintHeightDimsDefault = true;
    state.roomWall = 'center';
    window._roomWall = 'center';

    window._closureEnabled = true;
    window._closureWidth = 1.8;
    window._closureWidthRight = 1.8;
    window._closureCeilWidth = 1.8;
    window._closureDepthWidth = 1.8;
    window._closureFrontLine = 'cabinet';

    // Clear draft part-color overrides (cart scopes are kept per other cabinets)
    if (state.partColors) {
        Object.keys(state.partColors).forEach(function(k) {
            if (k.indexOf('draft::') === 0) delete state.partColors[k];
        });
    }

    if (typeof _hideWingTab === 'function') {
        _hideWingTab('left');
        _hideWingTab('right');
    }

    const cabNameInp = document.getElementById('inp-cabinet-name');
    if (cabNameInp) cabNameInp.value = '';
    const modelLabelInp = document.getElementById('inp-cabinet-model-label');
    if (modelLabelInp) modelLabelInp.value = '';
    const cabNotesInp = document.getElementById('inp-cabinet-notes');
    if (cabNotesInp) cabNotesInp.value = '';
    const mNotes = document.getElementById('mobile-inp-cabinet-notes');
    if (mNotes) mNotes.value = '';
    const mName = document.getElementById('mobile-inp-cabinet-name');
    if (mName) mName.value = '';
    const mModelLabel = document.getElementById('mobile-inp-cabinet-model-label');
    if (mModelLabel) mModelLabel.value = '';

    // Highlight linear preset + sync sidebar sections like applyPreset('linear')
    document.querySelectorAll('.preset-btn').forEach(function(btn) { btn.classList.remove('active'); });
    document.querySelectorAll('.preset-btn[data-preset="linear"]').forEach(function(btn) {
        btn.classList.add('active');
    });
    const slidingBtn = document.getElementById('preset-btn-sliding');
    if (slidingBtn) slidingBtn.classList.remove('active');
    if (typeof window._syncPresetTypeTrigger === 'function') window._syncPresetTypeTrigger('linear');
    const ppm = document.getElementById('preset-position-menu');
    if (ppm) ppm.style.display = 'none';
    const sdSection = document.getElementById('sliding-door-section');
    const sideUnitSection = document.getElementById('side-unit-section');
    const cornerSection = document.getElementById('corner-unit-section');
    const plinthModelRow = document.getElementById('plinth-model-row');
    const mobilePlinthModelRow = document.getElementById('mobile-plinth-model-row');
    if (sdSection) sdSection.style.display = 'none';
    if (sideUnitSection) sideUnitSection.style.display = '';
    if (cornerSection) cornerSection.style.display = '';
    if (plinthModelRow) plinthModelRow.style.display = '';
    if (mobilePlinthModelRow) mobilePlinthModelRow.style.display = '';
    if (typeof window._syncSlidingColorsBlock === 'function') window._syncSlidingColorsBlock(false);

    if (typeof _setFreeTabActive === 'function') _setFreeTabActive(true);
    if (typeof window._updateRoomWallUI === 'function') window._updateRoomWallUI();
    if (typeof syncSidebarToWing === 'function') syncSidebarToWing();
    if (typeof buildCabinet === 'function') buildCabinet();
    if (typeof updateCameraView === 'function') updateCameraView();
    if (typeof calculatePrice === 'function') calculatePrice();
};

window.applyPreset = function(presetId) {
    _pendingPresetId = presetId;
    _pendingWingPositions = { left: 'side', right: 'side' };

    if (presetId === 'linear' || presetId === 'sliding' || presetId === 'bathroom' || presetId === 'kitchen' || presetId === 'writing-desk' || presetId === 'corner-unit' || presetId === 'floating-shelf' || presetId === 'space-appliance') {
        // No position needed — apply immediately
        _applyPresetCore(presetId, null, null);
        const ppm = document.getElementById('preset-position-menu');
        if (ppm) ppm.style.display = 'none';
        return;
    }

    // Apply immediately with default 'side' position, then show sub-menu for adjustment
    _applyPresetCore(presetId, 'side', 'side');

    // Show position sub-menu
    const ppm = document.getElementById('preset-position-menu');
    const ppmSingle = document.getElementById('ppm-single');
    const ppmWalkin = document.getElementById('ppm-walkin');
    if (!ppm) return;

    // Reset button highlights
    document.querySelectorAll('.ppm-btn').forEach(b => b.classList.remove('active'));

    if (presetId === 'corner-right' || presetId === 'corner-left') {
        if (ppmSingle) ppmSingle.style.display = 'block';
        if (ppmWalkin) ppmWalkin.style.display = 'none';
        // Default: side active
        const sideBtn = document.getElementById('ppm-single-side');
        if (sideBtn) sideBtn.classList.add('active');
    } else if (presetId === 'walkin') {
        if (ppmSingle) ppmSingle.style.display = 'none';
        if (ppmWalkin) ppmWalkin.style.display = 'block';
        // Default: both side active
        const rs = document.getElementById('ppm-right-side');
        const ls = document.getElementById('ppm-left-side');
        if (rs) rs.classList.add('active');
        if (ls) ls.classList.add('active');
    }
    ppm.style.display = 'block';
};

// Called when user picks position for single-corner preset
window.applyPresetPosition = function(pos) {
    // Highlight selected button
    document.querySelectorAll('#ppm-single .ppm-btn').forEach(b => b.classList.remove('active'));
    const btn = document.getElementById(`ppm-single-${pos}`);
    if (btn) btn.classList.add('active');
    // Apply immediately — _applyPresetCore no longer hides the menu
    _applyPresetCore(_pendingPresetId, pos, pos);
    // Re-show the menu (it stays open while corner preset is selected)
    const ppm = document.getElementById('preset-position-menu');
    const ppmSingle = document.getElementById('ppm-single');
    const ppmWalkin = document.getElementById('ppm-walkin');
    if (ppm) ppm.style.display = 'block';
    if (ppmSingle) ppmSingle.style.display = 'block';
    if (ppmWalkin) ppmWalkin.style.display = 'none';
};

// Called when user picks position for one wing in walkin — applies immediately
window.setPendingWingPos = function(side, pos) {
    _pendingWingPositions[side] = pos;
    // Highlight selected button
    document.querySelectorAll(`#ppm-${side}-side, #ppm-${side}-front, #ppm-${side}-full_corner`).forEach(b => b.classList.remove('active'));
    const btn = document.getElementById(`ppm-${side}-${pos}`);
    if (btn) btn.classList.add('active');
    // Apply immediately with current pending positions
    _applyPresetCore('walkin', _pendingWingPositions.right, _pendingWingPositions.left);
    // If full_corner selected, ensure opposite wing exists
    if (pos === 'full_corner') {
        _ensureFullCornerOppositeWing(side);
    }
    // Re-show the walkin menu
    const ppm = document.getElementById('preset-position-menu');
    const ppmSingle = document.getElementById('ppm-single');
    const ppmWalkin = document.getElementById('ppm-walkin');
    if (ppm) ppm.style.display = 'block';
    if (ppmSingle) ppmSingle.style.display = 'none';
    if (ppmWalkin) ppmWalkin.style.display = 'block';
    // Restore button highlights (they get cleared by _applyPresetCore's querySelectorAll reset)
    document.querySelectorAll('.ppm-btn').forEach(b => b.classList.remove('active'));
    const rs = document.getElementById(`ppm-right-${_pendingWingPositions.right}`);
    const ls = document.getElementById(`ppm-left-${_pendingWingPositions.left}`);
    if (rs) rs.classList.add('active');
    if (ls) ls.classList.add('active');
    buildCabinet(); updateCameraView(); calculatePrice();
};

// Legacy: kept for backward compat (no longer shown in UI)
window.applyWalkinPositions = function() {
    _applyPresetCore('walkin', _pendingWingPositions.right, _pendingWingPositions.left);
};

// ---- Wing edit mode helpers ----
function _isSingleCabinetPreset() {
    // Kitchen (incl. ר) edits cells in free mode like a linear run — never wing-edit isolation.
    if (state.presetId === 'kitchen') return true;
    return state.presetId === 'linear' || state.presetId === 'sliding' || state.presetId === 'bathroom' || state.presetId === 'writing-desk' || state.presetId === 'corner-unit' || state.presetId === 'floating-shelf' || state.presetId === 'space-appliance';
}

function _syncHeaderDimsPlaceholder(isEditing) {
    const row = document.getElementById('header-dims-row');
    const nameCard = document.getElementById('header-cabinet-name-card');
    const ph = document.getElementById('header-dims-placeholder');
    if (row) row.style.display = isEditing ? '' : 'none';
    if (nameCard) nameCard.style.display = isEditing ? '' : 'none';
    if (ph) ph.style.display = isEditing ? 'none' : 'flex';
}

function _setFreeTabActive(isFree) {
    const freeTab = document.getElementById('wing-tab-free');
    if (freeTab) {
        freeTab.style.background = isFree ? 'var(--accent)' : 'var(--bg-light)';
        freeTab.style.color = isFree ? '#fff' : 'var(--text-dark)';
        freeTab.style.borderColor = isFree ? 'var(--accent)' : 'var(--border)';
    }
    document.querySelectorAll('.wing-tab-btn').forEach(b => {
        b.style.background = 'var(--bg-light)';
        b.style.color = 'var(--text-dark)';
        b.style.borderColor = 'var(--border)';
    });
    // When entering free mode, hide edit sections and show placeholder
    // (but not for always-editable presets — kitchen / linear / sliding / …)
    if (isFree) {
        if (!_isSingleCabinetPreset()) {
            const _ec = document.getElementById('sidebar-edit-content');
            const _ph = document.getElementById('sidebar-edit-placeholder');
            if (_ec) _ec.style.display = 'none';
            if (_ph) _ph.style.display = 'flex';
        }
    }
    _syncHeaderDimsPlaceholder(!isFree || _isSingleCabinetPreset() || !!state._activeUpperUnit);
}

function _setWingTabActive(wingId) {
    const freeTab = document.getElementById('wing-tab-free');
    if (freeTab) {
        freeTab.style.background = 'var(--bg-light)';
        freeTab.style.color = 'var(--text-dark)';
        freeTab.style.borderColor = 'var(--border)';
    }
    // For upperUnit_* wingIds, the tab has data-wing="upperUnit"
    const tabDataWing = (wingId && wingId.startsWith('upperUnit_')) ? 'upperUnit' : wingId;
    document.querySelectorAll('.wing-tab-btn').forEach(b => {
        const isActive = b.dataset.wing === tabDataWing;
        b.style.background = isActive ? 'var(--accent)' : 'var(--bg-light)';
        b.style.color = isActive ? '#fff' : 'var(--text-dark)';
        b.style.borderColor = isActive ? 'var(--accent)' : 'var(--border)';
    });
}

// ---- Wing edit mode ----
window.enterWingEditMode = function(wingId) {
    // Support full_corner_right / full_corner_left as special wingIds for the L-unit
    const isFCEdit = wingId === 'full_corner_right' || wingId === 'full_corner_left';
    const isSCEdit = wingId === 'sideCabinetRight' || wingId === 'sideCabinetLeft';

    if (isSCEdit) {
        // Delegate to enterSideCabinetEditMode with the correct side
        const scSide = wingId === 'sideCabinetRight' ? 'right' : 'left';
        enterSideCabinetEditMode(scSide);
        return;
    }

    // upperUnit_* are now handled inline — redirect to _enterUpperUnitEdit
    if (wingId && wingId.startsWith('upperUnit_')) {
        window._enterUpperUnitEdit();
        return;
    }

    // Kitchen: never isolate a wing. Wing-edit hid the other arm + cell overlays
    // and left users without עריכת תא. Just switch the active arm in free mode.
    if (state.presetId === 'kitchen') {
        let side = wingId || 'center';
        if (side === 'full_corner_right') side = 'right';
        else if (side === 'full_corner_left') side = 'left';
        if (side.indexOf('upperUnit_') === 0) side = side.replace('upperUnit_', '') || 'center';
        if (!state.wings[side]) side = 'center';
        if (state.wingEditMode && typeof window.confirmWingEdit === 'function') {
            window.confirmWingEdit();
        }
        state.wingEditMode = false;
        state.activeWing = side;
        state.viewMode = state.viewMode === 'blueprint' ? 'blueprint' : '3d';
        window._orbitFree = window._orbitFree !== false;
        if (typeof syncSidebarToWing === 'function') syncSidebarToWing();
        if (typeof buildCabinet === 'function') buildCabinet();
        if (typeof updateCameraView === 'function') updateCameraView();
        return;
    }

    const realSide = isFCEdit ? wingId.replace('full_corner_', '') : wingId;
    if (!state.wings[realSide]) return;

    // Save snapshot only when first entering edit mode (not when switching wings within edit mode)
    if (!state.wingEditMode) {
        state.wingEditSnapshot = JSON.parse(JSON.stringify({
            wings: state.wings,
            activeWing: state.activeWing
        }));
    }
    state.wingEditMode = true;
    state.activeWing = wingId;  // store full_corner_right / full_corner_left
    window._wingEditCamInit = true;
    // Hide room when entering wing edit mode (for performance and clarity)
    if (window._roomGroup) window._roomGroup.visible = false;
    // Switch to front view (3D for full corner / kitchen L so camera can orbit the ר)
    const isKitchenL = state.presetId === 'kitchen' && state.wings &&
        (state.wings.left || state.wings.right);
    state.viewMode = (isFCEdit || isKitchenL) ? '3d' : 'front';
    window._orbitFree = false;
    // Update tab UI — highlight the active wing tab, deactivate free tab
    _setWingTabActive(isFCEdit ? realSide : wingId);
    // Show edit mode banner — same prominent exit CTA as space isolate (no dead-space click exit)
    const wingLabelHtml = isFCEdit
        ? '<i class="fa-solid fa-pen-to-square" style="margin-left:6px;color:#7eb8f7;"></i>מצב עריכת פינה מלאה'
        : '<i class="fa-solid fa-pen-to-square" style="margin-left:6px;color:#7eb8f7;"></i>מצב עריכת כנף';
    if (typeof window._restoreWingEditBannerHandlers === 'function') {
        window._restoreWingEditBannerHandlers(wingLabelHtml);
    } else {
        const banner = document.getElementById('wing-edit-banner');
        if (banner) {
            banner.style.display = 'flex';
            const bannerLabel = banner.querySelector('span');
            if (bannerLabel) bannerLabel.innerHTML = wingLabelHtml;
        }
    }
    syncSidebarToWing();
    buildCabinet(); updateCameraView(); calculatePrice();
};

// Exit edit mode (free tab clicked)
window.exitWingEditMode = function() {
    if (state.wingEditMode) {
        window.confirmWingEdit();
    }
    // Restore room visibility when exiting wing edit mode (respect user toggle)
    if (window._roomGroup && window._roomVisible !== false) {
        window._roomGroup.visible = true;
    }
    // Activate free tab
    _setFreeTabActive(true);
};

window.confirmWingEdit = function() {
    // If we were editing a full_corner_*, restore activeWing to the real side
    if (state.activeWing === 'full_corner_right') state.activeWing = 'right';
    else if (state.activeWing === 'full_corner_left') state.activeWing = 'left';
    else if (state.activeWing === 'sideCabinetRight' || state.activeWing === 'sideCabinetLeft') state.activeWing = 'center';
    // Note: upperUnit_* are no longer set as activeWing — they use state._activeUpperUnit instead
    state.wingEditMode = false;
    state.wingEditSnapshot = null;
    const banner = document.getElementById('wing-edit-banner');
    // If still isolating a space unit, keep the space-isolate banner; otherwise hide
    if (window._spaceIsolateMode && typeof window._showSpaceIsolateBanner === 'function') {
        window._showSpaceIsolateBanner(true);
    } else if (banner) {
        banner.style.display = 'none';
        if (typeof window._clearEditExitBannerStyle === 'function') window._clearEditExitBannerStyle();
    }
    // Restore free tab as active
    _setFreeTabActive(true);
    // Clear inline upper unit edit state
    state._activeUpperUnit = null;
    state._activeUpperUnitParent = null;
    const _uuBanner1 = document.getElementById('upper-unit-edit-banner');
    if (_uuBanner1) _uuBanner1.style.display = 'none';
    // Reset viewMode — stay in space-isolate front edit when relevant
    if (window._spaceIsolateMode) {
        const pid = state.presetId || 'linear';
        const kitchenL = pid === 'kitchen' && !!(
            state.wings && ((state.wings.left && state.wings.left.kitchenCornerL) ||
                (state.wings.right && state.wings.right.kitchenCornerL) ||
                (state.wings.center && state.wings.center.kitchenCornerL && (state.wings.left || state.wings.right)))
        );
        state.viewMode = (pid === 'corner-left' || pid === 'corner-right' || pid === 'walkin' || kitchenL) ? '3d' : 'front';
    } else {
        // Reset viewMode to 3d BEFORE buildCabinet so buildDimensionsAndButtonsUI
        // doesn't populate dimLayer with stale wing-edit dimensions
        state.viewMode = '3d';
    }
    // Force camera animation back to default position (reset _orbitFree so updateCameraView animates)
    window._orbitFree = false;
    window._forceCameraAnim = true;
    window._corner3dCamPositioned = false;
    window._frontCamPositioned = false;
    window._wingEditCamInit = false;
    saveHistoryState();
    buildCabinet(); calculatePrice();
    // Animate camera back to free/front view
    updateCameraView();
};

window.cancelWingEdit = function() {
    if (!state.wingEditSnapshot) { window.confirmWingEdit(); return; }
    // Restore snapshot — copy all keys from snapshot (includes upperUnit_* wings)
    const snapWings = state.wingEditSnapshot.wings;
    // Remove any upperUnit_* keys that didn't exist in snapshot
    Object.keys(state.wings).forEach(function(k) {
        if (k.startsWith('upperUnit_') && !snapWings[k]) delete state.wings[k];
    });
    // Restore all snapshot keys
    state.wings.center = snapWings.center;
    state.wings.left = snapWings.left;
    state.wings.right = snapWings.right;
    Object.keys(snapWings).forEach(function(k) {
        if (k.startsWith('upperUnit_')) state.wings[k] = snapWings[k];
    });
    state.activeWing = state.wingEditSnapshot.activeWing;
    state.wingEditMode = false;
    state.wingEditSnapshot = null;
    // Clear inline upper unit edit state
    state._activeUpperUnit = null;
    state._activeUpperUnitParent = null;
    const _uuBanner2 = document.getElementById('upper-unit-edit-banner');
    if (_uuBanner2) _uuBanner2.style.display = 'none';
    const banner = document.getElementById('wing-edit-banner');
    if (banner) {
        banner.style.display = 'none';
        if (typeof window._clearEditExitBannerStyle === 'function') window._clearEditExitBannerStyle();
    }
    // Restore free tab as active
    _setFreeTabActive(true);
    syncSidebarToWing();
    buildCabinet(); updateCameraView(); calculatePrice();
};

function _showWingTab(side) {
    const tab = document.getElementById(`wing-tab-${side}`);
    if (tab) tab.style.display = '';
}
function _hideWingTab(side) {
    const tab = document.getElementById(`wing-tab-${side}`);
    if (tab) tab.style.display = 'none';
}

// ---- Sync sidebar inputs to current wing ----
window.syncSidebarToWing = function() {
    const w = getWing();
    if (!w) return;
    if (typeof window._ensureAllStretcherShelfIdxs === 'function') window._ensureAllStretcherShelfIdxs(w);

    const _aw = state.activeWing;
    // _isUUEdit: true when the user is editing the upper unit inline (state._activeUpperUnit is set)
    const _isUUEdit = !!state._activeUpperUnit;
    const _parentWingId = _isUUEdit ? (state._activeUpperUnitParent || _aw) : _aw;

    // Show/hide edit content vs placeholder based on edit mode.
    // For linear/sliding presets there are no wing tabs — always show edit content.
    const _isSingleCabinet = _isSingleCabinetPreset();
    const _editContent = document.getElementById('sidebar-edit-content');
    const _placeholder = document.getElementById('sidebar-edit-placeholder');
    if (typeof window._syncSpacePairTabs === 'function') window._syncSpacePairTabs();
    const _isEditing = !!state.wingEditMode || _isSingleCabinet || _isUUEdit;
    if (_editContent) _editContent.style.display = _isEditing ? '' : 'none';
    if (_placeholder) _placeholder.style.display = _isEditing ? 'none' : 'flex';
    _syncHeaderDimsPlaceholder(_isEditing);
    if (!_isEditing) return; // nothing to sync in free mode

    // Show/hide units-content-section (יחידות ותכולה)
    const _unitsSection = document.getElementById('units-content-section');
    const _isLinearOrSliding = (state.presetId === 'linear' || state.presetId === 'sliding');
    if (_unitsSection) _unitsSection.style.display = 'none';
    if (_isLinearOrSliding && state.presetId !== 'sliding') {
            // Sync checkbox and sub-menu visibility
            const _uuKey = 'upperUnit_' + _parentWingId;
            const _uuExists = !!state.wings[_uuKey];
            const cb = document.getElementById('inp-upper-unit-enabled');
            if (cb) cb.checked = _uuExists;
            const wrap = document.getElementById('wrap-upper-unit');
            const btn = document.getElementById('btn-upper-unit-toggle');
            if (wrap) wrap.classList.toggle('open', _uuExists);
            if (btn) btn.classList.toggle('active', _uuExists);
            if (_uuExists) {
                const uuW = state.wings[_uuKey];
                const gapSlider = document.getElementById('inp-upper-gap');
                const gapNum = document.getElementById('inp-num-upper-gap');
                if (gapSlider) gapSlider.value = uuW._upperGap || 60;
                if (gapNum) gapNum.value = uuW._upperGap || 60;
            }
            // Sync the edit button text based on whether we're currently editing the upper unit
            const editBtn = document.getElementById('btn-edit-upper-unit');
            if (editBtn && _uuExists) {
                if (_isUUEdit) {
                    editBtn.innerHTML = '<i class="fa-solid fa-arrow-left"></i> חזור לארון תחתון';
                    editBtn.onclick = function() { window._exitUpperUnitEdit(); };
                    editBtn.style.background = 'linear-gradient(135deg,#fff0f0,#ffe0e0)';
                    editBtn.style.borderColor = '#e05050';
                    editBtn.style.color = '#e05050';
                } else {
                    editBtn.innerHTML = '<i class="fa-solid fa-pen-to-square"></i> ערוך יחידה עליונה';
                    editBtn.onclick = function() { window._enterUpperUnitEdit(); };
                    editBtn.style.background = 'linear-gradient(135deg,#f0f9ff,#e0f0ff)';
                    editBtn.style.borderColor = 'var(--accent)';
                    editBtn.style.color = 'var(--accent)';
                }
            }
        }
    if (typeof window._updateRoomWallUI === 'function') window._updateRoomWallUI();

    // Hide drawer-related UI when editing upper unit inline (no drawers for upper unit)
    const _drawerCountSection = document.getElementById('drawer-count-section');
    if (_drawerCountSection) _drawerCountSection.style.display = _isUUEdit ? 'none' : '';

    // When editing upper unit inline: update section title to indicate context
    const _isFCEditSb = typeof _aw === 'string' && _aw.indexOf('full_corner_') === 0;
    const _cabinetSettingsTitle = document.querySelector('#sidebar-edit-content .section-title');
    if (_cabinetSettingsTitle) {
        _cabinetSettingsTitle.innerHTML = _isUUEdit
            ? '<i class="fa-solid fa-layer-group"></i> הגדרות יחידה עליונה'
            : _isFCEditSb
                ? '<i class="fa-solid fa-cubes"></i> הגדרות פינה מלאה'
            : '<i class="fa-solid fa-cubes"></i> הגדרות ארון';
    }

    // Hide plinth/placement/board-mat/handle-type rows when editing upper unit (not relevant)
    const _ppGrid = document.getElementById('plinth-placement-grid');
    if (_ppGrid) _ppGrid.style.display = _isUUEdit ? 'none' : '';
    const _modelLabelRow = document.getElementById('cabinet-model-label-row');
    if (_modelLabelRow) _modelLabelRow.style.display = _isUUEdit ? 'none' : '';
    const _boardMatRow = document.getElementById('board-mat-row');
    if (_boardMatRow) _boardMatRow.style.display = _isUUEdit ? 'none' : '';
    const _handleTypeRow = document.getElementById('handle-type-row');
    if (_handleTypeRow) _handleTypeRow.style.display = _isUUEdit ? 'none' : '';
    const _hingeTypeRow = document.getElementById('hinge-type-row');
    if (_hingeTypeRow && _isUUEdit) _hingeTypeRow.style.display = 'none';

    const setVal = (id, v) => { const el = document.getElementById(id); if (el) el.value = v; };
    const setChecked = (id, v) => {
        const el = document.getElementById(id);
        if (el) el.checked = v;
        // Visual doors toggle is independent of hasDoors (saved design flag)
        if (id === 'inp-has-doors') {
            const mobileChk = document.getElementById('mobile-inp-has-doors');
            // Keep mobile "הצג חזיתות" aligned with display visibility, not hasDoors
            if (mobileChk && typeof window._doorsVisible === 'boolean') {
                mobileChk.checked = window._doorsVisible;
            }
            const doorsBtn = document.getElementById('btn-toggle-doors');
            if (doorsBtn && typeof window._doorsVisible === 'boolean') {
                doorsBtn.classList.toggle('toggled-off', !window._doorsVisible);
            }
        }
    };

    setVal('inp-num-width', w.width); setVal('inp-width', w.width);
    setVal('inp-num-height', w.globalHeight); setVal('inp-height', w.globalHeight);
    setVal('inp-num-depth', w.depth); setVal('inp-depth', w.depth);
    if (typeof window._ensurePlinthFrontStyles === 'function') window._ensurePlinthFrontStyles(w);
    setVal('inp-plinth', typeof window.cabinetTypeSelectValue === 'function'
        ? window.cabinetTypeSelectValue(w.cabinetModel || 'maya', w.cabinetTypeId)
        : (w.cabinetModel || 'maya'));
    setVal('inp-placement', w.placement || 'wall');
    if (typeof window._syncPlinthFrontStyleUI === 'function') window._syncPlinthFrontStyleUI();
    setVal('inp-board-mat', w.boardMaterial);
    if (typeof window._syncBoardMatExtrasUI === 'function') window._syncBoardMatExtrasUI();
    setVal('inp-columns', w.columns.length);
    const valCols = document.getElementById('val-columns'); if (valCols) valCols.innerText = w.columns.length;
    // For sliding wardrobes: hide the column slider (columns are auto-managed = 1 per door)
    const _isSlidingWard = state.presetId === 'sliding' && w.slidingDoor && w.slidingDoor.enabled;
    const colGroup = document.getElementById('header-columns-card');
    if (colGroup) colGroup.style.display = _isSlidingWard ? 'none' : '';
    setChecked('inp-has-doors', w.hasDoors !== false);
    // Soft-repair projects saved with visual-hide wrongly stored as hasDoors=false
    if (w.hasDoors === false && Array.isArray(w.columns) &&
        w.columns.some(function(c) { return c && c.doors && c.doors.length > 0; })) {
        w.hasDoors = true;
        setChecked('inp-has-doors', true);
    }
    setVal('inp-handle-type', w.handleType || '');
    const _hs = w.handleStyle || 'pipe';
    document.querySelectorAll('.handle-style-btn:not(.corner-desk-handle-btn)').forEach(b => {
        b.classList.toggle('active', b.dataset.style === _hs);
    });
    document.querySelectorAll('.mobile-handle-style-btn').forEach(b => {
        b.classList.toggle('active', b.dataset.style === _hs);
    });
    if (typeof window._syncHandleVariantUI === 'function') window._syncHandleVariantUI(w);
    if (typeof window._syncHingeTypeUI === 'function') window._syncHingeTypeUI(w);
    setVal('inp-cabinet-name', (function() {
        const n = w.cabinetName || '';
        const pairInfo = (typeof window._getSpacePairInfo === 'function') ? window._getSpacePairInfo() : null;
        if (pairInfo && pairInfo.count >= 2 && typeof window._stripSpacePartSuffix === 'function') {
            return window._stripSpacePartSuffix(n);
        }
        return n;
    })());
    const _cabNameDisp = document.getElementById('inp-cabinet-name');
    const _mCab1 = document.getElementById('mobile-inp-cabinet-name');
    const _mCab2 = document.getElementById('mobile-inp-cabinet-name2');
    if (_cabNameDisp) {
        if (_mCab1) _mCab1.value = _cabNameDisp.value;
        if (_mCab2) _mCab2.value = _cabNameDisp.value;
    }
    const _modelLabel = (state.wings.center && state.wings.center.cabinetModelLabel) || w.cabinetModelLabel || '';
    setVal('inp-cabinet-model-label', _modelLabel);
    setVal('mobile-inp-cabinet-model-label', _modelLabel);
    setVal('inp-cabinet-notes', w.cabinetNotes || '');
    setVal('inp-wing-position', w.wingPosition || 'side');
    // Show/hide wing position selector only for left/right wings (not for upper unit edit)
    const wingPosRow = document.getElementById('wing-position-row');
    const _showWingPos = !_isUUEdit && (state.activeWing === 'left' || state.activeWing === 'right');
    if (wingPosRow) wingPosRow.style.display = _showWingPos ? 'block' : 'none';

    // Side unit type selector (שולחן צד / ארון צד הפוך)
    const hasSC = w.sideCabinet && w.sideCabinet.side !== 'none';
    const hasDeskSide = w.desk && w.desk.side !== 'none';
    // Determine which type is active
    let sideUnitType = 'none';
    if (hasDeskSide) sideUnitType = 'desk';
    else if (hasSC) sideUnitType = 'side_cabinet';
    setVal('inp-side-unit-type', sideUnitType);
    const deskSection = document.getElementById('desk-section');
    const scSection = document.getElementById('side-cabinet-section');
    if (deskSection) {
        const _deskWasHidden = deskSection.style.display === 'none';
        deskSection.style.display = (sideUnitType === 'desk') ? 'block' : 'none';
        if (sideUnitType === 'desk' && _deskWasHidden && typeof window._sbRailSelect === 'function') window._sbRailSelect('desk');
    }
    if (scSection) scSection.style.display = (sideUnitType === 'side_cabinet') ? 'block' : 'none';
    // Update side-unit-btn active states (for undo/redo/autosave restore)
    document.querySelectorAll('.side-unit-btn').forEach(b => {
        b.classList.toggle('active', b.dataset.type === sideUnitType);
    });
    // Update desk-side-btn active states
    if (hasDeskSide) {
        document.querySelectorAll('.desk-side-btn').forEach(b => {
            b.classList.toggle('active', b.dataset.side === w.desk.side);
        });
    }
    // Update sc-side checkboxes
    if (hasSC) {
        const sc = w.sideCabinet;
        const scSide = sc.side || 'right';
        const chkRight = document.getElementById('sc-chk-right');
        const chkLeft  = document.getElementById('sc-chk-left');
        if (chkRight) chkRight.checked = (scSide === 'right' || scSide === 'both');
        if (chkLeft)  chkLeft.checked  = (scSide === 'left'  || scSide === 'both');
        if (typeof window._syncSCsideBtns === 'function') window._syncSCsideBtns();
    }

    // Desk
    setVal('inp-desk-side', w.desk ? w.desk.side : 'none');
    setChecked('inp-desk-drawers', w.desk ? w.desk.hasDrawers : false);
    // Sync desk drawers button-style UI (CSS handles styling via .active class)
    (function() {
        const hasD = w.desk ? !!w.desk.hasDrawers : false;
        document.querySelectorAll('.desk-drawers-btn').forEach(function(b) {
            b.classList.toggle('active', (b.dataset.drawers === 'true') === hasD);
        });
    })();
    setVal('inp-num-desk-width', w.desk ? w.desk.width : 100);
    setVal('inp-desk-width', w.desk ? w.desk.width : 100);
    // Sync side desk drawer count
    (function() {
        const dc = (w.desk && w.desk.drawerCount != null) ? w.desk.drawerCount : _autoSideDeskDrawerCount(w.desk ? w.desk.width : 100);
        setVal('inp-side-desk-drawer-count', dc);
        const valEl = document.getElementById('val-side-desk-drawer-count');
        if (valEl) valEl.textContent = dc;
        const dcRow = document.getElementById('side-desk-drawer-count-row');
        if (dcRow) dcRow.style.display = (w.desk && w.desk.hasDrawers && w.desk.side !== 'none') ? 'block' : 'none';
    })();
    if (typeof window._syncDeskMergeUI === 'function') window._syncDeskMergeUI();
    if (typeof window._syncSideDeskFloatUI === 'function') window._syncSideDeskFloatUI(w);
    const deskControls = document.getElementById('desk-controls');
    if (deskControls) deskControls.style.display = (w.desk && w.desk.side !== 'none') ? 'block' : 'none';

    // Side Cabinet
    if (hasSC) {
        _syncSideCabinetDoorMaterial(w);
        _syncSideCabinetUI(w.sideCabinet);
    }

    // Corner — sync icon buttons + controls
    const cuSide = (w.corner && w.corner.side) || 'none';
    setVal('inp-corner-side', cuSide);
    document.querySelectorAll('.corner-side-btn').forEach(b => {
        const isActive = b.dataset.side === cuSide;
        b.classList.toggle('active', isActive);
        b.style.background = isActive ? 'var(--accent)' : 'var(--bg-light)';
        b.style.color = isActive ? 'white' : 'var(--text-dark)';
        b.style.borderColor = isActive ? 'var(--accent)' : 'var(--border)';
    });
    const cuControls = document.getElementById('corner-controls');
    if (cuControls) cuControls.style.display = (cuSide !== 'none') ? 'block' : 'none';
    if (w.corner && cuSide !== 'none') {
        const cuType = w.corner.type || 'drawers';
        setVal('inp-corner-type', cuType);
        document.querySelectorAll('.corner-type-btn').forEach(b => {
            const isActive = b.dataset.type === cuType;
            b.classList.toggle('active', isActive);
            b.style.background = isActive ? 'var(--accent)' : 'var(--bg-light)';
            b.style.color = isActive ? 'white' : 'var(--text-dark)';
            b.style.borderColor = isActive ? 'var(--accent)' : 'var(--border)';
        });
        setVal('inp-corner-width', w.corner.width || 60); setVal('inp-num-corner-width', w.corner.width || 60);
        setVal('inp-corner-height', w.corner.height || 90); setVal('inp-num-corner-height', w.corner.height || 90);
        setVal('inp-corner-depth', w.corner.depth || 54); setVal('inp-num-corner-depth', w.corner.depth || 54);
        const cuDrawerSection = document.getElementById('corner-drawer-section');
        if (cuDrawerSection) cuDrawerSection.style.display = (cuType === 'drawers') ? 'block' : 'none';
        if (cuType === 'drawers') {
            const cuDCEl = document.getElementById('val-corner-drawers');
            if (cuDCEl) cuDCEl.innerText = w.corner.drawerCount || 4;
            setVal('inp-corner-drawers', w.corner.drawerCount || 4);
        }
        const cuDeskDrawerSection = document.getElementById('corner-desk-drawer-section');
        if (cuDeskDrawerSection) {
            const _cuDeskWasHidden = cuDeskDrawerSection.style.display === 'none';
            cuDeskDrawerSection.style.display = (cuType === 'desk') ? 'block' : 'none';
            if (cuType === 'desk' && _cuDeskWasHidden && typeof window._sbRailSelect === 'function') window._sbRailSelect('desk');
        }
        if (cuType === 'desk') {
            const cuDDCEl = document.getElementById('val-corner-desk-drawers');
            if (cuDDCEl) cuDDCEl.innerText = w.corner.deskDrawerCount || 0;
            setVal('inp-corner-desk-drawers', w.corner.deskDrawerCount || 0);
            const ddCount = w.corner.deskDrawerCount || 0;
            const ddHRow = document.getElementById('corner-desk-drawer-height-row');
            if (ddHRow) ddHRow.style.display = ddCount > 0 ? 'block' : 'none';
            const ddH = w.corner.deskDrawerHeight || 13;
            const ddHEl = document.getElementById('val-corner-desk-drawer-height');
            if (ddHEl) ddHEl.innerText = ddH + ' ס"מ';
            setVal('inp-corner-desk-drawer-height', ddH);
            const floatBtn = document.getElementById('corner-desk-float-btn');
            if (floatBtn) {
                const isFloat = !!w.corner.deskFloating;
                floatBtn.classList.toggle('active', isFloat);
                floatBtn.style.background = isFloat ? 'var(--accent)' : 'var(--bg-light)';
                floatBtn.style.color = isFloat ? 'white' : 'var(--text-dark)';
                floatBtn.style.borderColor = isFloat ? 'var(--accent)' : 'var(--border)';
            }
            if (typeof window._syncCornerDeskHandleUI === 'function') window._syncCornerDeskHandleUI(w);
        }
    }

    // ---- Sliding door UI sync ----
    const isSliding = state.presetId === 'sliding';
    const isWingPreset = state.presetId === 'corner-right' || state.presetId === 'corner-left' || state.presetId === 'walkin';
    const sdSection = document.getElementById('sliding-door-section');
    const sideUnitSectionEl = document.getElementById('side-unit-section');
    const cornerSectionEl = document.getElementById('corner-unit-section');
    const mobileSlidingSection = document.getElementById('mobile-sliding-section');
    const plinthModelRowEl = document.getElementById('plinth-model-row');
    const mobilePlinthModelRowEl = document.getElementById('mobile-plinth-model-row');
    const showSlidingStruct = isSliding && !_isUUEdit;
    if (sdSection) sdSection.style.display = showSlidingStruct ? '' : 'none';
    if (sideUnitSectionEl) sideUnitSectionEl.style.display = (isSliding || _isUUEdit || _isFCEditSb) ? 'none' : '';
    if (cornerSectionEl) cornerSectionEl.style.display = (isSliding || isWingPreset || _isUUEdit) ? 'none' : '';
    if (mobileSlidingSection) mobileSlidingSection.style.display = isSliding ? '' : 'none';
    if (plinthModelRowEl) plinthModelRowEl.style.display = isSliding ? 'none' : '';
    if (mobilePlinthModelRowEl) mobilePlinthModelRowEl.style.display = isSliding ? 'none' : '';
    if (typeof window._syncSlidingColorsBlock === 'function') {
        window._syncSlidingColorsBlock(showSlidingStruct);
    }
    if (isSliding && w.slidingDoor) {
        const sd = w.slidingDoor;
        // Auto-recalculate door count if not manually set
        if (!sd.manualNumDoors) {
            sd.numDoors = _calcSlidingDoorCount(w.width);
        }
        const sdDoorEl = document.getElementById('inp-sd-doors');
        const sdDoorLbl = document.getElementById('val-sd-doors');
        const mobileSdDoorLbl = document.getElementById('mobile-val-sd-doors');
        if (sdDoorEl) sdDoorEl.value = sd.numDoors;
        if (sdDoorLbl) sdDoorLbl.innerText = sd.numDoors;
        if (mobileSdDoorLbl) mobileSdDoorLbl.innerText = sd.numDoors;
        // Profile color buttons
        document.querySelectorAll('.sd-profile-btn').forEach(b => {
            const isActive = b.dataset.color === sd.profileColor;
            b.style.outline = isActive ? '2.5px solid var(--accent)' : '';
            b.style.outlineOffset = isActive ? '2px' : '';
        });
        // Per-door panel tabs — rebuild dynamically
        if (typeof window._rebuildDoorPanelTabs === 'function') window._rebuildDoorPanelTabs();
    }
    if (typeof window._rebuildBackTypeColorTabs === 'function') window._rebuildBackTypeColorTabs();
    if (typeof window._syncCabinetBackTypeSelect === 'function') window._syncCabinetBackTypeSelect();
    // Highlight sliding preset buttons (desktop + mobile)
    const slidingPresetBtn = document.getElementById('preset-btn-sliding');
    if (slidingPresetBtn) slidingPresetBtn.classList.toggle('active', isSliding);
    const mobileSlidingPresetBtn = document.getElementById('mobile-preset-btn-sliding');
    if (mobileSlidingPresetBtn) mobileSlidingPresetBtn.classList.toggle('active', isSliding);
    // Also sync all mobile preset buttons
    if (isSliding) {
        document.querySelectorAll('.preset-btn').forEach(b => {
            const isThisSliding = b.id === 'preset-btn-sliding' || b.id === 'mobile-preset-btn-sliding';
            b.classList.toggle('active', isThisSliding);
        });
    }

    // Materials
    const activePart = state.activeColorPart || w.activeColorPart || 'materialBody';
    state.activeColorPart = activePart;
    document.querySelectorAll('.part-tab-btn').forEach(b => b.classList.remove('active'));
    const activePartBtn = document.querySelector(`.part-tab-btn[data-part="${activePart}"]`);
    if (activePartBtn) activePartBtn.classList.add('active');
    document.querySelectorAll('.material-btn').forEach(b => b.classList.remove('active'));
    let currentMat = w[activePart];
    if (typeof window._isSlidingDoorColorPart === 'function' && window._isSlidingDoorColorPart(activePart)) {
        const di = window._slidingDoorIndexFromPart(activePart);
        const sd = w.slidingDoor;
        currentMat = (sd && sd.doorColors && sd.doorColors[di]) || w.materialBody || 'white_matte';
    }
    const matBtn = currentMat ? document.querySelector(`.material-btn[data-mat="${currentMat}"]`) : null;
    if (matBtn) matBtn.classList.add('active');

    // Dynamic tab visibility: show/hide tabs based on what's in the cabinet
    _updateMaterialTabVisibility(w);
    // Show/hide sandwich-only colors based on board material
    if (typeof window._updateSandwichColorVisibility === 'function') window._updateSandwichColorVisibility();

    _syncDimPills();
    if (typeof window._syncAllRangeFills === 'function') window._syncAllRangeFills();
    if (typeof window._syncPartTabDots === 'function') window._syncPartTabDots();
    if (typeof window._syncTambourPaletteButton === 'function') window._syncTambourPaletteButton();
};

function _compHasOpenCell(comp) {
    if (!comp) return false;
    if (comp.type === 'open_cell' || comp.type === 'side_open_cell') return true;
    if (Array.isArray(comp.zoneDoorGroups) &&
        comp.zoneDoorGroups.some(g => g && g.type === 'honeycomb')) return true;
    if (!Array.isArray(comp.subCells)) return false;
    return comp.subCells.some(sub => {
        if (!sub) return false;
        if (sub.type === 'honeycomb' || sub.type === 'open_cell' || sub.type === 'side_open_cell') return true;
        return Array.isArray(sub.zonesType) &&
            sub.zonesType.some(zt => zt === 'honeycomb' || zt === 'open_cell' || zt === 'side_open_cell');
    });
}

/**
 * Glass door tints. color/opacity null = keep the builder's own clear-glass look.
 * Over LED-lit cells `reveal` scales the glass opacity and `glow` is the warm light seen on it.
 */
const GLASS_TINTS = {
    clear:  { label: 'שקופה',   color: null,     opacity: null, reveal: 1,    glow: 0.35 },
    smoked: { label: 'אנטי סאן', color: 0x16181b, opacity: 0.72, reveal: 0.5, glow: 1.1 }
};
window.GLASS_TINTS = GLASS_TINTS;
window._glassTintKey = function(w) {
    return (w && GLASS_TINTS[w.glassTint]) ? w.glassTint : 'clear';
};
window._glassTintLabel = function(w) {
    return GLASS_TINTS[window._glassTintKey(w)].label;
};

const _GLASS_DOOR_STYLES = ['glass_melamine', 'glass_black', 'glass_gold'];
/** True when the wing shows at least one glass door (hinged, full-corner or sliding panel). */
function _wingHasGlass(w) {
    if (!w || w.hasDoors === false) return false;
    const sd = w.slidingDoor;
    if (sd && sd.enabled) {
        const n = sd.numDoors || 2;
        return Array.from({ length: n }, (_, i) => (sd.doorPanels && sd.doorPanels[i]) || sd.doorPanelType)
            .some(p => p === 'glass');
    }
    if ((w.columns || []).some(col => (col.doors || []).some(d => d && _GLASS_DOOR_STYLES.includes(d.style)))) return true;
    const fc = w.fullCorner;
    if (w.wingPosition === 'full_corner' && fc && Array.isArray(fc.compartments)) {
        return fc.compartments.some(c => c && c.door !== 'empty' &&
            _GLASS_DOOR_STYLES.includes(c.doorStyle || (c.type === 'door_glass' ? 'glass_melamine' : '')));
    }
    return false;
}
window._wingHasGlass = _wingHasGlass;

// ── Order-closing options (per cabinet, stored on the center wing so every save/restore path keeps them) ──
window.ORDER_OPTS_DEFAULT = {
    levelingFeet: 'no',
    closures: 'no',
    closureCeiling: 'yes',
    leds: 'no',
    engraving: 'no',
    engravingColor: 'black',
    backPanelClearance: 'no',
    shelfThickness: 17
};
window.CLOSURES_PRICE_CUSTOMER = 750;
window.CLOSURES_PRICE_INSTALL = 500;

/** Effective order options for a wings object (defaults filled in). */
window._orderOpts = function(wings) {
    const ws = wings || (typeof state !== 'undefined' ? state.wings : null);
    const c = ws && ws.center;
    const o = Object.assign({}, window.ORDER_OPTS_DEFAULT, (c && c.orderOpts) || {});
    if (o.levelingFeet !== 'yes') o.levelingFeet = 'no';
    if (o.closures !== 'yes') o.closures = 'no';
    if (o.closureCeiling !== 'no') o.closureCeiling = 'yes';
    if (o.backPanelClearance !== 'yes') o.backPanelClearance = 'no';
    if (o.engraving !== 'yes') o.engraving = 'no';
    if (o.leds !== 'yes') o.leds = 'no';
    return o;
};

/** Shelf board thickness in cm: 2.8 when the cabinet is set to 28 mm shelves, else the body board. */
window._shelfThicknessCm = function(bodyT) {
    const body = bodyT || (typeof state !== 'undefined' && state.thickness) || 1.7;
    return window._orderOpts().shelfThickness === 28 ? 2.8 : body;
};

/** Keep col.shelfThicknessMm aligned with shelvesY (null/undefined = inherit cabinet default). */
window._syncShelfThicknessMm = function(col) {
    if (!col) return;
    const n = Array.isArray(col.shelvesY) ? col.shelvesY.length : 0;
    if (!Array.isArray(col.shelfThicknessMm)) col.shelfThicknessMm = [];
    while (col.shelfThicknessMm.length < n) col.shelfThicknessMm.push(null);
    if (col.shelfThicknessMm.length > n) col.shelfThicknessMm.length = n;
};

/** Effective shelf thickness in mm (17 or 28) for one shelf index. */
window._shelfThicknessMmAt = function(col, shelfIdx, wings) {
    const i = shelfIdx | 0;
    const arr = col && col.shelfThicknessMm;
    if (Array.isArray(arr) && (arr[i] === 28 || arr[i] === 17)) return arr[i];
    return window._orderOpts(wings).shelfThickness === 28 ? 28 : 17;
};

/** Effective shelf thickness in cm for one shelf index. */
window._shelfThicknessCmAt = function(col, shelfIdx, bodyT, wings) {
    const body = bodyT || (typeof state !== 'undefined' && state.thickness) || 1.7;
    return window._shelfThicknessMmAt(col, shelfIdx, wings) === 28 ? 2.8 : body;
};

window._remapShelfThicknessAfterRemove = function(col, removedIdx) {
    if (!col || !Array.isArray(col.shelfThicknessMm)) return;
    const si = removedIdx | 0;
    col.shelfThicknessMm.splice(si, 1);
    window._syncShelfThicknessMm(col);
};

window._remapShelfThicknessAfterInsert = function(col, insertAt) {
    if (!col) return;
    window._syncShelfThicknessMm(col);
    const at = insertAt | 0;
    if (!Array.isArray(col.shelfThicknessMm)) col.shelfThicknessMm = [];
    col.shelfThicknessMm.splice(at, 0, null);
    window._syncShelfThicknessMm(col);
};

/** Toggle one shelf between 17 mm and 28 mm (explicit override). */
window._toggleShelfThicknessMm = function(colIndex, shelfIdx) {
    const w = (typeof getWing === 'function') ? getWing() : null;
    const cols = (w && w.columns) || ((typeof state !== 'undefined' && state.columns) ? state.columns : null);
    if (!cols || colIndex < 0 || colIndex >= cols.length) return false;
    const col = cols[colIndex];
    if (!col || !Array.isArray(col.shelvesY)) return false;
    const si = shelfIdx | 0;
    if (si < 0 || si >= col.shelvesY.length) return false;
    window._syncShelfThicknessMm(col);
    const cur = window._shelfThicknessMmAt(col, si);
    const next = cur === 28 ? 17 : 28;
    col.shelfThicknessMm[si] = next;
    if (typeof _showToast === 'function') {
        let add = '';
        if (next === 28) {
            const cfg = (typeof window._pricingConfig !== 'undefined' && window._pricingConfig)
                || (typeof DEFAULT_PRICING_CONFIG !== 'undefined' ? DEFAULT_PRICING_CONFIG : null);
            const fee = _priceNum(cfg && cfg.extras && cfg.extras.shelf28mm, 60);
            add = fee > 0 ? (' (+' + fee + ' ₪)') : '';
        }
        _showToast('עובי מדף: ' + next + ' מ"מ' + add, 2000);
    }
    if (typeof saveHistoryState === 'function') saveHistoryState();
    if (typeof buildCabinet === 'function') buildCabinet();
    if (typeof calculatePrice === 'function') calculatePrice();
    return true;
};

/** Keep col.shelfShoe aligned with shelvesY (true = slanted shoe shelf). */
window._syncShelfShoe = function(col) {
    if (!col) return;
    const n = Array.isArray(col.shelvesY) ? col.shelvesY.length : 0;
    if (!Array.isArray(col.shelfShoe)) col.shelfShoe = [];
    while (col.shelfShoe.length < n) col.shelfShoe.push(false);
    if (col.shelfShoe.length > n) col.shelfShoe.length = n;
};

window._isShoeShelf = function(col, shelfIdx) {
    const i = shelfIdx | 0;
    return !!(col && Array.isArray(col.shelfShoe) && col.shelfShoe[i]);
};

window._remapShelfShoeAfterRemove = function(col, removedIdx) {
    if (!col || !Array.isArray(col.shelfShoe)) return;
    col.shelfShoe.splice(removedIdx | 0, 1);
    window._syncShelfShoe(col);
};

window._remapShelfShoeAfterInsert = function(col, insertAt) {
    if (!col) return;
    window._syncShelfShoe(col);
    if (!Array.isArray(col.shelfShoe)) col.shelfShoe = [];
    col.shelfShoe.splice(insertAt | 0, 0, false);
    window._syncShelfShoe(col);
};

/**
 * Toggle a regular shelf ↔ angled shoe shelf (≈20°, aluminum front lip).
 * Recommended pitch for wardrobe shoe shelves is ~20° (15–30° range).
 */
window._toggleShoeShelf = function(colIndex, shelfIdx) {
    const w = (typeof getWing === 'function') ? getWing() : null;
    const cols = (w && w.columns) || ((typeof state !== 'undefined' && state.columns) ? state.columns : null);
    if (!cols || colIndex < 0 || colIndex >= cols.length) return false;
    const col = cols[colIndex];
    if (!col || !Array.isArray(col.shelvesY)) return false;
    const si = shelfIdx | 0;
    if (si < 0 || si >= col.shelvesY.length) return false;
    window._syncShelfShoe(col);
    const next = !col.shelfShoe[si];
    col.shelfShoe[si] = next;
    if (typeof _showToast === 'function') {
        _showToast(next
            ? 'מדף נעליים (זווית ' + (window._SHOE_SHELF_ANGLE_DEG || 20) + '°) + פרופיל אלומיניום'
            : 'מדף רגיל', 2200);
    }
    if (typeof saveHistoryState === 'function') saveHistoryState();
    if (typeof buildCabinet === 'function') buildCabinet();
    if (typeof calculatePrice === 'function') calculatePrice();
    return true;
};

/** Recommended wardrobe shoe-shelf pitch (degrees). */
window._SHOE_SHELF_ANGLE_DEG = 20;

/**
 * Count 17 mm vs 28 mm shelves across wings (or flat columns).
 * @returns {{ n17: number, n28: number, total: number, mixed: boolean }}
 */
window._countShelfThicknessBreakdown = function(wingsOrColumns) {
    let n17 = 0, n28 = 0;
    function countCols(cols, wings) {
        (cols || []).forEach(function(col) {
            const n = Array.isArray(col && col.shelvesY) ? col.shelvesY.length : (col && col.shelves) || 0;
            for (let i = 0; i < n; i++) {
                if (window._shelfThicknessMmAt(col, i, wings) === 28) n28++;
                else n17++;
            }
        });
    }
    if (!wingsOrColumns) {
        countCols((typeof state !== 'undefined' && state.columns) || [], (typeof state !== 'undefined' && state.wings) || null);
    } else if (Array.isArray(wingsOrColumns)) {
        countCols(wingsOrColumns, null);
    } else {
        const wings = wingsOrColumns;
        ['center', 'left', 'right'].forEach(function(side) {
            const w = wings[side];
            if (w) countCols(w.columns, wings);
        });
    }
    return { n17: n17, n28: n28, total: n17 + n28, mixed: n17 > 0 && n28 > 0 };
};

/** LED pairs placed in the 3D model of a wings object (all main wings incl. full-corner units). */
window._ledPairsInWings = function(wings) {
    if (!wings) return 0;
    let n = 0;
    ['center', 'left', 'right'].forEach(function(side) {
        const w = wings[side];
        if (!w) return;
        (w.columns || []).forEach(function(col) {
            if (Array.isArray(col.leds)) n += col.leds.length;
            if (col.type === 'desk' && col.deskLeds) n++;
        });
        if (w.wingPosition === 'full_corner' && w.fullCorner && Array.isArray(w.fullCorner.leds)) n += w.fullCorner.leds.length;
    });
    return n;
};

/** 'yes' whenever LEDs are placed in the 3D model, otherwise the manual choice. */
window._orderLedsEffective = function(wings) {
    const ws = wings || state.wings;
    return window._ledPairsInWings(ws) > 0 ? 'yes' : window._orderOpts(ws).leds;
};

/** True when any main wing has a glass door. */
window._wingsHaveGlass = function(wings) {
    if (!wings) return false;
    return ['center', 'left', 'right'].some(function(side) { return wings[side] && _wingHasGlass(wings[side]); });
};

window.setOrderOpt = function(key, value) {
    const c = state.wings && state.wings.center;
    if (!c || !(key in window.ORDER_OPTS_DEFAULT)) return;
    if (key === 'shelfThickness') value = Number(value) === 28 ? 28 : 17;
    const opts = Object.assign({}, c.orderOpts || {});
    opts[key] = value;
    c.orderOpts = opts;
    if (key === 'shelfThickness') {
        if (typeof buildCabinet === 'function') buildCabinet();
        if (typeof calculatePrice === 'function') calculatePrice();
    } else if (key === 'closures' || key === 'closureCeiling') {
        if (typeof buildCabinet === 'function') buildCabinet();
        if (typeof calculatePrice === 'function') calculatePrice();
        if (typeof window._renderRoomPlan2D === 'function') window._renderRoomPlan2D();
    } else if (key === 'backPanelClearance') {
        if (typeof calculatePrice === 'function') calculatePrice();
    }
    window._syncOrderOptsUI();
    if (typeof saveHistoryState === 'function') saveHistoryState();
};

window._syncOrderOptsUI = function() {
    if (typeof state === 'undefined' || !state.wings) return;
    const o = window._orderOpts();
    const ledPairs = window._ledPairsInWings(state.wings);
    const leds = ledPairs > 0 ? 'yes' : o.leds;
    const feet = document.getElementById('inp-order-leveling-feet');
    if (feet && document.activeElement !== feet) feet.value = o.levelingFeet;
    document.querySelectorAll('[data-order-opt]').forEach(function(btn) {
        const key = btn.getAttribute('data-order-opt');
        const val = btn.getAttribute('data-val');
        let cur = o[key];
        if (key === 'leds') cur = leds;
        btn.classList.toggle('active', String(cur) === val);
        if (key === 'leds') btn.disabled = ledPairs > 0 && val === 'no';
    });
    const ledHint = document.getElementById('order-leds-auto-hint');
    if (ledHint) ledHint.style.display = ledPairs > 0 ? '' : 'none';
    const engColors = document.getElementById('order-engraving-colors');
    if (engColors) engColors.style.display = o.engraving === 'yes' ? '' : 'none';

    // Price hints show customer amounts only (never cost / רכש — client may see this screen)
    try {
        const cfg = window._pricingConfig || {};
        const ex = (cfg && cfg.extras) || {};
        const profitMult = (cfg && cfg.profitMultiplier != null) ? cfg.profitMultiplier : 1.8;
        const closuresCust = Math.round(Number(ex.closuresCustomer != null ? ex.closuresCustomer
            : (window.CLOSURES_PRICE_CUSTOMER != null ? window.CLOSURES_PRICE_CUSTOMER : 750)) || 750);
        const closuresInst = Math.round(Number(ex.closuresInstall != null ? ex.closuresInstall
            : (window.CLOSURES_PRICE_INSTALL != null ? window.CLOSURES_PRICE_INSTALL : 500)) || 500);
        const backCost = Number(ex.backPanelClearanceCost != null ? ex.backPanelClearanceCost : 350) || 350;
        const backCust = Math.round(backCost * profitMult);
        const closuresHint = document.getElementById('order-closures-price-hint');
        if (closuresHint) {
            closuresHint.innerHTML = '<i class="fa-solid fa-circle-info"></i> כן: ‎+₪'
                + closuresCust.toLocaleString('he-IL') + ' למחיר הארון, ‎+₪'
                + closuresInst.toLocaleString('he-IL') + ' להתקנה';
        }
        const backHint = document.getElementById('order-back-clearance-price-hint');
        if (backHint) {
            backHint.innerHTML = '<i class="fa-solid fa-circle-info"></i> כן: ‎+₪'
                + backCust.toLocaleString('he-IL') + ' למחיר הארון';
        }
    } catch (e) { /* keep static fallback text */ }
};

/** Show the glass-tint swatches instead of the board colours while the "זכוכית" tab is active. */
window._syncGlassTintPanel = function(w) {
    if (!w) w = getWing();
    const isGlassTab = !!w && w.activeColorPart === 'glassTint';
    document.body.classList.toggle('color-tab-glass', isGlassTab);
    if (isGlassTab) document.body.classList.remove('color-tab-sd-nocolor');
    const key = window._glassTintKey(w);
    document.querySelectorAll('.glass-tint-btn').forEach(b => b.classList.toggle('active', b.dataset.tint === key));
};

window.setGlassTint = function(key) {
    const w = getWing();
    if (!w || !GLASS_TINTS[key]) return;
    w.glassTint = key;
    window._syncGlassTintPanel(w);
    if (typeof window._syncPartTabDots === 'function') window._syncPartTabDots();
    buildCabinet(); saveHistoryState();
};

window._activateColorPartTab = function(part) {
    const w = getWing();
    if (!w || !part) return;
    w.activeColorPart = part;
    document.querySelectorAll('.part-tab-btn').forEach(b => b.classList.remove('active'));
    document.querySelectorAll(`.part-tab-btn[data-part="${part}"]`).forEach(b => b.classList.add('active'));
    window._syncGlassTintPanel(w);
    if (typeof window._updateSandwichColorVisibility === 'function') window._updateSandwichColorVisibility();
    document.querySelectorAll('.material-btn').forEach(b => b.classList.remove('active'));
    const currentMat = w[part];
    const matBtn = document.querySelector(`.material-btn[data-mat="${currentMat}"]`);
    if (matBtn) matBtn.classList.add('active');
    else if (currentMat === 'custom') {
        const uploadBtn = document.getElementById('btn-upload-texture');
        if (uploadBtn) uploadBtn.classList.add('active');
    }
};

window._updateMaterialTabVisibility = function(w) {
    if (!w) w = getWing();
    if (!w) return;

    const _partTabDefaultLabels = {
        materialBody:     ['גוף וצוקל', 'גוף'],
        materialInternal: ['מדפים ופנים', 'פנים'],
        materialBack:     ['גב ארון', 'גב'],
        materialExternal: ['חזיתות', 'חזיתות'],
        materialDesk:       ['שולחן', 'שולחן'],
        materialDeskDrawer: ['מגירת שולחן', 'מגירת שולחן'],
        materialOpenCell: ['כוורת', 'כוורת'],
        materialSideCabinet: ['ארון צד', 'ארון צד'],
        materialTopPanel: ['משטח', 'משטח'],
        materialUpperUnit: ['חלק עליון', 'חלק עליון'],
    };
    const _applyPartTabLabels = (labelMap) => {
        document.querySelectorAll('.part-tab-btn[data-part]').forEach(btn => {
            const part = btn.getAttribute('data-part');
            const lbl = labelMap[part];
            if (!lbl) return;
            const isMobile = !!btn.closest('.mobile-panel-body');
            const labelEl = btn.querySelector('.ptb-label');
            (labelEl || btn).textContent = isMobile ? lbl[1] : lbl[0];
        });
    };

    // Freestanding space appliance: no material part tabs (mesh has its own finish)
    if (state.presetId === 'space-appliance') {
        document.querySelectorAll('.part-tab-btn[data-part]').forEach(btn => {
            btn.style.display = 'none';
        });
        return;
    }

    // Floating shelf: body color only
    if (state.presetId === 'floating-shelf') {
        _applyPartTabLabels({
            materialBody: ['מדף', 'מדף'],
        });
        document.querySelectorAll('.part-tab-btn[data-part]').forEach(btn => {
            const part = btn.getAttribute('data-part');
            btn.style.display = (part === 'materialBody') ? '' : 'none';
        });
        w.activeColorPart = 'materialBody';
        if (state) state.activeColorPart = 'materialBody';
        document.querySelectorAll('.part-tab-btn').forEach(b => b.classList.remove('active'));
        document.querySelectorAll('.part-tab-btn[data-part="materialBody"]').forEach(b => b.classList.add('active'));
        document.querySelectorAll('.material-btn').forEach(b => b.classList.remove('active'));
        const currentMatFS = w.materialBody || 'white_matte';
        const matBtnFS = document.querySelector(`.material-btn[data-mat="${currentMatFS}"]`);
        if (matBtnFS) matBtnFS.classList.add('active');
        window._syncGlassTintPanel(w);
        return;
    }

    // Writing desk: only body (legs + surface) and drawers
    if (state.presetId === 'writing-desk' || state.presetId === 'corner-unit') {
        _applyPartTabLabels({
            materialBody: ['גוף', 'גוף'],
            materialExternal: ['מגירות', 'מגירות'],
        });
        document.querySelectorAll('.part-tab-btn[data-part]').forEach(btn => {
            const part = btn.getAttribute('data-part');
            btn.style.display = (part === 'materialBody' || part === 'materialExternal') ? '' : 'none';
        });
        const activePart = (w.activeColorPart === 'materialExternal') ? 'materialExternal' : 'materialBody';
        w.activeColorPart = activePart;
        document.querySelectorAll('.part-tab-btn').forEach(b => b.classList.remove('active'));
        document.querySelectorAll(`.part-tab-btn[data-part="${activePart}"]`).forEach(b => b.classList.add('active'));
        document.querySelectorAll('.material-btn').forEach(b => b.classList.remove('active'));
        const currentMat = w[activePart] || w.materialBody || 'white_matte';
        const matBtn = document.querySelector(`.material-btn[data-mat="${currentMat}"]`);
        if (matBtn) matBtn.classList.add('active');
        window._syncGlassTintPanel(w);
        return;
    }

    // Sliding wardrobe: door tabs in the colors row; hide unrelated part tabs
    if (state.presetId === 'sliding') {
        _applyPartTabLabels(_partTabDefaultLabels);
        if (typeof window._rebuildDoorPanelTabs === 'function') window._rebuildDoorPanelTabs();
        document.querySelectorAll('.part-tab-btn[data-part]').forEach(btn => {
            const part = btn.getAttribute('data-part');
            if (part && part.indexOf('slidingDoor_') === 0) {
                btn.style.display = '';
                return;
            }
            // Glass tint is chosen per door (שקופה / אנטי סאן) — no global זכוכית tab
            if (part === 'glassTint') {
                btn.style.display = 'none';
                return;
            }
            const keep = part === 'materialBody' || part === 'materialInternal' || part === 'materialBack';
            btn.style.display = keep ? '' : 'none';
        });
        const activePart = state.activeColorPart || w.activeColorPart || 'materialBody';
        const isDoorPart = typeof window._isSlidingDoorColorPart === 'function' && window._isSlidingDoorColorPart(activePart);
        const doorIdx = isDoorPart && typeof window._slidingDoorIndexFromPart === 'function'
            ? window._slidingDoorIndexFromPart(activePart) : -1;
        const sd = w.slidingDoor;
        const doorOk = isDoorPart && sd && doorIdx >= 0 && doorIdx < (sd.numDoors || 0);
        if ((!doorOk && isDoorPart) || (!isDoorPart && activePart !== 'materialBody' && activePart !== 'materialInternal' && activePart !== 'materialBack')) {
            state.activeColorPart = 'materialBody';
            document.querySelectorAll('.part-tab-btn').forEach(b => b.classList.remove('active'));
            document.querySelectorAll('.part-tab-btn[data-part="materialBody"]').forEach(b => b.classList.add('active'));
            document.body.classList.remove('color-tab-sd-nocolor');
        } else {
            state.activeColorPart = activePart;
            document.querySelectorAll('.part-tab-btn').forEach(b => b.classList.remove('active'));
            document.querySelectorAll(`.part-tab-btn[data-part="${activePart}"]`).forEach(b => b.classList.add('active'));
        }
        if (typeof window._syncSlidingDoorTypePanel === 'function') window._syncSlidingDoorTypePanel();
        window._syncGlassTintPanel(w);
        return;
    }

    _applyPartTabLabels(_partTabDefaultLabels);
    // The desk branch above hides these; restore them when returning to a cabinet in the same space
    document.querySelectorAll('.part-tab-btn[data-part="materialBody"], .part-tab-btn[data-part="materialInternal"], .part-tab-btn[data-part="materialBack"]')
        .forEach(btn => { btn.style.display = ''; });

    // _isUUEdit: true when editing upper unit inline
    const _isUUEdit = !!state._activeUpperUnit;
    const _aw = state.activeWing;

    // Check what features exist
    const hasDesk = (w.desk && w.desk.side !== 'none') ||
                    (w.columns && w.columns.some(c => c.type === 'desk')) ||
                    (w.corner && w.corner.side !== 'none' && w.corner.type === 'desk');
    const hasOpenCell = w.columns && w.columns.some(col => (col.type === 'desk' && col.deskHoneycomb) ||
        (col.compartments && col.compartments.some(comp => _compHasOpenCell(comp))));
    const hasDoors = w.hasDoors;
    const hasExternalDrawers = w.columns && w.columns.some(col =>
        col.compartments && col.compartments.some(comp =>
            comp && comp.type === 'external_drawers'));
    const hasFronts = hasDoors || hasExternalDrawers;

    const hasSideCabinet = !!(w.sideCabinet && w.sideCabinet.side !== 'none' && w.sideCabinet.side !== undefined);

    // Top panel color tab: show when any column has topPanel enabled
    const hasTopPanel = !!(w.columns && w.columns.some(col => col.topPanel));

    // Upper unit color tab: show when NOT editing the upper unit inline and an upper unit exists for current wing
    const hasUpperUnit = !_isUUEdit && !!state.wings['upperUnit_' + _aw];
    const hasGlass = _wingHasGlass(w);

    // Tab IDs: desktop and mobile
    const tabMap = {
        'tab-materialExternal':     hasFronts,
        'mob-tab-materialExternal': hasFronts,
        'tab-materialDesk':         hasDesk,
        'mob-tab-materialDesk':     hasDesk,
        'tab-materialOpenCell':     hasOpenCell,
        'mob-tab-materialOpenCell': hasOpenCell,
        'tab-materialSideCabinet':     hasSideCabinet,
        'mob-tab-materialSideCabinet': hasSideCabinet,
        'tab-materialTopPanel':     hasTopPanel,
        'mob-tab-materialTopPanel': hasTopPanel,
        'tab-materialUpperUnit':    hasUpperUnit,
        'tab-glassTint':            hasGlass,
        'mob-tab-glassTint':        hasGlass,
    };

    Object.entries(tabMap).forEach(([id, visible]) => {
        const el = document.getElementById(id);
        if (el) el.style.display = visible ? '' : 'none';
    });

    // If active tab is now hidden, switch to materialBody
    const activePart = w.activeColorPart || 'materialBody';
    const tabLookupPart = (activePart === 'materialDeskDrawer') ? 'materialDesk' : activePart;
    const activeTabEl = document.querySelector(`.part-tab-btn[data-part="${tabLookupPart}"]`);
    if (activeTabEl && activeTabEl.style.display === 'none') {
        w.activeColorPart = 'materialBody';
        document.querySelectorAll('.part-tab-btn').forEach(b => b.classList.remove('active'));
        document.querySelectorAll(`.part-tab-btn[data-part="materialBody"]`).forEach(b => b.classList.add('active'));
        document.querySelectorAll('.material-btn').forEach(b => b.classList.remove('active'));
        const fallbackMat = w.materialBody;
        const fallbackBtn = document.querySelector(`.material-btn[data-mat="${fallbackMat}"]`);
        if (fallbackBtn) fallbackBtn.classList.add('active');
    }
    window._syncGlassTintPanel(w);
    if (typeof window._syncCornerDeskColorPanel === 'function') window._syncCornerDeskColorPanel();
};

// ---- Apply material to upper unit (both body and external) ----
window.applyUpperUnitMaterial = function(matKey) {
    // Use _activeUpperUnit if set, otherwise fall back to activeWing
    const uuKey = state._activeUpperUnit || ('upperUnit_' + state.activeWing);
    const uuWing = state.wings[uuKey];
    if (!uuWing) return;
    uuWing.materialBody = matKey;
    uuWing.materialExternal = matKey;
    uuWing.materialInternal = matKey;
    uuWing.materialBack = matKey;
    buildCabinet(); calculatePrice(); saveHistoryState();
};

// ==========================================
// History (per displayed cabinet)
// ==========================================
const MAX_HISTORY = 50;

// Stable per-cabinet ids (rawState.cartUid) let history steps survive index shifts and reloads
window._newCartUid = function() {
    return 'c' + Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
};

window._normalizeCartUids = function() {
    const seen = {};
    (state.orderCart || []).forEach(function(it) {
        if (!it) return;
        if (!it.rawState) it.rawState = {};
        let uid = it.rawState.cartUid;
        if (!uid || seen[uid]) uid = it.rawState.cartUid = window._newCartUid();
        seen[uid] = true;
    });
};

window._cartUidAt = function(index) {
    const it = state.orderCart && state.orderCart[index];
    return (it && it.rawState && it.rawState.cartUid) || null;
};

window._cartIndexOfUid = function(uid) {
    if (!uid) return -1;
    return (state.orderCart || []).findIndex(function(it) {
        return it && it.rawState && it.rawState.cartUid === uid;
    });
};

/** cartUid of the cabinet currently in the editor (or null before first cart item). */
window._historyUidNow = function() {
    window._normalizeCartUids();
    return window._cartUidAt(state.editingCartIndex) || null;
};

function _ensureHistoryBags() {
    if (!state._historyByUid || typeof state._historyByUid !== 'object') state._historyByUid = {};
}

/** Write the live stack into the bag for the cabinet it belongs to. */
function _packActiveHistoryBag() {
    _ensureHistoryBags();
    const uid = state._historyActiveUid;
    if (!uid) return;
    state._historyByUid[uid] = {
        history: state.history || [],
        historyIndex: (typeof state.historyIndex === 'number') ? state.historyIndex : -1
    };
}

function _seedHistoryBag(uid, label) {
    const snap = _makeHistorySnapshot();
    snap.cartUid = uid || snap.cartUid;
    snap._historyLabel = label || 'מצב התחלתי';
    state.history = [snap];
    state.historyIndex = 0;
    state._historyActiveUid = uid || snap.cartUid || state._historyActiveUid;
    _packActiveHistoryBag();
    updateUndoRedoUI();
}

/**
 * Activate the undo stack for `uid` (the cabinet on screen).
 * Call when switching cabinets — not on every edit.
 */
window._switchHistoryToCabinet = function(uid) {
    if (!uid) {
        _packActiveHistoryBag();
        state._historyActiveUid = null;
        state.history = [];
        state.historyIndex = -1;
        updateUndoRedoUI();
        return;
    }
    _ensureHistoryBags();
    if (state._historyActiveUid && state._historyActiveUid !== uid) {
        _packActiveHistoryBag();
    } else if (state._historyActiveUid === uid) {
        updateUndoRedoUI();
        if (document.getElementById('history-panel') &&
            document.getElementById('history-panel').classList.contains('open')) {
            _updateHistoryPanelUI();
        }
        return;
    }
    const bag = state._historyByUid[uid];
    state._historyActiveUid = uid;
    if (bag && Array.isArray(bag.history) && bag.history.length) {
        state.history = bag.history;
        state.historyIndex = Math.min(
            Math.max(Number(bag.historyIndex) || 0, 0),
            state.history.length - 1
        );
        updateUndoRedoUI();
    } else {
        _seedHistoryBag(uid);
    }
    if (document.getElementById('history-panel') &&
        document.getElementById('history-panel').classList.contains('open')) {
        _updateHistoryPanelUI();
    }
};

/** Drop every per-cabinet stack (new project / replace-all cart). */
window._resetHistoryBags = function() {
    state._historyByUid = {};
    state._historyActiveUid = null;
    state.history = [];
    state.historyIndex = -1;
    updateUndoRedoUI();
};

/** Content types that hold a drawer count (comp.count / zonesDrawerCount). */
function _isDrawerType(t) {
    return t === 'internal_drawers' || t === 'external_drawers' || t === 'shoe_drawers';
}
window._isDrawerType = _isDrawerType;

const _COMP_TYPE_LABELS = {
    empty: 'ריק',
    hanging: 'תלייה',
    internal_drawers: 'מגירות פנימיות',
    external_drawers: 'מגירות חיצוניות',
    shoe_drawers: 'מגירות נעליים',
    open_cell: 'תא פתוח',
    side_open_cell: 'תא פתוח צד',
    honeycomb: 'כוורת',
    partition: 'מחיצה',
    flap: 'דלת קיפ',
    sliding: 'דלת הזזה',
    door: 'דלת'
};

function _historyWingSnap(snap, wingKey) {
    if (!snap || !snap.wings) return null;
    return snap.wings[wingKey || snap.activeWing || 'center'] || snap.wings.center || null;
}

function _computeHistoryLabel(prevSnap, nextSnap) {
    if (!prevSnap) return 'מצב התחלתי';

    const pw = _historyWingSnap(prevSnap, 'center');
    const nw = _historyWingSnap(nextSnap, 'center');

    if (pw && nw) {
        if (Math.round(pw.width || 0) !== Math.round(nw.width || 0)) {
            return 'שינוי רוחב ל-' + Math.round(nw.width) + ' ס"מ';
        }
        if (Math.round(pw.globalHeight || 0) !== Math.round(nw.globalHeight || 0)) {
            return 'שינוי גובה ל-' + Math.round(nw.globalHeight) + ' ס"מ';
        }
        if (Math.round(pw.depth || 0) !== Math.round(nw.depth || 0)) {
            return 'שינוי עומק ל-' + Math.round(nw.depth) + ' ס"מ';
        }
        if ((pw.columns || []).length !== (nw.columns || []).length) {
            return 'שינוי ל-' + (nw.columns || []).length + ' עמודות';
        }
        if (pw.hasDoors !== nw.hasDoors) return nw.hasDoors ? 'הצגת דלתות' : 'הסתרת דלתות';
        if (pw.handleStyle !== nw.handleStyle || (pw.handleVariant || 'pipe_silver') !== (nw.handleVariant || 'pipe_silver') || (pw.ridingColor || 'black') !== (nw.ridingColor || 'black')) return 'שינוי סגנון ידית';
        if (pw.boardMaterial !== nw.boardMaterial) return 'שינוי חומר לוח';
        if (pw.materialBody !== nw.materialBody || pw.materialExternal !== nw.materialExternal) return 'שינוי חומר';
        if (JSON.stringify(pw.desk || {}) !== JSON.stringify(nw.desk || {})) return 'שינוי שולחן';
        if (JSON.stringify(pw.corner || {}) !== JSON.stringify(nw.corner || {})) return 'שינוי יחידה פינתית';
        if (JSON.stringify(pw.sideCabinet || {}) !== JSON.stringify(nw.sideCabinet || {})) return 'שינוי ארון צד';

        for (let ci = 0; ci < (nw.columns || []).length; ci++) {
            const pc = (pw.columns || [])[ci];
            const nc = nw.columns[ci];
            if (!pc || !nc) continue;
            if (pc.type !== nc.type) {
                if (nc.type === 'desk') return 'הוספת שולחן פנימי';
                return 'שינוי עמודה';
            }
            if (!!pc.deskMirror !== !!nc.deskMirror) return nc.deskMirror ? 'הוספת מראה מעל שולחן' : 'הסרת מראה מעל שולחן';
            if (!!pc.deskHoneycomb !== !!nc.deskHoneycomb) return nc.deskHoneycomb ? 'הוספת כוורת מעל שולחן' : 'הסרת כוורת מעל שולחן';
            if (!!pc.deskLeds !== !!nc.deskLeds) return nc.deskLeds ? 'הוספת לדים מעל שולחן' : 'הסרת לדים מעל שולחן';
            const ps = (pc.shelvesY || []).length;
            const ns = (nc.shelvesY || []).length;
            if (ps !== ns) return ns > ps ? 'הוספת מדף' : 'הסרת מדף';
            if (JSON.stringify(pc.shelfShoe || []) !== JSON.stringify(nc.shelfShoe || [])) {
                return 'שינוי מדף נעליים';
            }
            for (let ri = 0; ri < (nc.compartments || []).length; ri++) {
                const pComp = (pc.compartments || [])[ri];
                const nComp = (nc.compartments || [])[ri];
                if (pComp && nComp && pComp.type !== nComp.type) {
                    return 'שינוי תא: ' + (_COMP_TYPE_LABELS[nComp.type] || nComp.type);
                }
            }
        }
    }

    if (prevSnap.presetId !== nextSnap.presetId) return 'שינוי פריסה';
    if (prevSnap.activeWing !== nextSnap.activeWing) return 'שינוי כנף פעילה';
    if (JSON.stringify(prevSnap.partColors || {}) !== JSON.stringify(nextSnap.partColors || {})) return 'שינוי צבע';
    if (!prevSnap.wings.left && nextSnap.wings.left) return 'הוספת כנף שמאל';
    if (prevSnap.wings.left && !nextSnap.wings.left) return 'הסרת כנף שמאל';
    if (!prevSnap.wings.right && nextSnap.wings.right) return 'הוספת כנף ימין';
    if (prevSnap.wings.right && !nextSnap.wings.right) return 'הסרת כנף ימין';

    return 'עריכה';
}

function _makeHistorySnapshot() {
    window._normalizeCartUids();
    return JSON.parse(JSON.stringify({
        cartUid: window._cartUidAt(state.editingCartIndex),
        activeWing: state.activeWing,
        presetId: state.presetId,
        wings: state.wings,
        partColors: state.partColors || {},
        // Keep upper-unit inline edit across undo/redo — clearing it broke cell overlays
        _activeUpperUnit: state._activeUpperUnit || null,
        _activeUpperUnitParent: state._activeUpperUnitParent || null
    }));
}

function saveHistoryState(optionalLabel) {
    if (state.isRestoring) return;
    const uid = window._historyUidNow();
    if (uid && state._historyActiveUid !== uid) {
        // Editor moved to another cabinet without a switch hook — bind the stack first
        window._switchHistoryToCabinet(uid);
    } else if (uid && !state._historyActiveUid) {
        state._historyActiveUid = uid;
    }
    if (!Array.isArray(state.history)) state.history = [];
    if (state.historyIndex < state.history.length - 1) {
        state.history = state.history.slice(0, state.historyIndex + 1);
    }

    const prevSnap = state.historyIndex >= 0 ? state.history[state.historyIndex] : null;
    const snapshot = _makeHistorySnapshot();
    if (uid) snapshot.cartUid = uid;
    snapshot._historyLabel = optionalLabel || _computeHistoryLabel(prevSnap, snapshot);
    
    state.history.push(snapshot);
    if (state.history.length > MAX_HISTORY) {
        state.history.shift();
        if (state.historyIndex > 0) state.historyIndex--;
    }
    state.historyIndex = state.history.length - 1;
    _packActiveHistoryBag();
    updateUndoRedoUI();
}

window.saveHistoryState = saveHistoryState;

function _updateHistoryPanelUI() {
    const list = document.getElementById('history-list');
    const countEl = document.getElementById('history-panel-count');
    if (!list) return;

    list.innerHTML = '';
    if (!state.history.length) {
        list.innerHTML = '<div class="history-empty">אין פעולות עדיין</div>';
        if (countEl) countEl.textContent = '';
        return;
    }

    if (countEl) {
        countEl.textContent = (state.historyIndex + 1) + ' / ' + state.history.length;
    }

    state.history.forEach(function(snap, i) {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'history-item' +
            (i === state.historyIndex ? ' active' : '') +
            (i > state.historyIndex ? ' future' : '');
        btn.textContent = snap._historyLabel || ('פעולה ' + (i + 1));
        btn.title = snap._historyLabel || '';
        btn.onclick = function(ev) {
            ev.stopPropagation();
            window.jumpToHistory(i);
        };
        list.appendChild(btn);
    });

    const activeEl = list.querySelector('.history-item.active');
    if (activeEl) activeEl.scrollIntoView({ block: 'nearest' });
}

function _positionHistoryPanel(anchorEl) {
    const panel = document.getElementById('history-panel');
    if (!panel || !anchorEl) return;
    const r = anchorEl.getBoundingClientRect();
    const panelW = Math.min(340, Math.max(280, window.innerWidth - 16));
    // Prefer aligning to the button's right edge (RTL toolbar sits on the right)
    let left = r.right - panelW;
    left = Math.max(8, Math.min(left, window.innerWidth - panelW - 8));
    panel.style.top = (r.bottom + 8) + 'px';
    panel.style.left = left + 'px';
    panel.style.width = panelW + 'px';
}

function _historyOutsideClick(e) {
    const panel = document.getElementById('history-panel');
    if (!panel || !panel.classList.contains('open')) return;
    const anchors = ['btn-history', 'mbtn-history', 'mbtn-history2'];
    if (anchors.some(function(id) {
        const el = document.getElementById(id);
        return el && (el === e.target || el.contains(e.target));
    })) return;
    if (!panel.contains(e.target)) window.closeHistoryPanel();
}

window.toggleHistoryPanel = function(ev) {
    if (ev && ev.stopPropagation) ev.stopPropagation();
    const panel = document.getElementById('history-panel');
    if (!panel) return;

    if (panel.classList.contains('open')) {
        window.closeHistoryPanel();
        return;
    }

    _updateHistoryPanelUI();
    const anchor = document.getElementById('btn-history') ||
        document.getElementById('mbtn-history2') ||
        document.getElementById('mbtn-history');
    _positionHistoryPanel(anchor);
    panel.classList.add('open');

    ['btn-history', 'mbtn-history', 'mbtn-history2'].forEach(function(id) {
        const el = document.getElementById(id);
        if (el) el.classList.add('active');
    });

    setTimeout(function() {
        document.addEventListener('click', _historyOutsideClick, true);
    }, 0);
};

window.closeHistoryPanel = function() {
    const panel = document.getElementById('history-panel');
    if (panel) panel.classList.remove('open');
    document.removeEventListener('click', _historyOutsideClick, true);
    ['btn-history', 'mbtn-history', 'mbtn-history2'].forEach(function(id) {
        const el = document.getElementById(id);
        if (el) el.classList.remove('active');
    });
};

window.jumpToHistory = function(index) {
    if (index < 0 || index >= state.history.length) return;
    if (index === state.historyIndex) {
        window.closeHistoryPanel();
        return;
    }
    state.historyIndex = index;
    restoreHistoryState();
    window.closeHistoryPanel();
};

// No-op: localStorage autosave is disabled. Projects are saved to Supabase only.
window._restoreFromLocalStorage = function() { return false; };

// Clean up any old autosave keys left in localStorage from previous versions
try {
    Object.keys(localStorage).forEach(function(k) {
        if (k === 'cabinet_autosave' || k.startsWith('cabinet_autosave_')) {
            localStorage.removeItem(k);
        }
    });
} catch(e) {}

function _cartOpOf(snap) {
    return (snap && snap._cartOp) || null;
}

// ---- Persisted history: saved per project in public.project_history ----
const _CART_OP_LIVE_FIELDS = ['item', 'items', 'original', 'placeholder'];

function _sanitizeHistorySnaps(list) {
    return (list || []).map(function(snap) {
        if (!snap || !snap._cartOp) return snap;
        const op = Object.assign({}, snap._cartOp);
        _CART_OP_LIVE_FIELDS.forEach(function(f) { delete op[f]; });
        return Object.assign({}, snap, { _cartOp: op });
    });
}

function _serializeHistory() {
    _packActiveHistoryBag();
    _ensureHistoryBags();
    const bags = {};
    Object.keys(state._historyByUid).forEach(function(uid) {
        const bag = state._historyByUid[uid];
        if (!bag || !Array.isArray(bag.history) || !bag.history.length) return;
        bags[uid] = {
            history: _sanitizeHistorySnaps(bag.history),
            historyIndex: (typeof bag.historyIndex === 'number') ? bag.historyIndex : bag.history.length - 1
        };
    });
    return JSON.stringify({
        v: 2,
        activeUid: state._historyActiveUid || null,
        bags: bags
    });
}

/** Split a legacy single-stack payload into per-cabinet bags. */
function _migrateHistoryPayloadV1(payload) {
    const bags = {};
    let activeUid = null;
    (payload.history || []).forEach(function(snap, i) {
        const uid = (snap && snap.cartUid) || '_unknown';
        if (!bags[uid]) bags[uid] = { history: [], historyIndex: -1 };
        bags[uid].history.push(snap);
        if (i === payload.index) {
            activeUid = uid;
            bags[uid].historyIndex = bags[uid].history.length - 1;
        }
    });
    Object.keys(bags).forEach(function(uid) {
        if (bags[uid].historyIndex < 0) {
            bags[uid].historyIndex = bags[uid].history.length - 1;
        }
        if (bags[uid].history.length > MAX_HISTORY) {
            const drop = bags[uid].history.length - MAX_HISTORY;
            bags[uid].history = bags[uid].history.slice(drop);
            bags[uid].historyIndex = Math.max(0, bags[uid].historyIndex - drop);
        }
    });
    return { v: 2, activeUid: activeUid, bags: bags };
}

async function _gzipBase64(text) {
    if (typeof CompressionStream === 'undefined') return 'json:' + text;
    const stream = new Blob([text]).stream().pipeThrough(new CompressionStream('gzip'));
    const bytes = new Uint8Array(await new Response(stream).arrayBuffer());
    let bin = '';
    for (let i = 0; i < bytes.length; i += 0x8000) {
        bin += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
    }
    return 'gz:' + btoa(bin);
}

async function _decodeHistoryPayload(encoded) {
    if (!encoded) return null;
    if (encoded.indexOf('json:') === 0) return JSON.parse(encoded.slice(5));
    if (encoded.indexOf('gz:') !== 0 || typeof DecompressionStream === 'undefined') return null;
    const bin = atob(encoded.slice(3));
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'));
    return JSON.parse(await new Response(stream).text());
}

let _lastPersistedHistory = null;
let _lastPersistAt = 0;

/** Uploads the undo history if it changed. Without `force`, uploads at most every 30s. */
window._persistUndoHistory = async function(projectId, opts) {
    opts = opts || {};
    _packActiveHistoryBag();
    const hasBags = state._historyByUid && Object.keys(state._historyByUid).some(function(uid) {
        const b = state._historyByUid[uid];
        return b && Array.isArray(b.history) && b.history.length;
    });
    if (!projectId || (!state.history.length && !hasBags) || typeof Projects === 'undefined' || !Projects.saveHistory) return;
    if (!opts.force && Date.now() - _lastPersistAt < 30000) return;
    let text;
    try { text = _serializeHistory(); } catch (e) { console.warn('[History] serialize failed:', e); return; }
    if (text === _lastPersistedHistory) return;
    _lastPersistAt = Date.now();
    try {
        const res = await Projects.saveHistory(projectId, await _gzipBase64(text));
        if (res && res.error) console.warn('[History] save failed:', res.error);
        else _lastPersistedHistory = text;
    } catch (e) {
        console.warn('[History] save failed:', e);
    }
};

function _sameHistoryState(a, b) {
    if (!a || !b) return false;
    return JSON.stringify([a.cartUid || null, a.presetId, a.activeWing, a.wings]) ===
        JSON.stringify([b.cartUid || null, b.presetId, b.activeWing, b.wings]);
}

/** Replaces the in-memory history with the project's saved one. Returns true if one was loaded. */
window._loadPersistedUndoHistory = async function(projectId) {
    if (!projectId || typeof Projects === 'undefined' || !Projects.loadHistory) return false;
    let payload = null;
    try {
        payload = await _decodeHistoryPayload(await Projects.loadHistory(projectId));
    } catch (e) {
        console.warn('[History] load failed:', e);
        return false;
    }
    if (!payload) return false;

    let bagsPayload = null;
    if (payload.v >= 2 && payload.bags && typeof payload.bags === 'object') {
        bagsPayload = payload;
    } else if (Array.isArray(payload.history) && payload.history.length) {
        bagsPayload = _migrateHistoryPayloadV1(payload);
    } else {
        return false;
    }

    _ensureHistoryBags();
    state._historyByUid = {};
    Object.keys(bagsPayload.bags).forEach(function(uid) {
        const bag = bagsPayload.bags[uid];
        if (!bag || !Array.isArray(bag.history) || !bag.history.length) return;
        let history = bag.history;
        let index = Math.min(Math.max(Number(bag.historyIndex) || 0, 0), history.length - 1);
        if (history.length > MAX_HISTORY) {
            const drop = history.length - MAX_HISTORY;
            history = history.slice(drop);
            index = Math.max(0, index - drop);
        }
        state._historyByUid[uid] = { history: history, historyIndex: index };
    });
    if (!Object.keys(state._historyByUid).length) return false;

    const liveUid = window._historyUidNow() || bagsPayload.activeUid || Object.keys(state._historyByUid)[0];
    state._historyActiveUid = null;
    window._switchHistoryToCabinet(liveUid);
    _lastPersistedHistory = _serializeHistory();

    const curIdx = state.historyIndex;
    const current = _makeHistorySnapshot();
    if (state.history[curIdx] && _sameHistoryState(state.history[curIdx], current)) {
        updateUndoRedoUI();
    } else {
        // Project changed after the history was last stored — record the loaded state as a new step
        saveHistoryState('טעינת פרויקט');
    }
    return true;
};

window.undo = function() {
    if (state.historyIndex <= 0) return;
    const op = _cartOpOf(state.history[state.historyIndex]);
    state.historyIndex--;
    if (op && typeof window._undoCartOp === 'function') {
        window._undoCartOp(op);
        updateUndoRedoUI();
        return;
    }
    restoreHistoryState();
};

window.redo = function() {
    if (state.historyIndex >= state.history.length - 1) return;
    state.historyIndex++;
    const op = _cartOpOf(state.history[state.historyIndex]);
    if (op && typeof window._redoCartOp === 'function') {
        window._redoCartOp(op);
        updateUndoRedoUI();
        return;
    }
    restoreHistoryState();
};

window.resetCurrentCabinet = function() {
    if(!confirm('האם לאפס את הארון הנוכחי? כל המידות והחלוקות הפנימיות יימחקו.')) return;
    
    const w = getWing();
    w.cabinetModel = 'c9';
    w.placement = 'wall';
    w.width = 160; w.globalHeight = 240; w.depth = 54;
    w.plinthHeight = 8.75; w.hasDoors = true; w.handleType = ''; w.handleStyle = 'none'; w.handleVariant = 'pipe_silver'; w.ridingColor = 'black'; w.hingeTypeId = w.hingeTypeId || 'std'; w.cabinetName = ''; w.cabinetModelLabel = ''; w.cabinetNotes = '';
    w.boardMaterial = 'melamine'; w.materialBody = 'white_matte'; w.materialInternal = 'white_matte';
    w.materialExternal = 'white_matte'; w.materialDesk = 'white_matte'; w.materialDeskDrawer = 'white_matte'; w.materialOpenCell = 'white_matte'; w.materialBack = 'white_matte';
    w.materialBackByType = { mezuzah: null, back8: null, back17: null, stretcher: null };
    w.materialSideCabinet = 'white_matte';
    w.desk = { side: 'none', width: 100, height: 80, hasDrawers: true, drawerHeight: 12, drawerCount: null, mergeDrawers: false };
    w.corner = { side: 'none', width: 60, height: 90, depth: 54, type: 'shelves', shelves: 3, drawerCount: 4 };
    w.sideCabinet = null;
    w.manualPrice = null;
    
    distributeColumns(2);
    syncSidebarToWing();

    // Reset corner unit UI — sync icon buttons to 'none'
    document.querySelectorAll('.corner-side-btn').forEach(b => {
        const isActive = b.dataset.side === 'none';
        b.classList.toggle('active', isActive);
        b.style.background = isActive ? 'var(--accent)' : 'var(--bg-light)';
        b.style.color = isActive ? 'white' : 'var(--text-dark)';
        b.style.borderColor = isActive ? 'var(--accent)' : 'var(--border)';
    });
    const cuSideEl2 = document.getElementById('inp-corner-side');
    if (cuSideEl2) cuSideEl2.value = 'none';
    const cuControls2 = document.getElementById('corner-controls');
    if (cuControls2) cuControls2.style.display = 'none';

    // Reset side unit UI
    const suTypeEl = document.getElementById('inp-side-unit-type');
    if (suTypeEl) suTypeEl.value = 'none';
    const deskSec = document.getElementById('desk-section');
    if (deskSec) deskSec.style.display = 'none';
    const scSec = document.getElementById('side-cabinet-section');
    if (scSec) scSec.style.display = 'none';

    // Reset room wall position
    state.roomWall   = 'center';
    window._roomWall = 'center';
    if (typeof window._updateRoomWallUI === 'function') window._updateRoomWallUI();

    buildCabinet(); updateCameraView(); calculatePrice(); saveHistoryState();
};

function restoreHistoryState() {
    state.isRestoring = true;
    const snapshot = JSON.parse(JSON.stringify(state.history[state.historyIndex]));

    // History is per displayed cabinet — never jump to another cart item from undo/redo
    const liveUid = window._cartUidAt(state.editingCartIndex);
    if (snapshot.cartUid && liveUid && snapshot.cartUid !== liveUid) {
        updateUndoRedoUI();
        setTimeout(function() { state.isRestoring = false; }, 50);
        if (typeof _showToast === 'function') {
            _showToast('שלב ההיסטוריה שייך לארון אחר — עבור אליו כדי לבטל שם', 2800);
        }
        return;
    }
    
    // Always exit wing edit mode when restoring history (prevents stale wingEditMode)
    state.wingEditMode = false;
    state.wingEditSnapshot = null;

    // Remember UU edit before restore — legacy snapshots omit these fields
    const _prevUU = state._activeUpperUnit;
    const _prevUUParent = state._activeUpperUnitParent;

    // Restore wings (including upperUnit_* / gLeg_* extras)
    Object.keys(state.wings).forEach(function(k) {
        if (k !== 'center' && k !== 'left' && k !== 'right' && !snapshot.wings[k]) {
            delete state.wings[k];
        }
    });
    state.wings.center = snapshot.wings.center;
    state.wings.left = snapshot.wings.left;
    state.wings.right = snapshot.wings.right;
    Object.keys(snapshot.wings).forEach(function(k) {
        if (k === 'center' || k === 'left' || k === 'right') return;
        if (snapshot.wings[k]) state.wings[k] = snapshot.wings[k];
    });
    state.activeWing = snapshot.activeWing || 'center';
    // Restore presetId (needed for sliding wardrobe)
    if (snapshot.presetId) state.presetId = snapshot.presetId;
    // Restore per-part color overrides
    state.partColors = snapshot.partColors ? JSON.parse(JSON.stringify(snapshot.partColors)) : {};

    // Restore (or keep) inline upper-unit edit — UNDO used to always clear this and
    // leave cell overlays pointing at the wrong wing / unpositioned in 3D.
    let _restoreUU = snapshot._activeUpperUnit || null;
    let _restoreUUParent = snapshot._activeUpperUnitParent || null;
    if (!_restoreUU && _prevUU && state.wings[_prevUU]) {
        _restoreUU = _prevUU;
        _restoreUUParent = _prevUUParent || String(_prevUU).replace(/^upperUnit_/, '') || 'center';
    }
    if (_restoreUU && state.wings[_restoreUU]) {
        state._activeUpperUnit = _restoreUU;
        state._activeUpperUnitParent = _restoreUUParent
            || String(_restoreUU).replace(/^upperUnit_/, '')
            || 'center';
        const _uuBanner4 = document.getElementById('upper-unit-edit-banner');
        if (_uuBanner4) _uuBanner4.style.display = 'flex';
    } else {
        state._activeUpperUnit = null;
        state._activeUpperUnitParent = null;
        const _uuBanner4 = document.getElementById('upper-unit-edit-banner');
        if (_uuBanner4) _uuBanner4.style.display = 'none';
    }

    // Reset viewMode based on preset type (prevents stale 3d view when undoing to a linear cabinet)
    const _snapPreset = state.presetId || 'linear';
    const _snapIsLinear = (_snapPreset === 'linear' || _snapPreset === 'sliding');
    state.viewMode = _snapIsLinear ? 'front' : '3d';
    window._orbitFree = false;
    window._forceCameraAnim = true;
    window._corner3dCamPositioned = false;
    window._frontCamPositioned = false;
    window._wingEditCamInit = false;
    // Sync view button highlights (front = edit UI; kitchen stays in 3d camera)
    document.querySelectorAll('.view-btn').forEach(b => b.classList.remove('active'));
    const _snapViewBtn = document.getElementById('btn-front-view');
    if (_snapViewBtn) _snapViewBtn.classList.add('active');
    const _snapResetBtn = document.getElementById('btn-reset-view');
    if (_snapResetBtn) _snapResetBtn.style.display = 'none';

    // Show/hide wing tabs
    ['left','right'].forEach(side => {
        if (state.wings[side]) _showWingTab(side); else _hideWingTab(side);
    });
    // Show/hide upper unit tab
    // wing-tab-upperUnit is kept hidden — upper unit editing is inline via btn-edit-upper-unit
    const _uuTab = document.getElementById('wing-tab-upperUnit');
    if (_uuTab) _uuTab.style.display = 'none';
    // Update active tab highlight
    document.querySelectorAll('.wing-tab-btn').forEach(b => {
        b.classList.toggle('active', b.dataset.wing === state.activeWing);
    });

    syncSidebarToWing();
    // Restore preset UI (button highlights, section visibility, position menu)
    if (typeof window._restorePresetUI === 'function') window._restorePresetUI();
    // Hover was wiped — force handle rebuild even if the mouse never moved after Undo
    state.hoveredColIndex = -1;
    buildCabinet(); updateCameraView(); calculatePrice();
    if (state._activeUpperUnit || state.presetId === 'kitchen') {
        if (typeof _setCanvasHoverLayersVisible === 'function') _setCanvasHoverLayersVisible(true);
        if (typeof updateOverlaysPosition === 'function') updateOverlaysPosition();
        if (typeof updateDragHandlesPosition === 'function') updateDragHandlesPosition();
    }
    // Re-hit-test under the cursor so roof/floor/shelf handles come back immediately
    if (typeof window._replayCanvasPointerMove === 'function') {
        requestAnimationFrame(function() {
            window._replayCanvasPointerMove();
            if (typeof updateDragHandlesPosition === 'function') updateDragHandlesPosition();
        });
    }
    updateUndoRedoUI();
    setTimeout(() => state.isRestoring = false, 50);
}

// ---- Side Cabinet (ארון צד הפוך) ----
function _paintDeskFloatBtn(btn, on) {
    if (!btn) return;
    btn.classList.toggle('active', !!on);
    btn.style.background = on ? 'var(--accent)' : 'var(--bg-light)';
    btn.style.color = on ? 'white' : 'var(--text-dark)';
    btn.style.borderColor = on ? 'var(--accent)' : 'var(--border)';
}

window._syncSideDeskFloatUI = function(w) {
    if (!w && typeof getWing === 'function') w = getWing();
    const on = !!(w && w.desk && w.desk.floating);
    document.querySelectorAll('.side-desk-float-btn').forEach(function(btn) {
        _paintDeskFloatBtn(btn, on);
    });
};

window._setSideDeskFloating = function(on) {
    const w = getWing();
    if (!w) return;
    if (!w.desk) w.desk = { side: 'right', width: 100, height: 80, hasDrawers: true, drawerHeight: 12, drawerCount: null, mergeDrawers: false, floating: false };
    w.desk.floating = !!on;
    window._syncSideDeskFloatUI(w);
    buildCabinet(); calculatePrice(); saveHistoryState();
};

window.updateSideUnitType = function(type) {
    const w = getWing();
    if (!w) return;

    if (type === 'none') {
        // Disable both desk and side cabinet
        w.desk.side = 'none';
        w.sideCabinet = null;
    } else if (type === 'desk') {
        // Enable desk, disable side cabinet
        w.sideCabinet = null;
        if (!w.desk) w.desk = { side: 'none', width: 100, height: 80, hasDrawers: true, drawerHeight: 12, drawerCount: null, mergeDrawers: false, floating: false };
        // Default desk side to right if currently none
        if (w.desk.side === 'none') w.desk.side = 'right';
    } else if (type === 'side_cabinet') {
        // Enable side cabinet, disable desk
        w.desk.side = 'none';
        if (!w.sideCabinet) {
            w.sideCabinet = _createSideCabinetData(w);
            w.sideCabinet.side = 'right'; // default side
        }
        _syncSideCabinetDoorMaterial(w);
    }

    // Update side-unit-btn highlights
    document.querySelectorAll('.side-unit-btn').forEach(b => {
        b.classList.toggle('active', b.dataset.type === type);
    });

    // Update UI visibility
    const deskSection = document.getElementById('desk-section');
    const scSection = document.getElementById('side-cabinet-section');
    if (deskSection) deskSection.style.display = (type === 'desk') ? 'block' : 'none';
    if (scSection) scSection.style.display = (type === 'side_cabinet') ? 'block' : 'none';

    // Sync desk side selector if desk
    if (type === 'desk') {
        const deskSideEl = document.getElementById('inp-desk-side');
        if (deskSideEl) deskSideEl.value = w.desk.side;
        const deskControls = document.getElementById('desk-controls');
        if (deskControls) deskControls.style.display = 'block';
        window._syncSideDeskFloatUI(w);
        if (typeof window._sbRailSelect === 'function') window._sbRailSelect('desk');
    }

    // Sync side cabinet UI if side_cabinet
    if (type === 'side_cabinet' && w.sideCabinet) {
        _syncSideCabinetUI(w.sideCabinet);
    }

    _updateMaterialTabVisibility(w);
    buildCabinet(); updateCameraView(); calculatePrice(); saveHistoryState();
};

function _syncSideCabinetDoorMaterial(mainWing) {
    if (!mainWing || !mainWing.sideCabinet || mainWing.sideCabinet.side === 'none') return;
    mainWing.sideCabinet.materialExternal = mainWing.materialExternal || 'white_matte';
}
window._syncSideCabinetDoorMaterial = _syncSideCabinetDoorMaterial;

function _syncSideCabinetUI(sc) {
    const setVal = (id, v) => { const el = document.getElementById(id); if (el) el.value = v; };
    // Sync per-side width sliders
    const wR = sc.widthRight || sc.width || 40;
    const wL = sc.widthLeft  || sc.width || 40;
    setVal('inp-sc-width-right',     wR);
    setVal('inp-num-sc-width-right', wR);
    setVal('inp-sc-width-left',      wL);
    setVal('inp-num-sc-width-left',  wL);
    // Show/hide per-side slider rows based on which sides are active
    const scSide = sc.side || 'right';
    const hasRight = (scSide === 'right' || scSide === 'both');
    const hasLeft  = (scSide === 'left'  || scSide === 'both');
    const rowR = document.getElementById('sc-width-row-right');
    const rowL = document.getElementById('sc-width-row-left');
    if (rowR) rowR.style.display = hasRight ? '' : 'none';
    if (rowL) rowL.style.display = hasLeft  ? '' : 'none';
    // Update side checkboxes (desktop + mobile)
    ['sc-chk-right', 'mobile-sc-chk-right'].forEach(id => {
        const el = document.getElementById(id); if (el) el.checked = hasRight;
    });
    ['sc-chk-left', 'mobile-sc-chk-left'].forEach(id => {
        const el = document.getElementById(id); if (el) el.checked = hasLeft;
    });
    // Sync the new button-style UI (desktop)
    if (typeof window._syncSCsideBtns === 'function') window._syncSCsideBtns();
}

window.updateSideCabinet = function(field, value) {
    const w = getWing();
    if (!w) return;
    if (!w.sideCabinet) {
        w.sideCabinet = _createSideCabinetData(w);
    }
    const sc = w.sideCabinet;

    if (field === 'sideRight') {
        // Toggle right side on/off
        const hasLeft = (sc.side === 'left' || sc.side === 'both');
        if (value) {
            sc.side = hasLeft ? 'both' : 'right';
            // Ensure widthRight is explicitly set (don't rely on sc.width fallback)
            if (!sc.widthRight) sc.widthRight = sc.width || 40;
            // Ensure widthLeft is also explicit so right-side changes don't affect it
            if (!sc.widthLeft) sc.widthLeft = sc.width || 40;
        } else {
            sc.side = hasLeft ? 'left' : 'none';
        }
        _syncSideCabinetUI(sc);
    } else if (field === 'sideLeft') {
        // Toggle left side on/off
        const hasRight = (sc.side === 'right' || sc.side === 'both');
        if (value) {
            sc.side = hasRight ? 'both' : 'left';
            // Ensure widthLeft is explicitly set (don't rely on sc.width fallback)
            if (!sc.widthLeft) sc.widthLeft = sc.width || 40;
            // Ensure widthRight is also explicit so left-side changes don't affect it
            if (!sc.widthRight) sc.widthRight = sc.width || 40;
        } else {
            sc.side = hasRight ? 'right' : 'none';
        }
        _syncSideCabinetUI(sc);
    } else if (field === 'widthRight') {
        const newW = Math.max(20, Math.min(80, parseInt(value) || 40));
        sc.widthRight = newW;
        // Do NOT sync sc.width here — that would affect the left side via fallback
        // Ensure widthLeft is explicitly set so it doesn't fall back to sc.width
        if (!sc.widthLeft) sc.widthLeft = sc.width || 40;
        const el  = document.getElementById('inp-sc-width-right');
        const num = document.getElementById('inp-num-sc-width-right');
        if (el)  el.value  = newW;
        if (num) num.value = newW;
    } else if (field === 'widthLeft') {
        const newW = Math.max(20, Math.min(80, parseInt(value) || 40));
        sc.widthLeft = newW;
        // Do NOT sync sc.width here — that would affect the right side via fallback
        // Ensure widthRight is explicitly set so it doesn't fall back to sc.width
        if (!sc.widthRight) sc.widthRight = sc.width || 40;
        const el  = document.getElementById('inp-sc-width-left');
        const num = document.getElementById('inp-num-sc-width-left');
        if (el)  el.value  = newW;
        if (num) num.value = newW;
    } else if (field === 'width') {
        // Legacy: set both sides together
        const newW = Math.max(20, Math.min(80, parseInt(value) || 40));
        sc.width = newW;
        sc.widthRight = newW;
        sc.widthLeft  = newW;
        _syncSideCabinetUI(sc);
    }

    buildCabinet(); updateCameraView(); calculatePrice(); saveHistoryState();
};

// ---- Enter side cabinet edit mode ----
// scSide: 'right' or 'left' — which side cabinet to focus on
window.enterSideCabinetEditMode = function(scSide) {
    const w = getWing();
    if (!w || !w.sideCabinet || w.sideCabinet.side === 'none') return;
    const sc = w.sideCabinet;
    const scSideVal = sc.side || 'right';
    // Determine which side to edit: prefer the requested side, fall back to available side
    let editSide = scSide;
    if (!editSide) {
        editSide = (scSideVal === 'left') ? 'left' : 'right';
    }
    // Make sure the requested side actually exists
    if (editSide === 'right' && scSideVal !== 'right' && scSideVal !== 'both') editSide = 'left';
    if (editSide === 'left'  && scSideVal !== 'left'  && scSideVal !== 'both') editSide = 'right';

    const wingId = (editSide === 'left') ? 'sideCabinetLeft' : 'sideCabinetRight';

    if (!state.wingEditMode) {
        state.wingEditSnapshot = JSON.parse(JSON.stringify({
            wings: state.wings,
            activeWing: state.activeWing
        }));
    }
    state.wingEditMode = true;
    state.activeWing = wingId;
    window._wingEditCamInit = true;
    state.viewMode = 'front';
    window._orbitFree = false;
    const banner = document.getElementById('wing-edit-banner');
    if (banner) {
        banner.style.display = 'flex';
        const bannerLabel = banner.querySelector('span');
        if (bannerLabel) bannerLabel.innerHTML = '<i class="fa-solid fa-pen-to-square" style="margin-left:6px;color:#7eb8f7;"></i>מצב עריכת ארון צד';
    }
    buildCabinet(); updateCameraView(); calculatePrice();
};

window.updateCorner = function(field, value) {
    const w = getWing();
    if (!w.corner) w.corner = { side: 'none', width: 60, height: 90, depth: 54, type: 'drawers', shelves: 3, drawerCount: 4 };
    if (field === 'side') {
        w.corner.side = value;
        // Sync side buttons
        document.querySelectorAll('.corner-side-btn').forEach(b => {
            const isActive = b.dataset.side === value;
            b.classList.toggle('active', isActive);
            b.style.background = isActive ? 'var(--accent)' : 'var(--bg-light)';
            b.style.color = isActive ? 'white' : 'var(--text-dark)';
            b.style.borderColor = isActive ? 'var(--accent)' : 'var(--border)';
        });
        const cuControls = document.getElementById('corner-controls');
        if (cuControls) cuControls.style.display = (value !== 'none') ? 'block' : 'none';
    } else if (field === 'type') {
        w.corner.type = value;
        // Sync type buttons
        document.querySelectorAll('.corner-type-btn').forEach(b => {
            const isActive = b.dataset.type === value;
            b.classList.toggle('active', isActive);
            b.style.background = isActive ? 'var(--accent)' : 'var(--bg-light)';
            b.style.color = isActive ? 'white' : 'var(--text-dark)';
            b.style.borderColor = isActive ? 'var(--accent)' : 'var(--border)';
        });
        const cuDrawerSection = document.getElementById('corner-drawer-section');
        if (cuDrawerSection) cuDrawerSection.style.display = (value === 'drawers') ? 'block' : 'none';
        const cuDeskDrawerSection = document.getElementById('corner-desk-drawer-section');
        if (cuDeskDrawerSection) cuDeskDrawerSection.style.display = (value === 'desk') ? 'block' : 'none';
        if (value === 'desk' && typeof window._sbRailSelect === 'function') window._sbRailSelect('desk');
    } else if (field === 'width') {
        w.corner.width = parseInt(value) || 60;
        const cuWEl = document.getElementById('inp-corner-width'); const cuWNum = document.getElementById('inp-num-corner-width');
        if (cuWEl) cuWEl.value = w.corner.width; if (cuWNum) cuWNum.value = w.corner.width;
    } else if (field === 'height') {
        w.corner.height = parseInt(value) || 90;
        const cuHEl = document.getElementById('inp-corner-height'); const cuHNum = document.getElementById('inp-num-corner-height');
        if (cuHEl) cuHEl.value = w.corner.height; if (cuHNum) cuHNum.value = w.corner.height;
    } else if (field === 'depth') {
        w.corner.depth = Math.max(30, Math.min(110, parseInt(value) || 54));
        const cuDpEl = document.getElementById('inp-corner-depth'); const cuDpNum = document.getElementById('inp-num-corner-depth');
        if (cuDpEl) cuDpEl.value = w.corner.depth; if (cuDpNum) cuDpNum.value = w.corner.depth;
    } else if (field === 'shelves') {
        w.corner.shelves = Math.max(0, Math.min(8, parseInt(value) || 3));
        const cuSHEl = document.getElementById('val-corner-shelves');
        if (cuSHEl) cuSHEl.innerText = w.corner.shelves;
    } else if (field === 'drawerCount') {
        w.corner.drawerCount = Math.max(1, Math.min(8, parseInt(value) || 4));
        const cuDCEl = document.getElementById('val-corner-drawers');
        if (cuDCEl) cuDCEl.innerText = w.corner.drawerCount;
    } else if (field === 'deskDrawerCount') {
        w.corner.deskDrawerCount = Math.max(0, Math.min(3, parseInt(value) || 0));
        const el = document.getElementById('val-corner-desk-drawers');
        if (el) el.innerText = w.corner.deskDrawerCount;
        const ddHRow = document.getElementById('corner-desk-drawer-height-row');
        if (ddHRow) ddHRow.style.display = w.corner.deskDrawerCount > 0 ? 'block' : 'none';
    } else if (field === 'deskDrawerHeight') {
        w.corner.deskDrawerHeight = Math.max(8, Math.min(30, parseInt(value) || 13));
        const el = document.getElementById('val-corner-desk-drawer-height');
        if (el) el.innerText = w.corner.deskDrawerHeight + ' ס"מ';
        setVal('inp-corner-desk-drawer-height', w.corner.deskDrawerHeight);
    } else if (field === 'deskFloating') {
        w.corner.deskFloating = !!value;
        const floatBtn = document.getElementById('corner-desk-float-btn');
        if (floatBtn) {
            floatBtn.classList.toggle('active', w.corner.deskFloating);
            floatBtn.style.background = w.corner.deskFloating ? 'var(--accent)' : 'var(--bg-light)';
            floatBtn.style.color = w.corner.deskFloating ? 'white' : 'var(--text-dark)';
            floatBtn.style.borderColor = w.corner.deskFloating ? 'var(--accent)' : 'var(--border)';
        }
    }
    buildCabinet(); calculatePrice(); saveHistoryState();
    updateCameraView();
};

// Helper: called by corner-side-btn onclick
window._syncCornerDeskHandleUI = function(w) {
    if (!w) w = getWing();
    if (!w || !w.corner) return;
    let hs = w.corner.deskHandleStyle || w.handleStyle || 'pipe';
    if (w.cabinetModel === 'ab2') hs = 'touch';
    document.querySelectorAll('.corner-desk-handle-btn').forEach(b => {
        b.classList.toggle('active', b.dataset.style === hs);
    });
};

window.updateCornerDeskHandleStyle = function(style) {
    const w = getWing();
    if (!w || !w.corner || w.corner.side === 'none' || w.corner.type !== 'desk') return;
    if (w.cabinetModel === 'ab2') style = 'touch';
    if (style !== 'pipe' && style !== 'riding' && style !== 'touch') return;
    w.corner.deskHandleStyle = style;
    window._syncCornerDeskHandleUI(w);
    buildCabinet();
    calculatePrice();
    saveHistoryState();
};

/** External-handle variants (all are handleStyle 'pipe'); colors are linear hex like the rest of the engine. */
window.HANDLE_VARIANTS = {
    pipe_silver:    { shape: 'pipe',     label: 'צינור כסף',        color: 0xaaaaaa, metalness: 0.8,  roughness: 0.2,  thumb: 'textures/handles/pipe_silver.png' },
    pipe_black:     { shape: 'pipe',     label: 'צינור שחור מט',    color: 0x1d1d1f, metalness: 0.55, roughness: 0.55, thumb: 'textures/handles/pipe_black.png' },
    pipe_gold:      { shape: 'pipe',     label: 'צינור זהב מט',     color: 0xffdb72, metalness: 1, roughness: 0.3, envIntensity: 1.45, thumb: 'textures/handles/pipe_gold.png' },
    halfmoon_gold:  { shape: 'halfmoon', label: 'חצי ירח זהב מט',   color: 0xffdb72, metalness: 1, roughness: 0.3, envIntensity: 1.45, thumb: 'textures/handles/halfmoon_gold.png?v=2' },
    halfmoon_black: { shape: 'halfmoon', label: 'חצי ירח שחור מט',  color: 0x1d1d1f, metalness: 0.55, roughness: 0.55, thumb: 'textures/handles/halfmoon_black.png' },
    // Customer supplies the handles: previewed as a black pipe, printed as a note for production.
    // wingOnly: whole-cabinet choice — hidden from the per-door picker (per-door overrides are not printed).
    client:         { shape: 'pipe',     label: 'ידיות הלקוח',      color: 0x1d1d1f, metalness: 0.55, roughness: 0.55, thumb: 'textures/handles/pipe_black.png', printLabel: 'לקוח מביא ידיות', wingOnly: true }
};
window._handleVariantId = function(v) { return window.HANDLE_VARIANTS[v] ? v : 'pipe_silver'; };

/** Riding-handle finishes (sRGB hex, rendered through the handle shader like HANDLE_VARIANTS). */
window.RIDING_COLORS = {
    black:  { label: 'שחור מט',      color: 0x1d1d1f, metalness: 0.55, roughness: 0.55 },
    white:  { label: 'לבן',          color: 0xf4f4f2, metalness: 0.1,  roughness: 0.45 },
    nickel: { label: 'ניקל מוברש',   color: 0xc9c5bd, metalness: 0.9,  roughness: 0.35 },
    gold:   { label: 'זהב מט',       color: 0xffdb72, metalness: 1, roughness: 0.3, envIntensity: 1.45 }
};
window._ridingColorId = function(c) { return window.RIDING_COLORS[c] ? c : 'black'; };

/** Print/quote label: "ידית חיצונית — חצי ירח זהב מט" / "ידית רוכבת — ניקל מוברש". A free-text model replaces it entirely. */
window._handleStyleLabel = function(style, variant, model, ridingColor) {
    model = (model || '').trim();
    if (model) return model;
    if (style === 'none') return 'ללא — לא נבחרו ידיות';
    const labels = { pipe: 'ידית חיצונית', riding: 'ידית רוכבת', touch: "ידית טאצ'" };
    let s = labels[style] || labels.pipe;
    const pipeVariant = window.HANDLE_VARIANTS[window._handleVariantId(variant)];
    if ((style || 'pipe') === 'pipe') s = pipeVariant.printLabel || (s + ' — ' + pipeVariant.label);
    if (style === 'riding') s += ' — ' + window.RIDING_COLORS[window._ridingColorId(ridingColor)].label;
    return s;
};

window._syncHandleVariantUI = function(w) {
    if (!w) w = getWing();
    const style = (w && w.handleStyle) || 'pipe';
    const vid = window._handleVariantId(w && w.handleVariant);
    const v = window.HANDLE_VARIANTS[vid];
    const rid = window._ridingColorId(w && w.ridingColor);
    document.querySelectorAll('.handle-variant-opt').forEach(b => {
        b.classList.toggle('active', style === 'pipe' && b.dataset.variant === vid);
    });
    document.querySelectorAll('.riding-color-opt').forEach(b => {
        b.classList.toggle('active', style === 'riding' && b.dataset.color === rid);
    });
    document.querySelectorAll('.handle-style-btn[data-style="pipe"]:not(.corner-desk-handle-btn) .handle-variant-thumb').forEach(img => {
        img.src = v.thumb;
        img.alt = v.label;
    });
    document.querySelectorAll('.handle-variant-menu[data-for]').forEach(m => { m.hidden = m.dataset.for !== style; });
};

window.updateRidingColor = function(color) {
    const w = getWing();
    if (!w || !window.RIDING_COLORS[color]) return;
    w.ridingColor = color;
    if (w.handleStyle !== 'riding') {
        window.updateHandleStyle('riding');
    } else {
        window._syncHandleVariantUI(w);
        buildCabinet();
        calculatePrice();
        saveHistoryState();
    }
};

window.onExternalHandleBtn = function() {
    const w = getWing();
    if (w && w.handleStyle !== 'pipe') window.updateHandleStyle('pipe');
};

window.updateHandleVariant = function(variant, el) {
    const w = getWing();
    if (!w || !window.HANDLE_VARIANTS[variant]) return;
    w.handleVariant = variant;
    if (w.handleStyle !== 'pipe') {
        window.updateHandleStyle('pipe');
    } else {
        window._syncHandleVariantUI(w);
        buildCabinet();
        calculatePrice();
        saveHistoryState();
    }
};

window.updateHandleStyle = function(style) {
    const w = getWing();
    if (!w) return;
    if (style !== 'pipe' && style !== 'riding' && style !== 'touch' && style !== 'none') return;
    w.handleStyle = style;
    // The upper unit and side cabinet have no handle picker of their own — they follow this cabinet
    const _uu = !state._activeUpperUnit && state.wings['upperUnit_' + state.activeWing];
    if (_uu) { _uu.handleStyle = style; _uu.handleVariant = w.handleVariant; _uu.ridingColor = w.ridingColor; }
    if (w.sideCabinet) { w.sideCabinet.handleStyle = style; w.sideCabinet.handleVariant = w.handleVariant; w.sideCabinet.ridingColor = w.ridingColor; }
    document.querySelectorAll('.handle-style-btn:not(.corner-desk-handle-btn), .mobile-handle-style-btn').forEach(b => {
        b.classList.toggle('active', b.dataset.style === style);
    });
    window._syncHandleVariantUI(w);
    if (typeof window._syncCornerDeskHandleUI === 'function') window._syncCornerDeskHandleUI(w);
    buildCabinet();
    calculatePrice();
    saveHistoryState();
};

/** Hinge types from pricing settings — selectable per project/wing. */
window._getHingeTypesList = function() {
    const cfg = window._pricingConfig || window.DEFAULT_PRICING_CONFIG || {};
    if (window.PricingCore && typeof window.PricingCore.normalizeHingeTypes === 'function') {
        return window.PricingCore.normalizeHingeTypes(cfg.hingeTypes);
    }
    return Array.isArray(cfg.hingeTypes) ? cfg.hingeTypes.filter(function(x) { return x && x.name; }) : [];
};

window._syncHingeTypeUI = function(w) {
    const list = window._getHingeTypesList();
    const row = document.getElementById('hinge-type-row');
    const mobileRow = document.getElementById('mobile-hinge-type-row');
    const sel = document.getElementById('inp-hinge-type');
    const mobileSel = document.getElementById('mobile-inp-hinge-type');
    const show = list.length > 0;
    if (row) row.style.display = show ? '' : 'none';
    if (mobileRow) mobileRow.style.display = show ? '' : 'none';
    if (!show) return;
    const cur = (w && w.hingeTypeId) || (list[0] && list[0].id) || 'std';
    const optsHtml = list.map(function(h) {
        return '<option value="' + String(h.id).replace(/"/g, '&quot;') + '"' +
            (h.id === cur ? ' selected' : '') + '>' +
            String(h.name || h.id).replace(/</g, '&lt;') +
            (h.price > 0 ? ' (₪' + h.price + ')' : '') +
            '</option>';
    }).join('');
    if (sel) {
        sel.innerHTML = optsHtml;
        if (!list.some(function(h) { return h.id === cur; }) && list[0]) sel.value = list[0].id;
        else sel.value = cur;
    }
    if (mobileSel) {
        mobileSel.innerHTML = optsHtml;
        mobileSel.value = sel ? sel.value : cur;
    }
    if (w && (!w.hingeTypeId || !list.some(function(h) { return h.id === w.hingeTypeId; }))) {
        w.hingeTypeId = (sel && sel.value) || (list[0] && list[0].id) || 'std';
    }
};

window.updateHingeType = function(id) {
    const w = getWing();
    if (!w) return;
    const list = window._getHingeTypesList();
    if (!list.length) return;
    const hit = list.find(function(h) { return h.id === id; }) || list[0];
    w.hingeTypeId = hit.id;
    const _uu = !state._activeUpperUnit && state.wings['upperUnit_' + state.activeWing];
    if (_uu) _uu.hingeTypeId = hit.id;
    if (w.sideCabinet) w.sideCabinet.hingeTypeId = hit.id;
    const sel = document.getElementById('inp-hinge-type');
    const mobileSel = document.getElementById('mobile-inp-hinge-type');
    if (sel) sel.value = hit.id;
    if (mobileSel) mobileSel.value = hit.id;
    calculatePrice();
    saveHistoryState();
};

window.updateCornerSide = function(side) {
    updateCorner('side', side);
};

// Helper: called by corner-type-btn onclick
window.updateCornerType = function(type) {
    updateCorner('type', type);
};

function updateUndoRedoUI() {
    const btnUndo = document.getElementById('btn-undo');
    const btnRedo = document.getElementById('btn-redo');
    if(btnUndo) btnUndo.disabled = state.historyIndex <= 0;
    if(btnRedo) btnRedo.disabled = state.historyIndex >= state.history.length - 1;
    _updateHistoryPanelUI();
}

window.updateUndoRedoUI = updateUndoRedoUI;

// Melamine body colors that allow up to 275 cm without upper split / surcharge
const MELAMINE_EXTENDED_HEIGHT_COLORS = new Set([
    'w1200', 'H1367', 'H1307', 'H1227', 'u727', 'u232', 'u604', 'u638'
].concat(window.EGGER_EXTRA_KEYS || []));

function _materialAllowsExtendedMelamineHeight(materialKey) {
    return !!materialKey && MELAMINE_EXTENDED_HEIGHT_COLORS.has(String(materialKey));
}

function getSplitThreshold(wingData) {
    const w = wingData || (typeof getWing === 'function' ? getWing() : null);
    const mat = (w && w.boardMaterial) || state.boardMaterial || 'melamine';
    if (mat === 'sandwich' || mat === 'schleiflack') return 240;
    const bodyColor = w ? w.materialBody : state.materialBody;
    if (_materialAllowsExtendedMelamineHeight(bodyColor)) return 275;
    return 270;
}
window.getSplitThreshold = getSplitThreshold;

// ── Partition data migration: convert legacy comp.partitionX → comp.partitions[] ──
function _migratePartitions(col) {
    if (!col || !col.compartments) return;
    col.compartments.forEach(comp => {
        if (!comp || !comp.partition) return;
        // Already migrated
        if (Array.isArray(comp.partitions)) return;
        // Legacy: single partitionX
        const px = (typeof comp.partitionX === 'number') ? comp.partitionX : 0.5;
        comp.partitions = [px];
        delete comp.partitionX;
        // Ensure subCells has exactly partitions.length+1 entries
        if (!Array.isArray(comp.subCells)) {
            comp.subCells = [{ type: 'empty', shelves: 0 }, { type: 'empty', shelves: 0 }];
        } else if (comp.subCells.length < 2) {
            while (comp.subCells.length < 2) comp.subCells.push({ type: 'empty', shelves: 0 });
        }
    });
}
window._migratePartitions = _migratePartitions;

function checkSplits() {
    if (!state.columns || state.columns.length === 0) return;
    const threshold = getSplitThreshold();
    let maxColHeight = Math.max(...state.columns.map(c => c.height));
    let shouldHaveSplit = maxColHeight > threshold;
    
    if (shouldHaveSplit) {
        let existingSplit = state.columns.find(col => col.splitY)?.splitY;
        let newSplitY = existingSplit || (threshold === 240 ? 200 : 240);
        
        state.columns.forEach(col => {
            if (col.height > newSplitY + state.thickness) {
                if (col.splitY !== newSplitY) {
                    const wasUnsplit = !col.splitY;
                    col.splitY = newSplitY;
                    // First split: keep every existing shelf in the lower unit; upper starts empty
                    if (wasUnsplit) col.shelvesY = [];
                    distributeShelves(col);
                }
            } else {
                if (col.splitY) { col.splitY = null; distributeShelves(col); }
            }
        });
    } else {
        state.columns.forEach(col => {
            if (col.splitY) { col.splitY = null; distributeShelves(col); }
        });
    }

    // Full-corner L-units keep their own splitY; only add/remove based on that unit's height.
    ['left', 'right'].forEach(side => {
        const fw = state.wings[side];
        if (fw && fw.fullCorner && fw.wingPosition === 'full_corner') {
            _checkFCSplit(fw);
        }
    });
}

function _columnBaseY(col, wingData) {
    const plinthH = wingData ? wingData.plinthHeight : state.plinthHeight;
    const fo = col.floorOffset || 0;
    if (col.type === 'desk') return col.deskHeight + col.deskClearance;
    return col.noPlinth ? fo : Math.max(plinthH, fo);
}

function _hasActiveSplit(col, baseY, t) {
    return !!(col && col.splitY && col.splitY > baseY + t + MIN_SHELF_GAP);
}

function getSplitUnitCounts(col) {
    const ys = (col && col.shelvesY) || [];
    if (!col || !col.splitY) return { lower: (col && col.shelves) || ys.length || 0, upper: 0 };
    return {
        lower: ys.filter(y => y < col.splitY).length,
        upper: ys.filter(y => y > col.splitY).length
    };
}
window.getSplitUnitCounts = getSplitUnitCounts;

function getSplitRowBoundary(col) {
    if (!col || !col.splitY) return -1;
    return ((col.shelvesY || []).filter(y => y < col.splitY).length) + 1;
}
window.getSplitRowBoundary = getSplitRowBoundary;

/** Overlay door height in cm for a column row span (matches engine-core overlay formula). */
function overlayDoorHeightCm(col, startR, endR) {
    if (!col) return 0;
    const t = (typeof state !== 'undefined' && state.thickness) ? state.thickness : 1.7;
    const doorGap = 0.3;
    const fo = col.floorOffset || 0;
    const dividers = [];
    (col.shelvesY || []).forEach(y => dividers.push({ y: y, thick: t }));
    if (col.splitY) dividers.push({ y: col.splitY, thick: 2 * t });
    const dividersAsc = dividers.sort((a, b) => a.y - b.y);
    const n = dividersAsc.length;
    const start = Math.max(0, Math.min(startR, n));
    const end = Math.max(0, Math.min(endR, n));
    let baseY;
    if (col.type === 'desk') {
        baseY = (col.deskHeight || 0) + (col.deskClearance || 0);
    } else if (col.noPlinth) {
        baseY = fo > 0 ? fo : 0;
            } else {
        baseY = Math.max(state.plinthHeight || 0, fo);
    }
    const bottom = (start === 0) ? (baseY + doorGap / 2) : (dividersAsc[start - 1].y + doorGap / 2);
    const top = (end >= n) ? (col.height - doorGap / 2) : (dividersAsc[end].y - doorGap / 2);
    return Math.max(0, top - bottom);
}
window.overlayDoorHeightCm = overlayDoorHeightCm;

function _splitDividerYs(col, baseY, t) {
    const ys = col.shelvesY || [];
    if (!_hasActiveSplit(col, baseY, t)) return ys.slice();
    return ys.filter(y => y < col.splitY).concat([col.splitY], ys.filter(y => y > col.splitY));
}

/** Inner bounds of compartment row r, including the קושרת as a 2t divider (matches engine-core). */
function _compartmentBounds(col, r, wingData) {
    const plinthH = wingData ? wingData.plinthHeight : state.plinthHeight;
    const t = wingData ? wingData.thickness : state.thickness;
    const fo = (col && col.floorOffset) || 0;
    const startY = fo > 0 ? fo + t
        : ((col && col.type === 'desk') ? col.deskHeight + col.deskClearance + t
            : ((col && col.noPlinth) ? t : plinthH + t));
    const dividers = [];
    ((col && col.shelvesY) || []).forEach(function(y, idx) {
        const st = (typeof window._shelfThicknessCmAt === 'function')
            ? window._shelfThicknessCmAt(col, idx, t, wingData)
            : window._shelfThicknessCm(t);
        dividers.push({ y: y, thick: st });
    });
    if (col && col.splitY && col.splitY > startY) dividers.push({ y: col.splitY, thick: 2 * t });
    dividers.sort((a, b) => a.y - b.y);
    const bottomY = (r <= 0) ? startY
        : (dividers[r - 1] ? dividers[r - 1].y + dividers[r - 1].thick / 2 : startY);
    const topY = (r >= dividers.length || !dividers[r])
        ? ((col && col.height) || 0) - t
        : dividers[r].y - dividers[r].thick / 2;
    return { bottomY, topY, h: Math.max(0, topY - bottomY) };
}
window._compartmentBounds = _compartmentBounds;

function _spaceShelvesInSpan(innerBottom, innerH, count) {
    const ys = [];
    const space = innerH / (count + 1);
    for (let i = 1; i <= count; i++) ys.push(Math.round((innerBottom + space * i) * 10) / 10);
    return ys;
}

function _maxShelvesInSpan(innerH) {
    // MIN_SHELF_GAP is 0 — fall back to the board thickness as the slot size
    const slot = MIN_SHELF_GAP > 0 ? MIN_SHELF_GAP : (state.thickness || 1.8);
    return Math.max(0, Math.min(20, Math.floor(innerH / slot) - 1));
}

/**
 * Pinned shelves that bound a mergeWithDesk cell — must stay put when
 * adding/redistributing other shelves in the column.
 */
function _getDeskMergePinInfo(col, wingData) {
    if (!col || !Array.isArray(col.compartments)) return null;
    const desk = (typeof state !== 'undefined') ? state.desk : null;
    if (!desk || !desk.mergeDrawers) return null;

    let mergeRow = -1;
    for (let r = 0; r < col.compartments.length; r++) {
        if (col.compartments[r] && col.compartments[r].mergeWithDesk) {
            mergeRow = r;
            break;
        }
    }
    if (mergeRow < 0) return null;

    const t = wingData ? wingData.thickness : state.thickness;
    const baseY = _columnBaseY(col, wingData);
    const startY = baseY + t;
    const dividers = [];
    (col.shelvesY || []).forEach((y, idx) => dividers.push({
        y: y, type: 'shelf', idx: idx,
        thick: (typeof window._shelfThicknessCmAt === 'function')
            ? window._shelfThicknessCmAt(col, idx, t, wingData)
            : window._shelfThicknessCm(t)
    }));
    if (_hasActiveSplit(col, baseY, t)) {
        dividers.push({ y: col.splitY, type: 'split', idx: -1, thick: 2 * t });
    }
    dividers.sort((a, b) => a.y - b.y);

    let botShelfIdx = -1;
    let topShelfIdx = -1;
    let pinBottomY = null;
    let pinTopY = null;

    if (mergeRow > 0) {
        const botDiv = dividers[mergeRow - 1];
        if (botDiv && botDiv.type === 'shelf' && botDiv.idx >= 0) {
            botShelfIdx = botDiv.idx;
            pinBottomY = col.shelvesY[botShelfIdx];
        }
    }
    if (mergeRow < dividers.length) {
        const topDiv = dividers[mergeRow];
        if (topDiv && topDiv.type === 'shelf' && topDiv.idx >= 0) {
            topShelfIdx = topDiv.idx;
            pinTopY = col.shelvesY[topShelfIdx];
        }
    }
    if (pinBottomY == null && pinTopY == null) return null;

    const bounds = _compartmentBounds(col, mergeRow, wingData);
    return {
        row: mergeRow,
        botShelfIdx,
        topShelfIdx,
        pinBottomY,
        pinTopY,
        cellBottom: bounds.bottomY,
        cellTop: bounds.topY,
        startY
    };
}
window._getDeskMergePinInfo = _getDeskMergePinInfo;

/**
 * Rebuild shelvesY keeping merge-band shelves fixed.
 * New free shelves go into the span ABOVE the merge top pin (below-pin count stays stable).
 */
function _distributeShelvesAroundMergePin(col, wingData, pin, prevY, targetCount, spanBottom, spanTop) {
    const t = wingData ? wingData.thickness : state.thickness;
    const EPS = 0.15;
    const pinBot = pin.pinBottomY;
    const pinTop = pin.pinTopY;
    const pinnedYs = [];
    if (pinBot != null) pinnedYs.push(pinBot);
    if (pinTop != null && (pinBot == null || Math.abs(pinTop - pinBot) > EPS)) pinnedYs.push(pinTop);
    pinnedYs.sort((a, b) => a - b);
    const pinnedCount = pinnedYs.length;

    const prev = (prevY || []).slice().sort((a, b) => a - b);
    const prevBelow = (pinBot != null) ? prev.filter(y => y < pinBot - EPS && y > spanBottom + EPS && y < spanTop - EPS) : [];
    const prevAbove = (pinTop != null) ? prev.filter(y => y > pinTop + EPS && y > spanBottom + EPS && y < spanTop - EPS) : [];

    const belowH = (pinBot != null) ? (pinBot - spanBottom) : 0;
    const aboveH = (pinTop != null) ? (spanTop - pinTop) : 0;
    const maxBelow = (pinBot != null) ? _maxShelvesInSpan(belowH) : 0;
    const maxAbove = (pinTop != null) ? _maxShelvesInSpan(aboveH) : 0;

    let freeTarget = Math.max(0, (targetCount | 0) - pinnedCount);
    freeTarget = Math.min(freeTarget, maxBelow + maxAbove);

    let belowCount = Math.min(maxBelow, prevBelow.length);
    let aboveCount = Math.min(maxAbove, Math.max(0, freeTarget - belowCount));
    const prevFree = prevBelow.length + prevAbove.length;

    if (freeTarget > prevFree) {
        const add = freeTarget - prevFree;
        aboveCount = Math.min(maxAbove, prevAbove.length + add);
        belowCount = Math.min(maxBelow, Math.max(0, freeTarget - aboveCount));
        if (aboveCount + belowCount < freeTarget) {
            belowCount = Math.min(maxBelow, freeTarget - aboveCount);
        }
    } else if (freeTarget < prevFree) {
        let remove = prevFree - freeTarget;
        const remAbove = Math.min(remove, prevAbove.length);
        aboveCount = prevAbove.length - remAbove;
        remove -= remAbove;
        belowCount = Math.max(0, prevBelow.length - remove);
        aboveCount = Math.min(maxAbove, aboveCount);
        belowCount = Math.min(maxBelow, belowCount);
    } else {
        aboveCount = Math.min(maxAbove, prevAbove.length);
        belowCount = Math.min(maxBelow, prevBelow.length);
        while (aboveCount + belowCount > freeTarget && aboveCount > 0) aboveCount--;
        while (aboveCount + belowCount > freeTarget && belowCount > 0) belowCount--;
        while (aboveCount + belowCount < freeTarget && aboveCount < maxAbove) aboveCount++;
        while (aboveCount + belowCount < freeTarget && belowCount < maxBelow) belowCount++;
    }

    const belowYs = (belowCount > 0 && pinBot != null)
        ? (belowCount === prevBelow.length
            ? prevBelow.slice().sort((a, b) => a - b)
            : _spaceShelvesInSpan(spanBottom, belowH, belowCount))
        : [];
    const aboveYs = (aboveCount > 0 && pinTop != null)
        ? (aboveCount === prevAbove.length && freeTarget === prevFree
            ? prevAbove.slice().sort((a, b) => a - b)
            : _spaceShelvesInSpan(pinTop, aboveH, aboveCount))
        : [];

    // Preserve mergeWithDesk if below-count change shifts row index
    const belowDelta = belowCount - prevBelow.length;
    if (belowDelta !== 0 && Array.isArray(col.compartments) && pin.row >= 0) {
        const oldRow = pin.row;
        const comp = col.compartments[oldRow];
        if (comp && comp.mergeWithDesk) {
            const nextRow = oldRow + belowDelta;
            if (nextRow !== oldRow && nextRow >= 0) {
                // sync will resize array later; stash flag to reapply
                col._pendingMergePinRow = nextRow;
                col._pendingMergePinComp = JSON.parse(JSON.stringify(comp));
            }
        }
    }

    return belowYs.concat(pinnedYs).concat(aboveYs);
}

/**
 * Remove shelf at index (merge two cells). Returns true on success.
 * Does not redistribute remaining shelves.
 */
function _removePhysicalShelfByIndex(col, si, wingData) {
    if (!col || !Array.isArray(col.shelvesY)) return false;
    si = si | 0;
    if (si < 0 || si >= col.shelvesY.length) return false;

    const t = wingData ? wingData.thickness : state.thickness;
    const baseY = _columnBaseY(col, wingData);

    const dividers = [];
    col.shelvesY.forEach((y, shelfI) => dividers.push({ y: y, kind: 'shelf', shelfIdx: shelfI }));
    if (_hasActiveSplit(col, baseY, t)) {
        dividers.push({ y: col.splitY, kind: 'split', shelfIdx: -1 });
    }
    dividers.sort((a, b) => a.y - b.y);

    let di = -1;
    for (let i = 0; i < dividers.length; i++) {
        if (dividers[i].kind === 'shelf' && dividers[i].shelfIdx === si) {
            di = i;
            break;
        }
    }
    if (di < 0) return false;

    if (!Array.isArray(col.compartments)) col.compartments = [];
    while (col.compartments.length <= di + 1) col.compartments.push(_emptyCompartment());

    const _MIG = new Set(['hanging', 'sorbet', 'internal_drawers', 'external_drawers', 'shoe_drawers']);
    const a = col.compartments[di];
    const b = col.compartments[di + 1];
    let keep = a;
    if (b) {
        const aEmpty = !a || (a.type === 'empty' && !a.partition);
        if (aEmpty && (_MIG.has(b.type) || b.partition || b.type !== 'empty')) keep = b;
    }
    const keepClone = JSON.parse(JSON.stringify(keep || { type: 'empty', count: 2 }));
    if (a && a.mergeWithDesk) keepClone.mergeWithDesk = true;
    if (b && b.mergeWithDesk) keepClone.mergeWithDesk = true;

    if (Array.isArray(col.doors)) {
        col.doors.forEach(d => {
            if (!d) return;
            if (d.endRow < di || d.startRow > di + 1) return;
            d.startRow = Math.min(d.startRow, di);
            d.endRow = Math.max(d.endRow, di + 1);
        });
    }

    col.compartments[di] = keepClone;
    col.compartments.splice(di + 1, 1);
    _shiftDoorsRemove(col, di + 1);

    col.shelvesY.splice(si, 1);
    col.shelves = col.shelvesY.length;
    if (typeof window._remapStretcherAfterShelfRemove === 'function') {
        window._remapStretcherAfterShelfRemove(col, si);
    }
    return true;
}

/**
 * Insert a shelf at absolute Y, splitting the cell that contains it.
 * @returns {number} new shelf index, or -1
 */
function _insertPhysicalShelfAtY(col, newY, wingData) {
    if (!col) return -1;
    const t = wingData ? wingData.thickness : state.thickness;
    const baseY = _columnBaseY(col, wingData);
    if (!Array.isArray(col.shelvesY)) col.shelvesY = [];
    if (!Array.isArray(col.compartments)) col.compartments = [];

    const y = Math.round(newY * 10) / 10;
    let hostRow = 0;
    for (let r = 0; r < Math.max(1, col.compartments.length); r++) {
        const b = _compartmentBounds(col, r, wingData);
        if (y > b.bottomY + 0.05 && y < b.topY - 0.05) {
            hostRow = r;
            break;
        }
        if (r === col.compartments.length - 1 || col.compartments.length === 0) hostRow = r;
    }

    let insertAt = col.shelvesY.findIndex(sy => sy > y);
    if (insertAt < 0) insertAt = col.shelvesY.length;
    col.shelvesY.splice(insertAt, 0, y);
    col.shelves = col.shelvesY.length;
    if (typeof window._remapStretcherAfterShelfInsert === 'function') {
        window._remapStretcherAfterShelfInsert(col, insertAt);
    }
    if (typeof window._remapShelfThicknessAfterInsert === 'function') {
        window._remapShelfThicknessAfterInsert(col, insertAt);
    }
    if (typeof window._remapShelfShoeAfterInsert === 'function') {
        window._remapShelfShoeAfterInsert(col, insertAt);
    }

    while (col.compartments.length <= hostRow) col.compartments.push(_emptyCompartment());
    col.compartments.splice(hostRow + 1, 0, _emptyCompartment());
    _shiftDoorsInsert(col, hostRow + 1);

    _syncCompartmentCount(col, baseY, t);
    return insertAt;
}

/**
 * Move a free shelf across the merge band (or any long jump) without
 * trapping it inside the pinned drawer cell.
 * @returns {number} new shelf index
 */
function _relocatePhysicalShelf(col, shelfIdx, newY, wingData) {
    const pin = _getDeskMergePinInfo(col, wingData);
    if (pin && (shelfIdx === pin.botShelfIdx || shelfIdx === pin.topShelfIdx)) {
        return shelfIdx;
    }
    if (!_removePhysicalShelfByIndex(col, shelfIdx, wingData)) return shelfIdx;
    return _insertPhysicalShelfAtY(col, newY, wingData);
}
window._relocatePhysicalShelf = _relocatePhysicalShelf;
window._removePhysicalShelfByIndex = _removePhysicalShelfByIndex;
window._insertPhysicalShelfAtY = _insertPhysicalShelfAtY;

function _emptyCompartment() {
    return { type: 'empty', count: 2 };
}

function _honeycombBlockNoMergeRight(col, startR, endR) {
    if (!col || !col.compartments) return false;
    const s = Math.max(0, startR | 0);
    const e = Math.max(s, endR | 0);
    for (let r = s; r <= e; r++) {
        const comp = col.compartments[r];
        if (comp && (comp.type === 'open_cell' || comp.type === 'side_open_cell') && comp.honeycombNoMergeRight) return true;
    }
    return false;
}
window._honeycombBlockNoMergeRight = _honeycombBlockNoMergeRight;

function _shiftDoorsInsert(col, at) {
    ['doors', 'leds'].forEach(key => {
        if (!Array.isArray(col[key])) return;
        col[key].forEach(d => {
            if (d.startRow >= at) d.startRow++;
            if (d.endRow >= at) d.endRow++;
        });
    });
}

function _shiftDoorsRemove(col, at) {
    ['doors', 'leds'].forEach(key => {
        if (!Array.isArray(col[key])) return;
        col[key] = col[key].filter(d => !(d.startRow >= at && d.endRow <= at));
        col[key].forEach(d => {
            if (d.startRow > at) d.startRow--;
            if (d.endRow >= at) d.endRow--;
            if (d.endRow < d.startRow) d.endRow = d.startRow;
        });
    });
}

/** Ensure column.stretcherShelfIdxs is valid; default one mid-height shelf when empty. */
window._syncStretcherShelfIdxs = function(col) {
    if (!col) return;
    const n = Array.isArray(col.shelvesY) ? col.shelvesY.length : 0;
    if (!Array.isArray(col.stretcherShelfIdxs)) col.stretcherShelfIdxs = [];
    col.stretcherShelfIdxs = col.stretcherShelfIdxs
        .map(function(i) { return i | 0; })
        .filter(function(i, idx, arr) { return i >= 0 && i < n && arr.indexOf(i) === idx; })
        .sort(function(a, b) { return a - b; });
    if (n === 0) {
        col.stretcherShelfIdxs = [];
        return;
    }
    if (col.stretcherShelfIdxs.length) return;
    const baseY = (typeof _columnBaseY === 'function') ? _columnBaseY(col) : (col.floorOffset || 0);
    const midY = (baseY + (col.height || 0)) / 2;
    let best = 0;
    let bestD = Infinity;
    for (let i = 0; i < n; i++) {
        const d = Math.abs((col.shelvesY[i] || 0) - midY);
        if (d < bestD) { bestD = d; best = i; }
    }
    col.stretcherShelfIdxs = [best];
};

window._ensureAllStretcherShelfIdxs = function(wing) {
    const w = wing || (typeof getWing === 'function' ? getWing() : null);
    const cols = (w && w.columns) || (typeof state !== 'undefined' && state.columns) || [];
    cols.forEach(function(col) {
        if (col) window._syncStretcherShelfIdxs(col);
    });
};

window._isStretcherShelf = function(col, shelfIdx) {
    if (!col || !Array.isArray(col.stretcherShelfIdxs)) return false;
    return col.stretcherShelfIdxs.indexOf(shelfIdx | 0) >= 0;
};

/** Toggle stretcher mark; refuses to clear the last stretcher when the column still has shelves. */
window._toggleStretcherShelf = function(colIndex, shelfIdx) {
    const w = (typeof getWing === 'function') ? getWing() : null;
    const cols = (w && w.columns) || ((typeof state !== 'undefined' && state.columns) ? state.columns : null);
    if (!cols || colIndex < 0 || colIndex >= cols.length) return false;
    const col = cols[colIndex];
    if (!col || !Array.isArray(col.shelvesY)) return false;
    const si = shelfIdx | 0;
    if (si < 0 || si >= col.shelvesY.length) return false;
    window._syncStretcherShelfIdxs(col);
    const list = col.stretcherShelfIdxs;
    const at = list.indexOf(si);
    if (at >= 0) {
        if (list.length <= 1) {
            if (typeof _showToast === 'function') {
                _showToast('המדף כבר מסומן כקושרת (חייבת להישאר לפחות אחת בעמודה)', 3200);
            }
            return false;
        }
        list.splice(at, 1);
        if (typeof _showToast === 'function') _showToast('בוטל סימון קושרת', 2000);
    } else {
        list.push(si);
        list.sort(function(a, b) { return a - b; });
        if (typeof _showToast === 'function') _showToast('המדף סומן כקושרת', 2000);
    }
    if (typeof saveHistoryState === 'function') saveHistoryState();
    if (typeof buildCabinet === 'function') buildCabinet();
    return true;
};

window._remapStretcherAfterShelfRemove = function(col, removedIdx) {
    if (!col) return;
    const si = removedIdx | 0;
    if (!Array.isArray(col.stretcherShelfIdxs)) col.stretcherShelfIdxs = [];
    col.stretcherShelfIdxs = col.stretcherShelfIdxs
        .filter(function(i) { return i !== si; })
        .map(function(i) { return i > si ? i - 1 : i; });
    window._syncStretcherShelfIdxs(col);
};

window._remapStretcherAfterShelfInsert = function(col, insertAt) {
    if (!col) return;
    const at = insertAt | 0;
    if (!Array.isArray(col.stretcherShelfIdxs)) col.stretcherShelfIdxs = [];
    col.stretcherShelfIdxs = col.stretcherShelfIdxs.map(function(i) { return i >= at ? i + 1 : i; });
    window._syncStretcherShelfIdxs(col);
};

/**
 * Delete one physical shelf by shelvesY index, merging the two cells it separated.
 * Keeps remaining shelf Y positions (does not re-distribute).
 * @returns {boolean}
 */
window.deleteShelfAt = function(colIndex, shelfIdx) {
    const cols = (typeof state !== 'undefined' && state.columns) ? state.columns : null;
    if (!cols || colIndex < 0 || colIndex >= cols.length) return false;
    const col = cols[colIndex];
    if (!col || !Array.isArray(col.shelvesY)) return false;
    const si = shelfIdx | 0;
    if (si < 0 || si >= col.shelvesY.length) return false;

    // Protect shelves that bound a desk-merged drawer
    const pin = (typeof _getDeskMergePinInfo === 'function') ? _getDeskMergePinInfo(col) : null;
    if (pin && (si === pin.botShelfIdx || si === pin.topShelfIdx)) {
        if (typeof _showToast === 'function') {
            _showToast('לא ניתן למחוק מדף שמחזיק את המגירה הממוזגת', 2800);
        }
        return false;
    }

    const t = state.thickness || 1.7;
    const baseY = (typeof _columnBaseY === 'function') ? _columnBaseY(col) : (state.plinthHeight || 0);

    // Dividers in compartment order (shelves + optional קושרת)
    const dividers = [];
    col.shelvesY.forEach((y, shelfI) => dividers.push({ y: y, kind: 'shelf', shelfIdx: shelfI }));
    if (typeof _hasActiveSplit === 'function' ? _hasActiveSplit(col, baseY, t) : !!(col && col.splitY)) {
        dividers.push({ y: col.splitY, kind: 'split', shelfIdx: -1 });
    }
    dividers.sort((a, b) => a.y - b.y);

    let di = -1;
    for (let i = 0; i < dividers.length; i++) {
        if (dividers[i].kind === 'shelf' && dividers[i].shelfIdx === si) {
            di = i;
            break;
        }
    }
    if (di < 0) return false;

    if (!Array.isArray(col.compartments)) col.compartments = [];
    while (col.compartments.length <= di + 1) {
        col.compartments.push((typeof _emptyCompartment === 'function') ? _emptyCompartment() : { type: 'empty', count: 2 });
    }

    const _MIG = new Set(['hanging', 'sorbet', 'internal_drawers', 'external_drawers', 'shoe_drawers']);
    const a = col.compartments[di];
    const b = col.compartments[di + 1];
    let keep = a;
    if (b) {
        const aEmpty = !a || (a.type === 'empty' && !a.partition);
        if (aEmpty && (_MIG.has(b.type) || b.partition || b.type !== 'empty')) keep = b;
    }
    const keepClone = JSON.parse(JSON.stringify(keep || { type: 'empty', count: 2 }));

    if (Array.isArray(col.doors)) {
        col.doors.forEach(d => {
            if (!d) return;
            if (d.endRow < di || d.startRow > di + 1) return;
            d.startRow = Math.min(d.startRow, di);
            d.endRow = Math.max(d.endRow, di + 1);
        });
    }

    col.compartments[di] = keepClone;
    col.compartments.splice(di + 1, 1);
    _shiftDoorsRemove(col, di + 1);

    col.shelvesY.splice(si, 1);
    col.shelves = col.shelvesY.length;
    if (typeof window._remapStretcherAfterShelfRemove === 'function') {
        window._remapStretcherAfterShelfRemove(col, si);
    }
    if (typeof window._remapShelfThicknessAfterRemove === 'function') {
        window._remapShelfThicknessAfterRemove(col, si);
    }
    if (typeof window._remapShelfShoeAfterRemove === 'function') {
        window._remapShelfShoeAfterRemove(col, si);
    }

    if (typeof _syncCompartmentCount === 'function') _syncCompartmentCount(col, baseY, t);
    if (typeof _clampDrawerCompartments === 'function') _clampDrawerCompartments(col, baseY, t);
    if (typeof _migratePartitions === 'function') _migratePartitions(col);
    return true;
};

/**
 * Delete one shelf inside a partition sub-cell, merging the two zones it separated.
 * @returns {boolean}
 */
window.deleteSubShelfAt = function(colIndex, rowIndex, subCellIdx, subShelfIdx) {
    const cols = (typeof state !== 'undefined' && state.columns) ? state.columns : null;
    if (!cols || colIndex < 0 || colIndex >= cols.length) return false;
    const col = cols[colIndex];
    if (!col || !Array.isArray(col.compartments)) return false;
    const comp = col.compartments[rowIndex];
    if (!comp || !comp.partition || !Array.isArray(comp.subCells)) return false;
    const sub = comp.subCells[subCellIdx];
    if (!sub) return false;

    const si = subShelfIdx | 0;
    if (!Array.isArray(sub.shelvesY) || si < 0 || si >= sub.shelvesY.length) return false;

    const _isDoor = (t) => !!(t && (t === 'door_right' || t === 'door_left' || t === 'door_double' || t === 'door_flap'));
    const _prefer = (a, b) => {
        const aEmpty = !a || a === 'empty';
        const bEmpty = !b || b === 'empty';
        if (aEmpty && !bEmpty) return b;
        return a || 'empty';
    };
    const _mergeArr = (arr, keepDoorPrefer) => {
        if (!Array.isArray(arr)) return;
        while (arr.length < si + 2) arr.push(keepDoorPrefer ? 'empty' : (typeof arr[0] === 'number' ? 0 : 'empty'));
        const kept = keepDoorPrefer
            ? (_isDoor(arr[si + 1]) && !_isDoor(arr[si]) ? arr[si + 1] : _prefer(arr[si], arr[si + 1]))
            : _prefer(arr[si], arr[si + 1]);
        arr[si] = kept;
        arr.splice(si + 1, 1);
    };

    _mergeArr(sub.zonesType, false);
    _mergeArr(sub.zonesDoor, true);
    if (Array.isArray(sub.zonesDrawerCount)) {
        while (sub.zonesDrawerCount.length < si + 2) sub.zonesDrawerCount.push(0);
        const a = sub.zonesDrawerCount[si] || 0;
        const b = sub.zonesDrawerCount[si + 1] || 0;
        sub.zonesDrawerCount[si] = Math.max(a, b);
        sub.zonesDrawerCount.splice(si + 1, 1);
    }

    // Remap / prune zoneDoorGroups keys for this sub-cell
    if (Array.isArray(comp.zoneDoorGroups)) {
        comp.zoneDoorGroups = comp.zoneDoorGroups.map(g => {
            if (!g || !Array.isArray(g.keys)) return g;
            const nextKeys = [];
            const seen = new Set();
            g.keys.forEach(key => {
                const parts = String(key).split(':');
                const kSi = parseInt(parts[0], 10);
                let kZ = parseInt(parts[1] || '0', 10);
                if (kSi !== subCellIdx) {
                    nextKeys.push(key);
                    return;
                }
                if (kZ === si + 1) kZ = si;
                else if (kZ > si + 1) kZ -= 1;
                const nk = kSi + ':' + kZ;
                if (!seen.has(nk)) {
                    seen.add(nk);
                    nextKeys.push(nk);
                }
            });
            return Object.assign({}, g, { keys: nextKeys });
        }).filter(g => g && g.keys && g.keys.length);
    }

    sub.shelvesY.splice(si, 1);
    sub.shelves = sub.shelvesY.length;

    // Sync primary type from zone 0 interior if useful
    if (Array.isArray(sub.zonesType) && sub.zonesType[0] && sub.zonesType[0] !== 'empty') {
        sub.type = sub.zonesType[0];
    } else if ((sub.shelves || 0) === 0 && (!sub.zonesType || !sub.zonesType.some(t => t && t !== 'empty'))) {
        if (!_isDoor(sub.type)) sub.type = sub.type || 'empty';
    }

    return true;
};

function _syncCompartmentCount(col, baseY, t) {
    if (!col.compartments) col.compartments = [];
    const numComps = col.shelves + (_hasActiveSplit(col, baseY, t) ? 2 : 1);
    while (col.compartments.length < numComps) col.compartments.push(_emptyCompartment());
    while (col.compartments.length > numComps) col.compartments.pop();
    if (col.doors) col.doors = col.doors.filter(d => d.endRow <= numComps);
    if (Array.isArray(col.leds)) {
        col.leds = col.leds.filter(g => g.startRow < numComps);
        col.leds.forEach(g => { if (g.endRow > numComps - 1) g.endRow = numComps - 1; });
    }
}

function _clampDrawerCompartments(col, baseY, t) {
    if (!col || !col.compartments) return;
    for (let r = 0; r < col.compartments.length; r++) {
        const comp = col.compartments[r];
        if (comp && _isDrawerType(comp.type)) {
            const cellH = Math.round(_compartmentBounds(col, r).h * 100) / 100;
            const rules = (typeof window._drawerHeightRules === 'function')
                ? window._drawerHeightRules(comp.type)
                : { minH: (comp.type === 'external_drawers' ? 12 : 22), extraH: (comp.type === 'external_drawers' ? 12 : 20) };
            if (cellH < rules.minH) {
                // Never dissolve a desk-merged drawer — its height is pinned by merge shelves
                if (!comp.mergeWithDesk) comp.type = 'empty';
            } else {
                const minCount = (typeof window.calcMinDrawerCount === 'function')
                    ? window.calcMinDrawerCount(cellH, comp.type)
                    : (cellH >= rules.minH ? 1 : 0);
                const maxCount = (typeof window.calcMaxDrawerCount === 'function')
                    ? window.calcMaxDrawerCount(cellH, comp.type)
                    : (Math.floor((cellH - rules.minH) / rules.extraH) + 1);
                if (comp.count < minCount) comp.count = minCount;
                if (comp.count > maxCount) comp.count = maxCount;
                if (comp.count < 1) comp.count = 1;
            }
        }
    }
}

function _mergePinMaxShelves(col, wingData, pin, spanBottom, spanTop) {
    if (!pin) return null;
    const belowH = (pin.pinBottomY != null) ? (pin.pinBottomY - spanBottom) : 0;
    const aboveH = (pin.pinTopY != null) ? (spanTop - pin.pinTopY) : 0;
    const pinned = (pin.pinBottomY != null ? 1 : 0) +
        (pin.pinTopY != null && (pin.pinBottomY == null || Math.abs(pin.pinTopY - pin.pinBottomY) > 0.15) ? 1 : 0);
    return pinned +
        (pin.pinBottomY != null ? _maxShelvesInSpan(belowH) : 0) +
        (pin.pinTopY != null ? _maxShelvesInSpan(aboveH) : 0);
}

function _adjustUnitShelves(col, unit, delta, wingData) {
    if (!col || !delta) return false;
    if (!col.compartments) col.compartments = [];
    const t = wingData ? wingData.thickness : state.thickness;
    const baseY = _columnBaseY(col, wingData);
    const hasSplit = _hasActiveSplit(col, baseY, t);
    const pin = _getDeskMergePinInfo(col, wingData);

    if (!hasSplit) {
        const innerH = col.height - baseY - (t * 2);
        const newS = (col.shelves || 0) + delta;
        if (newS < 0) return false;
        if (pin && pin.pinTopY != null) {
            const maxS = _mergePinMaxShelves(col, wingData, pin, baseY + t, col.height - t);
            if (newS > maxS) return false;
            if (delta > 0) {
                const EPS = 0.15;
                const curAbove = (col.shelvesY || []).filter(y => y > pin.pinTopY + EPS).length;
                const maxAbove = _maxShelvesInSpan((col.height - t) - pin.pinTopY);
                if (curAbove + delta > maxAbove) return false;
            }
        } else if (newS > _maxShelvesInSpan(innerH)) {
            return false;
        }
        col.shelves = newS;
        _distributeShelves(col, wingData);
        return true;
    }

    const ys = col.shelvesY || [];
    const lowerYs = ys.filter(y => y < col.splitY);
    const upperYs = ys.filter(y => y > col.splitY);
    const lower = lowerYs.length;
    const upper = upperYs.length;
    const h1 = col.splitY - t - (baseY + t);
    const h2 = col.height - t - (col.splitY + t);
    const pinInLower = !!(pin && pin.pinTopY != null && pin.pinTopY < col.splitY);
    const pinInUpper = !!(pin && pin.pinBottomY != null && pin.pinBottomY > col.splitY);

    if (unit === 'upper') {
        const next = upper + delta;
        if (next < 0) return false;
        if (pinInUpper) {
            const maxS = _mergePinMaxShelves(col, wingData, pin, col.splitY + t, col.height - t);
            if (next > maxS) return false;
            if (delta > 0) {
                const EPS = 0.15;
                const curAbove = upperYs.filter(y => y > pin.pinTopY + EPS).length;
                const maxAbove = _maxShelvesInSpan((col.height - t) - pin.pinTopY);
                if (curAbove + delta > maxAbove) return false;
            }
            col.shelvesY = lowerYs.concat(
                _distributeShelvesAroundMergePin(col, wingData, pin, upperYs, next, col.splitY + t, col.height - t)
            );
        } else {
            if (next > _maxShelvesInSpan(h2)) return false;
            col.shelvesY = lowerYs.concat(_spaceShelvesInSpan(col.splitY + t, h2, next));
        }
        if (delta > 0) {
            for (let i = 0; i < delta; i++) col.compartments.push(_emptyCompartment());
        } else {
            const removeAt = (col.compartments || []).length - 1;
            for (let i = 0; i < -delta; i++) {
                col.compartments.pop();
                _shiftDoorsRemove(col, removeAt - i);
            }
        }
    } else {
        const next = lower + delta;
        if (next < 0) return false;
        if (pinInLower) {
            const maxS = _mergePinMaxShelves(col, wingData, pin, baseY + t, col.splitY - t);
            if (next > maxS) return false;
            if (delta > 0) {
                const EPS = 0.15;
                const curAbove = lowerYs.filter(y => y > pin.pinTopY + EPS).length;
                const maxAbove = _maxShelvesInSpan((col.splitY - t) - pin.pinTopY);
                if (curAbove + delta > maxAbove) return false;
            }
            col.shelvesY = _distributeShelvesAroundMergePin(
                col, wingData, pin, lowerYs, next, baseY + t, col.splitY - t
            ).concat(upperYs);
        } else {
            if (next > _maxShelvesInSpan(h1)) return false;
            col.shelvesY = _spaceShelvesInSpan(baseY + t, h1, next).concat(upperYs);
        }
        const insertAt = lower + 1; // first upper row — new cell sits against the קושרת
        if (delta > 0) {
            for (let i = 0; i < delta; i++) {
                col.compartments.splice(insertAt, 0, _emptyCompartment());
                _shiftDoorsInsert(col, insertAt);
            }
        } else {
            for (let i = 0; i < -delta; i++) {
                const removeAt = Math.max(0, lower - i);
                col.compartments.splice(removeAt, 1);
                _shiftDoorsRemove(col, removeAt);
            }
        }
    }

    col.shelves = (col.shelvesY || []).length;
    _syncCompartmentCount(col, baseY, t);
    if (col._pendingMergePinComp && col._pendingMergePinRow >= 0) {
        const pr = col._pendingMergePinRow;
        while (col.compartments.length <= pr) col.compartments.push(_emptyCompartment());
        col.compartments[pr] = col._pendingMergePinComp;
        delete col._pendingMergePinRow;
        delete col._pendingMergePinComp;
    }
    _clampDrawerCompartments(col, baseY, t);
    return true;
}

// Internal helper that works on any wing's data (not just active)
function _distributeShelves(col, wingData) {
    const t = wingData ? wingData.thickness : state.thickness;
    const baseY = _columnBaseY(col, wingData);
    const prevY = Array.isArray(col.shelvesY) ? col.shelvesY.slice() : [];
    const hasSplit = _hasActiveSplit(col, baseY, t);
    let numShelves = col.shelves || 0;
    const pin = _getDeskMergePinInfo(col, wingData);

    col.shelvesY = [];

    if (hasSplit) {
        let lower = prevY.filter(y => y < col.splitY).length;
        let upper = prevY.filter(y => y > col.splitY).length;
        if (lower + upper === 0) {
            lower = numShelves;
            upper = 0;
        }
        const h1 = col.splitY - t - (baseY + t);
        const h2 = col.height - t - (col.splitY + t);
        const pinInLower = !!(pin && pin.pinTopY != null && pin.pinTopY < col.splitY);
        const pinInUpper = !!(pin && pin.pinBottomY != null && pin.pinBottomY > col.splitY);

        if (pinInLower) {
            lower = Math.max(0, Math.min(_mergePinMaxShelves(col, wingData, pin, baseY + t, col.splitY - t), lower));
            upper = Math.max(0, Math.min(_maxShelvesInSpan(h2), upper));
            const lowerPrev = prevY.filter(y => y < col.splitY);
            col.shelvesY = _distributeShelvesAroundMergePin(
                col, wingData, pin, lowerPrev, lower, baseY + t, col.splitY - t
            ).concat(_spaceShelvesInSpan(col.splitY + t, h2, upper));
        } else if (pinInUpper) {
            lower = Math.max(0, Math.min(_maxShelvesInSpan(h1), lower));
            upper = Math.max(0, Math.min(_mergePinMaxShelves(col, wingData, pin, col.splitY + t, col.height - t), upper));
            const upperPrev = prevY.filter(y => y > col.splitY);
            col.shelvesY = _spaceShelvesInSpan(baseY + t, h1, lower).concat(
                _distributeShelvesAroundMergePin(
                    col, wingData, pin, upperPrev, upper, col.splitY + t, col.height - t
                )
            );
        } else {
            lower = Math.max(0, Math.min(_maxShelvesInSpan(h1), lower));
            upper = Math.max(0, Math.min(_maxShelvesInSpan(h2), upper));
            col.shelvesY = _spaceShelvesInSpan(baseY + t, h1, lower)
                .concat(_spaceShelvesInSpan(col.splitY + t, h2, upper));
        }
        col.shelves = col.shelvesY.length;
    } else if (pin && (pin.pinBottomY != null || pin.pinTopY != null)) {
        const spanBottom = baseY + t;
        const spanTop = col.height - t;
        const maxS = _mergePinMaxShelves(col, wingData, pin, spanBottom, spanTop);
        numShelves = Math.max(0, Math.min(maxS, numShelves));
        col.shelvesY = _distributeShelvesAroundMergePin(
            col, wingData, pin, prevY, numShelves, spanBottom, spanTop
        );
        col.shelves = col.shelvesY.length;
    } else {
        const innerH = col.height - baseY - (t * 2);
        numShelves = Math.max(0, Math.min(_maxShelvesInSpan(innerH), numShelves));
        col.shelves = numShelves;
        col.shelvesY = _spaceShelvesInSpan(baseY + t, innerH, numShelves);
    }

    _syncCompartmentCount(col, baseY, t);
    if (col._pendingMergePinComp && col._pendingMergePinRow >= 0) {
        const pr = col._pendingMergePinRow;
        while (col.compartments.length <= pr) col.compartments.push(_emptyCompartment());
        col.compartments[pr] = col._pendingMergePinComp;
        delete col._pendingMergePinRow;
        delete col._pendingMergePinComp;
    }
    _clampDrawerCompartments(col, baseY, t);
    if (typeof window._syncStretcherShelfIdxs === 'function') window._syncStretcherShelfIdxs(col);
}

function distributeShelves(col) {
    _distributeShelves(col, null); // uses state.* via getters
}

function distributeColumns(numCols) {
    // Kitchen: each unit is a separate carcass (2 side walls per unit)
    const _kit = state.presetId === 'kitchen';
    const innerWidth = _kit
        ? (state.width - (state.thickness * 2 * numCols))
        : (state.width - (state.thickness * 2) - (state.thickness * (numCols - 1)));

    // For external (side) wings: the first column is hidden behind the center cabinet.
    // It must be at least centerD + 50 cm wide before a second column can appear.
    const activeWingData = state.wings[state.activeWing];
    const wingPos = activeWingData ? (activeWingData.wingPosition || 'side') : null;
    const centerWingData = state.wings.center;
    const centerD = centerWingData ? centerWingData.depth : state.depth;
    const minHiddenColW = (wingPos === 'side' && state.activeWing !== 'center') ? (centerD + 30) : 0;
    // For left wing: hidden column is at the RIGHT (last index) because local X+ → world Z+
    // For right wing: hidden column is at the LEFT (first index, index 0)
    const hiddenColIsLast = (state.activeWing === 'left');

    let colWidths;
    if (minHiddenColW > 0 && numCols > 1) {
        // Hidden column gets at least minHiddenColW; remaining width split evenly
        const hiddenW = Math.max(minHiddenColW, innerWidth / numCols);
        const remainW = innerWidth - hiddenW;
        const otherW = remainW / (numCols - 1);
        if (hiddenColIsLast) {
            colWidths = [...Array(numCols - 1).fill(otherW), hiddenW];
        } else {
            colWidths = [hiddenW, ...Array(numCols - 1).fill(otherW)];
        }
    } else {
        const colWidth = innerWidth / numCols;
        colWidths = Array(numCols).fill(colWidth);
    }

    state.columns = colWidths.map(colWidth => {
        const col = {
            type: 'normal',
            width: colWidth, height: state.globalHeight, shelves: 0, splitY: null, shelvesY: [], compartments: [], doors: [],
            floorOffset: 0,
            topPanel: false,
            sinkPanel: false,
            backType: 'mezuzah',
            backStretchers: { height: 10, count: 1, ys: [] }
        };
        distributeShelves(col);
        return col;
    });
    
    state.activeEditCol = -1;
    state.hoveredColIndex = -1;
    checkSplits();
    if(typeof clearSelection === 'function') clearSelection();
}

window.updateQE = function(field, delta, unit) {
    const cIndex = state.activeEditCol;
    if (cIndex === -1 || !state.columns[cIndex]) return;
    const col = state.columns[cIndex];

    if (field === 'height') {
        const baseY = col.type === 'desk' ? col.deskHeight + col.deskClearance : state.plinthHeight;
        let minH = col.shelves > 0 ? col.shelvesY[col.shelves-1] + MIN_SHELF_GAP + state.thickness : baseY + MIN_SHELF_GAP;
        // Auto-remove splitY for this column if reducing height below split threshold
        if (col.splitY && delta < 0) {
            const splitMinH = col.splitY + MIN_SHELF_GAP + 2*state.thickness;
            const rawDesired = col.height + delta;
            if (rawDesired <= splitMinH) {
                col.splitY = null;
                distributeShelves(col);
            }
        }
        if (col.splitY) minH = Math.max(minH, col.splitY + MIN_SHELF_GAP + 2*state.thickness);
        col.height = Math.max(minH, Math.min(MAX_GLOBAL_HEIGHT, Math.round(col.height + delta)));
    }
    if (field === 'width') {
        if (state.presetId === 'kitchen') {
            // Separate carcasses: grow/shrink the run, do not steal from the neighbor unit
            const newW = Math.round(col.width + delta);
            const kitMin = typeof window._kitMinColW === 'function' ? window._kitMinColW(col) : MIN_COL_WIDTH;
            if (newW >= kitMin) {
                col.width = newW;
                if (typeof window._kitchenCommitRunWidth === 'function') {
                    window._kitchenCommitRunWidth(state.wings[state.activeWing]);
                }
            }
        } else {
            let neighborIndex = (cIndex === state.columns.length - 1) ? cIndex - 1 : cIndex + 1;
            if (neighborIndex >= 0 && neighborIndex < state.columns.length) {
                let neighbor = state.columns[neighborIndex];
                let newW = Math.round(col.width + delta);
                let newNeighborW = Math.round(neighbor.width - delta);
                if (newW >= MIN_COL_WIDTH && newNeighborW >= MIN_COL_WIDTH) {
                    col.width = newW; neighbor.width = newNeighborW;
                }
            }
        }
    }
    if (field === 'shelves') {
        const target = (unit === 'upper') ? 'upper' : 'lower';
        if (_adjustUnitShelves(col, target, delta)) {
            if (typeof clearSelection === 'function') clearSelection();
        }
    }
    checkSplits(); buildCabinet(); calculatePrice(); saveHistoryState();
}

window.updateQEInput = function(field, value, unit) {
    const col = state.columns[state.activeEditCol];
    if (!col) return;
    let val = parseInt(value);
    if(isNaN(val) || state.activeEditCol === -1) return;
    if (field === 'height') updateQE('height', val - col.height);
    else if (field === 'width') updateQE('width', val - col.width);
    else if (field === 'shelves') {
        const counts = getSplitUnitCounts(col);
        if (unit === 'upper' && col.splitY) updateQE('shelves', val - counts.upper, 'upper');
        else if (unit === 'lower' && col.splitY) updateQE('shelves', val - counts.lower, 'lower');
        else updateQE('shelves', val - col.shelves);
    }
}

/** Set column width in cm from the green label above the column. Returns applied width. */
/** Per divider-handle cycle stage: 0 = equal, 1 = left half-door, 2 = right half-door. */
window._colWidthDblCycle = window._colWidthDblCycle || {};

/**
 * Apply column widths by relative weights (keeps total carcass width).
 * weight 1 ≈ single door, weight 2 ≈ double door.
 */
window._applyColumnWidthWeights = function(weights) {
    const cols = state.columns;
    if (!cols || !weights || weights.length !== cols.length) return false;
    const numCols = cols.length;
    const t = state.thickness || 1.7;
    const isKit = state.presetId === 'kitchen';
    const minW = (isKit && window.KIT_MIN_COL_W) ? window.KIT_MIN_COL_W
        : ((typeof MIN_COL_WIDTH !== 'undefined') ? MIN_COL_WIDTH : 1);

    if (isKit) {
        const totalW = weights.reduce(function(s, w) { return s + w; }, 0) || numCols;
        const unit = cols.reduce(function(s, c) { return s + (c.width || 0); }, 0) / totalW;
        cols.forEach(function(c, i) {
            c.width = Math.max(minW, Math.round(unit * weights[i] * 10) / 10);
        });
        if (typeof window._kitchenCommitRunWidth === 'function') {
            window._kitchenCommitRunWidth(state.wings[state.activeWing]);
        }
        return true;
    }

    const innerWidth = state.width - (t * 2) - (t * (numCols - 1));
    const totalW = weights.reduce(function(s, w) { return s + w; }, 0) || numCols;
    let used = 0;
    for (let i = 0; i < numCols; i++) {
        if (i === numCols - 1) {
            cols[i].width = Math.max(minW, Math.round((innerWidth - used) * 10) / 10);
        } else {
            const w = Math.max(minW, Math.round((innerWidth * weights[i] / totalW) * 10) / 10);
            cols[i].width = w;
            used += w;
        }
    }
    const sum = cols.reduce(function(s, c) { return s + c.width; }, 0);
    const drift = Math.round((innerWidth - sum) * 10) / 10;
    if (Math.abs(drift) >= 0.05) {
        cols[numCols - 1].width = Math.max(minW, Math.round((cols[numCols - 1].width + drift) * 10) / 10);
    }
    return true;
};

window._refreshAfterColumnWidthLayout = function() {
    if (typeof buildCabinet === 'function') buildCabinet();
    if (typeof updateCameraView === 'function') updateCameraView();
    if (typeof buildDragHandlesUI === 'function') buildDragHandlesUI();
    if (typeof updateOverlaysPosition === 'function') updateOverlaysPosition();
    if (typeof calculatePrice === 'function') calculatePrice();
    if (typeof saveHistoryState === 'function') saveHistoryState();
};

/**
 * Equalize all column widths (same total cabinet width). Keeps each column's contents.
 */
window._equalizeColumnWidths = function() {
    const cols = state.columns;
    if (!cols || cols.length < 2) return false;
    const weights = cols.map(function() { return 1; });
    window._applyColumnWidthWeights(weights);
    window._refreshAfterColumnWidthLayout();
    if (typeof _showToast === 'function') {
        _showToast('רוחב העמודות שווה בשווה', 2200);
    }
    return true;
};

/**
 * Double-click cycle on a divider between columns[handleIndex] (שמאל) and
 * columns[handleIndex+1] (ימין):
 *   0 → כל העמודות שוות
 *   1 → העמודה השמאלית חצי־דלת, השאר דלת כפולה
 *   2 → העמודה הימנית חצי־דלת, השאר דלת כפולה
 * then repeats.
 */
window._cycleColumnWidthsFromHandle = function(handleIndex) {
    const cols = state.columns;
    if (!cols || cols.length < 2) return false;
    handleIndex = Math.round(Number(handleIndex) || 0);
    if (handleIndex < 0 || handleIndex >= cols.length - 1) return false;

    const cycle = window._colWidthDblCycle;
    let stage = cycle[handleIndex];
    if (stage == null || stage < 0 || stage > 2) stage = 0;
    else stage = (stage + 1) % 3;
    cycle[handleIndex] = stage;

    const n = cols.length;
    const weights = [];
    let toast = '';
    if (stage === 0) {
        for (let i = 0; i < n; i++) weights.push(1);
        toast = 'רוחב העמודות שווה בשווה';
    } else if (stage === 1) {
        // Left of handle = single door (1), rest = double door (2)
        for (let i = 0; i < n; i++) weights.push(i === handleIndex ? 1 : 2);
        toast = 'עמודה שמאלית = דלת אחת, השאר = דלת כפולה';
    } else {
        // Right of handle = single door (1), rest = double door (2)
        for (let i = 0; i < n; i++) weights.push(i === handleIndex + 1 ? 1 : 2);
        toast = 'עמודה ימנית = דלת אחת, השאר = דלת כפולה';
    }

    window._applyColumnWidthWeights(weights);
    window._refreshAfterColumnWidthLayout();
    if (typeof _showToast === 'function') _showToast(toast, 2500);
    return true;
};

window._setColumnWidthCm = function(cIndex, desiredCm) {
    const cols = state.columns;
    if (!cols || cIndex < 0 || cIndex >= cols.length) return null;
    const col = cols[cIndex];
    if (!col) return null;
    const isKit = state.presetId === 'kitchen';
    const minW = (isKit && typeof window._kitMinColW === 'function') ? window._kitMinColW(col)
        : ((typeof MIN_COL_WIDTH !== 'undefined') ? MIN_COL_WIDTH : 20);
    let desired = Math.round(desiredCm);
    if (isNaN(desired)) return Math.round(col.width);
    const t = state.thickness || 1.7;

    if (cols.length === 1 || isKit) {
        // Single column, or kitchen separate carcass: changing width grows/shrinks total run
        // (kitchen must not steal from the neighbor — that crushed adjacent units into double walls)
        desired = Math.max(minW, desired);
        col.width = desired;
        if (isKit && typeof window._kitchenCommitRunWidth === 'function') {
            window._kitchenCommitRunWidth(state.wings[state.activeWing]);
        } else {
            const newTotal = Math.max(40, Math.min(600, desired + t * 2));
            desired = Math.max(minW, Math.round(newTotal - t * 2));
            state.width = desired + t * 2;
            col.width = desired;
            const pill = document.getElementById('dim-pill-width');
            if (pill) pill.value = Math.round(state.width);
            const inp = document.getElementById('inp-num-width');
            if (inp) inp.value = Math.round(state.width);
        }
    } else {
        // Multi-column wardrobe: keep total width — steal/give from neighbor (same as updateQE width)
        let neighborIndex = (cIndex === cols.length - 1) ? cIndex - 1 : cIndex + 1;
        const neighbor = cols[neighborIndex];
        if (!neighbor) return Math.round(col.width);
        const delta = desired - Math.round(col.width);
        let newW = Math.round(col.width + delta);
        let newNeighborW = Math.round(neighbor.width - delta);
        if (newW < minW) {
            newNeighborW -= (minW - newW);
            newW = minW;
        }
        if (newNeighborW < minW) {
            newW -= (minW - newNeighborW);
            newNeighborW = minW;
        }
        if (newW < minW || newNeighborW < minW) return Math.round(col.width);
        col.width = newW;
        neighbor.width = newNeighborW;
        desired = newW;
    }

    checkSplits();
    if (typeof buildCabinet === 'function') buildCabinet();
    if (typeof updateCameraView === 'function') updateCameraView();
    if (typeof calculatePrice === 'function') calculatePrice();
    if (typeof saveHistoryState === 'function') saveHistoryState();
    return desired;
};

/** Set clear width (cm) of a partition sub-cell. Returns applied clear width. */
window._setPartSubWidthCm = function(colIndex, rowIndex, subIdx, desiredCm) {
    const col = state.columns[colIndex];
    if (!col) return null;
    const comp = col.compartments && col.compartments[rowIndex];
    if (!comp || !comp.partition || !Array.isArray(comp.partitions) || !comp.partitions.length) return null;

    const t = state.thickness || 1.7;
    const minW = 8;
    const colW = col.width;
    const n = comp.partitions.length + 1;
    if (subIdx < 0 || subIdx >= n) return null;

    let desired = Math.round(desiredCm);
    if (isNaN(desired)) return null;
    desired = Math.max(minW, desired);

    const clearWidths = () => {
        const b = [0, ...comp.partitions.map(px => colW * px), colW];
        const ws = [];
        for (let si = 0; si < n; si++) {
            const x1 = b[si] + (si === 0 ? 0 : t / 2);
            const x2 = b[si + 1] - (si === n - 1 ? 0 : t / 2);
            ws.push(Math.max(0, x2 - x1));
        }
        return ws;
    };

    if (n === 2) {
        if (subIdx === 0) {
            let partX = desired + t / 2;
            const minPart = minW + t / 2;
            const maxPart = colW - minW - t / 2;
            partX = Math.max(minPart, Math.min(maxPart, partX));
            comp.partitions[0] = partX / colW;
        } else {
            let partX = colW - desired - t / 2;
            const minPart = minW + t / 2;
            const maxPart = colW - minW - t / 2;
            partX = Math.max(minPart, Math.min(maxPart, partX));
            comp.partitions[0] = partX / colW;
        }
    } else if (subIdx < n - 1) {
        const b = [0, ...comp.partitions.map(px => colW * px), colW];
        const x1 = b[subIdx] + (subIdx === 0 ? 0 : t / 2);
        let newB = x1 + desired + t / 2;
        const nextIsLast = (subIdx + 1 === n - 1);
        const rightBound = b[subIdx + 2];
        const maxB = rightBound - (nextIsLast ? 0 : t / 2) - minW - t / 2;
        const minB = x1 + minW + t / 2;
        newB = Math.max(minB, Math.min(maxB, newB));
        comp.partitions[subIdx] = newB / colW;
    } else {
        const b = [0, ...comp.partitions.map(px => colW * px), colW];
        const pi = n - 2;
        let newB = colW - desired - t / 2;
        const farLeft = b[n - 3];
        const x1prev = farLeft + ((n - 3) === 0 ? 0 : t / 2);
        const minB = x1prev + minW + t / 2;
        const maxB = colW - minW - t / 2;
        newB = Math.max(minB, Math.min(maxB, newB));
        comp.partitions[pi] = newB / colW;
    }

    if (typeof checkSplits === 'function') checkSplits();
    if (typeof buildCabinet === 'function') buildCabinet();
    if (typeof updateCameraView === 'function') updateCameraView();
    if (typeof calculatePrice === 'function') calculatePrice();
    if (typeof saveHistoryState === 'function') saveHistoryState();
    return Math.round(clearWidths()[subIdx]);
};

function _columnHasInterior(col) {
    if (!col) return false;
    if ((col.shelves || 0) > 0) return true;
    if (col.type && col.type !== 'normal') return true;
    if (col.floorOffset) return true;
    if (col.topPanel || col.sinkPanel) return true;
    if (col.doors && col.doors.length) return true;
    const comps = col.compartments || [];
    for (let i = 0; i < comps.length; i++) {
        const c = comps[i];
        if (!c) continue;
        if (c.type && c.type !== 'empty') return true;
        if (c.mergeLeft || c.mergeRight) return true;
        if (c.partition || (c.partitions && c.partitions.length)) return true;
    }
    return false;
}

function _cabinetHasColumnInterior() {
    return (state.columns || []).some(_columnHasInterior);
}

function _blankColumn(width, template) {
    const col = {
        type: 'normal',
        width: width,
        height: (template && template.height) || state.globalHeight,
        shelves: 0,
        splitY: (template && template.splitY) || null,
        shelvesY: [],
        compartments: [],
        doors: [],
        floorOffset: 0,
        topPanel: false,
        sinkPanel: false,
        noPlinth: !!(template && template.noPlinth),
        spaceBottomPanel: !!(template && template.spaceBottomPanel),
        backType: (template && template.backType) || 'mezuzah',
        backStretchers: (template && template.backStretchers)
            ? JSON.parse(JSON.stringify(template.backStretchers))
            : { height: 10, count: 1, ys: [] },
        stretcherShelfIdxs: Array.isArray(template && template.stretcherShelfIdxs)
            ? template.stretcherShelfIdxs.slice()
            : [],
        shelfThicknessMm: Array.isArray(template && template.shelfThicknessMm)
            ? template.shelfThicknessMm.slice()
            : [],
        shelfShoe: Array.isArray(template && template.shelfShoe)
            ? template.shelfShoe.map(Boolean)
            : []
    };
    distributeShelves(col);
    return col;
}

function _fixEdgeColumnMerges() {
    const cols = state.columns || [];
    if (!cols.length) return;
    const strip = (col, key) => {
        (col.compartments || []).forEach(c => { if (c) c[key] = false; });
        (col.doors || []).forEach(d => { if (d) d[key] = false; });
    };
    strip(cols[0], 'mergeLeft');
    strip(cols[cols.length - 1], 'mergeRight');
}

function _syncColumnCountInputs(n) {
    n = parseInt(n, 10);
    if (isNaN(n)) return;
    const inp = document.getElementById('inp-columns');
    if (inp) inp.value = n;
    const valEl = document.getElementById('val-columns');
    if (valEl) valEl.innerText = n;
    const mobileVal = document.getElementById('mobile-val-columns');
    if (mobileVal) mobileVal.textContent = n;
    if (typeof window._previewColumnsSlider === 'function') {
        window._previewColumnsSlider(n);
    } else {
        const slider = document.getElementById('dfm-slider-columns');
        if (slider) slider.value = n;
        const dfmVal = document.getElementById('dfm-val-columns');
        if (dfmVal) dfmVal.textContent = n;
        const dfmTlbl = document.getElementById('dfm-tlbl-columns');
        if (dfmTlbl) dfmTlbl.textContent = n;
    }
}

function _applyColumnCountChange(newCount, side, skipSave) {
    newCount = parseInt(newCount, 10);
    const cols = state.columns || [];
    const n = cols.length;
    if (!newCount || newCount === n) {
        _syncColumnCountInputs(n);
        return;
    }

    state.manualPrice = null;
    state.activeEditCol = -1;
    state.hoveredColIndex = -1;

    if (n === 0) {
        distributeColumns(newCount);
    } else if (newCount > n) {
        const add = newCount - n;
        const template = side === 'left' ? cols[0] : cols[n - 1];
        const seedW = (template && template.width) || 40;
        const extras = [];
        for (let i = 0; i < add; i++) extras.push(_blankColumn(seedW, template));
        state.columns = side === 'left' ? extras.concat(cols) : cols.concat(extras);
        _rescaleColumnWidths(state.width);
    } else {
        const remove = Math.min(n - newCount, n - 1);
        state.columns = side === 'left' ? cols.slice(remove) : cols.slice(0, n - remove);
        _rescaleColumnWidths(state.width);
    }

    _fixEdgeColumnMerges();
    _syncColumnCountInputs(state.columns.length);
    if (skipSave) return;
    if (typeof buildCabinet === 'function') buildCabinet();
    if (typeof calculatePrice === 'function') calculatePrice();
    if (typeof saveHistoryState === 'function') saveHistoryState();
}
window._applyColumnCountChange = _applyColumnCountChange;

function _closeColumnSideDialog() {
    const el = document.getElementById('_col-side-dialog');
    if (el) el.remove();
}

window._onColumnSidePick = function(side) {
    const pending = window._pendingColumnCount;
    _closeColumnSideDialog();
    window._pendingColumnCount = null;
    if (!pending) return;
    _applyColumnCountChange(pending.newCount, side);
};

window._cancelColumnSideDialog = function() {
    _closeColumnSideDialog();
    window._pendingColumnCount = null;
    _syncColumnCountInputs((state.columns || []).length);
};

function _askColumnSide(newCount) {
    const current = (state.columns || []).length;
    const isAdd = newCount > current;
    const delta = Math.abs(newCount - current);
    window._pendingColumnCount = { newCount: newCount };

    _closeColumnSideDialog();
    const toast = document.createElement('div');
    toast.id = '_col-side-dialog';
    toast.style.cssText = 'position:fixed;inset:0;z-index:99999;display:flex;align-items:center;justify-content:center;background:rgba(0,0,0,0.45);backdrop-filter:blur(6px);-webkit-backdrop-filter:blur(6px);';

    let title, leftLbl, rightLbl;
    if (isAdd) {
        title = delta === 1 ? 'איפה להוסיף את העמודה?' : `איפה להוסיף ${delta} עמודות?`;
        leftLbl = 'בצד שמאל';
        rightLbl = 'בצד ימין';
    } else {
        title = delta === 1 ? 'איזו עמודה למחוק?' : `מאיזה צד למחוק ${delta} עמודות?`;
        leftLbl = delta === 1 ? 'העמודה השמאלית' : 'מצד שמאל';
        rightLbl = delta === 1 ? 'העמודה הימנית' : 'מצד ימין';
    }

    toast.innerHTML = `
        <div style="background:#1e2840;color:white;padding:32px 36px;border-radius:20px;font-size:1.1rem;font-weight:600;box-shadow:0 8px 48px rgba(0,0,0,0.55);display:flex;flex-direction:column;align-items:center;gap:22px;min-width:300px;max-width:92vw;text-align:center;" onclick="event.stopPropagation()">
            <div style="font-size:1.2rem;font-weight:700;line-height:1.45;">${title}</div>
            <div style="display:flex;gap:12px;width:100%;direction:ltr;">
                <button type="button" onclick="window._onColumnSidePick('left')" style="flex:1;background:rgba(255,255,255,0.12);color:white;border:1px solid rgba(255,255,255,0.22);border-radius:10px;padding:14px 8px;font-size:1.02rem;font-weight:700;cursor:pointer;">${leftLbl}</button>
                <button type="button" onclick="window._onColumnSidePick('right')" style="flex:1;background:rgba(255,255,255,0.12);color:white;border:1px solid rgba(255,255,255,0.22);border-radius:10px;padding:14px 8px;font-size:1.02rem;font-weight:700;cursor:pointer;">${rightLbl}</button>
            </div>
            <button type="button" onclick="window._cancelColumnSideDialog()" style="width:100%;background:transparent;color:rgba(255,255,255,0.75);border:none;padding:6px 0;font-size:0.95rem;font-weight:600;cursor:pointer;">ביטול</button>
        </div>
    `;
    toast.addEventListener('click', () => window._cancelColumnSideDialog());
    document.body.appendChild(toast);
}

window._requestColumnCountChange = function(newCount) {
    newCount = parseInt(newCount, 10);
    if (isNaN(newCount)) return;
    newCount = Math.max(1, Math.min(MAX_COLUMNS, newCount));

    const current = (state.columns || []).length;
    if (newCount === current) {
        _syncColumnCountInputs(current);
        return;
    }

    if (window._pendingColumnCount) {
        _syncColumnCountInputs(current);
        return;
    }

    if (_cabinetHasColumnInterior()) {
        _askColumnSide(newCount);
        return;
    }

    _applyColumnCountChange(newCount, 'right');
};

window.updateColumns = function(delta) {
    const inp = document.getElementById('inp-columns');
    const currentVal = inp ? parseInt(inp.value) : (state.columns || []).length;
    const minVal = inp ? (parseInt(inp.min) || 2) : 2;
    const maxVal = inp ? (parseInt(inp.max) || MAX_COLUMNS) : MAX_COLUMNS;
    const newVal = currentVal + delta;
    if (newVal >= minVal && newVal <= maxVal) {
        window._requestColumnCountChange(newVal);
    }
};

// ---- Rescale existing column widths proportionally when total width changes ----
// Preserves all internal structure (shelves, compartments, doors, splitY, shelvesY).
// After rescaling, shelvesY positions are clamped to remain valid within the new column height.
function _rescaleColumnWidths(newTotalWidth) {
    const t = state.thickness;
    const numCols = state.columns.length;
    const oldInnerWidth = state.columns.reduce((sum, col) => sum + col.width, 0);
    // Kitchen: 2 walls per unit; otherwise outer 2 + (n-1) shared dividers
    const newInnerWidth = (state.presetId === 'kitchen')
        ? (newTotalWidth - t * 2 * numCols)
        : (newTotalWidth - t * 2 - t * (numCols - 1));

    if (oldInnerWidth <= 0 || newInnerWidth <= 0) {
        // Fallback: full redistribute
        distributeColumns(numCols);
        return;
    }

    const ratio = newInnerWidth / oldInnerWidth;

    state.columns.forEach(col => {
        // Rescale column width
        col.width = Math.max(MIN_COL_WIDTH, Math.round(col.width * ratio * 10) / 10);
    });

    // Fix floating-point drift: adjust last column so total inner width is exact
    const actualInner = state.columns.reduce((sum, col) => sum + col.width, 0);
    const drift = Math.round((newInnerWidth - actualInner) * 10) / 10;
    if (Math.abs(drift) > 0.01 && state.columns.length > 0) {
        const lastCol = state.columns[state.columns.length - 1];
        lastCol.width = Math.max(MIN_COL_WIDTH, Math.round((lastCol.width + drift) * 10) / 10);
    }

    // Clamp splitY and shelvesY to remain valid within each column's height
    state.columns.forEach(col => {
        const fo = col.floorOffset || 0;
        const baseY = col.type === 'desk'
            ? (col.deskHeight || 0) + (col.deskClearance || 0)
            : Math.max(state.plinthHeight, fo);
        const maxY = col.height - t * 2 - MIN_SHELF_GAP;

        if (col.splitY && (col.splitY < baseY + t + MIN_SHELF_GAP || col.splitY > maxY)) {
            col.splitY = null;
        }
        if (col.shelvesY && col.shelvesY.length > 0) {
            col.shelvesY = col.shelvesY.filter(y => y > baseY + t && y < col.height - t);
        }
        // Ensure compartments array length matches shelves count
        const numComps = col.shelves + ((col.splitY && col.splitY > baseY + t + MIN_SHELF_GAP) ? 2 : 1);
        while (col.compartments.length < numComps) col.compartments.push({ type: 'empty', count: 2 });
        while (col.compartments.length > numComps) col.compartments.pop();
    });

    checkSplits();
    if (typeof clearSelection === 'function') clearSelection();
}

// ---- Rescale shelf Y positions proportionally when total height changes ----
// Preserves relative shelf positions within each column.
function _rescaleColumnHeights(newHeight) {
    const t = state.thickness;
    state.columns.forEach(col => {
        const oldHeight = col.height;
        const fo = col.floorOffset || 0;
        const oldBaseY = col.type === 'desk'
            ? (col.deskHeight || 0) + (col.deskClearance || 0) + t
            : Math.max(state.plinthHeight + t, fo > 0 ? fo + t : state.plinthHeight + t);
        const newBaseY = col.type === 'desk'
            ? (col.deskHeight || 0) + (col.deskClearance || 0) + t
            : Math.max(state.plinthHeight + t, fo > 0 ? fo + t : state.plinthHeight + t);

        const oldInnerH = oldHeight - t - oldBaseY;
        const newInnerH = newHeight - t - newBaseY;

        col.height = newHeight;

        if (oldInnerH > 0 && newInnerH > 0 && col.shelvesY && col.shelvesY.length > 0) {
            col.shelvesY = col.shelvesY.map(y => {
                const relPos = (y - oldBaseY) / oldInnerH;
                const newY = Math.round((newBaseY + relPos * newInnerH) * 10) / 10;
                return newY;
            }).filter(y => y > newBaseY && y < newHeight - t - MIN_SHELF_GAP);

            // If some shelves were filtered out, trim compartments to match
            const actualShelves = col.shelvesY.length;
            if (actualShelves !== col.shelves) {
                col.shelves = actualShelves;
                const fo2 = col.floorOffset || 0;
                const baseY2 = col.type === 'desk'
                    ? (col.deskHeight || 0) + (col.deskClearance || 0) + t
                    : Math.max(state.plinthHeight + t, fo2 > 0 ? fo2 + t : state.plinthHeight + t);
                const numComps = col.shelves + ((col.splitY && col.splitY > baseY2 + MIN_SHELF_GAP) ? 2 : 1);
                while (col.compartments.length < numComps) col.compartments.push({ type: 'empty', count: 2 });
                while (col.compartments.length > numComps) col.compartments.pop();
            }
        } else if (col.shelvesY && col.shelvesY.length > 0) {
            // Can't rescale — fall back to redistribute
            distributeShelves(col);
        }

        // Rescale splitY proportionally
        if (col.splitY) {
            if (oldInnerH > 0 && newInnerH > 0) {
                const relSplit = (col.splitY - oldBaseY) / oldInnerH;
                col.splitY = Math.round((newBaseY + relSplit * newInnerH) * 10) / 10;
            }
        }
    });
    checkSplits();
}

window.updateDim = function(dim, delta, absoluteValue = null) {
    let val;
    if (absoluteValue !== null) {
        // Kitchen widths are fractional (60 + 2×1.7 walls). parseInt crushed units on every +60.
        val = parseFloat(absoluteValue);
    } else {
        if (dim === 'width') val = state.width + delta;
        if (dim === 'height') val = state.globalHeight + delta;
        if (dim === 'depth') val = state.depth + delta;
        if (dim === 'deskWidth') val = state.desk.width + delta;
    }
    if (isNaN(val)) return;

    state.manualPrice = null;

    if (dim === 'width') {
        // Clamp to room width if set by user
        const _maxW = (window._roomWidth && window._roomWidth > 0) ? window._roomWidth : 600;
        const activeWingData = state.wings[state.activeWing];
        // Kitchen corner stub is a near-zero L anchor — do not force MIN_WARDROBE_WIDTH (10)
        const kitchenCornerEmptyStub = !!(
            state.presetId === 'kitchen' &&
            activeWingData &&
            activeWingData.kitchenCornerL &&
            (!state.columns || state.columns.length === 0)
        );
        const _minW = kitchenCornerEmptyStub ? 0.2 : MIN_WARDROBE_WIDTH;
        val = Math.round(Math.max(_minW, Math.min(_maxW, val)) * 10) / 10;
        state.width = val;
        const _wEl = document.getElementById('inp-width');
        const _wnEl = document.getElementById('inp-num-width');
        if (_wEl) _wEl.value = val;
        if (_wnEl) _wnEl.value = val;

        // For sliding wardrobes: auto-recalculate doors AND columns together
        if (state.presetId === 'sliding') {
            const cw = state.wings.center;
            if (cw && cw.slidingDoor) {
                if (!cw.slidingDoor.manualNumDoors) {
                    cw.slidingDoor.numDoors = _calcSlidingDoorCount(val);
                }
                // Always sync columns to match door count
                _syncSlidingColumns(cw);
                const sdDoorEl = document.getElementById('inp-sd-doors');
                const sdDoorLbl = document.getElementById('val-sd-doors');
                if (sdDoorEl) sdDoorEl.value = cw.slidingDoor.numDoors;
                if (sdDoorLbl) sdDoorLbl.innerText = cw.slidingDoor.numDoors;
                const colInput = document.getElementById('inp-columns');
                const colLbl = document.getElementById('val-columns');
                if (colInput) colInput.value = cw.slidingDoor.numDoors;
                if (colLbl) colLbl.innerText = cw.slidingDoor.numDoors;
            }
        } else if (state.presetId === 'kitchen') {
            // Kitchen units are separate carcasses (+60 / −unit). Do not invent columns or
            // proportionally crush fixed module widths when the run width is edited.
            if (kitchenCornerEmptyStub) {
                // Keep stub width only — do not invent a base unit next to the ר
            } else if (state.columns && state.columns.length) {
                if (typeof window._kitchenWidthFromColumns === 'function') {
                    const snapped = window._kitchenWidthFromColumns(state.columns, state.thickness);
                    if (Math.abs(snapped - val) > 0.05) {
                        // Slider/typed width: keep unit carcasses, snap total to double-wall formula
                        val = snapped;
                        state.width = val;
                        if (_wEl) _wEl.value = val;
                        if (_wnEl) _wnEl.value = val;
                    }
                }
            }
        } else {
            // Normal wardrobe: rescale existing columns proportionally (preserves internal structure)
            const _wingPos = activeWingData ? (activeWingData.wingPosition || 'side') : null;
            const effectiveMaxColW = (_wingPos === 'front' || (_wingPos === 'side' && state.activeWing !== 'center')) ? 160 : MAX_COL_WIDTH;
            const minCols = Math.ceil((state.width - state.thickness*2) / effectiveMaxColW);
            const colInput = document.getElementById('inp-columns');
            if(colInput) colInput.min = minCols;
            if(state.columns.length < minCols) {
                // Add extra columns on the right without wiping existing interiors
                _applyColumnCountChange(minCols, 'right', true);
            } else {
                // Same number of columns — rescale widths proportionally, preserve structure
                _rescaleColumnWidths(val);
            }
        }
    }
    else if (dim === 'height') {
        // Clamp to room height (ceiling) if set by user
        const _maxH = (window._roomHeight && window._roomHeight > 0) ? window._roomHeight : MAX_GLOBAL_HEIGHT;
        val = Math.max(40, Math.min(_maxH, val));
        const oldHeight = state.globalHeight;
        state.globalHeight = val;
        document.getElementById('inp-height').value = val;
        document.getElementById('inp-num-height').value = val;
        // Rescale shelf positions proportionally instead of redistributing from scratch
        _rescaleColumnHeights(val);
        // Melamine frame doors cannot grow past 240 cm
        if (val > oldHeight && typeof window._tallestFramedMelamineDoorCm === 'function' &&
            typeof window._rejectFramedMelamineHeight === 'function') {
            const wing = (typeof getWing === 'function') ? getWing() : state;
            const tallest = window._tallestFramedMelamineDoorCm(wing);
            if (window._rejectFramedMelamineHeight(tallest)) {
                state.globalHeight = oldHeight;
                document.getElementById('inp-height').value = oldHeight;
                document.getElementById('inp-num-height').value = oldHeight;
                _rescaleColumnHeights(oldHeight);
                _syncDimPills();
                if (typeof window._syncAllRangeFills === 'function') window._syncAllRangeFills();
                buildCabinetDebounced(); updateCameraView(); calculatePrice();
                return;
            }
        }
        checkSplits();
    }
    else if (dim === 'depth') {
        val = Math.max(10, Math.min(110, val));
        state.depth = val;
        document.getElementById('inp-depth').value = val;
        document.getElementById('inp-num-depth').value = val;
        // Debounced so dragging the depth slider through shallow values doesn't strip doors on the way.
        clearTimeout(window._applDoorDepthTimer);
        window._applDoorDepthTimer = setTimeout(() => {
            if (typeof window._removeDoorsBlockedByAppliances !== 'function') return;
            if (window._removeDoorsBlockedByAppliances() > 0) {
                if (typeof _showToast === 'function') _showToast('הדלת הוסרה מתא עם מכונת כביסה / מייבש — בעומק הנוכחי המכשיר בולט מחזית הארון', 5000);
                buildCabinet(); calculatePrice();
                if (typeof saveHistoryState === 'function') saveHistoryState();
            }
        }, 700);
    }
    else if (dim === 'deskWidth') {
        val = Math.max(40, Math.min(200, val));
        state.desk.width = val;
        document.getElementById('inp-desk-width').value = val;
        document.getElementById('inp-num-desk-width').value = val;
    }
    _syncDimPills();
    if (typeof window._syncAllRangeFills === 'function') window._syncAllRangeFills();
    buildCabinetDebounced(); updateCameraView(); calculatePrice();
}

function _syncDimPills() {
    const w = getWing();
    const pw = document.getElementById('dim-pill-width');
    const ph = document.getElementById('dim-pill-height');
    const pd = document.getElementById('dim-pill-depth');
    const pp = document.getElementById('dim-pill-plinth');
    const sw = document.getElementById('inp-width');
    const sh = document.getElementById('inp-height');
    const sd = document.getElementById('inp-depth');
    const sp = document.getElementById('inp-plinth-height');
    const roundW = Math.round(state.width || (w && w.width) || 160);
    const roundH = Math.round(state.globalHeight || (w && w.globalHeight) || 240);
    const roundD = Math.round(state.depth || (w && w.depth) || 54);
    const plinthV = parseFloat((state.plinthHeight || (w && w.plinthHeight) || 8.75).toFixed(1));
    if (pw) pw.value = roundW;
    if (ph) ph.value = roundH;
    if (pd) pd.value = roundD;
    if (pp) pp.value = plinthV.toFixed(1);
    if (sw) sw.value = roundW;
    if (sh) sh.value = roundH;
    if (sd) sd.value = roundD;
    if (sp) sp.value = plinthV;
    if (typeof window._syncRangeFill === 'function') {
        [sw, sh, sd, sp].forEach(function(el) { if (el) window._syncRangeFill(el); });
    }
}

window._setPlinthHeight = function(val, skipSave) {
    const v = Math.max(0, Math.min(30, parseFloat(val) || 8.75));
    const w = getWing();
    if (w) w.plinthHeight = v;
    state.plinthHeight = v;
    const pill = document.getElementById('dim-pill-plinth');
    if (pill) pill.value = v.toFixed(1);
    const plinthSlider = document.getElementById('inp-plinth-height');
    if (plinthSlider) {
        plinthSlider.value = v;
        if (typeof window._syncRangeFill === 'function') window._syncRangeFill(plinthSlider);
    }
    state.manualPrice = null;
    buildCabinetDebounced();
    calculatePrice();
    if (!skipSave) saveHistoryState();
};

// ── Side desk drawer count ────────────────────────────────────────────────────
function _autoSideDeskDrawerCount(deskWidth) {
    return (deskWidth || 100) <= 80 ? 1 : 2;
}

function updateSideDeskDrawerCount(delta) {
    const w = getWing();
    if (!w.desk) return;
    const auto = _autoSideDeskDrawerCount(w.desk.width);
    const current = (w.desk.drawerCount != null) ? w.desk.drawerCount : auto;
    const next = Math.max(1, Math.min(4, current + delta));
    w.desk.drawerCount = next;
    setVal('inp-side-desk-drawer-count', next);
    const valEl = document.getElementById('val-side-desk-drawer-count');
    if (valEl) valEl.textContent = next;
    buildCabinetDebounced();
}

function updateSideDeskDrawerCountInput(val) {
    const w = getWing();
    if (!w.desk) return;
    const next = Math.max(1, Math.min(4, parseInt(val) || 1));
    w.desk.drawerCount = next;
    setVal('inp-side-desk-drawer-count', next);
    const valEl = document.getElementById('val-side-desk-drawer-count');
    if (valEl) valEl.textContent = next;
    buildCabinetDebounced();
}

// ── Side desk ↔ wardrobe drawer merge ─────────────────────────────────────────
/** 28mm when desk has no drawers; 17mm (cabinet thickness) when it has drawers. */
const DESK_SURFACE_T_NO_DRAWERS = 2.8;
function _deskSurfaceThickness(hasDrawers, thicknessCm) {
    const t = (thicknessCm != null)
        ? thicknessCm
        : ((typeof state !== 'undefined' && state.thickness) ? state.thickness : 1.7);
    return hasDrawers ? t : DESK_SURFACE_T_NO_DRAWERS;
}
window._deskSurfaceThickness = _deskSurfaceThickness;
/** Internal (column) desk: a כוורת above it shares its bottom board with the desk → one 28mm board. */
function _internalDeskSurfaceT(col, thicknessCm) {
    if (col && col.deskHoneycomb) return DESK_SURFACE_T_NO_DRAWERS;
    return _deskSurfaceThickness(!!(col && col.hasDrawers), thicknessCm);
}
window._internalDeskSurfaceT = _internalDeskSurfaceT;
/** @deprecated use _deskSurfaceThickness — kept as 28mm fallback for no-drawer desks */
const DESK_SURFACE_T = DESK_SURFACE_T_NO_DRAWERS;

function _getDeskDrawerBand(desk) {
    if (!desk) return null;
    const h = Number(desk.height) || 80;
    const dh = Number(desk.drawerHeight) || 12;
    const deskT = _deskSurfaceThickness(!!desk.hasDrawers);
    return {
        top: h,
        surfaceBottom: h - deskT,
        bottom: h - deskT - dh,
        drawerH: dh,
        deskT: deskT
    };
}
window._getDeskDrawerBand = _getDeskDrawerBand;

function _splitDoorsAroundRow(col, row) {
    if (!col || !Array.isArray(col.doors)) return;
    const out = [];
    col.doors.forEach(door => {
        if (!door) return;
        if (door.type === 'empty') { out.push(door); return; }
        if (row < door.startRow || row > door.endRow) { out.push(door); return; }
        if (door.startRow < row) {
            out.push(Object.assign({}, door, { endRow: row - 1 }));
        }
        if (door.endRow > row) {
            out.push(Object.assign({}, door, { startRow: row + 1 }));
        }
    });
    col.doors = out;
}
window._splitDoorsAroundRow = _splitDoorsAroundRow;

function _clearDeskMergeFlags() {
    const desk = state.desk;
    (state.columns || []).forEach(col => {
        (col.compartments || []).forEach(comp => {
            if (comp) delete comp.mergeWithDesk;
        });
    });
    if (desk) {
        desk.mergeDrawers = false;
        desk.mergeColIndex = null;
        desk.mergeRow = null;
        desk.mergeColIndices = null;
    }
}
window._clearDeskMergeFlags = _clearDeskMergeFlags;

function _deskMergeColumnStartY(col) {
    const t = state.thickness;
    const fo = (col && col.floorOffset) || 0;
    if (fo > 0) return fo + t;
    if (col && col.type === 'desk') return col.deskHeight + col.deskClearance + t;
    if (col && col.noPlinth) return t;
    return state.plinthHeight + t;
}

/** Pick an existing compartment to shrink into the desk drawer band (no new shelves). */
function _pickDeskMergeRow(col, band, preferredRows) {
    if (!col || !band || !col.compartments || !col.compartments.length) return -1;
    const bandMid = (band.top + band.bottom) / 2;
    const pref = Array.isArray(preferredRows) ? preferredRows : [];

    let best = -1;
    let bestScore = -Infinity;
    for (let r = 0; r < col.compartments.length; r++) {
        const b = _compartmentBounds(col, r);
        if (b.h < 8) continue;
        const overlap = Math.min(band.top, b.topY) - Math.max(band.bottom, b.bottomY);
        const dist = Math.abs((b.topY + b.bottomY) / 2 - bandMid);
        const comp = col.compartments[r];
        const isDrawer = !!(comp && (comp.type === 'internal_drawers' || comp.type === 'external_drawers'));
        let score = (overlap > 0 ? overlap * 2 : -dist);
        if (b.bottomY <= bandMid && b.topY >= bandMid) score += 80;
        if (isDrawer) score += 25;
        if (pref.indexOf(r) >= 0) score += 100;
        if (score > bestScore) {
            bestScore = score;
            best = r;
        }
    }
    return best;
}

/**
 * Shrink an EXISTING cell to the desk drawer band by moving its current
 * bounding shelves only. Never inserts/deletes shelves (avoids column conflicts).
 * Returns the row index, or -1.
 */
function _ensureDeskBandCell(col, band, preferredRows) {
    if (!col || !band) return -1;
    const t = state.thickness;
    const deskT = (band.deskT != null) ? band.deskT : _deskSurfaceThickness(true);
    const startY = _deskMergeColumnStartY(col);
    const roofY = (col.height || state.globalHeight || 240) - t;
    const minH = (typeof window.MIN_EXTERNAL_DRAWER_CELL_H === 'number')
        ? window.MIN_EXTERNAL_DRAWER_CELL_H : 12;

    let targetBottom = Math.round(band.bottom * 10) / 10;
    let targetTop = Math.round(band.top * 10) / 10;
    targetBottom = Math.max(startY, Math.min(targetBottom, roofY - minH));
    targetTop = Math.max(targetBottom + minH, Math.min(targetTop, roofY));

    const row = _pickDeskMergeRow(col, band, preferredRows);
    if (row < 0) return -1;

    if (!Array.isArray(col.shelvesY)) col.shelvesY = [];

    // Divider list matching _compartmentBounds (shelves + optional קושרת)
    const dividers = [];
    col.shelvesY.forEach((y, idx) => dividers.push({
        y: y, type: 'shelf', idx: idx,
        thick: (typeof window._shelfThicknessCmAt === 'function')
            ? window._shelfThicknessCmAt(col, idx, t)
            : window._shelfThicknessCm(t)
    }));
    if (col.splitY && col.splitY > startY) {
        dividers.push({ y: col.splitY, type: 'split', thick: 2 * t, idx: -1 });
    }
    dividers.sort((a, b) => a.y - b.y);

    const wantBotShelfY = Math.round((targetBottom + t / 2) * 10) / 10;
    const wantTopShelfY = Math.round((targetTop - deskT / 2) * 10) / 10;
    const gap = (typeof MIN_SHELF_GAP === 'number') ? MIN_SHELF_GAP : 5;

    // Bounding shelves of this merge cell must move together — don't block each other.
    const ignoreShelfSet = {};
    if (row > 0) {
        const botDiv0 = dividers[row - 1];
        if (botDiv0 && botDiv0.type === 'shelf' && botDiv0.idx >= 0) ignoreShelfSet[botDiv0.idx] = true;
    }
    if (row < dividers.length) {
        const topDiv0 = dividers[row];
        if (topDiv0 && topDiv0.type === 'shelf' && topDiv0.idx >= 0) ignoreShelfSet[topDiv0.idx] = true;
    }

    const clampShelf = (shelfIdx, desiredY) => {
        if (shelfIdx < 0 || shelfIdx >= col.shelvesY.length) return;
        const cur = col.shelvesY[shelfIdx];
        const obs = [startY + t / 2, roofY - t / 2];
        if (col.splitY) {
            obs.push(col.splitY - t);
            obs.push(col.splitY + t);
        }
        col.shelvesY.forEach((y, i) => {
            if (i !== shelfIdx && !ignoreShelfSet[i]) obs.push(y);
        });
        const below = Math.max.apply(null, obs.filter(y => y < cur - 0.01).concat([startY]));
        const above = Math.min.apply(null, obs.filter(y => y > cur + 0.01).concat([roofY]));
        const limitMin = below + gap + t;
        const limitMax = above - gap - t;
        if (limitMax < limitMin) return;
        col.shelvesY[shelfIdx] = Math.round(Math.max(limitMin, Math.min(limitMax, desiredY)) * 10) / 10;
    };

    // Move only the shelves that already bound this cell — never add new ones
    if (row > 0) {
        const botDiv = dividers[row - 1];
        if (botDiv && botDiv.type === 'shelf' && botDiv.idx >= 0) {
            clampShelf(botDiv.idx, wantBotShelfY);
        }
    }
    if (row < dividers.length) {
        const topDiv = dividers[row];
        if (topDiv && topDiv.type === 'shelf' && topDiv.idx >= 0) {
            clampShelf(topDiv.idx, wantTopShelfY);
        }
    }
    // Re-clamp bottom after top moved (large drawer growth)
    if (row > 0) {
        const botDiv = dividers[row - 1];
        if (botDiv && botDiv.type === 'shelf' && botDiv.idx >= 0) {
            clampShelf(botDiv.idx, wantBotShelfY);
        }
    }

    col.shelves = col.shelvesY.length;
    return row;
}
window._ensureDeskBandCell = _ensureDeskBandCell;
window._pickDeskMergeRow = _pickDeskMergeRow;

/**
 * After desk height / drawerHeight changes while merged: re-align the
 * wardrobe cells that carry mergeWithDesk to the current desk drawer band.
 */
function _resyncDeskMergeBandCells() {
    const desk = state.desk;
    if (!desk || !desk.mergeDrawers || desk.side === 'none' || !desk.hasDrawers) return false;
    const band = _getDeskDrawerBand(desk);
    if (!band) return false;
    const cols = state.columns || [];
    let indices = Array.isArray(desk.mergeColIndices) && desk.mergeColIndices.length
        ? desk.mergeColIndices.slice()
        : (desk.mergeColIndex != null ? [desk.mergeColIndex] : []);
    if (!indices.length) {
        cols.forEach(function(col, i) {
            if ((col.compartments || []).some(function(c) { return c && c.mergeWithDesk; })) {
                indices.push(i);
            }
        });
    }
    if (!indices.length) return false;

    let any = false;
    // Two passes: moving one bounding shelf first frees room for the other
    for (let pass = 0; pass < 2; pass++) {
        indices.forEach(function(ci) {
            const col = cols[ci];
            if (!col) return;
            const preferred = [];
            (col.compartments || []).forEach(function(comp, r) {
                if (comp && comp.mergeWithDesk) preferred.push(r);
            });
            if (!preferred.length && desk.mergeRow != null) preferred.push(desk.mergeRow);
            const row = _ensureDeskBandCell(col, band, preferred);
            if (row < 0 || !col.compartments[row]) return;
            any = true;
            const comp = col.compartments[row];
            comp.mergeWithDesk = true;
            if (comp.type !== 'external_drawers' && comp.type !== 'internal_drawers') {
                comp.type = 'external_drawers';
                comp.count = 1;
            }
            if (ci === (desk.mergeColIndex != null ? desk.mergeColIndex : indices[0])) {
                desk.mergeRow = row;
            }
        });
    }
    return any;
}
window._resyncDeskMergeBandCells = _resyncDeskMergeBandCells;

function _syncDeskMergeUI() {
    const rowEl = document.getElementById('side-desk-merge-row');
    const btn = document.getElementById('btn-desk-merge-drawers');
    const label = document.getElementById('btn-desk-merge-drawers-label');
    const desk = state.desk;
    if (!rowEl) return;
    const show = !!(desk && desk.side !== 'none' && desk.hasDrawers);
    rowEl.style.display = show ? 'block' : 'none';
    if (!show) return;
    const merged = !!desk.mergeDrawers;
    if (btn) btn.classList.toggle('active', merged);
    if (label) label.textContent = merged ? 'בטל מיזוג מגירות' : 'מזג מגירה עם הארון';
}
window._syncDeskMergeUI = _syncDeskMergeUI;

function toggleDeskDrawerMerge() {
    const desk = state.desk;
    if (!desk || desk.side === 'none') return;
    if (!desk.hasDrawers) {
        if (typeof _showToast === 'function') _showToast('יש להפעיל מגירות בשולחן לפני המיזוג', 3000);
        return;
    }
    if (desk.mergeDrawers) {
        _clearDeskMergeFlags();
        _syncDeskMergeUI();
        buildCabinet(); calculatePrice(); saveHistoryState();
        return;
    }

    const cols = state.columns;
    if (!cols || !cols.length) {
        if (typeof _showToast === 'function') _showToast('אין עמודות בארון למיזוג', 3000);
        return;
    }

    // Keep desk height / drawerHeight as-is — shrink an existing edge cell to match
    const band = _getDeskDrawerBand(desk);
    const edgeIdx = desk.side === 'left' ? 0 : cols.length - 1;
    const edgeCol = cols[edgeIdx];
    const preferred = (state.selection && state.selection.colIndex === edgeIdx)
        ? (state.selection.rows || []).slice()
        : [];
    const mergeRow = _ensureDeskBandCell(edgeCol, band, preferred);
    if (mergeRow < 0 || !edgeCol.compartments[mergeRow]) {
        if (typeof _showToast === 'function') {
            _showToast('בחר תא בעמודת הקצה הצמודה לשולחן (עם מדפים קיימים) למיזוג', 4000);
        }
        return;
    }

    const colIndices = [edgeIdx];
    const dir = desk.side === 'left' ? 1 : -1;
    let next = edgeIdx + dir;
    while (next >= 0 && next < cols.length && colIndices.length < 3) {
        const ncol = cols[next];
        let nearDrawer = false;
        for (let r = 0; r < (ncol.compartments || []).length; r++) {
            const c = ncol.compartments[r];
            if (!c || (c.type !== 'internal_drawers' && c.type !== 'external_drawers')) continue;
            const b = _compartmentBounds(ncol, r);
            const overlap = Math.min(band.top, b.topY) - Math.max(band.bottom, b.bottomY);
            if (overlap > 4) { nearDrawer = true; break; }
        }
        if (!nearDrawer) break;
        _ensureDeskBandCell(ncol, band, [mergeRow]);
        colIndices.push(next);
        next += dir;
    }
    colIndices.sort((a, b) => a - b);

    colIndices.forEach(ci => {
        const col = cols[ci];
        // Prefer same row index after shrink (row count unchanged — we only moved shelves)
        let row = (ci === edgeIdx) ? mergeRow : mergeRow;
        if (!col.compartments[row] || row >= col.compartments.length) {
            row = _pickDeskMergeRow(col, band, [mergeRow]);
        }
        if (row < 0) return;
        const comp = col.compartments[row];
        if (!comp) return;
        comp.type = 'external_drawers';
        comp.count = 1;
        comp.mergeWithDesk = true;
        _splitDoorsAroundRow(col, row);
    });

    desk.mergeDrawers = true;
    desk.mergeColIndex = edgeIdx;
    desk.mergeRow = mergeRow;
    desk.mergeColIndices = colIndices.slice();

    _syncDeskMergeUI();
    buildCabinet(); calculatePrice(); saveHistoryState();
    if (typeof _showToast === 'function') {
        _showToast('התא הקיים כווץ לגובה מגירת השולחן ומוזג', 2800);
    }
}
window.toggleDeskDrawerMerge = toggleDeskDrawerMerge;

/** Soft check only — never rewrite shelves on rebuild (that fought manual shelf edits). */
function _revalidateDeskMerge() {
    const desk = state.desk;
    if (!desk || !desk.mergeDrawers) return false;
    let any = false;
    (state.columns || []).forEach(col => {
        (col.compartments || []).forEach(comp => {
            if (comp && comp.mergeWithDesk &&
                (comp.type === 'external_drawers' || comp.type === 'internal_drawers')) {
                any = true;
            }
        });
    });
    if (!any) {
        _clearDeskMergeFlags();
        return true;
    }
    return false;
}
window._revalidateDeskMerge = _revalidateDeskMerge;

// ── Default pricing config ────────────────────────────────────────────────────
var DEFAULT_PRICING_CONFIG = {
    pricingMode: 'ranges',
    sqmPrice: 800, sqmPriceNonMel: 1040,
    lmPrice: 1200, lmPriceNonMel: 1560,
    lmHeightBase: 1200, lmHeightBaseNonMel: 1560,
    lmHeightThresholdCm: 240, lmHeightStepCm: 30, lmHeightStepPct: 0.10,
    materialsBoardPrice: 400, materialsBoardsPerSqm: 1.4, materialsMultiplier: 1.4,
    profitMultiplier: 1.8,
    installPricePerUnit: 110, installUnitCm: 42.5, installHeightSurcharge: 0.20,
    heightSurcharge: 0.20, depthSurcharge: 0.20, depthSurchargeFromCm: 54, sandwichSurcharge: 0.15,
    cabinetTypes: [
        { id: 'maya', label: 'צוקל נסתר', engine: 'maya' },
        { id: 'c9', label: 'צוקל רגיל', engine: 'c9' },
        { id: 'regalim', label: 'ארון על רגליים', engine: 'regalim' },
        { id: 'custom_size', label: 'ארון לפי מידה', engine: 'custom_size' },
        { id: 'sliding', label: 'ארון הזזה', engine: 'sliding' }
    ],
    ranges: {
        c9:      { melamine: {80:970, 120:1340,160:1500,200:1870,240:2250}, nonMelamine: {80:1250,120:1600,160:1945,200:2433,240:2920} },
        regalim: { melamine: {80:1050,120:1462,160:1658,200:2073,240:2487}, nonMelamine: {80:1360,120:1900,160:2155,200:2700,240:3233} },
        maya:    { melamine: {40:675,80:1050,120:1462,160:1658,200:2073,240:2487}, nonMelamine: {40:830,80:1360,120:1900,160:2155,200:2700,240:3233} }
    },
    extras: {
        internalDrawer: 150, shoeDrawer: 150, externalDrawer: 200,
        openCell: 400, openCell34: 600, openCell5: 800, partition: 150,
        shelfFreePerMeter: 3, extraShelfMel: 60, extraShelfNonMel: 80,
        shelf28mm: 60,
        deskUnit: 900,
        doorFramedMel: 80, doorGlassMel: 400, doorGlassBlack: 600, doorMirror: 350,
        deskMirror: 400,
        upperUnit160: 600, upperUnit240: 900, upperUnitPerCm: 3.75,
        cornerDrawers3: 832, cornerDrawers4: 907, cornerDrawerExtra: 200,
        cornerDesk: 900, fullCornerBase: 2800, fullCornerShelf: 120,
        wingConnection: 400,
        sideCabMel: 12, sideCabNonMel: 15, sideCabDoors: 300,
        slidingBase: 800, slidingDoor: 350, slidingGlass: 200, slidingMirror: 350,
        slidingGold: 80, slidingBlack: 50, slidingHeightSurcharge: 0.15,
        nickelLegPrice: 100,
        ledPair: 650, sorbet: 170, touchHandle: 30,
        customSizeMel: 1200, customSizeSandwich: 1500, customSizeMdf: 1400,
        c9RecessedSurcharge: 150, c9LegsSurcharge: 250,
        topPanelPerCm: 8,
        closuresCustomer: 750, closuresInstall: 500,
        backPanelClearanceCost: 350
    },
    customExtras: [],
    stockMaterials: [],
    hingeTypes: [
        { id: 'std', name: 'ציר רגיל', price: 25 },
        { id: 'soft', name: 'ציר טריקה שקטה', price: 45 }
    ]
};
window.DEFAULT_PRICING_CONFIG = DEFAULT_PRICING_CONFIG;

/** Blank personal list — carpenters start here until they save their own prices. */
function _buildEmptyPricingConfig() {
    if (window.PricingCore && typeof window.PricingCore.emptyConfig === 'function') {
        return window.PricingCore.emptyConfig();
    }
    var e = JSON.parse(JSON.stringify(DEFAULT_PRICING_CONFIG));
    e.pricingMode = 'materials';
    e.sqmPrice = 0; e.sqmPriceNonMel = 0;
    e.lmPrice = 0; e.lmPriceNonMel = 0;
    e.lmHeightBase = 0; e.lmHeightBaseNonMel = 0;
    e.materialsBoardPrice = 400; e.materialsBoardsPerSqm = 1.4;
    e.materialsMultiplier = 1.4; // בלאי — keep usable for sheet-based costing
    e.installPricePerUnit = 0;
    e.heightSurcharge = 0; e.depthSurcharge = 0; e.sandwichSurcharge = 0;
    e.installHeightSurcharge = 0;
    Object.keys(e.ranges || {}).forEach(function(engine) {
        ['melamine', 'nonMelamine'].forEach(function(mat) {
            var map = (e.ranges[engine] && e.ranges[engine][mat]) || {};
            Object.keys(map).forEach(function(w) { map[w] = 0; });
        });
    });
    Object.keys(e.extras || {}).forEach(function(k) { e.extras[k] = 0; });
    e.customExtras = [];
    e.stockMaterials = [];
    e.hingeTypes = [
        { id: 'std', name: 'ציר רגיל', price: 0 },
        { id: 'soft', name: 'ציר טריקה שקטה', price: 0 }
    ];
    return e;
}
window.EMPTY_PRICING_CONFIG = _buildEmptyPricingConfig();

function _isCarpenterPricingUser() {
    var ut = window._plan && window._plan.userType;
    if (ut === 'carpenter') return true;
    // Trial / free fallback is carpenter-typed
    if (ut === 'company' || ut === 'designer') return false;
    return !!(window._features && window._features.canEditPricing === true && window._features.showCostPricing === true);
}

function _getPricingCfg() {
    if (window._pricingConfig) return window._pricingConfig;
    if (_isCarpenterPricingUser()) {
        return window.EMPTY_PRICING_CONFIG || _buildEmptyPricingConfig();
    }
    return DEFAULT_PRICING_CONFIG;
}
window._isCarpenterPricingUser = _isCarpenterPricingUser;
window._getEmptyPricingConfig = _buildEmptyPricingConfig;

function _priceNum(v, fb) {
    if (v === '' || v == null) return fb;
    var n = Number(v);
    return isFinite(n) ? n : fb;
}

/** Honeycomb block cost by its height (cm): up to 60 / 61-120 / above 120. */
function _openCellBlockPrice(ex, heightCm) {
    if (heightCm > 120) return _priceNum(ex.openCell5, 800);
    if (heightCm > 60) return _priceNum(ex.openCell34, 600);
    return _priceNum(ex.openCell, 400);
}

function _pricingRangeKey(cfg, engine, typeId) {
    const cfgR = (cfg && cfg.ranges) || DEFAULT_PRICING_CONFIG.ranges;
    const types = (cfg && Array.isArray(cfg.cabinetTypes)) ? cfg.cabinetTypes : [];
    if (typeId && cfgR[typeId]) {
        const own = types.find(function(t) { return t && t.id === typeId; });
        if (own && (own.engine === engine || (engine === 'c9' && own.engine === 'ab2_nohoney'))) return typeId;
    }
    const hit = types.find(function(t) {
        return t && t.engine !== 'sliding' && (t.engine === engine || t.id === engine) && cfgR[t.id];
    });
    if (hit) return hit.id;
    if (cfgR[engine]) return engine;
    if (engine === 'ab2_nohoney') {
        const c9t = types.find(function(t) { return t && t.engine === 'c9' && cfgR[t.id]; });
        if (c9t) return c9t.id;
        if (cfgR.c9) return 'c9';
    }
    const first = types.find(function(t) { return t && t.engine !== 'sliding' && cfgR[t.id]; });
    if (first) return first.id;
    const keys = Object.keys(cfgR).filter(function(k) {
        return k !== 'melamine' && k !== 'nonMelamine' && k !== 'sliding' && k !== 'other';
    });
    if (cfgR.maya && (!keys.length || keys.indexOf('maya') !== -1)) return 'maya';
    return keys[0] || 'maya';
}

/** Price from a width table: the nearest listed width at or above ww; beyond the widest entry, scale linearly. Zero/empty cells are skipped. */
function _rangeTablePrice(rt, ww, engine) {
    if (!rt) return null;
    if (ww <= 40 && (engine === 'maya' || engine === 'c9')) {
        const p40 = _priceNum(rt['40'], 0);
        if (p40 > 0) return p40;
        const p80 = _priceNum(rt['80'], 0);
        if (p80 > 0) return p80 / 2 + 150;
    }
    const widths = Object.keys(rt).map(Number)
        .filter(function(w) { return w > 0 && isFinite(w) && _priceNum(rt[w], 0) > 0; })
        .sort(function(a, b) { return a - b; });
    if (!widths.length) return null;
    for (let i = 0; i < widths.length; i++) {
        if (ww <= widths[i]) return _priceNum(rt[widths[i]], 0);
    }
    const maxW = widths[widths.length - 1];
    return (_priceNum(rt[maxW], 0) / maxW) * ww;
}

function _calcWingBasePrice(cfg, ww, wh, wd, wMelamine, wEffectiveModel, wTypeId, opts) {
    opts = opts || {};
    const mode  = cfg.pricingMode || 'ranges';
    const hS    = cfg.heightSurcharge != null ? cfg.heightSurcharge : 0.20;
    const dS    = cfg.depthSurcharge  != null ? cfg.depthSurcharge  : 0.20;
    const dFrom = _priceNum(cfg.depthSurchargeFromCm, 54);
    const ex = cfg.extras || DEFAULT_PRICING_CONFIG.extras;

    // ארון לפי מידה: volume × rate (no height/depth % surcharges)
    if (wEffectiveModel === 'custom_size') {
        const mat = opts.boardMaterial || (wMelamine ? 'melamine' : 'sandwich');
        let rate;
        if (mat === 'melamine') rate = _priceNum(ex.customSizeMel, 1200);
        else if (mat === 'mdf') rate = _priceNum(ex.customSizeMdf, 1400);
        else rate = _priceNum(ex.customSizeSandwich, 1500);
        return (ww / 100) * (wh / 100) * (wd / 100) * rate;
    }

    const _addPlinthExtras = function(bp) {
        if (wEffectiveModel === 'c9') {
            const ps = opts.plinthStyle || 'regular';
            if (ps === 'recessed') bp += _priceNum(ex.c9RecessedSurcharge, 150);
            else if (ps === 'legs') bp += _priceNum(ex.c9LegsSurcharge, 250);
        } else if (wEffectiveModel === 'regalim') {
            const legCount = ww <= 110 ? 4 : ww <= 180 ? 6 : 8;
            bp += legCount * _priceNum(ex.nickelLegPrice, 100);
        }
        return bp;
    };

    if (mode === 'sqm') {
        const p = wMelamine ? _priceNum(cfg.sqmPrice, 800) : _priceNum(cfg.sqmPriceNonMel, _priceNum(cfg.sqmPrice, 800) * 1.3);
        let bp = p*(ww/100)*(wh/100); if (wd > dFrom) bp *= (1 + dS);
        return _addPlinthExtras(bp);
    }
    if (mode === 'lm') {
        const p = wMelamine ? _priceNum(cfg.lmPrice, 1200) : _priceNum(cfg.lmPriceNonMel, _priceNum(cfg.lmPrice, 1200) * 1.3);
        let bp = p*(ww/100); if(wh>=241) bp*=(1+hS); if (wd > dFrom) bp *= (1 + dS);
        return _addPlinthExtras(bp);
    }
    if (mode === 'lm_height') {
        const base  = wMelamine ? _priceNum(cfg.lmHeightBase, 1200) : _priceNum(cfg.lmHeightBaseNonMel, _priceNum(cfg.lmHeightBase, 1200) * 1.3);
        const steps = Math.max(0, Math.floor((wh-_priceNum(cfg.lmHeightThresholdCm, 240))/_priceNum(cfg.lmHeightStepCm, 30)));
        let bp = base*(ww/100)*(1+steps*_priceNum(cfg.lmHeightStepPct, 0.10));
        if (wd > dFrom) bp *= (1 + dS);
        return _addPlinthExtras(bp);
    }
    if (mode === 'materials') {
        let bp;
        const matKey = opts.matKey || opts.materialKey || null;
        const sheetType = opts.sheetType || opts.boardMaterial || null;
        if (window.PricingCore && typeof window.PricingCore.materialsFaceCost === 'function') {
            bp = window.PricingCore.materialsFaceCost(cfg, ww, wh, matKey, sheetType);
        } else {
            const sqm = (ww / 100) * (wh / 100);
            let mult = _priceNum(cfg.materialsMultiplier, 1.4);
            if (mult <= 0) mult = 1;
            let stock = null;
            if (window.PricingCore && typeof window.PricingCore.findStockMaterial === 'function') {
                stock = window.PricingCore.findStockMaterial(cfg, matKey, sheetType);
            } else {
                const stockList = (cfg.stockMaterials || []);
                const want = sheetType ? String(sheetType).toLowerCase() : null;
                stock = matKey ? (stockList.find(function(x) {
                    return x && x.key === matKey && (!want || String(x.sheetType || 'melamine').toLowerCase() === want);
                }) || stockList.find(function(x) { return x && x.key === matKey; })) : null;
            }
            if (stock && _priceNum(stock.sheetPrice, 0) > 0) {
                const fb = (window.PricingCore && typeof window.PricingCore.sheetSizeForMat === 'function')
                    ? window.PricingCore.sheetSizeForMat(matKey)
                    : { w: 2750, h: 1220 };
                const sw = Math.max(100, _priceNum(stock.sheetW, fb.w)) / 1000;
                const sh = Math.max(100, _priceNum(stock.sheetH, fb.h)) / 1000;
                bp = sqm * (_priceNum(stock.sheetPrice, 0) / Math.max(0.01, sw * sh)) * mult;
            } else {
                bp = sqm * _priceNum(cfg.materialsBoardsPerSqm, 1.4) * _priceNum(cfg.materialsBoardPrice, 400) * mult;
            }
        }
        // materials: no depth % — depth is already in parts/sheets
        return _addPlinthExtras(bp);
    }
    // ranges
    const cfgR = cfg.ranges || DEFAULT_PRICING_CONFIG.ranges;
    let rt;
    if (cfgR.melamine && !cfgR.maya && !cfgR.c9) {
        rt = wMelamine ? cfgR.melamine : (cfgR.nonMelamine||cfgR.melamine);
    } else {
        const mk = _pricingRangeKey(cfg, wEffectiveModel, wTypeId);
        const mr = cfgR[mk] || DEFAULT_PRICING_CONFIG.ranges.maya || DEFAULT_PRICING_CONFIG.ranges.c9;
        rt = wMelamine ? mr.melamine : (mr.nonMelamine||mr.melamine);
        // C9 up to 80 cm is priced from the Maya table, except for an additional C9-built type that has its own table.
        if (wEffectiveModel === 'c9' && ww <= 80 && cfgR.maya && mk === _pricingRangeKey(cfg, wEffectiveModel)) {
            rt = (wMelamine ? cfgR.maya.melamine : (cfgR.maya.nonMelamine || cfgR.maya.melamine)) || rt;
        }
    }
    let bp = _rangeTablePrice(rt, ww, wEffectiveModel);
    // All-zero / empty carpenter price lists must stay at 0 — do not fall back to built-in defaults.
    if (bp == null) bp = 0;
    if (wh >= 241) bp *= (1 + hS);
    if (wd > dFrom) bp *= (1 + dS);
    // C9 plinth-style cost adders (before profit)
    if (wEffectiveModel === 'c9') {
        const ps = opts.plinthStyle || 'regular';
        if (ps === 'recessed') bp += _priceNum(ex.c9RecessedSurcharge, 150);
        else if (ps === 'legs') bp += _priceNum(ex.c9LegsSurcharge, 250);
    }
    return bp;
}

var SANDWICH_COLORS = new Set(['2025','2044','2041','456','2024','2049','2062','2047','7180','c3110','2040','2020']);

function _calcIncludedShelves(ww, wh, wModel) {
    const isC9Like = (wModel === 'c9' || wModel === 'ab2_nohoney') && ww > 80;
    let allowed = 0;
    if (!isC9Like) {
        if (ww <= 80) allowed = 5; else if (ww <= 160) allowed = 8; else allowed = 13;
    } else {
        if (ww <= 80) allowed = 2; else if (ww <= 160) allowed = 7; else allowed = 12;
    }
    if (ww > 240) allowed += Math.ceil((ww - 240) / 80) * 5;
    if (wh > 240) allowed += Math.ceil(ww / 80);
    return allowed;
}

function _calcAllowedShelves(cfg, ww, wh, wModel) {
    const mode = cfg.pricingMode || 'ranges';
    const ex = cfg.extras || DEFAULT_PRICING_CONFIG.extras;
    if (mode === 'ranges') return _calcIncludedShelves(ww, wh, wModel);
    const freePerM = ex.shelfFreePerMeter != null ? ex.shelfFreePerMeter : 3;
    return Math.round(freePerM * (ww / 100));
}

function _calcWingInstallPrice(cfg, ww, wh) {
    const instUnit = _priceNum(cfg.installUnitCm, 42.5);
    const instPer  = _priceNum(cfg.installPricePerUnit, 110);
    const instHS   = cfg.installHeightSurcharge != null ? cfg.installHeightSurcharge : 0.20;
    let inst = Math.ceil(ww / instUnit) * instPer;
    if (wh > 240) inst *= (1 + instHS);
    return Math.round(inst);
}

function _cornerUnitCost(ex, cu) {
    if (cu.type === 'desk') return _priceNum(ex.cornerDesk, 900);
    const n = cu.drawerCount || 4;
    if (n <= 3) return _priceNum(ex.cornerDrawers3, 832);
    if (n === 4) return _priceNum(ex.cornerDrawers4, 907);
    return _priceNum(ex.cornerDrawers4, 907) + (n - 4) * _priceNum(ex.cornerDrawerExtra, 200);
}

function _calcWingCost(cfg, wing, opts) {
    opts = opts || {};
    const skipBase = !!opts.skipBase; // materials nest already priced all wood sheets
    const skipWoodExtras = !!opts.skipWoodExtras; // shelves etc. already in nest
    const ex  = cfg.extras || DEFAULT_PRICING_CONFIG.extras;
        const ww = wing.width, wh = wing.globalHeight, wd = wing.depth;
        const wMelamine = wing.boardMaterial === 'melamine';
    const sandwichPct = cfg.sandwichSurcharge != null ? cfg.sandwichSurcharge : 0.15;

    if (state.presetId === 'writing-desk') {
        const wd = wing.writingDesk || {};
        let cost = _priceNum(ex.deskUnit, 900);
        if (wd.hasDrawers !== false) {
            const n = wd.drawerCount != null ? wd.drawerCount : ((ww || 120) <= 80 ? 1 : 2);
            cost += n * _priceNum(ex.internalDrawer, 150);
        }
        if (SANDWICH_COLORS.has(wing.materialBody)) cost *= (1 + sandwichPct);
        return cost;
    }

    if (state.presetId === 'floating-shelf') {
        // Area-based board cost (₪ / m²) with a small base for cutting/handling
        const areaM2 = Math.max(0.02, ((ww || 80) * (wd || 30)) / 10000);
        let cost = _priceNum(ex.floatingShelfBase, 80) + areaM2 * _priceNum(ex.floatingShelfPerM2, 350);
        const thickMm = (wing.floatingShelf && wing.floatingShelf.thicknessMm) || Math.round((wh || 1.7) * 10);
        if (thickMm >= 25) cost += _priceNum(ex.floatingShelfThickSurcharge, 40);
        if (SANDWICH_COLORS.has(wing.materialBody)) cost *= (1 + sandwichPct);
        return cost;
    }

    if (state.presetId === 'space-appliance') {
        // Visual appliance in the room — no cabinet wood cost (client supplies the machine)
        return _priceNum(ex.spaceApplianceCost, 0);
    }

    if (state.presetId === 'corner-unit') {
        let cost = _cornerUnitCost(ex, wing.corner || {});
        if (SANDWICH_COLORS.has(wing.materialBody)) cost *= (1 + sandwichPct);
        return cost;
    }

        const wModel = wing.cabinetModel || 'maya';
    const wEffectiveModel = wModel === 'ab2_nohoney' ? 'c9' : wModel;
    const wPlinthStyle = wing.plinthStyle || (typeof window._inferPlinthStyle === 'function'
        ? window._inferPlinthStyle(wing) : 'regular');

    let basePrice = 0;
    const materialsMode = (cfg.pricingMode || 'ranges') === 'materials';
    if (!skipBase) {
        basePrice = _calcWingBasePrice(cfg, ww, wh, wd, wMelamine, wEffectiveModel, wing.cabinetTypeId, {
            boardMaterial: wing.boardMaterial,
            plinthStyle: wPlinthStyle,
            matKey: wing.materialBody || null
        });
        // Sandwich % only for non-materials modes (materials use sheet prices per color)
        if (!materialsMode && SANDWICH_COLORS.has(wing.materialBody)) basePrice *= (1 + sandwichPct);
        // Standalone regalim / C9 plinth extras are already inside _calcWingBasePrice for all modes.
    } else if (wEffectiveModel === 'c9' || wEffectiveModel === 'regalim') {
        // Nest covers wood only — keep flat plinth/legs adders
        if (wEffectiveModel === 'c9') {
            const ps = wPlinthStyle || 'regular';
            if (ps === 'recessed') basePrice += _priceNum(ex.c9RecessedSurcharge, 150);
            else if (ps === 'legs') basePrice += _priceNum(ex.c9LegsSurcharge, 250);
        } else {
            const legCount = ww <= 110 ? 4 : ww <= 180 ? 6 : 8;
            basePrice += legCount * _priceNum(ex.nickelLegPrice, 100);
        }
    }

        let finalCost = basePrice;

    const allowedShelves = _calcAllowedShelves(cfg, ww, wh, wModel);
        let actualShelves = 0;
        wing.columns.forEach(col => { actualShelves += (col.shelves||0); });
        if (!skipWoodExtras && actualShelves > allowedShelves)
        finalCost += (actualShelves-allowedShelves) * (wMelamine ? _priceNum(ex.extraShelfMel, 60) : _priceNum(ex.extraShelfNonMel, 80));

        // Per-shelf upgrade to 28 mm (flat adder on top of base / nest)
        {
            let n28 = 0;
            (wing.columns || []).forEach(function(col) {
                const n = Array.isArray(col && col.shelvesY) ? col.shelvesY.length : (col && col.shelves) || 0;
                for (let i = 0; i < n; i++) {
                    if (typeof window._shelfThicknessMmAt === 'function' &&
                        window._shelfThicknessMmAt(col, i) === 28) n28++;
                }
            });
            if (n28 > 0) finalCost += n28 * _priceNum(ex.shelf28mm, 60);
        }

        let hasAnyDesk = (wing.desk && wing.desk.side !== 'none') || wing.columns.some(col => col.type === 'desk');
    if (hasAnyDesk) finalCost += _priceNum(ex.deskUnit, 900);

    // Honeycomb priced per unit, tiered by size (≤60 / 61-120 / >120 cm): a single-column
    // block by its height, a unit merged across columns (same type + same Y band, like the
    // 3D engine) by the larger of its height and total width.
    const openCellColBlocks = [];
    let extraOpenCellUnits = 0;
    let partitionBlocks = 0, sorbets = 0, extDrawerFronts = 0;
    wing.columns.forEach((col, ci) => {
        const colBlocks = openCellColBlocks[ci] = [];
        let cur = null;
        col.compartments.forEach((comp, r) => {
            if (comp.type === 'internal_drawers') finalCost += comp.count*_priceNum(ex.internalDrawer, 150);
            else if (comp.type === 'shoe_drawers') finalCost += (comp.count || 1) * _priceNum(ex.shoeDrawer, 150);
            else if (comp.type === 'external_drawers') { finalCost += comp.count*_priceNum(ex.externalDrawer, 200); extDrawerFronts += comp.count || 0; }
            else if (comp.type === 'sorbet') sorbets++;
            if (comp && comp.partition && Array.isArray(comp.subCells)) {
                comp.subCells.forEach(sub => {
                    if (!sub || !Array.isArray(sub.zonesType)) return;
                    sub.zonesType.forEach((zt, z) => {
                        const n = (Array.isArray(sub.zonesDrawerCount) && sub.zonesDrawerCount[z] > 0)
                            ? sub.zonesDrawerCount[z]
                            : (sub.count || 1);
                        if (zt === 'internal_drawers') finalCost += n * _priceNum(ex.internalDrawer, 150);
                        else if (zt === 'shoe_drawers') finalCost += n * _priceNum(ex.shoeDrawer, 150);
                        else if (zt === 'external_drawers') { finalCost += n * _priceNum(ex.externalDrawer, 200); extDrawerFronts += n; }
                        else if (zt === 'sorbet') sorbets++;
                    });
                });
            }
            if (comp && (comp.type==='open_cell'||comp.type==='side_open_cell')) {
                const b = _compartmentBounds(col, r, wing);
                if (!cur || cur.type !== comp.type) {
                    cur = { type: comp.type, startR: r, endR: r, bottomY: b.bottomY, topY: b.topY };
                    colBlocks.push(cur);
                }
                cur.endR = r;
                cur.topY = b.topY;
            } else { cur = null; }
                if (comp && comp.partition) { partitionBlocks += Array.isArray(comp.partitions)?comp.partitions.length:1; }
            });
        if (col.type === 'desk' && col.deskHoneycomb) extraOpenCellUnits++;
    });
    const openCellSizes = [];
    const _ocMatch = (a, b) => a.type === b.type &&
        Math.abs(a.bottomY - b.bottomY) <= 0.5 && Math.abs(a.topY - b.topY) <= 0.5;
    openCellColBlocks.forEach((blocks, ci) => blocks.forEach(blk => {
        if (blk.merged) return;
        let width = wing.columns[ci].width || 0, spanCols = 1, walk = blk, wc = ci;
        while (wc + 1 < openCellColBlocks.length &&
               !_honeycombBlockNoMergeRight(wing.columns[wc], walk.startR, walk.endR)) {
            const next = openCellColBlocks[wc + 1].find(nb => !nb.merged && _ocMatch(nb, blk));
            if (!next) break;
            next.merged = true;
            wc++; walk = next; spanCols++;
            width += wing.columns[wc].width || 0;
        }
        const h = blk.topY - blk.bottomY;
        openCellSizes.push(Math.round(spanCols > 1 ? Math.max(h, width) : h));
    }));
    for (let i = 0; i < extraOpenCellUnits; i++) openCellSizes.push(0);
    const openCellPrices = openCellSizes.map(s => _openCellBlockPrice(ex, s)).sort((a, b) => b - a);
    if (wEffectiveModel==='ab2' && openCellPrices.length) openCellPrices.shift();
    finalCost += openCellPrices.reduce((s, p) => s + p, 0);
    finalCost += partitionBlocks*_priceNum(ex.partition, 150);

    let ledPairs = 0;
    wing.columns.forEach(col => {
        if (Array.isArray(col.leds)) ledPairs += col.leds.length;
        if (col.type === 'desk' && col.deskLeds) ledPairs++;
    });
    finalCost += ledPairs * _priceNum(ex.ledPair, 650);

    let deskMirrors = 0;
    wing.columns.forEach(col => {
        if (col.type === 'desk' && col.deskMirror) deskMirrors++;
    });
    finalCost += deskMirrors * _priceNum(ex.deskMirror, 400);

        if (wing.hasDoors) {
            wing.columns.forEach(col => {
                if (!col.doors) return;
                col.doors.forEach(door => {
                    let style = door.style || 'solid';
                    const leaves = (door.type === 'double') ? 2 : 1;
                    let styleExtra = 0;
                // Profile fronts force framed melamine pricing on every leaf
                if ((wing.frontFaceStyle || 'solid') === 'profile') style = 'framed_melamine';
                if      (style === 'framed_melamine')                       styleExtra = _priceNum(ex.doorFramedMel, 80);
                else if (style === 'glass_melamine')                        styleExtra = _priceNum(ex.doorGlassMel, 400);
                else if (style === 'glass_black' || style === 'glass_gold') styleExtra = _priceNum(ex.doorGlassBlack, 600);
                else if (style === 'glass_mirror')                          styleExtra = _priceNum(ex.doorMirror, 350);
                // Dropped mirrors (glued front / inner face) are priced per leaf like a mirror door;
                // a glued-front leaf is a plain panel underneath, so it drops the style extra.
                const mirLeaves = function(l) { return Array.isArray(l) ? Math.min(leaves, l.length) : 0; };
                const mirOut = style === 'glass_mirror' ? 0 : mirLeaves(door.mirrorOut);
                const mirIn = style === 'glass_mirror' ? 0 : mirLeaves(door.mirrorIn);
                finalCost += styleExtra * (leaves - mirOut) + (mirOut + mirIn) * _priceNum(ex.doorMirror, 350);
                });
            });
        }

        // Profile fronts: external drawer fronts also charged as framed melamine
        if ((wing.frontFaceStyle || 'solid') === 'profile' && extDrawerFronts > 0) {
            finalCost += extDrawerFronts * _priceNum(ex.doorFramedMel, 80);
        }

    // Hinge hardware — types from pricing settings; count matches CNC rules
    (function() {
        if (wModel === 'sliding') return;
        const htList = (window.PricingCore && typeof window.PricingCore.normalizeHingeTypes === 'function')
            ? window.PricingCore.normalizeHingeTypes(cfg.hingeTypes)
            : (Array.isArray(cfg.hingeTypes) ? cfg.hingeTypes.filter(function(x) { return x && x.name; }) : []);
        if (!htList.length) return;
        const hingeType = (window.PricingCore && typeof window.PricingCore.findHingeType === 'function')
            ? window.PricingCore.findHingeType(cfg, wing.hingeTypeId)
            : (htList.find(function(h) { return h.id === wing.hingeTypeId; }) || htList[0]);
        const unitPrice = hingeType ? _priceNum(hingeType.price, 0) : 0;
        if (unitPrice <= 0) return;
        const countFn = (typeof _hingeCountCm === 'function')
            ? _hingeCountCm
            : function(lenCm) {
                const mm = (lenCm || 0) * 10;
                return mm <= 900 ? 2 : (mm <= 1600 ? 3 : (mm <= 2000 ? 4 : 5));
            };
        const unitsFor = function(type, hCm, wCm) {
            const t = String(type || '');
            if (!t || t === 'empty' || t === 'none') return 0;
            if (t.indexOf('sliding') >= 0) return 0;
            const hinged = {
                left: 1, right: 1, double: 1, flap: 1, top: 1,
                door_left: 1, door_right: 1, door_double: 1, door_flap: 1
            };
            if (!hinged[t]) return 0;
            const leaves = (t === 'double' || t === 'door_double') ? 2 : 1;
            const flap = (t === 'flap' || t === 'door_flap' || t === 'top');
            return leaves * countFn(flap ? (wCm || 60) : (hCm || 240));
        };
        let hingeCount = 0;
        if (wing.hasDoors) {
            (wing.columns || []).forEach(function(col) {
                const hCm = col.height || wing.globalHeight || 240;
                const wCm = col.width || 60;
                (col.doors || []).forEach(function(door) {
                    hingeCount += unitsFor(door && door.type, hCm, wCm);
                });
                (col.compartments || []).forEach(function(comp) {
                    if (!comp || !comp.partition || !Array.isArray(comp.subCells)) return;
                    comp.subCells.forEach(function(sub) {
                        if (!sub || !Array.isArray(sub.zonesType)) return;
                        sub.zonesType.forEach(function(zt) {
                            hingeCount += unitsFor(zt, hCm, wCm);
                        });
                    });
                });
            });
        }
        if (wing.sideCabinet && wing.sideCabinet.side !== 'none' && wing.sideCabinet.hasDoors) {
            const sc = wing.sideCabinet;
            const scH = wing.globalHeight || 240;
            const scW = sc.width || sc.widthRight || sc.widthLeft || 40;
            if (sc.side === 'right' || sc.side === 'both') hingeCount += unitsFor('right', scH, sc.widthRight || scW);
            if (sc.side === 'left' || sc.side === 'both') hingeCount += unitsFor('left', scH, sc.widthLeft || scW);
        }
        if (hingeCount > 0) finalCost += hingeCount * unitPrice;
    })();

    finalCost += sorbets * _priceNum(ex.sorbet, 170);

    // ab2 is touch by design, so its handles are already part of the model price.
    if (wing.handleStyle === 'touch' && wModel !== 'ab2') {
        let doorLeaves = 0;
        if (wing.hasDoors) wing.columns.forEach(col => (col.doors || []).forEach(door => { doorLeaves += door.type === 'double' ? 2 : 1; }));
        finalCost += (doorLeaves + extDrawerFronts) * _priceNum(ex.touchHandle, 30);
    }

    const splitThreshold = getSplitThreshold(wing);
    const tallestCol = Math.max(wh || 0, ...wing.columns.map(col => col.height || 0));
    if (tallestCol > splitThreshold) {
            let topUnitCost = 0;
        if      (ww <= 160) topUnitCost = _priceNum(ex.upperUnit160, 600);
        else if (ww <= 240) topUnitCost = _priceNum(ex.upperUnit240, 900);
        else                topUnitCost = ww * _priceNum(ex.upperUnitPerCm, 3.75);
            finalCost += topUnitCost;
        }

        if (wing.corner && wing.corner.side !== 'none') {
        finalCost += _cornerUnitCost(ex, wing.corner);
    }

        if (wing.wingPosition === 'full_corner') {
            const fc = wing.fullCorner || {};
        finalCost += _priceNum(ex.fullCornerBase, 2800);
        finalCost += (Array.isArray(fc.leds) ? fc.leds.length : 0) * _priceNum(ex.ledPair, 650);
        }

        if (wing.sideCabinet && wing.sideCabinet.side !== 'none') {
            const sc    = wing.sideCabinet;
            const scH   = wing.globalHeight || 240;
            const scMel = (sc.boardMaterial || wing.boardMaterial) === 'melamine';
            let scShelves = 0;
            if (sc.columns) sc.columns.forEach(col => { scShelves += (col.shelves||0); });
            const _calcOneSC = (scW) => {
            let base = scMel ? scW*_priceNum(ex.sideCabMel, 12) : scW*_priceNum(ex.sideCabNonMel, 15);
                if (scH > 240) base *= 1.2;
            base += scShelves * (scMel ? _priceNum(ex.extraShelfMel, 60) : _priceNum(ex.extraShelfNonMel, 80));
            if (sc.hasDoors) base += _priceNum(ex.sideCabDoors, 300);
                return Math.round(base);
            };
            if (sc.side === 'right' || sc.side === 'both') finalCost += _calcOneSC(sc.widthRight || sc.width || 40);
            if (sc.side === 'left'  || sc.side === 'both') finalCost += _calcOneSC(sc.widthLeft  || sc.width || 40);
        }

        if (wing.slidingDoor && wing.slidingDoor.enabled) {
            const sd       = wing.slidingDoor;
            const numDoors = sd.numDoors || _calcSlidingDoorCount(ww);
        let sdBase     = _priceNum(ex.slidingBase, 800) + numDoors * _priceNum(ex.slidingDoor, 350);
        if (sd.doorPanelType === 'glass')  sdBase += numDoors * _priceNum(ex.slidingGlass, 200);
        else if (sd.doorPanelType === 'mirror') sdBase += numDoors * _priceNum(ex.slidingMirror, 350);
        if (sd.profileColor === 'gold_matte') sdBase += numDoors * _priceNum(ex.slidingGold, 80);
        else if (sd.profileColor === 'black') sdBase += numDoors * _priceNum(ex.slidingBlack, 50);
        if (wh > 240) sdBase *= (1 + _priceNum(ex.slidingHeightSurcharge, 0.15));
            finalCost += Math.round(sdBase);
        }

        if (wing.columns && wing.columns.some(col => col.topPanel)) {
            const t = wing.thickness || 1.7;
        const pricePerCm = _priceNum(ex.topPanelPerCm, 8);
            const colLeftEdges = [];
        let _cx = 0;
            for (let ci = 0; ci < wing.columns.length; ci++) {
                colLeftEdges.push(_cx);
                _cx += wing.columns[ci].width + t;
            }
            let spanStart = -1;
            for (let ci = 0; ci <= wing.columns.length; ci++) {
                const col = wing.columns[ci];
                const inSpan = col && col.topPanel;
                if (inSpan && spanStart === -1) {
                    spanStart = ci;
                } else if ((!inSpan || ci === wing.columns.length) && spanStart !== -1) {
                    const lastIdx = ci - 1;
                    const panelW = (colLeftEdges[lastIdx] + wing.columns[lastIdx].width + t / 2) - (colLeftEdges[spanStart] - t / 2);
                    finalCost += Math.round(panelW * pricePerCm);
                    spanStart = -1;
                }
            }
        }

        return finalCost;
    }

function _buildQuickCalcWing(w, h, d, model, isMelamine, shelves, intDrawers, extDrawers, openCells, hasDesk) {
    const compartments = [];
    if (intDrawers > 0) compartments.push({ type: 'internal_drawers', count: intDrawers });
    if (extDrawers > 0) compartments.push({ type: 'external_drawers', count: extDrawers });
    const cellType = (model === 'ab2_nohoney') ? 'side_open_cell' : 'open_cell';
    for (let i = 0; i < openCells; i++) compartments.push({ type: cellType });
    return {
        width: w,
        globalHeight: h,
        depth: d,
        boardMaterial: isMelamine ? 'melamine' : 'sandwich',
        materialBody: isMelamine ? 'white' : 'sandwich',
        cabinetModel: model,
        thickness: 1.7,
        columns: [{
            type: hasDesk ? 'desk' : 'normal',
            width: w,
            height: h,
            shelves: shelves,
            compartments: compartments,
            doors: []
        }],
        desk: { side: 'none' },
        hasDoors: false,
        corner: { side: 'none' },
        wingPosition: 'center',
        sideCabinet: { side: 'none' },
        slidingDoor: { enabled: false },
        fullCorner: {}
    };
}

function calculatePrice() {
    const cfg = _getPricingCfg();
    const ex  = cfg.extras || DEFAULT_PRICING_CONFIG.extras;

    // Kitchen (admin preview): flat ₪/linear-meter customer price — appliances visual only
    if (state.presetId === 'kitchen') {
        const perM = (typeof window.KIT_PRICE_PER_METER === 'number') ? window.KIT_PRICE_PER_METER : 1300;
        const meters = (typeof window._kitchenLinearMeters === 'function')
            ? window._kitchenLinearMeters()
            : ((state.wings && state.wings.center && state.wings.center.width) || state.width || 0) / 100;
        const customerPrice = Math.round(meters * perM);
        const profitMult = cfg.profitMultiplier != null ? cfg.profitMultiplier : 1.8;
        state.currentCostPrice = Math.round(customerPrice / profitMult);
        state.currentInstallPrice = 0;
        const activeWingKit = getWing() || (state.wings && state.wings.center);
        const finalDisplayPriceKit = (activeWingKit && activeWingKit.manualPrice !== null && activeWingKit.manualPrice !== undefined)
            ? activeWingKit.manualPrice
            : customerPrice;
        const priceDisplayElKit = document.getElementById('price-display');
        if (priceDisplayElKit) priceDisplayElKit.value = finalDisplayPriceKit;
        const resetBtnKit = document.getElementById('btn-reset-price');
        if (resetBtnKit) {
            resetBtnKit.style.display = (activeWingKit && activeWingKit.manualPrice != null) ? 'block' : 'none';
        }
        const installDisplayElKit = document.getElementById('install-price-display');
        if (installDisplayElKit) installDisplayElKit.value = 0;
        const resetInstallBtnKit = document.getElementById('btn-reset-install-price');
        if (resetInstallBtnKit) resetInstallBtnKit.style.display = 'none';
        return;
    }

    // Sum cost across all active wings
    let totalCost = 0;
    let totalInstall = 0;
    const useNestMaterials = (cfg.pricingMode || 'ranges') === 'materials'
        && typeof window._cncMaterialsNestCost === 'function';
    let nestMaterials = null;
    if (useNestMaterials) {
        try { nestMaterials = window._cncMaterialsNestCost(cfg); } catch (e) {
            console.warn('[pricing] materials nest failed', e);
            nestMaterials = null;
        }
    }
    const nestOk = !!(nestMaterials && nestMaterials.ok && nestMaterials.sheetCount > 0);
    if (nestOk) {
        totalCost += nestMaterials.cost;
        state._materialsNestInfo = nestMaterials; // for UI/debug: sheets × prices
    } else {
        state._materialsNestInfo = null;
    }
    ['center','left','right'].forEach(side => {
        const wing = state.wings[side];
        if (!wing) return;
        totalCost += _calcWingCost(cfg, wing, nestOk
            ? { skipBase: true, skipWoodExtras: true }
            : {});
        totalInstall += _calcWingInstallPrice(cfg, wing.width, wing.globalHeight);
    });

    // Wing connection surcharge
    const hasLeftWing  = state.wings.left  && state.wings.left.wingPosition  !== 'full_corner';
    const hasRightWing = state.wings.right && state.wings.right.wingPosition !== 'full_corner';
    const numRegularWings = (hasLeftWing ? 1 : 0) + (hasRightWing ? 1 : 0);
    if (numRegularWings >= 1) totalCost += numRegularWings * _priceNum(ex.wingConnection, 400);

    const orderOptsLive = window._orderOpts(state.wings);
    const hasClosures = orderOptsLive.closures === 'yes';
    const closuresInstall = _priceNum(ex.closuresInstall,
        (window.CLOSURES_PRICE_INSTALL != null ? window.CLOSURES_PRICE_INSTALL : 500));
    const closuresCustomer = _priceNum(ex.closuresCustomer,
        (window.CLOSURES_PRICE_CUSTOMER != null ? window.CLOSURES_PRICE_CUSTOMER : 750));
    if (hasClosures) totalInstall += closuresInstall;

    // Back-panel clearance is a cost adder (my cost); customer price follows via profitMult
    if (orderOptsLive.backPanelClearance === 'yes') {
        totalCost += _priceNum(ex.backPanelClearanceCost, 350);
    }

    state.currentCostPrice    = Math.round(totalCost);
    state.currentInstallPrice = Math.round(totalInstall);

    const activeWing       = getWing();
    const profitMult       = cfg.profitMultiplier != null ? cfg.profitMultiplier : 1.8;
    const priceToCustomer  = totalCost * profitMult + (hasClosures ? closuresCustomer : 0);
    const finalDisplayPrice = activeWing.manualPrice !== null ? activeWing.manualPrice : Math.round(priceToCustomer);

    const priceDisplayEl = document.getElementById('price-display');
    if (priceDisplayEl) priceDisplayEl.value = finalDisplayPrice;
    const resetBtn = document.getElementById('btn-reset-price');
    if (resetBtn) resetBtn.style.display = activeWing.manualPrice !== null ? 'block' : 'none';

    const hasManualInstall  = activeWing.manualInstallPrice != null;
    const finalInstallPrice = hasManualInstall ? activeWing.manualInstallPrice : state.currentInstallPrice;
    const installDisplayEl  = document.getElementById('install-price-display');
    if (installDisplayEl) installDisplayEl.value = finalInstallPrice;
    const resetInstallBtn = document.getElementById('btn-reset-install-price');
    if (resetInstallBtn) resetInstallBtn.style.display = hasManualInstall ? 'block' : 'none';
}

