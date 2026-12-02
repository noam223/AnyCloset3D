// Live co-browsing support sessions for AnyCloset 3D.
// Customer creates a session from the Help button; admin joins via ?support=<token>.
// Sends Email (via Resend if RESEND_API_KEY is set) + WhatsApp (via Green API if configured,
// and always returns a pre-filled wa.me link for 1-click WhatsApp).
import { serve } from 'https://deno.land/std@0.168.0/http/server.ts';
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
};

const SUPPORT_EMAIL = Deno.env.get('SUPPORT_EMAIL') || 'anycloset3d@gmail.com';
const SUPPORT_WA_PHONE = Deno.env.get('SUPPORT_WA_PHONE') || '972552540066';
const DEFAULT_ORIGIN = 'https://anycloset3d.com';

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { ...CORS, 'Content-Type': 'application/json' },
  });

function randomToken(len = 20): string {
  const bytes = new Uint8Array(len);
  crypto.getRandomValues(bytes);
  const chars = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789';
  let out = '';
  for (let i = 0; i < len; i++) out += chars[bytes[i] % chars.length];
  return out;
}

async function isUserAdmin(userToken: string): Promise<boolean> {
  const userClient = createClient(
    Deno.env.get('SUPABASE_URL')!,
    Deno.env.get('SUPABASE_ANON_KEY')!,
    { global: { headers: { Authorization: `Bearer ${userToken}` } } },
  );
  const { data, error } = await userClient.rpc('is_app_admin');
  return !error && data === true;
}

async function sendSupportEmail(opts: {
  customerName: string;
  customerEmail: string;
  customerPhone: string;
  projectName: string;
  note: string;
  joinUrl: string;
}): Promise<boolean> {
  const apiKey = Deno.env.get('RESEND_API_KEY');
  if (!apiKey) return false;
  const from = Deno.env.get('RESEND_FROM') || 'AnyCloset 3D <onboarding@resend.dev>';
  const html = `
    <div dir="rtl" style="font-family:Arial,sans-serif;max-width:560px;margin:0 auto;padding:20px;border:1px solid #e2e8f0;border-radius:12px;">
      <h2 style="margin:0 0 12px;color:#1e3a5f;">בקשת תמיכה בלייב — AnyCloset 3D</h2>
      <p style="margin:6px 0;"><b>לקוח:</b> ${opts.customerName || 'לא צוין'} (${opts.customerEmail || ''})</p>
      ${opts.customerPhone ? `<p style="margin:6px 0;"><b>טלפון:</b> ${opts.customerPhone}</p>` : ''}
      <p style="margin:6px 0;"><b>פרויקט:</b> ${opts.projectName || 'ללא שם'}</p>
      ${opts.note ? `<p style="margin:6px 0;"><b>הערה:</b> ${opts.note}</p>` : ''}
      <div style="margin:20px 0;">
        <a href="${opts.joinUrl}" style="display:inline-block;background:#2563eb;color:#fff;text-decoration:none;padding:12px 22px;border-radius:8px;font-weight:700;">
          התחבר לשליטה בלייב בפרויקט
        </a>
      </div>
      <p style="font-size:12px;color:#64748b;">הקישור תקף לשעתיים ופתוח לאדמינים בלבד.<br>${opts.joinUrl}</p>
    </div>
  `;
  try {
    const res = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        from,
        to: [SUPPORT_EMAIL],
        subject: `תמיכה בלייב: ${opts.customerName || opts.customerEmail || 'לקוח'} — ${opts.projectName || 'פרויקט'}`,
        html,
      }),
    });
    return res.ok;
  } catch (e) {
    console.warn('[support-session] email failed:', e);
    return false;
  }
}

async function sendSupportWhatsApp(message: string): Promise<boolean> {
  const idInstance = Deno.env.get('GREEN_API_ID_INSTANCE');
  const apiToken = Deno.env.get('GREEN_API_TOKEN');
  if (!idInstance || !apiToken) {
    console.warn('[support-session] WhatsApp skipped: GREEN_API_ID_INSTANCE or GREEN_API_TOKEN missing');
    return false;
  }
  // Accept "9725XXXXXXXX", "+9725XXXXXXXX", "9725XXXXXXXX@c.us" etc. and normalize to Green API's format.
  const rawChat = Deno.env.get('SUPPORT_WA_CHAT_ID') || SUPPORT_WA_PHONE;
  const chatId = `${rawChat.replace(/@c\.us$/i, '').replace(/\D/g, '')}@c.us`;
  try {
    const res = await fetch(
      `https://api.green-api.com/waInstance${idInstance}/sendMessage/${apiToken}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ chatId, message }),
      },
    );
    if (!res.ok) {
      const detail = await res.text().catch(() => '');
      console.warn('[support-session] green-api sendMessage not ok:', res.status, detail.slice(0, 300));
    }
    return res.ok;
  } catch (e) {
    console.warn('[support-session] whatsapp failed:', e);
    return false;
  }
}

serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS });
  if (req.method !== 'POST') return json({ error: 'method_not_allowed' }, 405);

  const sb = createClient(
    Deno.env.get('SUPABASE_URL')!,
    Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!,
  );

  const authHeader = req.headers.get('Authorization') || '';
  const userToken = authHeader.replace(/^Bearer\s+/i, '').trim();
  if (!userToken) return json({ error: 'unauthorized' }, 401);

  const { data: { user }, error: userErr } = await sb.auth.getUser(userToken);
  if (userErr || !user) return json({ error: 'unauthorized' }, 401);

  const body = await req.json().catch(() => ({}));
  const action = String(body.action || '');

  // ── 1. Customer creates a live support session ───────────────────────────
  if (action === 'create') {
    const projectId = body.projectId ? String(body.projectId) : null;
    const projectName = String(body.projectName || '').slice(0, 200);
    const note = String(body.note || '').slice(0, 500);
    let customerPhone = String(body.customerPhone || '').slice(0, 40);
    let customerName = String(body.customerName || '').slice(0, 120);
    let businessName = '';

    // Enrich from profiles table if available
    const { data: prof } = await sb
      .from('profiles')
      .select('full_name, business_name, phone')
      .eq('id', user.id)
      .maybeSingle();
    if (prof) {
      if (!customerName) customerName = prof.full_name || prof.business_name || '';
      if (!customerPhone) customerPhone = prof.phone || '';
      businessName = prof.business_name || '';
    }
    if (!customerName) {
      customerName = (user.user_metadata?.full_name as string) || user.email || 'לקוח';
    }
    if (!customerPhone) {
      customerPhone = (user.user_metadata?.phone as string) || (user.phone as string) || '';
    }

    const token = randomToken(20);
    const { data: sess, error: insErr } = await sb
      .from('live_support_sessions')
      .insert({
        token,
        project_id: projectId,
        project_name: projectName || null,
        customer_id: user.id,
        customer_name: customerName,
        customer_email: user.email || null,
        customer_phone: customerPhone || null,
        note: note || null,
        status: 'waiting',
      })
      .select('*')
      .single();

    if (insErr) return json({ error: insErr.message }, 500);

    const origin = (typeof body.origin === 'string' && /^https?:\/\//.test(body.origin))
      ? body.origin.replace(/\/$/, '')
      : DEFAULT_ORIGIN;
    const joinUrl = `${origin}/index.html?support=${token}`;

    const waText = [
      'בקשת תמיכה בלייב — AnyCloset 3D',
      `לקוח: ${customerName}`,
      businessName && businessName !== customerName ? `עסק: ${businessName}` : '',
      `טלפון: ${customerPhone || 'לא הוזן'}`,
      user.email ? `מייל: ${user.email}` : '',
      projectName ? `פרויקט: ${projectName}` : '',
      note ? `הערה: ${note}` : '',
      `קישור לשליטה בלייב:\n${joinUrl}`,
    ].filter(Boolean).join('\n');

    const waUrl = `https://wa.me/${SUPPORT_WA_PHONE}?text=${encodeURIComponent(waText)}`;

    const [emailSent, waSent] = await Promise.all([
      sendSupportEmail({
        customerName,
        customerEmail: user.email || '',
        customerPhone,
        projectName,
        note,
        joinUrl,
      }),
      sendSupportWhatsApp(waText),
    ]);

    return json({
      ok: true,
      token,
      joinUrl,
      waUrl,
      emailSent,
      waSent,
      session: sess,
    });
  }

  // ── 2. Admin joins a live support session ────────────────────────────────
  if (action === 'join') {
    const admin = await isUserAdmin(userToken);
    if (!admin) return json({ error: 'admin_only' }, 403);

    const token = String(body.token || '').trim();
    if (!token) return json({ error: 'missing_token' }, 400);

    const { data: sess, error: sErr } = await sb
      .from('live_support_sessions')
      .select('*')
      .eq('token', token)
      .maybeSingle();

    if (sErr || !sess) return json({ error: 'session_not_found' }, 404);
    if (sess.status === 'ended') return json({ error: 'session_ended' }, 410);
    if (sess.expires_at && new Date(sess.expires_at).getTime() < Date.now()) {
      return json({ error: 'session_expired' }, 410);
    }

    await sb
      .from('live_support_sessions')
      .update({ status: 'active', admin_id: user.id })
      .eq('id', sess.id);

    let project = null;
    if (sess.project_id) {
      const { data: proj } = await sb
        .from('projects')
        .select('id, name, project_data, order_status')
        .eq('id', sess.project_id)
        .maybeSingle();
      project = proj || null;
    }

    return json({ ok: true, session: { ...sess, status: 'active', admin_id: user.id }, project });
  }

  // ── 3. Admin saves updated project back to customer's project ────────────
  if (action === 'save_project') {
    const admin = await isUserAdmin(userToken);
    if (!admin) return json({ error: 'admin_only' }, 403);

    const token = String(body.token || '').trim();
    const { data: sess } = await sb
      .from('live_support_sessions')
      .select('id, project_id, status')
      .eq('token', token)
      .maybeSingle();

    if (!sess || sess.status === 'ended') return json({ error: 'session_inactive' }, 400);
    if (!sess.project_id) return json({ error: 'no_project_id' }, 400);

    const { error: upErr } = await sb
      .from('projects')
      .update({
        project_data: body.projectData,
        updated_at: new Date().toISOString(),
      })
      .eq('id', sess.project_id);

    if (upErr) return json({ error: upErr.message }, 500);
    return json({ ok: true });
  }

  // ── 4. End session (customer or admin) ───────────────────────────────────
  if (action === 'end') {
    const token = String(body.token || '').trim();
    const { data: sess } = await sb
      .from('live_support_sessions')
      .select('id, customer_id')
      .eq('token', token)
      .maybeSingle();

    if (!sess) return json({ ok: true });
    const admin = await isUserAdmin(userToken);
    if (sess.customer_id !== user.id && !admin) return json({ error: 'forbidden' }, 403);

    await sb
      .from('live_support_sessions')
      .update({ status: 'ended', ended_at: new Date().toISOString() })
      .eq('id', sess.id);

    return json({ ok: true });
  }

  return json({ error: 'unknown_action' }, 400);
});
