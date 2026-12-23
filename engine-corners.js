
// ==========================================
// SLIDING WARDROBE 3D RENDERER
// ==========================================
function buildSlidingDoorCabinet(targetGroup) {
    const dest = targetGroup || cabinetGroup;
    const wing = state.wings.center;
    if (!wing || !wing.slidingDoor || !wing.slidingDoor.enabled) return;

    const sd = wing.slidingDoor;
    const isBP = state.viewMode === 'blueprint';

    const totalW = wing.width;
    const totalH = wing.globalHeight;
    const bodyD = wing.depth;           // full cabinet depth (e.g. 60cm)
    const shelfD = 42;                  // fixed interior shelf depth (cm)
    const doorZoneD = 10;               // door track zone depth from front face (cm)
    const partitionSetback = 5;         // gap between cabinet front face and partition front face (cm)
    const partitionD = bodyD - partitionSetback; // partition depth: front face always 5cm behind cabinet front
    const plinthH = wing.plinthHeight || 7; // 7cm for sliding wardrobes
    const profileT = 1.7; // aluminum profile thickness in cm — same as board thickness
    const sideProfileD = 1.7; // side profile depth (front-to-back) — slim aluminum extrusion
    const doorT = 2.0;    // door panel thickness in cm
    const trackGap = 2.0; // gap between front and back door tracks (center-to-center offset)
    const numDoors = sd.numDoors || 2;
    const t = wing.thickness || 1.7;    // board thickness

    // ---- Load brushed texture maps once and cache ----
    // _brushedTexRepeat controls how many times the texture tiles (default 4 = natural pattern size)
    if (window._brushedTexRepeat === undefined) window._brushedTexRepeat = 4;
    if (!window._silverTexMap) {
        const tl = new THREE.TextureLoader();
        window._silverTexMap = tl.load('images/silver.jpg', t => {
            t.wrapS = t.wrapT = THREE.RepeatWrapping;
            t.encoding = THREE.sRGBEncoding;
            t.repeat.set(window._brushedTexRepeat, window._brushedTexRepeat);
            if (typeof buildCabinet === 'function') buildCabinet();
        });
    } else {
        window._silverTexMap.repeat.set(window._brushedTexRepeat, window._brushedTexRepeat);
        window._silverTexMap.needsUpdate = true;
    }
    // ---- Profile color material ----
    // brushed: true   → silver brush texture tinted by `color`, soft studio reflections, small emissive lift
    // reflect: true   → solid color WITH envMap reflection (only black)
    // reflect: false  → solid color, NO envMap (white, cream)
    const _profileSlider = (window._hdrIntensity && window._hdrIntensity.profile != null)
        ? window._hdrIntensity.profile : 2.05;
    const profileColorMap = {
        nickel:    { color: 0xffffff, metalness: 0.3,  roughness: 0.42, brushed: true, emissive: 0xffffff, emissiveMul: 0.035 },
        black:     { color: 0x1a1a1a, metalness: 0.85, roughness: 0.3,  brushed: false,    reflect: true  },
        white:     { color: 0xf0f0f0, metalness: 0.2,  roughness: 0.6,  brushed: false,    reflect: false },
        cream:     { color: 0xf0e8d0, metalness: 0.2,  roughness: 0.6,  brushed: false,    reflect: false },
        // Same gold as the gold handles (RIDING_COLORS.gold / halfmoon_gold)
        gold_matte:{ color: 0xffdb72, metalness: 0.3,  roughness: 0.42, brushed: true, emissive: 0xdcb860, emissiveMul: 0.15 }
    };
    const pc = profileColorMap[sd.profileColor] || profileColorMap.nickel;
    let profileMat;
    if (isBP) {
        profileMat = new THREE.MeshBasicMaterial({ color: 0x888888 });
    } else {
        if (pc.brushed) {
            // Mostly diffuse so front/side faces read the key light; a little emissive lift only.
            const emissiveBrightness = Math.max(0, _profileSlider - 0.3);
            profileMat = new THREE.MeshStandardMaterial({
                color: pc.color,
                metalness: pc.metalness,
                roughness: pc.roughness,
                map: window._silverTexMap,
                envMap: window._studioEnvMap || null,
                envMapIntensity: 0.8,
                emissive: new THREE.Color(pc.emissive),
                emissiveIntensity: emissiveBrightness * pc.emissiveMul
            });
        } else if (pc.reflect) {
            // Reflective solid (black): envMap with slider intensity
            profileMat = new THREE.MeshStandardMaterial({
                color: pc.color,
                metalness: pc.metalness,
                roughness: pc.roughness,
                envMapIntensity: _profileSlider
            });
            // Profiles stay on sharp equirect; for real HDR prefer PMREM to avoid blocky burn
            const sharpMap = window._hdrIsRadiance
                ? ((typeof window._hdrReflectionMap === 'function') ? window._hdrReflectionMap() : (window._hdrEnvMap || window._hdrEnvMapSharp))
                : (window._hdrEnvMapSharp || window._hdrEnvMap);
            if (sharpMap) { profileMat.envMap = sharpMap; profileMat.needsUpdate = true; }
        } else {
            // Non-reflective solid (white, cream): no envMap
            profileMat = new THREE.MeshStandardMaterial({
                color: pc.color,
                metalness: pc.metalness,
                roughness: pc.roughness,
                envMapIntensity: 0
            });
        }
    }

    // ---- Door panel material — per-door using doorPanels[] array ----
    // Helper: create material for a given panel type and door index
    const _makeDoorMat = (panelType, doorIdx) => {
        if (isBP) return new THREE.MeshBasicMaterial({ color: 0xdddddd });
        if (panelType === 'glass') {
            const intensity = (window._hdrIntensity && window._hdrIntensity.glass != null) ? window._hdrIntensity.glass : 0.56;
            if (typeof window._createHdrMirrorMaterial === 'function') {
                return window._createHdrMirrorMaterial({
                    intensity: intensity, kind: 'glass',
                    tint: new THREE.Color(0xc8e6ff), opacity: 0.35,
                    transparent: true, side: THREE.DoubleSide
                });
            }
            const mat = new THREE.MeshStandardMaterial({
                color: 0x88ccee, transparent: true, opacity: 0.35,
                metalness: 0.2, roughness: 0.0, side: THREE.DoubleSide,
                envMapIntensity: intensity
            });
            const glassMap = (typeof window._hdrReflectionMap === 'function')
                ? window._hdrReflectionMap()
                : (window._hdrEnvMapSharp || window._hdrEnvMap);
            if (glassMap) { mat.envMap = glassMap; mat.needsUpdate = true; }
            return mat;
        } else if (panelType === 'mirror') {
            const intensity = (window._hdrIntensity && window._hdrIntensity.mirror != null) ? window._hdrIntensity.mirror : 1.16;
            if (typeof window._createHdrMirrorMaterial === 'function') {
                return window._createHdrMirrorMaterial({ intensity: intensity, kind: 'mirror' });
            }
            const mat = new THREE.MeshStandardMaterial({
                color: 0xffffff, metalness: 1.0, roughness: 0.0,
                envMapIntensity: intensity
            });
            const mirrorMap = (typeof window._hdrReflectionMap === 'function')
                ? window._hdrReflectionMap()
                : (window._hdrEnvMapSharp || window._hdrEnvMap);
            if (mirrorMap) { mat.envMap = mirrorMap; mat.needsUpdate = true; }
            return mat;
        } else if (panelType === 'mirror_dark') {
            // Brown mirror (מראה חומה)
            const darkIntensity = (window._hdrIntensity && window._hdrIntensity.mirror != null)
                ? window._hdrIntensity.mirror * 0.95
                : 1.05;
            if (typeof window._createHdrMirrorMaterial === 'function') {
                return window._createHdrMirrorMaterial({
                    intensity: darkIntensity, kind: 'mirror_dark',
                    tint: new THREE.Color(0x948372)
                });
            }
            const mat = new THREE.MeshStandardMaterial({
                color: 0x948372, metalness: 1.0, roughness: 0.02,
                envMapIntensity: darkIntensity
            });
            const mirrorMap = (typeof window._hdrReflectionMap === 'function')
                ? window._hdrReflectionMap()
                : (window._hdrEnvMapSharp || window._hdrEnvMap);
            if (mirrorMap) { mat.envMap = mirrorMap; mat.needsUpdate = true; }
            return mat;
        } else {
            // solid — use per-door color if set, otherwise body material
            const doorColorKey = (sd.doorColors && sd.doorColors[doorIdx]) ? sd.doorColors[doorIdx] : wing.materialBody;
            return materials[doorColorKey] || materials['white_matte'];
        }
    };
    // Ensure doorPanels array is populated
    if (!sd.doorPanels || sd.doorPanels.length < numDoors) {
        if (!sd.doorPanels) sd.doorPanels = [];
        while (sd.doorPanels.length < numDoors) sd.doorPanels.push(sd.doorPanelType || 'solid');
    }

    // ---- Shelf edge (קנט) material — aluminum in profile color ----
    const kantMat = profileMat;

    // ---- Group for the entire sliding door system ----
    // Frame (rails + side profiles) is always visible.
    // Door panels + door frames are hidden when state.hasDoors === false.
    const frameGroup = new THREE.Group();
    const doorsGroup = new THREE.Group();
    dest.add(frameGroup);
    if (state.hasDoors !== false) {
        dest.add(doorsGroup);
        if (typeof _registerDoorMesh === 'function') _registerDoorMesh(doorsGroup);
    }

    // Helper: add a box mesh to a target group.
    // No castShadow: rails/frames sit centimetres in front of the panels and would stripe them with shadow bands.
    const addBoxTo = (group, w, h, d, x, y, z, mat) => {
        const geo = (typeof window._beveledBoxGeometry === 'function')
            ? window._beveledBoxGeometry(w, h, d) : new THREE.BoxGeometry(w, h, d);
        const mesh = new THREE.Mesh(geo, mat);
        mesh.position.set(x, y, z);
        mesh.receiveShadow = true;
        group.add(mesh);
        return mesh;
    };

    // ---- Z layout (bodyD=60cm, centered at z=0) ----
    // Cabinet body (from _buildWingGeometry): full bodyD depth, centered at z=0
    //   Back face: -bodyD/2 = -30,  Front face: +bodyD/2 = +30
    // Door zone: 10cm at the front (z = +20 to +30)
    //   Front door center: z = +29 (front face at +30)
    //   Back door center:  z = +25 (back face at +24, gap to z=+20 = 4cm)
    // Aluminum profiles: 4cm deep, flush with front face (z = +26 to +30)
    // Kant strips: at front face of shelves. Shelves are bodyD deep but kant sits
    //   at partitionFrontZ = bodyD/2 - doorZoneD = +20 (front of partition/shelf zone)
    const frameFrontZ   = bodyD / 2;                           // cabinet front face (+30)
    const partFrontZ    = frameFrontZ - doorZoneD;             // partition/shelf front face (+20)
    // Aluminum profiles sit IN FRONT of the cabinet body (back face at frameFrontZ).
    // This avoids Z-fighting with the body front face.
    const aluminumSideZ = frameFrontZ + sideProfileD / 2;     // center of aluminum profiles, in front of body

    // ---- Body material ----
    const bodyMat = isBP
        ? new THREE.MeshBasicMaterial({ color: 0xdddddd })
        : (materials[wing.materialBody] || materials['white_matte']);

    // ---- ALUMINUM PROFILES — at front face ----
    // Plinth aluminum rail
    addBoxTo(frameGroup, totalW, plinthH, sideProfileD, 0, plinthH / 2, aluminumSideZ, profileMat);
    // Top cladding aluminum
    addBoxTo(frameGroup, totalW, plinthH, sideProfileD, 0, totalH - plinthH / 2, aluminumSideZ, profileMat);
    // Left side profile
    addBoxTo(frameGroup, profileT, totalH, sideProfileD, -totalW / 2 + profileT / 2, totalH / 2, aluminumSideZ, profileMat);
    // Right side profile
    addBoxTo(frameGroup, profileT, totalH, sideProfileD, totalW / 2 - profileT / 2, totalH / 2, aluminumSideZ, profileMat);

    // ---- FULL-WIDTH BOTTOM & TOP BOARDS — cover gaps at partition boundaries ----
    // The internal column partitions are set back 6cm from the front face.
    // The per-column plinth top and ceiling boards from _buildWingGeometry span full bodyD,
    // but at partition boundaries there's a visible gap. Add full-width overlay boards
    // spanning the full inner width and full bodyD to cover these gaps.
    const innerW = totalW - t * 2; // inner width between side walls
    // Bottom board: top edge flush with top of aluminum plinth rail (y=plinthH)
    // Board spans y=plinthH-t .. y=plinthH, center at y=plinthH-t/2
    addBoxTo(frameGroup, innerW, t, bodyD, 0, plinthH - t / 2, 0, bodyMat).userData.cncRole = 'BOTTOM'; // CNC export part name
    // Top board: sits at ceiling level, full width, full depth
    // Offset -0.05 in Y to sit just below the per-column ceiling boards (avoid Z-fighting)
    addBoxTo(frameGroup, innerW, t, bodyD, 0, totalH - t / 2 - 0.05, 0, bodyMat).userData.cncRole = 'TOP'; // CNC export part name

    // ---- SLIDING DOORS ----
    // Front door: center at z = +29 (front face flush with cabinet front)
    // Back door:  center at z = +25 (back face at +24, 4cm gap to partition front at +20)
    const doorAreaW = totalW - profileT * 2;
    const doorAreaH = totalH - plinthH;
    const doorW = doorAreaW / numDoors;
    const doorH = doorAreaH;

    const trackFrontZ = frameFrontZ - doorT / 2;                    // front door center (+29)
    const trackBackZ  = frameFrontZ - doorT - trackGap - doorT / 2; // back door center (+25)

    const fT = profileT;
    for (let i = 0; i < numDoors; i++) {
        const isBackTrack = (i % 2 === 0);
        const dz = isBackTrack ? trackBackZ : trackFrontZ;
        const dx = -totalW / 2 + profileT + doorW * i + doorW / 2;
        const dy = plinthH + doorH / 2;

        // Per-door panel material
        const panelType = sd.doorPanels[i] || sd.doorPanelType || 'solid';
        const thisDoorMat = _makeDoorMat(panelType, i);

        const panelW = doorW - fT * 2 - 0.4;
        const panelH = doorH - fT * 2 - 0.4;
        if (!isBP && panelType === 'glass') {
            const litBoxes = window._ledLitBoxesByWing && window._ledLitBoxesByWing.center;
            const doorTint = (sd.doorGlassTints && sd.doorGlassTints[i]) || null;
            _applyGlassTint(thisDoorMat, wing, _ledLitUV(litBoxes, dx - panelW / 2, dx + panelW / 2, dy - panelH / 2, dy + panelH / 2), doorTint);
        }
        const panelMesh = addBoxTo(doorsGroup, panelW, panelH, doorT, dx, dy, dz, thisDoorMat);
        if ((panelType === 'mirror' || panelType === 'mirror_dark') && typeof window._registerRoomMirrorMesh === 'function') {
            window._registerRoomMirrorMesh(panelMesh);
        }
        if (!isBP && (panelType === 'mirror' || panelType === 'mirror_dark')
            && typeof window._showCaptureMirrorLabels === 'function' && window._showCaptureMirrorLabels()
            && typeof window._mirrorIconSprite === 'function' && panelW >= 18 && panelH >= 16) {
            const icon = window._mirrorIconSprite(panelType === 'mirror_dark' ? 'dark' : 'door');
            const s = Math.min(1, (panelW - 4) / 28, (panelH - 4) / 23);
            icon.scale.multiplyScalar(s);
            const iconH = 22.75 * s;
            // Below the sliding-door number badge stamped at 55% of the door height
            icon.position.set(dx, dy - doorH * 0.12, dz + doorT / 2 + 3);
            if (icon.position.y - iconH / 2 < plinthH) icon.position.y = dy;
            doorsGroup.add(icon);
        }

        const frameDz = dz + doorT / 2 + 0.15;
        addBoxTo(doorsGroup, doorW, fT, fT, dx, plinthH + doorH - fT / 2, frameDz, profileMat); // top
        addBoxTo(doorsGroup, doorW, fT, fT, dx, plinthH + fT / 2, frameDz, profileMat);          // bottom
        addBoxTo(doorsGroup, fT, doorH, fT, dx - doorW / 2 + fT / 2, dy, frameDz, profileMat);  // left
        addBoxTo(doorsGroup, fT, doorH, fT, dx + doorW / 2 - fT / 2, dy, frameDz, profileMat);  // right
    }

    // ---- SHELF ALUMINUM EDGE (קנט) — 3cm strip at front face of shelves ----
    // Shelves are set back 10cm from cabinet front face (door zone = 10cm).
    // Kant sits at the front face of the shelves: frameFrontZ - 10 = +20 (for bodyD=60)
    const kantH = 3;
    const kantT = 0.6;
    const kantFrontZ = frameFrontZ - 10; // front face of shelves (10cm setback)
    const kantZ = kantFrontZ + 0.15;     // slightly in front to avoid Z-fighting
    let colStartX = -totalW / 2 + t;
    wing.columns.forEach(col => {
        const colCenterX = colStartX + col.width / 2;
        const colKantW = col.width;
        if (col.shelvesY) {
            col.shelvesY.forEach(shelfY => {
                const kantCenterY = shelfY + t - kantH / 2;
                addBoxTo(frameGroup, colKantW, kantH, kantT,
                    colCenterX, kantCenterY, kantZ, kantMat);
            });
        }
        colStartX += col.width + t;
    });
    // ---- Blueprint dimension data ----
    if (isBP) {
        state.bpData.push({
            type: 'sliding',
            totalW, totalH, bodyD, plinthH, numDoors, doorW,
            profileColor: sd.profileColor, doorPanelType: sd.doorPanelType
        });
    }
}

const CU_RIDING_HANDLE_LEN = 30;

function _cuGetHandleStyle() {
    if (state.cabinetModel === 'ab2') return 'touch';
    const s = state.handleStyle || 'pipe';
    return (s === 'touch' || s === 'riding' || s === 'pipe' || s === 'none') ? s : 'pipe';
}

function _cuGetCornerDeskHandleStyle(cu) {
    if (state.cabinetModel === 'ab2') return 'touch';
    const s = (cu && cu.deskHandleStyle) || state.handleStyle || 'pipe';
    return (s === 'touch' || s === 'riding' || s === 'pipe' || s === 'none') ? s : 'pipe';
}

function _cuAddDrawerHandle(dMesh, drawerDepth, drawerFaceH, sign, t, styleOverride) {
    const style = styleOverride || _cuGetHandleStyle();
    if (style === 'touch' || style === 'none') return;
    const panelH = drawerFaceH - 0.5;
    if (style === 'riding') {
        const barLen = Math.min(CU_RIDING_HANDLE_LEN, Math.max(8, drawerDepth - 3));
        const barH = 0.75;
        const barD = 0.9;
        const mat = typeof _ridingHandleMat === 'function'
            ? _ridingHandleMat()
            : new THREE.MeshStandardMaterial({ color: 0x1a1a1a, metalness: 0.35, roughness: 0.45 });
        // X-facing drawer front: horizontal lip on top edge, protruding toward opening
        const bar = new THREE.Mesh(new THREE.BoxGeometry(barD, barH, barLen), mat);
        bar.position.set(sign * (-t / 2 - barD / 2), panelH / 2 - barH / 2 - 0.15, 0);
        dMesh.add(bar);
        return;
    }
    const barLen = Math.min(drawerDepth * 0.55, 18);
    const barR = 0.35;
    const postH = 1.2;
    const handleMat = new THREE.MeshStandardMaterial({ color: 0xb0b0b0, metalness: 0.85, roughness: 0.15, envMap: window._studioEnvMap });
    const hOffX = sign * (-t / 2 - postH - barR * 0.5);
    const bar = new THREE.Mesh(
        new THREE.CylinderGeometry(barR, barR, barLen, 12).rotateX(Math.PI / 2),
        handleMat
    );
    bar.position.set(hOffX, 0, 0);
    dMesh.add(bar);
    [-barLen / 2, barLen / 2].forEach(pz => {
        const post = new THREE.Mesh(
            new THREE.CylinderGeometry(barR, barR, postH, 10).rotateZ(Math.PI / 2),
            handleMat
        );
        post.position.set(sign * (-t / 2 - postH / 2), 0, pz);
        dMesh.add(post);
    });
}

function buildCornerUnit() {
    const cu = state.corner;
    if (!cu || cu.side === 'none') return;
    // Standalone corner-unit cabinet: the unit is the whole cabinet, centered on its own origin
    const standalone = state.presetId === 'corner-unit';

    const isBP = state.viewMode === 'blueprint';
    const t = state.thickness;
    const bodyD = state.depth;
    const mainW = state.width;

    // Corner unit — INSIDE the cabinet's X range, protruding FORWARD from the front face.
    //
    // World-space layout (right side):
    //   X: from (mainW/2 - cuD)  to  mainW/2          — inside cabinet, cuD = bodyD
    //   Z: from bodyD/2          to  bodyD/2 + cuW     — protrudes forward
    //   Y: from 0                to  cuH
    //
    // Walls:
    //   - Back wall (far Z):  at Z = bodyD/2 + cuW  (outer end, far from main cabinet front)
    //   - Side wall (far X):  at X = mainW/2         (cabinet side wall)
    //   - No wall at Z = bodyD/2  (opening, flush with main cabinet front face)
    //   - No wall at X = mainW/2 - cuD  (open toward main cabinet interior)
    //
    // For left side: mirror in X (sign = -1)

    const cuW = cu.width || 60;    // protrusion depth in Z (forward from front face)
    const cuH = cu.height || 90;   // height
    const cuD = cu.depth || bodyD; // width in X (default = main cabinet depth)
    const plinthH = state.plinthHeight;
    const sign = (cu.side === 'right') ? 1 : -1;
    const _hasCornerDeskDrawers = Math.min(cu.deskDrawerCount || 0, 3) > 0;
    // Merged with a host shelf / כוורת bottom: same board thickness → reads as one continuous board
    const _mergedBoardT = (cu.type === 'desk' && cu.mergeShelf && cu.mergeShelf.boardT) || 0;
    const deskT = _mergedBoardT || ((typeof window._deskSurfaceThickness === 'function')
        ? window._deskSurfaceThickness(_hasCornerDeskDrawers, t)
        : (_hasCornerDeskDrawers ? t : 2.8));

    // Group center in world space:
    // X center: sign * (mainW/2 - cuD/2)  — inside cabinet
    // Z center: bodyD/2 + cuW/2           — protrudes forward
    const cuCenterX = standalone ? 0 : sign * (mainW / 2 - cuD / 2);
    const cuCenterZ = standalone ? 0 : bodyD / 2 + cuW / 2;

    const cuGroup = new THREE.Group();
    cuGroup.userData.cncNoFront = true; // CNC export: local +Z is not the front edge of these boards
    cuGroup.position.set(cuCenterX, 0, cuCenterZ);
    // Standalone: turn the open (drawer / seat) side to face the front (+Z)
    if (standalone) cuGroup.rotation.y = sign * Math.PI / 2;

    // Local space (group centered at cuCenterX, cuCenterZ):
    //   X: [-cuD/2 .. +cuD/2]
    //     sign>0: +cuD/2 = side wall (at mainW/2), -cuD/2 = inner open side
    //   Z: [-cuW/2 .. +cuW/2]
    //     -cuW/2 = opening (at bodyD/2, flush with main cabinet front)
    //     +cuW/2 = back wall (far forward)

    const matBody = materials[state.materialBody] || materials['white_matte'];
    const matInternal = materials[state.materialInternal] || materials['white_matte'];
    const matExternal = materials[state.materialExternal] || materials['white_matte'];
    const edgeM = new THREE.LineBasicMaterial({ color: 0x000000, transparent: true, opacity: 0.15 });

    // Blueprint mode: draw a simple front-view rectangle outline for the corner unit
    if (isBP) {
        const bpMat = new THREE.MeshBasicMaterial({ color: 0xffffff, polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 1 });
        const bpEdge = new THREE.LineBasicMaterial({ color: 0x000000 });
        // Front-view rectangle: width=cuD, height=cuH, centered at (cuCenterX, cuH/2)
        const faceW = standalone ? cuW : cuD;
        const geo = new THREE.PlaneGeometry(faceW, cuH);
        const mesh = new THREE.Mesh(geo, bpMat);
        mesh.position.set(cuCenterX, cuH / 2, 0);
        mesh.add(new THREE.LineSegments(new THREE.EdgesGeometry(geo), bpEdge));
        _buildGroup.add(mesh);
        // Add width + height dimension data
        state.bpData.push({ type: 'width', val: Math.round(faceW), x: cuCenterX, y: -20, halfW: faceW / 2 });
        state.bpData.push({ type: 'height', val: Math.round(cuH), x: cuCenterX + sign * (faceW / 2 + 15), y: cuH / 2, halfH: cuH / 2 });
        return;
    }

    const addBoard = (w, h, d, x, y, z, mat, partIdSuffix) => {
        let useMat = mat;
        if (!isBP && partIdSuffix && typeof window._getPartColorOverride === 'function') {
            const overrideKey = window._getPartColorOverride(_ppWingId, partIdSuffix);
            if (overrideKey && materials[overrideKey]) useMat = materials[overrideKey];
        }
        const geo = (typeof window._beveledBoxGeometry === 'function')
            ? window._beveledBoxGeometry(w, h, d) : new THREE.BoxGeometry(w, h, d);
        if (useMat && useMat.map && typeof window._applyWoodBoardUVs === 'function') {
            window._applyWoodBoardUVs(geo, w, h, d, x, y, z);
        }
        const mesh = new THREE.Mesh(geo, useMat.clone ? useMat.clone() : useMat);
        mesh.add(typeof window._boardEdgeLines === 'function'
            ? window._boardEdgeLines(geo, edgeM)
            : new THREE.LineSegments(new THREE.EdgesGeometry(geo), edgeM));
        mesh.position.set(x, y, z);
        cuGroup.add(mesh);
        if (!isBP && partIdSuffix && typeof window._scopedPartColorId === 'function') {
            mesh.userData.partId = window._scopedPartColorId(_ppWingId, partIdSuffix);
            if (window.partMeshes) window.partMeshes.push(mesh);
        }
        return mesh;
    };

    // Key local positions:
    const sideWallX  = sign * (cuD / 2 - t / 2);   // side wall (at cabinet side, far X)
    const backWallZ  = cuW / 2 - t / 2;             // back wall (far Z, outer end)
    const innerCtrX  = sign * (-t / 2);             // center of inner content in X
    const innerCtrZ  = t / 2;                       // center of inner content in Z (inset from opening)
    const innerW     = cuD - t;                     // inner width in X
    const innerD     = cuW - t;                     // inner depth in Z

    if (cu.type === 'desk') {
        // Standalone: body tab paints the desk; embedded: materialDesk = גוף, materialDeskDrawer = מגירות
        const matDesk = standalone ? matBody : (materials[state.materialDesk] || matBody);
        const matDeskDrawer = standalone
            ? matExternal
            : (materials[state.materialDeskDrawer || state.materialDesk || state.materialExternal] || matExternal || matDesk);
        const deskH = cu.height || 80;
        const fingerGap = 2.5;
        const innerGap = 0.4;
        // Surface: full width × full depth (28mm thick)
        const tongue = (cu.mergeShelf && cu.mergeShelf.tongue) || null;
        const deskSX = (tongue && tongue.sx) || 0;
        if (tongue && tongue.w > 0 && tongue.d > 0) {
            // Merged with a host shelf / כוורת bottom: ONE board — desk top plus a tongue into the
            // column (local −Z faces the host), so no seam line between them.
            const zb = -cuW / 2;
            const tcx = tongue.cx - deskSX;
            const tl = tcx - tongue.w / 2, tr = tcx + tongue.w / 2;
            const shp = new THREE.Shape();
            shp.moveTo(-cuD / 2, zb);
            shp.lineTo(tl, zb);
            shp.lineTo(tl, zb - tongue.d);
            shp.lineTo(tr, zb - tongue.d);
            shp.lineTo(tr, zb);
            shp.lineTo(cuD / 2, zb);
            shp.lineTo(cuD / 2, cuW / 2);
            shp.lineTo(-cuD / 2, cuW / 2);
            shp.closePath();
            const geo = new THREE.ExtrudeGeometry(shp, { depth: deskT, bevelEnabled: false });
            geo.rotateX(Math.PI / 2);              // shape y → +Z, extrusion → −Y (top at y = 0)
            const uv = geo.attributes.uv;
            for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) / 100, uv.getY(i) / 100);
            let useMat = matDesk;
            if (!isBP && typeof window._getPartColorOverride === 'function') {
                const ok = window._getPartColorOverride(_ppWingId, 'corner_desk_surface');
                if (ok && materials[ok]) useMat = materials[ok];
            }
            const mesh = new THREE.Mesh(geo, useMat.clone ? useMat.clone() : useMat);
            mesh.add(new THREE.LineSegments(new THREE.EdgesGeometry(geo), edgeM));
            mesh.position.set(deskSX, deskH, 0);
            cuGroup.add(mesh);
            if (!isBP && typeof window._scopedPartColorId === 'function') {
                mesh.userData.partId = window._scopedPartColorId(_ppWingId, 'corner_desk_surface');
                if (window.partMeshes) window.partMeshes.push(mesh);
            }
        } else {
            addBoard(cuD, deskT, cuW, 0, deskH - deskT / 2, 0, matDesk, 'corner_desk_surface');
        }
        // Back leg at far Z (outer end) — omitted when deskFloating
        if (!cu.deskFloating) {
            addBoard(cuD, deskH, t, deskSX, deskH / 2, backWallZ, matDesk, 'corner_desk_leg');
        }
        // Drawers under desk — desk-colored carcass shell + drawer boxes
        const numDeskDrawers = Math.min(cu.deskDrawerCount || 0, 3);
        // Standalone: 10cm קושרת under the surface along the wall side (the drawer carcass side covers it otherwise)
        if (standalone && numDeskDrawers === 0) {
            const railH = 10;
            const railLen = cu.deskFloating ? cuW : cuW - t;
            const railZ = cu.deskFloating ? 0 : -t / 2;
            addBoard(t, railH, railLen, sideWallX + deskSX, deskH - deskT - railH / 2, railZ, matDesk, 'corner_desk_rail');
        }
        if (numDeskDrawers > 0) {
            const drawerH = cu.deskDrawerHeight || 13;
            const gap = 0.4;
            // Multiple drawers sit side by side across the desk width — one row, one drawer height.
            const drawerZoneH = drawerH;
            const zoneTopY = deskH - deskT;
            const zoneBotY = zoneTopY - drawerZoneH;
            const zoneCenterY = (zoneTopY + zoneBotY) / 2;
            const drwRecess = 1.5;
            const openingX = sign * (-cuD / 2);
            const drwFrontX = openingX + sign * (t / 2 + drwRecess);
            const drwDeepX = sign * (cuD / 2 - t - 1);
            const drwInnerDepth = Math.max(Math.abs(drwDeepX - drwFrontX) - t, t);
            const drwInnerCenterX = drwFrontX + sign * (t + drwInnerDepth / 2);
            const handleStyle = _cuGetCornerDeskHandleStyle(cu);
            const useFingerGap = handleStyle === 'touch';
            const actualDrawerH = useFingerGap ? (drawerH - fingerGap) : drawerH;
            const carcassW = innerD;
            const zFront = innerCtrZ - innerD / 2 + t / 2;

            // Desk-colored carcass shell (box envelope)
            addBoard(cuD - t, t, carcassW, innerCtrX, zoneBotY + t / 2, innerCtrZ, matDesk);
            addBoard(t, drawerZoneH, carcassW, sideWallX, zoneCenterY, innerCtrZ, matDesk);
            addBoard(cuD - t, drawerZoneH, t, innerCtrX, zoneCenterY, zFront, matDesk);
            if (cu.deskFloating) {
                addBoard(cuD, drawerZoneH, t, 0, zoneCenterY, backWallZ, matDesk);
            }

            const _addFingerGap = (dY, drwW, dZ) => {
                const backPanel = new THREE.Mesh(
                    new THREE.BoxGeometry(Math.max(drwW - 2, 1), fingerGap, 0.5),
                    new THREE.MeshStandardMaterial({ color: 0x222222 })
                );
                backPanel.position.set(drwFrontX - sign * (t / 2 + 0.25), dY + drawerH / 2 - fingerGap / 2, dZ);
                cuGroup.add(backPanel);
            };

            const _addDrawerInCarcass = (dY, drwW, dZ) => {
                const actualDY = useFingerGap ? (dY - fingerGap / 2) : dY;
                const boxH = actualDrawerH;
                const boxBottomY = actualDY - boxH / 2;
                const dMesh = addBoard(t, boxH, drwW, drwFrontX, actualDY, dZ, matDeskDrawer, 'corner_desk_drawer_front');
                dMesh.userData.cncRole = 'DRAWER_FRONT'; // CNC export part name
                if (!isBP) {
                    _cuAddDrawerHandle(dMesh, drwW, drawerH, sign, t, handleStyle);
                    if (useFingerGap) _addFingerGap(dY, drwW, dZ);
                }
                // Inner drawer box — bottom + sides; back closes deep (X) face in desk tone
                [
                    addBoard(drwInnerDepth, t, drwW, drwInnerCenterX, boxBottomY + t / 2, dZ, matInternal),
                    addBoard(drwInnerDepth, boxH, t, drwInnerCenterX, actualDY, dZ - drwW / 2 + t / 2, matInternal),
                    addBoard(drwInnerDepth, boxH, t, drwInnerCenterX, actualDY, dZ + drwW / 2 - t / 2, matInternal),
                    addBoard(t, boxH, Math.max(drwW - t * 2, 1), drwDeepX, actualDY, dZ, matDesk)
                ].forEach(function(m) { m.userData.cncSkip = 'drawerBox'; }); // drawer boxes are not part of the CNC export
            };

            if (numDeskDrawers === 1) {
                const dY = zoneTopY - drawerH / 2;
                const drwW = innerD - t * 2;
                _addDrawerInCarcass(dY, drwW, innerCtrZ);
            } else {
                const drawerD = (innerD - gap * (numDeskDrawers + 1)) / numDeskDrawers;
                for (let i = 0; i < numDeskDrawers; i++) {
                    const dZ = -innerD / 2 + gap + drawerD / 2 + i * (drawerD + gap);
                    const dY = zoneTopY - drawerH / 2;
                    const drwW = drawerD - innerGap;
                    _addDrawerInCarcass(dY, drwW, dZ);
                }
            }
        }

        // Hit box — click desk to change drawer handle style
        if (window.deskHitBoxes) {
            const hitMat = new THREE.MeshBasicMaterial({ transparent: true, opacity: 0, depthWrite: false });
            const hitBox = new THREE.Mesh(new THREE.BoxGeometry(cuD, deskH, cuW), hitMat);
            hitBox.userData = { isCornerDesk: true };
            cuGroup.add(hitBox);
            window.deskHitBoxes.push(hitBox);
        }
    } else {
        // drawers (default)
        // Bottom board
        addBoard(cuD, t, cuW, 0, plinthH + t / 2, 0, matBody);
        // Top board
        addBoard(cuD, t, cuW, 0, cuH - t / 2, 0, matBody);
        // Side wall (at cabinet side, far X)
        addBoard(t, cuH, cuW, sideWallX, cuH / 2, 0, matBody);
        // Back wall (far Z, outer end)
        addBoard(cuD, cuH, t, 0, cuH / 2, backWallZ, matBody);

        // Plinth
        if (plinthH > 0) {
            addBoard(innerW, plinthH, innerD, innerCtrX, plinthH / 2, innerCtrZ, matBody);
        }

        // Drawers — fronts face the OPENING (-X direction, toward main cabinet interior)
        // The open side of the corner unit is at local X = -cuD/2 (inner side)
        // Drawer fronts are thin boards (t wide in X) spanning the full Z width (cuW)
        const numDrawers = cu.drawerCount || 4;
        const innerH = cuH - plinthH - t * 2;
        const drawerH = (innerH - 0.4 * (numDrawers - 1)) / numDrawers;
        // Drawer fronts at X = sign*(-cuD/2) — just outside the inner open side, facing -X (right side) or +X (left side)
        const fX = sign * (-cuD / 2 - t / 2 - 0.1);
        for (let i = 0; i < numDrawers; i++) {
            const dY = plinthH + t + drawerH / 2 + i * (drawerH + 0.4);
            const dMesh = addBoard(t, drawerH - 0.5, innerD, fX, dY, innerCtrZ, matExternal);
            dMesh.userData.cncRole = 'DRAWER_FRONT'; // CNC export part name
            if (!isBP) _cuAddDrawerHandle(dMesh, innerD, drawerH, sign, t);
        }
    }

    _buildGroup.add(cuGroup);
}

// ==========================================
// Full Corner Unit — 100×100 L-shape
// ==========================================
// World-space layout (right wing = side 'right'):
//   The full corner sits at the junction of the center cabinet and the right wing.
//   Center cabinet occupies X: [-mainW/2 .. mainW/2], Z: [-bodyD/2 .. bodyD/2]
//   Right wing occupies X: [mainW/2 .. mainW/2 + wingD], Z: [-wingW/2 .. wingW/2]  (after rotation)
//
//   Full corner box (right side):
//     X: [mainW/2 .. mainW/2 + fcSize]   (extends right, same direction as wing)
//     Z: [-bodyD/2 - fcSize .. -bodyD/2]  (extends backward, behind center cabinet front face)
//     Y: [0 .. colH]
//
//   Two open faces:
//     Z = -bodyD/2  (front face, flush with center cabinet front — open toward center)
//     X = mainW/2   (inner face, flush with center cabinet side — open toward center cabinet)
//
//   Two closed faces:
//     X = mainW/2 + fcSize  (outer face, toward wing)
//     Z = -bodyD/2 - fcSize (back face, toward wall)
//
// For left side: mirror in X (sign = -1)

function buildFullCornerUnit(side, wingData) {
    const isBP = state.viewMode === 'blueprint';
    const centerWing = state.wings.center;
    const mainW = centerWing ? centerWing.width : state.width;
    const bodyD = centerWing ? centerWing.depth : state.depth;
    const t = wingData.thickness || state.thickness;
    const plinthH = wingData.plinthHeight || state.plinthHeight;
    const colH = wingData.globalHeight || state.globalHeight;
    const fc = wingData.fullCorner || {
        size: 100, shelves: 1, shelvesY: [],
        compartments: [
            { content: 'cross_hanging', door: 'empty' },
            { content: 'cross_hanging', door: 'empty' }
        ]
    };
    const cw = fc.size || 100;  // corner size (both X and Z) — fixed 100
    const cd = cw;              // total depth of L (Z direction)
    // The L has two arms:
    //   Horizontal arm (runs in X, faces viewer from top):  depth = bodyD (center cabinet depth)
    //   Vertical arm   (runs in Z, adjacent to side wing):  depth = wingD (side wing depth)
    // Step position: X = -sign*wingD from outer edge, Z = bodyD from back
    const wingD = wingData.depth || 54;  // side wing depth → controls vertical arm depth
    const horizD = bodyD;               // horizontal arm depth = center cabinet depth
    // For walls:
    const backArmInnerX = wingD;        // vertical arm width = wingD (step in X from outer edge)
    const frontD = horizD;              // alias: horizontal arm depth (Z extent of horizontal arm)
    const backD = cd - frontD;          // remaining Z depth (vertical arm Z extent)

    // Ensure shelvesY is populated
    if (!fc.shelvesY || fc.shelvesY.length !== (fc.shelves || 0)) {
        if (typeof window._distributeFullCornerShelves === 'function') {
            window._distributeFullCornerShelves(wingData);
        }
    }

    // sign: right=+1, left=-1
    const sign = (side === 'right') ? 1 : -1;

    // ---- Position: origin at the BACK-OUTER corner of the L unit ----
    // The L unit's BACK face aligns with the back of the center cabinet (Z = -bodyD/2).
    // Shape extends in -sign*X (toward center) and +Z (toward viewer = forward).
    //
    // For right wing (sign=+1):
    //   Origin at world X = +mainW/2 + cw (far-right edge of L)
    //   Shape goes from X=0 to X=-cw (toward center cabinet)
    //   Shape goes from Z=0 to Z=+cd (toward viewer)
    //
    // For left wing (sign=-1):
    //   Origin at world X = -mainW/2 - cw (far-left edge of L)
    //   Shape goes from X=0 to X=+cw (toward center cabinet)
    //   Shape goes from Z=0 to Z=+cd (toward viewer)
    //
    // Z: back face of L at local Z=0 → world Z = -bodyD/2 (center cabinet back face)
    //    L extends from Z=-bodyD/2 to Z=-bodyD/2+cd (toward viewer)

    const originX = sign * (mainW / 2 + cw);  // far outer edge of L
    const originZ = -bodyD / 2;                // back face aligned with center cabinet back

    const fcGroup = new THREE.Group();
    fcGroup.userData.cncNoFront = true; // CNC export: local +Z is not the front edge of these boards
    fcGroup.position.set(originX, 0, originZ);
    fcGroup.userData.isFullCorner = true;
    fcGroup.userData.side = side;

    const matBody = materials[wingData.materialBody] || materials['white_matte'];
    const matInternal = materials[wingData.materialInternal] || materials['white_matte'];
    const edgeM = new THREE.LineBasicMaterial({ color: 0x000000, transparent: true, opacity: 0.15 });

    const addBoard = (w, h, d, x, y, z, mat) => {
        const geo = (typeof window._beveledBoxGeometry === 'function')
            ? window._beveledBoxGeometry(w, h, d) : new THREE.BoxGeometry(w, h, d);
        const useMat = mat || matBody;
        if (useMat && useMat.map && typeof window._applyWoodBoardUVs === 'function') {
            window._applyWoodBoardUVs(geo, w, h, d, x, y, z);
        }
        const mesh = new THREE.Mesh(geo, useMat.clone ? useMat.clone() : useMat);
        mesh.add(typeof window._boardEdgeLines === 'function'
            ? window._boardEdgeLines(geo, edgeM)
            : new THREE.LineSegments(new THREE.EdgesGeometry(geo), edgeM));
        mesh.position.set(x, y, z);
        fcGroup.add(mesh);
        return mesh;
    };

    if (isBP) {
        const bpMat = new THREE.MeshBasicMaterial({ color: 0xffffff, polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 1 });
        const bpEdge = new THREE.LineBasicMaterial({ color: 0x000000 });
        const geo = new THREE.PlaneGeometry(cw, colH);
        const mesh = new THREE.Mesh(geo, bpMat);
        mesh.position.set(originX - sign * cw / 2, colH / 2, 0);
        mesh.add(new THREE.LineSegments(new THREE.EdgesGeometry(geo), bpEdge));
        cabinetGroup.add(mesh);
        state.bpData.push({ type: 'width', val: Math.round(cw), x: originX - sign * cw / 2, y: -20, halfW: cw / 2 });
        return;
    }

    // ---- L-shaped board helper (ExtrudeGeometry, no seam) ----
    // Following reference corner-builder.js exactly:
    //   Shape defined in XY plane, rotateX(+PI/2) maps Y→Z (forward into room)
    //   Extrude depth goes in -Y (downward after rotation)
    //   translate(0, yTop, 0) so board top is at yTop, bottom at yTop - t
    //
    // L-shape geometry (viewed from above, Y→Z after rotateX(+PI/2)):
    //   Horizontal arm: full width cw, depth frontD (= bodyD = center cabinet depth)
    //   Vertical arm:   width wingD,   depth backD  (= cd - bodyD, adjacent to side wing)
    //   Step at Z=frontD (=bodyD), X=-sign*wingD from outer edge
    //
    //   Shape points (right side, sign=+1):
    //   (0,0) → (-cw,0) → (-cw,frontD) → (-wingD,frontD) → (-wingD,cd) → (0,cd) → (0,0)
    const makeLShape = (frontInset = 0, backInset = 0) => {
        // frontInset: how much to pull back from the front face (Z = frontD)
        // backInset: how much to pull back from the back face (Z = cd)
        const shape = new THREE.Shape();
        shape.moveTo(0, 0);
        shape.lineTo(-sign * cw, 0);
        shape.lineTo(-sign * cw, frontD - frontInset);
        shape.lineTo(-sign * wingD, frontD - frontInset);
        shape.lineTo(-sign * wingD, cd - backInset);
        shape.lineTo(0, cd - backInset);
        shape.lineTo(0, 0);
        return shape;
    };

    // ExtrudeGeometry cap UVs are in shape cm — crop from large sheet, never wrap mid-board
    const _fixLBoardUVs = (geo, mat) => {
        if (!mat || !mat.map || !geo.attributes.uv) return;
        const sheet = window._WOOD_SHEET_CM || 250;
        const uv = geo.attributes.uv;
        let minU = Infinity, maxU = -Infinity, minV = Infinity, maxV = -Infinity;
        for (let i = 0; i < uv.count; i++) {
            const u = uv.getX(i) / sheet, v = uv.getY(i) / sheet;
            uv.setXY(i, u, v);
            if (u < minU) minU = u; if (u > maxU) maxU = u;
            if (v < minV) minV = v; if (v > maxV) maxV = v;
        }
        let spanU = Math.max(1e-6, maxU - minU);
        let spanV = Math.max(1e-6, maxV - minV);
        let scale = 1;
        if (spanU > 1 || spanV > 1) scale = 1 / Math.max(spanU, spanV);
        const r0 = (typeof window._boardUvRand === 'function') ? window._boardUvRand(minU, maxU, minV, maxV, spanU, spanV) : 0.2;
        const r1 = (typeof window._boardUvRand === 'function') ? window._boardUvRand(maxU, minV, spanU, spanV, 7, 9) : 0.35;
        const ou = (1 - spanU * scale) * r0;
        const ov = (1 - spanV * scale) * r1;
        for (let i = 0; i < uv.count; i++) {
            uv.setXY(i, (uv.getX(i) - minU) * scale + ou, (uv.getY(i) - minV) * scale + ov);
        }
        uv.needsUpdate = true;
    };

    // addLBoard: yTop = world Y of the board's top face; thick = board thickness (default t)
    const addLBoard = (yTop, mat, frontInset = 0, backInset = 0, thick = t) => {
        const useMat = (mat || matBody).clone ? (mat || matBody).clone() : (mat || matBody);
        const geo = new THREE.ExtrudeGeometry(makeLShape(frontInset, backInset), { depth: thick, bevelEnabled: false });
        // rotateX(+PI/2): shape XY → XZ plane, extrude goes in -Y direction
        geo.rotateX(Math.PI / 2);
        // After rotation: board occupies Y from yTop down to yTop-thick
        geo.translate(0, yTop, 0);
        _fixLBoardUVs(geo, useMat);
        const mesh = new THREE.Mesh(geo, useMat);
        mesh.add(new THREE.LineSegments(new THREE.EdgesGeometry(geo), edgeM));
        fcGroup.add(mesh);
        return mesh;
    };

    // ---- Structural boards ----
    // Bottom board: top face at plinthH + t
    addLBoard(plinthH + t, matBody);
    // Top board: top face at colH
    addLBoard(colH, matBody);

    const innerH = colH - plinthH;
    const wallMidY = plinthH + t + (innerH - 2 * t) / 2;

    // Walls — L extends in -sign*X and +Z directions from origin (back face at Z=0):
    //   Horizontal arm: X from 0 to -sign*cw,       Z from 0       to +frontD (= bodyD)
    //   Vertical arm:   X from 0 to -sign*wingD,    Z from +frontD to +cd
    //   backArmInnerX = wingD  (vertical arm width = side wing depth)
    //
    // Back wall   (Z = t/2):                spans full width (X: 0 to -sign*cw)
    addBoard(cw,              innerH - 2 * t, t,       -sign * cw / 2,                    wallMidY, t / 2,              matBody);
    // Inner wall  (X = -sign*t/2):          spans FULL depth (Z: 0 to +cd)
    addBoard(t,               innerH - 2 * t, cd,      -sign * t / 2,                     wallMidY, cd / 2,             matBody);
    // Outer wall  (X = -sign*(cw-t/2)):     spans horizontal arm depth only (Z: 0 to +frontD)
    addBoard(t,               innerH - 2 * t, frontD,  -sign * (cw - t / 2),              wallMidY, frontD / 2,         matBody);
    // Front wall  (Z = cd - t/2):           spans vertical arm width (X: 0 to -sign*wingD)
    addBoard(backArmInnerX,   innerH - 2 * t, t,       -sign * backArmInnerX / 2,         wallMidY, cd - t / 2,         matBody);

    // Plinth (L-shaped, top face at plinthH)
    if (plinthH > 0) {
        const plinthMat = matBody.clone ? matBody.clone() : matBody;
        const plinthGeo = new THREE.ExtrudeGeometry(makeLShape(), { depth: plinthH, bevelEnabled: false });
        plinthGeo.rotateX(Math.PI / 2);
        plinthGeo.translate(0, plinthH, 0);
        _fixLBoardUVs(plinthGeo, plinthMat);
        const plinthMesh = new THREE.Mesh(plinthGeo, plinthMat);
        plinthMesh.add(new THREE.LineSegments(new THREE.EdgesGeometry(plinthGeo), edgeM));
        fcGroup.add(plinthMesh);
    }

    // ---- Shelves: seamless L-shaped boards ----
    // Shelves are inset by t on front and back so their edges don't poke through the doors
    // fc.shelvesY stores center Y of each shelf; addLBoard expects top face = sy + t/2
    const shelvesY = fc.shelvesY || [];
    shelvesY.forEach(sy => addLBoard(sy + t / 2, matInternal, t, t));

    // ---- Split board (קושרת) — two adjacent L-boards of thickness t, still occupying splitY-t .. splitY+t ----
    // addLBoard(yTop, mat, 0, 0, thick): board occupies yTop-thick .. yTop
    if (fc.splitY) {
        addLBoard(fc.splitY, matBody, 0, 0, t);       // lower: splitY-t .. splitY
        addLBoard(fc.splitY + t, matBody, 0, 0, t);   // upper: splitY .. splitY+t
        const seamH = window.SPLIT_JOINT_SEAM_H || 0.34;
        const seamMat = window.splitJointSeamMat || new THREE.MeshBasicMaterial({ color: 0x1c1712 });
        addLBoard(fc.splitY + seamH / 2, seamMat, 0, 0, seamH);
    }

    // ---- Compartment content ----
    const comps = fc.compartments || [];
    // Build allY: compartment Y boundaries.
    // When a split board (קושרת) exists at fc.splitY, we insert the split board boundaries
    // so that door spans are automatically broken at the split board.
    // The split board occupies Y from (fc.splitY - 2t) to fc.splitY.
    // We insert fc.splitY - 2t (bottom) and fc.splitY (top) as extra boundaries.
    // We also build a compIndexMap: for each allY row index, the corresponding fc.compartments index.
    let allY = [plinthH + t, ...shelvesY, colH - t];
    // compIndexMap[r] = index into fc.compartments for allY row r
    // Without split: compIndexMap[r] = r
    let compIndexMap = allY.slice(0, -1).map((_, i) => i);

    if (fc.splitY) {
        const splitBottom = fc.splitY - t; // bottom face of split board (2t thick, centered at fc.splitY)
        const splitTop    = fc.splitY + t; // top face of split board

        // Insert splitBottom and splitTop into allY (if not already present), then rebuild compIndexMap.
        // Strategy: build a merged sorted list of all boundaries, then assign comp indices.
        const mergedY = [...allY];
        if (!mergedY.some(y => Math.abs(y - splitBottom) < 0.01)) mergedY.push(splitBottom);
        if (!mergedY.some(y => Math.abs(y - splitTop)    < 0.01)) mergedY.push(splitTop);
        mergedY.sort((a, b) => a - b);

        // Rebuild compIndexMap: map each row in mergedY to a fc.compartments index.
        // Rows that fall entirely within the split board zone [splitBottom, splitTop] get index -1.
        // Other rows map to the original allY row index (before split insertion).
        const newCompMap = [];
        let compIdx = 0;
        for (let i = 0; i < mergedY.length - 1; i++) {
            const yBot = mergedY[i];
            const yTop = mergedY[i + 1];
            const midY = (yBot + yTop) / 2;
            if (midY >= splitBottom - 0.01 && midY <= splitTop + 0.01) {
                // This row is inside the split board zone
                newCompMap.push(-1);
            } else {
                newCompMap.push(compIdx);
                // Advance compIdx only when we cross an original allY boundary
                // (i.e., yTop is an original allY entry that is not splitBottom or splitTop)
                const yTopIsOriginal = allY.some(y => Math.abs(y - yTop) < 0.01);
                const yTopIsSplitBoundary = Math.abs(yTop - splitBottom) < 0.01 || Math.abs(yTop - splitTop) < 0.01;
                if (yTopIsOriginal && !yTopIsSplitBoundary) compIdx++;
            }
        }
        allY = mergedY;
        compIndexMap = newCompMap;
    }

    for (let r = 0; r < allY.length - 1; r++) {
        const bottomY = allY[r];
        const topY = allY[r + 1];
        const cellH = topY - bottomY;
        const cellMidY = bottomY + cellH / 2;
        const rodY = topY - 6;
        // Use compIndexMap to get the correct fc.compartments index for this allY row
        const ci = compIndexMap[r];
        if (ci < 0) continue; // split board zone — no compartment content
        const comp = comps[ci] || {};

        // Resolve content and door from new { content, door } structure
        // with backward compat for legacy { type } structure
        const compContent = comp.content !== undefined ? comp.content
            : (comp.type === 'cross_hanging' ? 'cross_hanging' : 'empty');
        const compDoor = comp.door !== undefined ? comp.door
            : (comp.type === 'door_regular' ? 'right'
            : comp.type === 'door_glass' ? 'right' : 'empty');
        const compDoorStyle = comp.doorStyle || (comp.type === 'door_glass' ? 'glass_melamine' : 'solid');

        if (compContent === 'cross_hanging') {
            // Rod 1 along X (horizontal arm, full width cw)
            const rod1 = new THREE.Mesh(
                new THREE.CylinderGeometry(1.2, 1.2, cw - t, 16),
                new THREE.MeshStandardMaterial({ color: 0xdddddd, metalness: 0.9, roughness: 0.25, envMap: window._studioEnvMap })
            );
            rod1.rotation.z = Math.PI / 2;
            rod1.position.set(-sign * cw / 2, rodY, frontD / 2);
            fcGroup.add(rod1);
            // Rod 2 along Z (full depth cd) — center at X=-sign*wingD/2, Z=cd/2
            const rod2 = new THREE.Mesh(
                new THREE.CylinderGeometry(1.2, 1.2, cd - t, 16),
                new THREE.MeshStandardMaterial({ color: 0xdddddd, metalness: 0.9, roughness: 0.25, envMap: window._studioEnvMap })
            );
            rod2.rotation.x = Math.PI / 2;
            rod2.position.set(-sign * wingD / 2, rodY - 2.5, cd / 2);
            fcGroup.add(rod2);
        }

    }

    // ---- LED pairs: two glowing strips at the ends of the L opening, spanning the group's cells ----
    // Lit rows light every glass door across the L (x null = full panel width)
    const fcLitBoxes = [];
    if (!isBP && Array.isArray(fc.leds) && fc.leds.length) {
        const cellY = [plinthH + t, ...shelvesY, colH - t];
        const mats = window._ledGrooveMats();
        fc.leds.forEach(g => {
            const yBot = cellY[g.startRow];
            const yTop = cellY[g.endRow + 1];
            if (yBot == null || yTop == null || yTop - yBot < 2) return;
            fcLitBoxes.push({ x0: null, x1: null, y0: yBot, y1: yTop });
            const h = yTop - yBot - 1;
            const midY = (yBot + yTop) / 2;
            // Strip set into a groove in a wall face; `alongZ` = the face runs along Z (normal along X)
            const addGrooved = (alongZ, faceX, faceZ, inward) => {
                const dims = (across, depth) => alongZ ? [depth, across] : [across, depth];
                const [gx, gz] = dims(2.2, 0.5), [lx, lz] = dims(1.2, 0.8);
                const groove = new THREE.Mesh(new THREE.BoxGeometry(gx, h + 0.6, gz), mats.groove);
                const lens = new THREE.Mesh(new THREE.BoxGeometry(lx, h, lz), mats.lens);
                const glow = new THREE.Mesh(new THREE.PlaneGeometry(7, h), mats.glow);
                if (alongZ) glow.rotation.y = Math.PI / 2;
                glow.renderOrder = 2;
                [[groove, -0.13], [lens, 0.32], [glow, 0.04]].forEach(([m, off]) => {
                    m.position.set(alongZ ? faceX + inward * off : faceX, midY, alongZ ? faceZ : faceZ + inward * off);
                    fcGroup.add(m);
                });
            };
            // Wall facing the center cabinet, just behind the front opening
            addGrooved(true, -sign * (cw - t), frontD - 3.5, sign);
            // Front wall at the far end of the side opening
            addGrooved(false, -sign * (wingD - 3.5), cd - t, -1);
        });
    }

    // ---- FC Doors — per-row spans, grouped by consecutive rows with same door style ----
    if (state.hasDoors !== false) {
        const matExt = materials[wingData.materialExternal] || materials['white_matte'];
        const fcModel = wingData.cabinetModel || state.cabinetModel;
        const fcHandleStyle = (fcModel === 'ab2') ? 'touch'
            : (fc.handleStyle || (typeof _getHandleStyle === 'function' ? _getHandleStyle() : 'pipe'));
        // Maya (hidden plinth, 7cm): overlay doors run down to 1.5cm like the regular cabinet
        const fcIsInset = (fcModel === 'ab2' || fcModel === 'ab2_nohoney');
        const fcDoorsToFloor = !fcIsInset && plinthH === 7;
        // Legacy 'right' was the only "door on" value and drew the double layout
        const _fcDoorType = (d) => (d === 'right' ? 'double' : d);
        // Viewer-left end of the L is door 1's outer end on the right corner, door 2's on the left corner
        const _fcHandleSpots = (type) => {
            if (type === 'double') {
                // Riding = one bar on the L seam (same as regular double doors). Pipe/etc. keep one per leaf.
                if (fcHandleStyle === 'riding') return { d1: 'corner', d2: null };
                return { d1: 'corner', d2: 'corner' };
            }
            if (type === 'flap') return { d1: 'bottom', d2: 'bottom' };
            const leftEndIsDoor1 = (side === 'right');
            const handleAtViewerLeft = (type === 'hinge_right');
            const onDoor1 = (handleAtViewerLeft === leftEndIsDoor1);
            return onDoor1 ? { d1: 'outer', d2: null } : { d1: null, d2: 'outer' };
        };

        // Build list of door spans: consecutive rows with same non-empty door.
        // allY has (numRows+1) entries; row r spans allY[r]..allY[r+1], valid rows: 0..(allY.length-2)
        // compIndexMap[r] = fc.compartments index for row r (-1 = split board zone, no door)
        // The split board zone rows (compIndexMap[r] === -1) act as natural span-breakers.
        const numRows = allY.length - 1;
        const doorSpans = [];
        let spanStart = -1;
        let spanStyle = 'solid';
        let spanType = 'double';
        const _flush = (endR) => {
            doorSpans.push({ startR: spanStart, endR: endR, doorStyle: spanStyle, doorType: spanType });
            spanStart = -1;
        };
        for (let r = 0; r < numRows; r++) {
            const ci = compIndexMap[r];
            // Split board zone row — force-break any open span
            if (ci < 0) {
                if (spanStart !== -1) _flush(r - 1);
                continue;
            }
            const comp = comps[ci] || {};
            const d = _fcDoorType(comp.door !== undefined ? comp.door
                : (comp.type === 'door_regular' ? 'right' : comp.type === 'door_glass' ? 'right' : 'empty'));
            const ds = comp.doorStyle || (comp.type === 'door_glass' ? 'glass_melamine' : 'solid');
            if (d !== 'empty') {
                // Style or type changed — flush current span, start new one
                if (spanStart !== -1 && (ds !== spanStyle || d !== spanType)) _flush(r - 1);
                if (spanStart === -1) { spanStart = r; spanStyle = ds; spanType = d; }
            } else if (spanStart !== -1) {
                _flush(r - 1);
            }
        }
        if (spanStart !== -1) _flush(numRows - 1);

        doorSpans.forEach(span => {
            const fcDoorStyle = span.doorStyle;
            const spots = _fcHandleSpots(span.doorType);
            const isGlass = (fcDoorStyle === 'glass_melamine' || fcDoorStyle === 'glass_black' || fcDoorStyle === 'glass_gold');
            // allY entries are the inner faces of the bounding boards (top of bottom board = plinthH+t,
            // bottom of top board = colH-t, shelf centers for intermediate shelves).
            // For overlay doors, extend by t on each side to cover the full board thickness.
            const spanBottomY = (span.startR === 0 && fcDoorsToFloor) ? 1.5 : allY[span.startR] - t;
            const spanTopY    = allY[span.endR + 1] + t;
            const spanH = spanTopY - spanBottomY;
            const spanMidY = spanBottomY + spanH / 2;

            // Helper: build one door panel with optional frame
            const _makeFCDoor = (w, h, midY, posX, posZ, isVertical, spot) => {
                const doorGroup = new THREE.Group();
                const fd = 1.5; // frame protrusion amount
                const fd_offset = (fcDoorStyle !== 'solid') ? fd : 0;

                // For Door 1 (horizontal, thin in Z): frame protrudes in +Z → shift group back by fd_offset in Z
                // For Door 2 (vertical, thin in X): group stays at wall position, frame bars offset in X
                if (isVertical) {
                    doorGroup.position.set(posX, midY, posZ);
                } else {
                    doorGroup.position.set(posX, midY, posZ - fd_offset);
                }
                fcGroup.add(doorGroup);

                if (!isGlass) {
                    // Solid base panel
                    const _mkBox = (gw, gh, gd) => (typeof window._beveledBoxGeometry === 'function')
                        ? window._beveledBoxGeometry(gw, gh, gd) : new THREE.BoxGeometry(gw, gh, gd);
                    const geo = isVertical
                        ? _mkBox(t * 0.9, h, w)
                        : _mkBox(w, h, t * 0.9);
                    const mat = matExt.clone ? matExt.clone() : matExt;
                    if (mat && mat.map && typeof window._applyWoodBoardUVs === 'function') {
                        if (isVertical) window._applyWoodBoardUVs(geo, t * 0.9, h, w, posX, midY, posZ);
                        else window._applyWoodBoardUVs(geo, w, h, t * 0.9, posX, midY, posZ);
                    }
                    const mesh = new THREE.Mesh(geo, mat);
                    mesh.add(typeof window._boardEdgeLines === 'function'
                        ? window._boardEdgeLines(geo, edgeM)
                        : new THREE.LineSegments(new THREE.EdgesGeometry(geo), edgeM));
                    doorGroup.add(mesh);
                    // CNC export: hinge edge as seen from this door's front. 'corner' handle = hinged at the outer end,
                    // 'outer' handle = the free bi-fold leaf (hinged to the other leaf at the corner), none = outer end.
                    // Door 1 faces +Z (corner edge toward +sign*X); door 2 faces -sign*X (corner edge toward -Z).
                    const hingeAtCorner = (spot === 'outer');
                    mesh.userData.cncHinge = (spot === 'bottom') ? 'top'
                        : ((sign > 0) === hingeAtCorner ? 'right' : 'left');
                    if (isVertical) {
                        mesh.userData.cncHinge = (spot === 'bottom') ? 'top'
                            : ((sign > 0) === hingeAtCorner ? 'left' : 'right');
                        mesh.userData.cncFront = [-sign, 0, 0];
                    }
                    if (hingeAtCorner) mesh.userData.cncBifold = true;
                    mesh.userData.cncThick = t; // drawn 10% thinner than the real board
                    mesh.userData.cncStyle = fcDoorStyle;
                }

                // Frame profiles (framed_melamine, glass_*)
                if (fcDoorStyle !== 'solid') {
                    const fw = (fcDoorStyle === 'framed_melamine') ? 8 : 4;

                    let frameMat;
                    if (fcDoorStyle === 'framed_melamine' || fcDoorStyle === 'glass_melamine') {
                        frameMat = matExt.clone ? matExt.clone() : matExt;
                    } else if (fcDoorStyle === 'glass_black') {
                        frameMat = new THREE.MeshStandardMaterial({ color: 0x222222, metalness: 0.15, roughness: 0.3 });
                    } else {
                        frameMat = new THREE.MeshStandardMaterial({ color: 0xe5ba70, metalness: 0.15, roughness: 0.3 });
                    }

                    const _uvFcFrame = function(geo, gw, gh, gd) {
                        if (frameMat && frameMat.map && typeof window._applyWoodProfileUVs === 'function') {
                            window._applyWoodProfileUVs(geo, gw, gh, gd);
                        }
                    };
                    const _fcFrameGeo = function(gw, gh, gd) {
                        return (typeof window._beveledBoxGeometry === 'function')
                            ? window._beveledBoxGeometry(gw, gh, gd) : new THREE.BoxGeometry(gw, gh, gd);
                    };
                    if (isVertical) {
                        // Door 2: thin in X, wide in Z
                        // Frame protrudes in -sign*X direction (outward from cabinet)
                        // fx = outward X offset of frame center = -(t*0.45 + fd/2) * sign
                        const fx = -sign * (t * 0.45 + fd / 2);
                        // Top bar: spans full Z width (w)
                        const topGeo = _fcFrameGeo(fd, fw, w);
                        _uvFcFrame(topGeo, fd, fw, w);
                        const topM = new THREE.Mesh(topGeo, frameMat);
                        topM.position.set(fx, h / 2 - fw / 2, 0);
                        doorGroup.add(topM);
                        // Bottom bar
                        const botGeo = _fcFrameGeo(fd, fw, w);
                        _uvFcFrame(botGeo, fd, fw, w);
                        const botM = new THREE.Mesh(botGeo, frameMat);
                        botM.position.set(fx, -h / 2 + fw / 2, 0);
                        doorGroup.add(botM);
                        // Front edge bar (Z = -w/2 + fw/2)
                        const sideH2 = h - fw * 2;
                        const frontGeo = _fcFrameGeo(fd, sideH2, fw);
                        _uvFcFrame(frontGeo, fd, sideH2, fw);
                        const frontM = new THREE.Mesh(frontGeo, frameMat);
                        frontM.position.set(fx, 0, -w / 2 + fw / 2);
                        doorGroup.add(frontM);
                        // Back edge bar (Z = w/2 - fw/2)
                        const backGeo = _fcFrameGeo(fd, sideH2, fw);
                        _uvFcFrame(backGeo, fd, sideH2, fw);
                        const backM = new THREE.Mesh(backGeo, frameMat);
                        backM.position.set(fx, 0, w / 2 - fw / 2);
                        doorGroup.add(backM);
                        if (isGlass) {
                            const glassDepth = w - fw * 2;
                            const glassH2 = h - fw * 2;
                            if (glassDepth > 0 && glassH2 > 0) {
                                // PlaneGeometry(width, height) — after rotateY(PI/2): width→Z, height→Y
                                const glassGeo = new THREE.PlaneGeometry(glassDepth, glassH2);
                                glassGeo.rotateY(Math.PI / 2);
                                const _gInt = (window._hdrIntensity && window._hdrIntensity.glass != null) ? window._hdrIntensity.glass : 0.35;
                                const glassMat = (typeof window._createHdrMirrorMaterial === 'function')
                                    ? window._createHdrMirrorMaterial({ intensity: _gInt, kind: 'glass', tint: new THREE.Color(0xc8e6ff), opacity: 0.25, transparent: true, side: THREE.DoubleSide })
                                    : new THREE.MeshStandardMaterial({ color: 0xc8e6ff, transparent: true, opacity: 0.25, roughness: 0.0, metalness: 0.2, side: THREE.DoubleSide, depthWrite: false, envMapIntensity: _gInt });
                                if (!glassMat.userData || !glassMat.userData.isHdrMirror) {
                                    const _gMap = (typeof window._hdrReflectionMap === 'function') ? window._hdrReflectionMap() : window._hdrEnvMap;
                                    if (_gMap) { glassMat.envMap = _gMap; glassMat.needsUpdate = true; }
                                    _applyGlassTint(glassMat, wingData, _ledLitUV(fcLitBoxes, 0, 1, midY - glassH2 / 2, midY + glassH2 / 2));
                                }
                                const glassMesh = new THREE.Mesh(glassGeo, glassMat);
                                glassMesh.position.set(fx, 0, 0);
                                doorGroup.add(glassMesh);
                            }
                        }
                    } else {
                        // Door 1 is wide in X, thin in Z — frame bars protrude in +Z
                        const fz1 = t * 0.45 + fd / 2; // Z offset of frame center relative to doorGroup
                        const topGeo = _fcFrameGeo(w, fw, fd);
                        _uvFcFrame(topGeo, w, fw, fd);
                        const topM = new THREE.Mesh(topGeo, frameMat);
                        topM.position.set(0, h / 2 - fw / 2, fz1);
                        doorGroup.add(topM);
                        const botGeo = _fcFrameGeo(w, fw, fd);
                        _uvFcFrame(botGeo, w, fw, fd);
                        const botM = new THREE.Mesh(botGeo, frameMat);
                        botM.position.set(0, -h / 2 + fw / 2, fz1);
                        doorGroup.add(botM);
                        const sideH2 = h - fw * 2;
                        const leftGeo = _fcFrameGeo(fw, sideH2, fd);
                        _uvFcFrame(leftGeo, fw, sideH2, fd);
                        const leftM = new THREE.Mesh(leftGeo, frameMat);
                        leftM.position.set(-w / 2 + fw / 2, 0, fz1);
                        doorGroup.add(leftM);
                        const rightGeo = _fcFrameGeo(fw, sideH2, fd);
                        _uvFcFrame(rightGeo, fw, sideH2, fd);
                        const rightM = new THREE.Mesh(rightGeo, frameMat);
                        rightM.position.set(w / 2 - fw / 2, 0, fz1);
                        doorGroup.add(rightM);
                        if (isGlass) {
                            const glassW = w - fw * 2;
                            const glassH = h - fw * 2;
                            if (glassW > 0 && glassH > 0) {
                                const glassGeo = new THREE.PlaneGeometry(glassW, glassH);
                                const _gInt2 = (window._hdrIntensity && window._hdrIntensity.glass != null) ? window._hdrIntensity.glass : 0.35;
                                const glassMat = (typeof window._createHdrMirrorMaterial === 'function')
                                    ? window._createHdrMirrorMaterial({ intensity: _gInt2, kind: 'glass', tint: new THREE.Color(0xc8e6ff), opacity: 0.25, transparent: true, side: THREE.DoubleSide })
                                    : new THREE.MeshStandardMaterial({ color: 0xc8e6ff, transparent: true, opacity: 0.25, roughness: 0.0, metalness: 0.2, side: THREE.DoubleSide, depthWrite: false, envMapIntensity: _gInt2 });
                                if (!glassMat.userData || !glassMat.userData.isHdrMirror) {
                                    const _gMap2 = (typeof window._hdrReflectionMap === 'function') ? window._hdrReflectionMap() : window._hdrEnvMap;
                                    if (_gMap2) { glassMat.envMap = _gMap2; glassMat.needsUpdate = true; }
                                    _applyGlassTint(glassMat, wingData, _ledLitUV(fcLitBoxes, 0, 1, midY - glassH / 2, midY + glassH / 2));
                                }
                                const glassMesh = new THREE.Mesh(glassGeo, glassMat);
                                glassMesh.position.set(0, 0, fz1);
                                doorGroup.add(glassMesh);
                            }
                        }
                    }
                }

                // Handle — spot: 'corner' (edge at the L's inner corner), 'outer' (the door's far edge),
                // 'bottom' (flap: horizontal, centred near the bottom edge), null = no handle
                const fcVariant = wingData.handleVariant || 'pipe_silver';
                if (!isBP && spot && fcHandleStyle === 'pipe' && typeof _isHalfMoonHandle === 'function' && _isHalfMoonHandle(fcVariant)) {
                    // Door 2 is thin in X and faces -sign·X: build in a frame rotated so local +Z is its face normal
                    let host = doorGroup;
                    if (isVertical) {
                        host = new THREE.Group();
                        host.rotation.y = -sign * Math.PI / 2;
                        doorGroup.add(host);
                    }
                    const faceZ = t * 0.45 + (isVertical ? 0 : fd_offset);
                    const mat = _handleMat3D(fcVariant);
                    if (spot === 'bottom') {
                        _placeHalfMoon(host, mat, 0, -h / 2, faceZ, 'up');
                    } else {
                        const dir = (spot === 'corner') ? 1 : -1;
                        const edgeX = (isVertical ? -dir * sign : dir * sign) * w / 2;
                        _placeHalfMoon(host, mat, edgeX, 0, faceZ, edgeX > 0 ? 'left' : 'right');
                    }
                } else if (!isBP && spot && fcHandleStyle !== 'touch' && fcHandleStyle !== 'none') {
                    const isRiding = fcHandleStyle === 'riding';
                    const mat = isRiding
                        ? (typeof _ridingHandleMat === 'function'
                            ? _ridingHandleMat(wingData.ridingColor)
                            : new THREE.MeshStandardMaterial({ color: 0x1a1a1a, metalness: 0.35, roughness: 0.45 }))
                        : (typeof _handleMat3D === 'function' ? _handleMat3D(fcVariant) : new THREE.MeshStandardMaterial({ color: 0x222222, metalness: 0.8, roughness: 0.3 }));
                    // Riding at the L corner needs a bit more face protrusion so the 1.1cm bar
                    // clears the orthogonal leaf (doors meet at 90°, not coplanar).
                    const out = isRiding ? (spot === 'corner' ? 0.95 : 0.55) : 1.5;
                    const faceX = -sign * (t * 0.45 + out);             // door 2 face (thin in X)
                    const faceZ = t * 0.45 + out + fd_offset;           // door 1 face (thin in Z)
                    let handle;
                    if (spot === 'bottom') {
                        const len = isRiding ? Math.min(30, Math.max(8, w - 2)) : Math.min(w * 0.35, 15);
                        const y = isRiding ? -h / 2 + 0.6 : -h / 2 + 5;
                        handle = isRiding
                            ? new THREE.Mesh(isVertical ? new THREE.BoxGeometry(1.1, 1.1, len) : new THREE.BoxGeometry(len, 1.1, 1.1), mat)
                            : new THREE.Mesh(new THREE.CylinderGeometry(0.5, 0.5, len, 16), mat);
                        if (!isRiding) {
                            if (isVertical) handle.rotation.x = Math.PI / 2;
                            else handle.rotation.z = Math.PI / 2;
                        }
                        if (isVertical) handle.position.set(faceX, y, 0);
                        else handle.position.set(0, y, faceZ);
                    } else {
                        const len = isRiding ? Math.min(30, Math.max(8, h - 2)) : Math.min(h * 0.35, 15);
                        handle = isRiding
                            ? new THREE.Mesh(new THREE.BoxGeometry(1.1, len, 1.1), mat)
                            : new THREE.Mesh(new THREE.CylinderGeometry(0.5, 0.5, len, 16), mat);
                        // Riding at corner: keep clear of the other leaf's thickness (doors are
                        // shortened below, but keep a safe inset anyway).
                        const edge = isRiding
                            ? (spot === 'corner' ? (w / 2 - 1.0) : (w / 2 - 0.6))
                            : (w * 0.35);
                        // Door 1's corner edge is toward +sign*X; door 2's corner edge is toward -Z
                        const dir = (spot === 'corner') ? 1 : -1;
                        if (isVertical) handle.position.set(faceX, 0, -dir * edge);
                        else handle.position.set(sign * dir * edge, 0, faceZ);
                    }
                    doorGroup.add(handle);
                }
                if (typeof _registerDoorMesh === 'function') _registerDoorMesh(doorGroup);
            };

            // Meet at the L like kitchen FC: each leaf stops short of the other's thickness
            // so a corner riding handle is not buried inside the perpendicular door.
            const FC_DOOR_CORNER_GAP = 0.3;
            const doorThick = t * 0.9;

            // Door 1: front face of horizontal arm (corner edge away from door 2's slab)
            const door1W = cw - wingD - doorThick - FC_DOOR_CORNER_GAP;
            if (door1W > 1) {
                _makeFCDoor(door1W, spanH, spanMidY,
                    -sign * (wingD + doorThick + FC_DOOR_CORNER_GAP + door1W / 2),
                    frontD + t * 0.45,
                    false, spots.d1);
            }

            // Door 2: side face of vertical arm (starts behind door 1's thickness)
            const door2D = backD - doorThick - FC_DOOR_CORNER_GAP;
            if (door2D > 1) {
                _makeFCDoor(door2D, spanH, spanMidY,
                    -sign * (wingD + t * 0.45),
                    frontD + doorThick + FC_DOOR_CORNER_GAP + door2D / 2,
                    true, spots.d2);
            }
        }); // end doorSpans.forEach
    } // end hasDoors

    cabinetGroup.add(fcGroup);
    window[`_fullCornerGroup_${side}`] = fcGroup;
}
