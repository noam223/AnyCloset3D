// ==========================================
// auth.js — Supabase Auth + Projects Layer
// ==========================================

const SUPABASE_URL  = 'https://meqxnsjycvfgfhdepguo.supabase.co';
const SUPABASE_ANON = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6Im1lcXhuc2p5Y3ZmZ2ZoZGVwZ3VvIiwicm9sZSI6ImFub24iLCJpYXQiOjE3NzY3MDA5NDAsImV4cCI6MjA5MjI3Njk0MH0.w63bl0-1-Rgt9Nx6sVW5ueEGMojiMaxoehlPXlPH2N0';

// ==========================================
// Plan Definitions — 6 plans across 3 user types
// ==========================================
const PLAN_LIMITS = {
    // ── מעצבות פנים ──────────────────────────────────────────────────────────
    designer_single: {
        label:                  'מעצבת — פרויקט בודד',
        userType:               'designer',
        price:                  0,           // חד-פעמי (מוגדר בחוץ)
        maxProjects:            1,
        maxCabinetsPerProject:  5,
        maxDevices:             1,
        projectLockDays:        3,           // נעילה אחרי 3 ימים
        extensionDays:          3,           // הארכה בתשלום — 3 ימים נוספים
        features: {
            showPricing:           false,    // מעצבת לא רואה תמחור
            showCostPricing:       false,    // ללא מחירי עלות / רכש
            canEditPricing:        false,
            canExportPDF:          true,
            canExport3D:           true,
            canExportCarpenter:    true,     // שליחה לייצור — כן
            canExportCnc:          false,    // ייצוא CNC — רק בדריסת אדמין
            canExportBlueprint:    true,     // שרטוט מרובה זוויות — כן
            canViewCustomerReport: true,     // סיכום ללקוח — כן (ללא מחירים)
            canExtendProject:      true,     // הארכה בתשלום
            canManageDevices:      false,
            isCompany:             false,
        }
    },
    designer_basic: {
        label:                  'מעצבת — בסיסי',
        userType:               'designer',
        price:                  0,
        maxProjects:            30,
        maxCabinetsPerProject:  null,
        maxSpaceCabinets:       2,           // ארון + עוד ארון אחד במרחב
        aiRendersQuota:         30,
        maxDevices:             1,
        projectLockDays:        null,
        extensionDays:          null,
        features: {
            showPricing:           false,
            showCostPricing:       false,
            canEditPricing:        false,
            canExportPDF:          true,
            canExport3D:           true,
            canExportCarpenter:    true,     // טופס שליחה לייצור
            canExportCnc:          false,    // ייצוא CNC — רק בדריסת אדמין
            canExportBlueprint:    true,
            canViewCustomerReport: true,     // סיכום ללקוח (ללא מחירים)
            canQuickCalc:          false,
            canQuote:              false,    // אין הצעת מחיר — רק סיכום ללקוח
            canCornerCabinets:     false,    // ללא ארונות פינה / חדר ארונות / יחידה פינתית
            canTemplates:          false,    // תבניות עמודה וארון — פרימיום
            fullTambourPalette:    false,    // 35 גווני טמבור נבחרים
            simpleStatuses:        true,     // פעיל / הושלם
            canExtendProject:      false,
            canManageDevices:      false,
            isCompany:             false,
        }
    },
    designer_premium: {
        label:                  'מעצבת — פרימיום',
        userType:               'designer',
        price:                  0,
        maxProjects:            100,
        maxCabinetsPerProject:  null,
        maxSpaceCabinets:       null,        // מקסימום המערכת
        aiRendersQuota:         100,
        maxDevices:             1,
        projectLockDays:        null,
        extensionDays:          null,
        features: {
            showPricing:           true,     // תמחור לפי מחירון שוק לצרכן
            showCostPricing:       false,    // מעצבת לא רואה עלויות רכש
            canEditPricing:        false,    // מחירון השוק בלבד — עריכה רק לנגר
            canExportPDF:          true,
            canExport3D:           true,
            canExportCarpenter:    true,
            canExportCnc:          false,    // ייצוא CNC — רק בדריסת אדמין
            canExportBlueprint:    true,
            canViewCustomerReport: true,
            canQuickCalc:          false,
            canQuote:              false,
            canCornerCabinets:     true,
            canTemplates:          true,
            fullTambourPalette:    true,     // 1651 גוונים
            simpleStatuses:        true,
            canExtendProject:      false,
            canManageDevices:      false,
            isCompany:             false,
        }
    },

    // ── נגרים ────────────────────────────────────────────────────────────────
    // מנוי נגר יחיד — אותו מחיר ואותן מגבלות כמו מעצבת פרימיום, עם כלי העבודה של נגר
    carpenter_pro: {
        label:                  'נגר',
        userType:               'carpenter',
        price:                  0,
        maxProjects:            100,
        maxCabinetsPerProject:  null,
        maxSpaceCabinets:       null,
        aiRendersQuota:         100,
        maxDevices:             1,
        projectLockDays:        null,
        extensionDays:          null,
        features: {
            showPricing:           true,
            showCostPricing:       true,     // עלות רכש + רווח
            canEditPricing:        true,     // מחירון אישי — רק לנגר
            canExportPDF:          true,
            canExport3D:           true,
            canExportCarpenter:    true,
            canExportCnc:          false,    // ייצוא CNC — רק בדריסת אדמין
            canExportBlueprint:    true,
            canViewCustomerReport: true,
            canQuickCalc:          true,     // מחשבון הצעות מחיר
            canQuote:              true,     // הצעת מחיר ללקוח עם מחירים
            canCornerCabinets:     true,
            canTemplates:          true,
            fullTambourPalette:    true,
            simpleStatuses:        false,    // מסלול סטטוסים מלא: מדידה → עסקה → ייצור → שירות
            canExtendProject:      false,
            canManageDevices:      false,
            isCompany:             false,
        }
    },

    // ── חברות ריהוט ──────────────────────────────────────────────────────────
    company_standard: {
        label:                  'חברה — סטנדרט',
        userType:               'company',
        price:                  0,
        maxProjects:            null,
        maxCabinetsPerProject:  null,
        maxDevices:             10,
        maxAgents:              5,
        projectLockDays:        null,
        extensionDays:          null,
        features: {
            showPricing:        true,
            showCostPricing:    true,
            canExportPDF:       true,
            canExport3D:        true,
            canExportCarpenter: true,
            canExportCnc:       false,       // ייצוא CNC — רק בדריסת אדמין
            canViewCustomerReport: true,
            canExtendProject:   false,
            canManageDevices:   true,        // ניהול מכשירים ✓
            canManageAgents:    true,
            isCompany:          true,
        }
    },
    company_enterprise: {
        label:                  'חברה — ארגוני',
        userType:               'company',
        price:                  0,
        maxProjects:            null,
        maxCabinetsPerProject:  null,
        maxDevices:             30,
        maxAgents:              15,
        projectLockDays:        null,
        extensionDays:          null,
        features: {
            showPricing:        true,
            showCostPricing:    true,
            canExportPDF:       true,
            canExport3D:        true,
            canExportCarpenter: true,
            canExportCnc:       false,       // ייצוא CNC — רק בדריסת אדמין
            canViewCustomerReport: true,
            canExtendProject:   false,
            canManageDevices:   true,
            canManageAgents:    true,
            isCompany:          true,
        }
    },

    // ── Legacy / fallback ─────────────────────────────────────────────────────
    free: {
        label:                  'חינמי',
        userType:               'carpenter',
        price:                  0,
        maxProjects:            3,
        maxCabinetsPerProject:  null,
        maxDevices:             1,
        projectLockDays:        null,
        extensionDays:          null,
        features: {
            showPricing:        true,
            showCostPricing:    true,
            canExportPDF:       false,
            canExport3D:        false,
            canExportCarpenter: false,
            canExportCnc:       false,
            canViewCustomerReport: false,
            canExtendProject:   false,
            canManageDevices:   false,
            isCompany:          false,
        }
    }
};
PLAN_LIMITS.designer_basic_annual   = Object.assign({}, PLAN_LIMITS.designer_basic,   { label: 'מעצבת — בסיסי שנתי' });
PLAN_LIMITS.designer_premium_annual = Object.assign({}, PLAN_LIMITS.designer_premium, { label: 'מעצבת — פרימיום שנתי' });
// Legacy designer keys (pre basic/premium split) behave like Basic.
PLAN_LIMITS.designer_monthly = Object.assign({}, PLAN_LIMITS.designer_basic,        { label: 'מעצבת — חודשי' });
PLAN_LIMITS.designer_annual  = Object.assign({}, PLAN_LIMITS.designer_basic_annual, { label: 'מעצבת — שנתי' });
PLAN_LIMITS.carpenter_pro_annual   = Object.assign({}, PLAN_LIMITS.carpenter_pro, { label: 'נגר — שנתי' });
// Legacy carpenter Basic keys behave like the single carpenter plan.
PLAN_LIMITS.carpenter_basic        = Object.assign({}, PLAN_LIMITS.carpenter_pro, { label: 'נגר' });
PLAN_LIMITS.carpenter_basic_annual = Object.assign({}, PLAN_LIMITS.carpenter_pro, { label: 'נגר — שנתי' });

// Applied only while subscription_status = 'trial' and the admin has not set a per-user override.
// Mirrored server-side in private.projects_trial_guard (projects) and company-manage-agent (agents).
const TRIAL_LIMITS = { maxProjects: 3, maxDevices: 1, maxAgents: 2 };

// ── Supabase client ───────────────────────────────────────────────────────────
let _sb = null;
function _getClient() {
    if (_sb) return _sb;
    if (typeof supabase === 'undefined') { console.error('Supabase SDK not loaded'); return null; }
    _sb = supabase.createClient(SUPABASE_URL, SUPABASE_ANON);
    window._supabase = _sb; // expose for ai-renders.js and other modules
    return _sb;
}

// ==========================================
// Device Fingerprinting
// ==========================================

/**
 * Generate a stable device fingerprint from browser/OS/screen properties.
 * Not 100% unique but good enough for session-based device tracking.
 */
window._getDeviceFingerprint = async function() {
    const raw = [
        navigator.userAgent,
        navigator.language,
        screen.width + 'x' + screen.height,
        screen.colorDepth,
        Intl.DateTimeFormat().resolvedOptions().timeZone,
        navigator.hardwareConcurrency || '',
        navigator.platform || ''
    ].join('|');

    // SHA-256 hash via Web Crypto API
    const encoder = new TextEncoder();
    const data = encoder.encode(raw);
    const hashBuffer = await crypto.subtle.digest('SHA-256', data);
    const hashArray = Array.from(new Uint8Array(hashBuffer));
    return hashArray.map(b => b.toString(16).padStart(2, '0')).join('');
};

/**
 * Human-readable device name: "Chrome / Windows 10"
 */
window._getDeviceName = function() {
    const ua = navigator.userAgent;
    let browser = 'דפדפן';
    let os = 'מערכת הפעלה';

    if (ua.includes('Chrome') && !ua.includes('Edg')) browser = 'Chrome';
    else if (ua.includes('Firefox')) browser = 'Firefox';
    else if (ua.includes('Safari') && !ua.includes('Chrome')) browser = 'Safari';
    else if (ua.includes('Edg')) browser = 'Edge';

    if (ua.includes('Windows')) os = 'Windows';
    else if (ua.includes('Mac')) os = 'Mac';
    else if (ua.includes('Linux')) os = 'Linux';
    else if (ua.includes('Android')) os = 'Android';
    else if (ua.includes('iPhone') || ua.includes('iPad')) os = 'iOS';

    return `${browser} / ${os}`;
};

function _sessionIdFromAccessToken(token) {
    if (!token || typeof token !== 'string') return null;
    try {
        var part = token.split('.')[1];
        if (!part) return null;
        var b64 = part.replace(/-/g, '+').replace(/_/g, '/');
        while (b64.length % 4) b64 += '=';
        var payload = JSON.parse(atob(b64));
        return payload.session_id || null;
    } catch (e) {
        return null;
    }
}

function _needsExclusiveSession(profile, billingProfile) {
    if (!profile) return false;
    var billing = billingProfile || profile;
    if (billing && billing.subscription_status === 'trial' && billing.max_devices == null) return true;
    if (profile.company_role !== 'admin' && profile.company_role !== 'agent') {
        return false;
    }
    // Default ON: several computers may stay signed in. OFF restores the single-PC kick.
    return billing.allow_multi_session === false;
}

// ==========================================
// Auth API
// ==========================================

window.Auth = {

    // ── Register ────────────────────────────────────────────────────────────
    register: async function(email, password, fullName, extraFields) {
        const sb = _getClient(); if (!sb) return { error: 'SDK not loaded' };
        extraFields = extraFields || {};

        const { data, error } = await sb.auth.signUp({
            email, password,
            options: {
                data: {
                    full_name:     fullName,
                    first_name:    extraFields.first_name   || '',
                    last_name:     extraFields.last_name    || '',
                    phone:         extraFields.phone         || '',
                    username:      extraFields.username      || '',
                    business_id:   extraFields.business_id   || '',
                    business_name: extraFields.business_name || '',
                    business_type: extraFields.business_type || ''
                }
            }
        });
        if (error) return { error: error.message };

        // If session exists (email confirm disabled), update profile immediately
        if (data.session && data.user) {
            await sb.from('profiles').update({
                full_name:     fullName,
                first_name:    extraFields.first_name   || null,
                last_name:     extraFields.last_name    || null,
                phone:         extraFields.phone         || null,
                username:      extraFields.username      || null,
                business_id:   extraFields.business_id   || null,
                business_name: extraFields.business_name || null,
                business_type: extraFields.business_type || null
            }).eq('id', data.user.id);
        }

        return { data, needsConfirmation: !data.session };
    },

    // ── Login ────────────────────────────────────────────────────────────────
    login: async function(email, password) {
        const sb = _getClient(); if (!sb) return { error: 'SDK not loaded' };
        const { data, error } = await sb.auth.signInWithPassword({ email, password });
        if (error) return { error: error.message };
        this._profileCache = null;
        await this.claimExclusiveSession();
        return { data };
    },

    companyLogin: async function(companyCode, username, password) {
        try {
            const res = await fetch(SUPABASE_URL + '/functions/v1/company-login', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json', apikey: SUPABASE_ANON },
                body: JSON.stringify({
                    company_code: companyCode,
                    username: username,
                    password: password
                })
            });
            const json = await res.json().catch(function() { return {}; });
            if (!res.ok || !json.session) return { error: json.error || 'ההתחברות נכשלה' };
            const sb = _getClient(); if (!sb) return { error: 'SDK not loaded' };
            const { error } = await sb.auth.setSession({
                access_token: json.session.access_token,
                refresh_token: json.session.refresh_token
            });
            if (error) return { error: error.message };
            this._profileCache = null;
            await this.claimExclusiveSession();
            return { data: json };
        } catch (e) {
            return { error: e.message || 'ההתחברות נכשלה' };
        }
    },

    ensureCompany: async function() {
        const sb = _getClient(); if (!sb) return { error: 'SDK not loaded' };
        const { data, error } = await sb.rpc('ensure_my_company');
        if (error) return { error: error.message };
        this._profileCache = null;
        return { data: Array.isArray(data) ? data[0] : data };
    },

    _invokeCompanyFn: async function(body) {
        const sb = _getClient(); if (!sb) return { error: 'SDK not loaded' };
        const { data: sessWrap } = await sb.auth.getSession();
        const token = sessWrap && sessWrap.session && sessWrap.session.access_token;
        if (!token) return { error: 'Not logged in' };
        try {
            const res = await fetch(SUPABASE_URL + '/functions/v1/company-manage-agent', {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                    apikey: SUPABASE_ANON,
                    Authorization: 'Bearer ' + token
                },
                body: JSON.stringify(body || {})
            });
            const json = await res.json().catch(function() { return {}; });
            if (!res.ok) return { error: json.error || 'הפעולה נכשלה' };
            return json;
        } catch (e) {
            return { error: e.message || 'הפעולה נכשלה' };
        }
    },

    // ── Logout ───────────────────────────────────────────────────────────────
    logout: async function(options) {
        options = options || {};
        this.stopSessionWatch();
        const sb = _getClient();
        if (sb) {
            try {
                await sb.auth.signOut({ scope: 'local' });
            } catch (e) {
                try { await sb.auth.signOut(); } catch (e2) { /* ignore */ }
            }
        }
        if (options.redirect === false) return;
        var q = options.reason ? ('?reason=' + encodeURIComponent(options.reason)) : '';
        window.location.href = 'login.html' + q;
    },

    // ── Get current session ──────────────────────────────────────────────────
    getSession: async function() {
        const sb = _getClient(); if (!sb) return null;
        const { data } = await sb.auth.getSession();
        return data.session;
    },

    // ── Get current user ─────────────────────────────────────────────────────
    getUser: async function() {
        const sb = _getClient(); if (!sb) return null;
        const { data } = await sb.auth.getUser();
        return data.user || null;
    },

    // ── Get profile ──────────────────────────────────────────────────────────
    getProfile: async function() {
        const sb = _getClient(); if (!sb) return null;
        const user = await this.getUser();
        if (!user) return null;
        const { data, error } = await sb
            .from('profiles')
            .select('*')
            .eq('id', user.id)
            .single();
        if (error) return null;
        return data;
    },

    // ── Platform / app admin (private.app_admins) ────────────────────────────
    _appAdminCache: undefined,
    isAppAdmin: async function() {
        if (this._appAdminCache !== undefined) return this._appAdminCache;
        const sb = _getClient();
        if (!sb) { this._appAdminCache = false; return false; }
        try {
            const { data, error } = await sb.rpc('is_app_admin');
            if (error) {
                console.warn('Auth.isAppAdmin:', error.message);
                this._appAdminCache = false;
                return false;
            }
            this._appAdminCache = !!data;
            return this._appAdminCache;
        } catch (e) {
            console.warn('Auth.isAppAdmin:', e);
            this._appAdminCache = false;
            return false;
        }
    },

    // ── Check if logged in ───────────────────────────────────────────────────
    isLoggedIn: async function() {
        const session = await this.getSession();
        return !!session;
    },

    // ── Require auth — redirect to login if not logged in ────────────────────
    requireAuth: async function() {
        const loggedIn = await this.isLoggedIn();
        if (!loggedIn) { window.location.href = 'login.html'; return false; }
        const profile = await this.getProfile();
        if (profile && profile.is_active === false) {
            await this.logout();
            return false;
        }
        const exclusive = await this.checkExclusiveSession();
        if (!exclusive.allowed) {
            await this.logout({ reason: exclusive.reason || 'session_replaced' });
            return false;
        }
        this.startSessionWatch();
        return true;
    },

    getBillingUserId: async function() {
        const profile = await this.getProfile();
        if (!profile) return null;
        if (profile.company_role === 'agent' && profile.company_id) {
            const resolved = await this._resolveBillingProfile(profile);
            if (resolved.company && resolved.company.admin_user_id) {
                return resolved.company.admin_user_id;
            }
        }
        return profile.id;
    },

    listCompanyMembers: async function() {
        const profile = await this.getProfile();
        if (!profile || !profile.company_id) return [];
        const sb = _getClient(); if (!sb) return [];
        const { data, error } = await sb
            .from('profiles')
            .select('id, full_name, first_name, last_name, agent_username, company_role, is_active')
            .eq('company_id', profile.company_id)
            .order('company_role', { ascending: true });
        if (error) { console.warn('listCompanyMembers', error.message); return []; }
        return data || [];
    },

    _resolveBillingProfile: async function(profile) {
        if (!profile || !profile.company_id) return { billing: profile, company: null };
        const sb = _getClient();
        const { data: company } = await sb
            .from('companies')
            .select('id, code, name, admin_user_id, max_agents, default_visibility')
            .eq('id', profile.company_id)
            .maybeSingle();
        if (!company) return { billing: profile, company: null };
        if (profile.company_role === 'agent' && company.admin_user_id) {
            const { data: adminProf } = await sb
                .from('profiles')
                .select('*')
                .eq('id', company.admin_user_id)
                .maybeSingle();
            if (adminProf) return { billing: adminProf, company: company };
        }
        return { billing: profile, company: company };
    },

    // ── Get plan info + feature flags ────────────────────────────────────────
    getPlan: async function() {
        const profile = await this.getProfile();
        const resolved = await this._resolveBillingProfile(profile);
        const billing = resolved.billing || profile;
        const company = resolved.company;
        const planKey = (billing && billing.plan) ? billing.plan : 'free';
        const planDef = PLAN_LIMITS[planKey] || PLAN_LIMITS['free'];
        const isTrial = !!(billing && billing.subscription_status === 'trial');
        const _trialCap = function(planValue, cap) {
            return (planValue == null) ? cap : Math.min(planValue, cap);
        };

        const maxDevices = (billing && billing.max_devices != null)
            ? billing.max_devices
            : (isTrial ? _trialCap(planDef.maxDevices, TRIAL_LIMITS.maxDevices) : planDef.maxDevices);
        const maxProjects = (billing && billing.max_projects === 0)
            ? null
            : (billing && billing.max_projects != null)
                ? billing.max_projects
                : (isTrial ? _trialCap(planDef.maxProjects, TRIAL_LIMITS.maxProjects) : planDef.maxProjects);
        const maxCabinetsPerProject = (billing && billing.max_cabinets_per_project === 0)
            ? null
            : (billing && billing.max_cabinets_per_project != null)
                ? billing.max_cabinets_per_project
                : planDef.maxCabinetsPerProject;
        const maxAgents = (company && company.max_agents === 0)
            ? null
            : (company && company.max_agents != null)
                ? company.max_agents
                : (isTrial ? _trialCap(planDef.maxAgents || null, TRIAL_LIMITS.maxAgents) : (planDef.maxAgents || null));

        var features = Object.assign({}, planDef.features || {});
        var overrides = (billing && billing.feature_overrides) || {};
        Object.keys(overrides).forEach(function(key) {
            if (overrides[key] === true || overrides[key] === false) {
                features[key] = overrides[key];
            }
        });

        return {
            key: planKey,
            ...planDef,
            maxDevices,
            maxProjects,
            maxCabinetsPerProject,
            maxAgents,
            features,
            isTrial,
            subscriptionStatus: (billing && billing.subscription_status) || 'active',
            subscriptionEndsAt: (billing && billing.subscription_ends_at) || null,
            trialEndsAt: (billing && billing.trial_ends_at) || null,
            companyId: profile && profile.company_id,
            companyRole: profile && profile.company_role,
            companyCode: company && company.code,
            companyName: company && company.name,
            defaultVisibility: (company && company.default_visibility) || 'private',
            isCompanyAdmin: !!(profile && profile.company_role === 'admin'),
        };
    },

    // ── Get feature flags for current user ───────────────────────────────────
    getFeatures: async function() {
        const plan = await this.getPlan();
        return plan.features || PLAN_LIMITS['free'].features;
    },

    // ── Check if subscription is active ─────────────────────────────────────
    // Returns: { active: bool, reason: 'active'|'cancelled'|'trial'|'trial_expired'|'subscription_expired'|'inactive'|'free',
    //            trialEndsAt?, subscriptionEndsAt? }
    isSubscriptionActive: async function() {
        const raw = await this.getProfile();
        if (!raw) return { active: false, reason: 'no_profile' };
        const resolved = await this._resolveBillingProfile(raw);
        const profile = resolved.billing || raw;

        const status = profile.subscription_status;

        // Trial period check
        if (status === 'trial') {
            if (!profile.trial_ends_at) return { active: true, reason: 'trial' };
            const trialEnd = new Date(profile.trial_ends_at);
            if (new Date() < trialEnd) {
                return { active: true, reason: 'trial', trialEndsAt: trialEnd };
            } else {
                return { active: false, reason: 'trial_expired', trialEndsAt: trialEnd };
            }
        }

        // Active subscription — also check subscription_ends_at if set
        if (status === 'active') {
            if (profile.subscription_ends_at) {
                const subEnd = new Date(profile.subscription_ends_at);
                if (new Date() > subEnd) {
                    // Subscription period ended — Scenario 3 should have renewed it,
                    // but if it failed (charge failed), treat as expired
                    return { active: false, reason: 'subscription_expired', subscriptionEndsAt: subEnd };
                }
            }
            return { active: true, reason: 'active' };
        }

        // Cancelled subscription — user cancelled but still within paid period
        if (status === 'cancelled') {
            if (profile.subscription_ends_at) {
                const subEnd = new Date(profile.subscription_ends_at);
                if (new Date() < subEnd) {
                    // Still within paid period — allow access, show "cancelled" notice
                    return { active: true, reason: 'cancelled', subscriptionEndsAt: subEnd };
                }
            }
            // Period has ended — block access
            return { active: false, reason: 'subscription_expired' };
        }

        // No plan / free — allow access
        if (!profile.plan || profile.plan === 'free') return { active: true, reason: 'free' };

        return { active: false, reason: 'inactive' };
    },

    // ── Cancel subscription (stops future charges, access until period end) ──
    cancelSubscription: async function() {
        const sb = _getClient(); if (!sb) return { error: 'SDK not loaded' };
        const user = await this.getUser();
        if (!user) return { error: 'Not logged in' };

        // Set status to 'cancelled' — Scenario 3 skips cancelled subscriptions
        // subscription_ends_at is intentionally left unchanged so user keeps access
        const { error } = await sb.rpc('cancel_my_subscription');

        if (error) return { error: error.message };

        // Bust profile cache so next call to isSubscriptionActive() sees new status
        this._profileCache = null;
        return { success: true };
    },

    // ── Start free trial (no payment required) ───────────────────────────────
    startFreeTrial: async function(plan) {
        const sb = _getClient(); if (!sb) return { error: 'SDK not loaded' };
        const user = await this.getUser();
        if (!user) return { error: 'Not logged in' };

        // Company plans are sales-assisted only — no self-serve trial
        if (plan && String(plan).indexOf('company_') === 0) {
            return { error: 'מסלול חברה נפתח בתיאום איתנו. צרו קשר בוואטסאפ להטמעה.' };
        }

        const { data: trialEndsAt, error } = await sb.rpc('start_my_trial', { p_plan: plan });

        if (error) return { error: error.message };
        this._profileCache = null;
        return { success: true, trialEndsAt, company: null };
    },

    // ── Listen to auth state changes ─────────────────────────────────────────
    onAuthChange: function(callback) {
        const sb = _getClient(); if (!sb) return;
        sb.auth.onAuthStateChange((event, session) => { callback(event, session); });
    },

    // ==========================================
    // Device Management (for company plans)
    // ==========================================

    _getCurrentAuthSessionId: async function() {
        const sb = _getClient(); if (!sb) return null;
        const { data } = await sb.auth.getSession();
        const token = data && data.session && data.session.access_token;
        return _sessionIdFromAccessToken(token);
    },

    _resolveExclusiveBilling: async function(profile) {
        if (!profile) return profile;
        if (profile.company_role === 'agent' && profile.company_id) {
            const resolved = await this._resolveBillingProfile(profile);
            return (resolved && resolved.billing) || profile;
        }
        return profile;
    },

    /**
     * Company admin/agent with allow_multi_session=false: only one computer at a time.
     * Login on a new computer deactivates the previous one and revokes its refresh tokens.
     */
    claimExclusiveSession: async function() {
        try {
            const profile = await this.getProfile();
            const billing = await this._resolveExclusiveBilling(profile);
            if (!_needsExclusiveSession(profile, billing)) return { success: true, skipped: true };

            const sb = _getClient(); if (!sb) return { error: 'SDK not loaded' };
            const user = await this.getUser();
            if (!user) return { error: 'not_logged_in' };

            const fingerprint = await window._getDeviceFingerprint();
            const deviceName = window._getDeviceName();
            const sessionId = await this._getCurrentAuthSessionId();
            const now = new Date().toISOString();

            await sb.from('devices')
                .update({ is_active: false })
                .eq('user_id', user.id)
                .neq('fingerprint', fingerprint);

            const { error: upsertError } = await sb.from('devices').upsert({
                user_id: user.id,
                fingerprint,
                device_name: deviceName,
                last_seen: now,
                is_active: true,
                auth_session_id: sessionId
            }, { onConflict: 'user_id,fingerprint' });

            if (upsertError) {
                console.warn('[auth] claimExclusiveSession upsert failed:', upsertError.message);
            }

            try {
                await sb.auth.signOut({ scope: 'others' });
            } catch (e) {
                console.warn('[auth] signOut others failed:', e);
            }

            return { success: true };
        } catch (e) {
            console.warn('[auth] claimExclusiveSession failed:', e);
            return { error: e.message || 'claim_failed' };
        }
    },

    /**
     * Heartbeat / page-load check. Does not reclaim the slot — a kicked
     * computer must not steal the session back on refresh.
     */
    checkExclusiveSession: async function() {
        try {
            const profile = await this.getProfile();
            const billing = await this._resolveExclusiveBilling(profile);
            if (!_needsExclusiveSession(profile, billing)) return { allowed: true, reason: 'ok' };

            const sb = _getClient(); if (!sb) return { allowed: true, reason: 'no_sdk' };
            const user = await this.getUser();
            if (!user) return { allowed: false, reason: 'not_logged_in' };

            const fingerprint = await window._getDeviceFingerprint();
            const sessionId = await this._getCurrentAuthSessionId();

            const { data: existing } = await sb
                .from('devices')
                .select('id, is_active, auth_session_id')
                .eq('user_id', user.id)
                .eq('fingerprint', fingerprint)
                .maybeSingle();

            if (existing) {
                if (!existing.is_active) {
                    return { allowed: false, reason: 'session_replaced' };
                }
                if (sessionId && existing.auth_session_id && existing.auth_session_id !== sessionId) {
                    return { allowed: false, reason: 'session_replaced' };
                }
                var patch = { last_seen: new Date().toISOString() };
                if (sessionId && !existing.auth_session_id) patch.auth_session_id = sessionId;
                await sb.from('devices').update(patch).eq('id', existing.id);
                return { allowed: true, reason: 'ok', deviceId: existing.id };
            }

            const { data: others } = await sb
                .from('devices')
                .select('id')
                .eq('user_id', user.id)
                .eq('is_active', true)
                .limit(1);

            if (others && others.length) {
                return { allowed: false, reason: 'session_replaced' };
            }

            // First load after deploy / no device row yet — occupy this computer.
            await this.claimExclusiveSession();
            return { allowed: true, reason: 'bootstrapped' };
        } catch (e) {
            console.warn('[auth] checkExclusiveSession failed:', e);
            return { allowed: true, reason: 'check_error' };
        }
    },

    startSessionWatch: function() {
        if (this._sessionWatchTimer) return;
        var self = this;
        var tick = async function() {
            if (self._sessionWatchBusy) return;
            self._sessionWatchBusy = true;
            try {
                var result = await self.checkExclusiveSession();
                if (!result.allowed) {
                    self.stopSessionWatch();
                    await self.logout({ reason: result.reason || 'session_replaced' });
                }
            } catch (e) {
                console.warn('[auth] session watch failed:', e);
            } finally {
                self._sessionWatchBusy = false;
            }
        };
        this._sessionWatchOnVisible = function() {
            if (document.visibilityState === 'visible') tick();
        };
        document.addEventListener('visibilitychange', this._sessionWatchOnVisible);
        this._sessionWatchTimer = setInterval(tick, 20000);
    },

    stopSessionWatch: function() {
        if (this._sessionWatchTimer) {
            clearInterval(this._sessionWatchTimer);
            this._sessionWatchTimer = null;
        }
        if (this._sessionWatchOnVisible) {
            document.removeEventListener('visibilitychange', this._sessionWatchOnVisible);
            this._sessionWatchOnVisible = null;
        }
    },

    /**
     * Check if this device is allowed to access the app.
     * For non-company plans: always allowed.
     * For company plans: check device fingerprint against DB.
     * Returns: { allowed: bool, reason: string, deviceId: string|null }
     */
    checkDeviceAccess: async function() {
        const plan = await this.getPlan();
        if (!plan.features.isCompany) return { allowed: true, reason: 'ok' };

        const sb = _getClient(); if (!sb) return { allowed: false, reason: 'SDK not loaded' };
        const user = await this.getUser();
        if (!user) return { allowed: false, reason: 'not_logged_in' };

        const fingerprint = await window._getDeviceFingerprint();

        // Check if this device is already registered
        const { data: existingDevice } = await sb
            .from('devices')
            .select('*')
            .eq('user_id', user.id)
            .eq('fingerprint', fingerprint)
            .single();

        if (existingDevice) {
            if (!existingDevice.is_active) {
                return { allowed: false, reason: 'device_deactivated', deviceId: existingDevice.id };
            }
            // Update last_seen
            await sb.from('devices').update({ last_seen: new Date().toISOString() }).eq('id', existingDevice.id);
            return { allowed: true, reason: 'ok', deviceId: existingDevice.id };
        }

        // New device — check if under limit
        const { data: activeDevices } = await sb
            .from('devices')
            .select('id')
            .eq('user_id', user.id)
            .eq('is_active', true);

        const activeCount = (activeDevices || []).length;
        if (activeCount >= plan.maxDevices) {
            return { allowed: false, reason: 'device_limit_reached', activeCount, maxDevices: plan.maxDevices };
        }

        // Register new device
        const deviceName = window._getDeviceName();
        const { data: newDevice, error } = await sb
            .from('devices')
            .insert({
                user_id: user.id,
                fingerprint,
                device_name: deviceName,
                last_seen: new Date().toISOString(),
                is_active: true
            })
            .select()
            .single();

        if (error) return { allowed: false, reason: 'db_error' };
        return { allowed: true, reason: 'new_device_registered', deviceId: newDevice.id };
    },

    /**
     * List all devices for current user.
     */
    listDevices: async function() {
        const sb = _getClient(); if (!sb) return [];
        const user = await this.getUser();
        if (!user) return [];
        const { data } = await sb
            .from('devices')
            .select('*')
            .eq('user_id', user.id)
            .order('last_seen', { ascending: false });
        return data || [];
    },

    /**
     * Deactivate a device by ID (so another device can take its slot).
     */
    deactivateDevice: async function(deviceId) {
        const sb = _getClient(); if (!sb) return { error: 'SDK not loaded' };
        const { error } = await sb
            .from('devices')
            .update({ is_active: false })
            .eq('id', deviceId);
        if (error) return { error: error.message };
        return { success: true };
    },

    // ==========================================
    // Project Lock Logic (designer_single)
    // ==========================================

    /**
     * Check if a project is locked (read-only).
     * Returns: { locked: bool, lockedAt: Date|null, canExtend: bool }
     */
    checkProjectLock: function(project, plan) {
        if (!plan || !plan.projectLockDays) return { locked: false };

        const createdAt = new Date(project.created_at);
        const now = new Date();

        // Check if there's an active extension
        if (project.extension_expires_at) {
            const extExpires = new Date(project.extension_expires_at);
            if (extExpires > now) {
                return { locked: false, extendedUntil: extExpires };
            }
        }

        // Check original lock window
        const lockAfterMs = plan.projectLockDays * 24 * 60 * 60 * 1000;
        const lockDate = new Date(createdAt.getTime() + lockAfterMs);

        if (now > lockDate) {
            return {
                locked: true,
                lockedAt: lockDate,
                canExtend: plan.features.canExtendProject,
                extensionDays: plan.extensionDays
            };
        }

        // Not locked yet — show countdown
        const msLeft = lockDate - now;
        const hoursLeft = Math.ceil(msLeft / (1000 * 60 * 60));
        return { locked: false, locksAt: lockDate, hoursLeft };
    },

    /**
     * Check if user can add another cabinet to a project.
     * Returns: { allowed: bool, reason: string }
     */
    checkCabinetLimit: async function(projectId, currentCount) {
        const plan = await this.getPlan();
        if (!plan.maxCabinetsPerProject) return { allowed: true };
        if (currentCount >= plan.maxCabinetsPerProject) {
            return {
                allowed: false,
                reason: `הגעת למגבלת ${plan.maxCabinetsPerProject} ארונות בפרויקט זה בתוכנית ${plan.label}.`
            };
        }
        return { allowed: true };
    }
};

// ==========================================
// Projects API
// ==========================================

window.Projects = {

    ORDER_STATUS_KEYS: ['quote', 'measured', 'ordered', 'production', 'service', 'installed'],

    ORDER_STATUSES: {
        quote:      'הצעת מחיר',
        measured:   'נשלחה מדידה',
        ordered:    'נסגרה עסקה',
        production: 'נשלח לייצור',
        service:    'קריאת שירות',
        installed:  'התקנה הושלמה'
    },

    SIMPLE_STATUSES: { quote: 'פעיל', installed: 'הושלם' },
    simpleStatuses: false,

    /** Designer plans use two statuses only (stored as 'quote' / 'installed'). Mutates in place — pages keep references. */
    applyPlanStatuses: function(plan) {
        if (!plan || !plan.features || !plan.features.simpleStatuses) return false;
        var simple = this.SIMPLE_STATUSES;
        var keys = Object.keys(simple);
        this.ORDER_STATUS_KEYS.splice(0, this.ORDER_STATUS_KEYS.length);
        Array.prototype.push.apply(this.ORDER_STATUS_KEYS, keys);
        var labels = this.ORDER_STATUSES;
        Object.keys(labels).forEach(function(k) { delete labels[k]; });
        keys.forEach(function(k) { labels[k] = simple[k]; });
        this.simpleStatuses = true;
        document.documentElement.classList.add('simple-statuses');
        document.querySelectorAll('.status-filter-btn[data-status], .status-option[data-status], .order-status-option[data-status]').forEach(function(el) {
            var st = el.getAttribute('data-status');
            if (st === 'active' || st === 'all') return;
            if (keys.indexOf(st) === -1) { el.style.display = 'none'; return; }
            if (el.classList.contains('status-filter-btn')) {
                // "פעילים" already covers 'quote'
                if (st === 'quote') el.style.display = 'none';
                else el.innerHTML = '<i class="fa-solid fa-circle-check"></i> ' + simple[st];
                return;
            }
            var spans = el.querySelectorAll('span:not([class])');
            if (spans.length) spans[spans.length - 1].textContent = simple[st];
        });
        return true;
    },

    _extractProjectMeta: function(projectData) {
        if (!projectData) return {};
        const cust = projectData.customer || {};
        const status = projectData.orderStatus || 'quote';
        const valid = this.ORDER_STATUS_KEYS;
        const rawDate = String(cust.deliveryDate || '').trim();
        let deliveryIso = null;
        if (/^\d{4}-\d{2}-\d{2}$/.test(rawDate.slice(0, 10))) {
            deliveryIso = rawDate.slice(0, 10);
        } else {
            const dmy = rawDate.match(/^(\d{1,2})[/.](\d{1,2})[/.](\d{4})$/);
            if (dmy) {
                const d = String(dmy[1]).padStart(2, '0');
                const mo = String(dmy[2]).padStart(2, '0');
                const y = dmy[3];
                const dt = new Date(parseInt(y, 10), parseInt(mo, 10) - 1, parseInt(d, 10));
                if (dt.getFullYear() === parseInt(y, 10) && dt.getMonth() === parseInt(mo, 10) - 1 && dt.getDate() === parseInt(d, 10)) {
                    deliveryIso = y + '-' + mo + '-' + d;
                }
            }
        }
        return {
            customer_name:       (cust.name || '').trim() || null,
            customer_order_num:  (cust.orderNum || '').trim() || null,
            delivery_estimate:   deliveryIso,
            order_status:        valid.indexOf(status) !== -1 ? status : 'quote'
        };
    },

    // ── List all projects for current user ───────────────────────────────────
    list: async function(opts) {
        const sb = _getClient(); if (!sb) return [];
        // light: skip thumbnails (large data URLs) — fetch them per page with thumbnails(ids)
        const _cols = cols => (opts && opts.light) ? cols.replace('thumbnail, ', '') : cols;
        // Try full column list first; fall back to minimal columns if schema migration hasn't run yet
        let { data, error } = await sb
            .from('projects')
            .select(_cols('id, name, thumbnail, created_at, updated_at, locked_at, extension_expires_at, lock_extensions, cabinet_count, cart_count, cabinets_total, install_total, order_status, customer_name, customer_order_num, is_pinned, delivery_estimate, user_id, company_id, visibility'))
            .order('is_pinned', { ascending: false })
            .order('updated_at', { ascending: false });
        if (error) {
            console.warn('Projects.list totals select failed (' + (error.message || error) + '), retrying without totals columns');
            const resT = await sb
                .from('projects')
                .select(_cols('id, name, thumbnail, created_at, updated_at, locked_at, extension_expires_at, lock_extensions, cabinet_count, order_status, customer_name, customer_order_num, is_pinned, delivery_estimate, user_id, company_id, visibility'))
                .order('is_pinned', { ascending: false })
                .order('updated_at', { ascending: false });
            if (!resT.error) {
                data = resT.data;
                error = null;
            }
        }
        if (error) {
            console.warn('Projects.list company select failed (' + (error.message || error) + '), retrying without company columns');
            const res0 = await sb
                .from('projects')
                .select(_cols('id, name, thumbnail, created_at, updated_at, locked_at, extension_expires_at, lock_extensions, cabinet_count, order_status, customer_name, customer_order_num, is_pinned, delivery_estimate'))
                .order('is_pinned', { ascending: false })
                .order('updated_at', { ascending: false });
            if (!res0.error) {
                data = res0.data;
                error = null;
            }
        }
        if (error) {
            console.warn('Projects.list full select failed (' + (error.message || error) + '), retrying without delivery_estimate');
            const res1b = await sb
                .from('projects')
                .select(_cols('id, name, thumbnail, created_at, updated_at, locked_at, extension_expires_at, lock_extensions, cabinet_count, order_status, customer_name, customer_order_num, is_pinned'))
                .order('is_pinned', { ascending: false })
                .order('updated_at', { ascending: false });
            if (!res1b.error) {
                data = res1b.data;
                error = null;
            }
        }
        if (error) {
            console.warn('Projects.list pin select failed (' + (error.message || error) + '), retrying without is_pinned');
            const res2 = await sb
                .from('projects')
                .select(_cols('id, name, thumbnail, created_at, updated_at, locked_at, extension_expires_at, lock_extensions, cabinet_count, order_status, customer_name, customer_order_num'))
                .order('updated_at', { ascending: false });
            if (!res2.error) {
                data = res2.data;
                error = null;
            } else {
                console.warn('Projects.list meta select failed, retrying with minimal columns');
                const res3 = await sb
                    .from('projects')
                    .select(_cols('id, name, thumbnail, created_at, updated_at'))
                    .order('updated_at', { ascending: false });
                data  = res3.data;
                error = res3.error;
            }
        }
        if (error) { console.error('Projects.list:', error); return []; }
        return (data || []).map(function(p) {
            if (p.is_pinned == null) p.is_pinned = false;
            return p;
        });
    },

    // ── Load a single project ────────────────────────────────────────────────
    load: async function(projectId) {
        const sb = _getClient(); if (!sb) return null;
        const { data, error } = await sb
            .from('projects')
            .select('*')
            .eq('id', projectId)
            .single();
        if (error) { console.error('Projects.load:', error); return null; }
        return data;
    },

    // ── Save / update project ────────────────────────────────────────────────
    save: async function(projectId, name, projectData, thumbnail = null, cabinetCount = null) {
        const sb = _getClient(); if (!sb) return { error: 'SDK not loaded' };
        const user = await Auth.getUser();
        if (!user) return { error: 'Not logged in' };

        // Check plan limit before saving new project
        if (!projectId) {
            const plan = await Auth.getPlan();
            if (plan.maxProjects !== null) {
                const existing = await this.list();
                if (existing.length >= plan.maxProjects) {
                    if (plan.isTrial) {
                        return { error: `בתקופת הניסיון אפשר ליצור עד ${plan.maxProjects} פרויקטים. שדרג למנוי כדי לפתוח פרויקטים נוספים.` };
                    }
                    return { error: `הגעת למגבלת ${plan.maxProjects} פרויקטים בתוכנית ${plan.label}.` };
                }
            }
        }

        const meta = projectData != null ? this._extractProjectMeta(projectData) : {};
        const payload = {
            name,
            updated_at: new Date().toISOString(),
            ...(projectData != null && { project_data: projectData }),
            ...(thumbnail && { thumbnail }),
            ...(cabinetCount != null && { cabinet_count: cabinetCount }),
            ...(projectData != null && {
                customer_name: meta.customer_name || null,
                customer_order_num: meta.customer_order_num || null,
                delivery_estimate: meta.delivery_estimate,
                order_status: meta.order_status
            })
        };

        if (!projectId) {
            const profile = await Auth.getProfile();
            if (profile && profile.company_id) {
                payload.company_id = profile.company_id;
                const plan = await Auth.getPlan();
                payload.visibility = (plan && plan.defaultVisibility) || 'private';
            }
        }

        const _stripMetaFields = function(obj) {
            var copy = Object.assign({}, obj);
            delete copy.customer_name;
            delete copy.customer_order_num;
            delete copy.delivery_estimate;
            delete copy.order_status;
            delete copy.company_id;
            delete copy.visibility;
            return copy;
        };

        // Avoid returning the full project_data row (can be multi‑MB) — that alone can blow the 8s API timeout
        const _saveSelect = 'id, name, updated_at, share_token, order_status, thumbnail, cabinet_count, cart_count, customer_name, customer_order_num, delivery_estimate';

        if (projectId) {
            let { data, error } = await sb
                .from('projects')
                .update(payload)
                .eq('id', projectId)
                .select(_saveSelect)
                .single();
            if (error && projectData != null) {
                const res2 = await sb
                    .from('projects')
                    .update(_stripMetaFields(payload))
                    .eq('id', projectId)
                    .select(_saveSelect)
                    .single();
                data = res2.data;
                error = res2.error;
            }
            if (error) return { error: error.message };
            return { data };
        } else {
            let { data, error } = await sb
                .from('projects')
                .insert({ ...payload, user_id: user.id })
                .select(_saveSelect)
                .single();
            if (error && projectData != null) {
                const res2 = await sb
                    .from('projects')
                    .insert({ ..._stripMetaFields(payload), user_id: user.id })
                    .select(_saveSelect)
                    .single();
                data = res2.data;
                error = res2.error;
            }
            if (error && /trial_project_limit/.test(error.message || '')) {
                return { error: `בתקופת הניסיון אפשר ליצור עד ${TRIAL_LIMITS.maxProjects} פרויקטים. שדרג למנוי כדי לפתוח פרויקטים נוספים.` };
            }
            if (error && /trial_expired/.test(error.message || '')) {
                return { error: 'תקופת הניסיון הסתיימה. שדרג למנוי כדי להמשיך לעבוד.' };
            }
            if (error) return { error: error.message };
            return { data };
        }
    },

    // ── Thumbnails for a subset of projects (paired with list({ light: true })) ──
    thumbnails: async function(ids) {
        const sb = _getClient(); if (!sb || !ids || !ids.length) return {};
        const { data, error } = await sb.from('projects').select('id, thumbnail').in('id', ids);
        if (error) { console.warn('Projects.thumbnails:', error.message); return {}; }
        const map = {};
        (data || []).forEach(function(r) { map[r.id] = r.thumbnail || null; });
        return map;
    },

    missingThumbnailIds: async function() {
        const sb = _getClient(); if (!sb) return [];
        const { data, error } = await sb.from('projects').select('id').is('thumbnail', null);
        if (error) { console.warn('Projects.missingThumbnailIds:', error.message); return []; }
        return (data || []).map(function(r) { return r.id; });
    },

    // ── Update thumbnail only (no project_data change) ─────────────────────
    updateThumbnail: async function(projectId, thumbnail) {
        const sb = _getClient(); if (!sb) return { error: 'SDK not loaded' };
        if (!projectId || !thumbnail) return { error: 'Missing id or thumbnail' };
        const { data, error } = await sb
            .from('projects')
            .update({ thumbnail, updated_at: new Date().toISOString() })
            .eq('id', projectId)
            .select('id, thumbnail')
            .single();
        if (error) return { error: error.message };
        return { data };
    },

    // ── Undo history (stored separately so project saves / viewer loads stay light) ──
    loadHistory: async function(projectId) {
        const sb = _getClient(); if (!sb || !projectId) return null;
        const { data, error } = await sb
            .from('project_history')
            .select('data')
            .eq('project_id', projectId)
            .maybeSingle();
        if (error) { console.warn('Projects.loadHistory:', error.message); return null; }
        return data ? data.data : null;
    },

    saveHistory: async function(projectId, encoded) {
        const sb = _getClient(); if (!sb) return { error: 'SDK not loaded' };
        if (!projectId || !encoded) return { error: 'Missing id or data' };
        const { error } = await sb
            .from('project_history')
            .upsert({ project_id: projectId, data: encoded, updated_at: new Date().toISOString() });
        if (error) return { error: error.message };
        return { ok: true };
    },

    setVisibility: async function(projectId, visibility, userIds) {
        const sb = _getClient(); if (!sb) return { error: 'SDK not loaded' };
        const vis = (visibility === 'company' || visibility === 'shared') ? visibility : 'private';
        const { error } = await sb
            .from('projects')
            .update({ visibility: vis, updated_at: new Date().toISOString() })
            .eq('id', projectId);
        if (error) return { error: error.message };

        await sb.from('project_agent_access').delete().eq('project_id', projectId);
        if (vis === 'shared' && userIds && userIds.length) {
            const rows = userIds.map(function(uid) {
                return { project_id: projectId, user_id: uid };
            });
            const { error: aErr } = await sb.from('project_agent_access').insert(rows);
            if (aErr) return { error: aErr.message };
        }
        return { success: true, visibility: vis };
    },

    getSharedAgentIds: async function(projectId) {
        const sb = _getClient(); if (!sb) return [];
        const { data, error } = await sb
            .from('project_agent_access')
            .select('user_id')
            .eq('project_id', projectId);
        if (error) return [];
        return (data || []).map(function(r) { return r.user_id; });
    },

    // ── Delete project ───────────────────────────────────────────────────────
    delete: async function(projectId) {
        const sb = _getClient(); if (!sb) return { error: 'SDK not loaded' };
        const { error } = await sb.from('projects').delete().eq('id', projectId);
        if (error) return { error: error.message };
        return { success: true };
    },

    // ── Update order status only ─────────────────────────────────────────────
    updateOrderStatus: async function(projectId, status) {
        const sb = _getClient(); if (!sb) return { error: 'SDK not loaded' };
        const valid = this.ORDER_STATUS_KEYS;
        if (valid.indexOf(status) === -1) return { error: 'סטטוס לא תקין' };

        let { data, error } = await sb
            .from('projects')
            .update({ order_status: status, updated_at: new Date().toISOString() })
            .eq('id', projectId)
            .select('id, order_status')
            .single();

        if (error) {
            const { data: proj, error: loadErr } = await sb
                .from('projects')
                .select('project_data')
                .eq('id', projectId)
                .single();
            if (loadErr || !proj) return { error: error.message || loadErr.message };

            let pd = proj.project_data || {};
            if (typeof pd === 'string') {
                try { pd = JSON.parse(pd); } catch (e) { pd = {}; }
            }
            pd.orderStatus = status;

            const res2 = await sb
                .from('projects')
                .update({ project_data: pd, updated_at: new Date().toISOString() })
                .eq('id', projectId)
                .select('id')
                .single();
            if (res2.error) return { error: res2.error.message };
            return { data: { id: projectId, order_status: status } };
        }
        return { data };
    },

    // ── Rename project ───────────────────────────────────────────────────────
    rename: async function(projectId, newName) {
        const sb = _getClient(); if (!sb) return { error: 'SDK not loaded' };
        const { data, error } = await sb
            .from('projects')
            .update({ name: newName, updated_at: new Date().toISOString() })
            .eq('id', projectId)
            .select()
            .single();
        if (error) return { error: error.message };
        return { data };
    },

    // ── Pin / unpin project (shows at top of projects list) ─────────────────
    setPinned: async function(projectId, pinned) {
        const sb = _getClient(); if (!sb) return { error: 'SDK not loaded' };
        const { data, error } = await sb
            .from('projects')
            .update({ is_pinned: !!pinned })
            .eq('id', projectId)
            .select('id, is_pinned')
            .single();
        if (error) return { error: error.message };
        return { data };
    },

    // ── Generate (or retrieve) a share token for live client viewing ─────────
    // Returns the full viewer URL. Safe to call multiple times — reuses existing token.
    // Token expires after 30 days; calling this again resets the expiry.
    generateShareToken: async function(projectId) {
        const sb = _getClient(); if (!sb) return { error: 'SDK not loaded' };

        // Check if token already exists and is not expired
        const { data: existing } = await sb
            .from('projects')
            .select('share_token, share_token_expires_at')
            .eq('id', projectId)
            .single();

        const now = new Date();
        const expiresAt = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000); // 30 days from now
        const expiresAtISO = expiresAt.toISOString();

        let token = existing && existing.share_token;
        // If token exists but is expired, generate a new one
        if (token && existing.share_token_expires_at && new Date(existing.share_token_expires_at) < now) {
            token = null;
        }

        if (!token) {
            // Generate a cryptographically random 32-char hex token
            const bytes = new Uint8Array(16);
            crypto.getRandomValues(bytes);
            token = Array.from(bytes).map(b => b.toString(16).padStart(2, '0')).join('');
        }

        // Always update token + expiry (resets the 30-day clock on each share)
        const { error } = await sb
            .from('projects')
            .update({ share_token: token, share_token_expires_at: expiresAtISO })
            .eq('id', projectId);
        if (error) return { error: error.message };

        // Build viewer URL relative to the current page's directory
        // e.g. https://example.com/app/index.html → https://example.com/app/viewer.html
        const base = window.location.href.replace(/\/[^/]*$/, '/');
        const viewerUrl = base + 'viewer.html?token=' + token;
        return { token, url: viewerUrl, expiresAt: expiresAtISO };
    },

    // ── Revoke share token (disables the viewer link) ────────────────────────
    revokeShareToken: async function(projectId) {
        const sb = _getClient(); if (!sb) return { error: 'SDK not loaded' };
        const { error } = await sb
            .from('projects')
            .update({ share_token: null, share_token_expires_at: null })
            .eq('id', projectId);
        if (error) return { error: error.message };
        return { success: true };
    },

    // ── Load project by share token (no auth required — for viewer.html) ─────
    // Returns null if token not found or expired.
    loadByToken: async function(token) {
        const sb = _getClient(); if (!sb) return null;
        const { data, error } = await sb
            .from('projects')
            .select('id, name, project_data, share_token, share_token_expires_at, updated_at')
            .eq('share_token', token)
            .single();
        if (error) { console.error('Projects.loadByToken:', error); return null; }
        // Check expiry
        if (data && data.share_token_expires_at && new Date(data.share_token_expires_at) < new Date()) {
            console.warn('Projects.loadByToken: token expired');
            return { _expired: true };
        }
        return data;
    }
};

// ==========================================
// Project TODOs (designer checklist per project)
// ==========================================

window.ProjectTodos = {
    listOpen: async function() {
        const sb = _getClient(); if (!sb) return [];
        const { data, error } = await sb
            .from('project_todos')
            .select('id, project_id, text, is_done, sort_order, created_at, projects(id, name)')
            .eq('is_done', false)
            .order('created_at', { ascending: false });
        if (error) {
            console.warn('ProjectTodos.listOpen:', error.message);
            return [];
        }
        return (data || []).map(function(row) {
            return {
                id: row.id,
                project_id: row.project_id,
                text: row.text,
                is_done: !!row.is_done,
                sort_order: row.sort_order || 0,
                created_at: row.created_at,
                project_name: (row.projects && row.projects.name) ? row.projects.name : 'פרויקט'
            };
        });
    },

    listForProject: async function(projectId) {
        const sb = _getClient(); if (!sb || !projectId) return [];
        const { data, error } = await sb
            .from('project_todos')
            .select('id, project_id, text, is_done, sort_order, created_at, done_at')
            .eq('project_id', projectId)
            .order('is_done', { ascending: true })
            .order('sort_order', { ascending: true })
            .order('created_at', { ascending: false });
        if (error) {
            console.warn('ProjectTodos.listForProject:', error.message);
            return [];
        }
        return data || [];
    },

    add: async function(projectId, text) {
        const sb = _getClient(); if (!sb) return { error: 'SDK not loaded' };
        const user = await Auth.getUser();
        if (!user) return { error: 'Not logged in' };
        const cleaned = String(text || '').trim();
        if (!projectId) return { error: 'Missing project' };
        if (!cleaned) return { error: 'Empty task' };
        const { data, error } = await sb
            .from('project_todos')
            .insert({
                project_id: projectId,
                user_id: user.id,
                text: cleaned,
                is_done: false,
                sort_order: 0
            })
            .select('id, project_id, text, is_done, sort_order, created_at')
            .single();
        if (error) return { error: error.message };
        return { data };
    },

    toggle: async function(todoId, isDone) {
        const sb = _getClient(); if (!sb) return { error: 'SDK not loaded' };
        if (!todoId) return { error: 'Missing id' };
        const done = !!isDone;
        const patch = {
            is_done: done,
            done_at: done ? new Date().toISOString() : null
        };
        const { data, error } = await sb
            .from('project_todos')
            .update(patch)
            .eq('id', todoId)
            .select('id, project_id, text, is_done, sort_order, created_at, done_at')
            .single();
        if (error) return { error: error.message };
        return { data };
    },

    remove: async function(todoId) {
        const sb = _getClient(); if (!sb) return { error: 'SDK not loaded' };
        if (!todoId) return { error: 'Missing id' };
        const { error } = await sb.from('project_todos').delete().eq('id', todoId);
        if (error) return { error: error.message };
        return { success: true };
    }
};

// ==========================================
// Grow Payments
// ==========================================

window.GrowPayments = {

    // ── Make Scenario 1 webhook — creates Grow payment link dynamically ──
    // Replace with your actual Scenario 1 webhook URL after importing the blueprint
    MAKE_PAYMENT_WEBHOOK: 'https://hook.eu1.make.com/2p1w789m4oeh3glw0pry61y0dd6vnlvd',

    // Start free trial — no payment required, just set trial period in DB
    startTrial: async function(plan) {
        const user = await Auth.getUser();
        if (!user) { window.location.href = 'login.html'; return; }

        try {
            const result = await Auth.startFreeTrial(plan);
            if (result.error) throw new Error(result.error);
            // Redirect to app after trial started
            window.location.href = 'projects.html?status=trial_started&plan=' + plan;
        } catch (err) {
            alert('שגיאה: ' + (err.message || 'נסה שוב'));
        }
    },

    // Open payment page — calls Make Scenario 1 which creates a Grow payment link
    openPayment: async function(plan) {
        const user = await Auth.getUser();
        if (!user) { window.location.href = 'login.html'; return; }

        try {
            const profile = await Auth.getProfile();
            const res = await fetch(this.MAKE_PAYMENT_WEBHOOK, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    plan,
                    email:    user.email,
                    fullName: (profile && profile.full_name) ? profile.full_name : user.email,
                    phone:    (profile && profile.phone) ? profile.phone : ''
                })
            });
            const data = await res.json();
            if (data.payment_url) {
                window.location.href = data.payment_url;
            } else {
                alert('שגיאה ביצירת קישור תשלום — נסה שוב');
            }
        } catch(err) {
            alert('שגיאת חיבור — נסה שוב: ' + (err.message || ''));
        }
    },

    openProjectExtension: async function(projectId) {
        // For project extensions, use openPayment with a special plan key
        // or implement a separate Grow payment link for extensions
        await this.openPayment('project_extension');
    }
};

// ==========================================
// Measurement Inbox API (WhatsApp → AnyCloset)
// ==========================================

window.MeasurementInbox = {
    INGEST_URL: SUPABASE_URL + '/functions/v1/upload-measurement',

    getIngestToken: async function() {
        const sb = _getClient(); if (!sb) return { error: 'SDK not loaded' };
        const billingId = await Auth.getBillingUserId();
        if (!billingId) return { error: 'לא מחובר' };
        const { data, error } = await sb
            .from('profiles')
            .select('whatsapp_ingest_token')
            .eq('id', billingId)
            .single();
        if (error) return { error: error.message };
        return { token: data && data.whatsapp_ingest_token || null };
    },

    ensureIngestToken: async function(rotate) {
        const sb = _getClient(); if (!sb) return { error: 'SDK not loaded' };
        const profile = await Auth.getProfile();
        if (!profile) return { error: 'לא מחובר' };
        if (profile.company_role === 'agent') {
            return this.getIngestToken();
        }
        const user = await Auth.getUser();
        if (!user) return { error: 'לא מחובר' };
        if (!rotate) {
            const cur = await this.getIngestToken();
            if (cur.error) return cur;
            if (cur.token) return { token: cur.token };
        }
        // Token is generated server-side; profiles.whatsapp_ingest_token is not client-writable
        const { data, error } = await sb.rpc('rotate_my_whatsapp_ingest_token');
        if (error) return { error: error.message };
        return { token: data };
    },

    webhookUrlForToken: function(token) {
        if (!token) return '';
        var origin = '';
        try { origin = (window.location && window.location.origin) ? window.location.origin : ''; } catch (e) {}
        if (!origin) origin = 'https://anycloset3d.vercel.app';
        return origin + '/upload-measurement.html?t=' + encodeURIComponent(token);
    },

    list: async function(opts) {
        const sb = _getClient(); if (!sb) return [];
        opts = opts || {};
        let q = sb
            .from('measurement_inbox')
            .select('id, source_phone, sender_name, caption, file_name, mime_type, file_size, storage_path, public_url, status, linked_project_id, external_message_id, created_at, linked_at')
            .order('created_at', { ascending: false })
            .limit(opts.limit || 100);
        if (opts.status) q = q.eq('status', opts.status);
        const { data, error } = await q;
        if (error) {
            console.warn('MeasurementInbox.list', error.message);
            return [];
        }
        return data || [];
    },

    countUnread: async function() {
        const sb = _getClient(); if (!sb) return 0;
        const { count, error } = await sb
            .from('measurement_inbox')
            .select('id', { count: 'exact', head: true })
            .eq('status', 'unread');
        if (error) return 0;
        return count || 0;
    },

    countsByProject: async function() {
        const sb = _getClient(); if (!sb) return {};
        const { data, error } = await sb
            .from('project_attachments')
            .select('project_id');
        if (error) {
            console.warn('MeasurementInbox.countsByProject', error.message);
            return {};
        }
        const map = {};
        (data || []).forEach(function(row) {
            if (!row.project_id) return;
            map[row.project_id] = (map[row.project_id] || 0) + 1;
        });
        return map;
    },

    listForProject: async function(projectId) {
        const sb = _getClient(); if (!sb) return [];
        const { data, error } = await sb
            .from('project_attachments')
            .select('id, file_name, mime_type, storage_path, public_url, label, created_at')
            .eq('project_id', projectId)
            .order('created_at', { ascending: false });
        if (error) {
            const res2 = await sb
                .from('project_attachments')
                .select('id, file_name, mime_type, storage_path, public_url, label')
                .eq('project_id', projectId);
            if (res2.error) {
                console.warn('MeasurementInbox.listForProject', res2.error.message);
                return [];
            }
            return res2.data || [];
        }
        return data || [];
    },

    getSignedUrl: async function(storagePath, expiresSec) {
        const sb = _getClient(); if (!sb) return { error: 'SDK not loaded' };
        const { data, error } = await sb.storage
            .from('measurements')
            .createSignedUrl(storagePath, expiresSec || 3600);
        if (error) return { error: error.message };
        return { url: data && data.signedUrl };
    },

    dismiss: async function(id) {
        const sb = _getClient(); if (!sb) return { error: 'SDK not loaded' };
        const { error } = await sb
            .from('measurement_inbox')
            .update({ status: 'dismissed' })
            .eq('id', id);
        if (error) return { error: error.message };
        return { success: true };
    },

    linkToProject: async function(measurementId, projectId, opts) {
        const sb = _getClient(); if (!sb) return { error: 'SDK not loaded' };
        opts = opts || {};
        const user = await Auth.getUser();
        if (!user) return { error: 'לא מחובר' };

        const { data: m, error: mErr } = await sb
            .from('measurement_inbox')
            .select('*')
            .eq('id', measurementId)
            .single();
        if (mErr || !m) return { error: (mErr && mErr.message) || 'מדידה לא נמצאה' };

        const { data: proj, error: pErr } = await sb
            .from('projects')
            .select('id, name, order_status')
            .eq('id', projectId)
            .single();
        if (pErr || !proj) return { error: (pErr && pErr.message) || 'פרויקט לא נמצא' };

        const { error: aErr } = await sb.from('project_attachments').insert({
            project_id: projectId,
            user_id: user.id,
            measurement_id: measurementId,
            label: opts.label || 'מדידה מהשטח',
            file_name: m.file_name,
            mime_type: m.mime_type,
            storage_path: m.storage_path,
            public_url: m.public_url
        });
        if (aErr) return { error: aErr.message };

        const { error: uErr } = await sb
            .from('measurement_inbox')
            .update({
                status: 'linked',
                linked_project_id: projectId,
                linked_at: new Date().toISOString()
            })
            .eq('id', measurementId);
        if (uErr) return { error: uErr.message };

        if (opts.setMeasured !== false && Projects.ORDER_STATUS_KEYS.indexOf('measured') !== -1) {
            const st = proj.order_status || 'quote';
            if (st === 'quote' || !st) {
                await Projects.updateOrderStatus(projectId, 'measured');
            }
        }

        return { success: true, projectId: projectId };
    },

    subscribe: function(onChange) {
        const sb = _getClient(); if (!sb || typeof onChange !== 'function') return null;
        const channel = sb
            .channel('measurement_inbox_live')
            .on(
                'postgres_changes',
                { event: '*', schema: 'public', table: 'measurement_inbox' },
                function(payload) { onChange(payload); }
            )
            .subscribe();
        return channel;
    }
};

window.CompanyAgents = {
    list: function() {
        return Auth._invokeCompanyFn({ action: 'list' });
    },
    create: function(fullName, username, password) {
        return Auth._invokeCompanyFn({
            action: 'create',
            full_name: fullName,
            username: username,
            password: password
        });
    },
    disable: function(userId) {
        return Auth._invokeCompanyFn({ action: 'disable', user_id: userId });
    },
    enable: function(userId) {
        return Auth._invokeCompanyFn({ action: 'enable', user_id: userId });
    },
    remove: function(userId) {
        return Auth._invokeCompanyFn({ action: 'delete', user_id: userId });
    },
    resetPassword: function(userId, password) {
        return Auth._invokeCompanyFn({ action: 'reset_password', user_id: userId, password: password });
    },
    setDefaultVisibility: function(visibility) {
        return Auth._invokeCompanyFn({ action: 'set_default_visibility', default_visibility: visibility });
    },
    transferProject: function(projectId, toUserId) {
        return Auth._invokeCompanyFn({ action: 'transfer_project', project_id: projectId, to_user_id: toUserId });
    }
};

// ==========================================
// Feature Gate Helper — use in UI code
// ==========================================

/**
 * Check if current user has a specific feature.
 * Usage: if (await canUse('canExportPDF')) { ... }
 */
window.canUse = async function(featureKey) {
    const features = await Auth.getFeatures();
    return !!features[featureKey];
};

/**
 * Cache features for the session (call once on page load).
 * After calling this, use window._features.canExportPDF etc. synchronously.
 */
window._features = null;
window.loadFeatures = async function() {
    window._plan = await Auth.getPlan();
    window._features = window._plan.features || PLAN_LIMITS['free'].features;
    window._trialWatermark = !!window._plan.isTrial;
    return window._features;
};