// ==========================================
// Cabinet Chat — Hebrew text → create/edit cabinets
// Prefer cheap Gemini agent (cabinet-agent) grounded on past projects;
// fall back to local slot-filling rules when offline / unsigned / AI fails.
// ==========================================
(function () {
'use strict';

var CHAT_OFFSET_VAR = '--cabinet-chat-offset';
var DEFAULT_DEPTH = 54;
var DEFAULT_HEIGHT = 240;
var FN_URL = 'https://meqxnsjycvfgfhdepguo.supabase.co/functions/v1/cabinet-agent';
var AI_ENABLED = true;

var HEB_NUM = {
    'אפס': 0, 'אחד': 1, 'אחת': 1, 'שניים': 2, 'שתיים': 2, 'שני': 2, 'שתים': 2,
    'שלוש': 3, 'שלושה': 3, 'ארבע': 4, 'ארבעה': 4, 'חמש': 5, 'חמישה': 5,
    'שש': 6, 'שישה': 6, 'שבע': 7, 'שבעה': 7, 'שמונה': 8, 'תשע': 9, 'תשעה': 9,
    'עשר': 10, 'עשרה': 10
};

var SESSION = null; // { intent, slots, asked }
var HISTORY = [];
var STORAGE_PREFIX = 'anycloset:cabinetChat:v1:';
var MAX_STORED_MSGS = 120;
var _storageKeyActive = null;
var _persistTimer = null;
/** Project id that current HISTORY belongs to ('draft' or uuid). */
var _chatProjectId = null;
/** Last lesson saved from a successful apply — used for reject/correct learning. */
var _lastLessonId = null;
var _lastLessonRequest = '';
var _pendingCorrection = false;
/** Notes from last apply (e.g. drawer count capped by cell height). */
var _lastApplyNotes = [];

function currentChatProjectId() {
    return (typeof window !== 'undefined' && window._currentProjectId)
        ? String(window._currentProjectId)
        : 'draft';
}

function storageKey() {
    return STORAGE_PREFIX + currentChatProjectId();
}

function persistChatNow() {
    try {
        var pid = currentChatProjectId();
        // Never write another project's messages into this project's bucket
        if (_chatProjectId && _chatProjectId !== pid) return;
        var key = storageKey();
        _storageKeyActive = key;
        _chatProjectId = pid;
        var payload = {
            projectId: pid,
            history: HISTORY.slice(-MAX_STORED_MSGS),
            session: SESSION,
            expanded: !!(document.getElementById('cabinet-chat') &&
                document.getElementById('cabinet-chat').classList.contains('expanded')),
            updatedAt: Date.now()
        };
        localStorage.setItem(key, JSON.stringify(payload));
    } catch (e) { /* quota / private mode */ }
}

function persistChat() {
    if (_persistTimer) clearTimeout(_persistTimer);
    _persistTimer = setTimeout(persistChatNow, 120);
}

function renderHistoryToDom() {
    var log = document.getElementById('cabinet-chat-log');
    if (!log) return;
    log.innerHTML = '';
    HISTORY.forEach(function (h) {
        if (!h || !h.text) return;
        var div = document.createElement('div');
        div.className = 'cab-chat-bubble cab-chat-' + (h.role === 'user' ? 'user' : 'bot');
        div.innerHTML = esc(h.text).replace(/\n/g, '<br>');
        log.appendChild(div);
    });
    log.scrollTop = log.scrollHeight;
    measureAndSetOffset();
}

function normalizeChatPayload(raw, expectProjectId) {
    if (!raw || !Array.isArray(raw.history) || !raw.history.length) return null;
    var pid = raw.projectId != null ? String(raw.projectId) : null;
    // Reject chat that belongs to a different project
    if (expectProjectId && pid && pid !== String(expectProjectId)) return null;
    return {
        projectId: pid || (expectProjectId ? String(expectProjectId) : null),
        history: raw.history.slice(-MAX_STORED_MSGS).map(function (h) {
            return { role: h.role === 'user' ? 'user' : 'bot', text: String(h.text || '') };
        }).filter(function (h) { return h.text; }),
        session: raw.session && typeof raw.session === 'object' ? raw.session : null,
        expanded: !!raw.expanded,
        updatedAt: Number(raw.updatedAt) || 0
    };
}

function exportChatState() {
    var pid = currentChatProjectId();
    // Only embed chat that actually belongs to the project being saved
    if (_chatProjectId && _chatProjectId !== pid) return null;
    if (!HISTORY.length) return null;
    return {
        projectId: pid,
        history: HISTORY.slice(-MAX_STORED_MSGS),
        session: SESSION,
        expanded: !!(document.getElementById('cabinet-chat') &&
            document.getElementById('cabinet-chat').classList.contains('expanded')),
        updatedAt: Date.now()
    };
}

function importChatState(payload, opts) {
    var pid = currentChatProjectId();
    var n = normalizeChatPayload(payload, pid);
    if (!n || !n.history.length) return false;
    HISTORY = n.history;
    SESSION = n.session;
    _chatProjectId = pid;
    renderHistoryToDom();
    // Always start collapsed when loading a project — user opens chat manually
    setExpanded(false);
    if (!(opts && opts.skipPersist)) persistChatNow();
    return true;
}

function clearChatMemory() {
    HISTORY = [];
    SESSION = null;
    _chatProjectId = null;
    renderHistoryToDom();
}

function restoreChat() {
    var pid = currentChatProjectId();
    var key = storageKey();
    _storageKeyActive = key;

    var local = null;
    try {
        local = normalizeChatPayload(JSON.parse(localStorage.getItem(key) || 'null'), pid);
    } catch (e) { local = null; }

    // Project snap chat — only if loaded for THIS project and stamped with matching projectId
    // (rejects cross-project leaks saved before projectId tagging)
    var fromProject = null;
    if (window._projectCabinetChatForId && String(window._projectCabinetChatForId) === pid) {
        var rawProj = window._projectCabinetChat;
        if (rawProj && rawProj.projectId && String(rawProj.projectId) === pid) {
            fromProject = normalizeChatPayload(rawProj, pid);
        }
    }

    var restored = local;
    if (fromProject && fromProject.history.length) {
        if (!local || !local.history.length || (fromProject.updatedAt || 0) >= (local.updatedAt || 0)) {
            restored = fromProject;
        }
    }

    if (restored && restored.history.length) {
        HISTORY = restored.history;
        SESSION = restored.session;
        _chatProjectId = pid;
        renderHistoryToDom();
        // Always start collapsed when opening/switching a project
        setExpanded(false);
        persistChatNow();
        return true;
    }

    clearChatMemory();
    _storageKeyActive = key;
    return false;
}

function ensureWelcome() {
    if (HISTORY.length) return;
    _chatProjectId = currentChatProjectId();
    appendBubble('bot', 'סוכן AI זול שלומד מפרויקטים קודמים — נסו: «ארון רוחב 275 גובה 270 עם תלייה ומדפים»');
}

function watchProjectChanges() {
    setInterval(function () {
        var key = storageKey();
        if (key === _storageKeyActive) return;
        // Project switched — do NOT persist old HISTORY into the new key
        if (window._projectCabinetChatForId &&
            String(window._projectCabinetChatForId) !== currentChatProjectId()) {
            window._projectCabinetChat = null;
            window._projectCabinetChatForId = null;
        }
        clearChatMemory();
        restoreChat();
        ensureWelcome();
    }, 400);
}

function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
        return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
}

function normalize(text) {
    return String(text || '')
        .replace(/[\u0591-\u05C7]/g, '')
        .replace(/[״"']/g, '')
        .replace(/\s+/g, ' ')
        .trim();
}

function parseHebNumberToken(tok) {
    if (!tok) return null;
    if (HEB_NUM[tok] != null) return HEB_NUM[tok];
    var n = parseFloat(String(tok).replace(',', '.'));
    return isFinite(n) ? n : null;
}

/** Extract numeric values; meters (≤12) → cm when clearly room/cabinet scale. */
function toCm(n, hintMeters) {
    if (n == null || !isFinite(n)) return null;
    if (hintMeters || (n > 0 && n <= 12 && String(n).indexOf('.') >= 0)) return Math.round(n * 100);
    if (hintMeters || (n > 0 && n <= 6 && Number.isInteger(n) === false)) return Math.round(n * 100);
    // bare small integers next to מטר
    return Math.round(n);
}

/** Labeled cabinet dim: unit, or values ≤12 → meters (גובה 2.66 / אורך 2.10). */
function parseCabinetDim(numStr, unit, kind) {
    var n = parseFloat(String(numStr).replace(',', '.'));
    if (!isFinite(n) || n <= 0) return null;
    if (unit && /מטר|מ'|מ\b|m\b|meter/i.test(unit)) return Math.round(n * 100);
    if (kind === 'depth') {
        if (n <= 2) return Math.round(n * 100);
        return Math.round(n);
    }
    // width / height / length — 2.66 or bare 3 → meters; 210 / 266 → cm
    if (n <= 12) return Math.round(n * 100);
    return Math.round(n);
}

/**
 * Split a message into per-cabinet blocks: "ארון 1: … ארון 2: …"
 * Returns null if fewer than 2 blocks.
 */
function splitCabinetBlocks(text) {
    var raw = String(text || '');
    var re = /(?:^|\n)\s*ארון\s*(\d+)\s*[:.\-–—]?\s*/gi;
    var hits = [];
    var m;
    while ((m = re.exec(raw))) {
        hits.push({ n: parseInt(m[1], 10), start: m.index, bodyStart: m.index + m[0].length });
    }
    if (hits.length < 2) {
        // Also: "ארון ראשון" / "הארון השני" light fallback — require numbered form
        return null;
    }
    var blocks = [];
    for (var i = 0; i < hits.length; i++) {
        var end = i + 1 < hits.length ? hits[i + 1].start : raw.length;
        var body = raw.slice(hits[i].bodyStart, end).trim();
        if (body) blocks.push({ index: hits[i].n, text: body });
    }
    return blocks.length >= 2 ? blocks : null;
}

function parseMultiCabinetSlots(text) {
    var blocks = splitCabinetBlocks(text);
    if (!blocks) return null;
    return blocks.map(function (b) {
        var slots = parseSlots(b.text);
        slots.name = 'ארון ' + b.index;
        return slots;
    });
}

function extractNumbers(text) {
    var out = [];
    var re = /(\d+(?:[.,]\d+)?)/g;
    var m;
    while ((m = re.exec(text))) {
        out.push({ value: parseFloat(m[1].replace(',', '.')), index: m.index, raw: m[1] });
    }
    return out;
}

function hasAny(text, words) {
    for (var i = 0; i < words.length; i++) {
        if (text.indexOf(words[i]) >= 0) return true;
    }
    return false;
}

function isCornerLanguage(text) {
    return hasAny(text, [
        'ארון פינתי', 'ארון פינה', 'פינתי מחובר', 'פינה מחוברת', 'בצורת L', 'צורת L',
        'כנף ימין', 'כנף שמאל', 'פינה ימין', 'פינה שמאל', 'יחידת פינה',
        'corner', 'L-shape', 'l shape'
    ]) || /פינ(?:ה|תי)/.test(text);
}

function detectIntent(text) {
    var t = text;
    if (SESSION && SESSION.awaiting) return 'answer';
    if (hasAny(t, ['בטל', 'ביטול', 'שכח מזה', 'תתחיל מחדש', 'איפוס שיחה'])) return 'cancel';
    if (hasAny(t, ['עזרה', 'מה אפשר', 'איך משתמשים']) || /^[?؟]\s*$/.test(t)) return 'help';
    // Corner / walk-in BEFORE create_many — "ארון 1 / ארון 2" on a corner means two arms, not two carts
    if (hasAny(t, ['חדר ארונות', 'חדר הלבשה', 'ווקינא', 'ווקיין', 'walk in', 'walkin', 'walk-in'])) return 'create_walkin';
    if (isCornerLanguage(t)) return 'create_corner';
    if (splitCabinetBlocks(text)) return 'create_many';
    if (hasAny(t, ['צור', 'תיצור', 'תעשה לי', 'ארון חדש', 'בנה', 'תבנה', 'תתחיל ארון'])) return 'create';
    if (hasAny(t, ['שנה', 'תשנה', 'עדכן', 'תעדכן', 'תוסיף', 'תוסיפי', 'תוריד', 'תורידי', 'תגדיל', 'תקטין', 'תשים'])) return 'edit';
    // Bare description without verb → create if no meaningful cabinet yet, else edit
    if (hasAny(t, ['ארון', 'עמודות', 'מגירות', 'דלתות', 'גובה', 'רוחב', 'אורך', 'עומק', 'חזית'])) {
        var cols = (typeof state !== 'undefined' && state.columns) ? state.columns.length : 0;
        var w = (typeof state !== 'undefined') ? (state.width || 0) : 0;
        if (!cols || w <= 0) return 'create';
        return 'edit';
    }
    return 'unknown';
}

function parseSlots(text) {
    var t = normalize(text).toLowerCase();
    // Keep Hebrew as-is for matching (toLowerCase doesn't hurt Hebrew)
    t = normalize(text);
    var slots = {};
    var nums = extractNumbers(t);

    // Explicit labeled dims (אורך = רוחב; 2.66 / 2.10 → מטרים)
    var m;
    m = t.match(/(?:רוחב|אורך|אורכו)\s*(?:של\s*)?(?:ל\s*[-–—]?\s*)?(\d+(?:[.,]\d+)?)\s*(ס"?מ|סמ|cm|מטר|מ'|מ|m)?/i);
    if (m) slots.width = parseCabinetDim(m[1], m[2], 'width');
    m = t.match(/גובה\s*(?:של\s*)?(?:הארונות?\s*)?(?:הוא\s*)?(?:ל\s*[-–—]?\s*)?(\d+(?:[.,]\d+)?)\s*(ס"?מ|סמ|cm|מטר|מ'|מ|m)?/i);
    if (m) slots.height = parseCabinetDim(m[1], m[2], 'height');
    m = t.match(/עומק\s*(?:של\s*)?(?:ל\s*[-–—]?\s*)?(\d+(?:[.,]\d+)?)\s*(ס"?מ|סמ|cm|מטר|מ'|מ|m)?/i);
    if (m) slots.depth = parseCabinetDim(m[1], m[2], 'depth');

    // Room "2 על 3 מטר" / "2x3 מ"
    m = t.match(/(\d+(?:[.,]\d+)?)\s*(?:על|x|×)\s*(\d+(?:[.,]\d+)?)\s*(מטר|מ'|מ\b)/i);
    if (m) {
        slots.roomW = Math.round(parseFloat(m[1].replace(',', '.')) * 100);
        slots.roomD = Math.round(parseFloat(m[2].replace(',', '.')) * 100);
    }

    // Pair dims "240 על 60" or "240x60x54" — wardrobe W×D or W×H heuristic
    // Corner / L: "300 על 240" = main arm × second arm (wingWidth), not W×H
    m = t.match(/(\d+(?:[.,]\d+)?)\s*(?:על|x|×)\s*(\d+(?:[.,]\d+)?)(?:\s*(?:על|x|×)\s*(\d+(?:[.,]\d+)?))?/i);
    if (m && slots.width == null) {
        var a = Math.round(parseFloat(m[1].replace(',', '.')));
        var b = Math.round(parseFloat(m[2].replace(',', '.')));
        var c = m[3] != null ? Math.round(parseFloat(m[3].replace(',', '.'))) : null;
        var cornerPair = isCornerLanguage(t) || (SESSION && SESSION.intent === 'create_corner');
        if (c != null) {
            // W × D × H or W × H × D — tallest is height
            var arr = [a, b, c].sort(function (x, y) { return x - y; });
            slots.depth = arr[0] <= 80 ? arr[0] : DEFAULT_DEPTH;
            slots.width = a >= 80 ? a : (b >= 80 ? b : a);
            slots.height = Math.max(a, b, c);
            if (slots.height < 100) slots.height = DEFAULT_HEIGHT;
        } else if (cornerPair && a >= 80 && b >= 80) {
            // Keep both walls; final center/wing assignment happens after
            // cornerDimsMode + blindCornerOn are known (see resolveCornerArmSizes).
            slots.cornerWallA = a;
            slots.cornerWallB = b;
            slots.width = a;
            slots.wingWidth = b;
        } else {
            // Two numbers: if one is typical depth (30–70) and other width (≥80) → W×D
            // if one is tall (≥180) → that is height
            if (Math.max(a, b) >= 180 && Math.min(a, b) >= 80) {
                slots.width = Math.min(a, b) < 180 ? Math.min(a, b) : a;
                slots.height = Math.max(a, b);
            } else if ((a >= 80 && b >= 25 && b <= 75) || (b >= 80 && a >= 25 && a <= 75)) {
                slots.width = a >= 80 ? a : b;
                slots.depth = a >= 80 ? b : a;
            } else if (a >= 80 || b >= 80) {
                slots.width = Math.max(a, b);
                if (Math.min(a, b) >= 100) slots.height = Math.min(a, b);
            }
        }
    }

    // Columns — with or without a number (bare "עמודות" → ask count later)
    m = t.match(/(\d+|שתיים|שני|שלוש|שלושה|ארבע|ארבעה|חמש|חמישה|שש|שישה)\s*עמוד(?:ות|ה)?/);
    if (m) {
        var cn = parseHebNumberToken(m[1]);
        if (cn != null) slots.columns = Math.max(1, Math.min(12, Math.round(cn)));
    }
    m = t.match(/עמוד(?:ות|ה)?\s*[:\-]?\s*(\d+)/);
    if (m) slots.columns = Math.max(1, Math.min(12, parseInt(m[1], 10)));
    if (slots.columns == null && /עמוד(?:ות|ה)/.test(t) &&
        !/עמוד(?:ות|ה)?\s*(?:של\s*)?(?:מדפ|תלי|מגיר)/.test(t) &&
        !/(?:מדפ|תלי|מגיר)\w*\s*עמוד/.test(t)) {
        slots.askColumns = true;
    }

    // Target cabinet in project: "בארון 2" / "ארון 1"
    m = t.match(/(?:ב)?ארון\s*(\d+)/);
    if (m) {
        var ti = parseInt(m[1], 10);
        if (ti >= 1 && ti <= 20) slots.targetCabinet = ti;
    }

    // Drawer kind (פנימיות / חיצוניות) — don't match bare words inside "חזיתות פנימיות"
    // "מלמטה" / "שיתחיל מלמטה" → external (visible under doors)
    if (hasAny(t, ['מגירות חיצוניות', 'מגירה חיצונית']) || /מגיר\w*.*מלמטה|מלמטה.*מגיר|שיתחיל(?:ו)?\s*מלמטה/.test(t)) {
        slots.drawerKind = 'external';
    } else if (hasAny(t, ['מגירות פנימיות', 'מגירה פנימית'])) {
        slots.drawerKind = 'internal';
    } else if (SESSION && SESSION.awaiting === 'drawerKind') {
        if (/חיצונ|חוץ|external/i.test(t)) slots.drawerKind = 'external';
        else if (/פנימ|פנים|internal/i.test(t)) slots.drawerKind = 'internal';
    }

    // Drawer count — "4 מגירות" / bare "מגירות" → ask count later
    m = t.match(/(\d+|שתיים|שני|שלוש|שלושה|ארבע|ארבעה|חמש|חמישה)\s*מגירות/);
    if (m) {
        var dn = parseHebNumberToken(m[1]);
        if (dn != null) slots.drawerCount = Math.max(1, Math.min(8, Math.round(dn)));
        slots.drawers = true;
    }
    if (hasAny(t, ['מגירות', 'מגירה'])) slots.drawers = true;
    if (hasAny(t, ['בלי מגירות', 'ללא מגירות'])) {
        slots.drawers = false;
        slots.drawerCount = 0;
        slots.drawerKind = null;
    }
    // "עמודת מגירות" / "עמודות מגירות" without count
    m = t.match(/(\d+|שתיים|שני|שלוש|שלושה|ארבע|ארבעה)\s*עמוד(?:ות|ה)?\s*(?:של\s*)?מגירות/);
    if (m) {
        var dcn = parseHebNumberToken(m[1]);
        if (dcn != null) slots.drawerColumns = Math.max(1, Math.min(6, Math.round(dcn)));
        slots.drawers = true;
    } else if (/עמוד(?:ות|ה)?\s*(?:של\s*)?מגירות|מגירות\s*ב\s*עמוד/.test(t)) {
        slots.drawers = true;
        slots.askDrawerColumns = true;
    }

    // Front style (before doors — "חזיתות פרופיל" is not a door request)
    if (hasAny(t, ['חזיתות פרופיל', 'פרופיל', 'מסגרת מלמין', 'חזית פרופיל'])) slots.frontFaceStyle = 'profile';
    else if (hasAny(t, ['חזיתות פנימיות', 'חזית פנימית'])) slots.frontStyle = 'internal';
    else if (hasAny(t, ['חזיתות חיצוניות', 'חזית חיצונית'])) slots.frontStyle = 'external';

    // Doors
    if (hasAny(t, ['בלי דלתות', 'ללא דלתות', 'בלי חזיתות', 'פתוח'])) slots.hasDoors = false;
    else if (hasAny(t, ['עם דלתות', 'דלתות', 'דלת'])) slots.hasDoors = true;
    else if (hasAny(t, ['חזיתות']) && !slots.frontFaceStyle && !slots.frontStyle) slots.hasDoors = true;

    // Content layout — "2 תלייה" / "ו2 תליה" = hanging column count
    m = t.match(/(?:ו)?\s*(\d+|שתיים|שני|שלוש|שלושה|ארבע|ארבעה)\s*תלי[יה]/);
    if (m) {
        var hn = parseHebNumberToken(m[1]);
        if (hn != null) {
            slots.hangingColumns = Math.max(1, Math.min(12, Math.round(hn)));
            slots.hanging = true;
        }
    }
    m = t.match(/(\d+|שתיים|שני|שלוש|שלושה|ארבע|ארבעה)\s*עמוד(?:ות|ה)?\s*(?:של\s*)?תלי[יה]/);
    if (m) {
        var hcn = parseHebNumberToken(m[1]);
        if (hcn != null) {
            slots.hangingColumns = Math.max(1, Math.min(12, Math.round(hcn)));
            slots.hanging = true;
        }
    } else if (/עמוד(?:ות|ה)?\s*(?:של\s*)?תלי[יה]/.test(t)) {
        slots.hanging = true;
        slots.askHangingColumns = true;
    }
    if (hasAny(t, ['תלייה', 'תליה', 'מוט', 'בגדים', 'מתלה'])) slots.hanging = true;

    // "כל השאר מדפים" / "השאר מדפים" / N מדפים
    if (hasAny(t, ['כל השאר מדפים', 'השאר מדפים', 'יתר מדפים', 'שאר מדפים'])) {
        slots.shelves = true;
        slots.restShelves = true;
    }
    m = t.match(/(\d+|שתיים|שני|שלוש|שלושה|ארבע|ארבעה)\s*עמוד(?:ות|ה)?\s*(?:של\s*)?מדפים/);
    if (m) {
        var sn = parseHebNumberToken(m[1]);
        if (sn != null) slots.shelfColumns = Math.max(1, Math.min(12, Math.round(sn)));
        slots.shelves = true;
    } else if (/עמוד(?:ות|ה)?\s*(?:של\s*)?מדפים/.test(t)) {
        slots.shelves = true;
        slots.askShelfColumns = true;
    }
    if (hasAny(t, ['מדפים', 'מדף'])) slots.shelves = true;
    if (hasAny(t, ['כוורת'])) slots.openCell = true;

    // Walk-in walls
    m = t.match(/(\d+|שלוש|שלושה|שתיים|שני|ארבע)\s*דפנות/);
    if (m) {
        var wn = parseHebNumberToken(m[1]);
        if (wn != null) slots.walls = Math.max(2, Math.min(4, Math.round(wn)));
    }
    if (hasAny(t, ['שלוש דפנות', '3 דפנות'])) slots.walls = 3;
    if (slots.walls == null && /דפנות|דופן/.test(t) && hasAny(t, ['חדר ארונות', 'חדר הלבשה', 'ווקינ', 'walk'])) {
        slots.askWalls = true;
    }

    // Corner side + style
    if (hasAny(t, ['פינה ימין', 'כנף ימין', 'ימין של הפינה', 'corner-right', 'corner right'])) slots.cornerSide = 'right';
    else if (hasAny(t, ['פינה שמאל', 'כנף שמאל', 'שמאל של הפינה', 'corner-left', 'corner left'])) slots.cornerSide = 'left';
    // Only explicit full-corner language — bare «ארון פינתי» must NOT auto-pick full_corner
    if (hasAny(t, ['פינה מלאה', 'יחידת L', 'full corner', 'full_corner', 'פינה נסתרת'])) slots.wingPos = 'full_corner';
    else if (hasAny(t, ['כנף קדמית', 'דופן קדמית', 'front'])) slots.wingPos = 'front';
    else if (hasAny(t, ['כנף צד', 'דופן צד', 'side wing', 'בלי יחידת L', 'בלי פינה מלאה'])) slots.wingPos = 'side';

    // Second arm / wing width: "כנף 160" / "זרוע 160" / "דופן שנייה 160"
    m = t.match(/(?:כנף|זרוע|דופן\s*שני(?:יה|ת)?|קיר\s*שני)\s*(?:של\s*)?(?:ל\s*[-–—]?\s*)?(\d+(?:[.,]\d+)?)\s*(ס"?מ|סמ|cm|מטר|מ'|מ|m)?/i);
    if (m) slots.wingWidth = parseCabinetDim(m[1], m[2], 'width');

    if (SESSION && SESSION.awaiting === 'cornerSide') {
        if (/ימין|right/i.test(t)) slots.cornerSide = 'right';
        else if (/שמאל|left/i.test(t)) slots.cornerSide = 'left';
    }
    if (SESSION && SESSION.awaiting === 'cornerDimsMode') {
        if (/קיר|חדר|מידות\s*החדר|כולל\s*קיר|כן/.test(t) && !/לא\s*קיר|לא\s*חדר|ארון\s*עצמ/.test(t)) {
            slots.cornerDimsMode = 'room';
        } else if (/ארון|כנף|מידות\s*הארון|לא|arms|cabinet/.test(t)) {
            slots.cornerDimsMode = 'arms';
        }
    }
    if (SESSION && SESSION.awaiting === 'blindCornerOn') {
        var wa = SESSION.slots && SESSION.slots.cornerWallA;
        var wb = SESSION.slots && SESSION.slots.cornerWallB;
        if (wa != null && (new RegExp(String(wa))).test(t)) slots.blindCornerOn = 'A';
        else if (wb != null && (new RegExp(String(wb))).test(t)) slots.blindCornerOn = 'B';
        else if (/ראשון|דופן\s*ראש|קיר\s*ראש|a\b|primary/i.test(t)) slots.blindCornerOn = 'A';
        else if (/שני|דופן\s*שני|קיר\s*שני|b\b|secondary/i.test(t)) slots.blindCornerOn = 'B';
        else if (/ארוך|גדול/.test(t) && wa != null && wb != null) {
            slots.blindCornerOn = wa >= wb ? 'A' : 'B';
        } else if (/קצר|קטן/.test(t) && wa != null && wb != null) {
            slots.blindCornerOn = wa < wb ? 'A' : 'B';
        }
    }
    // Free-text hints (even without awaiting)
    if (slots.cornerDimsMode == null) {
        if (/מידות\s*(?:של\s*)?(?:ה)?קיר|קירות\s*החדר|מידות\s*החדר|לפי\s*הקיר/.test(t)) slots.cornerDimsMode = 'room';
        else if (/מידות\s*(?:של\s*)?(?:ה)?ארון|מידות\s*הכנפ/.test(t)) slots.cornerDimsMode = 'arms';
    }
    if (slots.blindCornerOn == null && (slots.cornerWallA != null || slots.width != null)) {
        var a0 = slots.cornerWallA != null ? slots.cornerWallA : slots.width;
        var b0 = slots.cornerWallB != null ? slots.cornerWallB : slots.wingWidth;
        if (a0 != null && /פינה\s*נסתרת|יחידת\s*L|full\s*corner/.test(t)) {
            if ((new RegExp(String(a0))).test(t) && !(b0 != null && (new RegExp(String(b0))).test(t))) slots.blindCornerOn = 'A';
            else if (b0 != null && (new RegExp(String(b0))).test(t)) slots.blindCornerOn = 'B';
        }
    }
    if (SESSION && SESSION.awaiting === 'wingPos') {
        if (/מלאה|נסתרת|יחידת\s*L|full/i.test(t)) slots.wingPos = 'full_corner';
        else if (/קדמ|front/i.test(t)) slots.wingPos = 'front';
        else if (/צד|רגיל|בלי\s*L|side/i.test(t)) slots.wingPos = 'side';
    }
    if (SESSION && SESSION.awaiting === 'wingWidth' && nums.length === 1 && slots.wingWidth == null) {
        var ww = Math.round(nums[0].value);
        slots.wingWidth = ww <= 12 ? ww * 100 : ww;
    }
    if (SESSION && SESSION.awaiting === 'roomD' && nums.length === 1 && slots.roomD == null) {
        var rd = Math.round(nums[0].value);
        slots.roomD = rd <= 12 ? rd * 100 : rd;
    }

    // Lone height after "גובה … 270" already handled; if only one large number + גובה word nearby
    if (slots.height == null && /גובה/.test(t) && nums.length) {
        for (var i = 0; i < nums.length; i++) {
            if (nums[i].value >= 100 && nums[i].value <= 370) { slots.height = Math.round(nums[i].value); break; }
        }
    }

    // Answer mode: single number fills awaiting quantity/dim slot
    if (SESSION && SESSION.awaiting && nums.length === 1) {
        var onlyKeys = Object.keys(slots).filter(function (k) {
            return slots[k] != null && k !== 'askColumns' && k !== 'askHangingColumns' &&
                k !== 'askShelfColumns' && k !== 'askDrawerColumns' && k !== 'askWalls';
        });
        var bareAnswer = onlyKeys.length === 0;
        var awaitQty = /^(width|height|depth|columns|drawerCount|hangingColumns|shelfColumns|drawerColumns|walls)$/
            .test(SESSION.awaiting);
        if (bareAnswer || (awaitQty && slots[SESSION.awaiting] == null)) {
            var only = Math.round(nums[0].value);
            if (SESSION.awaiting === 'width') slots.width = only <= 12 ? only * 100 : only;
            else if (SESSION.awaiting === 'height') slots.height = only <= 12 ? only * 100 : only;
            else if (SESSION.awaiting === 'depth') slots.depth = only <= 3 ? only * 100 : only;
            else if (SESSION.awaiting === 'columns') slots.columns = Math.max(1, Math.min(12, only));
            else if (SESSION.awaiting === 'drawerCount') {
                slots.drawerCount = Math.max(1, Math.min(8, only));
                slots.drawers = true;
            } else if (SESSION.awaiting === 'hangingColumns') {
                slots.hangingColumns = Math.max(1, Math.min(12, only));
                slots.hanging = true;
            } else if (SESSION.awaiting === 'shelfColumns') {
                slots.shelfColumns = Math.max(1, Math.min(12, only));
                slots.shelves = true;
            } else if (SESSION.awaiting === 'drawerColumns') {
                slots.drawerColumns = Math.max(1, Math.min(6, only));
                slots.drawers = true;
            }             else if (SESSION.awaiting === 'walls') {
                slots.walls = Math.max(2, Math.min(4, only));
            } else if (SESSION.awaiting === 'wingWidth') {
                slots.wingWidth = only <= 12 ? only * 100 : only;
            } else if (SESSION.awaiting === 'roomD') {
                slots.roomD = only <= 12 ? only * 100 : only;
            } else if (SESSION.awaiting === 'roomW') {
                slots.roomW = only <= 12 ? only * 100 : only;
            } else if (SESSION.awaiting === 'hasDoors') {
                if (hasAny(t, ['כן', 'עם', 'בטח'])) slots.hasDoors = true;
                else if (hasAny(t, ['לא', 'בלי'])) slots.hasDoors = false;
            }
        }
    }
    // Yes/no answers
    if (SESSION && SESSION.awaiting === 'hasDoors') {
        if (hasAny(t, ['כן', 'עם דלתות', 'בטח'])) slots.hasDoors = true;
        if (hasAny(t, ['לא', 'בלי', 'פתוח'])) slots.hasDoors = false;
    }

    return slots;
}

function mergeSlots(base, extra) {
    var out = Object.assign({}, base || {});
    Object.keys(extra || {}).forEach(function (k) {
        if (extra[k] != null) out[k] = extra[k];
    });
    // Propagate shared answers into each cabinet in a multi-create session
    if (out.cabinets && Array.isArray(out.cabinets) && extra) {
        var prop = {};
        ['drawerKind', 'drawerCount', 'drawerColumns', 'hangingColumns', 'shelfColumns', 'columns'].forEach(function (k) {
            if (extra[k] != null) prop[k] = extra[k];
        });
        if (Object.keys(prop).length) {
            out.cabinets = out.cabinets.map(function (c) {
                return mergeSlots(c, prop);
            });
        }
    }
    return out;
}

/** Quantity / choice slots that must be asked when the user mentioned the feature without a number. */
function missingQuantities(slots) {
    var miss = [];
    if (!slots) return miss;
    if (slots.drawers && (slots.drawerCount == null || slots.drawerCount === '')) miss.push('drawerCount');
    if (slots.drawers && !slots.drawerKind) miss.push('drawerKind');
    if ((slots.askDrawerColumns || (slots.drawers && slots.drawerColumns === 0)) && slots.drawerColumns == null) {
        // only when explicitly asked for drawer-columns without a number
        if (slots.askDrawerColumns) miss.push('drawerColumns');
    }
    if (slots.askColumns && slots.columns == null) miss.push('columns');
    if (slots.askHangingColumns && slots.hangingColumns == null) miss.push('hangingColumns');
    if (slots.askShelfColumns && slots.shelfColumns == null) miss.push('shelfColumns');
    if (slots.askWalls && slots.walls == null) miss.push('walls');
    return miss;
}

function missingForCreate(slots) {
    var miss = [];
    if (slots.width == null) miss.push('width');
    if (slots.height == null) miss.push('height');
    return miss.concat(missingQuantities(slots));
}

function missingForWalkin(slots) {
    var miss = [];
    if (slots.roomW == null && slots.width == null) miss.push('roomW');
    if (slots.roomD == null && slots.wingWidth == null) miss.push('roomD');
    if (slots.height == null) miss.push('height');
    if (slots.walls == null) miss.push('walls');
    return miss.concat(missingQuantities(slots));
}

function missingForCorner(slots) {
    var miss = [];
    if (!slots.cornerSide) miss.push('cornerSide');
    if (slots.width == null && slots.roomW == null && slots.cornerWallA == null) miss.push('width');
    if (slots.wingWidth == null && slots.roomD == null && slots.cornerWallB == null) miss.push('wingWidth');
    if (slots.height == null) miss.push('height');
    // Never assume full_corner — ask how to connect the corner
    if (!slots.wingPos) miss.push('wingPos');
    // Two-wall corner: clarify room-vs-arms + which wall hosts the blind L
    var a = slots.cornerWallA != null ? slots.cornerWallA : (slots.width != null ? slots.width : slots.roomW);
    var b = slots.cornerWallB != null ? slots.cornerWallB : (slots.wingWidth != null ? slots.wingWidth : slots.roomD);
    if (a != null && b != null) {
        if (!slots.cornerWallA) slots.cornerWallA = a;
        if (!slots.cornerWallB) slots.cornerWallB = b;
        if (!slots.cornerDimsMode) miss.push('cornerDimsMode');
        if (!slots.blindCornerOn) miss.push('blindCornerOn');
    }
    return miss.concat(missingQuantities(slots));
}

function questionFor(slot) {
    var a = SESSION && SESSION.slots && SESSION.slots.cornerWallA;
    var b = SESSION && SESSION.slots && SESSION.slots.cornerWallB;
    switch (slot) {
        case 'width': return 'מה אורך הדופן הראשית (לאורך הקיר) בס״מ?';
        case 'height': return 'מה גובה הארון בס״מ?';
        case 'depth': return 'מה עומק הארון בס״מ? (ברירת מחדל 54)';
        case 'columns': return 'כמה עמודות?';
        case 'hasDoors': return 'עם דלתות? (כן / לא)';
        case 'drawerCount': return 'כמה מגירות?';
        case 'drawerColumns': return 'בכמה עמודות לשים מגירות?';
        case 'hangingColumns': return 'בכמה עמודות לשים תלייה?';
        case 'shelfColumns': return 'בכמה עמודות לשים מדפים?';
        case 'drawerKind': return 'המגירות פנימיות או חיצוניות?';
        case 'roomW': return 'מה רוחב החדר בס״מ (או במטרים, למשל 2.5)?';
        case 'roomD': return 'מה עומק החדר בס״מ (הקיר השני)?';
        case 'walls': return 'כמה דפנות לחדר הארונות? (2 = פינה / 3 = שלוש דפנות)';
        case 'cornerSide': return 'הפינה ימין או שמאל? (מבט מהחדר אל הארון)';
        case 'wingWidth': return 'מה אורך הדופן השנייה / הכנף בס״מ?';
        case 'wingPos': return 'איך לחבר את הפינה? פינה מלאה עם יחידת L / כנף צד רגילה / כנף קדמית';
        case 'cornerDimsMode':
            return (a != null && b != null)
                ? ('המידות ' + a + '×' + b + ' הן מידות הקירות של החדר (הארון צריך למלא אותן), או מידות הארונות/הכנפיים עצמם?')
                : 'המידות שציינת הן מידות הקירות של החדר, או מידות הארונות עצמם?';
        case 'blindCornerOn':
            return (a != null && b != null)
                ? ('הפינה הנסתרת (יחידת L) שייכת לארון שעל הקיר של ' + a + ' או לקיר של ' + b + '?')
                : 'על איזה קיר הפינה הנסתרת (יחידת L) — הדופן הראשית או הדופן השנייה?';
        default: return 'אפשר לפרט קצת יותר?';
    }
}

/**
 * Map two wall/arm lengths → center width + side-wing width for full_corner.
 * Room mode: the non-corner wall is (wall − depth of the corner wall’s run).
 * Side wing hosts the L: wing columns = blindWall − fcSize (total along that wall = wall).
 */
function resolveCornerArmSizes(slots) {
    var a = slots.cornerWallA != null ? slots.cornerWallA : slots.width;
    var b = slots.cornerWallB != null ? slots.cornerWallB : slots.wingWidth;
    if (a == null || b == null) {
        return {
            centerW: slots.width != null ? slots.width : slots.roomW,
            wingW: slots.wingWidth != null ? slots.wingWidth : slots.roomD
        };
    }
    var depth = slots.depth != null ? slots.depth : DEFAULT_DEPTH;
    var fcSize = 100;
    var wingPos = slots.wingPos || 'side';
    var room = slots.cornerDimsMode === 'room';
    var blindOnA = slots.blindCornerOn !== 'B';
    var blindWall = blindOnA ? a : b;
    var otherWall = blindOnA ? b : a;

    var centerW;
    var wingW;
    if (room) {
        // Other wall clears the depth of the run that hosts the blind corner
        centerW = Math.max(40, Math.round(otherWall - depth));
        // L sits on the blind wall: fcSize + wing columns = blindWall
        wingW = wingPos === 'full_corner'
            ? Math.max(40, Math.round(blindWall - fcSize))
            : Math.max(40, Math.round(blindWall));
    } else {
        centerW = otherWall;
        wingW = wingPos === 'full_corner'
            ? Math.max(40, Math.round(blindWall - fcSize))
            : blindWall;
    }
    return {
        centerW: centerW,
        wingW: wingW,
        blindWall: blindWall,
        otherWall: otherWall,
        room: room,
        fcSize: fcSize,
        depth: depth
    };
}

/** Target column width for זוג דלתות (double doors). Below ~55 the UI uses a single leaf. */
var TARGET_COL_CM = 80;
var MIN_DOUBLE_COL_CM = 65;

/** Max columns so average width stays double-door friendly. */
function maxColumnsForWidth(width) {
    var w = width || 160;
    return Math.max(1, Math.floor(w / MIN_DOUBLE_COL_CM));
}

/** Prefer ~80cm/col (זוג דלתות), never pack one skinny column per single door. */
function defaultColumns(width) {
    var w = width || 160;
    var n = Math.round(w / TARGET_COL_CM);
    return Math.max(1, Math.min(8, Math.min(n, maxColumnsForWidth(w))));
}

/**
 * Shrink hanging/shelf/column requests so the run stays wide enough for double doors.
 * Mutates slots.hangingColumns / columns when needed and notes the change.
 */
function clampColumnRolesToWidth(slots, width) {
    var maxN = maxColumnsForWidth(width);
    var drawerN = slots.drawers ? Math.max(1, slots.drawerColumns || 1) : 0;
    drawerN = Math.min(drawerN, maxN);
    if (slots.drawers) slots.drawerColumns = drawerN;

    var hangN = slots.hangingColumns != null ? slots.hangingColumns : 0;
    var shelfN = slots.shelfColumns != null ? slots.shelfColumns : 0;
    var restMin = (slots.restShelves || (slots.shelves && hangN > 0)) ? 1 : 0;
    var need = drawerN + hangN + Math.max(shelfN, restMin);

    if (slots.columns != null && slots.columns > maxN) {
        _lastApplyNotes.push('צמצמתי ל־' + maxN + ' עמודות (במקום ' + slots.columns + ') כדי שכל עמודה תהיה רחבה מספיק לזוג דלתות');
        slots.columns = maxN;
    }

    if (need > maxN) {
        var keep = maxN - drawerN;
        var newHang = Math.min(hangN, Math.max(hangN > 0 ? 1 : 0, keep - Math.max(shelfN, restMin)));
        if (slots.hangingColumns != null && newHang < hangN) {
            _lastApplyNotes.push('צמצמתי עמודות תלייה ל־' + newHang + ' (במקום ' + hangN + ') — עמודות רחבות עם זוג דלתות עדיפות על עמודה לכל דלת');
            slots.hangingColumns = newHang;
            hangN = newHang;
        }
        if (slots.shelfColumns != null && drawerN + hangN + shelfN > maxN) {
            slots.shelfColumns = Math.max(0, maxN - drawerN - hangN);
        }
    }
    return maxN;
}

function snapshotCurrentState() {
    var cols = (typeof state !== 'undefined' && state.columns) ? state.columns : [];
    var hang = 0, drawers = 0;
    cols.forEach(function (col) {
        if (!col || !col.compartments) return;
        var types = col.compartments.map(function (c) { return c && c.type; });
        if (types.indexOf('hanging') >= 0 || types.indexOf('hanging_double') >= 0) hang++;
        if (types.indexOf('internal_drawers') >= 0 || types.indexOf('external_drawers') >= 0) drawers++;
    });
    return {
        width: (typeof state !== 'undefined') ? state.width : null,
        height: (typeof state !== 'undefined') ? state.globalHeight : null,
        depth: (typeof state !== 'undefined') ? state.depth : null,
        columns: cols.length || 0,
        hasDoors: (typeof state !== 'undefined') ? !!state.hasDoors : true,
        frontFaceStyle: (typeof state !== 'undefined') ? (state.frontFaceStyle || 'solid') : 'solid',
        frontStyle: (typeof state !== 'undefined') ? (state.frontStyle || 'external') : 'external',
        hangingColumns: hang,
        drawerColumns: drawers,
        model: (typeof state !== 'undefined') ? (state.cabinetModel || 'linear') : 'linear',
        cartCount: (typeof state !== 'undefined' && state.orderCart) ? state.orderCart.length : 0
    };
}

function normalizeAiActions(actions) {
    var a = actions || {};
    var slots = {};
    ['width', 'height', 'depth', 'columns', 'hangingColumns', 'shelfColumns',
        'drawerCount', 'drawerColumns', 'walls', 'roomW', 'roomD', 'wingWidth', 'targetCabinet'].forEach(function (k) {
        if (a[k] != null && a[k] !== '' && isFinite(Number(a[k]))) slots[k] = Number(a[k]);
    });
    if (a.hasDoors === true || a.hasDoors === false) slots.hasDoors = a.hasDoors;
    if (a.hanging === true || a.hanging === false) slots.hanging = a.hanging;
    if (a.shelves === true || a.shelves === false) slots.shelves = a.shelves;
    if (a.restShelves === true) slots.restShelves = true;
    if (a.drawers === true || a.drawers === false) slots.drawers = a.drawers;
    if (a.drawerKind === 'internal' || a.drawerKind === 'external') slots.drawerKind = a.drawerKind;
    if (a.frontFaceStyle === 'profile' || a.frontFaceStyle === 'solid') slots.frontFaceStyle = a.frontFaceStyle;
    if (a.frontStyle === 'internal' || a.frontStyle === 'external') slots.frontStyle = a.frontStyle;
    // Corner / walk-in — must survive AI normalize or create_corner loops on cornerSide forever
    if (a.cornerSide === 'left' || a.cornerSide === 'right') slots.cornerSide = a.cornerSide;
    if (a.wingPos === 'full_corner' || a.wingPos === 'side' || a.wingPos === 'front') slots.wingPos = a.wingPos;
    if (a.rightWingPos === 'full_corner' || a.rightWingPos === 'side' || a.rightWingPos === 'front') slots.rightWingPos = a.rightWingPos;
    if (a.leftWingPos === 'full_corner' || a.leftWingPos === 'side' || a.leftWingPos === 'front') slots.leftWingPos = a.leftWingPos;
    if (a.cornerDimsMode === 'room' || a.cornerDimsMode === 'arms') slots.cornerDimsMode = a.cornerDimsMode;
    if (a.blindCornerOn === 'A' || a.blindCornerOn === 'B') slots.blindCornerOn = a.blindCornerOn;
    ['cornerWallA', 'cornerWallB'].forEach(function (k) {
        if (a[k] != null && a[k] !== '' && isFinite(Number(a[k]))) slots[k] = Number(a[k]);
    });
    // Explicit per-column template picks from the AI (ids or names)
    if (Array.isArray(a.columnTemplates)) {
        slots.columnTemplates = a.columnTemplates.map(function (x) {
            if (x == null) return null;
            if (typeof x === 'string' || typeof x === 'number') return String(x);
            if (typeof x === 'object') return x.templateId || x.id || x.templateName || x.name || null;
            return null;
        });
    }
    // Multi-cabinet batch from AI
    if (Array.isArray(a.cabinets) && a.cabinets.length >= 2) {
        slots.cabinets = a.cabinets.map(function (c, i) {
            var one = normalizeAiActions(c && typeof c === 'object' ? c : {});
            if (!one.name) one.name = (c && c.name) ? String(c.name) : ('ארון ' + (i + 1));
            return one;
        });
    }
    return slots;
}

function looksLikeNegativeFeedback(text) {
    var t = normalize(text);
    return /לא\s*(טוב|ככה|נכון|זה|מתאים)|תקן|תתקן|שנה\s*את|תשנה|בטל\s*את|לא\s*מה\s*ש|הפוך|מחדש\s*בלי/.test(t);
}

/** Recent user turns that led to this apply (for learning context). */
function collectRequestTranscript(fallbackMsg) {
    var parts = [];
    for (var i = HISTORY.length - 1; i >= 0 && parts.length < 6; i--) {
        var h = HISTORY[i];
        if (!h) continue;
        if (h.role === 'user') parts.unshift(String(h.text || '').slice(0, 400));
        else if (h.role === 'bot' && parts.length) break;
    }
    if (!parts.length && fallbackMsg) parts = [String(fallbackMsg).slice(0, 800)];
    return parts.join(' | ').slice(0, 1800);
}

function compactActionsForLesson(actions) {
    var a = actions || {};
    var out = {};
    Object.keys(a).forEach(function (k) {
        if (a[k] == null || a[k] === '') return;
        if (k === 'columnTemplates' && Array.isArray(a[k])) {
            out[k] = a[k].map(function (x) { return x == null ? null : String(x).slice(0, 40); });
            return;
        }
        out[k] = a[k];
    });
    return out;
}

function outcomeLineFromState() {
    var s = snapshotCurrentState();
    var bits = [];
    if (s.width) bits.push('W' + s.width);
    if (s.height) bits.push('H' + s.height);
    if (s.depth) bits.push('D' + s.depth);
    if (s.columns) bits.push(s.columns + 'עמודות');
    if (s.hangingColumns) bits.push(s.hangingColumns + 'תלייה');
    if (s.drawerColumns) bits.push(s.drawerColumns + 'מגירות');
    bits.push(s.hasDoors ? 'עם-דלתות' : 'בלי-דלתות');
    if (s.frontFaceStyle === 'profile') bits.push('פרופיל');
    return bits.join(' ').slice(0, 700);
}

async function markLastLessonRejected() {
    if (!_lastLessonId) return;
    var sb = window._supabase;
    if (!sb) return;
    try {
        await sb.from('cabinet_chat_lessons')
            .update({ feedback: 'rejected' })
            .eq('id', _lastLessonId);
        _pendingCorrection = true;
    } catch (e) {
        console.warn('[cabinet-chat] reject lesson:', e && e.message);
    }
}

async function recordLesson(opts) {
    var sb = window._supabase;
    if (!sb) return null;
    try {
        var session = (await sb.auth.getSession()).data.session;
        if (!session) return null;
        var row = {
            request: String(opts.request || '').slice(0, 2000),
            actions: compactActionsForLesson(opts.actions || {}),
            outcome: String(opts.outcome || '').slice(0, 800),
            feedback: opts.feedback || 'applied',
            kind: opts.kind || 'create'
        };
        var res = await sb.from('cabinet_chat_lessons').insert(row).select('id').single();
        if (res.error) {
            console.warn('[cabinet-chat] lesson save:', res.error.message);
            return null;
        }
        _lastLessonId = res.data && res.data.id;
        _lastLessonRequest = row.request;
        _pendingCorrection = false;
        return _lastLessonId;
    } catch (e) {
        console.warn('[cabinet-chat] lesson save:', e && e.message);
        return null;
    }
}

function learnFromSuccessfulApply(actions, intent) {
    var request = collectRequestTranscript(_lastLessonRequest);
    var kind = _pendingCorrection ? 'correction'
        : (intent === 'walkin' || intent === 'create_walkin') ? 'walkin'
            : (intent === 'corner' || intent === 'create_corner') ? 'corner'
                : (intent === 'edit') ? 'edit' : 'create';
    var feedback = _pendingCorrection ? 'corrected' : 'applied';
    // Fire-and-forget; don't block UI
    recordLesson({
        request: request,
        actions: actions,
        outcome: outcomeLineFromState(),
        kind: kind,
        feedback: feedback
    });
}

/** Remap mistaken create_many+walls/room into a single connected corner. */
function remapManyToCornerArms(actions) {
    if (!actions || !Array.isArray(actions.cabinets) || actions.cabinets.length < 2) return actions;
    var a = actions.cabinets[0] || {};
    var b = actions.cabinets[1] || {};
    var out = mergeSlots({}, actions);
    out.width = a.width != null ? a.width : actions.roomW;
    out.wingWidth = b.width != null ? b.width : actions.roomD;
    out.height = a.height != null ? a.height : (b.height != null ? b.height : actions.height);
    out.depth = a.depth != null ? a.depth : (b.depth != null ? b.depth : actions.depth);
    if (!out.cornerSide) out.cornerSide = actions.cornerSide || 'right';
    if (!out.wingPos) out.wingPos = actions.wingPos || null;
    // Prefer layout hints from first arm
    ['hasDoors', 'hanging', 'drawers', 'drawerKind', 'drawerCount', 'columns', 'hangingColumns'].forEach(function (k) {
        if (out[k] == null && a[k] != null) out[k] = a[k];
    });
    delete out.cabinets;
    return out;
}

function mapAiIntent(intent, actions) {
    if (intent === 'walkin' || intent === 'create_walkin') return 'create_walkin';
    if (intent === 'corner' || intent === 'create_corner') return 'create_corner';
    if (intent === 'edit') return 'edit';
    if (intent === 'cancel' || intent === 'help' || intent === 'clarify') return intent;
    // AI sometimes emits create_many + walls/room for an L corner — treat as connected corner
    if ((intent === 'create_many' || (actions && actions.cabinets && actions.cabinets.length >= 2)) &&
        actions && (actions.walls >= 2 || actions.roomW != null || actions.cornerSide || actions.wingPos === 'full_corner')) {
        return 'create_corner';
    }
    if (intent === 'create_many' || (actions && actions.cabinets && actions.cabinets.length >= 2)) return 'create_many';
    // If a corner session is already open, keep it even when the model says "create"
    if (SESSION && SESSION.intent === 'create_corner' &&
        (actions.cornerSide || actions.wingWidth != null || actions.wingPos || isCornerLanguage(JSON.stringify(actions)))) {
        return 'create_corner';
    }
    if (SESSION && SESSION.intent === 'create_corner') return 'create_corner';
    if (SESSION && SESSION.intent === 'create_walkin') return 'create_walkin';
    return 'create';
}

function missingForIntent(intent, slots) {
    if (intent === 'create_walkin') return missingForWalkin(slots);
    if (intent === 'create_corner') return missingForCorner(slots);
    if (intent === 'create_many') {
        var cabs = Array.isArray(slots && slots.cabinets) ? slots.cabinets
            : (Array.isArray(slots) ? slots : []);
        return missingForMany(cabs);
    }
    if (intent === 'edit' || intent === 'help' || intent === 'clarify' || intent === 'cancel') return [];
    return missingForCreate(slots);
}

function applyAiResult(data) {
    var intent = data.intent || 'create';
    var actions = normalizeAiActions(data.actions);
    // Keep prior clarifying answers + any local parse folded into data.actions by send()
    if (SESSION && SESSION.slots) actions = mergeSlots(SESSION.slots, actions);
    intent = mapAiIntent(intent, actions);
    if (intent === 'create_corner' && actions.cabinets && actions.cabinets.length >= 2) {
        actions = remapManyToCornerArms(actions);
    }
    // Do not invent full_corner — missingForCorner will ask wingPos

    if (intent === 'cancel') {
        SESSION = null;
        return { reply: data.reply || 'ביטלתי.' };
    }
    if (intent === 'help' || intent === 'clarify') {
        return { reply: data.reply || helpText() };
    }

    if (data.ready !== true) {
        var pendingIntent = intent;
        var merged = actions;
        var missEarly = missingForIntent(pendingIntent, merged);
        // AI said not ready but we already have everything → apply instead of looping
        if (!missEarly.length && (pendingIntent === 'create' || pendingIntent === 'create_corner' ||
            pendingIntent === 'create_walkin' || pendingIntent === 'create_many' || pendingIntent === 'edit')) {
            data = Object.assign({}, data, { ready: true });
        } else {
            var q = data.question || null;
            // Don't re-ask a slot that is already filled (e.g. cornerSide after «ימין»)
            if (q && merged[q] != null && q !== 'hasDoors') q = null;
            if (!q) q = missEarly[0] || null;
            SESSION = {
                intent: pendingIntent,
                slots: merged,
                awaiting: q,
                asked: ((SESSION && SESSION.asked) || []).concat(q ? [q] : []),
                fromAi: true
            };
            var askLine = q ? questionFor(q) : '';
            var reply = data.reply || askLine || helpText();
            // Avoid duplicating the same local question under a chatty AI reply
            if (askLine && reply.indexOf(askLine) === -1 && (!data.question || merged[data.question] != null)) {
                reply = (data.reply ? (data.reply + '\n') : '') + askLine;
            }
            return { reply: reply };
        }
    }

    SESSION = null;

    _lastApplyNotes = [];
    if (actions.targetCabinet != null) switchToTargetCabinet(actions.targetCabinet);

    var msg;
    if (intent === 'create_walkin') {
        var wMiss = missingForWalkin(actions);
        if (wMiss.length) {
            SESSION = { intent: 'create_walkin', slots: actions, awaiting: wMiss[0], asked: [wMiss[0]], fromAi: true };
            return { reply: (data.reply ? data.reply + '\n' : '') + questionFor(wMiss[0]) };
        }
        msg = applyWalkin(actions);
    } else if (intent === 'create_corner') {
        var cMiss = missingForCorner(actions);
        if (cMiss.length) {
            SESSION = { intent: 'create_corner', slots: actions, awaiting: cMiss[0], asked: [cMiss[0]], fromAi: true };
            return { reply: (data.reply ? data.reply + '\n' : '') + questionFor(cMiss[0]) };
        }
        msg = applyCorner(actions);
    } else if (intent === 'edit') {
        // Surgical drawers edit when AI asked for drawers on an existing cabinet
        var aiDrawersOnly = !!(actions.drawers || actions.drawerCount) &&
            !actions.hanging && actions.hangingColumns == null &&
            !actions.shelves && !actions.restShelves;
        if (aiDrawersOnly) {
            if (actions.drawerCount == null) {
                SESSION = { intent: 'edit', slots: actions, awaiting: 'drawerCount', asked: ['drawerCount'], fromAi: true };
                return { reply: (data.reply ? data.reply + '\n' : '') + questionFor('drawerCount') };
            }
            if (!actions.drawerKind) actions.drawerKind = 'external';
            msg = applyDrawersToOneColumn(actions);
        } else {
            msg = applyEdit(actions);
            if (!msg) msg = data.reply || 'לא זיהיתי שינוי לבצע.';
            else if (data.reply) msg = data.reply + '\n' + msg;
        }
    } else if (intent === 'create_many' || (actions.cabinets && actions.cabinets.length >= 2)) {
        var manyMiss = missingForMany(actions.cabinets);
        if (manyMiss.length) {
            SESSION = { intent: 'create_many', slots: actions, awaiting: manyMiss[0], asked: [manyMiss[0]], fromAi: true };
            return { reply: (data.reply ? data.reply + '\n' : '') + questionFor(manyMiss[0]) };
        }
        msg = applyCreateMany(actions.cabinets);
        if (data.reply) msg = data.reply + '\n' + msg;
        intent = 'create_many';
    } else {
        // create (default) — if missing critical dims, ask locally
        var miss = missingForCreate(actions);
        if (miss.length) {
            SESSION = { intent: 'create', slots: actions, awaiting: miss[0], asked: [miss[0]], fromAi: true };
            return { reply: (data.reply ? data.reply + '\n' : '') + questionFor(miss[0]) };
        }
        msg = applyCreateLinear(actions);
        if (data.reply) msg = data.reply;
    }
    msg = (msg || '') + takeApplyNotesSuffix();
    return { reply: msg, done: true, learnActions: actions, learnIntent: intent };
}

async function askCabinetAI(message) {
    var sb = window._supabase;
    if (!sb) throw new Error('no_supabase');
    var session = (await sb.auth.getSession()).data.session;
    if (!session) throw new Error('not_signed_in');
    var hist = HISTORY.slice(-8).map(function (h) {
        return { role: h.role === 'bot' ? 'assistant' : h.role, text: h.text };
    });
    // Drop the message we just appended as user (last) — server gets it as `message`
    if (hist.length && hist[hist.length - 1].role === 'user') hist = hist.slice(0, -1);
    var res = await fetch(FN_URL, {
        method: 'POST',
        headers: {
            'Content-Type': 'application/json',
            'Authorization': 'Bearer ' + session.access_token
        },
        body: JSON.stringify({
            message: message,
            current: snapshotCurrentState(),
            pending: SESSION ? { intent: SESSION.intent, slots: SESSION.slots, awaiting: SESSION.awaiting } : null,
            history: hist,
            columnTemplates: (typeof window._summarizeColumnTemplatesForAI === 'function')
                ? window._summarizeColumnTemplatesForAI()
                : []
        })
    });
    var data = await res.json().catch(function () { return {}; });
    if (!res.ok) throw new Error(data.error || ('http_' + res.status));
    return data;
}

function summarizeSlots(slots) {
    var parts = [];
    if (slots.cornerSide) parts.push(slots.cornerSide === 'left' ? 'פינה שמאל' : 'פינה ימין');
    if (slots.wingPos === 'full_corner') parts.push('פינה מלאה');
    if (slots.cornerDimsMode === 'room') parts.push('מידות קיר');
    else if (slots.cornerDimsMode === 'arms') parts.push('מידות ארון');
    if (slots.blindCornerOn && slots.cornerWallA != null && slots.cornerWallB != null) {
        parts.push('L על ' + (slots.blindCornerOn === 'B' ? slots.cornerWallB : slots.cornerWallA));
    }
    if (slots.width != null) parts.push('דופן ' + slots.width);
    if (slots.wingWidth != null) parts.push('כנף ' + slots.wingWidth);
    if (slots.roomW != null) parts.push('חדר רוחב ' + slots.roomW);
    if (slots.roomD != null) parts.push('חדר עומק ' + slots.roomD);
    if (slots.walls != null) parts.push(slots.walls + ' דפנות');
    if (slots.height != null) parts.push('גובה ' + slots.height);
    if (slots.depth != null) parts.push('עומק ' + slots.depth);
    if (slots.columns != null) parts.push(slots.columns + ' עמודות');
    if (slots.hasDoors === true) parts.push('עם דלתות');
    if (slots.hasDoors === false) parts.push('בלי דלתות');
    if (slots.frontFaceStyle === 'profile') parts.push('חזיתות פרופיל');
    else if (slots.frontStyle === 'internal') parts.push('חזיתות פנימיות');
    else if (slots.frontStyle === 'external') parts.push('חזיתות חיצוניות');
    if (slots.hangingColumns != null) parts.push(slots.hangingColumns + ' תלייה');
    else if (slots.hanging) parts.push('תלייה');
    if (slots.restShelves || slots.shelfColumns) parts.push('מדפים');
    else if (slots.shelves) parts.push('מדפים');
    if (slots.drawers) {
        var dk = slots.drawerKind === 'internal' ? 'פנימיות' : (slots.drawerKind === 'external' ? 'חיצוניות' : '');
        parts.push((slots.drawerCount ? (slots.drawerCount + ' ') : '') + 'מגירות' + (dk ? ' ' + dk : ''));
    }
    if (slots.walls) parts.push(slots.walls + ' דפנות');
    if (slots.roomW && slots.roomD) parts.push('חדר ' + (slots.roomW / 100) + '×' + (slots.roomD / 100) + ' מ׳');
    return parts.join(' · ');
}

function syncColumnUi(n) {
    var inp = document.getElementById('inp-columns');
    var val = document.getElementById('val-columns');
    if (inp) inp.value = n;
    if (val) val.innerText = String(n);
}

function applyDoorsToAllColumns(style) {
    if (!state.columns) return;
    state.hasDoors = true;
    var doorStyle = (state.frontFaceStyle === 'profile' || style === 'framed_melamine') ? 'framed_melamine' : (style || 'solid');
    if (doorStyle === 'framed_melamine') {
        var tooTall = false;
        state.columns.forEach(function (col) {
            if (!col || tooTall) return;
            var rows = (col.compartments && col.compartments.length) ? col.compartments.length : 1;
            var endRow = Math.max(0, rows - 1);
            var h = (typeof overlayDoorHeightCm === 'function') ? overlayDoorHeightCm(col, 0, endRow) : 0;
            if (typeof window._rejectFramedMelamineHeight === 'function' && window._rejectFramedMelamineHeight(h)) {
                tooTall = true;
            }
        });
        if (tooTall) {
            doorStyle = 'solid';
            _lastApplyNotes.push('מסגרת מלמין מוגבלת עד 240 ס"מ — הותקנו דלתות מלמין רגילות');
        }
    }
    state.columns.forEach(function (col) {
        if (!col) return;
        var rows = (col.compartments && col.compartments.length) ? col.compartments.length : 1;
        var endRow = Math.max(0, rows - 1);
        var type = (col.width || 0) >= 55 ? 'double' : 'left';
        col.doors = [{ startRow: 0, endRow: endRow, type: type, style: doorStyle }];
        // External drawers don't sit under overlay doors well — clear bottom drawer if full door
        (col.compartments || []).forEach(function (comp) {
            if (comp && comp.type === 'external_drawers') comp.type = 'empty';
        });
    });
}

function clearDoors() {
    state.hasDoors = false;
    (state.columns || []).forEach(function (col) {
        if (col) col.doors = [];
    });
}

/** Ensure column has at least `shelfCount` shelf boards → shelfCount+1 cells. */
function _ensureShelves(col, shelfCount) {
    if (!col) return;
    var n = Math.max(0, shelfCount | 0);
    if ((col.shelves || 0) < n || !(col.compartments && col.compartments.length > n)) {
        col.shelves = n;
        if (typeof distributeShelves === 'function') distributeShelves(col);
    }
}

function _clearCompExtras(comp) {
    if (!comp) return;
    delete comp.partition;
    delete comp.partitions;
    delete comp.subCells;
    delete comp.zoneDoorGroups;
    delete comp.count;
}

/** Hanging in lower cell(s) + empty shelf cells above (never full-height hanging alone). */
function _applyHangingWithShelves(col) {
    _ensureShelves(col, 2); // 3 cells: hanging bottom + 2 shelf zones above
    var comps = col.compartments || [];
    if (!comps.length) return;
    // Put hanging in the largest lower area: bottom cell only when 3+ cells,
    // or merge bottom two via leaving bottom hanging and middle empty→hanging if only 2
    var hangEnd = comps.length >= 3 ? 0 : 0;
    for (var r = 0; r < comps.length; r++) {
        comps[r] = comps[r] || { type: 'empty' };
        _clearCompExtras(comps[r]);
        if (r <= hangEnd) {
            comps[r].type = 'hanging';
        } else {
            comps[r].type = 'empty'; // shelf cell
        }
    }
}

/** Shelf-only column — several empty cells (= open shelves). */
function _applyShelvesOnly(col) {
    _ensureShelves(col, 3); // 4 shelf cells
    (col.compartments || []).forEach(function (comp) {
        if (!comp) return;
        _clearCompExtras(comp);
        comp.type = 'empty';
    });
}

/**
 * Size bottom cell so N drawers fit (same rules as the editor UI).
 * External: 1→5cm min, stack 12+(n-1)*12; Internal: 22+(n-1)*20.
 * Never call distributeShelves here — it would equal-space and undo the bottom height.
 */
function _sizeBottomCellForDrawers(col, neededH) {
    if (!col) return 0;
    var t = (typeof state !== 'undefined' && state.thickness) ? state.thickness : 1.8;
    var plinth = (typeof state !== 'undefined' && state.plinthHeight) ? state.plinthHeight : 10;
    var fo = col.floorOffset || 0;
    var startY = fo > 0 ? fo + t
        : (col.noPlinth ? t : ((col.type === 'desk') ? ((col.deskHeight || 0) + (col.deskClearance || 0) + t) : plinth + t));
    var shelfT = (typeof window._shelfThicknessCm === 'function') ? window._shelfThicknessCm(t) : t;
    var topInner = (col.height || (typeof state !== 'undefined' ? state.globalHeight : 240) || 240) - t;
    var avail = Math.max(0, topInner - startY);
    if (avail < 20) return 0;

    // Prefer exact needed height; leave at least ~40cm above when possible
    var bottomH = Math.min(neededH + 2, avail - 40);
    if (bottomH < neededH) bottomH = Math.min(neededH, avail - 25);
    if (bottomH < neededH) bottomH = Math.min(neededH, avail * 0.55);
    bottomH = Math.max(neededH, Math.min(bottomH, avail - 15));

    var y1 = Math.round((startY + bottomH + shelfT / 2) * 10) / 10;
    var aboveBottom = y1 + shelfT / 2;
    var aboveH = Math.max(0, topInner - aboveBottom);
    var y2 = Math.round((aboveBottom + aboveH / 2) * 10) / 10;
    if (y2 <= y1 + shelfT + 5) y2 = Math.round(Math.min(topInner - 5, y1 + Math.max(20, aboveH * 0.55)) * 10) / 10;

    col.shelvesY = [y1];
    if (y2 > y1 + 8 && y2 < topInner - 2) col.shelvesY.push(y2);
    col.shelves = col.shelvesY.length;

    var baseY = (typeof _columnBaseY === 'function') ? _columnBaseY(col, null) : plinth;
    if (typeof _syncCompartmentCount === 'function') {
        _syncCompartmentCount(col, baseY, t);
    } else {
        var nComps = col.shelves + 1;
        if (!col.compartments) col.compartments = [];
        while (col.compartments.length < nComps) col.compartments.push({ type: 'empty' });
        while (col.compartments.length > nComps) col.compartments.pop();
    }
    return bottomH;
}

/** Switch editor to cart cabinet N (1-based). Returns true if switched. */
function switchToTargetCabinet(oneBased) {
    if (oneBased == null || !isFinite(oneBased)) return false;
    var idx = Math.max(0, Math.round(oneBased) - 1);
    if (!state.orderCart || !state.orderCart[idx]) return false;
    if (state.editingCartIndex === idx) return true;
    if (typeof window._commitCurrentCabinetToCart === 'function') {
        try { window._commitCurrentCabinetToCart({ flash: false }); } catch (e) { /* ignore */ }
    }
    if (typeof window.editCartItem === 'function') {
        window.editCartItem(idx, { force: true });
        return true;
    }
    if (typeof window._editCartItemNow === 'function') {
        window._editCartItemNow(idx);
        return true;
    }
    return false;
}

/**
 * Add/replace drawers in one column only — keep other columns' interiors.
 * Prefer external when "מלמטה" so fronts are visible under doors.
 */
function applyDrawersToOneColumn(slots) {
    var cols = state.columns || [];
    if (!cols.length) return 'אין עמודות בארון.';
    var count = Math.max(1, Math.min(8, slots.drawerCount || 4));
    var kind = slots.drawerKind || 'external';
    var colIdx = 0;
    // Prefer an existing drawer column; else first column
    for (var i = 0; i < cols.length; i++) {
        var comps = cols[i] && cols[i].compartments;
        if (!comps) continue;
        var hasDr = comps.some(function (c) {
            return c && (c.type === 'external_drawers' || c.type === 'internal_drawers' || c.type === 'shoe_drawers');
        });
        if (hasDr) { colIdx = i; break; }
    }
    _applyDrawersColumn(cols[colIdx], count, kind);
    // Keep doors above external drawer stack
    if (state.hasDoors !== false) {
        applyDoorsForPlan({ drawers: true, drawerKind: kind }, true);
    }
    finishApply();
    var cellH = _cellHForRow(cols[colIdx], 0);
    var type = kind === 'internal' ? 'internal_drawers' : 'external_drawers';
    var actual = (cols[colIdx].compartments[0] && cols[colIdx].compartments[0].count) || 0;
    return 'שמתי ' + actual + ' מגירות ' + (kind === 'internal' ? 'פנימיות' : 'חיצוניות') +
        ' בעמודה ' + (colIdx + 1) + ' מלמטה' +
        (cellH ? (' (גובה תא ~' + Math.round(cellH) + ' ס״מ)') : '') +
        takeApplyNotesSuffix();
}

function _cellHForRow(col, row) {
    if (typeof window._compartmentBounds === 'function') {
        return Math.round(window._compartmentBounds(col, row).h * 100) / 100;
    }
    if (typeof window._cellHeight === 'function') return window._cellHeight(col, row);
    return 0;
}

function _clampDrawerCountToCell(cellH, type, requested) {
    var want = Math.max(1, Math.min(8, requested || 1));
    var maxC = (typeof window.calcMaxDrawerCount === 'function')
        ? window.calcMaxDrawerCount(cellH, type) : want;
    var minC = (typeof window.calcMinDrawerCount === 'function')
        ? window.calcMinDrawerCount(cellH, type) : (cellH >= 12 ? 1 : 0);
    if (minC < 1 || maxC < 1) return { count: 0, max: 0, need: (typeof window.minHeightForDrawerCount === 'function') ? window.minHeightForDrawerCount(want, type) : want * 12 };
    var applied = Math.max(minC, Math.min(want, maxC, 8));
    return {
        count: applied,
        max: maxC,
        need: (typeof window.minHeightForDrawerCount === 'function') ? window.minHeightForDrawerCount(want, type) : null,
        capped: applied < want
    };
}

/** Drawers in bottom cell + shelves above — sized & capped by real height rules. */
function _applyDrawersColumn(col, count, kind) {
    count = Math.max(1, Math.min(8, count || 3));
    kind = kind === 'internal' ? 'internal_drawers' : 'external_drawers';
    var needH = (typeof window.minHeightForDrawerCount === 'function')
        ? window.minHeightForDrawerCount(count, kind)
        : (kind === 'external_drawers' ? (count === 1 ? 5 : 12 + 12 * (count - 1)) : (22 + 20 * (count - 1)));

    _sizeBottomCellForDrawers(col, needH);
    var comps = col.compartments || [];
    if (!comps.length) {
        _ensureShelves(col, 2);
        comps = col.compartments || [];
    }
    var cellH = _cellHForRow(col, 0);
    var fit = _clampDrawerCountToCell(cellH, kind, count);
    if (fit.capped || fit.count < 1) {
        _lastApplyNotes.push(
            fit.count < 1
                ? ('לא ניתן לשים ' + count + ' מגירות — נדרש גובה תא של לפחות ' + (fit.need || '?') + ' ס״מ')
                : ('ביקשת ' + count + ' מגירות; בגובה התא (' + Math.round(cellH) + ' ס״מ) אפשר עד ' + fit.max + ' — התאמתי ל־' + fit.count)
        );
    }
    for (var r = 0; r < comps.length; r++) {
        comps[r] = comps[r] || { type: 'empty' };
        _clearCompExtras(comps[r]);
        if (r === 0 && fit.count >= 1) {
            comps[r].type = kind;
            comps[r].count = fit.count;
        } else {
            comps[r].type = 'empty';
        }
    }
}

/** Final safety pass — same clamp the shelf editor uses. */
function clampDrawersAfterApply() {
    (state.columns || []).forEach(function (col) {
        if (!col) return;
        if (typeof window._clampDrawerCompartments === 'function') {
            var t = state.thickness || 1.8;
            var baseY = (typeof _columnBaseY === 'function') ? _columnBaseY(col, null) : (state.plinthHeight || 10);
            window._clampDrawerCompartments(col, baseY, t);
            return;
        }
        (col.compartments || []).forEach(function (comp, r) {
            if (!comp || !(comp.type === 'external_drawers' || comp.type === 'internal_drawers' || comp.type === 'shoe_drawers')) return;
            var cellH = _cellHForRow(col, r);
            var fit = _clampDrawerCountToCell(cellH, comp.type, comp.count || 1);
            if (fit.count < 1) {
                comp.type = 'empty';
                delete comp.count;
            } else if (fit.capped) {
                if (fit.capped) {
                    _lastApplyNotes.push('התאמתי מגירות ל־' + fit.count + ' לפי גובה התא (' + Math.round(cellH) + ' ס״מ)');
                }
                comp.count = fit.count;
            }
        });
    });
}

/**
 * Assign column roles from slots:
 *  - drawer column(s) first
 *  - then hangingColumns (or all-with-shelves if hanging without count)
 *  - rest = shelves when restShelves / shelves requested
 */
function planColumnRoles(slots, numCols) {
    var roles = [];
    var i;
    for (i = 0; i < numCols; i++) roles.push('shelves'); // default smart: shelves not empty hanging

    var drawerN = slots.drawers ? Math.max(1, slots.drawerColumns || 1) : 0;
    var hangN = 0;
    if (slots.hangingColumns != null) hangN = slots.hangingColumns;
    else if (slots.hanging && !slots.restShelves && slots.shelfColumns == null) {
        // Vague "תלייה/בגדים" without counts → every column gets hanging+shelves above
        hangN = numCols - drawerN;
    } else if (slots.hanging) {
        hangN = Math.min(Math.max(1, Math.floor((numCols - drawerN) / 2)), numCols - drawerN);
    }

    if (slots.shelfColumns != null) {
        hangN = Math.min(hangN, Math.max(0, numCols - drawerN - slots.shelfColumns));
    }

    hangN = Math.max(0, Math.min(hangN, numCols - drawerN));
    drawerN = Math.max(0, Math.min(drawerN, numCols));

    var idx = 0;
    for (i = 0; i < drawerN && idx < numCols; i++, idx++) roles[idx] = 'drawers';
    for (i = 0; i < hangN && idx < numCols; i++, idx++) roles[idx] = 'hanging';
    for (; idx < numCols; idx++) roles[idx] = 'shelves';
    return roles;
}

function _findTemplateByIdOrName(ref) {
    if (!ref) return null;
    var list = (typeof window._listTemplates === 'function') ? (window._listTemplates('column') || []) : [];
    if (!list.length) return null;
    var s = String(ref).trim();
    var byId = list.find(function (t) { return t && t.id === s; });
    if (byId) return byId;
    var lower = s.toLowerCase();
    return list.find(function (t) {
        return t && String(t.name || '').trim().toLowerCase() === lower;
    }) || list.find(function (t) {
        return t && String(t.name || '').indexOf(s) >= 0;
    }) || null;
}

/**
 * Apply ready-made column templates as a starting point (not a hard lock).
 * slots.columnTemplates: id/name per column (null = freeform for that column).
 * Soft auto-match only when AI didn't specify an array at all.
 */
function applyColumnTemplatesFromSlots(slots) {
    var cols = state.columns || [];
    if (!cols.length) return [];
    var roles = planColumnRoles(slots, cols.length);
    var refs = Array.isArray(slots.columnTemplates) ? slots.columnTemplates : null;
    var aiChoseList = Array.isArray(slots.columnTemplates);
    var applied = [];
    var drawerOpts = { drawerKind: slots.drawerKind || null, drawerCount: slots.drawerCount || null };

    cols.forEach(function (col, i) {
        if (!col) return;
        var tpl = null;
        if (aiChoseList) {
            // Explicit AI pick (or null = leave freeform)
            if (refs[i]) tpl = _findTemplateByIdOrName(refs[i]);
        } else if (typeof window._matchColumnTemplateForRole === 'function') {
            // Soft suggestion only — templates inspire, freeform still fills gaps
            var match = window._matchColumnTemplateForRole(roles[i] || 'shelves', drawerOpts);
            if (match) tpl = _findTemplateByIdOrName(match.id);
        }
        if (!tpl || typeof window._applyColumnTemplateToCol !== 'function') return;
        window._applyColumnTemplateToCol(col, tpl);
        applied.push({ col: i, id: tpl.id, name: tpl.name || tpl.id, role: roles[i] });
    });
    return applied;
}

/** After templates: adapt drawer count/kind and fix roles that don't match the request. */
function adaptColumnsToRequest(slots, roles) {
    var cols = state.columns || [];
    if (!cols.length) return;
    var drawerCount = slots.drawerCount != null ? slots.drawerCount : null;
    var drawerKind = slots.drawerKind || null;
    var wantExt = drawerKind === 'external' ? 'external_drawers' : (drawerKind === 'internal' ? 'internal_drawers' : null);

    cols.forEach(function (col, i) {
        if (!col || !Array.isArray(col.compartments)) return;
        var role = (roles && roles[i]) || null;

        // Sync drawer stack to requested count/kind when this is a drawer column
        var drawerComp = col.compartments.find(function (c) {
            return c && (c.type === 'external_drawers' || c.type === 'internal_drawers' || c.type === 'shoe_drawers');
        });
        if (role === 'drawers' || drawerComp) {
            if (!drawerComp) {
                _applyDrawersColumn(col, drawerCount || 3, drawerKind || 'external');
                return;
            }
            if (wantExt) drawerComp.type = wantExt;
            if (drawerCount != null || drawerComp.count) {
                var idx = col.compartments.indexOf(drawerComp);
                var cellH = _cellHForRow(col, idx >= 0 ? idx : 0);
                var fit = _clampDrawerCountToCell(cellH, drawerComp.type, drawerCount != null ? drawerCount : drawerComp.count);
                if (fit.count < 1) {
                    drawerComp.type = 'empty';
                    delete drawerComp.count;
                } else {
                    if (fit.capped) {
                        _lastApplyNotes.push('ביקשת ' + (drawerCount || drawerComp.count) + ' מגירות; לפי גובה התא אפשר עד ' + fit.max + ' — שמתי ' + fit.count);
                    }
                    drawerComp.count = fit.count;
                }
            }
        }

        // If role is hanging but template had no hanging — upgrade
        if (role === 'hanging') {
            var hasHang = col.compartments.some(function (c) {
                return c && (c.type === 'hanging' || c.type === 'cross_hanging');
            });
            if (!hasHang) _applyHangingWithShelves(col);
        }

        // If plan says shelves-only but template brought hanging/drawers — rebuild shelves
        if (role === 'shelves') {
            var hasSpecial = col.compartments.some(function (c) {
                return c && c.type && c.type !== 'empty' && c.type !== 'open_cell';
            });
            if (hasSpecial) _applyShelvesOnly(col);
        }
    });
}

function applyInteriorPlan(slots) {
    var cols = state.columns || [];
    if (!cols.length) return;
    var roles = planColumnRoles(slots, cols.length);
    var drawerCount = slots.drawerCount || 3;
    var drawerKind = slots.drawerKind || 'external';

    // Templates as inspiration / starting point
    var applied = applyColumnTemplatesFromSlots(slots);
    var covered = {};
    applied.forEach(function (a) { covered[a.col] = true; });

    // Freeform for columns without a template
    cols.forEach(function (col, i) {
        if (!col || covered[i]) return;
        var role = roles[i] || 'shelves';
        if (role === 'drawers') _applyDrawersColumn(col, drawerCount, drawerKind);
        else if (role === 'hanging') _applyHangingWithShelves(col);
        else _applyShelvesOnly(col);
    });

    // Always adapt: drawer counts, kinds, missing hanging, etc.
    adaptColumnsToRequest(slots, roles);
}

function applyDoorsForPlan(slots, hasDoors) {
    if (!hasDoors) {
        clearDoors();
        return;
    }
    state.hasDoors = true;
    var doorStyle = state.frontFaceStyle === 'profile' ? 'framed_melamine' : 'solid';
    (state.columns || []).forEach(function (col) {
        if (!col || !col.compartments) return;
        var start = 0;
        var comps = col.compartments;
        // External drawers: doors only above the drawer stack
        if (comps[0] && comps[0].type === 'external_drawers') start = 1;
        var endRow = comps.length - 1;
        if (start > endRow) {
            col.doors = [];
            return;
        }
        var type = (col.width || 0) >= 55 ? 'double' : 'left';
        col.doors = [{ startRow: start, endRow: endRow, type: type, style: doorStyle }];
    });
}

function applyFrontStyles(slots) {
    if (slots.frontFaceStyle === 'profile') {
        var wing = typeof getWing === 'function' ? getWing() : state;
        var tallest = (typeof window._tallestFramedMelamineDoorCm === 'function')
            ? window._tallestFramedMelamineDoorCm(wing, { treatAllAsFramed: true })
            : 0;
        if (typeof window._rejectFramedMelamineHeight === 'function' &&
            window._rejectFramedMelamineHeight(tallest)) {
            _lastApplyNotes.push('חזיתות פרופיל / מסגרת מלמין מוגבלות עד 240 ס"מ גובה דלת');
            slots.frontFaceStyle = null;
        } else {
            state.frontFaceStyle = 'profile';
            if (typeof window._applyDoorStyleToAllFronts === 'function') {
                window._applyDoorStyleToAllFronts(wing, 'framed_melamine');
            }
        }
    } else if (slots.frontFaceStyle === 'solid') {
        state.frontFaceStyle = 'solid';
    }
    if (slots.frontStyle === 'internal' || slots.frontStyle === 'external') {
        state.frontStyle = slots.frontStyle;
        if ((state.plinthStyle || '') === 'legs') state.frontStyle = 'internal';
    }
    if (typeof window._syncPlinthFrontStyleUI === 'function') window._syncPlinthFrontStyleUI();
}

function finishApply() {
    clampDrawersAfterApply();
    if (typeof syncSidebarToWing === 'function') syncSidebarToWing();
    if (typeof buildCabinet === 'function') buildCabinet();
    if (typeof updateCameraView === 'function') updateCameraView();
    if (typeof calculatePrice === 'function') calculatePrice();
    if (typeof saveHistoryState === 'function') saveHistoryState();
}

function takeApplyNotesSuffix() {
    if (!_lastApplyNotes.length) return '';
    var note = '\n⚠️ ' + _lastApplyNotes.join('\n⚠️ ');
    _lastApplyNotes = [];
    return note;
}

function resolveColumnCount(slots, width) {
    var maxN = clampColumnRolesToWidth(slots, width);
    var drawerN = slots.drawers ? Math.max(1, slots.drawerColumns || 1) : 0;
    var hangN = slots.hangingColumns != null ? slots.hangingColumns : 0;
    var shelfN = slots.shelfColumns != null ? slots.shelfColumns : 0;
    var restMin = (slots.restShelves || (slots.shelves && hangN > 0)) ? 1 : 0;
    var fromLayout = Math.min(maxN, drawerN + hangN + Math.max(shelfN, restMin));
    var fromWidth = defaultColumns(width);
    var n;
    if (slots.columns != null) {
        n = Math.min(maxN, Math.max(1, slots.columns));
        // Don't inflate past width budget just because layout asked for more skinny cols
        if (fromLayout > n && fromLayout <= maxN) n = fromLayout;
    } else {
        n = Math.max(fromWidth, fromLayout || fromWidth);
        n = Math.min(maxN, n);
    }
    return Math.max(1, Math.min(8, n));
}

function setCabinetDisplayName(name) {
    if (!name) return;
    try {
        state.cabinetName = name;
        if (state.wings && state.wings.center) state.wings.center.cabinetName = name;
        var idx = state.editingCartIndex;
        if (idx >= 0 && state.orderCart && state.orderCart[idx]) {
            var item = state.orderCart[idx];
            if (item.spec) item.spec.customName = name;
            if (item.rawState) item.rawState.cabinetName = name;
        }
    } catch (e) { /* ignore */ }
}

function applyCreateLinear(slots) {
    if (typeof window._resetEditorToDefaultLinearCabinet === 'function') {
        window._resetEditorToDefaultLinearCabinet();
    } else if (typeof window.applyPreset === 'function') {
        window.applyPreset('linear');
    }

    var width = slots.width;
    var height = slots.height;
    var depth = slots.depth != null ? slots.depth : DEFAULT_DEPTH;
    var cols = resolveColumnCount(slots, width);
    var hasDoors = slots.hasDoors != null ? slots.hasDoors : true;

    if (typeof updateDim === 'function') {
        updateDim('width', 0, width);
        updateDim('height', 0, height);
        updateDim('depth', 0, depth);
    } else {
        state.width = width;
        state.globalHeight = height;
        state.depth = depth;
    }

    if (typeof distributeColumns === 'function') {
        distributeColumns(cols);
    } else if (typeof window._applyColumnCountChange === 'function') {
        window._applyColumnCountChange(cols, 'right', true);
    }
    syncColumnUi(cols);

    applyFrontStyles(slots);
    applyInteriorPlan(slots);
    applyDoorsForPlan(slots, hasDoors);
    if (slots.name) setCabinetDisplayName(slots.name);

    finishApply();
    var roles = planColumnRoles(slots, cols);
    var hangCols = roles.filter(function (r) { return r === 'hanging'; }).length;
    var shelfCols = roles.filter(function (r) { return r === 'shelves'; }).length;
    var label = slots.name ? (slots.name + ': ') : '';
    return 'יצרתי ' + label + summarizeSlots({
        width: width, height: height, depth: depth, columns: cols,
        hasDoors: hasDoors, frontFaceStyle: slots.frontFaceStyle, frontStyle: slots.frontStyle,
        hanging: hangCols > 0, hangingColumns: hangCols || null,
        shelves: shelfCols > 0, restShelves: shelfCols > 0,
        drawers: slots.drawers, drawerCount: slots.drawerCount, drawerKind: slots.drawerKind
    }) + takeApplyNotesSuffix();
}

/** Create several independent cart cabinets in the project (orderCart). */
function applyCreateMany(cabinets) {
    var list = (cabinets || []).filter(function (c) {
        return c && c.width != null && c.height != null;
    });
    if (list.length < 2) {
        if (list.length === 1) return applyCreateLinear(list[0]);
        return 'חסרים מידות לארונות. ציינו גובה ואורך/רוחב לכל ארון.';
    }
    var lines = [];
    list.forEach(function (slots, i) {
        if (i > 0 && typeof window.startNewCabinet === 'function') {
            window.startNewCabinet();
        }
        if (!slots.name) slots.name = 'ארון ' + (i + 1);
        lines.push(applyCreateLinear(slots));
    });
    // Commit last so project cart matches editor
    if (typeof window._commitCurrentCabinetToCart === 'function') {
        window._commitCurrentCabinetToCart({ flash: false });
    }
    if (typeof updateLeftSidebar === 'function') updateLeftSidebar({ scrollToActive: true });
    return 'יצרתי ' + list.length + ' ארונות בפרויקט:\n• ' + lines.join('\n• ');
}

function missingForMany(cabinets) {
    var list = cabinets || [];
    if (list.length < 2) return ['width'];
    for (var i = 0; i < list.length; i++) {
        var c = list[i] || {};
        if (c.width == null) return ['width'];
        if (c.height == null) return ['height'];
        var q = missingQuantities(c);
        if (q.length) return [q[0]];
    }
    return [];
}

function applyEdit(slots) {
    if (slots.targetCabinet != null) {
        switchToTargetCabinet(slots.targetCabinet);
    }

    // Drawers-only edit: don't wipe hanging/shelves on other columns
    var drawersOnly = !!(slots.drawers || slots.drawerCount || slots.drawerKind) &&
        !slots.hanging && slots.hangingColumns == null &&
        !slots.shelves && !slots.restShelves && slots.shelfColumns == null &&
        slots.width == null && slots.height == null && slots.depth == null && slots.columns == null;
    if (drawersOnly) {
        if (slots.drawerCount == null && slots.drawers) {
            // count still missing — ask instead of guessing
            return null;
        }
        if (!slots.drawerKind) slots.drawerKind = 'external';
        return applyDrawersToOneColumn(slots);
    }

    var changed = [];
    if (slots.width != null && typeof updateDim === 'function') {
        updateDim('width', 0, slots.width); changed.push('רוחב ' + slots.width);
    }
    if (slots.height != null && typeof updateDim === 'function') {
        updateDim('height', 0, slots.height); changed.push('גובה ' + slots.height);
    }
    if (slots.depth != null && typeof updateDim === 'function') {
        updateDim('depth', 0, slots.depth); changed.push('עומק ' + slots.depth);
    }
    if (slots.columns != null) {
        if (typeof window._applyColumnCountChange === 'function') {
            window._applyColumnCountChange(slots.columns, 'right', true);
        } else if (typeof _applyColumnCountChange === 'function') {
            _applyColumnCountChange(slots.columns, 'right', true);
        } else if (typeof distributeColumns === 'function') {
            distributeColumns(slots.columns);
        }
        syncColumnUi(slots.columns);
        changed.push(slots.columns + ' עמודות');
    }
    if (slots.frontFaceStyle || slots.frontStyle) {
        applyFrontStyles(slots);
        if (slots.frontFaceStyle === 'profile') changed.push('חזיתות פרופיל');
        else if (slots.frontStyle) changed.push(slots.frontStyle === 'internal' ? 'חזיתות פנימיות' : 'חזיתות חיצוניות');
    }
    var needsInterior = slots.hanging || slots.hangingColumns != null || slots.shelves ||
        slots.restShelves || slots.shelfColumns != null || slots.drawers || slots.drawerKind;
    if (needsInterior) {
        // If drawers mentioned with other layout changes — still prefer surgical drawer apply when no hanging/shelves counts
        if ((slots.drawers || slots.drawerCount) && !slots.hanging && slots.hangingColumns == null &&
            !slots.shelves && !slots.restShelves && slots.shelfColumns == null) {
            if (!slots.drawerKind) slots.drawerKind = 'external';
            var dMsg = applyDrawersToOneColumn(slots);
            changed.push(dMsg);
        } else {
            var editSlots = mergeSlots({
                hanging: true,
                shelves: true
            }, slots);
            if (!slots.hanging && slots.hangingColumns == null) delete editSlots.hanging;
            if (!slots.shelves && !slots.restShelves && slots.shelfColumns == null) delete editSlots.shelves;
            applyInteriorPlan(editSlots);
            if (slots.hangingColumns != null) changed.push(slots.hangingColumns + ' תלייה');
            else if (slots.hanging) changed.push('תלייה');
            if (slots.restShelves || slots.shelves) changed.push('מדפים');
            if (slots.drawers || slots.drawerKind) {
                changed.push((slots.drawerCount || '') + ' מגירות ' +
                    (slots.drawerKind === 'internal' ? 'פנימיות' : (slots.drawerKind === 'external' ? 'חיצוניות' : '')));
            }
            applyDoorsForPlan(editSlots, state.hasDoors !== false);
            finishApply();
        }
    }
    if (slots.hasDoors === true) {
        applyDoorsForPlan(slots, true);
        changed.push('דלתות');
        finishApply();
    } else if (slots.hasDoors === false) {
        clearDoors();
        changed.push('בלי דלתות');
        finishApply();
    }
    if (!changed.length) return null;
    // finishApply already called for interior paths that need it
    if (!(needsInterior || slots.hasDoors === true || slots.hasDoors === false)) finishApply();
    return 'עדכנתי: ' + changed.join(' · ') + takeApplyNotesSuffix();
}

function _hidePresetPositionMenu() {
    var ppm = document.getElementById('preset-position-menu');
    if (ppm) ppm.style.display = 'none';
}

function _setActiveWingWidth(side, widthCm) {
    if (widthCm == null || !(widthCm > 0) || typeof updateDim !== 'function') return;
    var prev = state.activeWing;
    state.activeWing = side;
    if (typeof window.switchWing === 'function') {
        try { window.switchWing(side); } catch (e) { state.activeWing = side; }
    }
    updateDim('width', 0, Math.min(600, Math.round(widthCm)));
    state.activeWing = prev || 'center';
}

function _setGlobalHeightDepth(slots) {
    var height = slots.height;
    var depth = slots.depth != null ? slots.depth : DEFAULT_DEPTH;
    state.activeWing = 'center';
    if (height != null && typeof updateDim === 'function') updateDim('height', 0, height);
    if (typeof updateDim === 'function') updateDim('depth', 0, depth);
    // Sync height to side wings when present
    ['left', 'right'].forEach(function (side) {
        if (!state.wings || !state.wings[side]) return;
        state.wings[side].globalHeight = height != null ? height : state.wings[side].globalHeight;
        if (depth != null) state.wings[side].depth = depth;
    });
}

function applyCorner(slots) {
    var side = slots.cornerSide === 'left' ? 'left' : 'right';
    var preset = side === 'left' ? 'corner-left' : 'corner-right';
    var wingPos = slots.wingPos || 'side';
    slots.wingPos = wingPos;
    var arms = resolveCornerArmSizes(slots);
    var mainW = arms.centerW;
    var wingW = arms.wingW;
    // Persist resolved sizes for learning / follow-up edits
    slots.width = mainW;
    slots.wingWidth = wingW;
    if (slots.depth == null) slots.depth = arms.depth || DEFAULT_DEPTH;

    if (typeof window.applyPreset !== 'function') {
        return 'לא הצלחתי להפעיל preset פינה במערכת.';
    }
    try {
        window.applyPreset(preset);
        if (typeof window.applyPresetPosition === 'function') {
            window.applyPresetPosition(wingPos);
        }
    } catch (e) {
        console.warn('[cabinet-chat] applyCorner preset:', e);
    }
    _hidePresetPositionMenu();

    _setGlobalHeightDepth(slots);
    if (mainW != null) _setActiveWingWidth('center', mainW);
    if (wingW != null) _setActiveWingWidth(side, wingW);
    // Full corner: 100cm L + two stacked double-hanging cells (not one full-height rod)
    if (wingPos === 'full_corner' && state.wings && state.wings[side]) {
        var fw = state.wings[side];
        if (!fw.fullCorner) fw.fullCorner = {};
        fw.fullCorner.size = arms.fcSize || 100;
        fw.fullCorner.shelves = 1;
        fw.fullCorner.shelvesY = [];
        fw.fullCorner.compartments = [
            { content: 'cross_hanging', door: 'empty' },
            { content: 'cross_hanging', door: 'empty' }
        ];
        if (typeof window._distributeFullCornerShelves === 'function') {
            window._distributeFullCornerShelves(fw);
        }
    }

    applyFrontStyles(slots);

    var hasDoors = slots.hasDoors != null ? slots.hasDoors : true;
    var wantInterior = !!(slots.hanging || slots.drawers || slots.shelves || slots.columns != null ||
        slots.hangingColumns != null || slots.drawerCount != null);
    if (wantInterior) {
        var maxCenter = maxColumnsForWidth(mainW || 200);
        var maxWing = (wingW != null && wingW > 40) ? maxColumnsForWidth(wingW) : 0;
        var hangTotal = slots.hangingColumns != null ? slots.hangingColumns
            : (slots.hanging ? Math.max(1, defaultColumns(mainW || 200) - 1) : 0);
        var drawerCols = slots.drawers ? Math.max(1, slots.drawerColumns || 1) : 0;
        // Budget columns across center + return for ~80cm double-door bays
        var colBudget = maxCenter + maxWing;
        var roleNeed = drawerCols + hangTotal;
        if (roleNeed > colBudget) {
            var oldHang = hangTotal;
            hangTotal = Math.max(hangTotal > 0 ? 1 : 0, colBudget - drawerCols);
            if (hangTotal < oldHang) {
                _lastApplyNotes.push('צמצמתי תלייה ל־' + hangTotal + ' עמודות רחבות (במקום ' + oldHang + ') עם זוג דלתות');
            }
        }
        // Prefer one hanging on the return wing when it has room; keep center double-door wide
        var wingHang = (maxWing > 0 && hangTotal >= 2) ? 1 : 0;
        if (wingHang && maxWing < 1) wingHang = 0;
        var centerHang = Math.max(0, hangTotal - wingHang);
        drawerCols = Math.min(drawerCols, Math.max(1, maxCenter - (centerHang > 0 ? 1 : 0)));
        var centerCols = Math.min(maxCenter, Math.max(drawerCols + centerHang, defaultColumns(mainW || 200)));
        centerCols = Math.max(1, Math.min(maxCenter, centerCols));
        // Fit hanging into chosen column count
        if (drawerCols + centerHang > centerCols) {
            centerHang = Math.max(0, centerCols - drawerCols);
        }

        function _wingPlan(sideId, colN, planSlots) {
            state.activeWing = sideId;
            if (typeof window.switchWing === 'function') {
                try { window.switchWing(sideId); } catch (eSw) { /* ignore */ }
            }
            if (typeof distributeColumns === 'function') distributeColumns(colN);
            else if (typeof window._applyColumnCountChange === 'function') {
                window._applyColumnCountChange(colN, 'right', true);
            }
            applyInteriorPlan(planSlots);
            applyDoorsForPlan(planSlots, hasDoors);
        }

        _wingPlan('center', centerCols, mergeSlots(mergeSlots({ hanging: centerHang > 0, shelves: true }, slots), {
            hangingColumns: centerHang || null,
            drawers: drawerCols > 0,
            drawerColumns: drawerCols || null,
            columns: centerCols
        }));

        if (state.wings && state.wings[side] && wingHang > 0 && maxWing > 0) {
            var wingCols = Math.min(maxWing, Math.max(1, wingHang));
            _wingPlan(side, wingCols, {
                hanging: true,
                hangingColumns: wingHang,
                shelves: true,
                drawers: false,
                hasDoors: hasDoors,
                columns: wingCols
            });
        }
        state.activeWing = 'center';
    } else if (hasDoors === false) {
        clearDoors();
    } else {
        state.activeWing = 'center';
        applyDoorsForPlan(slots, true);
    }
    if (slots.name) setCabinetDisplayName(slots.name);
    finishApply();

    var dimNote = '';
    if (arms.room && arms.blindWall != null && arms.otherWall != null) {
        dimNote = ' (קירות ' + arms.blindWall + '×' + arms.otherWall +
            ': פינה נסתרת על ' + arms.blindWall +
            ' → כנף L ' + wingW + ' + יחידה ' + (arms.fcSize || 100) +
            ', דופן שנייה ' + mainW + ' = ' + arms.otherWall + '−' + (arms.depth || DEFAULT_DEPTH) + ')';
    }
    return 'יצרתי ארון פינתי מחובר (' + (side === 'left' ? 'פינה שמאל' : 'פינה ימין') + ')' +
        (wingPos === 'full_corner' ? ' עם יחידת L' : '') +
        (mainW != null ? ', דופן ראשית ' + mainW : '') +
        (wingW != null ? ', כנף ' + wingW : '') +
        (slots.height != null ? ', גובה ' + slots.height : '') +
        dimNote +
        '. אפשר להמשיך לערוך כל כנף או לכתוב עוד הוראות.';
}

function applyWalkin(slots) {
    var roomW = slots.roomW != null ? slots.roomW : slots.width;
    var roomD = slots.roomD != null ? slots.roomD : slots.wingWidth;
    var walls = slots.walls != null ? slots.walls : 2;
    var rightPos = slots.rightWingPos || (walls >= 3 ? 'full_corner' : 'side');
    var leftPos = slots.leftWingPos || 'side';

    if (typeof window.applyPreset === 'function') {
        try {
            window.applyPreset('walkin');
            if (typeof window.setPendingWingPos === 'function') {
                window.setPendingWingPos('right', rightPos);
                window.setPendingWingPos('left', leftPos);
            }
        } catch (e) { /* ignore */ }
    }
    _hidePresetPositionMenu();

    if (roomW && typeof window._setRoomSize === 'function') {
        window._setRoomSize('width', roomW);
        if (roomD) window._setRoomSize('depth', roomD);
    }

    _setGlobalHeightDepth(slots);
    // Center along the longer wall; side wings take the return lengths
    if (roomW != null) _setActiveWingWidth('center', roomW);
    if (roomD != null) {
        _setActiveWingWidth('right', roomD);
        if (walls >= 3) _setActiveWingWidth('left', roomD);
        else if (state.wings && state.wings.left) _setActiveWingWidth('left', Math.min(roomD, roomW || roomD));
    }

    applyFrontStyles(slots);
    if (slots.hanging || slots.drawers || slots.shelves || slots.columns != null) {
        state.activeWing = 'center';
        applyInteriorPlan(mergeSlots({ hanging: true, shelves: true }, slots));
        applyDoorsForPlan(slots, slots.hasDoors != null ? slots.hasDoors : true);
    }
    if (slots.name) setCabinetDisplayName(slots.name);
    finishApply();
    return 'הגדרתי חדר ארונות' +
        (walls ? ' מ־' + walls + ' דפנות' : '') +
        (slots.height ? ', גובה ' + slots.height : '') +
        (roomW && roomD ? ', חדר ' + (roomW / 100) + '×' + (roomD / 100) + ' מ׳' : '') +
        '. אפשר להמשיך לערוך כל דופן בנפרד או לכתוב עוד הוראות.';
}

function helpText() {
    return 'כתבו בעברית מה תרצו — הסוכן לומד מפרויקטים ושיחות. דוגמאות:\n' +
        '• «ארון רוחב 275 גובה 270 עם תלייה ומדפים»\n' +
        '• «ארון פינתי ימין — דופן 200 וכנף 160 גובה 240» — ארון L מחובר\n' +
        '• «חדר ארונות 2×3 מטר גובה 270 עם 3 דפנות»\n' +
        '• «ארון 1: …» + «ארון 2: …» — כמה ארונות נפרדים בפרויקט\n' +
        '• «שנה עומק ל־55»\n' +
        'אם חסר מידע — אשאל.';
}

function absorbMultiAsCornerArms(slots, multi) {
    if (!multi || multi.length < 2) return slots;
    var a = multi[0] || {};
    var b = multi[1] || {};
    if (slots.width == null && a.width != null) slots.width = a.width;
    if (slots.wingWidth == null && b.width != null) slots.wingWidth = b.width;
    if (slots.height == null) slots.height = a.height != null ? a.height : b.height;
    if (slots.depth == null) slots.depth = a.depth != null ? a.depth : b.depth;
    ['hasDoors', 'hanging', 'drawers', 'drawerKind', 'drawerCount', 'columns'].forEach(function (k) {
        if (slots[k] == null && a[k] != null) slots[k] = a[k];
    });
    delete slots.cabinets;
    return slots;
}

function processMessage(raw) {
    var text = normalize(raw);
    if (!text) return { reply: 'כתבו מה תרצו ליצור או לשנות בארון.' };

    var intent = detectIntent(text);
    var slots = parseSlots(text);
    var multi = parseMultiCabinetSlots(raw);
    // Multi "ארון 1 / ארון 2" on corner/walk-in = two arms / two walls — not two cart items
    if (multi && multi.length >= 2) {
        if (intent === 'create_corner' || intent === 'create_walkin' ||
            (SESSION && (SESSION.intent === 'create_corner' || SESSION.intent === 'create_walkin'))) {
            slots = absorbMultiAsCornerArms(slots, multi);
            if (intent !== 'create_walkin' && intent !== 'create_corner') intent = 'create_corner';
        } else {
            slots.cabinets = multi;
            intent = 'create_many';
        }
    }

    if (intent === 'cancel') {
        SESSION = null;
        return { reply: 'ביטלתי. אפשר להתחיל מחדש מתי שתרצו.' };
    }
    if (intent === 'help') {
        return { reply: helpText() };
    }
    if (intent === 'unknown' && !SESSION) {
        return { reply: 'לא הבנתי לגמרי. ' + helpText() };
    }

    // Continue session
    if (SESSION && (intent === 'answer' || intent === 'unknown' || intent === SESSION.intent || intent === 'edit' ||
        intent === 'create' || intent === 'create_many' || intent === 'create_corner' || intent === 'create_walkin')) {
        SESSION.slots = mergeSlots(SESSION.slots, slots);
        slots = SESSION.slots;
        intent = SESSION.intent;
    }

    if (intent === 'create_many') {
        var cabs = slots.cabinets || multi;
        if (!cabs || cabs.length < 2) {
            return { reply: 'ציינו לפחות שני ארונות, למשל:\nארון 1: גובה 2.66 אורך 2.10 …\nארון 2: גובה 2.65 אורך 1.80 …' };
        }
        var missMany = missingForMany(cabs);
        if (missMany.length) {
            SESSION = { intent: 'create_many', slots: { cabinets: cabs }, awaiting: missMany[0], asked: (SESSION && SESSION.asked) || [] };
            SESSION.asked.push(missMany[0]);
            return { reply: 'הבנתי ' + cabs.length + ' ארונות.\n' + questionFor(missMany[0]) };
        }
        SESSION = null;
        var manyMsg = applyCreateMany(cabs);
        return { reply: manyMsg, done: true, learnActions: { cabinets: cabs }, learnIntent: 'create_many' };
    }

    if (intent === 'create' || intent === 'create_walkin' || intent === 'create_corner') {
        var miss = intent === 'create_walkin' ? missingForWalkin(slots)
            : (intent === 'create_corner' ? missingForCorner(slots) : missingForCreate(slots));
        if (miss.length) {
            SESSION = { intent: intent, slots: slots, awaiting: miss[0], asked: (SESSION && SESSION.asked) || [] };
            SESSION.asked.push(miss[0]);
            var known = summarizeSlots(slots);
            return {
                reply: (known ? ('הבנתי: ' + known + '.\n') : '') + questionFor(miss[0])
            };
        }
        SESSION = null;
        var msg = intent === 'create_walkin' ? applyWalkin(slots)
            : (intent === 'create_corner' ? applyCorner(slots) : applyCreateLinear(slots));
        return { reply: msg, done: true, learnActions: slots, learnIntent: intent };
    }

    if (intent === 'edit') {
        // If mid-create, treat as fill; else edit current
        if (SESSION && (SESSION.intent === 'create' || SESSION.intent === 'create_walkin' ||
            SESSION.intent === 'create_corner' || SESSION.intent === 'create_many')) {
            SESSION.slots = mergeSlots(SESSION.slots, slots);
            if (SESSION.intent === 'create_many') {
                var missM = missingForMany(SESSION.slots.cabinets);
                if (missM.length) {
                    SESSION.awaiting = missM[0];
                    return { reply: questionFor(missM[0]) };
                }
                var finMany = applyCreateMany(SESSION.slots.cabinets);
                var finManySlots = SESSION.slots;
                SESSION = null;
                return { reply: finMany, done: true, learnActions: finManySlots, learnIntent: 'create_many' };
            }
            var miss2 = SESSION.intent === 'create_walkin' ? missingForWalkin(SESSION.slots)
                : (SESSION.intent === 'create_corner' ? missingForCorner(SESSION.slots) : missingForCreate(SESSION.slots));
            if (miss2.length) {
                SESSION.awaiting = miss2[0];
                return { reply: questionFor(miss2[0]) };
            }
            var finIntent = SESSION.intent;
            var finSlots = SESSION.slots;
            var fin = finIntent === 'create_walkin' ? applyWalkin(finSlots)
                : (finIntent === 'create_corner' ? applyCorner(finSlots) : applyCreateLinear(finSlots));
            SESSION = null;
            return { reply: fin, done: true, learnActions: finSlots, learnIntent: finIntent };
        }
        var editMsg = applyEdit(slots);
        if (!editMsg) {
            return { reply: 'מה לשנות? למשל: «שנה רוחב ל־200», «4 עמודות», «חזיתות פרופיל».' };
        }
        return { reply: editMsg, done: true, learnActions: slots, learnIntent: 'edit' };
    }

    return { reply: 'לא הצלחתי לבצע. ' + helpText() };
}

// ── UI ──────────────────────────────────────────────────────────────────────

function setOffset(px) {
    document.documentElement.style.setProperty(CHAT_OFFSET_VAR, Math.max(0, px || 0) + 'px');
    document.body.classList.add('has-cabinet-chat');
}

var _chatOffsetBusy = false;
var _lastChatOffsetH = -1;
function measureAndSetOffset() {
    // Guard: we dispatch window 'resize' below, and also listen to it — avoid infinite recursion
    if (_chatOffsetBusy) return;
    var root = document.getElementById('cabinet-chat');
    if (!root) return;
    var h = Math.ceil(root.getBoundingClientRect().height || 0);
    if (h === _lastChatOffsetH) return;
    _lastChatOffsetH = h;
    _chatOffsetBusy = true;
    try {
        setOffset(h);
        // Notify Three.js that the canvas area changed height
        try { window.dispatchEvent(new Event('resize')); } catch (e) { /* ignore */ }
    } finally {
        _chatOffsetBusy = false;
    }
}

/** Put chat under the 3D viewport (same column as #canvas-container), not floating on body. */
function ensureViewportStack() {
    var canvas = document.getElementById('canvas-container');
    if (!canvas) return null;
    var stack = document.getElementById('cabinet-viewport-stack');
    if (stack && stack.contains(canvas)) return stack;
    stack = document.createElement('div');
    stack.id = 'cabinet-viewport-stack';
    var parent = canvas.parentNode;
    if (!parent) return null;
    parent.insertBefore(stack, canvas);
    stack.appendChild(canvas);
    return stack;
}

function appendBubble(role, text, skipPersist) {
    var log = document.getElementById('cabinet-chat-log');
    if (!log) return;
    var div = document.createElement('div');
    div.className = 'cab-chat-bubble cab-chat-' + role;
    div.innerHTML = esc(text).replace(/\n/g, '<br>');
    log.appendChild(div);
    log.scrollTop = log.scrollHeight;
    HISTORY.push({ role: role, text: text });
    if (HISTORY.length > MAX_STORED_MSGS) HISTORY = HISTORY.slice(-MAX_STORED_MSGS);
    measureAndSetOffset();
    if (!skipPersist) persistChat();
}

function setExpanded(on) {
    var root = document.getElementById('cabinet-chat');
    if (!root) return;
    root.classList.toggle('expanded', !!on);
    // Expanded log changes dock height → reflow 3D canvas
    requestAnimationFrame(measureAndSetOffset);
    persistChat();
}

async function send() {
    var input = document.getElementById('cabinet-chat-input');
    if (!input) return;
    var text = input.value;
    input.value = '';
    if (!normalize(text)) return;
    setExpanded(true);
    appendBubble('user', text);
    var thinking = document.getElementById('cabinet-chat-status');
    if (thinking) thinking.textContent = 'חושב…';
    var sendBtn = document.getElementById('cabinet-chat-send');
    if (sendBtn) sendBtn.disabled = true;

    // Soft signal: user rejected previous result → don't reinforce that lesson
    if (looksLikeNegativeFeedback(text)) {
        markLastLessonRejected();
    }

    // Ensure column templates are loaded before AI / local matching
    try {
        if (typeof window._refreshTemplates === 'function') await window._refreshTemplates('column');
    } catch (eTpl) { /* ignore */ }

    var result = null;
    var localSlots = parseSlots(text);

    // Clarifying answers («ימין», «6», …): resolve locally so AI can't re-ask forever
    if (SESSION && SESSION.awaiting) {
        try {
            result = processMessage(text);
        } catch (ansErr) {
            console.warn('[cabinet-chat] local answer:', ansErr && ansErr.message);
            result = null;
        }
    }

    // Prefer AI agent when signed in; fall back to local rules.
    if (!result && AI_ENABLED) {
        try {
            var ai = await askCabinetAI(text);
            // Fold deterministic local extraction into AI actions (cornerSide / wingWidth / dims)
            ai.actions = mergeSlots(localSlots, normalizeAiActions(ai.actions || {}));
            // Keep corner intent if the user clearly asked for a corner
            if (isCornerLanguage(text) && (!ai.intent || ai.intent === 'create' || ai.intent === 'clarify')) {
                ai.intent = 'corner';
            }
            result = applyAiResult(ai);
        } catch (aiErr) {
            console.warn('[cabinet-chat] AI fallback:', aiErr && aiErr.message);
            // cancel/help still work locally even without AI
        }
    }
    if (!result) {
        try {
            result = processMessage(text);
        } catch (err) {
            console.error('[cabinet-chat]', err);
            result = { reply: 'משהו השתבש בביצוע. נסו לנסח אחרת או לפרק לבקשה קצרה יותר.' };
        }
    }

    if (thinking) thinking.textContent = '';
    if (sendBtn) sendBtn.disabled = false;
    appendBubble('bot', result.reply || 'בוצע.');
    persistChatNow();
    if (result.done) {
        if (result.learnActions) learnFromSuccessfulApply(result.learnActions, result.learnIntent || 'create');
        setTimeout(function () { measureAndSetOffset(); }, 50);
    }
}

function injectUi() {
    if (document.getElementById('cabinet-chat')) return;
    if (!document.getElementById('canvas-container')) return;

    var stack = ensureViewportStack();
    if (!stack) return;

    var wrap = document.createElement('div');
    wrap.id = 'cabinet-chat';
    wrap.setAttribute('dir', 'rtl');
    wrap.innerHTML =
        '<div id="cabinet-chat-log" class="cab-chat-log" aria-live="polite"></div>' +
        '<div class="cab-chat-row">' +
        '  <button type="button" id="cabinet-chat-toggle" class="cab-chat-toggle" title="הרחב/כווץ" aria-label="הרחב צ׳אט"><i class="fa-solid fa-comments"></i></button>' +
        '  <input id="cabinet-chat-input" type="text" autocomplete="off" placeholder="תארו ארון או שינוי… למשל: ארון 240×60 גובה 270 עם 4 עמודות" />' +
        '  <button type="button" id="cabinet-chat-send" class="cab-chat-send" title="שלח" aria-label="שלח"><i class="fa-solid fa-paper-plane"></i></button>' +
        '</div>' +
        '<div id="cabinet-chat-status" class="cab-chat-status"></div>';
    stack.appendChild(wrap);
    document.body.classList.add('has-cabinet-chat');

    document.getElementById('cabinet-chat-send').addEventListener('click', send);
    document.getElementById('cabinet-chat-input').addEventListener('keydown', function (e) {
        if (e.key === 'Enter') { e.preventDefault(); send(); }
    });
    document.getElementById('cabinet-chat-input').addEventListener('focus', function () {
        setExpanded(true);
    });
    document.getElementById('cabinet-chat-toggle').addEventListener('click', function () {
        var root = document.getElementById('cabinet-chat');
        setExpanded(!(root && root.classList.contains('expanded')));
    });

    window.addEventListener('resize', measureAndSetOffset);
    // After layout settles (stack wrap + chat height), resize the 3D view
    requestAnimationFrame(function () {
        measureAndSetOffset();
        setTimeout(measureAndSetOffset, 80);
    });

    restoreChat();
    ensureWelcome();
    watchProjectChanges();

    // Flush on page hide so refreshes don't drop the last reply
    document.addEventListener('visibilitychange', function () {
        if (document.visibilityState === 'hidden') persistChatNow();
    });
    window.addEventListener('beforeunload', persistChatNow);
}

function injectStyles() {
    if (document.getElementById('cabinet-chat-styles')) return;
    var st = document.createElement('style');
    st.id = 'cabinet-chat-styles';
    st.textContent =
        ':root{' + CHAT_OFFSET_VAR + ':0px}' +
        /* Viewport column: 3D on top, chat docked underneath */
        '#cabinet-viewport-stack{flex:1 1 auto;order:2;display:flex;flex-direction:column;' +
        'min-width:0;min-height:0;height:100%;position:relative;overflow:hidden}' +
        '#cabinet-viewport-stack #canvas-container{flex:1 1 auto;order:unset;min-height:0;min-width:0;width:100%}' +
        '#cabinet-chat{flex:0 0 auto;position:relative;z-index:30;left:auto;right:auto;bottom:auto;' +
        'display:flex;flex-direction:column;gap:0;pointer-events:auto;font-family:inherit;direction:rtl;' +
        'background:var(--bg-sidebar,#fff);border-top:1px solid var(--border,#e2e8f0);' +
        'box-shadow:0 -4px 18px rgba(15,23,42,.06);padding:8px 10px 10px}' +
        '#cabinet-chat .cab-chat-log{display:none;max-height:min(22vh,180px);overflow-y:auto;padding:4px 2px 8px;' +
        'flex-direction:column;gap:6px}' +
        '#cabinet-chat.expanded .cab-chat-log{display:flex}' +
        '.cab-chat-bubble{max-width:92%;padding:8px 12px;border-radius:12px;font-size:.86rem;line-height:1.45;' +
        'box-shadow:0 2px 8px rgba(15,23,42,.06)}' +
        '.cab-chat-bot{align-self:flex-start;background:#f8fafc;border:1px solid rgba(30,58,95,.1);color:#1e293b}' +
        '.cab-chat-user{align-self:flex-end;background:linear-gradient(135deg,#1e3a5f,#2563eb);color:#fff}' +
        '.cab-chat-row{display:flex;align-items:center;gap:8px;background:var(--bg-light,#f8fafc);' +
        'border:1px solid var(--border,#e2e8f0);border-radius:12px;padding:4px 6px 4px 4px}' +
        '#cabinet-chat-input{flex:1;border:none;outline:none;background:transparent;font:inherit;font-size:.9rem;' +
        'padding:8px 6px;min-width:0;color:#0f172a}' +
        '#cabinet-chat-input::placeholder{color:#94a3b8}' +
        '.cab-chat-send,.cab-chat-toggle{width:38px;height:38px;border:none;border-radius:10px;cursor:pointer;' +
        'display:inline-flex;align-items:center;justify-content:center;flex-shrink:0}' +
        '.cab-chat-send{background:linear-gradient(135deg,#1e3a5f,#2563eb);color:#fff}' +
        '.cab-chat-toggle{background:rgba(30,58,95,.08);color:#1e3a5f}' +
        '.cab-chat-status{min-height:0;font-size:.75rem;color:#64748b;padding:2px 8px 0}' +
        /* Float buttons sit above the docked chat (not on top of it) */
        'body.has-cabinet-chat #btn-help-chat{bottom:calc(var(' + CHAT_OFFSET_VAR + ',64px) + 14px)!important;' +
        'transition:bottom .15s ease,transform .15s,box-shadow .15s}' +
        'body.has-cabinet-chat #help-chat{bottom:calc(var(' + CHAT_OFFSET_VAR + ',64px) + 70px)!important}' +
        'body.has-cabinet-chat #designer-notes-float-btn{bottom:calc(var(' + CHAT_OFFSET_VAR + ',64px) + 70px)!important}' +
        '@media (max-width:768px){' +
        '#cabinet-viewport-stack{position:fixed;top:var(--mobile-top-h,76px);left:0;width:100vw;' +
        'height:calc(100dvh - var(--mobile-top-h,76px));z-index:1;order:unset}' +
        '#cabinet-viewport-stack #canvas-container{position:relative!important;top:auto!important;left:auto!important;' +
        'width:100%!important;height:auto!important;flex:1 1 auto}' +
        '#cabinet-chat{padding:8px 10px calc(10px + env(safe-area-inset-bottom,0px))}' +
        'body.has-cabinet-chat #btn-help-chat{bottom:calc(var(' + CHAT_OFFSET_VAR + ',64px) + 12px)!important;' +
        'right:12px;padding:12px;font-size:0}' +
        'body.has-cabinet-chat #btn-help-chat i{font-size:1.2rem}' +
        'body.has-cabinet-chat #help-chat{bottom:0!important;right:0;left:0;width:auto;' +
        'height:min(85dvh,calc(100dvh - var(' + CHAT_OFFSET_VAR + ',64px)))}' +
        'body.has-cabinet-chat #designer-notes-float-btn{bottom:calc(var(' + CHAT_OFFSET_VAR + ',64px) + 66px)!important}' +
        '}';
    document.head.appendChild(st);
}

/** One-shot: wipe all legacy/cross-project cabinet-chat keys after scoping fix. */
function purgeAllLegacyChatStorage() {
    var flag = 'anycloset:cabinetChat:purged:v2';
    try {
        if (localStorage.getItem(flag) === '1') return false;
        var toRemove = [];
        for (var i = 0; i < localStorage.length; i++) {
            var k = localStorage.key(i);
            if (k && k.indexOf(STORAGE_PREFIX) === 0) toRemove.push(k);
        }
        toRemove.forEach(function (k) {
            try { localStorage.removeItem(k); } catch (e2) { /* ignore */ }
        });
        localStorage.setItem(flag, '1');
        window._projectCabinetChat = null;
        window._projectCabinetChatForId = null;
        clearChatMemory();
        return true;
    } catch (e) {
        return false;
    }
}

function init() {
    injectStyles();
    purgeAllLegacyChatStorage();
    injectUi();
    try {
        if (typeof window._refreshTemplates === 'function') window._refreshTemplates('column');
    } catch (e) { /* ignore */ }
}

if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
} else {
    init();
}

window.CabinetChat = {
    process: processMessage,
    parseSlots: parseSlots,
    askAI: askCabinetAI,
    applyAi: applyAiResult,
    exportState: exportChatState,
    importState: importChatState,
    reset: function () { SESSION = null; persistChatNow(); },
    reload: function () { restoreChat(); ensureWelcome(); },
    clearForProjectSwitch: function () {
        clearChatMemory();
        window._projectCabinetChat = null;
        window._projectCabinetChatForId = null;
        _storageKeyActive = null;
        restoreChat();
        ensureWelcome();
    },
    clearHistory: function () {
        clearChatMemory();
        try { localStorage.removeItem(storageKey()); } catch (e) {}
        ensureWelcome();
    },
    init: init
};

})();
