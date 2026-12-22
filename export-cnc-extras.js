// ==========================================
// CNC extras (no G-code / no machine profiles):
//   • Sheet nesting → sheets/sheet_NN.dxf
//   • Printable label HTML → labels/labels.html
//   • Whole-order ZIP (all cart cabinets)
// Loaded after export-cnc.js
// ==========================================
(function() {
    'use strict';

    function _dbg() { return window._exportCncDebug || {}; }
    function _fmt(x) { return String(Math.round(x * 10) / 10); }

    function _normalizeSheetType(t) {
        if (window.PricingCore && typeof window.PricingCore.normalizeSheetType === 'function') {
            return window.PricingCore.normalizeSheetType(t);
        }
        var v = String(t || '').toLowerCase().trim();
        if (v === 'mdf' || v === 'sandwich') return v;
        return 'melamine';
    }

    /** Best boardMaterial for a matKey from current wings (carpenter materials pricing). */
    function _boardMaterialForMatKey(matKey) {
        var wings = (typeof state !== 'undefined' && state && state.wings) ? state.wings : {};
        var sides = ['center', 'left', 'right'];
        var k = String(matKey || '');
        for (var i = 0; i < sides.length; i++) {
            var w = wings[sides[i]];
            if (!w) continue;
            if (w.materialBody === k || w.materialExternal === k || w.materialInternal === k ||
                w.materialBack === k || w.materialDesk === k || w.materialOpenCell === k) {
                if (w.boardMaterial === 'schleiflack') return _schleiflackSheetType(w, k);
                return _normalizeSheetType(w.boardMaterial);
            }
        }
        var c = wings.center;
        if (c && c.boardMaterial === 'schleiflack') return _schleiflackSheetType(c, k);
        return _normalizeSheetType(c && c.boardMaterial);
    }
    /** שלייפלאק: painted MDF fronts / shell (external Tambour colour), sandwich carcass. */
    function _schleiflackSheetType(w, k) {
        return (k && (k === w.materialExternal || k.indexOf('tambour_') === 0) && k !== w.materialBody) ? 'mdf' : 'sandwich';
    }

    /** Prefer carpenter stock-material sheet size; else EGGER / CNC defaults. */
    function _stockSheetSize(matKey, sheetType) {
        var pricing = (typeof window._getPricingCfg === 'function')
            ? window._getPricingCfg()
            : (window._pricingConfig || null);
        var hit = null;
        if (window.PricingCore && typeof window.PricingCore.findStockMaterial === 'function') {
            hit = window.PricingCore.findStockMaterial(
                pricing,
                matKey,
                sheetType != null ? sheetType : _boardMaterialForMatKey(matKey)
            );
        } else {
            var list = pricing && Array.isArray(pricing.stockMaterials) ? pricing.stockMaterials : [];
            var want = _normalizeSheetType(sheetType != null ? sheetType : _boardMaterialForMatKey(matKey));
            hit = list.find(function(x) {
                return x && x.key === matKey && _normalizeSheetType(x.sheetType) === want;
            }) || list.find(function(x) { return x && x.key === matKey; });
        }
        if (hit && Number(hit.sheetW) > 100 && Number(hit.sheetH) > 100) {
            return { w: Number(hit.sheetW), h: Number(hit.sheetH), fromStock: true, sheetType: hit.sheetType };
        }
        return null;
    }

    /** Resolve nest sheet size (mm) for a material key.
     *  Stock materials → their sheetW/H; EGGER → 2800×2070; else CNC cfg (default 2750×1220). */
    function _nestSheetSize(cfg, matKey, sheetType) {
        var stockSz = _stockSheetSize(matKey, sheetType || null);
        if (stockSz) return { w: stockSz.w, h: stockSz.h };
        if (window.PricingCore && typeof window.PricingCore.sheetSizeForMat === 'function') {
            var sz = window.PricingCore.sheetSizeForMat(matKey);
            if (sz && window.PricingCore.isEggerMatKey && window.PricingCore.isEggerMatKey(matKey)) {
                return { w: sz.w, h: sz.h };
            }
            if (sz && sz.w && sz.h) return { w: sz.w, h: sz.h };
        } else if (matKey && (String(matKey).indexOf('eg_') === 0 ||
            /^(u727|w1200|u232|u604|u638|H1367|H1307|H1227)$/.test(String(matKey)))) {
            return { w: 2800, h: 2070 };
        }
        return {
            w: Math.max(500, Number(cfg.sheetW) || 2750),
            h: Math.max(500, Number(cfg.sheetH) || 1220)
        };
    }

    /** Bottom-left shelf packing per material+thickness stock.
     *  Parts stay inset from the sheet edge (sheetMargin) — shops leave a frame for
     *  edge damage / transport knocks instead of cutting flush to the stock border. */
    window._cncNestSheets = function(result) {
        const cfg = result.cfg || {};
        const margin = Math.max(0, Number(cfg.sheetMargin != null ? cfg.sheetMargin : 15));
        const gap = Math.max(0, Number(cfg.nestGap) || 10);
        const allowRot = cfg.nestAllowRotate !== false;
        const nests = [];
        const dxfFile = _dbg().dxfFile;
        const entities = _dbg().entities;
        if (typeof dxfFile !== 'function' || typeof entities !== 'function') return nests;

        (result.stock || []).forEach(function(stock) {
            const sheetSz = _nestSheetSize(cfg, stock.matKey, stock.sheetType);
            const sheetW = sheetSz.w;
            const sheetH = sheetSz.h;
            const usableW = Math.max(1, sheetW - 2 * margin);
            const usableH = Math.max(1, sheetH - 2 * margin);
            // Expand qty into individual rects
            const parts = [];
            (stock.items || []).forEach(function(r) {
                for (let q = 0; q < (r.qty || 1); q++) {
                    parts.push({
                        r: r,
                        L: r.L,
                        W: r.W,
                        grain: !!r.grain,
                        id: r.id + (r.qty > 1 ? '#' + (q + 1) : '')
                    });
                }
            });
            // Large first
            parts.sort(function(a, b) { return (b.L * b.W) - (a.L * a.W) || (b.W - a.W); });

            const sheets = []; // { placements: [{part,x,y,rot}], usedArea }

            function fits(sheet, L, W, x, y) {
                if (x < margin - 0.01 || y < margin - 0.01) return false;
                if (x + L > sheetW - margin + 0.01 || y + W > sheetH - margin + 0.01) return false;
                for (let i = 0; i < sheet.placements.length; i++) {
                    const p = sheet.placements[i];
                    const pL = p.rot ? p.part.W : p.part.L;
                    const pW = p.rot ? p.part.L : p.part.W;
                    if (!(x + L + gap <= p.x || p.x + pL + gap <= x || y + W + gap <= p.y || p.y + pW + gap <= y)) {
                        return false;
                    }
                }
                return true;
            }

            function tryPlace(sheet, part) {
                const orients = [{ L: part.L, W: part.W, rot: false }];
                if (allowRot && (!part.grain || Math.abs(part.L - part.W) < 0.5)) {
                    orients.push({ L: part.W, W: part.L, rot: true });
                } else if (allowRot && !part.grain) {
                    orients.push({ L: part.W, W: part.L, rot: true });
                }
                // Candidate positions: inset origin + right/top of existing
                const xs = [margin], ys = [margin];
                sheet.placements.forEach(function(p) {
                    const pL = p.rot ? p.part.W : p.part.L;
                    const pW = p.rot ? p.part.L : p.part.W;
                    xs.push(p.x + pL + gap);
                    ys.push(p.y + pW + gap);
                });
                xs.sort(function(a, b) { return a - b; });
                ys.sort(function(a, b) { return a - b; });
                let best = null;
                orients.forEach(function(o) {
                    for (let yi = 0; yi < ys.length; yi++) {
                        for (let xi = 0; xi < xs.length; xi++) {
                            const x = xs[xi], y = ys[yi];
                            if (!fits(sheet, o.L, o.W, x, y)) continue;
                            const score = y * sheetW + x; // prefer bottom-left
                            if (!best || score < best.score) best = { x: x, y: y, rot: o.rot, score: score };
                        }
                    }
                });
                if (!best) return false;
                sheet.placements.push({ part: part, x: best.x, y: best.y, rot: best.rot });
                sheet.usedArea += part.L * part.W;
                return true;
            }

            parts.forEach(function(part) {
                // Skip boards larger than the usable (inset) area
                const maxDim = Math.max(part.L, part.W);
                const minDim = Math.min(part.L, part.W);
                if (maxDim > Math.max(usableW, usableH) + 0.5 || minDim > Math.min(usableW, usableH) + 0.5) {
                    // Oversized — dedicated sheet warning via empty util nest entry
                    const over = { placements: [], usedArea: part.L * part.W, oversize: part };
                    sheets.push(over);
                    return;
                }
                let placed = false;
                for (let s = 0; s < sheets.length; s++) {
                    if (sheets[s].oversize) continue;
                    if (tryPlace(sheets[s], part)) { placed = true; break; }
                }
                if (!placed) {
                    const sheet = { placements: [], usedArea: 0 };
                    if (!tryPlace(sheet, part)) {
                        // Force at inset origin even if overflow (should not happen after size check)
                        sheet.placements.push({ part: part, x: margin, y: margin, rot: false });
                        sheet.usedArea += part.L * part.W;
                    }
                    sheets.push(sheet);
                }
            });

            sheets.forEach(function(sheet, idx) {
                const ents = [];
                // Sheet outline (full stock)
                ents.push({
                    t: 'poly', layer: 'SHEET',
                    pts: [[0, 0], [sheetW, 0], [sheetW, sheetH], [0, sheetH]]
                });
                // Usable cut area (inside edge margin)
                if (margin > 0) {
                    ents.push({
                        t: 'poly', layer: 'SHEET_MARGIN',
                        pts: [
                            [margin, margin],
                            [sheetW - margin, margin],
                            [sheetW - margin, sheetH - margin],
                            [margin, sheetH - margin]
                        ]
                    });
                }
                ents.push({
                    t: 'text', layer: 'INFO', x: 20, y: sheetH - 30, h: 18,
                    text: (stock.matLabel || stock.matKey) + ' ' + _fmt(stock.T) + 'mm  sheet ' + (idx + 1) +
                        (margin > 0 ? ('  edge+' + _fmt(margin) + 'mm') : '')
                });
                if (sheet.oversize) {
                    ents.push({
                        t: 'text', layer: 'INFO', x: 20, y: sheetH / 2, h: 14,
                        text: 'OVERSIZE ' + sheet.oversize.id + ' ' + _fmt(sheet.oversize.L) + 'x' + _fmt(sheet.oversize.W)
                    });
                } else {
                    sheet.placements.forEach(function(pl) {
                        const r = pl.part.r;
                        // When rotated 90°, swap L/W in entity space by transforming
                        if (pl.rot) {
                            // Draw with swapped dims: build fake record view
                            const fake = Object.assign({}, r, { L: r.W, W: r.L });
                            // Remap outline/ops roughly via entities then… simpler: axis-aligned box + id
                            ents.push({
                                t: 'poly', layer: 'CUT_OUT',
                                pts: [
                                    [pl.x, pl.y], [pl.x + r.W, pl.y],
                                    [pl.x + r.W, pl.y + r.L], [pl.x, pl.y + r.L]
                                ]
                            });
                            ents.push({
                                t: 'text', layer: 'INFO', x: pl.x + 8, y: pl.y + 8, h: 10,
                                text: r.id + ' ROT90 ' + _fmt(r.L) + 'x' + _fmt(r.W)
                            });
                        } else {
                            const local = entities(r, 'A', pl.x, pl.y);
                            local.forEach(function(e) { ents.push(e); });
                        }
                    });
                }
                const util = Math.round((sheet.usedArea / (sheetW * sheetH)) * 1000) / 10;
                const file = 'sheets/sheet_' + String(stock.matKey || 'mat').replace(/[^\w.-]+/g, '_') +
                    (stock.sheetType ? '_' + stock.sheetType : '') +
                    '_' + _fmt(stock.T) + 'mm_' + String(idx + 1).padStart(2, '0') + '.dxf';
                nests.push({
                    file: file,
                    matKey: stock.matKey,
                    sheetType: stock.sheetType || null,
                    matLabel: stock.matLabel,
                    T: stock.T,
                    parts: sheet.oversize ? 1 : sheet.placements.length,
                    util: sheet.oversize ? 0 : util,
                    margin: margin,
                    dxf: dxfFile(ents)
                });
            });
        });
        return nests;
    };

    /** Printable sticker sheet — open in browser → Print → Save as PDF (Hebrew-safe). */
    window._cncBuildLabelsHtml = function(result, cabinetName) {
        const cfg = result.cfg || {};
        const lw = Math.max(30, Number(cfg.labelW) || 70);
        const lh = Math.max(18, Number(cfg.labelH) || 30);
        const cards = [];
        const spaceLabels = (result.panels || []).some(function(r) { return r && r.roomPos; });
        (result.panels || []).forEach(function(r) {
            for (let q = 0; q < (r.qty || 1); q++) {
                const join = (r.spaceJoins || []).map(function(j) {
                    return (j.partnerUnit || '') + (j.partnerRole ? (' — ' + j.partnerRole) : '') + (j.screws ? (' · ' + j.screws + ' ברגים') : '');
                }).join(' | ');
                cards.push(
                    '<div class="lbl' + (r.roomPos ? ' space' : '') + '">' +
                    '<div class="id">' + _esc(r.id) + (r.qty > 1 ? ' · ' + (q + 1) + '/' + r.qty : '') + '</div>' +
                    '<div class="name">' + _esc(r.name) + '</div>' +
                    '<div class="dim">' + _fmt(r.L) + ' × ' + _fmt(r.W) + ' × ' + _fmt(r.T) + ' מ״מ</div>' +
                    (r.roomPos ? '<div class="pos">חדר: X ' + r.roomPos.x + ' · Y ' + r.roomPos.y + ' · Z ' + r.roomPos.z + '</div>' : '') +
                    (join ? '<div class="pos">חיבור: ' + _esc(join) + '</div>' : '') +
                    '<div class="mat">' + _esc(r.matLabel || '') + '</div>' +
                    (r.design ? '<div class="mat">חזית מעוצבת: ' + _esc(r.design) + '</div>' : '') +
                    (cabinetName ? '<div class="cab">' + _esc(cabinetName) + '</div>' : '') +
                    '</div>'
                );
            }
        });
        return '<!DOCTYPE html><html lang="he" dir="rtl"><head><meta charset="utf-8">' +
            '<title>מדבקות CNC — ' + _esc(cabinetName || '') + '</title>' +
            '<style>' +
            '@page{margin:8mm} body{font-family:Arial,Helvetica,sans-serif;margin:0;padding:8px;background:#fff;color:#111}' +
            'h1{font-size:14px;margin:0 0 10px}' +
            '.grid{display:flex;flex-wrap:wrap;gap:4mm}' +
            '.lbl{width:' + lw + 'mm;height:' + (spaceLabels ? Math.max(lh, 42) : lh) + 'mm;border:1px solid #222;border-radius:2mm;padding:2mm 2.5mm;box-sizing:border-box;overflow:hidden;page-break-inside:avoid}' +
            '.pos{font-size:8px;margin-top:1px;direction:ltr;text-align:right}' +
            '.id{font-weight:800;font-size:11px;font-family:Consolas,monospace;direction:ltr;text-align:right}' +
            '.name{font-size:10px;font-weight:700;margin-top:1px}' +
            '.dim{font-size:10px;margin-top:2px;direction:ltr;text-align:right}' +
            '.mat,.cab{font-size:8px;color:#444;margin-top:1px}' +
            '@media print{body{padding:0} h1{display:none}}' +
            '</style></head><body>' +
            '<h1>מדבקות CNC — ' + _esc(cabinetName || '') + ' · ' + cards.length + ' מדבקות · הדפיסו ל-PDF</h1>' +
            '<div class="grid">' + cards.join('') + '</div>' +
            '<script>setTimeout(function(){/* auto-ready for print */},0)</script>' +
            '</body></html>';
    };

    function _esc(s) {
        return String(s == null ? '' : s)
            .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
    }

    /** Front and top assembly sheet for a shared-space CNC export. */
    window._cncBuildSpaceAssemblyHtml = function(result, cabinetName) {
        const panels = (result.panels || []).filter(function(r) { return r && r.roomBox; });
        const units = result.spaceUnits || [];
        const joins = result.spaceJoins || [];
        let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity, minZ = Infinity, maxZ = -Infinity;
        panels.forEach(function(r) {
            const b = r.roomBox;
            if (b.minX < minX) minX = b.minX; if (b.maxX > maxX) maxX = b.maxX;
            if (b.minY < minY) minY = b.minY; if (b.maxY > maxY) maxY = b.maxY;
            if (b.minZ < minZ) minZ = b.minZ; if (b.maxZ > maxZ) maxZ = b.maxZ;
        });
        if (!isFinite(minX)) { minX = 0; maxX = 1000; minY = 0; maxY = 1000; minZ = 0; maxZ = 600; }
        const pad = 80;
        minX -= pad; maxX += pad; minY -= pad; maxY += pad; minZ -= pad; maxZ += pad;
        const colors = ['#dbeafe', '#dcfce7', '#fef3c7', '#fce7f3', '#e0e7ff', '#ffedd5'];
        const unitColor = {};
        units.forEach(function(u, i) { unitColor[u.key] = colors[i % colors.length]; });
        function viewSvg(kind) {
            const horiz = kind === 'front' ? 'x' : 'x';
            const vertMin = kind === 'front' ? minY : minZ;
            const vertMax = kind === 'front' ? maxY : maxZ;
            const w = Math.max(1, maxX - minX);
            const h = Math.max(1, vertMax - vertMin);
            const sorted = panels.slice().sort(function(a, b) {
                const aa = (a.roomBox.maxX - a.roomBox.minX) * (kind === 'front' ? (a.roomBox.maxY - a.roomBox.minY) : (a.roomBox.maxZ - a.roomBox.minZ));
                const bb = (b.roomBox.maxX - b.roomBox.minX) * (kind === 'front' ? (b.roomBox.maxY - b.roomBox.minY) : (b.roomBox.maxZ - b.roomBox.minZ));
                return bb - aa;
            });
            const rects = sorted.map(function(r) {
                const b = r.roomBox;
                const x = b.minX - minX;
                const yTop = kind === 'front' ? b.maxY : b.maxZ;
                const y = vertMax - yTop;
                const rw = Math.max(2, b.maxX - b.minX);
                const rh = Math.max(2, (kind === 'front' ? b.maxY - b.minY : b.maxZ - b.minZ));
                const fill = unitColor[r.unitKey] || '#f1f5f9';
                const fs = Math.max(11, Math.min(22, rh * 0.72, rw / 3.2));
                const label = (rw >= 36 && rh >= 12) ? ('<text x="' + (x + rw / 2) + '" y="' + (y + rh / 2) + '" text-anchor="middle" dominant-baseline="middle" font-size="' + fs.toFixed(1) + '" fill="#0f172a">' + _esc(r.id) + '</text>') : '';
                return '<rect x="' + x + '" y="' + y + '" width="' + rw + '" height="' + rh + '" fill="' + fill + '" fill-opacity="0.72" stroke="#334155" stroke-width="2"/>' + label;
            }).join('');
            const title = kind === 'front' ? 'מבט חזית' : 'מבט על';
            const axis = kind === 'front' ? 'X שמאלה→ימינה · Y מהרצפה' : 'X שמאלה→ימינה · Z מהקיר האחורי';
            return '<section><h2>' + title + '</h2><div class="axis">' + axis + '</div>' +
                '<svg viewBox="0 0 ' + w + ' ' + h + '" xmlns="http://www.w3.org/2000/svg">' + rects + '</svg></section>';
        }
        const order = units.map(function(u, i) {
            return '<li>' + (i + 1) + '. ' + _esc(u.name) + '</li>';
        }).join('');
        const joinRows = joins.map(function(j) {
            return '<tr><td>' + _esc(j.aId || '') + '</td><td>' + _esc(j.aUnit || '') + ' — ' + _esc(j.aRole || '') + '</td>' +
                '<td>' + _esc(j.bId || '') + '</td><td>' + _esc(j.bUnit || '') + ' — ' + _esc(j.bRole || '') + '</td>' +
                '<td>' + (j.screws || '') + '</td></tr>';
        }).join('') || '<tr><td colspan="5">לא זוהו דפנות צמודות לחיבור</td></tr>';
        const partRows = panels.map(function(r) {
            const p = r.roomPos || {};
            return '<tr><td>' + _esc(r.id) + '</td><td>' + _esc(r.name) + '</td><td>' + (p.x != null ? p.x : '') + '</td><td>' +
                (p.y != null ? p.y : '') + '</td><td>' + (p.z != null ? p.z : '') + '</td></tr>';
        }).join('');
        return '<!DOCTYPE html><html lang="he" dir="rtl"><head><meta charset="utf-8">' +
            '<title>דף הרכבה — ' + _esc(cabinetName || '') + '</title>' +
            '<style>' +
            'body{font-family:Arial,Helvetica,sans-serif;margin:16px;color:#0f172a}' +
            'h1{font-size:18px;margin:0 0 6px} h2{font-size:15px;margin:16px 0 4px}' +
            '.note,.axis{font-size:12px;color:#475569;margin-bottom:8px}' +
            'svg{width:100%;max-width:980px;height:auto;background:#f8fafc;border:1px solid #cbd5e1}' +
            'table{border-collapse:collapse;width:100%;margin-top:8px;font-size:12px}' +
            'th,td{border:1px solid #cbd5e1;padding:4px 6px;text-align:right}' +
            'th{background:#f1f5f9}' +
            '@media print{body{margin:8mm}}' +
            '</style></head><body>' +
            '<h1>דף הרכבה — קבוצת מרחב' + (cabinetName ? (' · ' + _esc(cabinetName)) : '') + '</h1>' +
            '<p class="note">מידות במ״מ. X מהקיר השמאלי, Y מהרצפה, Z מהקיר האחורי. כל מזהה תואם למדבקה ולקובץ ה-DXF. החיבור בין יחידות נעשה באתר בברגים, בקידוחים המקדימים שבדפנות הצמודות.</p>' +
            '<h2>סדר הצבה</h2><ol>' + order + '</ol>' +
            viewSvg('front') + viewSvg('top') +
            '<h2>ממשקי חיבור</h2><table><thead><tr><th>מזהה</th><th>חלק</th><th>מזהה</th><th>חלק נגדי</th><th>ברגים</th></tr></thead><tbody>' + joinRows + '</tbody></table>' +
            '<h2>מיקום החלקים</h2><table><thead><tr><th>מזהה</th><th>חלק</th><th>X</th><th>Y</th><th>Z</th></tr></thead><tbody>' + partRows + '</tbody></table>' +
            '</body></html>';
    };

    /**
     * Build a ZIP for every cart cabinet (skips on-hold). Restores editor when done.
     */
    window._cncBuildOrderZip = async function(cfg, buildFn, downloadFn) {
        const cart = (typeof state !== 'undefined' && state.orderCart) ? state.orderCart : [];
        if (!cart.length) throw new Error('העגלה ריקה — אין ארונות לייצוא');
        if (typeof window._snapshotEditorState !== 'function' || typeof window._restoreEditorState !== 'function') {
            throw new Error('לא ניתן לייצא הזמנה — פונקציות שמירת מצב עורך חסרות');
        }
        const x3 = window._export3DDebug || {};
        const JSZip = await (x3.loadJSZip ? x3.loadJSZip() : Promise.reject(new Error('JSZip')));
        const zip = new JSZip();
        const snap = window._snapshotEditorState();
        const summary = [];
        try {
            let n = 0;
            const donePairs = {};
            for (let i = 0; i < cart.length; i++) {
                const item = cart[i];
                if (!item || !item.rawState) continue;
                if (typeof window._cartItemOnHold === 'function' && window._cartItemOnHold(item)) continue;
                const pairId = (typeof window._spacePairIdOf === 'function') ? window._spacePairIdOf(item) : null;
                if (pairId) {
                    if (donePairs[pairId]) continue;
                    donePairs[pairId] = true;
                }
                n++;
                // For a space group: load the host (lowest slot) so companions rebuild correctly
                let applyItem = item;
                let groupMembers = 1;
                if (pairId && typeof window._getSpacePairInfoAt === 'function') {
                    const info = window._getSpacePairInfoAt(i);
                    if (info && info.members && info.members.length >= 2) {
                        groupMembers = info.members.length;
                        const host = info.members.reduce(function(a, b) {
                            return (a.slot <= b.slot) ? a : b;
                        });
                        applyItem = cart[host.index] || item;
                    }
                }
                if (typeof window._applyRawStateForCapture === 'function') {
                    window._applyRawStateForCapture(applyItem.rawState);
                }
                if (typeof state !== 'undefined') {
                    state.editingCartIndex = cart.indexOf(applyItem);
                }
                if (typeof buildCabinet === 'function') buildCabinet();
                if (pairId && typeof window._rebuildSpaceCompanion === 'function') {
                    window._spaceIsolateMode = false;
                    window._rebuildSpaceCompanion();
                }
                // Let the engine settle
                await new Promise(function(r) { setTimeout(r, 30); });
                const baseName = (applyItem.spec && (applyItem.spec.customName || applyItem.spec.name))
                    || applyItem.customName
                    || (applyItem.rawState && applyItem.rawState.cabinetName)
                    || ('ארון_' + n);
                const cabName = String(baseName).replace(/[\\/:*?"<>|]+/g, '_');
                const folder = String(n).padStart(2, '0') + '_' + cabName +
                    (groupMembers > 1 ? ('_קבוצה' + groupMembers) : '');
                const localCfg = Object.assign({}, cfg, {
                    exportScope: (groupMembers > 1) ? 'spaceGroup' : 'cabinet'
                });
                const result = buildFn(localCfg);
                // Prefix panel ids in cutlist notes with cabinet folder for clarity
                result.panels.forEach(function(p) {
                    p.notes = (p.notes || []).concat([
                        (groupMembers > 1 ? 'קבוצת מרחב: ' : 'ארון: ') + cabName
                    ]);
                });
                await downloadFn(result, { zip: zip, folder: folder, fileName: cabName });
                summary.push(folder + ' — ' + result.total + ' לוחות' +
                    (groupMembers > 1 ? (' · ' + groupMembers + ' יחידות') : ''));
            }
            if (!n) throw new Error('לא נמצאו ארונות פעילים בעגלה');
            zip.file('ORDER_README.txt',
                '\uFEFFAnyCloset 3D — ייצוא CNC להזמנה שלמה\r\n' +
                'תאריך: ' + new Date().toLocaleString('he-IL') + '\r\n\r\n' +
                'כל תיקייה = ארון אחד, או קבוצת מרחב כיחידה אחת (עם חיבורים בין יחידות צמודות).\r\n' +
                summary.map(function(s) { return '- ' + s; }).join('\r\n') + '\r\n\r\n' +
                'G-code אינו כלול.\r\n'
            );
            const orderName = (typeof state !== 'undefined' && state.projectName) ? state.projectName : 'הזמנה';
            if (x3.download) {
                x3.download(await zip.generateAsync({ type: 'blob' }), orderName + ' - CNC הזמנה.zip');
            }
        } finally {
            window._restoreEditorState(snap);
            if (typeof buildCabinet === 'function') buildCabinet();
        }
    };

    /**
     * Materials pricing from CNC sheet nesting (no export UI).
     * Counts nested stock sheets per matKey × sheetPrice from pricing stockMaterials.
     * Returns null when CNC build/nest is unavailable or the scene has no panels.
     */
    var _nestCostCache = { key: '', result: null };

    function _nestPricingFingerprint(pricingCfg) {
        var wings = (typeof state !== 'undefined' && state && state.wings) ? state.wings : {};
        var stock = (pricingCfg && pricingCfg.stockMaterials) || [];
        var wingBits = ['center', 'left', 'right'].map(function(side) {
            var w = wings[side];
            if (!w) return side + ':0';
            return [
                side, w.width, w.globalHeight, w.depth, w.cabinetModel, w.boardMaterial,
                w.materialBody, w.materialExternal, w.materialInternal, w.materialBack,
                w.hasDoors ? 1 : 0,
                JSON.stringify(w.outerShell || null),
                (w.columns || []).map(function(c) {
                    return [c.type, c.width, c.shelves, (c.doors || []).length,
                        (c.compartments || []).map(function(x) { return x && x.type; }).join('.')].join(':');
                }).join('|')
            ].join(',');
        }).join(';');
        var stockBits = stock.map(function(s) {
            return [s.key, s.sheetType || 'melamine', s.sheetPrice, s.sheetW, s.sheetH].join(':');
        }).join('|');
        return wingBits + '##' + stockBits + '##' +
            (pricingCfg && pricingCfg.materialsBoardPrice) + ':' +
            (pricingCfg && pricingCfg.materialsMultiplier);
    }

    window._cncMaterialsNestCost = function(pricingCfg, opts) {
        opts = opts || {};
        pricingCfg = pricingCfg || ((typeof window._getPricingCfg === 'function')
            ? window._getPricingCfg() : (window._pricingConfig || {}));
        var dbg = window._exportCncDebug;
        if (!dbg || typeof dbg.build !== 'function' || typeof window._cncNestSheets !== 'function') {
            return null;
        }
        if (typeof state === 'undefined' || !state || !state.wings) return null;

        var key = _nestPricingFingerprint(pricingCfg);
        if (!opts.force && _nestCostCache.key === key && _nestCostCache.result) {
            return _nestCostCache.result;
        }

        var cncCfg = Object.assign({}, dbg.defaults || {}, {
            nestSheets: true,
            pdfLabels: false,
            exportScope: 'cabinet'
        }, opts.cnc || {});

        var result;
        try {
            result = dbg.build(cncCfg);
        } catch (err) {
            console.warn('[materials-nest] build failed', err);
            return null;
        }
        if (!result || !result.total) return null;

        // Ensure nests exist even if build skipped them
        var nests = result.nests;
        if (!nests || !nests.length) {
            try { nests = window._cncNestSheets(result) || []; } catch (e2) { nests = []; }
        }
        if (!nests.length) return null;

        var stockList = Array.isArray(pricingCfg.stockMaterials) ? pricingCfg.stockMaterials : [];
        if (window.PricingCore && typeof window.PricingCore.normalizeStockMaterials === 'function') {
            stockList = window.PricingCore.normalizeStockMaterials(stockList);
        }
        var fallbackPrice = Number(pricingCfg.materialsBoardPrice) || 400;
        var byMat = {};
        nests.forEach(function(n) {
            var mk = n.matKey || 'unknown';
            var id = mk + (n.sheetType ? '|' + n.sheetType : '');
            if (!byMat[id]) {
                byMat[id] = {
                    matKey: mk,
                    matLabel: n.matLabel || mk,
                    nestSheetType: n.sheetType || null,
                    sheets: 0,
                    sheetPrice: 0,
                    priced: false
                };
            }
            byMat[id].sheets++;
        });

        var lines = [];
        var cost = 0;
        var missing = [];
        Object.keys(byMat).forEach(function(id) {
            var row = byMat[id];
            var mk = row.matKey;
            var boardMat = row.nestSheetType || _boardMaterialForMatKey(mk);
            var hit = null;
            if (window.PricingCore && typeof window.PricingCore.findStockMaterial === 'function') {
                hit = window.PricingCore.findStockMaterial(pricingCfg, mk, boardMat);
            } else {
                hit = stockList.find(function(x) {
                    return x && x.key === mk && _normalizeSheetType(x.sheetType) === boardMat;
                }) || stockList.find(function(x) { return x && x.key === mk; });
            }
            var price = hit && Number(hit.sheetPrice) > 0 ? Number(hit.sheetPrice) : 0;
            if (price <= 0 && fallbackPrice > 0) price = fallbackPrice;
            row.sheetPrice = price;
            row.sheetType = hit ? (hit.sheetType || boardMat) : boardMat;
            row.priced = price > 0;
            row.subtotal = row.sheets * price;
            if (!row.priced) missing.push(mk);
            cost += row.subtotal;
            lines.push(row);
        });

        var out = {
            ok: true,
            cost: cost,
            sheetCount: nests.length,
            panelCount: result.total,
            lines: lines,
            missingPrices: missing,
            nests: nests
        };
        _nestCostCache = { key: key, result: out };
        return out;
    };

    window._cncInvalidateMaterialsNestCache = function() {
        _nestCostCache = { key: '', result: null };
    };

    // Register SHEET layer color hint via existing DXF writer (unknown layers default to 4)
})();
