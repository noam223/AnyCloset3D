// =============================================================================
// Room Plan Mode — 2D top-down SVG planner synced with 3D room
// =============================================================================

(function() {
    'use strict';

    window._roomPlanSubview = window._roomPlanSubview || '2d';
    window._roomPlanDrag = null;
    window._roomPlanSaved = null;
    window._roomPlanPending3D = false;
    window._chairPosOverride = window._chairPosOverride || null;
    window._roomPlanRenderQueued = false;

    /** Scene-frame AABB → room coordinates (identity if the room helpers are missing). */
    function _toRoomRect(minX, maxX, minZ, maxZ) {
        if (typeof window._worldRectToRoom === 'function') return window._worldRectToRoom(minX, maxX, minZ, maxZ);
        return { minX: minX, maxX: maxX, minZ: minZ, maxZ: maxZ };
    }

    /** Map a local XZ point through a room/scene pose (matches Object3D rotation.y). */
    function _poseMapXZ(pose, x, z) {
        pose = pose || { x: 0, z: 0, rotation: 0 };
        const th = (pose.rotation || 0) * Math.PI / 180;
        const c = Math.cos(th), s = Math.sin(th);
        return {
            x: (pose.x || 0) + x * c + z * s,
            z: (pose.z || 0) - x * s + z * c
        };
    }

    function _poseMapDir(pose, dx, dz) {
        const th = ((pose && pose.rotation) || 0) * Math.PI / 180;
        const c = Math.cos(th), s = Math.sin(th);
        return { x: dx * c + dz * s, z: -dx * s + dz * c };
    }

    function _poseCompose(a, b) {
        const p = _poseMapXZ(a, (b && b.x) || 0, (b && b.z) || 0);
        let r = (((a && a.rotation) || 0) + ((b && b.rotation) || 0)) % 360;
        if (r < 0) r += 360;
        return { x: p.x, z: p.z, rotation: r };
    }

    /**
     * Corner / walk-in / kitchen-L plan shape in room coords.
     * Returns null for a single rectangular run (caller keeps AABB drawing).
     */
    function _cabinetPlanShape(wings, pose) {
        const partsFn = window._spaceCabinetPlanParts || null;
        const parts = partsFn
            ? partsFn(wings)
            : (typeof window._spaceCabinetPlanRects === 'function'
                ? (window._spaceCabinetPlanRects(wings) || []).map(function(r) {
                    return { minX: r[0], maxX: r[1], minZ: r[2], maxZ: r[3], role: 'center', side: null };
                })
                : null);
        if (!parts || parts.length < 2) return null;
        const polys = [];
        // Merge full-corner arms into one connected L polygon (no internal gap/stroke).
        const fcSidesDone = {};
        parts.forEach(function(p) {
            const role = p.role || 'center';
            if (role === 'fc-h' || role === 'fc-v') {
                const key = p.side || 'right';
                if (fcSidesDone[key]) return;
                fcSidesDone[key] = true;
                const h = parts.find(function(q) { return q.role === 'fc-h' && q.side === p.side; });
                const v = parts.find(function(q) { return q.role === 'fc-v' && q.side === p.side; });
                if (!h || !v) return;
                const L = p.side === 'left';
                const fcSize = p.fcSize || h.fcSize || 100;
                // Connected L ring in local XZ (clockwise from back-inner corner)
                const ring = L
                    ? [
                        [h.maxX, h.minZ], [h.minX, h.minZ], [h.minX, v.maxZ],
                        [v.maxX, v.maxZ], [v.maxX, h.maxZ], [h.maxX, h.maxZ]
                    ]
                    : [
                        [h.minX, h.minZ], [h.maxX, h.minZ], [h.maxX, v.maxZ],
                        [v.minX, v.maxZ], [v.minX, h.maxZ], [h.minX, h.maxZ]
                    ];
                polys.push({
                    role: 'fc',
                    side: p.side || null,
                    wCm: Math.round(fcSize),
                    dCm: Math.round(fcSize),
                    fcSize: fcSize,
                    pts: ring.map(function(xz) { return _poseMapXZ(pose, xz[0], xz[1]); })
                });
                return;
            }
            polys.push({
                role: role,
                side: p.side || null,
                wCm: Math.round(Math.abs(p.maxX - p.minX)),
                dCm: Math.round(Math.abs(p.maxZ - p.minZ)),
                pts: [
                    _poseMapXZ(pose, p.minX, p.minZ),
                    _poseMapXZ(pose, p.maxX, p.minZ),
                    _poseMapXZ(pose, p.maxX, p.maxZ),
                    _poseMapXZ(pose, p.minX, p.maxZ)
                ]
            });
        });
        let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
        polys.forEach(function(poly) {
            poly.pts.forEach(function(pt) {
                minX = Math.min(minX, pt.x); maxX = Math.max(maxX, pt.x);
                minZ = Math.min(minZ, pt.z); maxZ = Math.max(maxZ, pt.z);
            });
        });
        // Fronts: main run faces +Z; full-corner opens into the L cavity; side/return face inward.
        const fronts = [];
        parts.forEach(function(p) {
            const role = p.role || 'center';
            const L = p.side === 'left';
            if (role === 'center' || role === 'wing') {
                if (role === 'center') {
                    fronts.push({
                        a: _poseMapXZ(pose, p.minX, p.maxZ),
                        b: _poseMapXZ(pose, p.maxX, p.maxZ),
                        dir: _poseMapDir(pose, 0, 1)
                    });
                } else {
                    const xf = L ? p.maxX : p.minX;
                    fronts.push({
                        a: _poseMapXZ(pose, xf, p.minZ),
                        b: _poseMapXZ(pose, xf, p.maxZ),
                        dir: _poseMapDir(pose, L ? 1 : -1, 0)
                    });
                }
                return;
            }
            if (role === 'fc-h') {
                // Open face into the L cavity (+Z), only the lip not covered by the vertical arm.
                const fcV = parts.find(function(q) { return q.role === 'fc-v' && q.side === p.side; });
                const wingD = fcV ? (fcV.maxX - fcV.minX) : 54;
                const xA = L ? p.maxX : p.minX;
                const xB = L ? p.minX + wingD : p.maxX - wingD;
                if (Math.abs(xB - xA) > 1) {
                    fronts.push({
                        a: _poseMapXZ(pose, Math.min(xA, xB), p.maxZ),
                        b: _poseMapXZ(pose, Math.max(xA, xB), p.maxZ),
                        dir: _poseMapDir(pose, 0, 1)
                    });
                }
                return;
            }
            if (role === 'fc-v') {
                // Open face of the vertical arm into the L cavity (toward the main run)
                const xf = L ? p.maxX : p.minX;
                fronts.push({
                    a: _poseMapXZ(pose, xf, p.minZ),
                    b: _poseMapXZ(pose, xf, p.maxZ),
                    dir: _poseMapDir(pose, L ? 1 : -1, 0)
                });
            }
        });
        return { polys: polys, fronts: fronts, minX: minX, maxX: maxX, minZ: minZ, maxZ: maxZ };
    }

    function _meshRoomBox(obj) {
        if (typeof window._roomLocalBox === 'function') return window._roomLocalBox(obj);
        obj.updateMatrixWorld(true);
        return new THREE.Box3().setFromObject(obj);
    }

    function _is2dPlan() {
        return state.viewMode === 'room-plan' && window._roomPlanSubview === '2d';
    }

    /** Push 2D position changes into the Three.js room (call only when leaving 2D or exiting plan mode). */
    window._syncRoomPlanTo3D = function() {
        if (!window._roomPlanPending3D) return;
        window._roomPlanPending3D = false;
        if (typeof _buildRoom === 'function') _buildRoom();
    };

    function _dbgState() {
        return (typeof window._roomDbgState === 'function') ? window._roomDbgState() : {};
    }

    /** Entering 3D inside room plan: make sure the room actually exists; repair and report if not. */
    function _ensureRoomOn3dSwitch() {
        if (state.viewMode !== 'room-plan') return;
        const rg = window._roomGroup;
        const before = _dbgState();
        if (typeof window._roomDbg === 'function') window._roomDbg('2D → 3D', before);
        if (rg && rg.children.length > 0 && rg.visible) return;

        const reasons = [];
        if (window._roomVisible === false) { reasons.push('_roomVisible=false'); window._roomVisible = true; }
        if (window._isDragging) { reasons.push('_isDragging stuck'); window._isDragging = false; }
        if (state.wingEditMode) reasons.push('wingEditMode on');
        if (rg && !rg.visible) reasons.push('group hidden');
        if (rg && rg.children.length === 0) reasons.push('group empty');
        if (typeof _buildRoom === 'function') _buildRoom();
        if (rg && !state.wingEditMode) rg.visible = true;

        console.warn('[room] Room was missing when switching to 3D — rebuilt. Reasons: ' + (reasons.join(', ') || 'unknown'),
            { before: before, after: _dbgState() });
    }

    const FURN_COLORS = {
        cabinet:     { fill: '#e8edf3', stroke: '#1E3A5F', label: 'הארון שלך' },
        bed:         { fill: '#f1f5f9', stroke: '#64748b', label: 'מיטה' },
        chair:       { fill: '#f8fafc', stroke: '#94a3b8', label: 'כסא' },
        'cabinet-desk': { fill: '#e2e8f0', stroke: '#64748b', label: 'שולחן ארון' },
        nightstand:  { fill: '#f5f0e8', stroke: '#92706a', label: 'שידה' },
        'room-desk': { fill: '#fef3c7', stroke: '#d97706', label: 'שולחן עבודה' },
        'room-door': { fill: '#dbeafe', stroke: '#0284c7', label: 'דלת' },
        'room-cab':  { fill: '#dcfce7', stroke: '#059669', label: 'פריט מהפרויקט' },
        'space-cab': { fill: '#dcfce7', stroke: '#047857', label: 'ארון במרחב' }
    };

    function _rectFromCenter(cx, cz, halfW, halfD, rotDeg) {
        const rot = ((rotDeg || 0) * Math.PI) / 180;
        const cos = Math.cos(rot), sin = Math.sin(rot);
        const corners = [
            { x: -halfW, z: -halfD }, { x: halfW, z: -halfD },
            { x: halfW, z: halfD }, { x: -halfW, z: halfD }
        ].map(function(c) {
            return { x: cx + c.x * cos - c.z * sin, z: cz + c.x * sin + c.z * cos };
        });
        const xs = corners.map(function(c) { return c.x; });
        const zs = corners.map(function(c) { return c.z; });
        return {
            minX: Math.min.apply(null, xs), maxX: Math.max.apply(null, xs),
            minZ: Math.min.apply(null, zs), maxZ: Math.max.apply(null, zs)
        };
    }

    function _makeFurnItem(id, rect, draggable, label, extra) {
        const item = {
            id: id,
            minX: rect.minX, maxX: rect.maxX,
            minZ: rect.minZ, maxZ: rect.maxZ,
            draggable: !!draggable,
            label: label || (FURN_COLORS[id] && FURN_COLORS[id].label) || id
        };
        if (extra) Object.keys(extra).forEach(function(k) { item[k] = extra[k]; });
        return item;
    }

    function _colorToSvg(hex) {
        const n = (hex >>> 0) & 0xffffff;
        return '#' + n.toString(16).padStart(6, '0');
    }

    function _isRoomExtraCabId(id) {
        return String(id || '').indexOf('room-cab-') === 0;
    }

    function _isSpacePairCabId(id) {
        return String(id || '').indexOf('space-cab-') === 0;
    }

    function _isProjectDesk(item) {
        if (!item) return false;
        if (item.spec && item.spec.isWritingDesk) return true;
        return !!(item.rawState && item.rawState.presetId === 'writing-desk');
    }

    function _projectItemIcon(item) {
        return _isProjectDesk(item) ? 'fa-desktop' : 'fa-warehouse';
    }

    function _escHtmlRp(s) {
        return String(s == null ? '' : s)
            .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
    }

    function _furnColors(item) {
        if (item.customColor != null) {
            return { fill: _colorToSvg(item.customColor), stroke: '#64748b' };
        }
        if (_isRoomExtraCabId(item.id)) return FURN_COLORS['room-cab'];
        if (item.isSpacePairCab || _isSpacePairCabId(item.id)) return FURN_COLORS['space-cab'];
        if (item.isRoomDoor) return FURN_COLORS['room-door'];
        return FURN_COLORS[item.id] || FURN_COLORS.chair;
    }

    function _layer() { return document.getElementById('room-plan-layer'); }
    function _svg() { return document.getElementById('room-plan-svg'); }

    function _getBounds() {
        return window._roomBounds || null;
    }

    function _roomDims() {
        const b = _getBounds();
        if (!b) return { w: 500, d: 500 };
        return { w: b.rightX - b.leftX, d: b.frontZ - b.backZ };
    }

    window._roomPlanZoom = window._roomPlanZoom || 1;
    window._roomPlanPanX = window._roomPlanPanX || 0;
    window._roomPlanPanY = window._roomPlanPanY || 0;

    const ZOOM_MIN = 0.25;
    const ZOOM_MAX = 5;

    function _resetRoomPlanView() {
        window._roomPlanZoom = 1;
        window._roomPlanPanX = 0;
        window._roomPlanPanY = 0;
    }

    function _calcTransform(svgW, svgH) {
        const b = _getBounds();
        if (!b) return null;
        const roomW = b.rightX - b.leftX;
        const roomD = b.frontZ - b.backZ;
        // Fit niches too — they reach beyond the room walls, with their dimensions further out
        let ox = b.leftX, oz = b.backZ, ex = b.rightX, ez = b.frontZ;
        let hasNiche = false;
        if (typeof window._getRoomWallFeaturePoses === 'function') {
            window._getRoomWallFeaturePoses(b).forEach(function(f) {
                if (f.type === 'niche') hasNiche = true;
                ox = Math.min(ox, f.minX); oz = Math.min(oz, f.minZ);
                ex = Math.max(ex, f.maxX); ez = Math.max(ez, f.maxZ);
            });
        }
        const pad = hasNiche ? 108 : 72;
        let baseScale = Math.min((svgW - pad * 2) / (ex - ox), (svgH - pad * 2) / (ez - oz));
        // Keep the fit still while dragging, or resizing a niche would slide the plan under the pointer
        const lock = window._roomPlanFitLock;
        if (window._roomPlanDrag && lock && lock.w === svgW && lock.h === svgH) {
            ox = lock.ox; oz = lock.oz; baseScale = lock.baseScale;
        } else {
            window._roomPlanFitLock = { ox: ox, oz: oz, baseScale: baseScale, w: svgW, h: svgH };
        }
        const zoom = window._roomPlanZoom || 1;
        const scale = baseScale * zoom;
        return {
            b, pad, scale, baseScale, zoom, svgW, svgH, roomW, roomD, ox, oz,
            panX: window._roomPlanPanX || 0,
            panY: window._roomPlanPanY || 0,
            cx: svgW / 2,
            cy: svgH / 2
        };
    }

    function _w2s(x, z, tf) {
        const bx = tf.pad + (x - tf.ox) * tf.baseScale;
        const by = tf.pad + (z - tf.oz) * tf.baseScale;
        const zoom = tf.zoom || 1;
        return {
            x: tf.cx + (bx - tf.cx) * zoom + tf.panX,
            y: tf.cy + (by - tf.cy) * zoom + tf.panY
        };
    }

    function _s2w(sx, sy, tf) {
        const zoom = tf.zoom || 1;
        const bx = tf.cx + (sx - tf.cx - tf.panX) / zoom;
        const by = tf.cy + (sy - tf.cy - tf.panY) / zoom;
        return {
            x: tf.ox + (bx - tf.pad) / tf.baseScale,
            z: tf.oz + (by - tf.pad) / tf.baseScale
        };
    }

    function _applyRoomPlanWheel(e) {
        if (!_is2dPlan()) return;
        e.preventDefault();
        const tf = window._roomPlanTransform;
        if (!tf) return;

        const svg = _svg();
        const rect = svg ? svg.getBoundingClientRect() : null;
        const mx = rect ? e.clientX - rect.left : tf.cx;
        const my = rect ? e.clientY - rect.top : tf.cy;

        const factor = e.deltaY > 0 ? 0.9 : 1.1;
        const oldZoom = window._roomPlanZoom || 1;
        const newZoom = Math.max(ZOOM_MIN, Math.min(ZOOM_MAX, oldZoom * factor));
        if (newZoom === oldZoom) return;

        const ratio = newZoom / oldZoom;
        const panX = window._roomPlanPanX || 0;
        const panY = window._roomPlanPanY || 0;
        window._roomPlanZoom = newZoom;
        window._roomPlanPanX = mx - tf.cx - (mx - tf.cx - panX) * ratio;
        window._roomPlanPanY = my - tf.cy - (my - tf.cy - panY) * ratio;
        _queueRoomPlanRender();
    }

    /** Door-side edge of a cabinet whose center wing spans ±w/2 × ±d/2 around (cx,cz), rotated like Object3D.rotation.y. */
    function _cabFront(cx, cz, w, d, rotDeg, offX) {
        const th = (rotDeg || 0) * Math.PI / 180;
        const c = Math.cos(th), s = Math.sin(th);
        function tr(x, z) { return { x: cx + x * c + z * s, z: cz - x * s + z * c }; }
        const ox = offX || 0;
        return { a: tr(ox - w / 2, d / 2), b: tr(ox + w / 2, d / 2), dir: { x: s, z: c } };
    }

    function _getCabinetRect() {
        if (typeof window._roomHostRectAt !== 'function') return null;
        const r = window._roomHostRectAt();
        const item = {
            id: 'cabinet',
            minX: r.minX, maxX: r.maxX,
            minZ: r.minZ, maxZ: r.maxZ,
            draggable: true,
            label: FURN_COLORS.cabinet.label
        };
        const wing = state.wings && state.wings.center;
        if (typeof window._getRoomHostPose === 'function') {
            const pose = window._getRoomHostPose();
            const shape = _cabinetPlanShape(state.wings, pose);
            if (shape) {
                item.minX = shape.minX; item.maxX = shape.maxX;
                item.minZ = shape.minZ; item.maxZ = shape.maxZ;
                item.planPolys = shape.polys;
                item.fronts = shape.fronts;
                item.front = shape.fronts[0] || null;
            } else {
                const w = (wing && wing.width) || state.width || 160;
                const d = (wing && wing.depth) || state.depth || 54;
                const offX = (typeof cabinetGroup !== 'undefined' && cabinetGroup) ? (cabinetGroup.position.x || 0) : 0;
                item.front = _cabFront(pose.x, pose.z, w, d, pose.rotation, offX);
            }
        }
        return item;
    }

    function _getBedRect() {
        if (window._bedVisible === false) return null;
        const usePos = _is2dPlan() || window._roomPlanDrag;
        if (!usePos && window._bedMesh) {
            const box = _meshRoomBox(window._bedMesh);
            return {
                id: 'bed',
                minX: box.min.x, maxX: box.max.x,
                minZ: box.min.z, maxZ: box.max.z,
                draggable: true,
                label: FURN_COLORS.bed.label
            };
        }
        const bp = window._bedPos || { x: 150, z: 200 };
        const r = _bedFootprint(bp.x, bp.z);
        return {
            id: 'bed',
            minX: r.minX, maxX: r.maxX,
            minZ: r.minZ, maxZ: r.maxZ,
            draggable: true,
            label: FURN_COLORS.bed.label
        };
    }

    /** Bed frame size in cm ({ w, l }): the 3D model's footprint, adjusted when the width changed in 2D. */
    function _bedSize() {
        const mattress = window._bedWidthCm || 160;
        const fp = window._bedFootprintCm;
        if (!fp || !(fp.w > 0) || !(fp.l > 0)) return { w: mattress, l: 200 };
        return { w: fp.w + (mattress - (fp.forWidth || mattress)), l: fp.l };
    }

    function _bedFootprint(cx, cz) {
        const sz = _bedSize();
        return _rectFromCenter(cx, cz, sz.w / 2, sz.l / 2, window._bedRotation || 0);
    }

    function _getChairRect() {
        if (window._chairVisible === false) return null;
        let cp = window._chairPosOverride;
        if (!cp && typeof _getChairPos === 'function') {
            // Automatic spot is desk-relative (scene frame) → room coordinates
            const auto = _getChairPos();
            if (auto) {
                const rp = typeof window._worldToRoomXZ === 'function' ? window._worldToRoomXZ(auto.x, auto.z) : auto;
                cp = { x: rp.x, z: rp.z };
            }
        }
        if (!cp) return null;

        const usePos = _is2dPlan() || window._roomPlanDrag;
        if (!usePos && window._chairMesh) {
            const box = _meshRoomBox(window._chairMesh);
            return {
                id: 'chair',
                minX: box.min.x, maxX: box.max.x,
                minZ: box.min.z, maxZ: box.max.z,
                draggable: true,
                label: FURN_COLORS.chair.label
            };
        }
        const half = 30;
        return {
            id: 'chair',
            minX: cp.x - half, maxX: cp.x + half,
            minZ: cp.z - half, maxZ: cp.z + half,
            draggable: true,
            label: FURN_COLORS.chair.label
        };
    }

    function _getCabinetDeskRect() {
        const wing = state.wings && state.wings.center;
        if (!wing) return null;
        const cabOffX = (typeof cabinetGroup !== 'undefined' && cabinetGroup) ? (cabinetGroup.position.x || 0) : 0;
        const cabD = wing.depth || 54;
        const cabW = wing.width || state.width || 160;

        if (wing.desk && wing.desk.side !== 'none') {
            const dW = wing.desk.width || 100;
            const dSide = wing.desk.side;
            const minX = dSide === 'right' ? cabOffX + cabW / 2 : cabOffX - cabW / 2 - dW;
            const maxX = dSide === 'right' ? cabOffX + cabW / 2 + dW : cabOffX - cabW / 2;
            return _makeFurnItem('cabinet-desk', _toRoomRect(minX, maxX, -cabD / 2, cabD / 2 + 20), false);
        }

        const cols = wing.columns || [];
        let curX = cabOffX - cabW / 2;
        for (let i = 0; i < cols.length; i++) {
            const col = cols[i];
            if (col.type === 'desk') {
                return _makeFurnItem('cabinet-desk', _toRoomRect(curX, curX + col.width, -cabD / 2, cabD / 2 + 20), false);
            }
            curX += col.width;
        }
        return null;
    }

    function _getNightstandRect() {
        if (!window._nightstandVisible) return null;
        const np = window._nightstandPos || { x: 60, z: 280 };
        const w = (window._NIGHTSTAND_W || 50) / 2;
        const d = (window._NIGHTSTAND_D || 40) / 2;
        const rect = _rectFromCenter(np.x, np.z, w, d, window._nightstandRotation || 0);
        return _makeFurnItem('nightstand', rect, true);
    }

    function _getRoomDeskRect() {
        if (!window._roomDeskVisible) return null;
        const dp = window._roomDeskPos || { x: 130, z: 130 };
        const w = (window._ROOM_DESK_W || 120) / 2;
        const d = (window._ROOM_DESK_D || 60) / 2;
        const rect = _rectFromCenter(dp.x, dp.z, w, d, window._roomDeskRotation || 0);
        return _makeFurnItem('room-desk', rect, true);
    }

    function _getCustomItemRects() {
        return (window._customRoomItems || []).map(function(item) {
            const rect = _rectFromCenter(item.x, item.z, item.w / 2, item.d / 2, item.rotation || 0);
            return _makeFurnItem(item.id, rect, true, item.name, { customColor: item.color });
        });
    }

    function _findCustomItem(id) {
        return (window._customRoomItems || []).find(function(item) { return item.id === id; }) || null;
    }

    function _getRoomExtraCabinetRects() {
        if (typeof window._pruneRoomExtraCabinets === 'function') window._pruneRoomExtraCabinets();
        return (window._roomExtraCabinets || []).map(function(prop) {
            const item = state.orderCart && state.orderCart[prop.cartIndex];
            const dims = typeof window._getCartCabinetDims === 'function'
                ? window._getCartCabinetDims(item)
                : { w: 160, d: 54 };
            const pose = { x: prop.x || 0, z: prop.z || 0, rotation: prop.rotation || 0 };
            const rs = (item && item.rawState) || {};
            const shape = _cabinetPlanShape(rs.wings, pose);
            const rect = shape
                ? { minX: shape.minX, maxX: shape.maxX, minZ: shape.minZ, maxZ: shape.maxZ }
                : _rectFromCenter(pose.x, pose.z, dims.w / 2, dims.d / 2, pose.rotation);
            const label = typeof window._getCartCabinetLabel === 'function'
                ? window._getCartCabinetLabel(item, prop.cartIndex)
                : ('ארון ' + ((prop.cartIndex || 0) + 1));
            const extra = {
                isRoomExtraCab: true,
                cartIndex: prop.cartIndex,
                halfW: dims.w / 2,
                halfD: dims.d / 2,
                front: shape
                    ? (shape.fronts[0] || null)
                    : _cabFront(pose.x, pose.z, dims.w, dims.d, pose.rotation)
            };
            if (shape) {
                extra.planPolys = shape.polys;
                extra.fronts = shape.fronts;
            }
            return _makeFurnItem(prop.id, rect, true, label, extra);
        });
    }

    /**
     * Other cabinets in the shared space (מרחב) — fixed relative to the open host.
     * They belong in the same room and move with the host pose; not independently draggable.
     */
    function _getSpacePairCabinetRects() {
        const info = (typeof window._getSpacePairInfo === 'function') ? window._getSpacePairInfo() : null;
        if (!info || info.count < 2) return [];
        const hostPose = (typeof window._getRoomHostPose === 'function') ? window._getRoomHostPose() : null;
        return info.members.filter(function(m) {
            return m.slot !== info.activeSlot;
        }).map(function(m) {
            const fp = (typeof window._spaceCabinetFootprint === 'function')
                ? (window._spaceCabinetFootprint(m.slot) || { w: 160, d: 54, cx: 0, cz: 0 })
                : { w: 160, d: 54, cx: 0, cz: 0 };
            const off = (typeof window._spaceOffsetForSlot === 'function')
                ? (window._spaceOffsetForSlot(m.slot) || { x: 0, y: 0, z: 0, rot: 0 })
                : { x: 0, y: 0, z: 0, rot: 0 };
            const wings = (typeof window._spaceWingsForSlot === 'function')
                ? window._spaceWingsForSlot(m.slot)
                : null;
            const slotPose = { x: off.x || 0, z: off.z || 0, rotation: off.rot || 0 };
            const roomPose = hostPose ? _poseCompose(hostPose, slotPose) : slotPose;
            const shape = _cabinetPlanShape(wings, roomPose);
            const cx = (off.x || 0) + (fp.cx || 0);
            const cz = (off.z || 0) + (fp.cz || 0);
            const hw = (fp.w || 160) / 2;
            const hd = (fp.d || 54) / 2;
            const rect = shape
                ? { minX: shape.minX, maxX: shape.maxX, minZ: shape.minZ, maxZ: shape.maxZ }
                : _toRoomRect(cx - hw, cx + hw, cz - hd, cz + hd);
            const cartIdx = (info.slotIndices && info.slotIndices[m.slot] != null)
                ? info.slotIndices[m.slot]
                : m.index;
            const cartItem = state.orderCart && state.orderCart[cartIdx];
            const label = (typeof window._getCartCabinetLabel === 'function')
                ? window._getCartCabinetLabel(cartItem, cartIdx)
                : ('ארון במרחב ' + (m.slot + 1));
            const extra = {
                isSpacePairCab: true,
                spaceSlot: m.slot,
                cartIndex: cartIdx,
                halfW: hw,
                halfD: hd
            };
            if (shape) {
                extra.planPolys = shape.polys;
                extra.fronts = shape.fronts;
                extra.front = shape.fronts[0] || null;
            } else if (hostPose) {
                const localW = (fp.rot === 90 || fp.rot === 270) ? (fp.d || 54) : (fp.w || 160);
                const localD = (fp.rot === 90 || fp.rot === 270) ? (fp.w || 160) : (fp.d || 54);
                const roomPt = (typeof window._worldToRoomXZ === 'function')
                    ? window._worldToRoomXZ(cx, cz)
                    : { x: cx, z: cz };
                const totalRot = ((hostPose.rotation || 0) + (off.rot || 0)) % 360;
                extra.front = _cabFront(roomPt.x, roomPt.z, localW, localD, totalRot, 0);
            }
            return _makeFurnItem('space-cab-' + m.slot, rect, false, label, extra);
        });
    }

    function _wallNormal(wall) {
        if (typeof window._roomWallNormal === 'function') return window._roomWallNormal(wall);
        return { x: 0, z: -1 };
    }

    /** Grab rect for an opening centered on a wall (pad cm on both sides of the wall line). */
    function _wallOpeningRect(wall, cx, cz, width, pad) {
        const half = width / 2;
        if (wall === 'front' || wall === 'back') {
            return { minX: cx - half, maxX: cx + half, minZ: cz - pad, maxZ: cz + pad };
        }
        return { minX: cx - pad, maxX: cx + pad, minZ: cz - half, maxZ: cz + half };
    }

    function _isRoomDoorId(id) {
        id = String(id || '');
        return id === 'room-door' || id.indexOf('room-door-') === 0;
    }

    function _getRoomDoorRects() {
        const b = _getBounds();
        if (!b || typeof window._getRoomDoorPoses !== 'function') return [];
        const poses = window._getRoomDoorPoses(b);
        return poses.map(function(pose, i) {
            const label = poses.length > 1 ? 'דלת ' + (i + 1) : 'דלת';
            return _makeFurnItem(pose.id, _wallOpeningRect(pose.wall, pose.cx, pose.cz, pose.width, 14), true, label, {
                doorWall: pose.wall, doorCx: pose.cx, doorCz: pose.cz, doorW: pose.width,
                doorHinge: pose.hinge, doorSwing: pose.swing,
                isRoomDoor: true, isWallOpening: true, openWall: pose.wall
            });
        });
    }

    function _getRoomWindowRects() {
        const b = _getBounds();
        if (!b || typeof window._getRoomWindowPoses !== 'function') return [];
        return window._getRoomWindowPoses(b).map(function(p) {
            return _makeFurnItem(p.id, _wallOpeningRect(p.wall, p.cx, p.cz, p.width, 12), true, 'חלון ' + Math.round(p.width), {
                isRoomWindow: true, isWallOpening: true, openWall: p.wall,
                winCx: p.cx, winCz: p.cz, winW: p.width, winH: p.height, winSill: p.sill
            });
        });
    }

    function _isRoomWindowId(id) {
        return String(id || '').indexOf('room-win-') === 0;
    }

    function _isWallFeatureId(id) {
        return String(id || '').indexOf('room-feat-') === 0;
    }

    function _getWallFeatureRects() {
        const b = _getBounds();
        if (!b || typeof window._getRoomWallFeaturePoses !== 'function') return [];
        return window._getRoomWallFeaturePoses(b).map(function(p) {
            return _makeFurnItem(p.id, p, true, p.type === 'niche' ? 'נישה' : 'קיר', {
                isWallFeature: true, feat: p, openWall: p.wall
            });
        });
    }

    /** Small HTML buttons placed inside the room, next to a wall opening. */
    function _drawOpeningBtns(parentG, item, tf, btns, offPx) {
        const n = _wallNormal(item.openWall);
        const c = _w2s(item.anchorX != null ? item.anchorX : (item.minX + item.maxX) / 2,
            item.anchorZ != null ? item.anchorZ : (item.minZ + item.maxZ) / 2, tf);
        const btnSize = 22, gap = 4, off = offPx || 30;
        const total = btns.length * btnSize + (btns.length - 1) * gap;
        const ox = c.x + n.x * off, oy = c.y + n.z * off;
        const alongX = Math.abs(n.z) > 0.5;
        btns.forEach(function(bd, i) {
            const shift = -total / 2 + i * (btnSize + gap);
            const x = alongX ? ox + shift : ox - btnSize / 2;
            const y = alongX ? oy - btnSize / 2 : oy + shift;
            const fo = _svgEl('foreignObject', {
                x: x, y: y, width: btnSize, height: btnSize, class: 'rp-room-cab-btn-fo'
            });
            const btn = document.createElement('button');
            btn.type = 'button';
            btn.className = 'rp-room-cab-btn ' + (bd.cls || '');
            btn.title = bd.title;
            btn.setAttribute('data-rp-action', bd.action);
            btn.setAttribute('data-rp-open-id', item.id);
            btn.innerHTML = bd.html;
            fo.appendChild(btn);
            parentG.appendChild(fo);
        });
    }

    function _drawRoomDoor2D(g, item, tf, isActive) {
        const wall = item.doorWall || 'front';
        const cx = item.doorCx;
        const cz = item.doorCz;
        const w = item.doorW || 90;
        const half = w / 2;
        const n = _wallNormal(wall);
        const right = { x: n.z, z: -n.x }; // right-hand side seen from inside the room
        const hs = item.doorHinge === 'right' ? 1 : -1;
        const open = item.doorSwing === 'out' ? { x: -n.x, z: -n.z } : n;

        const hingeW = { x: cx + right.x * half * hs, z: cz + right.z * half * hs };
        const closedW = { x: cx - right.x * half * hs, z: cz - right.z * half * hs };
        const hinge = _w2s(hingeW.x, hingeW.z, tf);
        const closedTip = _w2s(closedW.x, closedW.z, tf);
        const openTip = _w2s(hingeW.x + open.x * w, hingeW.z + open.z * w, tf);
        if (!(Math.hypot(closedTip.x - hinge.x, closedTip.y - hinge.y) > 1)) return;

        _drawWallGap(g, wall, cx, cz, w, tf, '#ffffff');

        // Swing sector + arc sampled in world space (closed → open)
        const ux = closedW.x - hingeW.x, uz = closedW.z - hingeW.z;
        const vx = open.x * w, vz = open.z * w;
        let arc = '';
        for (let i = 0; i <= 24; i++) {
            const a = (i / 24) * Math.PI / 2;
            const p = _w2s(hingeW.x + ux * Math.cos(a) + vx * Math.sin(a), hingeW.z + uz * Math.cos(a) + vz * Math.sin(a), tf);
            arc += (i ? ' L ' : 'M ') + p.x.toFixed(2) + ' ' + p.y.toFixed(2);
        }
        g.appendChild(_svgEl('path', {
            d: 'M ' + hinge.x.toFixed(2) + ' ' + hinge.y.toFixed(2) + ' L' + arc.slice(1) + ' Z',
            fill: isActive ? 'rgba(14,165,233,0.14)' : 'rgba(14,165,233,0.07)', stroke: 'none'
        }));
        g.appendChild(_svgEl('path', {
            d: arc, fill: 'none', stroke: isActive ? '#0284c7' : '#94a3b8', 'stroke-width': '1.1'
        }));

        // Door leaf: 4 cm slab hinged at the jamb, drawn open
        const tW = 4;
        const ul = { x: ux / w, z: uz / w };
        const leaf = [
            hingeW,
            { x: hingeW.x + open.x * w, z: hingeW.z + open.z * w },
            { x: hingeW.x + open.x * w + ul.x * tW, z: hingeW.z + open.z * w + ul.z * tW },
            { x: hingeW.x + ul.x * tW, z: hingeW.z + ul.z * tW }
        ].map(function(p) { return _w2s(p.x, p.z, tf); });
        g.appendChild(_svgEl('polygon', {
            points: leaf.map(function(p) { return p.x.toFixed(2) + ',' + p.y.toFixed(2); }).join(' '),
            fill: '#ffffff', stroke: isActive ? '#0369a1' : '#334155', 'stroke-width': '1.4',
            'stroke-linejoin': 'round'
        }));

        const lp = _w2s(cx + open.x * w * 0.62, cz + open.z * w * 0.62, tf);
        g.appendChild(_svgEl('text', {
            x: lp.x, y: lp.y,
            class: 'rp-furn-label rp-opening-label', 'text-anchor': 'middle',
            'dominant-baseline': 'middle'
        }, item.label || 'דלת'));

        _drawOpeningBtns(g, item, tf, [
            { action: 'door-hinge', title: 'החלף צד ציר (ימין / שמאל)', html: '<i class="fa-solid fa-arrows-left-right"></i>' },
            { action: 'door-swing', title: item.doorSwing === 'out' ? 'נפתחת החוצה — לחץ לפתיחה פנימה' : 'נפתחת פנימה — לחץ לפתיחה החוצה', html: '<i class="fa-solid fa-right-to-bracket"></i>' },
            { action: 'door-remove', title: 'הסר דלת', html: '<i class="fa-solid fa-xmark"></i>', cls: 'rp-room-cab-btn-remove' }
        ]);
    }

    function _drawRoomWindow2D(g, item, tf, isActive) {
        const wall = item.openWall;
        const winW = item.winW || 120;
        const half = winW / 2;
        const along = (wall === 'front' || wall === 'back') ? { x: 1, z: 0 } : { x: 0, z: 1 };
        const n = _wallNormal(wall);
        const tw = tf.wallPx / tf.scale;
        _drawWallGap(g, wall, item.winCx, item.winCz, winW, tf, isActive ? '#e0f2fe' : '#f0f9ff');
        // Two glass panes inside the wall thickness, plus the inner sill
        [0.36, 0.64].forEach(function(f) {
            const a = _w2s(item.winCx - along.x * half - n.x * tw * f, item.winCz - along.z * half - n.z * tw * f, tf);
            const b2 = _w2s(item.winCx + along.x * half - n.x * tw * f, item.winCz + along.z * half - n.z * tw * f, tf);
            g.appendChild(_svgEl('line', {
                x1: a.x, y1: a.y, x2: b2.x, y2: b2.y,
                stroke: isActive ? '#0369a1' : '#38bdf8', 'stroke-width': '1.3'
            }));
        });
        const s1 = _w2s(item.winCx - along.x * (half + 4) + n.x * 3, item.winCz - along.z * (half + 4) + n.z * 3, tf);
        const s2 = _w2s(item.winCx + along.x * (half + 4) + n.x * 3, item.winCz + along.z * (half + 4) + n.z * 3, tf);
        g.appendChild(_svgEl('line', {
            x1: s1.x, y1: s1.y, x2: s2.x, y2: s2.y, stroke: '#94a3b8', 'stroke-width': '1', 'stroke-linecap': 'round'
        }));
        const lp = _w2s(item.winCx + n.x * (52 / tf.scale), item.winCz + n.z * (52 / tf.scale), tf);
        g.appendChild(_svgEl('text', {
            x: lp.x, y: lp.y, class: 'rp-furn-label rp-opening-label', 'text-anchor': 'middle',
            'dominant-baseline': 'middle'
        }, item.label));
        _drawOpeningBtns(g, item, tf, [
            { action: 'win-width', title: 'שנה רוחב חלון', html: '<i class="fa-solid fa-arrows-left-right"></i>' },
            { action: 'win-remove', title: 'הסר חלון', html: '<i class="fa-solid fa-xmark"></i>', cls: 'rp-room-cab-btn-remove' }
        ]);
    }

    function _drawWallFeature2D(g, item, tf, isActive, isSel) {
        const f = item.feat;
        const n = _wallNormal(f.wall);
        const along = (f.wall === 'front' || f.wall === 'back') ? { x: 1, z: 0 } : { x: 0, z: 1 };
        const half = f.width / 2;
        const tw = tf.wallPx / tf.scale;
        const eps = 0.6 / tf.scale;
        const toS = function(q) {
            return _w2s(f.cx + along.x * q[0] + n.x * q[1], f.cz + along.z * q[0] + n.z * q[1], tf);
        };
        const poly = function(pts, attrs) {
            attrs.points = pts.map(toS).map(function(p) { return p.x.toFixed(2) + ',' + p.y.toFixed(2); }).join(' ');
            g.appendChild(_svgEl('polygon', attrs));
        };
        const hot = isActive || isSel;
        let face;
        if (f.type === 'pillar') {
            const body = [[-half, -eps], [half, -eps], [half, f.depth], [-half, f.depth]];
            poly(body, { fill: hot ? '#3b4452' : '#2f343c' });
            poly(body, { fill: 'url(#rp-hatch)' });
            face = f.depth;
        } else {
            // Wall band wraps the recess, then the parquet continues into it
            poly([[-half - tw, eps], [half + tw, eps], [half + tw, -f.depth - tw], [-half - tw, -f.depth - tw]], { fill: '#2f343c' });
            const recess = [[-half, eps * 2], [half, eps * 2], [half, -f.depth], [-half, -f.depth]];
            poly(recess, { fill: 'url(#rp-floor)' });
            poly(recess, { fill: hot ? '#ccfbf1' : '#fffaf2', opacity: hot ? '0.45' : '0.3' });
            face = -f.depth;
        }

        if (f.type === 'pillar' && !isSel && face * tf.scale > 18) {
            const lc = toS([0, face / 2]);
            _drawPill(g, lc.x, lc.y, item.label, 10, f.width * tf.scale - 4);
        }

        if (!isSel) return;
        // Pillar width dimension runs just past its face, so its buttons sit beyond it
        const btnOff = f.type === 'pillar' ? face * tf.scale + 44 : 24;
        [['lo', -half, face / 2], ['hi', half, face / 2], ['depth', 0, face]].forEach(function(h) {
            const p = toS([h[1], h[2]]);
            const c = _svgEl('circle', {
                cx: p.x, cy: p.y, r: 6.5, class: 'rp-feat-handle',
                'data-rp-handle': h[0], 'data-rp-feat-id': f.id
            });
            const isAlongX = along.x === 1;
            c.style.cursor = h[0] === 'depth' ? (isAlongX ? 'ns-resize' : 'ew-resize') : (isAlongX ? 'ew-resize' : 'ns-resize');
            g.appendChild(c);
        });
        const btnItem = { openWall: f.wall, anchorX: f.cx, anchorZ: f.cz };
        _drawOpeningBtns(g, btnItem, tf, [
            { action: 'feat-toggle', title: f.type === 'niche' ? 'הפוך לקיר בולט' : 'הפוך לנישה', html: '<i class="fa-solid fa-right-left"></i>' },
            { action: 'feat-remove', title: 'הסר', html: '<i class="fa-solid fa-xmark"></i>', cls: 'rp-room-cab-btn-remove' }
        ], btnOff);
        g.querySelectorAll('[data-rp-action^="feat-"]').forEach(function(btn) {
            btn.setAttribute('data-rp-open-id', f.id);
        });
    }

    /**
     * Width / depth of a wall feature, plus (when selected) its gaps to both wall corners.
     * Every number is clickable and opens an inline editor.
     */
    function _drawWallFeatureDims(g, item, tf, b, isSel) {
        const f = item.feat;
        const alongX = f.wall === 'front' || f.wall === 'back';
        const n = _wallNormal(f.wall);
        const along = alongX ? { x: 1, z: 0 } : { x: 0, z: 1 };
        const s = tf.scale;
        const half = f.width / 2;
        const tw = tf.wallPx / s;
        const P = function(a, o) {
            return _w2s(f.cx + along.x * a + n.x * o, f.cz + along.z * a + n.z * o, tf);
        };
        const dim = function(a0, o0, a1, o1, da, dO, value, key, active) {
            const e0 = P(a0, o0), e1 = P(a1, o1);
            const d0 = P(a0 + da, o0 + dO), d1 = P(a1 + da, o1 + dO);
            if (da || dO) {
                g.appendChild(_svgEl('line', { x1: e0.x, y1: e0.y, x2: d0.x, y2: d0.y, class: 'rp-dim-ext' }));
                g.appendChild(_svgEl('line', { x1: e1.x, y1: e1.y, x2: d1.x, y2: d1.y, class: 'rp-dim-ext' }));
            }
            const cls = active ? 'rp-dim-line rp-dim-active' : 'rp-dim-line';
            g.appendChild(_svgEl('line', { x1: d0.x, y1: d0.y, x2: d1.x, y2: d1.y, class: cls }));
            _dimTick(g, d0.x, d0.y, active ? 'rp-dim-tick rp-dim-active' : 'rp-dim-tick');
            _dimTick(g, d1.x, d1.y, active ? 'rp-dim-tick rp-dim-active' : 'rp-dim-tick');
            const rounded = Math.round(value);
            _drawDimLabel(g, (d0.x + d1.x) / 2, (d0.y + d1.y) / 2, rounded, { valign: 'middle', active: active });
            const label = g.lastChild;
            label.classList.add('rp-dim-editable');
            label.setAttribute('data-rp-edit', key);
            label.setAttribute('data-rp-feat-id', f.id);
            label.setAttribute('data-rp-value', rounded);
            const title = _svgEl('title', null, 'לחץ לעריכת המידה');
            label.appendChild(title);
        };

        if (f.type === 'niche') {
            // Outside the room: width beyond the niche's back wall, depth beside it
            const out = tw + 16 / s;
            dim(-half, -f.depth, half, -f.depth, 0, -out, f.width, 'width', isSel);
            dim(half, 0, half, -f.depth, out, 0, f.depth, 'depth', isSel);
        } else if (isSel) {
            dim(-half, f.depth, half, f.depth, 0, 14 / s, f.width, 'width', true);
            dim(half, 0, half, f.depth, 14 / s, 0, f.depth, 'depth', true);
        }
        if (!isSel) return;
        const span = alongX ? { lo: b.leftX, hi: b.rightX } : { lo: b.backZ, hi: b.frontZ };
        const c = alongX ? f.cx : f.cz;
        const inside = 16 / s;
        if (c - half - span.lo > 1) dim(span.lo - c, inside, -half, inside, 0, 0, c - half - span.lo, 'from-lo', true);
        if (span.hi - (c + half) > 1) dim(half, inside, span.hi - c, inside, 0, 0, span.hi - (c + half), 'from-hi', true);
    }

    function _openFeatureDimEditor(el) {
        const prev = document.getElementById('rp-dim-editor');
        if (prev) prev.remove();
        const id = el.getAttribute('data-rp-feat-id');
        const key = el.getAttribute('data-rp-edit');
        const r = el.getBoundingClientRect();
        const inp = document.createElement('input');
        inp.id = 'rp-dim-editor';
        inp.type = 'number';
        inp.min = '0';
        inp.className = 'rp-dim-editor';
        inp.value = el.getAttribute('data-rp-value');
        inp.style.left = (r.left + r.width / 2 - 34) + 'px';
        inp.style.top = (r.top + r.height / 2 - 15) + 'px';
        document.body.appendChild(inp);
        inp.focus();
        inp.select();
        let done = false;
        const finish = function(apply) {
            if (done) return;
            done = true;
            const v = parseFloat(inp.value);
            inp.remove();
            if (apply && isFinite(v)) _editFeatureDim(id, key, v);
        };
        inp.addEventListener('keydown', function(e) {
            e.stopPropagation();
            if (e.key === 'Enter') { e.preventDefault(); finish(true); }
            else if (e.key === 'Escape') { e.preventDefault(); finish(false); }
        });
        inp.addEventListener('blur', function() { finish(true); });
    }

    /** Distances along the wall from an opening to both corners. */
    function _drawOpeningWallDims(g, item, tf, b) {
        const wall = item.openWall;
        const off = 26 / tf.scale;
        if (wall === 'front' || wall === 'back') {
            const z = wall === 'back' ? b.backZ + off : b.frontZ - off;
            if (item.minX - b.leftX > 1) _drawWorldDimH(g, b.leftX, item.minX, z, '', tf, wall === 'front');
            if (b.rightX - item.maxX > 1) _drawWorldDimH(g, item.maxX, b.rightX, z, '', tf, wall === 'front');
        } else {
            const x = wall === 'left' ? b.leftX + off : b.rightX - off;
            if (item.minZ - b.backZ > 1) _drawWorldDimV(g, x, b.backZ, item.minZ, tf, wall === 'right');
            if (b.frontZ - item.maxZ > 1) _drawWorldDimV(g, x, item.maxZ, b.frontZ, tf, wall === 'right');
        }
    }

    function _collectFurniture() {
        const items = [];
        const cab = _getCabinetRect();
        const cabDesk = _getCabinetDeskRect();
        const bed = _getBedRect();
        const chair = _getChairRect();
        const nightstand = _getNightstandRect();
        const roomDesk = _getRoomDeskRect();
        // Wall features first → furniture standing against them stays grabbable
        _getWallFeatureRects().forEach(function(item) { items.push(item); });
        if (cab) items.push(cab);
        _getSpacePairCabinetRects().forEach(function(item) { items.push(item); });
        if (cabDesk) items.push(cabDesk);
        if (bed) items.push(bed);
        if (nightstand) items.push(nightstand);
        if (roomDesk) items.push(roomDesk);
        if (chair) items.push(chair);
        _getCustomItemRects().forEach(function(item) { items.push(item); });
        _getRoomExtraCabinetRects().forEach(function(item) { items.push(item); });
        // Wall openings last → topmost in reverse hit-test
        _getRoomWindowRects().forEach(function(item) { items.push(item); });
        _getRoomDoorRects().forEach(function(item) { items.push(item); });
        return items;
    }

    function _rectCenter(r) {
        return { x: (r.minX + r.maxX) / 2, z: (r.minZ + r.maxZ) / 2 };
    }

    // The 3D bed mesh is only rebuilt when leaving 2D, so its extents go stale after a 2D rotation —
    // clamp against the plan footprint instead
    function _clampBedCenter(x, z) {
        const r = _bedFootprint(0, 0);
        return _clampFurnCenter(x, z, r.maxX, r.maxZ);
    }

    window._rotateBedInPlan = function() {
        if (typeof window._rotateBed !== 'function') return;
        window._rotateBed();
        const bp = window._bedPos || { x: 150, z: 200 };
        window._bedPos = _clampBedCenter(bp.x, bp.z);
        window._roomPlanPending3D = true;
        _queueRoomPlanRender();
    };

    function _clampFurnCenter(x, z, halfW, halfD) {
        const b = _getBounds();
        if (!b) return { x, z };
        if (typeof window._roomFitShift === 'function') {
            const s = window._roomFitShift({ minX: x - halfW, maxX: x + halfW, minZ: z - halfD, maxZ: z + halfD }, 0, b);
            return { x: x + s.dx, z: z + s.dz };
        }
        return {
            x: Math.max(b.leftX + halfW, Math.min(b.rightX - halfW, x)),
            z: Math.max(b.backZ + halfD, Math.min(b.frontZ - halfD, z))
        };
    }

    /** Furniture footprints that niche walls must not cut through. */
    function _nicheObstacles() {
        return _collectFurniture().filter(function(i) {
            return !i.isWallFeature && !i.isWallOpening && !i.isRoomDoor && i.id !== 'cabinet-desk';
        });
    }

    function _featurePose(id) {
        return (window._getRoomWallFeaturePoses(_getBounds()) || []).find(function(p) { return p.id === id; }) || null;
    }

    /** Items standing inside a niche, with their starting positions, so they can travel with it. */
    function _nicheContents(id) {
        const pose = _featurePose(id);
        if (!pose || pose.type !== 'niche') return [];
        return _nicheObstacles().filter(function(r) { return !!window._roomRectInNiche(pose, r); }).map(function(r) {
            return { id: r.id, center: _rectCenter(r), hostStart: r.id === 'cabinet' ? window._getRoomHostPose() : null };
        });
    }

    function _carryNicheContents(contents, before, after) {
        if (!contents || !contents.length || !before || !after) return;
        const same = before.wall === after.wall;
        const dx = same ? after.cx - before.cx : 0;
        const dz = same ? after.cz - before.cz : 0;
        contents.forEach(function(c) {
            if (c.hostStart) window._moveRoomHost(c.hostStart.x + dx, c.hostStart.z + dz);
            else _applyFurnitureMove(c.id, c.center.x + dx, c.center.z + dz);
        });
        window._roomPlanPending3D = true;
    }

    /** Typed niche/pillar dimension: sizes stop at furniture inside, moves carry it along. */
    function _editFeatureDim(id, key, value) {
        const before = _featurePose(id);
        const contents = _nicheContents(id);
        window._setRoomWallFeatureDim(id, key, value, _nicheObstacles());
        if (key === 'from-lo' || key === 'from-hi') {
            _carryNicheContents(contents, before, _featurePose(id));
            _queueRoomPlanRender();
        }
    }

    function _clampChairCenter(x, z) {
        return _clampFurnCenter(x, z, 30, 30);
    }

    function _applyFurnitureMove(id, cx, cz) {
        if (id === 'cabinet') {
            const d = window._roomPlanDrag;
            if (!d || !d.startPose || typeof window._moveRoomHost !== 'function') return;
            window._moveRoomHost(d.startPose.x + (cx - d.startCx), d.startPose.z + (cz - d.startCz));
            window._roomPlanPending3D = true;
            return;
        }
        if (id === 'bed') {
            window._bedPos = _clampBedCenter(cx, cz);
        } else if (id === 'chair') {
            const cp = _clampChairCenter(cx, cz);
            let rotY;
            if (window._chairPosOverride && window._chairPosOverride.rotY !== undefined) {
                rotY = window._chairPosOverride.rotY;
            } else {
                // Automatic chair faces the desk in the cabinet frame; the override lives in room coordinates
                const auto = (typeof _getChairPos === 'function' ? _getChairPos() : null) || {};
                const hostRot = typeof window._getRoomHostPose === 'function' ? (window._getRoomHostPose().rotation || 0) : 0;
                rotY = (auto.rotY !== undefined ? auto.rotY : -Math.PI / 2) + hostRot * Math.PI / 180;
            }
            window._chairPosOverride = { x: cp.x, z: cp.z, rotY: rotY };
        } else if (id === 'nightstand') {
            const np = _clampFurnCenter(cx, cz, (window._NIGHTSTAND_W || 50) / 2, (window._NIGHTSTAND_D || 40) / 2);
            window._nightstandPos = np;
        } else if (id === 'room-desk') {
            const dp = _clampFurnCenter(cx, cz, (window._ROOM_DESK_W || 120) / 2, (window._ROOM_DESK_D || 60) / 2);
            window._roomDeskPos = dp;
        } else if (String(id).indexOf('custom-') === 0) {
            const custom = _findCustomItem(id);
            if (custom) {
                const side = Math.round((custom.rotation || 0) / 90) % 2 === 1;
                const cp = _clampFurnCenter(cx, cz, (side ? custom.d : custom.w) / 2, (side ? custom.w : custom.d) / 2);
                custom.x = cp.x;
                custom.z = cp.z;
            }
        } else if (_isRoomExtraCabId(id)) {
            const prop = typeof window._findRoomExtraCabinet === 'function'
                ? window._findRoomExtraCabinet(id)
                : null;
            if (prop) {
                const item = state.orderCart && state.orderCart[prop.cartIndex];
                const dims = typeof window._getCartCabinetDims === 'function'
                    ? window._getCartCabinetDims(item)
                    : { w: 160, d: 54 };
                const rot = prop.rotation || 0;
                const swapped = (rot % 180) !== 0;
                const halfW = (swapped ? dims.d : dims.w) / 2;
                const halfD = (swapped ? dims.w : dims.d) / 2;
                const cp = _clampFurnCenter(cx, cz, halfW, halfD);

                // ── Snap to other furniture edges ─────────────────────────
                const SNAP_THRESHOLD = 8; // cm
                const allItems = _collectFurniture().filter(function(i) { return i.id !== id; });
                const xEdges = [], zEdges = [];
                allItems.forEach(function(i) {
                    xEdges.push(i.minX, i.maxX);
                    zEdges.push(i.minZ, i.maxZ);
                });
                const bounds = _getBounds();
                if (bounds) {
                    xEdges.push(bounds.leftX, bounds.rightX);
                    zEdges.push(bounds.backZ, bounds.frontZ);
                }

                var snappedX = cp.x, snappedZ = cp.z;
                // Try snapping left or right edge of this cabinet to any X snap line
                var bestXDist = SNAP_THRESHOLD + 1;
                var itemLeft = cp.x - halfW, itemRight = cp.x + halfW;
                xEdges.forEach(function(ex) {
                    var dl = Math.abs(itemLeft - ex);
                    var dr = Math.abs(itemRight - ex);
                    if (dl < bestXDist) { bestXDist = dl; snappedX = ex + halfW; }
                    if (dr < bestXDist) { bestXDist = dr; snappedX = ex - halfW; }
                });
                // Try snapping back or front edge of this cabinet to any Z snap line
                var bestZDist = SNAP_THRESHOLD + 1;
                var itemBack = cp.z - halfD, itemFront = cp.z + halfD;
                zEdges.forEach(function(ez) {
                    var db = Math.abs(itemBack - ez);
                    var df = Math.abs(itemFront - ez);
                    if (db < bestZDist) { bestZDist = db; snappedZ = ez + halfD; }
                    if (df < bestZDist) { bestZDist = df; snappedZ = ez - halfD; }
                });
                // Re-clamp after snap (snap could push outside room bounds)
                const finalCp = _clampFurnCenter(snappedX, snappedZ, halfW, halfD);

                prop.x = finalCp.x;
                prop.z = finalCp.z;
                if (typeof window._roomLinksCommit === 'function') window._roomLinksCommit();
            }
        } else if (_isRoomDoorId(id)) {
            if (typeof window._setRoomDoorFromPoint === 'function') {
                window._setRoomDoorFromPoint(cx, cz, _getBounds(), id);
            }
        } else if (_isRoomWindowId(id)) {
            if (typeof window._setRoomWindowFromPoint === 'function') {
                window._setRoomWindowFromPoint(id, cx, cz, _getBounds());
            }
        } else if (_isWallFeatureId(id)) {
            window._setRoomWallFeatureFromPoint(id, cx, cz, _getBounds());
        }
        window._roomPlanPending3D = true;
    }

    // ── SVG dimension helpers ───────────────────────────────────────────────

    function _svgEl(tag, attrs, text) {
        const el = document.createElementNS('http://www.w3.org/2000/svg', tag);
        if (attrs) Object.keys(attrs).forEach(function(k) { el.setAttribute(k, attrs[k]); });
        if (text != null) el.textContent = text;
        return el;
    }

    function _dimLabelBgRect(x, y, text, opts) {
        const fs = opts.active ? 12 : 11;
        const padX = 6;
        const padY = 4;
        const textW = Math.max(String(text).length * fs * 0.62, fs * 1.5);
        const textH = fs + 2;
        const w = textW + padX * 2;
        const h = textH + padY * 2;
        const valign = opts.valign || 'above';
        const bx = x - w / 2;
        let by;
        if (valign === 'middle') by = y - h / 2;
        else if (valign === 'above') by = y - h - 1;
        else by = y + 2;
        return { x: bx, y: by, w: w, h: h };
    }

    function _dimLabelHalfW(text, active) {
        const fs = active ? 12 : 11;
        const padX = 6;
        const textW = Math.max(String(text).length * fs * 0.62, fs * 1.5);
        return (textW + padX * 2) / 2 + 4;
    }

    function _drawDimLabel(g, x, y, text, opts) {
        opts = opts || {};
        const active = !!opts.active;
        const valign = opts.valign || 'above';
        const bg = _dimLabelBgRect(x, y, text, { valign: valign, active: active });
        const wrap = _svgEl('g', { class: 'rp-dim-label' });
        wrap.appendChild(_svgEl('rect', {
            x: bg.x, y: bg.y, width: bg.w, height: bg.h,
            rx: 6, ry: 6,
            class: 'rp-dim-bg' + (active ? ' rp-dim-bg-active' : '')
        }));
        wrap.appendChild(_svgEl('text', {
            x: x,
            y: bg.y + bg.h / 2,
            class: active ? 'rp-dim-text rp-dim-active' : 'rp-dim-text',
            'text-anchor': 'middle',
            'dominant-baseline': 'middle',
            direction: 'ltr'
        }, String(text)));
        g.appendChild(wrap);
    }

    function _drawBedWidthBtn(parentG, fx, fy, fw, fh) {
        if (fw < 48 || fh < 28) return;
        const widthCm = window._bedWidthCm || 160;
        const btnW = Math.min(58, Math.max(48, fw * 0.34));
        const btnH = 24;
        const bx = fx + fw - btnW - 5;
        const by = fy + 5;
        const fo = _svgEl('foreignObject', {
            x: bx, y: by, width: btnW, height: btnH,
            class: 'rp-bed-width-btn-fo'
        });
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'rp-bed-width-btn';
        btn.title = 'החלף רוחב מיטה';
        btn.setAttribute('data-rp-action', 'cycle-bed-width');
        btn.innerHTML = '<i class="fa-solid fa-arrows-left-right"></i><span>' + widthCm + '</span>';
        fo.appendChild(btn);
        parentG.appendChild(fo);

        const rotSize = 24;
        const rfo = _svgEl('foreignObject', {
            x: bx - rotSize - 4, y: by, width: rotSize, height: rotSize,
            class: 'rp-room-cab-btn-fo'
        });
        const rbtn = document.createElement('button');
        rbtn.type = 'button';
        rbtn.className = 'rp-room-cab-btn';
        rbtn.title = 'סובב מיטה 90°';
        rbtn.setAttribute('data-rp-action', 'rotate-bed');
        rbtn.innerHTML = '<i class="fa-solid fa-rotate-right"></i>';
        rfo.appendChild(rbtn);
        parentG.appendChild(rfo);
    }

    function _drawRoomExtraCabBtns(parentG, item, fx, fy, fw, fh, kind) {
        if (fw < 40 || fh < 28) return;
        const prefix = kind === 'custom' ? 'custom-item' : 'room-cab';
        const btnSize = 22;
        const gap = 4;
        const by = fy + 4;
        const rotateX = fx + fw - btnSize * 2 - gap - 4;
        const removeX = fx + fw - btnSize - 4;

        function _addBtn(x, action, title, icon, cls) {
            const fo = _svgEl('foreignObject', {
                x: x, y: by, width: btnSize, height: btnSize,
                class: 'rp-room-cab-btn-fo'
            });
            const btn = document.createElement('button');
            btn.type = 'button';
            btn.className = 'rp-room-cab-btn ' + (cls || '');
            btn.title = title;
            btn.setAttribute('data-rp-action', action);
            btn.setAttribute('data-rp-cab-id', item.id);
            btn.innerHTML = '<i class="fa-solid ' + icon + '"></i>';
            fo.appendChild(btn);
            parentG.appendChild(fo);
        }
        _addBtn(rotateX, 'rotate-' + prefix, 'סובב 90°', 'fa-rotate-right', '');
        _addBtn(removeX, 'remove-' + prefix, 'הסר מהחדר', 'fa-xmark', 'rp-room-cab-btn-remove');
    }

    /** Thick line on the door side + small outward arrow, so the facing direction is readable. */
    function _drawCabinetFront(g, front, tf, isActive) {
        const color = isActive ? '#d97706' : '#f59e0b';
        const a = _w2s(front.a.x, front.a.z, tf);
        const b = _w2s(front.b.x, front.b.z, tf);
        g.appendChild(_svgEl('line', {
            x1: a.x, y1: a.y, x2: b.x, y2: b.y,
            stroke: color, 'stroke-width': isActive ? '5' : '4', 'stroke-linecap': 'round',
            class: 'rp-cab-front'
        }));
        const len = Math.hypot(b.x - a.x, b.y - a.y);
        if (len < 24) return;
        // Screen direction of the front normal (world z → screen y, same scale on both axes)
        const nx = front.dir.x, ny = front.dir.z;
        const mx = (a.x + b.x) / 2, my = (a.y + b.y) / 2;
        const tipLen = 11, half = 7;
        const tip = { x: mx + nx * (tipLen + 3), y: my + ny * (tipLen + 3) };
        const base = { x: mx + nx * 3, y: my + ny * 3 };
        const px = -ny, py = nx;
        g.appendChild(_svgEl('polygon', {
            points: [
                tip.x + ',' + tip.y,
                (base.x + px * half) + ',' + (base.y + py * half),
                (base.x - px * half) + ',' + (base.y - py * half)
            ].join(' '),
            fill: color, class: 'rp-cab-front'
        }));
    }

    // ── Plan drawings (top view) ────────────────────────────────────────────

    /** Opening cut through the wall band (the band lies outside the room bounds). */
    function _drawWallGap(g, wall, cx, cz, width, tf, fill) {
        const n = _wallNormal(wall);
        const along = (wall === 'front' || wall === 'back') ? { x: 1, z: 0 } : { x: 0, z: 1 };
        const half = width / 2;
        const tw = tf.wallPx / tf.scale;
        const inner = 0.6 / tf.scale, outer = tw + 0.6 / tf.scale;
        const pts = [[-half, inner], [half, inner], [half, -outer], [-half, -outer]].map(function(q) {
            return _w2s(cx + along.x * q[0] + n.x * q[1], cz + along.z * q[0] + n.z * q[1], tf);
        });
        g.appendChild(_svgEl('polygon', {
            points: pts.map(function(p) { return p.x.toFixed(2) + ',' + p.y.toFixed(2); }).join(' '),
            fill: fill, stroke: 'none'
        }));
        [[0, 3], [1, 2]].forEach(function(e) {
            g.appendChild(_svgEl('line', {
                x1: pts[e[0]].x, y1: pts[e[0]].y, x2: pts[e[1]].x, y2: pts[e[1]].y,
                stroke: '#1f2937', 'stroke-width': '1.6'
            }));
        });
    }

    function _drawPill(g, cx, cy, text, size, maxW) {
        const fs = size || 11;
        const w = String(text).length * fs * 0.56 + 14;
        const h = fs + 9;
        if (maxW && w > maxW) return;
        g.appendChild(_svgEl('rect', {
            x: cx - w / 2, y: cy - h / 2, width: w, height: h, rx: h / 2,
            class: 'rp-pill-bg'
        }));
        g.appendChild(_svgEl('text', {
            x: cx, y: cy + 0.5, class: 'rp-pill-text', 'font-size': fs,
            'text-anchor': 'middle', 'dominant-baseline': 'middle'
        }, String(text)));
    }

    function _drawBed2D(g, box, tf, isActive) {
        const s = tf.scale;
        const sz = _bedSize();
        const W = sz.w * s;
        const L = sz.l * s;
        // Headboard sits on the bed's local -z; three.js rotation.y turns that toward (-sin θ, -cos θ)
        const bg = _svgEl('g', {
            transform: 'translate(' + (box.fx + box.fw / 2).toFixed(2) + ' ' + (box.fy + box.fh / 2).toFixed(2) +
                ') rotate(' + (-(window._bedRotation || 0)) + ')'
        });
        const x0 = -W / 2, y0 = -L / 2;
        bg.appendChild(_svgEl('rect', {
            x: x0, y: y0, width: W, height: L, rx: 3 * s,
            fill: '#d9c4a5', stroke: isActive ? '#1E3A5F' : '#9c8160', 'stroke-width': isActive ? 2 : 1.2,
            filter: 'url(#rp-shadow)'
        }));
        bg.appendChild(_svgEl('rect', { x: x0, y: y0, width: W, height: 8 * s, rx: 2 * s, fill: '#8a6d4b' }));
        bg.appendChild(_svgEl('rect', {
            x: x0 + 3 * s, y: y0 + 9 * s, width: W - 6 * s, height: L - 12 * s, rx: 5 * s,
            fill: '#ffffff', stroke: '#e7e5e4', 'stroke-width': 1
        }));
        const n = W / s >= 120 ? 2 : 1;
        const gap = 6 * s;
        const pw = (W - 6 * s - gap * (n + 1)) / n;
        for (let i = 0; i < n; i++) {
            bg.appendChild(_svgEl('rect', {
                x: x0 + 3 * s + gap + i * (pw + gap), y: y0 + 15 * s, width: pw, height: 34 * s, rx: 9 * s,
                fill: '#f8fafc', stroke: '#cbd5e1', 'stroke-width': 1
            }));
        }
        const dy = y0 + 60 * s;
        bg.appendChild(_svgEl('rect', {
            x: x0 + 1.5 * s, y: dy, width: W - 3 * s, height: L - 61.5 * s, rx: 5 * s,
            fill: '#dbe4ee', stroke: '#b4c3d3', 'stroke-width': 1
        }));
        bg.appendChild(_svgEl('rect', {
            x: x0 + 1.5 * s, y: dy, width: W - 3 * s, height: 16 * s, rx: 4 * s,
            fill: '#eef3f8', stroke: '#b4c3d3', 'stroke-width': 0.8
        }));
        bg.appendChild(_svgEl('path', {
            d: 'M ' + (x0 + W * 0.18) + ' ' + (dy + 30 * s) + ' Q ' + (x0 + W * 0.5) + ' ' + (dy + 44 * s) + ' ' +
                (x0 + W * 0.82) + ' ' + (dy + 30 * s),
            fill: 'none', stroke: '#c5d2df', 'stroke-width': 1
        }));
        g.appendChild(bg);
    }

    /** Size labels inside a cabinet part (cm). */
    function _drawCabPartSizeLabels(g, poly, tf, allPolys) {
        if (poly.skipSizeLabel) return;
        const ptsArr = poly.pts || poly;
        if (!ptsArr || ptsArr.length < 4) return;
        const wCm = poly.wCm != null ? poly.wCm : Math.round(Math.hypot(ptsArr[1].x - ptsArr[0].x, ptsArr[1].z - ptsArr[0].z));
        const dCm = poly.dCm != null ? poly.dCm : Math.round(Math.hypot(ptsArr[3].x - ptsArr[0].x, ptsArr[3].z - ptsArr[0].z));
        if (!(wCm > 0) || !(dCm > 0)) return;

        const scr = ptsArr.map(function(p) { return _w2s(p.x, p.z, tf); });
        let cx = 0, cy = 0, minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
        scr.forEach(function(p) {
            cx += p.x; cy += p.y;
            minX = Math.min(minX, p.x); maxX = Math.max(maxX, p.x);
            minY = Math.min(minY, p.y); maxY = Math.max(maxY, p.y);
        });
        cx /= scr.length; cy /= scr.length;
        const screenW = maxX - minX;
        const screenD = maxY - minY;
        const minSide = Math.min(screenW, screenD);
        if (minSide < 18) return;
        const isFc = poly.role === 'fc' || poly.role === 'fc-h' || poly.role === 'fc-v';
        const label = isFc
            ? (wCm + '×' + dCm)
            : ((minSide >= 36 && screenW >= 40 && screenD >= 28) ? (wCm + '×' + dCm) : String(Math.max(wCm, dCm)));
        const fs = minSide >= 48 ? 11 : (minSide >= 32 ? 10 : 9);
        _drawPill(g, cx, cy, label, fs, Math.max(screenW, screenD) - 8);
    }

    function _drawCabinet2D(g, item, tf, box, isActive) {
        const fillMain = item.id === 'cabinet' ? '#fdfcfa' : '#f7faf8';
        const fillFc = '#e8eef8';
        const fillWing = '#f3f6fa';
        const stroke = isActive ? '#1E3A5F' : '#475569';
        const sw = isActive ? 2 : 1.3;
        if (item.planPolys && item.planPolys.length) {
            item.planPolys.forEach(function(poly) {
                const role = poly.role || 'center';
                const ptsArr = poly.pts || poly;
                const fill = (role === 'fc' || role === 'fc-h' || role === 'fc-v') ? fillFc
                    : (role === 'wing' ? fillWing : fillMain);
                const pts = ptsArr.map(function(p) {
                    const s = _w2s(p.x, p.z, tf);
                    return s.x.toFixed(2) + ',' + s.y.toFixed(2);
                }).join(' ');
                g.appendChild(_svgEl('polygon', {
                    points: pts,
                    fill: fill,
                    stroke: stroke,
                    'stroke-width': sw,
                    'stroke-linejoin': 'round',
                    filter: 'url(#rp-shadow)'
                }));
            });
            item.planPolys.forEach(function(poly) {
                _drawCabPartSizeLabels(g, poly, tf, item.planPolys);
            });
        } else {
            g.appendChild(_svgEl('rect', {
                x: box.fx, y: box.fy, width: box.fw, height: box.fh, rx: 1.5,
                fill: fillMain, stroke: stroke, 'stroke-width': sw,
                filter: 'url(#rp-shadow)'
            }));
            if (box.fw > 14 && box.fh > 14) {
                g.appendChild(_svgEl('rect', {
                    x: box.fx + 3, y: box.fy + 3, width: box.fw - 6, height: box.fh - 6, rx: 1,
                    fill: 'none', stroke: '#e2e8f0', 'stroke-width': 1
                }));
            }
            const wCm = Math.round(Math.abs(item.maxX - item.minX));
            const dCm = Math.round(Math.abs(item.maxZ - item.minZ));
            if (wCm > 0 && dCm > 0 && box.fw > 28 && box.fh > 20) {
                const fs = Math.min(box.fw, box.fh) >= 48 ? 11 : 10;
                _drawPill(g, box.fx + box.fw / 2, box.fy + box.fh / 2, wCm + '×' + dCm, fs, Math.min(box.fw, box.fh) - 8);
            }
        }
        const wing = state.wings && state.wings.center;
        if (item.id === 'cabinet' && item.front && wing && wing.columns && wing.columns.length > 1) {
            const total = wing.columns.reduce(function(s, c) { return s + (c.width || 0); }, 0);
            const d = wing.depth || state.depth || 54;
            let acc = 0;
            for (let i = 0; i < wing.columns.length - 1; i++) {
                acc += wing.columns[i].width || 0;
                const t = total > 0 ? acc / total : 0;
                const fx = item.front.a.x + (item.front.b.x - item.front.a.x) * t;
                const fz = item.front.a.z + (item.front.b.z - item.front.a.z) * t;
                const p1 = _w2s(fx, fz, tf);
                const p2 = _w2s(fx - item.front.dir.x * d, fz - item.front.dir.z * d, tf);
                g.appendChild(_svgEl('line', {
                    x1: p1.x, y1: p1.y, x2: p2.x, y2: p2.y, stroke: '#cbd5e1', 'stroke-width': 1
                }));
            }
        }
    }

    function _drawWoodTop(g, box, fill, stroke, isActive) {
        g.appendChild(_svgEl('rect', {
            x: box.fx, y: box.fy, width: box.fw, height: box.fh, rx: 2,
            fill: fill, stroke: isActive ? '#1E3A5F' : stroke, 'stroke-width': isActive ? 2 : 1.2,
            filter: 'url(#rp-shadow)'
        }));
        if (box.fw > 12 && box.fh > 12) {
            g.appendChild(_svgEl('rect', {
                x: box.fx + 2.5, y: box.fy + 2.5, width: box.fw - 5, height: box.fh - 5, rx: 1,
                fill: 'none', stroke: 'rgba(255,255,255,0.35)', 'stroke-width': 1
            }));
        }
    }

    function _drawFurnBody(g, item, tf, box, colors, isActive) {
        const s = tf.scale;
        const cx = box.fx + box.fw / 2, cy = box.fy + box.fh / 2;
        if (item.id === 'bed') {
            _drawBed2D(g, box, tf, isActive);
            return;
        }
        if (item.id === 'cabinet' || item.isRoomExtraCab || _isRoomExtraCabId(item.id)
            || item.isSpacePairCab || _isSpacePairCabId(item.id)) {
            _drawCabinet2D(g, item, tf, box, isActive);
            // Name pill: on multi-part L cabinets place it on the main run only (sizes already inside parts)
            if (item.planPolys && item.planPolys.length) {
                const centerPoly = item.planPolys.find(function(p) { return p.role === 'center'; }) || item.planPolys[0];
                const pts = centerPoly.pts || centerPoly;
                if (pts && pts.length) {
                    let px = 0, py = 0;
                    pts.forEach(function(p) {
                        const s = _w2s(p.x, p.z, tf);
                        px += s.x; py += s.y;
                    });
                    px /= pts.length; py /= pts.length;
                    // Sit just above the size pill
                    _drawPill(g, px, py - 14, item.label, 10, 120);
                }
            } else {
                // Size pill already centered — name above it
                _drawPill(g, cx, cy - 14, item.label, 10, box.fw - 6);
            }
            return;
        }
        if (item.id === 'nightstand') {
            _drawWoodTop(g, box, '#c9a77c', '#8a6a45', isActive);
            const r = Math.min(box.fw, box.fh) * 0.24;
            g.appendChild(_svgEl('circle', { cx: cx, cy: cy, r: r, fill: '#fff8e6', stroke: '#d6b47c', 'stroke-width': 1 }));
            g.appendChild(_svgEl('circle', { cx: cx, cy: cy, r: r * 0.35, fill: '#f3d9a4' }));
            return;
        }
        if (item.id === 'room-desk' || item.id === 'cabinet-desk') {
            _drawWoodTop(g, box, item.id === 'room-desk' ? '#dcc29c' : '#e8d7bb', '#9a7b52', isActive);
            const lw = 34 * s, lh = 24 * s;
            if (box.fw > lw + 8 && box.fh > lh + 8) {
                const horiz = box.fw >= box.fh;
                const w = horiz ? lw : lh, h = horiz ? lh : lw;
                g.appendChild(_svgEl('rect', {
                    x: cx - w / 2, y: cy - h / 2, width: w, height: h, rx: 1.5 * s,
                    fill: '#e2e8f0', stroke: '#94a3b8', 'stroke-width': 1
                }));
                g.appendChild(_svgEl('rect', {
                    x: cx - w / 2 + 2.5 * s, y: cy - h / 2 + 2.5 * s, width: w - 5 * s, height: h - 5 * s, rx: 1 * s,
                    fill: '#cbd5e1'
                }));
            }
            if (item.id === 'room-desk') _drawPill(g, cx, box.fy + box.fh - 12, item.label, 10, box.fw - 6);
            return;
        }
        if (item.id === 'chair') {
            const r = Math.min(box.fw, box.fh) * 0.42;
            g.appendChild(_svgEl('circle', {
                cx: cx, cy: cy, r: r, fill: '#e5e7eb', stroke: isActive ? '#1E3A5F' : '#64748b',
                'stroke-width': isActive ? 2 : 1.2, filter: 'url(#rp-shadow)'
            }));
            g.appendChild(_svgEl('circle', { cx: cx, cy: cy, r: r * 0.64, fill: '#f8fafc', stroke: '#cbd5e1', 'stroke-width': 1 }));
            return;
        }
        g.appendChild(_svgEl('rect', {
            x: box.fx, y: box.fy, width: box.fw, height: box.fh, rx: 3,
            fill: colors.fill, stroke: isActive ? '#1E3A5F' : colors.stroke, 'stroke-width': isActive ? 2 : 1.2,
            filter: 'url(#rp-shadow)'
        }));
        if (box.fw > 12 && box.fh > 12) {
            g.appendChild(_svgEl('rect', {
                x: box.fx + 3, y: box.fy + 3, width: box.fw - 6, height: box.fh - 6, rx: 2,
                fill: 'none', stroke: 'rgba(255,255,255,0.5)', 'stroke-width': 1
            }));
        }
        _drawPill(g, cx, cy, item.label, 10, box.fw - 6);
    }

    function _dimTick(g, x, y, cls) {
        g.appendChild(_svgEl('line', { x1: x - 3.5, y1: y + 3.5, x2: x + 3.5, y2: y - 3.5, class: cls || 'rp-dim-tick' }));
    }

    function _drawRoomHostBtns(parentG, fx, fy, fw, fh) {
        if (fw < 26 || fh < 26) return;
        const btnSize = 22;
        const fo = _svgEl('foreignObject', {
            x: fx + fw - btnSize - 4, y: fy + 4, width: btnSize, height: btnSize,
            class: 'rp-room-cab-btn-fo'
        });
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'rp-room-cab-btn';
        btn.title = 'סובב 90°';
        btn.setAttribute('data-rp-action', 'rotate-room-host');
        btn.innerHTML = '<i class="fa-solid fa-rotate-right"></i>';
        fo.appendChild(btn);
        parentG.appendChild(fo);
    }

    function _drawDimH(g, x1, x2, y, label, above) {
        const dy = above ? -8 : 8;
        const ly = y + dy;
        g.appendChild(_svgEl('line', {
            x1: x1, y1: y, x2: x1, y2: ly,
            class: 'rp-dim-ext'
        }));
        g.appendChild(_svgEl('line', {
            x1: x2, y1: y, x2: x2, y2: ly,
            class: 'rp-dim-ext'
        }));
        g.appendChild(_svgEl('line', {
            x1: x1, y1: ly, x2: x2, y2: ly,
            class: 'rp-dim-line'
        }));
        const mid = (x1 + x2) / 2;
        _drawDimLabel(g, mid, ly + (above ? -4 : 14), String(Math.round(Math.abs(x2 - x1) / (_calcTransform(1, 1) ? 1 : 1))), {
            valign: above ? 'above' : 'below'
        });
    }

    function _drawWorldDimH(g, wx1, wx2, wz, label, tf, above) {
        const p1 = _w2s(wx1, wz, tf);
        const p2 = _w2s(wx2, wz, tf);
        const dist = Math.round(Math.abs(wx2 - wx1));
        const dy = above ? -8 : 8;
        const ly = p1.y + dy;
        g.appendChild(_svgEl('line', { x1: p1.x, y1: p1.y, x2: p1.x, y2: ly, class: 'rp-dim-ext' }));
        g.appendChild(_svgEl('line', { x1: p2.x, y1: p2.y, x2: p2.x, y2: ly, class: 'rp-dim-ext' }));
        g.appendChild(_svgEl('line', { x1: p1.x, y1: ly, x2: p2.x, y2: ly, class: 'rp-dim-line' }));
        _dimTick(g, p1.x, ly);
        _dimTick(g, p2.x, ly);
        _drawDimLabel(g, (p1.x + p2.x) / 2, ly + (above ? -4 : 14), dist, {
            valign: above ? 'above' : 'below'
        });
    }

    function _drawWorldDimV(g, wx, wz1, wz2, tf, left) {
        const p1 = _w2s(wx, wz1, tf);
        const p2 = _w2s(wx, wz2, tf);
        const dist = Math.round(Math.abs(wz2 - wz1));
        const dx = left ? -8 : 8;
        const lx = p1.x + dx;
        g.appendChild(_svgEl('line', { x1: p1.x, y1: p1.y, x2: lx, y2: p1.y, class: 'rp-dim-ext' }));
        g.appendChild(_svgEl('line', { x1: p2.x, y1: p2.y, x2: lx, y2: p2.y, class: 'rp-dim-ext' }));
        g.appendChild(_svgEl('line', { x1: lx, y1: p1.y, x2: lx, y2: p2.y, class: 'rp-dim-line' }));
        _dimTick(g, lx, p1.y);
        _dimTick(g, lx, p2.y);
        const labelX = lx + (left ? -1 : 1) * _dimLabelHalfW(dist, false);
        _drawDimLabel(g, labelX, (p1.y + p2.y) / 2, dist, {
            valign: 'middle',
            baseline: 'middle'
        });
    }

    function _drawItemWallDims(g, rect, tf, b, active) {
        if (!rect || !b) return;
        const cls = active ? 'rp-dim-line rp-dim-active' : 'rp-dim-line';
        const tickCls = active ? 'rp-dim-tick rp-dim-active' : 'rp-dim-tick';
        const line = function(p1, p2) {
            g.appendChild(_svgEl('line', { x1: p1.x, y1: p1.y, x2: p2.x, y2: p2.y, class: cls }));
            _dimTick(g, p1.x, p1.y, tickCls);
            _dimTick(g, p2.x, p2.y, tickCls);
        };

        const leftDist = rect.minX - b.leftX;
        const rightDist = b.rightX - rect.maxX;
        const backDist = rect.minZ - b.backZ;
        const frontDist = b.frontZ - rect.maxZ;

        const dimZ = rect.minZ - 18 / tf.scale;
        if (leftDist > 5) {
            const p1 = _w2s(b.leftX, dimZ, tf);
            const p2 = _w2s(rect.minX, dimZ, tf);
            line(p1, p2);
            _drawDimLabel(g, (p1.x + p2.x) / 2, p1.y - 5, Math.round(leftDist), {
                valign: 'above', active: active
            });
        }
        if (rightDist > 5) {
            const p1 = _w2s(rect.maxX, dimZ, tf);
            const p2 = _w2s(b.rightX, dimZ, tf);
            line(p1, p2);
            _drawDimLabel(g, (p1.x + p2.x) / 2, p1.y - 5, Math.round(rightDist), {
                valign: 'above', active: active
            });
        }

        const dimX = rect.maxX + 18 / tf.scale;
        if (backDist > 5) {
            const p1 = _w2s(dimX, b.backZ, tf);
            const p2 = _w2s(dimX, rect.minZ, tf);
            line(p1, p2);
            const backLabel = Math.round(backDist);
            _drawDimLabel(g, p1.x + _dimLabelHalfW(backLabel, active), (p1.y + p2.y) / 2, backLabel, {
                valign: 'middle', baseline: 'middle', active: active
            });
        }
        if (frontDist > 5) {
            const p1 = _w2s(dimX, rect.maxZ, tf);
            const p2 = _w2s(dimX, b.frontZ, tf);
            line(p1, p2);
            const frontLabel = Math.round(frontDist);
            _drawDimLabel(g, p1.x + _dimLabelHalfW(frontLabel, active), (p1.y + p2.y) / 2, frontLabel, {
                valign: 'middle', baseline: 'middle', active: active
            });
        }
    }

    // ── Main render ─────────────────────────────────────────────────────────

    window._renderRoomPlan2D = function() {
        if (state.viewMode !== 'room-plan' || window._roomPlanSubview !== '2d') return;

        const layer = _layer();
        const svg = _svg();
        if (!layer || !svg) return;

        if (!window._roomVisible || !_getBounds()) {
            if (typeof _buildRoom === 'function') _buildRoom();
        }
        const b = _getBounds();
        if (!b) return;

        const cw = layer.clientWidth || 800;
        const ch = layer.clientHeight || 600;
        svg.setAttribute('viewBox', '0 0 ' + cw + ' ' + ch);
        svg.setAttribute('width', cw);
        svg.setAttribute('height', ch);

        while (svg.firstChild) svg.removeChild(svg.firstChild);

        const tf = _calcTransform(cw, ch);
        if (!tf) return;
        tf.wallPx = Math.max(8, Math.min(16, 12 * tf.scale));

        const tl = _w2s(b.leftX, b.backZ, tf);
        const br = _w2s(b.rightX, b.frontZ, tf);
        const rw = br.x - tl.x;
        const rh = br.y - tl.y;
        const T = tf.wallPx;

        const defs = _svgEl('defs');
        const grid = _svgEl('pattern', { id: 'rp-grid', patternUnits: 'userSpaceOnUse', width: '24', height: '24' });
        grid.appendChild(_svgEl('path', { d: 'M 24 0 L 0 0 0 24', fill: 'none', stroke: '#e3e8ef', 'stroke-width': '1' }));
        defs.appendChild(grid);
        // Room floor (parquet / porcelain tiles) at real scale, anchored to the room corner so it pans and zooms with the plan
        const fp2d = typeof window._roomFloorPattern2D === 'function'
            ? window._roomFloorPattern2D() : { href: 'images/oak-floor.jpg', wCm: 200, hCm: 200, parquet: true };
        const tileW = fp2d.wCm * tf.scale, tileH = fp2d.hCm * tf.scale;
        const floor = _svgEl('pattern', {
            id: 'rp-floor', patternUnits: 'userSpaceOnUse',
            x: tl.x.toFixed(2), y: tl.y.toFixed(2), width: tileW.toFixed(2), height: tileH.toFixed(2)
        });
        floor.appendChild(_svgEl('image', {
            href: fp2d.href, x: 0, y: 0, width: tileW.toFixed(2), height: tileH.toFixed(2),
            preserveAspectRatio: 'none'
        }));
        defs.appendChild(floor);
        const hatch = _svgEl('pattern', {
            id: 'rp-hatch', patternUnits: 'userSpaceOnUse', width: '7', height: '7', patternTransform: 'rotate(45)'
        });
        hatch.appendChild(_svgEl('line', { x1: 0, y1: 0, x2: 0, y2: 7, stroke: 'rgba(255,255,255,0.16)', 'stroke-width': '1.4' }));
        defs.appendChild(hatch);
        const shadow = _svgEl('filter', { id: 'rp-shadow', x: '-20%', y: '-20%', width: '140%', height: '140%' });
        shadow.appendChild(_svgEl('feDropShadow', {
            dx: '0', dy: '1.5', stdDeviation: '2.2', 'flood-color': '#0f172a', 'flood-opacity': '0.22'
        }));
        defs.appendChild(shadow);
        svg.appendChild(defs);

        svg.appendChild(_svgEl('rect', { x: 0, y: 0, width: cw, height: ch, fill: '#f6f8fb' }));
        svg.appendChild(_svgEl('rect', { x: 0, y: 0, width: cw, height: ch, fill: 'url(#rp-grid)' }));

        const roomG = _svgEl('g', { class: 'rp-room' });
        roomG.appendChild(_svgEl('rect', {
            x: tl.x - T, y: tl.y - T, width: rw + T * 2, height: rh + T * 2,
            fill: '#2f343c', rx: '1.5', filter: 'url(#rp-shadow)'
        }));
        roomG.appendChild(_svgEl('rect', { x: tl.x, y: tl.y, width: rw, height: rh, fill: 'url(#rp-floor)' }));
        // Lightens the parquet so furniture and dimensions stay readable
        roomG.appendChild(_svgEl('rect', { x: tl.x, y: tl.y, width: rw, height: rh, fill: '#fffaf2', opacity: '0.3' }));
        roomG.appendChild(_svgEl('rect', {
            x: tl.x + 2, y: tl.y + 2, width: Math.max(rw - 4, 0), height: Math.max(rh - 4, 0),
            fill: 'none', stroke: 'rgba(15,23,42,0.10)', 'stroke-width': '4'
        }));
        const _hostDragging = !!(window._roomPlanDrag && window._roomPlanDrag.id === 'cabinet');
        (window._autoClosureStrips || []).forEach(function(s) {
            if (s.kind === 'top' || _hostDragging) return;
            const a = _w2s(s.minX, s.minZ, tf), c = _w2s(s.maxX, s.maxZ, tf);
            roomG.appendChild(_svgEl('rect', {
                x: Math.min(a.x, c.x), y: Math.min(a.y, c.y),
                width: Math.max(Math.abs(c.x - a.x), 2), height: Math.max(Math.abs(c.y - a.y), 2),
                fill: s.color, stroke: '#334155', 'stroke-width': '1'
            }));
        });
        svg.appendChild(roomG);

        // Area under the room + a 1 m scale bar
        const areaM2 = ((b.rightX - b.leftX) * (b.frontZ - b.backZ) / 10000).toFixed(1);
        const infoG = _svgEl('g', { class: 'rp-info' });
        infoG.appendChild(_svgEl('text', {
            x: tl.x + rw / 2, y: br.y + T + 22, class: 'rp-room-area', 'text-anchor': 'middle'
        }, 'שטח החדר ' + areaM2 + ' מ״ר'));
        const barLen = 100 * tf.scale;
        const bx0 = tl.x - T, by0 = br.y + T + 22;
        if (barLen > 20) {
            infoG.appendChild(_svgEl('line', { x1: bx0, y1: by0, x2: bx0 + barLen, y2: by0, class: 'rp-scale-bar' }));
            infoG.appendChild(_svgEl('line', { x1: bx0, y1: by0 - 4, x2: bx0, y2: by0 + 4, class: 'rp-scale-bar' }));
            infoG.appendChild(_svgEl('line', { x1: bx0 + barLen, y1: by0 - 4, x2: bx0 + barLen, y2: by0 + 4, class: 'rp-scale-bar' }));
            infoG.appendChild(_svgEl('text', {
                x: bx0 + barLen / 2, y: by0 - 8, class: 'rp-scale-text', 'text-anchor': 'middle'
            }, '1 מ׳'));
        }
        svg.appendChild(infoG);

        const dimsG = _svgEl('g', { class: 'rp-dims' });
        _drawWorldDimH(dimsG, b.leftX, b.rightX, b.backZ - (T + 14) / tf.scale, '', tf, true);
        _drawWorldDimV(dimsG, b.leftX - (T + 14) / tf.scale, b.backZ, b.frontZ, tf, true);
        svg.appendChild(dimsG);

        const furnG = _svgEl('g', { class: 'rp-furniture' });
        const items = _collectFurniture();
        const dragId = window._roomPlanDrag ? window._roomPlanDrag.id : null;
        const selId = dragId || window._roomPlanSelected || null;

        items.forEach(function(item) {
            const p1 = _w2s(item.minX, item.minZ, tf);
            const p2 = _w2s(item.maxX, item.maxZ, tf);
            const fx = Math.min(p1.x, p2.x);
            const fy = Math.min(p1.y, p2.y);
            const fw = Math.abs(p2.x - p1.x);
            const fh = Math.abs(p2.y - p1.y);
            const colors = _furnColors(item);
            const isActive = item.id === dragId;
            const isSel = item.id === selId;

            const g = _svgEl('g', {
                class: 'rp-furn-item' + (item.draggable ? ' rp-draggable' : '') + (isActive ? ' rp-active' : ''),
                'data-id': item.id
            });

            if (item.isRoomDoor) {
                _drawRoomDoor2D(g, item, tf, isActive);
            } else if (item.isRoomWindow) {
                _drawRoomWindow2D(g, item, tf, isActive);
            } else if (item.isWallFeature) {
                _drawWallFeature2D(g, item, tf, isActive, isSel);
            } else {
                if (isSel && item.draggable) {
                    if (item.planPolys && item.planPolys.length) {
                        item.planPolys.forEach(function(poly) {
                            const ptsArr = poly.pts || poly;
                            const pts = ptsArr.map(function(p) {
                                const s = _w2s(p.x, p.z, tf);
                                return s.x.toFixed(2) + ',' + s.y.toFixed(2);
                            }).join(' ');
                            g.appendChild(_svgEl('polygon', {
                                points: pts,
                                class: 'rp-select-ring'
                            }));
                        });
                    } else {
                        g.appendChild(_svgEl('rect', {
                            x: fx - 4, y: fy - 4, width: fw + 8, height: fh + 8, rx: 6,
                            class: 'rp-select-ring'
                        }));
                    }
                }
                _drawFurnBody(g, item, tf, { fx: fx, fy: fy, fw: fw, fh: fh }, colors, isActive || isSel);

                const fronts = item.fronts && item.fronts.length
                    ? item.fronts
                    : (item.front ? [item.front] : []);
                fronts.forEach(function(fr) {
                    if (fr) _drawCabinetFront(g, fr, tf, isActive);
                });
                if (item.id === 'bed') {
                    _drawBedWidthBtn(g, fx, fy, fw, fh);
                }
                if (item.isRoomExtraCab || _isRoomExtraCabId(item.id)) {
                    _drawRoomExtraCabBtns(g, item, fx, fy, fw, fh);
                } else if (String(item.id).indexOf('custom-') === 0) {
                    _drawRoomExtraCabBtns(g, item, fx, fy, fw, fh, 'custom');
                }
                if (item.id === 'cabinet') {
                    _drawRoomHostBtns(g, fx, fy, fw, fh);
                }
            }

            if (item.draggable) {
                g.style.cursor = isActive ? 'grabbing' : 'grab';
            }
            furnG.appendChild(g);
        });
        svg.appendChild(furnG);

        const itemDimsG = _svgEl('g', { class: 'rp-item-dims' });
        // Wall distances only for the selected / dragged item — all of them at once bury the plan
        items.forEach(function(item) {
            if (item.isWallFeature) {
                _drawWallFeatureDims(itemDimsG, item, tf, b, item.id === selId);
                return;
            }
            if (item.id !== selId) return;
            if (item.isWallOpening) {
                _drawOpeningWallDims(itemDimsG, item, tf, b);
                return;
            }
            if (item.id === 'cabinet-desk') return;
            _drawItemWallDims(itemDimsG, item, tf, b, true);
        });
        svg.appendChild(itemDimsG);

        window._roomPlanTransform = tf;
        if (!window._roomPlanDrag) window._updateRoomPlanFurnitureList();
    };

    function _queueRoomPlanRender() {
        if (window._roomPlanRenderQueued) return;
        window._roomPlanRenderQueued = true;
        requestAnimationFrame(function() {
            window._roomPlanRenderQueued = false;
            if (_is2dPlan()) window._renderRoomPlan2D();
        });
    }

    window._updateRoomPlanFurnitureList = function() {
        const list = document.getElementById('room-plan-furniture-list');
        if (!list) return;
        const items = _collectFurniture();
        list.innerHTML = '';
        items.forEach(function(item) {
            const w = item.isRoomWindow ? Math.round(item.winW) : Math.round(item.maxX - item.minX);
            const d = item.isRoomWindow ? Math.round(item.winH) : Math.round(item.maxZ - item.minZ);
            const row = document.createElement('div');
            row.className = 'room-plan-furn-row';
            const isExtraCab = item.isRoomExtraCab || _isRoomExtraCabId(item.id);
            const isSpaceCab = item.isSpacePairCab || _isSpacePairCabId(item.id);
            const icon = item.id === 'bed' ? 'fa-bed'
                : item.id === 'chair' ? 'fa-chair'
                : item.id === 'nightstand' ? 'fa-table-cells'
                : item.id === 'room-desk' ? 'fa-desktop'
                : item.id === 'cabinet-desk' ? 'fa-laptop'
                : item.isRoomDoor ? 'fa-door-open'
                : item.isRoomWindow ? 'fa-border-all'
                : item.isWallFeature ? (item.feat.type === 'niche' ? 'fa-inbox' : 'fa-square')
                : String(item.id).indexOf('custom-') === 0 ? 'fa-cube'
                : isExtraCab || isSpaceCab ? _projectItemIcon(state.orderCart && state.orderCart[item.cartIndex])
                : item.id === 'cabinet' ? 'fa-door-closed'
                : 'fa-cube';
            row.innerHTML =
                '<i class="fa-solid ' + icon + '"></i>' +
                '<span class="room-plan-furn-name">' + (item.label || item.id) + '</span>' +
                '<span class="room-plan-furn-dim">' + w + '×' + d + '</span>';
            if (item.isWallFeature) {
                const dimEl = row.querySelector('.room-plan-furn-dim');
                dimEl.textContent = '';
                dimEl.classList.add('room-plan-feat-dims');
                const mkInput = function(val, title, key, min) {
                    const inp = document.createElement('input');
                    inp.type = 'number';
                    inp.min = String(min != null ? min : 5);
                    inp.className = 'room-plan-feat-input';
                    inp.value = Math.round(val);
                    inp.title = title;
                    inp.addEventListener('change', function() {
                        _editFeatureDim(item.id, key, parseFloat(inp.value));
                    });
                    return inp;
                };
                const wInp = mkInput(item.feat.width, 'רוחב לאורך הקיר (ס"מ)', 'width');
                const dInp = mkInput(item.feat.depth, item.feat.type === 'niche' ? 'עומק הנישה (ס"מ)' : 'בליטה מהקיר (ס"מ)', 'depth');
                const sillInp = mkInput(item.feat.sill || 0, 'גובה מהרצפה (ס"מ)', 'sill', 0);
                const hInp = mkInput(item.feat.height, 'גובה הקיר (ס"מ)', 'height', 10);
                dimEl.appendChild(wInp);
                dimEl.appendChild(document.createTextNode('×'));
                dimEl.appendChild(dInp);
                const sillWrap = document.createElement('span');
                sillWrap.className = 'room-plan-feat-sill';
                sillWrap.title = 'גובה מהרצפה';
                sillWrap.appendChild(document.createTextNode('↑'));
                sillWrap.appendChild(sillInp);
                dimEl.appendChild(sillWrap);
                dimEl.appendChild(hInp);
                const rmFeat = document.createElement('button');
                rmFeat.type = 'button';
                rmFeat.className = 'rpc-remove-btn';
                rmFeat.title = 'הסר';
                rmFeat.innerHTML = '<i class="fa-solid fa-xmark"></i>';
                rmFeat.addEventListener('click', function(e) {
                    e.preventDefault();
                    e.stopPropagation();
                    window._removeRoomWallFeature(item.id);
                });
                row.appendChild(rmFeat);
            }
            if (item.isRoomDoor) {
                const rmDoor = document.createElement('button');
                rmDoor.type = 'button';
                rmDoor.className = 'rpc-remove-btn';
                rmDoor.title = 'הסר דלת';
                rmDoor.innerHTML = '<i class="fa-solid fa-xmark"></i>';
                rmDoor.addEventListener('click', function(e) {
                    e.preventDefault();
                    e.stopPropagation();
                    window._removeRoomDoor(item.id);
                });
                row.appendChild(rmDoor);
            }
            if (item.isRoomWindow) {
                const rmWin = document.createElement('button');
                rmWin.type = 'button';
                rmWin.className = 'rpc-remove-btn';
                rmWin.title = 'הסר חלון';
                rmWin.innerHTML = '<i class="fa-solid fa-xmark"></i>';
                rmWin.addEventListener('click', function(e) {
                    e.preventDefault();
                    e.stopPropagation();
                    if (typeof window._removeRoomWindow === 'function') window._removeRoomWindow(item.id);
                });
                row.appendChild(rmWin);
            }
            if (String(item.id).indexOf('custom-') === 0) {
                const rmCustom = document.createElement('button');
                rmCustom.type = 'button';
                rmCustom.className = 'rpc-remove-btn';
                rmCustom.title = 'הסר מהחדר';
                rmCustom.innerHTML = '<i class="fa-solid fa-xmark"></i>';
                rmCustom.addEventListener('click', function(e) {
                    e.preventDefault();
                    e.stopPropagation();
                    window._removeCustomRoomItem(item.id);
                });
                row.appendChild(rmCustom);
            }
            if (isExtraCab) {
                const rm = document.createElement('button');
                rm.type = 'button';
                rm.className = 'rpc-remove-btn';
                rm.title = 'הסר מהחדר';
                rm.innerHTML = '<i class="fa-solid fa-xmark"></i>';
                rm.addEventListener('click', function(e) {
                    e.preventDefault();
                    e.stopPropagation();
                    if (typeof window._removeRoomExtraCabinet === 'function') {
                        window._removeRoomExtraCabinet(item.id);
                    }
                });
                row.appendChild(rm);
            }
            list.appendChild(row);
        });
    };

    window._updateRoomPlanSubview = function() {
        // Room-plan mode is 2D-only. A legacy "3d" subview means: return to cabinet edit with room shown.
        if (state.viewMode === 'room-plan' && window._roomPlanSubview === '3d') {
            window._roomPlanSubview = '2d';
            window._exitRoomPlanMode({ keepRoom: true });
            return;
        }

        const is2d = window._roomPlanSubview !== '3d';
        document.body.classList.toggle('room-plan-2d', is2d);
        document.body.classList.remove('room-plan-3d');

        const layer = _layer();
        if (layer) layer.style.display = (state.viewMode === 'room-plan' && is2d) ? 'block' : 'none';

        if (is2d) {
            window._renderRoomPlan2D();
        }
        if (typeof window._updateBedHandles === 'function') window._updateBedHandles();
        if (typeof window._updateRoomPropsUI === 'function') window._updateRoomPropsUI();
        if (typeof window._syncRoomEditorChrome === 'function') window._syncRoomEditorChrome();
    };

    /** 2D plan ↔ cabinet edit with room: no separate room-plan 3D mode. */
    window._toggleRoomPlanSubview = function() {
        if (state.viewMode === 'room-plan') {
            window._exitRoomPlanMode({ keepRoom: true });
        } else {
            window._enterRoomPlanMode();
        }
    };

    /** Furniture property changed (width, rotation, visibility) — defer 3D while in 2D plan. */
    window._roomPlanFurnitureChanged = function() {
        if (_is2dPlan()) {
            window._roomPlanPending3D = true;
            window._renderRoomPlan2D();
        } else if (typeof _buildRoom === 'function') {
            _buildRoom();
        }
    };

    function _updateRoomPlanBtn(active) {
        const btn = document.getElementById('btn-room-plan');
        if (!btn) return;
        btn.classList.toggle('active', !!active);
    }

    window._enterRoomPlanMode = function() {
        if (state.viewMode === 'room-plan') return;

        // Leave space-isolate so the full room + all cabinets are available
        if (window._spaceIsolateMode && typeof window.exitSpaceIsolateMode === 'function') {
            try { window.exitSpaceIsolateMode(); } catch (e) { /* ignore */ }
        }
        if (state.wingEditMode && typeof window.confirmWingEdit === 'function') {
            try { window.confirmWingEdit(); } catch (e) { /* ignore */ }
        }

        window._roomPlanSaved = {
            viewMode: state.viewMode,
            roomVisible: window._roomVisible,
            room3dPref: !!window._room3dPref,
            orbitFree: window._orbitFree
        };

        window._roomVisible = true;
        window._roomPlanSubview = '2d';
        window._roomPlanPending3D = false;
        window._roomPlanSelected = 'cabinet';
        _resetRoomPlanView();
        state.viewMode = 'room-plan';
        window._orbitFree = false;
        window._forceCameraAnim = true;

        document.body.classList.add('room-plan-mode');
        document.querySelectorAll('.view-btn').forEach(function(b) { b.classList.remove('active'); });
        _updateRoomPlanBtn(true);

        const furnBar = document.getElementById('room-furniture-toolbar');
        if (furnBar) furnBar.style.display = '';

        if (typeof window._sbRailSelect === 'function') window._sbRailSelect('room', { silent: true });
        const rsSec = document.getElementById('room-settings-section');
        if (rsSec) {
            rsSec.classList.add('room-plan-highlight');
            rsSec.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
        }

        ['room-plan-sidebar-header', 'room-plan-furniture-list'].forEach(function(id) {
            const el = document.getElementById(id);
            if (el) el.style.display = '';
        });
        document.querySelectorAll('.room-plan-structure-title').forEach(function(el) {
            el.style.display = '';
        });

        if (typeof buildCabinet === 'function') buildCabinet();
        window._updateRoomPlanSubview();
        if (typeof window._updateRoomWallUI === 'function') window._updateRoomWallUI();
        if (typeof window._updateRoomPropsUI === 'function') window._updateRoomPropsUI();
    };

    window._exitRoomPlanMode = function(opts) {
        opts = opts || {};
        if (state.viewMode !== 'room-plan') return;

        window._syncRoomPlanTo3D();

        document.body.classList.remove('room-plan-mode', 'room-plan-2d', 'room-plan-3d');
        _updateRoomPlanBtn(false);

        const layer = _layer();
        if (layer) layer.style.display = 'none';

        const rsSec = document.getElementById('room-settings-section');
        if (rsSec) rsSec.classList.remove('room-plan-highlight');

        ['room-plan-sidebar-header', 'room-plan-furniture-list'].forEach(function(id) {
            const el = document.getElementById(id);
            if (el) el.style.display = 'none';
        });
        document.querySelectorAll('.room-plan-structure-title').forEach(function(el) {
            el.style.display = 'none';
        });

        window._roomPlan3dCamSet = false;
        window._roomPlanSubview = '2d';

        const saved = window._roomPlanSaved;
        window._roomPlanSaved = null;

        // From 2D → 3D: back to cabinet editing with room forced on (no separate room-plan 3D).
        if (opts.keepRoom) {
            window._room3dPref = true;
            try { localStorage.setItem('ac_room3d_v2', '1'); } catch (e) { /* ignore */ }
            state.viewMode = (saved && (saved.viewMode === 'front' || saved.viewMode === '3d'))
                ? saved.viewMode
                : 'front';
            window._orbitFree = true;
        } else if (saved) {
            state.viewMode = saved.viewMode || 'front';
            window._orbitFree = saved.orbitFree || false;
            if (saved.room3dPref != null) window._room3dPref = !!saved.room3dPref;
        } else {
            state.viewMode = 'front';
        }

        if (typeof window._syncEditorRoomButton === 'function') window._syncEditorRoomButton();
        if (state.viewMode === 'front' || state.viewMode === '3d') {
            window._roomVisible = !!window._room3dPref && !state.wingEditMode && state.presetId !== 'kitchen';
        } else {
            window._roomVisible = false;
        }
        if (typeof _buildRoom === 'function') _buildRoom();

        document.querySelectorAll('.view-btn').forEach(function(b) { b.classList.remove('active'); });
        const activeBtn = document.getElementById(
            state.viewMode === '3d' ? 'btn-front-view'
            : state.viewMode === 'front' ? 'btn-front-view'
            : 'btn-blueprint-view'
        );
        if (activeBtn) activeBtn.classList.add('active');

        if (typeof buildCabinet === 'function') buildCabinet();
        if (typeof updateCameraView === 'function') updateCameraView();

        // After 2D→3D, nudge front camera so the room backdrop (and bottom room bar) appear immediately
        if (opts.keepRoom && typeof window._nudgeCameraForRoomBackdrop === 'function') {
            window._nudgeCameraForRoomBackdrop();
        }

        if (typeof window._updateRoomWallUI === 'function') window._updateRoomWallUI();
        if (typeof window._updateRoomPropsUI === 'function') window._updateRoomPropsUI();
        if (typeof window._syncRoomEditorChrome === 'function') window._syncRoomEditorChrome();
    };

    window._toggleRoomPlanMode = function() {
        if (state.viewMode === 'room-plan') {
            window._exitRoomPlanMode();
        } else {
            window._enterRoomPlanMode();
        }
    };

    window._openCustomRoomItemModal = function() {
        const modal = document.getElementById('custom-room-item-modal');
        if (!modal) return;
        const nameEl = document.getElementById('cri-name');
        const wEl = document.getElementById('cri-width');
        const dEl = document.getElementById('cri-depth');
        const hEl = document.getElementById('cri-height');
        if (nameEl) nameEl.value = '';
        if (wEl) wEl.value = '80';
        if (dEl) dEl.value = '60';
        if (hEl) hEl.value = '75';
        modal.classList.add('open');
        if (nameEl) setTimeout(function() { nameEl.focus(); }, 50);
    };

    window._closeCustomRoomItemModal = function() {
        const modal = document.getElementById('custom-room-item-modal');
        if (modal) modal.classList.remove('open');
    };

    window._submitCustomRoomItem = function() {
        const nameEl = document.getElementById('cri-name');
        const wEl = document.getElementById('cri-width');
        const dEl = document.getElementById('cri-depth');
        const hEl = document.getElementById('cri-height');
        if (typeof window._addCustomRoomItem !== 'function') return;
        window._addCustomRoomItem({
            name: nameEl ? nameEl.value : 'פריט',
            w: wEl ? wEl.value : 80,
            d: dEl ? dEl.value : 60,
            h: hEl ? hEl.value : 75
        });
    };

    window._closeRoomProjectCabinetPicker = function() {
        const modal = document.getElementById('room-project-cab-modal');
        if (modal) {
            modal.classList.remove('open');
            modal.setAttribute('aria-hidden', 'true');
        }
    };

    window._populateRoomProjectCabinetPicker = function() {
        const list = document.getElementById('room-project-cab-list');
        const empty = document.getElementById('room-project-cab-empty');
        if (!list) return;
        list.innerHTML = '';
        const cart = state.orderCart || [];
        const added = {};
        if (typeof window._pruneRoomExtraCabinets === 'function') window._pruneRoomExtraCabinets();
        (window._roomExtraCabinets || []).forEach(function(p) {
            if (p && typeof p.cartIndex === 'number') added[p.cartIndex] = true;
        });
        const activeIdx = (typeof state.editingCartIndex === 'number') ? state.editingCartIndex : -1;
        let shown = 0;
        cart.forEach(function(item, index) {
            if (!item) return;
            shown++;
            const dims = typeof window._getCartCabinetDims === 'function'
                ? window._getCartCabinetDims(item)
                : { w: 160, d: 54, h: 240 };
            const label = typeof window._getCartCabinetLabel === 'function'
                ? window._getCartCabinetLabel(item, index)
                : ('ארון ' + (index + 1));
            const isActive = index === activeIdx;
            const isAdded = !!added[index];
            const btn = document.createElement('button');
            btn.type = 'button';
            btn.className = 'rpc-item' + (isAdded ? ' added' : '');
            btn.disabled = isAdded || isActive;
            let badge = '';
            if (isActive) badge = '<span class="rpc-item-badge">פתוח עכשיו</span>';
            else if (isAdded) badge = '<span class="rpc-item-badge">כבר בחדר</span>';
            const kind = _isProjectDesk(item) ? 'שולחן' : 'ארון';
            btn.innerHTML =
                '<span class="rpc-item-icon"><i class="fa-solid ' + _projectItemIcon(item) + '"></i></span>' +
                '<span class="rpc-item-info">' +
                    '<span class="rpc-item-title">' + _escHtmlRp(label) + ' <small style="opacity:.6;font-weight:500;">· ' + kind + '</small></span>' +
                    '<span class="rpc-item-dims">' +
                        Math.round(dims.w) + '×' + Math.round(dims.d) + '×' + Math.round(dims.h) + ' ס״מ' +
                    '</span>' +
                '</span>' + badge;
            if (!btn.disabled) {
                btn.addEventListener('click', function() {
                    if (typeof window._addRoomExtraCabinetFromCart === 'function') {
                        window._addRoomExtraCabinetFromCart(index);
                    }
                    window._populateRoomProjectCabinetPicker();
                    window._closeRoomProjectCabinetPicker();
                });
            }
            list.appendChild(btn);
        });
        if (empty) empty.style.display = shown ? 'none' : '';
    };

    window._openRoomProjectCabinetPicker = function() {
        const modal = document.getElementById('room-project-cab-modal');
        if (!modal) return;
        window._populateRoomProjectCabinetPicker();
        modal.classList.add('open');
        modal.setAttribute('aria-hidden', 'false');
    };

    // ── Drag interaction ────────────────────────────────────────────────────

    function _hitTestFurn(sx, sy) {
        const tf = window._roomPlanTransform;
        if (!tf) return null;
        const items = _collectFurniture().filter(function(i) { return i.draggable; });
        for (let i = items.length - 1; i >= 0; i--) {
            const item = items[i];
            const p1 = _w2s(item.minX, item.minZ, tf);
            const p2 = _w2s(item.maxX, item.maxZ, tf);
            const fx = Math.min(p1.x, p2.x), fy = Math.min(p1.y, p2.y);
            const fw = Math.abs(p2.x - p1.x), fh = Math.abs(p2.y - p1.y);
            if (sx >= fx && sx <= fx + fw && sy >= fy && sy <= fy + fh) return item;
        }
        return null;
    }

    function _bindRoomPlanEvents() {
        const svg = _svg();
        const layer = _layer();
        if (!svg || !layer) { setTimeout(_bindRoomPlanEvents, 300); return; }

        svg.addEventListener('pointerdown', function(e) {
            if (state.viewMode !== 'room-plan' || window._roomPlanSubview !== '2d') return;
            const editEl = e.target.closest('[data-rp-edit]');
            if (editEl) {
                e.preventDefault();
                e.stopPropagation();
                _openFeatureDimEditor(editEl);
                return;
            }
            const handleEl = e.target.closest('[data-rp-handle]');
            if (handleEl) {
                e.preventDefault();
                e.stopPropagation();
                window._roomPlanDrag = {
                    id: handleEl.getAttribute('data-rp-feat-id'),
                    handle: handleEl.getAttribute('data-rp-handle'),
                    obstacles: _nicheObstacles(),
                    pointerId: e.pointerId
                };
                svg.setPointerCapture(e.pointerId);
                document.body.classList.add('room-plan-dragging');
                return;
            }
            const actionBtn = e.target.closest('[data-rp-action]');
            if (actionBtn) {
                e.preventDefault();
                e.stopPropagation();
                const action = actionBtn.getAttribute('data-rp-action');
                if (action === 'cycle-bed-width' && typeof window._cycleBedWidth === 'function') {
                    window._cycleBedWidth();
                    const bp = window._bedPos || { x: 150, z: 200 };
                    window._bedPos = _clampBedCenter(bp.x, bp.z);
                    _queueRoomPlanRender();
                } else if (action === 'rotate-bed') {
                    window._roomPlanSelected = 'bed';
                    window._rotateBedInPlan();
                } else if (action === 'rotate-room-cab') {
                    const cabId = actionBtn.getAttribute('data-rp-cab-id');
                    if (cabId && typeof window._rotateRoomExtraCabinet === 'function') {
                        window._rotateRoomExtraCabinet(cabId);
                    }
                } else if (action === 'remove-room-cab') {
                    const cabId = actionBtn.getAttribute('data-rp-cab-id');
                    if (cabId && typeof window._removeRoomExtraCabinet === 'function') {
                        window._removeRoomExtraCabinet(cabId);
                    }
                } else if (action === 'rotate-custom-item' || action === 'remove-custom-item') {
                    const itemId = actionBtn.getAttribute('data-rp-cab-id');
                    if (action === 'rotate-custom-item') {
                        window._roomPlanSelected = itemId;
                        window._rotateCustomRoomItem(itemId);
                    } else {
                        window._removeCustomRoomItem(itemId);
                    }
                } else if (action === 'feat-toggle' || action === 'feat-remove') {
                    const featId = actionBtn.getAttribute('data-rp-open-id');
                    if (action === 'feat-toggle') window._toggleRoomWallFeatureType(featId);
                    else window._removeRoomWallFeature(featId);
                } else if (action === 'rotate-room-host' && typeof window._rotateRoomHost === 'function') {
                    window._rotateRoomHost();
                } else if (action === 'door-hinge' || action === 'door-swing' || action === 'door-remove') {
                    const doorId = actionBtn.getAttribute('data-rp-open-id') || 'room-door';
                    if (action === 'door-hinge') window._toggleRoomDoorHinge(doorId);
                    else if (action === 'door-swing') window._toggleRoomDoorSwing(doorId);
                    else window._removeRoomDoor(doorId);
                } else if (action === 'win-width' || action === 'win-remove') {
                    const winId = actionBtn.getAttribute('data-rp-open-id');
                    if (winId && action === 'win-width' && typeof window._cycleRoomWindowWidth === 'function') {
                        window._cycleRoomWindowWidth(winId);
                    } else if (winId && action === 'win-remove' && typeof window._removeRoomWindow === 'function') {
                        window._removeRoomWindow(winId);
                    }
                }
                return;
            }
            const rect = svg.getBoundingClientRect();
            const sx = e.clientX - rect.left;
            const sy = e.clientY - rect.top;
            const hit = _hitTestFurn(sx, sy);
            if (!hit) {
                if (window._roomPlanSelected) {
                    window._roomPlanSelected = null;
                    _queueRoomPlanRender();
                }
                return;
            }
            e.preventDefault();
            e.stopPropagation();
            window._roomPlanSelected = hit.id;
            const center = _rectCenter(hit);
            const drag = {
                id: hit.id,
                startX: sx, startY: sy,
                startCx: center.x, startCz: center.z,
                pointerId: e.pointerId
            };
            if (hit.id === 'cabinet') {
                if (typeof window._getRoomHostPose !== 'function') return;
                drag.startPose = window._getRoomHostPose();
            }
            if (_isWallFeatureId(hit.id)) {
                drag.featStart = _featurePose(hit.id);
                drag.contents = _nicheContents(hit.id);
            }
            window._roomPlanDrag = drag;
            svg.setPointerCapture(e.pointerId);
            document.body.classList.add('room-plan-dragging');
            _queueRoomPlanRender();
        });

        svg.addEventListener('pointermove', function(e) {
            const d = window._roomPlanDrag;
            if (!d || d.pointerId !== e.pointerId) return;
            const tf = window._roomPlanTransform;
            if (!tf) return;
            const rect = svg.getBoundingClientRect();
            const sx = e.clientX - rect.left;
            const sy = e.clientY - rect.top;
            if (d.handle) {
                const wp = _s2w(sx, sy, tf);
                window._resizeRoomWallFeature(d.id, d.handle, wp.x, wp.z, _getBounds(), d.obstacles);
                window._roomPlanPending3D = true;
                _queueRoomPlanRender();
                return;
            }
            const dx = (sx - d.startX) / tf.scale;
            const dz = (sy - d.startY) / tf.scale;
            _applyFurnitureMove(d.id, d.startCx + dx, d.startCz + dz);
            if (d.contents) _carryNicheContents(d.contents, d.featStart, _featurePose(d.id));
            _queueRoomPlanRender();
        });

        function endDrag(e) {
            const d = window._roomPlanDrag;
            if (!d) return;
            if (e && d.pointerId !== e.pointerId) return;
            const wasDoor = _isRoomDoorId(d.id) || _isRoomWindowId(d.id) || _isWallFeatureId(d.id)
                || (d.id === 'cabinet' && typeof window._autoClosuresActive === 'function' && window._autoClosuresActive());
            if (_isWallFeatureId(d.id)) window._isDirty = true;
            window._roomPlanDrag = null;
            document.body.classList.remove('room-plan-dragging');
            if (wasDoor && window._roomPlanPending3D && typeof window._syncRoomPlanTo3D === 'function') {
                window._syncRoomPlanTo3D();
            }
            _queueRoomPlanRender();
        }

        svg.addEventListener('pointerup', endDrag);
        svg.addEventListener('pointercancel', endDrag);

        svg.addEventListener('wheel', _applyRoomPlanWheel, { passive: false });
        layer.addEventListener('wheel', _applyRoomPlanWheel, { passive: false });

        window.addEventListener('resize', function() {
            if (state.viewMode === 'room-plan' && window._roomPlanSubview === '2d') {
                window._renderRoomPlan2D();
            }
        });

        const customModal = document.getElementById('custom-room-item-modal');
        if (customModal) {
            customModal.addEventListener('click', function(e) {
                if (e.target === customModal) window._closeCustomRoomItemModal();
            });
        }
        const addBtn = document.getElementById('room-btn-add-menu');
        const addMenu = document.getElementById('room-add-menu');
        const setAddMenu = function(open) {
            if (!addBtn || !addMenu) return;
            addMenu.classList.toggle('open', open);
            addBtn.classList.toggle('active', open);
            addBtn.setAttribute('aria-expanded', open ? 'true' : 'false');
        };
        if (addBtn && addMenu) {
            const addActions = {
                custom: function() { window._openCustomRoomItemModal(); },
                project: function() { window._openRoomProjectCabinetPicker(); },
                door: function() { window._addRoomDoor(); },
                window: function() { window._addRoomWindow(); },
                pillar: function() { window._addRoomWallFeature('pillar'); },
                niche: function() { window._addRoomWallFeature('niche'); }
            };
            addBtn.addEventListener('click', function(e) {
                e.stopPropagation();
                setAddMenu(!addMenu.classList.contains('open'));
            });
            addMenu.addEventListener('click', function(e) {
                const item = e.target.closest('[data-room-add]');
                if (!item) return;
                setAddMenu(false);
                const run = addActions[item.getAttribute('data-room-add')];
                if (run) run();
            });
            document.addEventListener('pointerdown', function(e) {
                if (addMenu.classList.contains('open') && !e.target.closest('.room-add-menu-wrap')) setAddMenu(false);
            }, true);
        }

        document.addEventListener('keydown', function(e) {
            if (e.key !== 'Escape') return;
            setAddMenu(false);
            window._closeCustomRoomItemModal();
            if (typeof window._closeRoomProjectCabinetPicker === 'function') {
                window._closeRoomProjectCabinetPicker();
            }
        });
    }

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', _bindRoomPlanEvents);
    } else {
        _bindRoomPlanEvents();
    }
})();
