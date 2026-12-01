// Photoreal walkthrough: export the current room as a glTF (meters, PBR) plus a lighting sidecar.
// Cycles baking does not run in the browser. The zip is the bake input; Blender produces the walkable page.
(function() {
    'use strict';

    const M_PER_CM = 0.01;
    const TEX_MAX = 1024;

    function _toast(msg) {
        if (typeof window.showToast === 'function') { window.showToast(msg); return; }
        if (window._export3DDebug && window._export3DDebug.toast) { window._export3DDebug.toast(msg); return; }
        console.log('[walkthrough]', msg);
    }

    function _loadScript(src) {
        return new Promise(function(resolve, reject) {
            const s = document.createElement('script');
            s.src = src;
            s.onload = function() { resolve(); };
            s.onerror = function() { reject(new Error('לא נטען ' + src)); };
            document.head.appendChild(s);
        });
    }

    function _ensureExporter() {
        if (window.THREE && window.THREE.GLTFExporter) return Promise.resolve();
        return _loadScript('walkthrough/vendor/GLTFExporter.js');
    }

    function _loadJSZip() {
        if (window.JSZip) return Promise.resolve(window.JSZip);
        if (window._export3DDebug && window._export3DDebug.loadJSZip) return window._export3DDebug.loadJSZip();
        return _loadScript('https://cdn.jsdelivr.net/npm/jszip@3.10.1/dist/jszip.min.js').then(function() { return window.JSZip; });
    }

    function _classify(mesh, layer) {
        let part = '', prop = '', wall = '';
        for (let o = mesh; o; o = o.parent) {
            const ud = o.userData || {};
            if (!part && ud.roomPart) part = String(ud.roomPart);
            if (!prop && ud.roomProp) prop = String(ud.roomProp);
            if (!wall && ud.roomWall) wall = String(ud.roomWall);
        }
        const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
        const mat0 = mats[0];
        if (part === 'backdrop') return { role: 'omit', roomProp: prop, roomWall: wall };
        if (part === 'emitter') return { role: 'emitter', roomProp: prop, roomWall: wall };
        if (part === 'floor') return { role: 'floor', roomProp: prop, roomWall: wall };
        if (part === 'ceiling') return { role: 'ceiling', roomProp: prop, roomWall: wall };
        if (part === 'skirting') return { role: 'skirting', roomProp: prop, roomWall: wall };
        if (part === 'wall' || part === 'wall-feature') return { role: 'wall', roomProp: prop, roomWall: wall };
        if (part === 'closure') return { role: 'cabinet', roomProp: prop, roomWall: wall };
        if (/win/i.test(prop)) {
            if (mat0 && mat0.isMeshBasicMaterial) return { role: 'omit', roomProp: prop, roomWall: wall };
            if (mat0 && (mat0.transparent || (mat0.opacity != null && mat0.opacity < 0.9))) return { role: 'glass', roomProp: prop, roomWall: wall };
            return { role: 'window', roomProp: prop, roomWall: wall };
        }
        if (/door/i.test(prop)) return { role: 'door', roomProp: prop, roomWall: wall };
        if (prop || layer === 'furniture') return { role: 'furniture', roomProp: prop, roomWall: wall };
        if (layer === 'ceiling') return { role: 'ceiling', roomProp: prop, roomWall: wall };
        if (layer === 'room') return { role: 'shell', roomProp: prop, roomWall: wall };
        return { role: 'cabinet', roomProp: prop, roomWall: wall };
    }

    function _packMetallicRoughness(roughMap, metalFactor) {
        const img = roughMap && roughMap.image;
        if (!img) return null;
        const sw = img.naturalWidth || img.width || 0;
        const sh = img.naturalHeight || img.height || 0;
        if (!sw || !sh) return null;
        const scale = Math.min(1, TEX_MAX / Math.max(sw, sh));
        const w = Math.max(1, Math.round(sw * scale));
        const h = Math.max(1, Math.round(sh * scale));
        const c = document.createElement('canvas');
        c.width = w;
        c.height = h;
        const ctx = c.getContext('2d', { willReadFrequently: true });
        ctx.drawImage(img, 0, 0, w, h);
        const im = ctx.getImageData(0, 0, w, h);
        const d = im.data;
        // glTF packs roughness in G and metallic in B. B = 1 so metallicFactor stays the material's metalness.
        for (let i = 0; i < d.length; i += 4) {
            d[i] = 255;
            d[i + 2] = 255;
            d[i + 3] = 255;
        }
        ctx.putImageData(im, 0, 0);
        const tex = new THREE.CanvasTexture(c);
        tex.flipY = roughMap.flipY !== false;
        tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
        tex.repeat.copy(roughMap.repeat);
        tex.offset.copy(roughMap.offset);
        if (roughMap.rotation) tex.rotation = roughMap.rotation;
        tex.colorSpace = THREE.LinearSRGBColorSpace;
        tex.name = 'metallicRoughness';
        return tex;
    }

    function _exportMaterial(src, cache, role) {
        if (!src) {
            const blank = new THREE.MeshStandardMaterial({ color: 0xcccccc, roughness: 0.6 });
            blank.name = 'default';
            return blank;
        }
        const key = (src.uuid || 'm') + '|' + (role === 'emitter' || role === 'glass' ? role : '');
        if (cache.has(key)) return cache.get(key);
        let m;
        if (role === 'emitter') {
            const col = src.color ? src.color.clone() : new THREE.Color(1, 0.97, 0.9);
            m = new THREE.MeshStandardMaterial({ color: 0x000000, roughness: 1, metalness: 0, emissive: col, emissiveIntensity: 4 });
            m.name = 'emitter';
        } else if (role === 'glass') {
            m = new THREE.MeshStandardMaterial({ color: 0xd8ecf8, roughness: 0.04, metalness: 0, transparent: true, opacity: 0.2 });
            m.name = 'glass';
        } else {
            m = src.clone();
            m.userData = {};
            m.name = src.name || ('mat_' + cache.size);
            if (m.roughnessMap && m.roughnessMap !== m.metalnessMap) {
                const packed = _packMetallicRoughness(m.roughnessMap, m.metalness);
                if (packed) {
                    m.metalnessMap = packed;
                    m.roughnessMap = packed;
                }
            }
        }
        m.userData = {};
        cache.set(key, m);
        return m;
    }

    function _decodeDataUri(uri) {
        const comma = uri.indexOf(',');
        const meta = uri.slice(0, comma);
        const data = uri.slice(comma + 1);
        if (meta.indexOf(';base64') !== -1) {
            const bin = atob(data);
            const u = new Uint8Array(bin.length);
            for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i);
            return u;
        }
        return new TextEncoder().encode(decodeURIComponent(data));
    }

    function _pad4(u8, fill) {
        const n = (4 - (u8.length % 4)) % 4;
        if (!n) return u8;
        const out = new Uint8Array(u8.length + n);
        out.set(u8, 0);
        if (fill) out.fill(fill, u8.length);
        return out;
    }

    /** Embedded-JSON glTF (from the r128 exporter) → binary glTF. */
    function _jsonToGlb(json) {
        const parts = [];
        let length = 0;
        function append(u8) {
            const pad = (4 - (length % 4)) % 4;
            if (pad) { parts.push(new Uint8Array(pad)); length += pad; }
            const offset = length;
            parts.push(u8);
            length += u8.length;
            return offset;
        }
        if (json.buffers && json.buffers[0] && json.buffers[0].uri) {
            append(_decodeDataUri(json.buffers[0].uri));
            delete json.buffers[0].uri;
        } else if (!json.buffers) {
            json.buffers = [{ byteLength: 0 }];
        }
        json.bufferViews = json.bufferViews || [];
        (json.images || []).forEach(function(img) {
            if (!img.uri) return;
            const mime = (img.uri.indexOf('image/png') !== -1) ? 'image/png' : 'image/jpeg';
            const bytes = _decodeDataUri(img.uri);
            const off = append(bytes);
            img.bufferView = json.bufferViews.push({ buffer: 0, byteOffset: off, byteLength: bytes.length }) - 1;
            img.mimeType = img.mimeType || mime;
            delete img.uri;
        });
        const pad = (4 - (length % 4)) % 4;
        if (pad) { parts.push(new Uint8Array(pad)); length += pad; }
        json.buffers[0].byteLength = length;
        if (json.asset) json.asset.generator = 'AnyCloset3D walkthrough';

        const jsonBytes = _pad4(new TextEncoder().encode(JSON.stringify(json)), 0x20);
        const bin = new Uint8Array(length);
        let p = 0;
        parts.forEach(function(u) { bin.set(u, p); p += u.length; });

        const total = 12 + 8 + jsonBytes.length + (length ? 8 + length : 0);
        const out = new ArrayBuffer(total);
        const view = new DataView(out);
        const bytes = new Uint8Array(out);
        view.setUint32(0, 0x46546C67, true);
        view.setUint32(4, 2, true);
        view.setUint32(8, total, true);
        view.setUint32(12, jsonBytes.length, true);
        view.setUint32(16, 0x4E4F534A, true);
        bytes.set(jsonBytes, 20);
        if (length) {
            const o = 20 + jsonBytes.length;
            view.setUint32(o, length, true);
            view.setUint32(o + 4, 0x004E4942, true);
            bytes.set(bin, o + 8);
        }
        return out;
    }

    function _aabbOf(geo) {
        geo.computeBoundingBox();
        const b = geo.boundingBox;
        if (!b) return null;
        return {
            minX: b.min.x * M_PER_CM, minY: b.min.y * M_PER_CM, minZ: b.min.z * M_PER_CM,
            maxX: b.max.x * M_PER_CM, maxY: b.max.y * M_PER_CM, maxZ: b.max.z * M_PER_CM
        };
    }

    function _union(into, box) {
        if (!into) return Object.assign({ keep: false }, box);
        into.minX = Math.min(into.minX, box.minX);
        into.minY = Math.min(into.minY, box.minY);
        into.minZ = Math.min(into.minZ, box.minZ);
        into.maxX = Math.max(into.maxX, box.maxX);
        into.maxY = Math.max(into.maxY, box.maxY);
        into.maxZ = Math.max(into.maxZ, box.maxZ);
        return into;
    }

    function _pushOut(x, z, colliders, room) {
        const R = 0.05;
        for (let n = 0; n < 8; n++) {
            let hit = false;
            for (let i = 0; i < colliders.length; i++) {
                const c = colliders[i];
                if (x > c[0] - R && x < c[2] + R && z > c[1] - R && z < c[3] + R) {
                    const d = [x - (c[0] - R), (c[2] + R) - x, z - (c[1] - R), (c[3] + R) - z];
                    const k = d.indexOf(Math.min.apply(null, d));
                    if (k === 0) x = c[0] - R;
                    else if (k === 1) x = c[2] + R;
                    else if (k === 2) z = c[1] - R;
                    else z = c[3] + R;
                    hit = true;
                }
            }
            if (!hit) break;
        }
        x = Math.max(room.min[0] + 0.28, Math.min(room.max[0] - 0.28, x));
        z = Math.max(room.min[2] + 0.28, Math.min(room.max[2] - 0.28, z));
        return [x, z];
    }

    function _tour(room, colliders, eye) {
        const minX = room.min[0], maxX = room.max[0], minZ = room.min[2], maxZ = room.max[2];
        let inset = 0.7;
        if (maxX - minX < inset * 2 + 0.5) inset = Math.max(0.28, (maxX - minX) * 0.18);
        if (maxZ - minZ < inset * 2 + 0.5) inset = Math.min(inset, Math.max(0.28, (maxZ - minZ) * 0.18));
        const corners = [
            [minX + inset, minZ + inset],
            [maxX - inset, minZ + inset],
            [maxX - inset, maxZ - inset],
            [minX + inset, maxZ - inset]
        ];
        const pts = [];
        const look = [];
        const cx = (minX + maxX) / 2, cz = (minZ + maxZ) / 2;
        for (let i = 0; i < 4; i++) {
            const a = corners[i], b = corners[(i + 1) % 4];
            [[a[0], a[1]], [(a[0] * 2 + b[0]) / 3, (a[1] * 2 + b[1]) / 3], [(a[0] + b[0] * 2) / 3, (a[1] + b[1] * 2) / 3]].forEach(function(p) {
                const q = _pushOut(p[0], p[1], colliders, room);
                pts.push([q[0], eye, q[1]]);
                const lx = cx * 0.65 + q[0] * 0.35;
                const lz = cz * 0.45 + minZ * 0.55;
                look.push([lx, 1.25, lz]);
            });
        }
        const startXZ = _pushOut(cx, maxZ - inset, colliders, room);
        return {
            points: pts,
            look: look,
            start: { pos: [startXZ[0], eye, startXZ[1]], look: [cx, 1.3, minZ + (maxZ - minZ) * 0.35] }
        };
    }

    async function _buildExport() {
        if (typeof state !== 'undefined' && state.viewMode === 'blueprint') {
            throw new Error('סיור ריאליסטי זמין בתצוגת עריכה (לא בשרטוט ייצור).');
        }
        if (!window._export3DDebug || !window._export3DDebug.withRoom || !window._export3DDebug.collectRoom) {
            throw new Error('ייצוא החדר לא נטען.');
        }
        await _ensureExporter();
        return window._export3DDebug.withRoom(async function() {
            const parts = window._export3DDebug.collectRoom();
            if (!parts.length) throw new Error('לא נמצאו חלקים בחדר');
            const root = new THREE.Group();
            root.name = 'AnyClosetRoom';
            root.scale.setScalar(M_PER_CM);
            const matCache = new Map();
            const counts = {};
            const boxes = new Map();
            let wallMatSrc = null;
            let seq = 0;
            let hasFront = false;

            parts.forEach(function(part) {
                const info = _classify(part.mesh, part.layer);
                if (info.role === 'omit') return;
                if (info.role === 'wall' && !wallMatSrc) wallMatSrc = Array.isArray(part.mesh.material) ? part.mesh.material[0] : part.mesh.material;
                if (info.role === 'wall' && info.roomWall === 'front') hasFront = true;
                const geo = part.mesh.geometry.clone();
                geo.applyMatrix4(part.matrix);
                const srcMats = Array.isArray(part.mesh.material) ? part.mesh.material : [part.mesh.material];
                const mats = srcMats.map(function(m) { return _exportMaterial(m, matCache, info.role); });
                const mesh = new THREE.Mesh(geo, mats.length === 1 ? mats[0] : mats);
                mesh.name = info.role + '_' + (seq++);
                mesh.userData = { role: info.role, roomWall: info.roomWall || '', roomProp: info.roomProp || '', layer: part.layer || '' };
                root.add(mesh);
                counts[info.role] = (counts[info.role] || 0) + 1;

                if (info.role === 'cabinet' || info.role === 'furniture' || info.role === 'door') {
                    const box = _aabbOf(geo);
                    if (!box) return;
                    const id = info.role === 'cabinet'
                        ? ('cab:' + (part.group && part.group.key || 'cab'))
                        : ('prop:' + (info.roomProp || mesh.name));
                    const prev = boxes.get(id) || null;
                    const next = _union(prev, box);
                    if (info.role === 'door') next.keep = true;
                    boxes.set(id, next);
                }
            });

            const bounds = window._roomBounds;
            if (!hasFront && bounds && typeof _roomWallGeometry === 'function' && typeof window._getRoomWallOpenings === 'function') {
                const roomW = bounds.rightX - bounds.leftX;
                const roomH = bounds.height;
                const centerX = (bounds.leftX + bounds.rightX) / 2;
                const openings = window._getRoomWallOpenings(bounds).filter(function(o) { return o.wall === 'front'; });
                const holes = openings.map(function(o) {
                    const lx = centerX - o.cx;
                    return { x0: lx - o.width / 2, x1: lx + o.width / 2, y0: o.bottom - roomH / 2, y1: o.top - roomH / 2 };
                });
                const geo = _roomWallGeometry(roomW, roomH, holes);
                const holder = new THREE.Mesh(geo);
                holder.position.set(centerX, roomH / 2, bounds.frontZ);
                holder.rotation.y = Math.PI;
                holder.updateMatrix();
                geo.applyMatrix4(holder.matrix);
                const mat = _exportMaterial(wallMatSrc, matCache, 'wall');
                const mesh = new THREE.Mesh(geo, mat);
                mesh.name = 'wall_front';
                mesh.userData = { role: 'wall', roomWall: 'front', roomProp: '', layer: 'room' };
                root.add(mesh);
                counts.wall = (counts.wall || 0) + 1;
                counts.frontWallSynthesized = 1;
            }

            const gltfJson = await new Promise(function(resolve, reject) {
                try {
                    new THREE.GLTFExporter().parse(root, resolve, {
                        binary: false,
                        embedImages: true,
                        onlyVisible: true,
                        truncateDrawRange: true,
                        maxTextureSize: TEX_MAX
                    });
                } catch (e) { reject(e); }
            });
            const glb = _jsonToGlb(gltfJson);

            const room = bounds ? {
                min: [bounds.leftX * M_PER_CM, 0, bounds.backZ * M_PER_CM],
                max: [bounds.rightX * M_PER_CM, bounds.height * M_PER_CM, bounds.frontZ * M_PER_CM]
            } : { min: [0, 0, 0], max: [4, 2.7, 4] };
            const colliders = [];
            boxes.forEach(function(box) {
                const w = box.maxX - box.minX, d = box.maxZ - box.minZ, h = box.maxY - box.minY;
                if (!box.keep && (w < 0.15 || d < 0.15 || h < 0.25)) return;
                colliders.push([
                    Math.round(box.minX * 1000) / 1000,
                    Math.round(box.minZ * 1000) / 1000,
                    Math.round(box.maxX * 1000) / 1000,
                    Math.round(box.maxZ * 1000) / 1000
                ]);
            });
            const eye = Math.max(1.35, Math.min(1.62, (room.max[1] || 2.7) * 0.58));
            const tour = _tour(room, colliders, eye);
            const lighting = {
                version: 1,
                units: {
                    source: 'cm',
                    gltf: 'm',
                    metersPerSourceUnit: M_PER_CM,
                    up: 'Y',
                    axes: 'X to the right, Y up, Z from the back wall toward the front'
                },
                roomCm: bounds ? {
                    leftX: bounds.leftX, rightX: bounds.rightX, backZ: bounds.backZ, frontZ: bounds.frontZ, height: bounds.height,
                    width: bounds.rightX - bounds.leftX, depth: bounds.frontZ - bounds.backZ
                } : null,
                windows: (typeof window._getRoomWindowPoses === 'function' ? window._getRoomWindowPoses(bounds) : []).map(function(w, i) {
                    const dl = (window._roomDaylightPts || [])[i] || null;
                    return {
                        id: w.id, wall: w.wall, t: w.t, cx: w.cx, cz: w.cz,
                        width: w.width, height: w.height, sill: w.sill,
                        daylight: dl
                    };
                }),
                doors: (typeof window._getRoomDoorPoses === 'function' ? window._getRoomDoorPoses(bounds) : []),
                floor: (typeof window._roomFloorStyle === 'object' && window._roomFloorStyle) ? window._roomFloorStyle : null,
                wallColor: window._roomWallColor || null,
                lights: (typeof window._walkthroughLighting === 'function') ? window._walkthroughLighting() : null,
                meshes: counts,
                walkthrough: {
                    room: room,
                    colliders: colliders,
                    eye: eye,
                    start: tour.start,
                    tour: { points: tour.points, look: tour.look },
                    exposure: 1.0,
                    toneMapping: 'aces',
                    worldRotDeg: 0,
                    bgScale: 1,
                    mapColorSpace: 'linear',
                    lightmaps: ['floor', 'shell', 'props']
                }
            };
            return { glb: glb, lighting: lighting, summary: counts };
        });
    }

    window._buildWalkthroughExport = _buildExport;

    const PACKAGE_FILES = [
        ['walkthrough/blender/bake_room.py', 'blender/bake_room.py'],
        ['walkthrough/viewer/index.html', 'viewer/index.html'],
        ['walkthrough/viewer/main.js', 'viewer/main.js'],
        ['walkthrough/viewer/photo.js', 'viewer/photo.js'],
        ['walkthrough/blender/hdr_to_ktx2.py', 'blender/hdr_to_ktx2.py'],
        ['walkthrough/vendor/three/addons/loaders/KTX2Loader.js', 'vendor/three/addons/loaders/KTX2Loader.js'],
        ['walkthrough/vendor/three/addons/libs/ktx-parse.module.js', 'vendor/three/addons/libs/ktx-parse.module.js'],
        ['walkthrough/vendor/three/addons/libs/zstddec.module.js', 'vendor/three/addons/libs/zstddec.module.js'],
        ['walkthrough/vendor/three/addons/utils/WorkerPool.js', 'vendor/three/addons/utils/WorkerPool.js'],
        ['walkthrough/vendor/three/addons/math/ColorSpaces.js', 'vendor/three/addons/math/ColorSpaces.js'],
        ['walkthrough/vendor/pathtracer/index.module.js', 'vendor/pathtracer/index.module.js'],
        ['walkthrough/vendor/pathtracer/mesh-bvh.module.js', 'vendor/pathtracer/mesh-bvh.module.js'],
        ['walkthrough/README.md', 'README.md'],
        ['walkthrough/LICENSES.md', 'LICENSES.md'],
        ['walkthrough/hdri/meadow_2_1k.hdr', 'hdri/meadow_2_1k.hdr'],
        ['walkthrough/vendor/three/LICENSE', 'vendor/three/LICENSE'],
        ['walkthrough/vendor/three/build/three.module.min.js', 'vendor/three/build/three.module.min.js'],
        ['walkthrough/vendor/three/addons/controls/PointerLockControls.js', 'vendor/three/addons/controls/PointerLockControls.js'],
        ['walkthrough/vendor/three/addons/loaders/GLTFLoader.js', 'vendor/three/addons/loaders/GLTFLoader.js'],
        ['walkthrough/vendor/three/addons/loaders/RGBELoader.js', 'vendor/three/addons/loaders/RGBELoader.js'],
        ['walkthrough/vendor/three/addons/postprocessing/EffectComposer.js', 'vendor/three/addons/postprocessing/EffectComposer.js'],
        ['walkthrough/vendor/three/addons/postprocessing/Pass.js', 'vendor/three/addons/postprocessing/Pass.js'],
        ['walkthrough/vendor/three/addons/postprocessing/RenderPass.js', 'vendor/three/addons/postprocessing/RenderPass.js'],
        ['walkthrough/vendor/three/addons/postprocessing/ShaderPass.js', 'vendor/three/addons/postprocessing/ShaderPass.js'],
        ['walkthrough/vendor/three/addons/postprocessing/MaskPass.js', 'vendor/three/addons/postprocessing/MaskPass.js'],
        ['walkthrough/vendor/three/addons/postprocessing/UnrealBloomPass.js', 'vendor/three/addons/postprocessing/UnrealBloomPass.js'],
        ['walkthrough/vendor/three/addons/postprocessing/OutputPass.js', 'vendor/three/addons/postprocessing/OutputPass.js'],
        ['walkthrough/vendor/three/addons/shaders/CopyShader.js', 'vendor/three/addons/shaders/CopyShader.js'],
        ['walkthrough/vendor/three/addons/shaders/LuminosityHighPassShader.js', 'vendor/three/addons/shaders/LuminosityHighPassShader.js'],
        ['walkthrough/vendor/three/addons/shaders/OutputShader.js', 'vendor/three/addons/shaders/OutputShader.js'],
        ['walkthrough/vendor/three/addons/utils/BufferGeometryUtils.js', 'vendor/three/addons/utils/BufferGeometryUtils.js']
    ];

    async function _downloadPackage() {
        const built = await _buildExport();
        const JSZip = await _loadJSZip();
        const zip = new JSZip();
        zip.file('input/room.glb', built.glb);
        zip.file('input/lighting.json', JSON.stringify(built.lighting, null, 2));
        for (let i = 0; i < PACKAGE_FILES.length; i++) {
            const res = await fetch(PACKAGE_FILES[i][0]);
            if (!res.ok) throw new Error('חסר קובץ בחבילה: ' + PACKAGE_FILES[i][0]);
            zip.file(PACKAGE_FILES[i][1], await res.arrayBuffer());
        }
        const blob = await zip.generateAsync({ type: 'blob' });
        const a = document.createElement('a');
        a.href = URL.createObjectURL(blob);
        a.download = 'anycloset-walkthrough.zip';
        document.body.appendChild(a);
        a.click();
        setTimeout(function() { URL.revokeObjectURL(a.href); a.remove(); }, 4000);
        return built.summary;
    }

    function _bakeApi() {
        let fromQuery = '';
        try { fromQuery = new URLSearchParams(location.search).get('bakeApi') || ''; } catch (e) { fromQuery = ''; }
        if (fromQuery) {
            try { sessionStorage.setItem('ac_walk_api', fromQuery); } catch (e) { /* ignore */ }
        }
        let stored = '';
        try { stored = sessionStorage.getItem('ac_walk_api') || ''; } catch (e) { stored = ''; }
        return String(window.WALKTHROUGH_BAKE_API || fromQuery || stored || '').replace(/\/$/, '');
    }

    function _sleep(ms) { return new Promise(function(r) { setTimeout(r, ms); }); }

    async function _bakeOnline(statusEl) {
        const api = _bakeApi();
        if (!api) throw new Error('שרת האפייה לא מוגדר');
        statusEl.textContent = 'אוסף את החדר ואת המרקמים…';
        const built = await _buildExport();
        statusEl.textContent = 'שולח את החדר לאפייה…';
        const fd = new FormData();
        fd.append('room', new Blob([built.glb]), 'room.glb');
        fd.append('lighting', new Blob([JSON.stringify(built.lighting)], { type: 'application/json' }), 'lighting.json');
        const created = await fetch(api + '/api/walkthrough/jobs', { method: 'POST', body: fd });
        if (!created.ok) throw new Error('השרת דחה את האפייה (' + created.status + ')');
        const job = await created.json();
        for (;;) {
            await _sleep(2000);
            const stRes = await fetch(api + '/api/walkthrough/jobs/' + job.id);
            const st = await stRes.json();
            statusEl.textContent = (st.message || st.status || '') + (st.status === 'running' ? ' · Cycles על השרת, לא בדפדפן' : '');
            if (st.status === 'done') {
                const base = api + '/api/walkthrough/jobs/' + job.id + '/assets/';
                window.location.href = 'walkthrough.html?base=' + encodeURIComponent(base);
                return;
            }
            if (st.status === 'error') throw new Error(st.error || st.message || 'האפייה נכשלה');
        }
    }

    function _closeDialog() {
        const el = document.getElementById('walkthrough-dialog');
        if (el) el.remove();
    }

    window._openWalkthroughDialog = function() {
        if (window._export3DDebug && window._export3DDebug.closeMenu) window._export3DDebug.closeMenu();
        _closeDialog();
        const api = _bakeApi();
        const wrap = document.createElement('div');
        wrap.id = 'walkthrough-dialog';
        wrap.dir = 'rtl';
        wrap.style.cssText = 'position:fixed;inset:0;z-index:10060;background:rgba(15,23,42,.45);display:flex;align-items:center;justify-content:center;padding:18px;font-family:Rubik,Heebo,Arial,sans-serif;';
        wrap.innerHTML =
            '<div style="background:#fff;color:#0f172a;max-width:560px;width:100%;border-radius:16px;padding:22px 22px 16px;box-shadow:0 20px 50px rgba(15,23,42,.28);max-height:92vh;overflow:auto;">' +
            '<div style="display:flex;justify-content:space-between;gap:12px;align-items:flex-start;">' +
            '<div><div style="font-size:1.15rem;font-weight:800;">סיור תלת־ממד ריאליסטי</div>' +
            '<div style="color:#64748b;font-size:.86rem;margin-top:2px;" dir="ltr">Photoreal walkable room</div></div>' +
            '<button type="button" id="walk-x" style="border:0;background:#f1f5f9;border-radius:8px;width:32px;height:32px;cursor:pointer;font-size:1.1rem;">×</button></div>' +
            '<p style="font-size:.92rem;line-height:1.55;margin:14px 0 8px;">החדר שעיצבתם נאפה ב־Blender Cycles (שמש, שמיים, ספוטים) ואז נפתח כסיור שאפשר ללכת בו. ' +
            'אחרי האפייה אפשר לשנות צבע קיר, גוון רצפה ועוצמת אורות בלי לאפות שוב. Cycles לא רץ בדפדפן של המבקר.</p>' +
            (api
                ? '<p style="font-size:.88rem;line-height:1.5;background:#eef2ff;border-radius:10px;padding:10px 12px;margin:0 0 12px;">אפייה אונליין מחוברת. לחיצה אחת שולחת את החדר, מציגה התקדמות, ופותחת את הסיור. זמן משוער לחדר טיפוסי על מעבד: בערך 20–45 דקות (64 דגימות, מפות 1024–2048).</p>'
                : '<p style="font-size:.88rem;line-height:1.5;background:#f8fafc;border-radius:10px;padding:10px 12px;margin:0 0 12px;">שרת אפייה לא מוגדר, אז זו הדרך המקומית: להוריד חבילה ולהריץ Blender 4.2 אצלכם. <span dir="ltr">?bakeApi=http://host:8790</span></p>' +
                  '<ol style="margin:0 0 14px;padding:0 18px 0 0;font-size:.88rem;line-height:1.55;color:#334155;">' +
                  '<li>הורידו וחלצו.</li>' +
                  '<li dir="ltr" style="text-align:left;font-family:ui-monospace,monospace;font-size:.78rem;background:#0f172a;color:#e2e8f0;border-radius:8px;padding:8px;margin:6px 0;">blender -b --python blender/bake_room.py -- input output</li>' +
                  '<li>בתיקייה <bdi>output</bdi>: <span dir="ltr">python3 -m http.server</span></li></ol>') +
            '<div style="display:flex;flex-direction:column;gap:8px;">' +
            (api
                ? '<button type="button" id="walk-online" style="border:0;border-radius:10px;padding:11px 14px;background:#4f46e5;color:#fff;font:inherit;font-weight:700;cursor:pointer;">התחל אפייה ופתח את הסיור</button>'
                : '') +
            '<button type="button" id="walk-dl" style="border:' + (api ? '1px solid #e2e8f0;background:#fff;color:#0f172a' : '0;background:#4f46e5;color:#fff') + ';border-radius:10px;padding:11px 14px;font:inherit;font-weight:700;cursor:pointer;">' +
            (api ? 'הורדה מקומית במקום זאת (Blender אצלכם)' : 'הורדת חבילת אפייה (glTF + תאורה)') + '</button>' +
            '<button type="button" id="walk-sample" style="border:1px solid #e2e8f0;border-radius:10px;padding:10px 14px;background:#fff;font:inherit;font-weight:700;cursor:pointer;">פתיחת הסיור לדוגמה</button>' +
            '<button type="button" id="walk-open" style="border:1px solid #e2e8f0;border-radius:10px;padding:10px 14px;background:#fff;font:inherit;font-weight:700;cursor:pointer;">פתיחת סיור מקבצים אפויים</button>' +
            '</div>' +
            '<div id="walk-status" style="min-height:1.2em;margin-top:10px;font-size:.82rem;color:#64748b;"></div>' +
            '</div>';
        document.body.appendChild(wrap);
        wrap.addEventListener('click', function(e) { if (e.target === wrap) _closeDialog(); });
        wrap.querySelector('#walk-x').onclick = _closeDialog;
        wrap.querySelector('#walk-sample').onclick = function() { window.location.href = 'walkthrough.html?sample=1'; };
        wrap.querySelector('#walk-open').onclick = function() { window.location.href = 'walkthrough.html'; };
        const onlineBtn = wrap.querySelector('#walk-online');
        if (onlineBtn) onlineBtn.onclick = function() {
            const status = wrap.querySelector('#walk-status');
            onlineBtn.disabled = true;
            _bakeOnline(status).catch(function(e) {
                console.error('[walkthrough]', e);
                onlineBtn.disabled = false;
                status.textContent = '';
                alert('האפייה נכשלה: ' + (e && e.message ? e.message : e));
            });
        };
        wrap.querySelector('#walk-dl').onclick = function() {
            const status = wrap.querySelector('#walk-status');
            const btn = wrap.querySelector('#walk-dl');
            btn.disabled = true;
            status.textContent = 'אוסף את החדר ואת המרקמים…';
            _downloadPackage().then(function(summary) {
                status.textContent = 'החבילה ירדה. חלצו והריצו את Blender (ראו ההוראות למעלה).';
                btn.disabled = false;
                _toast('חבילת הסיור ירדה');
                console.log('[walkthrough] export', summary);
            }).catch(function(e) {
                console.error('[walkthrough]', e);
                btn.disabled = false;
                status.textContent = '';
                alert('הייצוא נכשל: ' + (e && e.message ? e.message : e));
            });
        };
    };
})();
