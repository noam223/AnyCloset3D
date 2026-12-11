/* quick-calc.js — standalone quick price calculator + quote list/history
 * Works on index.html (designer) and projects.html (quotes before 3D).
 */
(function (global) {
'use strict';

var _QC_DEFAULT_TYPES = [
    { id: 'maya', label: 'צוקל נסתר', engine: 'maya' },
    { id: 'c9', label: 'צוקל רגיל', engine: 'c9' },
    { id: 'regalim', label: 'ארון על רגליים', engine: 'regalim' },
    { id: 'custom_size', label: 'ארון לפי מידה', engine: 'custom_size' },
    { id: 'sliding', label: 'ארון הזזה', engine: 'sliding' }
];

var _QC_LEGACY_LABELS = {
    maya: 'צוקל נסתר', c9: 'צוקל רגיל', regalim: 'ארון על רגליים',
    custom_size: 'ארון לפי מידה',
    ab2: 'AB2', ab2_nohoney: 'ארון עם חזיתות פנימיות', sliding: 'ארון הזזה', other: 'אחר'
};

var _QC_DEFAULT_PRICING = {
    pricingMode: 'ranges',
    profitMultiplier: 1.8,
    installPricePerUnit: 110, installUnitCm: 42.5, installHeightSurcharge: 0.20,
    heightSurcharge: 0.20, depthSurcharge: 0.20, depthSurchargeFromCm: 54, sandwichSurcharge: 0.15,
    cabinetTypes: _QC_DEFAULT_TYPES.map(function(t) { return Object.assign({}, t); }),
    ranges: {
        c9:      { melamine: {80:970, 120:1340,160:1500,200:1870,240:2250}, nonMelamine: {80:1250,120:1600,160:1945,200:2433,240:2920} },
        regalim: { melamine: {80:1050,120:1462,160:1658,200:2073,240:2487}, nonMelamine: {80:1360,120:1900,160:2155,200:2700,240:3233} },
        maya:    { melamine: {40:675,80:1050,120:1462,160:1658,200:2073,240:2487}, nonMelamine: {40:830,80:1360,120:1900,160:2155,200:2700,240:3233} }
    },
    extras: {
        internalDrawer: 150, shoeDrawer: 150, externalDrawer: 200, openCell: 400, partition: 150,
        shelfFreePerMeter: 3, extraShelfMel: 60, extraShelfNonMel: 80, shelf28mm: 60, deskUnit: 900,
        doorGlassMel: 400, doorGlassBlack: 600, nickelLegPrice: 100, ledPair: 650,
        sorbet: 170, touchHandle: 30,
        slidingBase: 800, slidingDoor: 350, slidingGlass: 200, slidingMirror: 350,
        slidingGold: 80, slidingBlack: 50, slidingHeightSurcharge: 0.15,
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

function _qcNum(v, fb) {
    if (v === '' || v == null) return fb;
    var n = Number(v);
    return isFinite(n) ? n : fb;
}

function _qcCfg() {
    return global._pricingConfig || global.DEFAULT_PRICING_CONFIG || _QC_DEFAULT_PRICING;
}

function _qcMergeOtherRanges(ranges) {
    if (!ranges || !ranges.other) return ranges;
    var out = {};
    Object.keys(ranges).forEach(function(k) {
        if (k !== 'other') out[k] = ranges[k];
    });
    var src = ranges.other || {};
    var dest = out.maya || { melamine: {}, nonMelamine: {} };
    out.maya = {
        melamine: Object.assign({}, dest.melamine || {}),
        nonMelamine: Object.assign({}, dest.nonMelamine || {})
    };
    ['melamine', 'nonMelamine'].forEach(function(k) {
        var map = src[k] || {};
        Object.keys(map).forEach(function(w) {
            if (out.maya[k][w] == null) out.maya[k][w] = map[w];
        });
    });
    return out;
}

function _qcNormalizeTypes(cfg) {
    var list = (cfg && Array.isArray(cfg.cabinetTypes) && cfg.cabinetTypes.length) ? cfg.cabinetTypes.slice() : null;
    if (!list) {
        var ranges = (cfg && cfg.ranges) || {};
        var keys = Object.keys(ranges).filter(function(k) {
            return k !== 'melamine' && k !== 'nonMelamine' && k !== 'other' && k !== 'sliding';
        });
        list = keys.map(function(id) {
            return { id: id, label: _QC_LEGACY_LABELS[id] || id, engine: id };
        });
        if (!list.length) list = _QC_DEFAULT_TYPES.map(function(t) { return Object.assign({}, t); });
    }
    var seen = {};
    list = list.filter(function(t) {
        if (!t || !t.id || t.id === 'other' || seen[t.id]) return false;
        seen[t.id] = true;
        t.engine = (t.engine && t.engine !== 'other') ? t.engine : t.id;
        t.label = (t.label && String(t.label).trim()) ? String(t.label).trim() : String(t.id);
        return true;
    });
    if (!list.some(function(t) { return t.engine === 'sliding'; })) {
        list.push({ id: 'sliding', label: 'ארון הזזה', engine: 'sliding' });
    }
    if (!list.some(function(t) { return t.engine === 'custom_size' || t.id === 'custom_size'; })) {
        list.push({ id: 'custom_size', label: 'ארון לפי מידה', engine: 'custom_size' });
    }
    if (!list.length) list = _QC_DEFAULT_TYPES.map(function(t) { return Object.assign({}, t); });
    return list.map(function(t) { return { id: t.id, label: t.label, engine: t.engine }; });
}

function _qcNormalizePricingConfig(cfg) {
    if (!cfg || typeof cfg !== 'object') return cfg;
    cfg.cabinetTypes = _qcNormalizeTypes(cfg);
    if (cfg.ranges) cfg.ranges = _qcMergeOtherRanges(cfg.ranges);
    return cfg;
}

function _qcTypes(cfg) {
    return _qcNormalizeTypes(cfg || _qcCfg());
}

function _qcFindType(cfg, idOrEngine) {
    var types = _qcTypes(cfg);
    return types.find(function(t) { return t.id === idOrEngine; })
        || types.find(function(t) { return t.engine === idOrEngine; })
        || null;
}

global.normalizeCabinetTypes = _qcNormalizeTypes;
global.normalizePricingConfig = _qcNormalizePricingConfig;

global.applyCabinetTypeSelects = function(cfg) {
    cfg = cfg || _qcCfg();
    var types = _qcTypes(cfg);
    var qcSel = document.getElementById('qc-plinth');
    if (qcSel) {
        var cur = qcSel.value;
        qcSel.innerHTML = types.map(function(t) {
            return '<option value="' + _qcEsc(t.id) + '" data-engine="' + _qcEsc(t.engine) + '">' + _qcEsc(t.label) + '</option>';
        }).join('');
        if (cur && [].some.call(qcSel.options, function(o) { return o.value === cur; })) {
            qcSel.value = cur;
        } else if (cur) {
            var byEng = [].find.call(qcSel.options, function(o) { return o.getAttribute('data-engine') === cur; });
            if (byEng) qcSel.value = byEng.value;
        }
    }

    var designerTypes = types.filter(function(t) { return t.engine !== 'sliding'; });
    ['inp-plinth', 'mobile-inp-plinth'].forEach(function(id) {
        var sel = document.getElementById(id);
        if (!sel || !designerTypes.length) return;
        var curD = sel.value;
        sel.innerHTML = designerTypes.map(function(t) {
            return '<option value="' + _qcEsc(t.id) + '" data-engine="' + _qcEsc(t.engine) + '">' + _qcEsc(t.label) + '</option>';
        }).join('');
        if (curD && [].some.call(sel.options, function(o) { return o.value === curD; })) {
            sel.value = curD;
        } else if (curD && [].some.call(sel.options, function(o) { return o.getAttribute('data-engine') === curD; })) {
            sel.value = [].find.call(sel.options, function(o) { return o.getAttribute('data-engine') === curD; }).value;
        } else if (curD) {
            var o = document.createElement('option');
            o.value = curD;
            o.setAttribute('data-engine', curD);
            o.textContent = _QC_LEGACY_LABELS[curD] || curD;
            sel.appendChild(o);
            sel.value = curD;
        }
    });
};

/** Designer selector value → construction engine. Accepts a type id or (legacy) an engine id. */
global.cabinetTypeEngine = function(idOrEngine) {
    var t = _qcFindType(_qcCfg(), idOrEngine);
    return t ? t.engine : idOrEngine;
};

/** Which designer option represents a wing: its saved type if still valid for its engine, else the first type built that way. */
global.cabinetTypeSelectValue = function(engine, typeId) {
    var types = _qcTypes(_qcCfg());
    var own = typeId && types.find(function(t) { return t.id === typeId && t.engine === engine; });
    if (own) return own.id;
    var first = types.find(function(t) { return t.engine === engine; });
    return first ? first.id : engine;
};

function _qcIncludedShelves(ww, wh, wModel) {
    var isC9Like = (wModel === 'c9' || wModel === 'ab2_nohoney') && ww > 80;
    var allowed = 0;
    if (!isC9Like) {
        if (ww <= 80) allowed = 5; else if (ww <= 160) allowed = 8; else allowed = 13;
    } else {
        if (ww <= 80) allowed = 2; else if (ww <= 160) allowed = 7; else allowed = 12;
    }
    if (ww > 240) allowed += Math.ceil((ww - 240) / 80) * 5;
    if (wh > 240) allowed += Math.ceil(ww / 80);
    return allowed;
}

function _qcRangeKey(cfg, engine, typeId) {
    var cfgR = cfg.ranges || _QC_DEFAULT_PRICING.ranges;
    if (typeId && cfgR[typeId]) return typeId;
    if (engine && cfgR[engine]) return engine;
    if (engine === 'ab2_nohoney' && cfgR.c9) return 'c9';
    var types = _qcTypes(cfg);
    var hit = types.find(function(t) { return t.engine === engine && t.engine !== 'sliding' && cfgR[t.id]; });
    if (hit) return hit.id;
    var first = types.find(function(t) { return t.engine !== 'sliding' && cfgR[t.id]; });
    if (first) return first.id;
    if (cfgR.maya) return 'maya';
    var keys = Object.keys(cfgR).filter(function(k) {
        return k !== 'melamine' && k !== 'nonMelamine' && k !== 'sliding' && k !== 'other';
    });
    return keys[0] || 'maya';
}

function _qcRtPrice(rt, key, fb) {
    if (!rt) return fb;
    var v = rt[key];
    if (v == null) v = rt[String(key)];
    return _qcNum(v, fb);
}

/** Same lookup as _rangeTablePrice in state.js: nearest listed width at or above ww, linear beyond the widest; zero cells skipped. */
function _qcRangeTablePrice(rt, ww, engine) {
    if (!rt) return null;
    if (ww <= 40 && (engine === 'maya' || engine === 'c9')) {
        var p40 = _qcRtPrice(rt, 40, 0);
        if (p40 > 0) return p40;
        var p80 = _qcRtPrice(rt, 80, 0);
        if (p80 > 0) return p80 / 2 + 150;
    }
    var widths = Object.keys(rt).map(Number)
        .filter(function(w) { return w > 0 && isFinite(w) && _qcNum(rt[w], 0) > 0; })
        .sort(function(a, b) { return a - b; });
    if (!widths.length) return null;
    for (var i = 0; i < widths.length; i++) {
        if (ww <= widths[i]) return _qcNum(rt[widths[i]], 0);
    }
    var maxW = widths[widths.length - 1];
    return (_qcNum(rt[maxW], 0) / maxW) * ww;
}

/** Mirrors _calcWingBasePrice in state.js, including the formula modes. */
function _qcBasePrice(cfg, ww, wh, wd, wMelamine, engine, typeId) {
    var mode = cfg.pricingMode || 'ranges';
    var hS = cfg.heightSurcharge != null ? cfg.heightSurcharge : 0.20;
    var dS = cfg.depthSurcharge != null ? cfg.depthSurcharge : 0.20;
    var dFrom = _qcNum(cfg.depthSurchargeFromCm, 54);
    var bp;
    if (mode === 'sqm') {
        var ps = wMelamine ? _qcNum(cfg.sqmPrice, 800) : _qcNum(cfg.sqmPriceNonMel, _qcNum(cfg.sqmPrice, 800) * 1.3);
        bp = ps * (ww / 100) * (wh / 100);
        if (wd > dFrom) bp *= (1 + dS);
        return bp;
    }
    if (mode === 'lm') {
        var pl = wMelamine ? _qcNum(cfg.lmPrice, 1200) : _qcNum(cfg.lmPriceNonMel, _qcNum(cfg.lmPrice, 1200) * 1.3);
        bp = pl * (ww / 100);
        if (wh >= 241) bp *= (1 + hS);
        if (wd > dFrom) bp *= (1 + dS);
        return bp;
    }
    if (mode === 'lm_height') {
        var base = wMelamine ? _qcNum(cfg.lmHeightBase, 1200) : _qcNum(cfg.lmHeightBaseNonMel, _qcNum(cfg.lmHeightBase, 1200) * 1.3);
        var steps = Math.max(0, Math.floor((wh - _qcNum(cfg.lmHeightThresholdCm, 240)) / _qcNum(cfg.lmHeightStepCm, 30)));
        bp = base * (ww / 100) * (1 + steps * _qcNum(cfg.lmHeightStepPct, 0.10));
        if (wd > dFrom) bp *= (1 + dS);
        return bp;
    }
    if (mode === 'materials') {
        // Prefer stocked sheet matching melamine/non-mel (board type); else any priced stock
        var matKey = null;
        var sheetType = wMelamine ? 'melamine' : 'sandwich';
        var stockList = cfg.stockMaterials || [];
        for (var si = 0; si < stockList.length; si++) {
            var sItem = stockList[si];
            if (!sItem || _qcNum(sItem.sheetPrice, 0) <= 0) continue;
            var st = String(sItem.sheetType || 'melamine').toLowerCase();
            if (st === sheetType) { matKey = sItem.key; break; }
        }
        if (!matKey) {
            for (var sj = 0; sj < stockList.length; sj++) {
                if (stockList[sj] && _qcNum(stockList[sj].sheetPrice, 0) > 0) {
                    matKey = stockList[sj].key;
                    sheetType = stockList[sj].sheetType || sheetType;
                    break;
                }
            }
        }
        if (global.PricingCore && typeof global.PricingCore.materialsFaceCost === 'function') {
            bp = global.PricingCore.materialsFaceCost(cfg, ww, wh, matKey, sheetType);
        } else {
            var sqm = (ww / 100) * (wh / 100);
            var mult = _qcNum(cfg.materialsMultiplier, 1.4);
            if (mult <= 0) mult = 1;
            bp = sqm * _qcNum(cfg.materialsBoardsPerSqm, 1.4) * _qcNum(cfg.materialsBoardPrice, 400) * mult;
        }
        // materials: no depth % — depth is already in parts/sheets
        return bp;
    }
    var cfgR = cfg.ranges || _QC_DEFAULT_PRICING.ranges;
    var rt;
    if (cfgR.melamine && !cfgR.maya && !cfgR.c9) {
        rt = wMelamine ? cfgR.melamine : (cfgR.nonMelamine || cfgR.melamine);
    } else {
        var mk = _qcRangeKey(cfg, engine, typeId);
        var mr = cfgR[mk] || _QC_DEFAULT_PRICING.ranges.maya || {};
        rt = wMelamine ? mr.melamine : (mr.nonMelamine || mr.melamine);
        // C9 up to 80 cm is priced from the Maya table, except for an additional C9-built type that has its own table.
        if (engine === 'c9' && ww <= 80 && cfgR.maya && mk === _qcRangeKey(cfg, engine)) {
            rt = (wMelamine ? cfgR.maya.melamine : (cfgR.maya.nonMelamine || cfgR.maya.melamine)) || rt;
        }
    }
    bp = _qcRangeTablePrice(rt, ww, engine);
    // All-zero / empty carpenter price lists must stay at 0 — do not fall back to built-in defaults.
    if (bp == null) bp = 0;
    if (wh >= 241) bp *= (1 + hS);
    if (wd > dFrom) bp *= (1 + dS);
    return bp;
}

function _qcInstall(cfg, ww, wh) {
    var instUnit = _qcNum(cfg.installUnitCm, 42.5);
    var instPer = _qcNum(cfg.installPricePerUnit, 110);
    var instHS = cfg.installHeightSurcharge != null ? cfg.installHeightSurcharge : 0.20;
    var inst = Math.ceil(ww / instUnit) * instPer;
    if (wh > 240) inst *= (1 + instHS);
    return Math.round(inst);
}

function _qcSlidingCost(cfg, w, h) {
    var ex = cfg.extras || _QC_DEFAULT_PRICING.extras;
    var numDoors = Math.max(2, Math.ceil((w || 0) / 110));
    var base = _qcNum(ex.slidingBase, 800) + numDoors * _qcNum(ex.slidingDoor, 350);
    if (h > 240) base *= (1 + _qcNum(ex.slidingHeightSurcharge, 0.15));
    return base;
}

/** Extra top unit when the cabinet is taller than one board allows (melamine/MDF above 270, sandwich above 240). */
function _qcTopUnitCost(cfg, w, h, mat, model) {
    if (model === 'sliding') return 0;
    var threshold = mat === 'sandwich' ? 240 : 270;
    if (!(h > threshold)) return 0;
    var ex = cfg.extras || _QC_DEFAULT_PRICING.extras;
    if (w <= 160) return _qcNum(ex.upperUnit160, 600);
    if (w <= 240) return _qcNum(ex.upperUnit240, 900);
    return w * _qcNum(ex.upperUnitPerCm, 3.75);
}

function _qcWingCost(cfg, w, h, d, model, isMelamine, shelves, intDrawers, extDrawers, openCells, hasDesk, typeId) {
    var ex = cfg.extras || _QC_DEFAULT_PRICING.extras;
    var cost = (model === 'sliding')
        ? _qcSlidingCost(cfg, w, h)
        : (model === 'ab2_nohoney')
            ? _qcBasePrice(cfg, w, h, d, isMelamine, 'c9', null)
            : _qcBasePrice(cfg, w, h, d, isMelamine, model, typeId);
    if (!isMelamine && model !== 'sliding') {
        var sandwichPct = cfg.sandwichSurcharge != null ? cfg.sandwichSurcharge : 0.15;
        cost *= (1 + sandwichPct);
    }
    if (model === 'regalim' && (cfg.pricingMode || 'ranges') === 'ranges') {
        var legCount = w <= 110 ? 4 : w <= 180 ? 6 : 8;
        cost += legCount * _qcNum(ex.nickelLegPrice, 100);
    }
    var allowed = _qcIncludedShelves(w, h, model);
    if (shelves > allowed) {
        cost += (shelves - allowed) * (isMelamine ? _qcNum(ex.extraShelfMel, 60) : _qcNum(ex.extraShelfNonMel, 80));
    }
    if (hasDesk) cost += _qcNum(ex.deskUnit, 900);
    if (intDrawers > 0) cost += intDrawers * _qcNum(ex.internalDrawer, 150);
    if (extDrawers > 0) cost += extDrawers * _qcNum(ex.externalDrawer, 200);
    var openBlocks = openCells;
    if (model === 'ab2' && openBlocks > 0) openBlocks--;
    cost += openBlocks * _qcNum(ex.openCell, 400);
    return cost;
}


function _qcListCustomExtras(cfg) {
    var list = (cfg && Array.isArray(cfg.customExtras)) ? cfg.customExtras : [];
    if (global.PricingCore && typeof global.PricingCore.normalizeCustomExtras === 'function') {
        return global.PricingCore.normalizeCustomExtras(list);
    }
    return list.filter(function(x) { return x && x.id && String(x.name || '').trim(); })
        .map(function(x) {
            return { id: String(x.id), name: String(x.name).trim(), price: _qcNum(x.price, 0) };
        });
}

function _qcEscAttr(s) {
    return String(s == null ? '' : s)
        .replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');
}

/** Render user-defined extras from pricing settings into the quick-calc form. */
function _qcRenderCustomExtras(preserveQtys) {
    var host = document.getElementById('qc-custom-extras');
    if (!host) return;
    var prev = {};
    if (preserveQtys !== false) {
        host.querySelectorAll('input[data-custom-extra-id]').forEach(function(inp) {
            prev[inp.getAttribute('data-custom-extra-id')] = parseInt(inp.value) || 0;
        });
    }
    var list = _qcListCustomExtras(_qcCfg());
    if (!list.length) {
        host.innerHTML = '';
        host.style.display = 'none';
        return;
    }
    host.style.display = '';
    var cfg = _qcCfg();
    var profitMult = (cfg && cfg.profitMultiplier != null) ? cfg.profitMultiplier : 1.8;
    host.innerHTML = list.map(function(item) {
        var id = 'qc-cx-' + item.id;
        var qty = prev[item.id] != null ? prev[item.id] : 0;
        // Show customer unit price (cost × profit), never raw cost / רכש
        var custUnit = Math.round(_qcNum(item.price, 0) * profitMult);
        return '<div class="qc-extra">' +
            '<i class="fa-solid fa-tag qc-extra-ic"></i>' +
            '<label class="qc-extra-name" for="' + _qcEscAttr(id) + '">' + _qcEscAttr(item.name) +
                '<small>₪' + custUnit.toLocaleString('he-IL') + ' / יח׳</small></label>' +
            '<div class="qc-stepper">' +
                '<button type="button" onclick="qcStep(\'' + id.replace(/\\/g, '\\\\').replace(/'/g, "\\'") + '\',-1)" aria-label="פחות">&minus;</button>' +
                '<input type="number" id="' + _qcEscAttr(id) + '" data-custom-extra-id="' + _qcEscAttr(item.id) + '" ' +
                    'value="' + qty + '" min="0" oninput="calcQuickPrice()">' +
                '<button type="button" onclick="qcStep(\'' + id.replace(/\\/g, '\\\\').replace(/'/g, "\\'") + '\',1)" aria-label="יותר">+</button>' +
            '</div></div>';
    }).join('');
}

function _qcReadCustomExtraItems(cfg) {
    var out = [];
    _qcListCustomExtras(cfg).forEach(function(item) {
        var el = document.getElementById('qc-cx-' + item.id);
        var qty = el ? (parseInt(el.value) || 0) : 0;
        if (qty > 0) {
            out.push({ id: item.id, name: item.name, price: _qcNum(item.price, 0), qty: qty });
        }
    });
    return out;
}

/** Mark extra rows that have a non-zero value (or a checked toggle). */
function _qcSyncExtraRows() {
    document.querySelectorAll('#quick-calc-modal .qc-extra').forEach(function(row) {
        var input = row.querySelector('input');
        if (!input) return;
        var on = input.type === 'checkbox' ? input.checked : (parseInt(input.value) || 0) > 0;
        row.classList.toggle('has-val', on);
    });
}

window.qcStep = function(id, delta) {
    var el = document.getElementById(id);
    if (!el) return;
    var min = el.min !== '' ? Number(el.min) : 0;
    el.value = Math.max(min, (parseInt(el.value) || 0) + delta);
    calcQuickPrice(false);
};

window.calcQuickPrice = function(autoUpdateShelves = false) {
    const w = parseFloat(document.getElementById('qc-w').value) || 0;
    const h = parseFloat(document.getElementById('qc-h').value) || 0;
    const d = parseFloat(document.getElementById('qc-d').value) || 0;
    const modelEl = document.getElementById('qc-plinth');
    const typeId = modelEl ? modelEl.value : 'maya';
    const cfg = _qcCfg();
    const type = _qcFindType(cfg, typeId);
    const model = type ? type.engine : typeId;
    const matEl = document.getElementById('qc-mat');
    const mat = matEl ? matEl.value : 'melamine';
    const isMelamine = mat === 'melamine';
    const intDrawers = parseInt(document.getElementById('qc-int-d').value) || 0;
    const extDrawers = parseInt(document.getElementById('qc-ext-d').value) || 0;
    const openCells = parseInt(document.getElementById('qc-open-cells').value) || 0;
    const partitions = parseInt((document.getElementById('qc-partitions') || {}).value) || 0;
    const glassWoodDoors = parseInt((document.getElementById('qc-door-glass-wood') || {}).value) || 0;
    const alumDoors = parseInt((document.getElementById('qc-door-alum') || {}).value) || 0;
    const ledPairs = parseInt((document.getElementById('qc-led-pairs') || {}).value) || 0;
    const sorbets = parseInt((document.getElementById('qc-sorbet') || {}).value) || 0;
    const touchHandles = parseInt((document.getElementById('qc-touch') || {}).value) || 0;
    const hasDesk = document.getElementById('qc-desk').checked;

    const allowedShelves = _qcIncludedShelves(w, h, model);
    const labelEl = document.getElementById('qc-allowed-shelves-label');
    if (labelEl) labelEl.innerText = `(כלול: ${allowedShelves})`;

    if (autoUpdateShelves === true) {
        const shelvesInput = document.getElementById('qc-shelves');
        if (shelvesInput) shelvesInput.value = allowedShelves;
    }

    const shelvesEl = document.getElementById('qc-shelves');
    const shelves = shelvesEl ? (parseInt(shelvesEl.value) || 0) : 0;

    const ex = cfg.extras || _QC_DEFAULT_PRICING.extras;
    let finalCost = _qcWingCost(cfg, w, h, d, model, isMelamine, shelves, intDrawers, extDrawers, openCells, hasDesk, type ? type.id : typeId);
    const topUnitCost = _qcTopUnitCost(cfg, w, h, mat, model);
    finalCost += topUnitCost;
    finalCost += partitions * _qcNum(ex.partition, 150);
    finalCost += glassWoodDoors * _qcNum(ex.doorGlassMel, 400);
    finalCost += alumDoors * _qcNum(ex.doorGlassBlack, 600);
    finalCost += ledPairs * _qcNum(ex.ledPair, 650);
    finalCost += sorbets * _qcNum(ex.sorbet, 170);
    finalCost += touchHandles * _qcNum(ex.touchHandle, 30);
    const customItems = _qcReadCustomExtraItems(cfg);
    customItems.forEach(function(ci) {
        finalCost += (ci.qty || 0) * _qcNum(ci.price, 0);
    });
    _qcSyncExtraRows();

    const installPrice = _qcInstall(cfg, w, h);
    const profitMult = cfg.profitMultiplier != null ? cfg.profitMultiplier : 1.8;
    const priceToCustomer = finalCost * profitMult;

    window._qcLastResult = {
        w: w, h: h, d: d, model: type ? type.id : typeId,
        mat: mat, shelves: shelves,
        topUnitCost: Math.round(topUnitCost),
        cost: Math.round(finalCost),
        install: Math.round(installPrice),
        customer: Math.round(priceToCustomer),
        extras: {
            intDrawers: intDrawers, extDrawers: extDrawers, openCells: openCells,
            partitions: partitions, glassWoodDoors: glassWoodDoors,
            alumDoors: alumDoors, ledPairs: ledPairs, sorbets: sorbets,
            touchHandles: touchHandles, hasDesk: !!hasDesk,
            customItems: customItems
        }
    };

    const costEl = document.getElementById('qc-total-cost');
    const costRow = document.getElementById('qc-cost-row');
    const installEl = document.getElementById('qc-install');
    const custEl = document.getElementById('qc-total-cust');
    // Cost / רכש stays internal — never show on the client-facing calculator screen
    if (costRow) costRow.style.display = 'none';
    if (costEl) costEl.innerText = '₪' + Math.round(finalCost).toLocaleString();
    if (installEl) installEl.innerText = '₪' + Math.round(installPrice).toLocaleString();
    if (custEl) custEl.innerText = '₪' + Math.round(priceToCustomer).toLocaleString();
};

window._qcQuoteList = window._qcQuoteList || [];
window._qcEditIndex = null;

function _qcMoney(n) {
    return '₪' + Math.round(n || 0).toLocaleString('he-IL');
}

function _qcDimsLabel(item) {
    const w = item && item.w != null ? item.w : '?';
    const h = item && item.h != null ? item.h : '?';
    const d = item && item.d != null ? item.d : '?';
    return w + '×' + h + '×' + d + ' ס״מ';
}

function _qcCabinetLabel(item) {
    if (item.name && String(item.name).trim()) return String(item.name).trim();
    return 'ארון';
}

function _qcExtrasSummary(ex) {
    if (!ex) return '';
    const parts = [];
    if (ex.intDrawers) parts.push(ex.intDrawers + ' מגירות פנים');
    if (ex.extDrawers) parts.push(ex.extDrawers + ' מגירות חוץ');
    if (ex.openCells) parts.push(ex.openCells + ' כוורת');
    if (ex.partitions) parts.push(ex.partitions + ' מחיצות');
    if (ex.glassWoodDoors) parts.push(ex.glassWoodDoors + ' דלת זכוכית פרופיל עץ');
    if (ex.alumDoors) parts.push(ex.alumDoors + ' דלת פרופיל אלומיניום');
    if (ex.ledPairs) parts.push(ex.ledPairs + ' זוג לדים');
    if (ex.sorbets) parts.push(ex.sorbets + ' סורבטו');
    if (ex.touchHandles) parts.push(ex.touchHandles + " ידיות טאצ'");
    if (ex.hasDesk) parts.push('שולחן עבודה');
    if (Array.isArray(ex.customItems)) {
        ex.customItems.forEach(function(ci) {
            if (!ci || !(ci.qty > 0)) return;
            var label = (ci.name && String(ci.name).trim()) || 'תוספת';
            parts.push(ci.qty + '× ' + label);
        });
    }
    return parts.join(', ');
}

function _qcSetVal(id, value) {
    const el = document.getElementById(id);
    if (!el) return;
    if (el.type === 'checkbox') el.checked = !!value;
    else el.value = value != null ? value : '';
}

function _qcBuildItemFromLastResult(name) {
    const last = window._qcLastResult;
    if (!last) return null;
    return {
        name: name || '',
        w: last.w, h: last.h, d: last.d, model: last.model,
        mat: last.mat || 'melamine',
        shelves: last.shelves != null ? last.shelves : 0,
        customer: last.customer, install: last.install, cost: last.cost,
        extras: Object.assign({}, last.extras || {})
    };
}

window.qcLoadFormFromItem = function(item) {
    if (!item) return;
    const ex = item.extras || {};
    _qcSetVal('qc-w', item.w);
    _qcSetVal('qc-h', item.h);
    _qcSetVal('qc-d', item.d);
    var plinth = document.getElementById('qc-plinth');
    if (plinth) {
        var want = item.model || 'maya';
        if ([].some.call(plinth.options, function(o) { return o.value === want; })) {
            plinth.value = want;
        } else {
            var byEng = [].find.call(plinth.options, function(o) { return o.getAttribute('data-engine') === want; });
            if (byEng) plinth.value = byEng.value;
            else _qcSetVal('qc-plinth', want);
        }
    }
    _qcSetVal('qc-mat', item.mat || 'melamine');
    _qcSetVal('qc-shelves', item.shelves != null ? item.shelves : 0);
    _qcSetVal('qc-int-d', ex.intDrawers || 0);
    _qcSetVal('qc-ext-d', ex.extDrawers || 0);
    _qcSetVal('qc-open-cells', ex.openCells || 0);
    _qcSetVal('qc-partitions', ex.partitions || 0);
    _qcSetVal('qc-door-glass-wood', ex.glassWoodDoors || 0);
    _qcSetVal('qc-door-alum', ex.alumDoors || 0);
    _qcSetVal('qc-led-pairs', ex.ledPairs || 0);
    _qcSetVal('qc-sorbet', ex.sorbets || 0);
    _qcSetVal('qc-touch', ex.touchHandles || 0);
    _qcSetVal('qc-desk', !!ex.hasDesk);
    _qcSetVal('qc-cab-name', item.name || '');
    _qcRenderCustomExtras(false);
    if (Array.isArray(ex.customItems)) {
        ex.customItems.forEach(function(ci) {
            if (!ci || !ci.id) return;
            _qcSetVal('qc-cx-' + ci.id, ci.qty || 0);
        });
    }
};

window._qcSetEditUi = function() {
    const editing = window._qcEditIndex != null && window._qcEditIndex >= 0;
    const banner = document.getElementById('qc-edit-banner');
    const bannerLabel = document.getElementById('qc-edit-banner-label');
    const btnAdd = document.getElementById('qc-btn-add');
    const btnSaveList = document.getElementById('qc-btn-save-list');
    const btnCancelList = document.getElementById('qc-btn-cancel-list');

    if (banner) banner.style.display = editing ? 'flex' : 'none';
    if (btnAdd) btnAdd.style.display = editing ? 'none' : '';
    if (btnSaveList) btnSaveList.style.display = editing ? '' : 'none';
    if (btnCancelList) btnCancelList.style.display = editing ? '' : 'none';

    if (editing && bannerLabel) {
        const item = (window._qcQuoteList || [])[window._qcEditIndex];
        const title = item ? _qcCabinetLabel(item) : 'ארון';
        bannerLabel.textContent = 'עורך ארון #' + (window._qcEditIndex + 1) + ' — ' + title;
    }
};

window.qcEditQuoteItem = function(idx) {
    const items = window._qcQuoteList || [];
    const item = items[idx];
    if (!item) return;
    window._qcEditIndex = idx;
    window.qcLoadFormFromItem(item);
    if (typeof calcQuickPrice === 'function') calcQuickPrice(false);
    window._qcSetEditUi();
    window._renderQcQuoteList();

    const banner = document.getElementById('qc-edit-banner');
    const modal = document.getElementById('quick-calc-modal');
    const content = modal && modal.querySelector('.qc-content');
    if (banner && typeof banner.scrollIntoView === 'function') {
        banner.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    } else if (content && typeof content.scrollIntoView === 'function') {
        content.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
};

window.qcCancelQuoteEdit = function() {
    window._qcEditIndex = null;
    const nameEl = document.getElementById('qc-cab-name');
    if (nameEl) nameEl.value = '';
    window._qcSetEditUi();
    window._renderQcQuoteList();
};

window.qcSaveEditedQuoteItem = function() {
    const idx = window._qcEditIndex;
    if (idx == null || idx < 0) return;
    if (typeof calcQuickPrice === 'function') calcQuickPrice(false);
    const nameEl = document.getElementById('qc-cab-name');
    const updated = _qcBuildItemFromLastResult(nameEl ? nameEl.value.trim() : '');
    if (!updated || !updated.customer) {
        alert('לא ניתן לשמור — בדוק את נתוני הארון');
        return;
    }
    if (!window._qcQuoteList[idx]) return;
    window._qcQuoteList[idx] = updated;
    window._qcEditIndex = null;
    if (nameEl) nameEl.value = '';
    window._qcSetEditUi();
    window._renderQcQuoteList();
};

window._renderQcQuoteList = function() {
    const listEl = document.getElementById('qc-quote-list');
    const textEl = document.getElementById('qc-quote-text');
    if (!listEl) return;
    const items = window._qcQuoteList || [];
    const editIdx = window._qcEditIndex;
    if (!items.length) {
        listEl.innerHTML = '<div style="color:#94a3b8;font-size:.85rem;text-align:center;padding:8px 0;">אין ארונות ברשימה עדיין</div>';
    } else {
        listEl.innerHTML = items.map(function(it, i) {
            const extra = _qcExtrasSummary(it.extras);
            const dims = _qcDimsLabel(it);
            const isEditing = editIdx === i;
            return '<div class="qc-quote-item' + (isEditing ? ' is-editing' : '') + '" onclick="qcEditQuoteItem(' + i + ')">' +
                '<div class="qc-quote-item-body">' +
                '<strong>' + (i + 1) + '. ' + _qcCabinetLabel(it) + '</strong>' +
                '<div class="qc-quote-dims">מידות: ' + dims + '</div>' +
                (extra ? ('<div style="color:#64748b;margin-top:3px;">' + extra + '</div>') : '') +
                '<div class="qc-quote-hint">' + (isEditing ? 'בעריכה כעת' : 'לחץ לעריכת מידות / תוספות') + '</div>' +
                '<div class="qc-quote-price-row" onclick="event.stopPropagation()">' +
                '<label>מחיר ללקוח</label>' +
                '<input type="number" min="0" step="1" class="qc-quote-price-input" value="' + Math.round(it.customer || 0) + '" ' +
                'oninput="qcUpdateQuotePrice(' + i + ', this.value)">' +
                '<span class="qc-quote-install">התקנה: ' + _qcMoney(it.install) + '</span>' +
                '</div></div>' +
                '<button type="button" title="הסר" onclick="event.stopPropagation(); qcRemoveQuoteItem(' + i + ')"><i class="fa-solid fa-xmark"></i></button>' +
                '</div>';
        }).join('');
    }
    if (textEl) textEl.value = window._buildQcCustomerQuoteText();
};

window._buildQcCustomerQuoteText = function() {
    const items = window._qcQuoteList || [];
    if (!items.length) return '';
    const nameEl = document.getElementById('qc-customer-name');
    const customerName = (nameEl && nameEl.value.trim()) ? nameEl.value.trim() : 'לקוח/ה יקר/ה';
    let totalCust = 0;
    let totalInstall = 0;
    const lines = [];
    lines.push('שלום ' + customerName + ',');
    lines.push('להלן הצעת מחיר לארונות:');
    lines.push('');
    items.forEach(function(it, i) {
        totalCust += it.customer || 0;
        totalInstall += it.install || 0;
        const extra = _qcExtrasSummary(it.extras);
        lines.push((i + 1) + '. ' + _qcCabinetLabel(it) + ' — ' + _qcMoney(it.customer));
        lines.push('   מידות: ' + _qcDimsLabel(it));
        if (extra) lines.push('   תוספות: ' + extra);
        lines.push('   הובלה והתקנה: ' + _qcMoney(it.install));
        lines.push('');
    });
    lines.push('סה״כ ארונות: ' + _qcMoney(totalCust));
    lines.push('סה״כ הובלה והתקנה: ' + _qcMoney(totalInstall));
    lines.push('סה״כ לתשלום: ' + _qcMoney(totalCust + totalInstall));
    lines.push('');
    lines.push('ניתן לבחור צבעים וידיות מהמגוון בקטלוג');
    lines.push('מבנה פנימי בהתאמה אישית');
    lines.push('');
    lines.push('ניתן לשלם באשראי ללא ריבית עד 12 תשלומים');
    lines.push('או בהעברה בנקאית ולקבל עד 3% הנחה');
    lines.push('');
    lines.push('אני פה לכל שאלה,');
    lines.push('אשמח להתקדם,');
    lines.push('');
    lines.push('נועם, סוגרים הכל לדירה');
    return lines.join('\n');
};

window.qcUpdateQuotePrice = function(idx, value) {
    const items = window._qcQuoteList || [];
    if (!items[idx]) return;
    const n = parseFloat(value);
    items[idx].customer = (isFinite(n) && n >= 0) ? Math.round(n) : 0;
    const textEl = document.getElementById('qc-quote-text');
    if (textEl) textEl.value = window._buildQcCustomerQuoteText();
};

window.qcAddToQuoteList = function() {
    if (window._qcEditIndex != null) {
        window.qcSaveEditedQuoteItem();
        return;
    }
    if (typeof calcQuickPrice === 'function') calcQuickPrice(false);
    const nameEl = document.getElementById('qc-cab-name');
    const item = _qcBuildItemFromLastResult(nameEl ? nameEl.value.trim() : '');
    if (!item || !item.customer) {
        alert('חשב קודם ארון במחשבון');
        return;
    }
    window._qcQuoteList.push(item);
    if (nameEl) nameEl.value = '';
    window._renderQcQuoteList();
};

window.qcRemoveQuoteItem = function(idx) {
    if (!window._qcQuoteList) return;
    window._qcQuoteList.splice(idx, 1);
    if (window._qcEditIndex != null) {
        if (window._qcEditIndex === idx) {
            window._qcEditIndex = null;
            const nameEl = document.getElementById('qc-cab-name');
            if (nameEl) nameEl.value = '';
        } else if (window._qcEditIndex > idx) {
            window._qcEditIndex -= 1;
        }
    }
    window._qcSetEditUi();
    window._renderQcQuoteList();
};

window.qcClearQuoteList = function() {
    window._qcQuoteList = [];
    window._qcEditIndex = null;
    const nameEl = document.getElementById('qc-cab-name');
    if (nameEl) nameEl.value = '';
    window._qcSetEditUi();
    window._renderQcQuoteList();
};

window.qcCopyCustomerQuote = function() {
    window._renderQcQuoteList();
    const text = window._buildQcCustomerQuoteText();
    if (!text) {
        alert('הוסף לפחות ארון אחד לרשימה');
        return;
    }
    const done = function() {
        alert('הטקסט הועתק — אפשר להדביק בוואטסאפ / הודעה ללקוח');
    };
    if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(text).then(done).catch(function() {
            const ta = document.getElementById('qc-quote-text');
            if (ta) { ta.focus(); ta.select(); document.execCommand('copy'); }
            done();
        });
    } else {
        const ta = document.getElementById('qc-quote-text');
        if (ta) { ta.focus(); ta.select(); document.execCommand('copy'); }
        done();
    }
};

function _qcModelLabel(model) {
    var type = _qcFindType(_qcCfg(), model);
    if (type) return type.label;
    return _QC_LEGACY_LABELS[model] || model || '—';
}

function _qcMatLabel(mat) {
    return mat === 'mdf' ? 'MDF' : mat === 'sandwich' ? "סנדביץ'" : 'מלמין';
}

window._buildQcPrintHtml = function() {
    var items = window._qcQuoteList || [];
    var customerName = _qcCustomerNameVal() || 'לקוח/ה יקר/ה';
    var businessName = (window._userBusinessName && String(window._userBusinessName).trim())
        ? String(window._userBusinessName).trim()
        : '';
    var businessPhone = (window._userBusinessPhone && String(window._userBusinessPhone).trim())
        ? String(window._userBusinessPhone).trim()
        : '';
    var logoUrl = window._userLogoUrl || '';
    var dateStr = new Date().toLocaleDateString('he-IL');
    var totalCust = 0, totalInstall = 0;
    items.forEach(function(it) {
        totalCust += it.customer || 0;
        totalInstall += it.install || 0;
    });
    var grand = totalCust + totalInstall;
    var logoHtml = logoUrl
        ? '<img src="' + logoUrl.replace(/"/g, '') + '" alt="לוגו" class="qc-print-logo">'
        : '';
    var rows = items.map(function(it, i) {
        var extra = _qcExtrasSummary(it.extras);
        return '<tr>' +
            '<td class="num">' + (i + 1) + '</td>' +
            '<td><strong>' + _qcEsc(_qcCabinetLabel(it)) + '</strong>' +
            '<div class="meta">' + _qcEsc(_qcModelLabel(it.model)) + ' · ' + _qcEsc(_qcMatLabel(it.mat)) + '</div></td>' +
            '<td>' + _qcEsc(_qcDimsLabel(it)) + '</td>' +
            '<td>' + (extra ? _qcEsc(extra) : '—') + '</td>' +
            '<td class="money">' + _qcMoney(it.customer) + '</td>' +
            '<td class="money">' + _qcMoney(it.install) + '</td>' +
            '</tr>';
    }).join('');

    var pdfTitle = 'הצעת מחיר' + (customerName && customerName !== 'לקוח/ה יקר/ה' ? (' — ' + customerName) : '');

    return '<!DOCTYPE html><html lang="he" dir="rtl"><head><meta charset="UTF-8"><title>' + _qcEsc(pdfTitle) + '</title>' +
'<style>' +
'*{box-sizing:border-box;margin:0;padding:0}' +
'body{font-family:"Segoe UI",Tahoma,Arial,sans-serif;direction:rtl;background:#fff;color:#0f172a;padding:28px;font-size:14px;line-height:1.45}' +
'.sheet{max-width:900px;margin:0 auto}' +
'.top{display:flex;justify-content:space-between;align-items:flex-start;gap:16px;border-bottom:3px solid #1e3a5f;padding-bottom:16px;margin-bottom:22px}' +
'.top h1{font-size:1.7rem;color:#1e3a5f;margin:0 0 4px}' +
'.top .sub{color:#64748b;font-size:.9rem}' +
'.biz{font-weight:700;color:#0f766e;margin-bottom:4px}' +
'.qc-print-logo{max-height:64px;max-width:180px;object-fit:contain;display:block}' +
'.cust{background:#f8fafc;border:1px solid #e2e8f0;border-radius:12px;padding:14px 16px;margin-bottom:20px;display:grid;grid-template-columns:1fr 1fr;gap:8px 20px}' +
'.cust strong{color:#334155}' +
'table{width:100%;border-collapse:collapse;margin-bottom:18px}' +
'th{background:#1e3a5f;color:#fff;font-weight:700;padding:10px 12px;text-align:right;font-size:.82rem}' +
'td{padding:11px 12px;border-bottom:1px solid #e2e8f0;vertical-align:top;font-size:.9rem}' +
'tr:nth-child(even) td{background:#f8fafc}' +
'td.num{width:36px;color:#64748b;font-weight:700}' +
'td.money{white-space:nowrap;font-weight:700;direction:ltr;text-align:left}' +
'.meta{color:#64748b;font-size:.78rem;margin-top:3px}' +
'.totals{margin-top:8px;border:1.5px solid #e2e8f0;border-radius:12px;overflow:hidden;max-width:360px;margin-right:auto}' +
'.totals .row{display:flex;justify-content:space-between;padding:10px 14px;border-bottom:1px solid #e2e8f0}' +
'.totals .row:last-child{border-bottom:none;background:#eff6ff;font-size:1.15rem;font-weight:800;color:#1e3a5f}' +
'.note{margin-top:22px;color:#475569;font-size:.88rem;line-height:1.6}' +
'.footer{margin-top:28px;padding-top:12px;border-top:1px dashed #cbd5e1;color:#94a3b8;font-size:.78rem;display:flex;justify-content:space-between;gap:12px}' +
'@media print{body{padding:10px}@page{margin:12mm;size:A4}thead{display:table-header-group}tr{page-break-inside:avoid}}' +
'</style></head><body><div class="sheet">' +
'<div class="top"><div>' +
(businessName ? '<div class="biz">' + _qcEsc(businessName) + '</div>' : '') +
'<h1>הצעת מחיר</h1>' +
'<div class="sub">תאריך: ' + _qcEsc(dateStr) + '</div>' +
'</div>' + logoHtml + '</div>' +
'<div class="cust">' +
'<div><strong>לכבוד:</strong> ' + _qcEsc(customerName) + '</div>' +
'<div><strong>מספר פריטים:</strong> ' + items.length + '</div>' +
'</div>' +
'<table><thead><tr>' +
'<th>#</th><th>ארון</th><th>מידות</th><th>תוספות</th><th>מחיר</th><th>הובלה והתקנה</th>' +
'</tr></thead><tbody>' + rows + '</tbody></table>' +
'<div class="totals">' +
'<div class="row"><span>סה״כ ארונות</span><span>' + _qcMoney(totalCust) + '</span></div>' +
'<div class="row"><span>סה״כ הובלה והתקנה</span><span>' + _qcMoney(totalInstall) + '</span></div>' +
'<div class="row"><span>סה״כ לתשלום</span><span>' + _qcMoney(grand) + '</span></div>' +
'</div>' +
'<div class="note">הצעה זו תקפה ל־14 יום ממועד ההנפקה, אלא אם צוין אחרת.<br>המחירים כוללים את המפורט לעיל. שינויים במידות / חומרים / תוספות עשויים לשנות את המחיר הסופי.</div>' +
'<div class="footer"><span>' + _qcEsc(businessName || 'AnyCloset 3D') + (businessPhone ? (' · ' + _qcEsc(businessPhone)) : '') + '</span><span>נוצר במערכת AnyCloset</span></div>' +
'</div>' + (typeof window._trialWatermarkHtml === 'function' ? window._trialWatermarkHtml() : '') + '</body></html>';
};

window.qcPrintQuotePdf = function() {
    var items = window._qcQuoteList || [];
    if (!items.length) {
        alert('הוסף לפחות ארון אחד לפני הדפסה');
        return;
    }
    window._renderQcQuoteList();
    var html = window._buildQcPrintHtml();
    var customerName = _qcCustomerNameVal();
    var pdfTitle = 'הצעת מחיר' + (customerName ? (' — ' + customerName) : '');
    var win = window.open('', '_blank', 'width=960,height=720');
    if (!win) {
        alert('הדפדפן חסם חלון חדש — אפשר חלונות קופצים להדפסה');
        return;
    }
    win.document.write(html);
    win.document.close();
    win.focus();
    setTimeout(function() {
        try { win.document.title = pdfTitle; } catch (e) {}
        win.print();
    }, 450);
};

window._qcHistoryId = null;
window._qcHistoryCache = null;

function _qcPhoneVal() {
    var el = document.getElementById('qc-customer-phone');
    return el ? String(el.value || '').trim() : '';
}

function _qcCustomerNameVal() {
    var el = document.getElementById('qc-customer-name');
    return el ? String(el.value || '').trim() : '';
}

function _qcEsc(s) {
    return String(s == null ? '' : s)
        .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

async function _qcHistoryStorageKey() {
    var uid = 'local';
    try {
        if (global.Auth && typeof Auth.getUser === 'function') {
            var user = await Auth.getUser();
            if (user && user.id) uid = user.id;
        }
    } catch (e) {}
    return 'anycloset_qc_history_v1_' + uid;
}

async function _qcLoadHistory() {
    try {
        var key = await _qcHistoryStorageKey();
        var raw = localStorage.getItem(key);
        var list = raw ? JSON.parse(raw) : [];
        if (!Array.isArray(list)) list = [];
        global._qcHistoryCache = list;
        return list;
    } catch (e) {
        global._qcHistoryCache = [];
        return [];
    }
}

async function _qcSaveHistory(list) {
    var key = await _qcHistoryStorageKey();
    global._qcHistoryCache = list || [];
    localStorage.setItem(key, JSON.stringify(global._qcHistoryCache));
}

function _qcHistoryTotals(items) {
    var totalCust = 0, totalInstall = 0;
    (items || []).forEach(function(it) {
        totalCust += it.customer || 0;
        totalInstall += it.install || 0;
    });
    return { totalCust: totalCust, totalInstall: totalInstall };
}

window._renderQcHistory = async function() {
    var listEl = document.getElementById('qc-history-list');
    if (!listEl) return;
    var list = await _qcLoadHistory();
    var q = ((document.getElementById('qc-history-search') || {}).value || '').trim().toLowerCase();
    if (q) {
        list = list.filter(function(h) {
            return String(h.customerName || '').toLowerCase().indexOf(q) !== -1
                || String(h.customerPhone || '').toLowerCase().indexOf(q) !== -1;
        });
    }
    if (!list.length) {
        listEl.innerHTML = '<div style="color:#94a3b8;font-size:.82rem;text-align:center;padding:10px 0;">אין הצעות שמורות עדיין</div>';
        return;
    }
    listEl.innerHTML = list.map(function(h) {
        var when = h.updatedAt || h.createdAt || '';
        try { when = new Date(when).toLocaleString('he-IL'); } catch (e) {}
        var phone = h.customerPhone ? (' · ' + h.customerPhone) : '';
        var totals = _qcHistoryTotals(h.items);
        var active = global._qcHistoryId === h.id ? ' is-active' : '';
        return '<div class="qc-history-item' + active + '">' +
            '<div class="qc-history-item-body" onclick="qcLoadHistoryEntry(\'' + h.id + '\')">' +
            '<strong>' + _qcEsc(h.customerName || 'ללא שם') + '</strong>' +
            '<div class="qc-history-meta">' + _qcEsc(when) + _qcEsc(phone) + '</div>' +
            '<div class="qc-history-meta">' + (h.items ? h.items.length : 0) + ' ארונות · ' + _qcMoney(totals.totalCust + totals.totalInstall) + '</div>' +
            '</div>' +
            '<button type="button" title="מחק" onclick="event.stopPropagation(); qcDeleteHistoryEntry(\'' + h.id + '\')"><i class="fa-solid fa-trash"></i></button>' +
            '</div>';
    }).join('');
};

window.qcSaveQuoteToHistory = async function() {
    var items = global._qcQuoteList || [];
    if (!items.length) {
        alert('הוסף לפחות ארון אחד לפני שמירה להיסטוריה');
        return;
    }
    if (typeof calcQuickPrice === 'function') calcQuickPrice(false);
    var list = await _qcLoadHistory();
    var totals = _qcHistoryTotals(items);
    var entry = {
        id: global._qcHistoryId || ('qc_' + Date.now() + '_' + Math.random().toString(36).slice(2, 8)),
        createdAt: null,
        updatedAt: new Date().toISOString(),
        customerName: _qcCustomerNameVal(),
        customerPhone: _qcPhoneVal(),
        items: JSON.parse(JSON.stringify(items)),
        quoteText: window._buildQcCustomerQuoteText(),
        totalCustomer: totals.totalCust,
        totalInstall: totals.totalInstall
    };
    var existingIdx = list.findIndex(function(h) { return h.id === entry.id; });
    if (existingIdx >= 0) {
        entry.createdAt = list[existingIdx].createdAt || entry.updatedAt;
        list[existingIdx] = entry;
    } else {
        entry.createdAt = entry.updatedAt;
        list.unshift(entry);
    }
    if (list.length > 200) list = list.slice(0, 200);
    global._qcHistoryId = entry.id;
    await _qcSaveHistory(list);
    await window._renderQcHistory();
    alert('ההצעה נשמרה בהיסטוריה ✓');
};

window.qcLoadHistoryEntry = async function(id) {
    var list = await _qcLoadHistory();
    var entry = list.find(function(h) { return h.id === id; });
    if (!entry) return;
    global._qcHistoryId = entry.id;
    global._qcQuoteList = JSON.parse(JSON.stringify(entry.items || []));
    global._qcEditIndex = null;
    _qcSetVal('qc-customer-name', entry.customerName || '');
    _qcSetVal('qc-customer-phone', entry.customerPhone || '');
    _qcSetVal('qc-cab-name', '');
    window._qcSetEditUi();
    window._renderQcQuoteList();
    await window._renderQcHistory();
};

window.qcDeleteHistoryEntry = async function(id) {
    if (!confirm('למחוק את ההצעה מההיסטוריה?')) return;
    var list = await _qcLoadHistory();
    list = list.filter(function(h) { return h.id !== id; });
    if (global._qcHistoryId === id) global._qcHistoryId = null;
    await _qcSaveHistory(list);
    await window._renderQcHistory();
};

window.qcNewQuote = function() {
    global._qcHistoryId = null;
    global._qcQuoteList = [];
    global._qcEditIndex = null;
    _qcSetVal('qc-customer-name', '');
    _qcSetVal('qc-customer-phone', '');
    _qcSetVal('qc-cab-name', '');
    window._qcSetEditUi();
    window._renderQcQuoteList();
    if (typeof window._renderQcHistory === 'function') window._renderQcHistory();
};

window.openQuickCalcModal = async function() {
    var modal = document.getElementById('quick-calc-modal');
    if (!modal) return;
    if (typeof _pricingCfg !== 'undefined' && _pricingCfg) {
        global._pricingConfig = _pricingCfg;
    }
    if (typeof global.applyCabinetTypeSelects === 'function') {
        global.applyCabinetTypeSelects(global._pricingConfig || global.DEFAULT_PRICING_CONFIG || _QC_DEFAULT_PRICING);
    }
    _qcRenderCustomExtras(true);
    modal.style.display = 'flex';
    _qcBindBackdropClose();
    if (typeof calcQuickPrice === 'function') calcQuickPrice(true);
    window._qcSetEditUi();
    window._renderQcQuoteList();
    await window._renderQcHistory();
};

window.closeQuickCalcModal = function() {
    var modal = document.getElementById('quick-calc-modal');
    if (modal) modal.style.display = 'none';
};

function _qcBindBackdropClose() {
    var modal = document.getElementById('quick-calc-modal');
    if (!modal || modal._qcBackdropBound) return;
    modal._qcBackdropBound = true;
    var downOnBackdrop = false;
    modal.addEventListener('pointerdown', function(e) {
        downOnBackdrop = (e.target === modal);
    });
    modal.addEventListener('pointerup', function(e) {
        if (downOnBackdrop && e.target === modal) closeQuickCalcModal();
        downOnBackdrop = false;
    });
    modal.addEventListener('pointercancel', function() {
        downOnBackdrop = false;
    });
}

document.addEventListener('DOMContentLoaded', function() {
    _qcBindBackdropClose();
    var nameEl = document.getElementById('qc-customer-name');
    if (nameEl) nameEl.addEventListener('input', function() { window._renderQcQuoteList(); });
    var histSearch = document.getElementById('qc-history-search');
    if (histSearch) histSearch.addEventListener('input', function() { window._renderQcHistory(); });
    if (typeof global.applyCabinetTypeSelects === 'function') {
        global.applyCabinetTypeSelects(global._pricingConfig || global.DEFAULT_PRICING_CONFIG || _QC_DEFAULT_PRICING);
    }
    _qcRenderCustomExtras(true);
    if (typeof window._qcSetEditUi === 'function') window._qcSetEditUi();
    if (typeof window._renderQcHistory === 'function') window._renderQcHistory();
});

global._qcRenderCustomExtras = _qcRenderCustomExtras;

})(typeof window !== "undefined" ? window : globalThis);
