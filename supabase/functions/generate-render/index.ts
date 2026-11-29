import { serve } from 'https://deno.land/std@0.168.0/http/server.ts';
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';
import { encode as encodeBase64 } from 'https://deno.land/std@0.168.0/encoding/base64.ts';

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
};

const GEMINI_MODELS = {
  standard: 'gemini-nano-banana-2.1',       // Nano Banana 2.1
  pro:      'gemini-3-pro-image-preview',   // Nano Banana Pro
} as const;
const GEMINI_STANDARD_FALLBACK = 'gemini-3.1-flash-image'; // Nano Banana 2

// Monthly AI quota per plan when profiles.ai_renders_quota is NULL. Keep in sync with aiRendersQuota in auth.js.
function planRenderQuota(plan?: string | null): number {
  const p = String(plan || '');
  if (p.startsWith('designer_premium') || p.startsWith('carpenter_')) return 100;
  if (p.startsWith('designer_')) return 30;
  return 50;
}

const TRIAL_WATERMARK =
  '/upload/l_text:Arial_56_bold:AnyCloset%203D%20%E2%80%A2%20TRIAL,co_white,o_40,a_-30,fl_tiled,x_160,y_160/';

const MATERIAL_HE: Record<string, string> = {
  white_matte: 'לבן מט', white_gloss: 'לבן מבריק', black_matte: 'שחור מט',
  gray_light: 'אפור בהיר', gray_dark: 'אפור כהה', beige: 'בז\'',
  brown_light: 'חום בהיר', brown_dark: 'חום כהה', oak: 'אלון', walnut: 'אגוז', pine: 'אורן',
};

function roomContext(presetId?: string | null): string {
  if (presetId === 'bathroom') return 'חדר אמבטיה. כיור ומראה רק אם הם חלק מהארון או מהייחוס.';
  if (presetId === 'kitchen') return 'מטבח. ארונות תחתונים, לא ארון בגדים.';
  if (presetId === 'sliding' || presetId === 'walkin') return 'חדר הלבשה / חדר שינה, ארון בגדים מובנה לאורך הקיר.';
  if (presetId === 'corner-left' || presetId === 'corner-right' || presetId === 'corner-unit') return 'פינת חדר, הארון יושב בפינה כמו בייחוס.';
  if (presetId === 'writing-desk') return 'פינת עבודה. השולחן הוא הרהיט הראשי.';
  if (presetId === 'floating-shelf') return 'קיר נקי. המדף הצף הוא הנושא.';
  return 'חדר שינה, הארון צמוד לקיר האחורי.';
}

function closureLine(spec: Record<string, unknown>): string {
  const line = spec.closureLine;
  if (typeof line === 'string' && line.trim()) return line.trim();
  return 'ללא סגירה לתקרה וללא פסי סגירה בצדדים: אל תוסיף לוח, "כובע" או מסגרת מעל הארון או לצדיו. גובה הארון מסתיים בקו העליון של הגוף.';
}

function openCellsNote(spec: Record<string, unknown>): string {
  if (!spec.hasOpenCells) return '';
  const cnt = (spec.openCellCount as number) || 1;
  if (spec.hasSideOpenCells) {
    const dirMap: Record<string, string> = { left: 'שמאל', right: 'ימין', both: 'שני הצדדים' };
    const dirHe = spec.sideOpenDir ? (dirMap[String(spec.sideOpenDir)] || '') : '';
    const sideDesc = dirHe
      ? ` הדופן הפתוחה בצד ${dirHe} (מבט חזית — מהעמדה שלך, כפי שרואים את הארון).`
      : ' הדופן הצדדית פתוחה (מבט חזית).';
    return cnt === 1
      ? `- תא פתוח אחד ללא דלת — פתוח מהחזית ומהצד (ללא לוח צד).${sideDesc}`
      : `- ${cnt} תאים פתוחים ללא דלתות, חלקם פתוחים גם מהצד.${sideDesc}`;
  }
  return cnt === 1
    ? '- תא פתוח אחד ללא דלת — הצג אותו פתוח לחלוטין.'
    : `- ${cnt} תאים פתוחים ללא דלתות — הצג את כולם פתוחים.`;
}

function fidelityAppendix(spec: Record<string, unknown>): string {
  return `\n---\nהגבלות חובה:\n` +
    `- הארון והחדר חייבים להיות זהים לתמונות הייחוס: מידות, פרופורציות, חלוקה, מספר דלתות ומגירות, ידיות, גוונים, צוקל, פנים גלוי ותוספות.\n` +
    `- התמונה אחת ומחולקת לשני פאנלים שווים: ימין חוץ עם דלתות סגורות, שמאל פנים של אותו ארון עם הדלתות פתוחות על הציר. בלי כיתוב ובלי מסגרת. במדף צף — פאנל אחד בלבד.\n` +
    `- אין לשנות את העיצוב. אין להוסיף או להסיר דלתות, מגירות, מדפים, כוורות, מוצרי חשמל, חלונות, נישות או רהיטים שמסתירים את הארון. פתיחת הדלתות בפאנל הפנים אינה שינוי עיצוב.\n` +
    `- ללא טקסט, לוגו, סימן מים, מידות או מסגרת מסך בתוצאה.\n` +
    `- ${closureLine(spec)}`;
}

function editPrompt(instruction: string): string {
  return 'ערוך את התמונה המצורפת לפי ההוראה הבאה בלבד:\n' +
    `«${instruction}»\n\n` +
    'כללים:\n' +
    '- שנה רק את מה שההוראה מבקשת. כל השאר נשאר זהה ככל האפשר: הארון (מבנה, חלוקה, דלתות, מגירות, ידיות, גוונים), זווית המצלמה, התאורה, החדר והקומפוזיציה.\n' +
    '- התוצאה נשארת צילום פוטוריאליסטי באותה רזולוציה ויחס גובה-רוחב.\n' +
    '- ללא טקסט, לוגו או סימני מים.';
}

function buildDefaultPrompt(
  spec: Record<string, unknown>,
  hex_color: string | undefined,
  single_view: boolean,
  hasRightImage: boolean,
): string {
  const imagesIntro = single_view
    ? 'מצורפת תמונת ייחוס אחת מהזווית הנוכחית בתוכנת התכנון.'
    : hasRightImage
      ? 'מצורפות 3 תמונות ייחוס של אותו ארון (סדר חשוב):\n1) חזית ישרה — פרופורציות מדויקות\n2) זווית תלת-ממד משמאל\n3) זווית תלת-ממד מימין'
      : 'מצורפות 2 תמונות ייחוס:\n1) חזית ישרה\n2) זווית תלת-ממד';

  const dims = [
    spec.widthCm ? `רוחב ${spec.widthCm} ס"מ` : '',
    spec.heightCm ? `גובה ${spec.heightCm} ס"מ` : '',
    spec.depthCm ? `עומק ${spec.depthCm} ס"מ` : '',
  ].filter(Boolean).join(', ');

  const bodyKey = String(spec.materialBody || spec.materialExternal || '');
  const colorLine = hex_color
    ? `צבע גוף/חזית דומיננטי: ${hex_color}${MATERIAL_HE[bodyKey] ? ` (${MATERIAL_HE[bodyKey]})` : ''}.`
    : (MATERIAL_HE[bodyKey] ? `גוון גוף: ${MATERIAL_HE[bodyKey]}.` : '');

  const asLines = (v: unknown): string[] =>
    Array.isArray(v) ? v.filter((x) => typeof x === 'string' && x.trim()).map((x) => String(x)) : [];

  const frontLines: string[] = [];
  if (Array.isArray(spec.frontsLayout)) {
    for (const wing of spec.frontsLayout as Array<{ title?: string; columns?: string[] }>) {
      if (wing?.title) frontLines.push(String(wing.title));
      for (const col of wing?.columns || []) if (col) frontLines.push(String(col));
    }
  }

  const specLines = [
    ...asLines(spec.groupLines),
    typeof spec.typeLine === 'string' ? spec.typeLine : '',
    typeof spec.shapeLine === 'string' ? spec.shapeLine : '',
    typeof spec.frontLine === 'string' ? spec.frontLine : '',
    dims ? `מידות חיצוניות: ${dims}.` : '',
    ...asLines(spec.wingDimLines),
    colorLine,
    typeof spec.colorFrontsLabel === 'string' ? `חזיתות: ${spec.colorFrontsLabel}.` : '',
    spec.columns && !frontLines.length ? `חלוקה: ${spec.columns} עמודות אנכיות.` : '',
    typeof spec.plinthText === 'string' ? spec.plinthText : ((spec.plinthHeightCm as number) > 0 ? `צוקל בגובה ${spec.plinthHeightCm} ס"מ — שמור בדיוק.` : ''),
    typeof spec.sideDeskLine === 'string' ? spec.sideDeskLine : (spec.hasSideDesk ? 'כולל שולחן צד משולב — שמור על מיקומו ביחס לארון.' : ''),
    ...asLines(spec.featureLines),
    spec.numSlidingDoors ? `ארון הזזה עם ${spec.numSlidingDoors} דלתות הזזה${spec.slidingProfile ? `, פרופיל ${spec.slidingProfile}` : ''}.` : '',
    ...asLines(spec.slidingDoorLines),
    ...asLines(spec.slidingNotes),
    ...frontLines,
    spec.hasDoors === false ? 'ללא דלתות — כל התאים פתוחים מהחזית.' : '',
    ...asLines(spec.materialExtraLines),
    frontLines.length ? '' : openCellsNote(spec),
    closureLine(spec),
    ...asLines(spec.roomLines),
  ].filter(Boolean);

  return imagesIntro + '\n\n' +
    (spec.presetId === 'floating-shelf'
      ? 'משימה: צור תמונה פוטוריאליסטית אחת (צילום אדריכלי פנים) של אותו מדף בדיוק, מותקן בסביבה אמיתית.\n\n'
      : 'משימה: צור תמונה פוטוריאליסטית אחת, מחולקת לשני פאנלים שווים זה לצד זה, של אותו ארון. ימין: חוץ, דלתות סגורות. שמאל: פנים, אותן דלתות פתוחות על הציר. בלי כיתוב ובלי מסגרת.\n\n') +
    'דיוק מוחלט (אל תסטה מהייחוס):\n' +
    '- שמור זהות מלאה של הארון: צורה, חלוקה, ידיות, צבעים, עומק, גובה ופנים גלוי.\n' +
    '- בפאנל החוץ אל תוסיף דלתות לתאים פתוחים ואל תסגור תאים שפתוחים בייחוס. בפאנל הפנים רק פותחים את הדלתות הקיימות.\n' +
    '- על מוט תלייה ועל סורבטו תלויים בגדים. בכוורת ובמדפים גלויים יש מעט נוי בלבד. במגירות אין נוי. אל תוסיף חלון, נישה או רהיט שאינם בייחוס.\n' +
    `- ${closureLine(spec)}\n` +
    (specLines.length ? '\nמפרט:\n' + specLines.map(l => (l.startsWith('- ') ? l : `- ${l}`)).join('\n') + '\n' : '\n') +
    '\nסביבה וצילום:\n' +
    `- ${roomContext(spec.presetId as string)}\n` +
    '- הארון צמוד לקיר, לא חוסם אותו ריהוט אחר.\n' +
    (spec.hasRoomWindow
      ? '- תאורה: אור יום רך מהחלונות שבתכנון, בלי חלון נוסף. צללים טבעיים, ללא פלאש קשה.\n'
      : '- תאורה: אור יום רך ומפוזר, בלי לצייר חלון. צללים טבעיים, ללא פלאש קשה.\n') +
    '- זווית מצלמה: 3/4 קדמית קלה, גובה עיניים, תחושת עדשת 35mm.\n' +
    '- טקסטורות מלמינה/עץ מציאותיות, ללא מראה "רינדור מחשב" או פלסטיקי.';
}

serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS });

  try {
    // ── 1. Auth ──────────────────────────────────────────────────────────────
    const authHeader = req.headers.get('Authorization');
    if (!authHeader) return json({ error: 'Unauthorized' }, 401);

    const sb = createClient(
      Deno.env.get('SUPABASE_URL')!,
      Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!
    );

    const { data: { user }, error: authErr } = await sb.auth.getUser(
      authHeader.replace('Bearer ', '')
    );
    if (authErr || !user) return json({ error: 'Unauthorized' }, 401);

    // ── 2. Check quota & enabled flag from profile ───────────────────────────
    const { data: profile } = await sb
      .from('profiles')
      .select('ai_renders_enabled, ai_renders_quota, subscription_status, trial_ends_at, plan')
      .eq('id', user.id)
      .single();

    const aiEnabled = profile?.ai_renders_enabled !== false;
    if (!aiEnabled) return json({ error: 'ai_disabled' }, 403);

    const isTrial = profile?.subscription_status === 'trial';
    if (isTrial && profile?.trial_ends_at && new Date(profile.trial_ends_at) <= new Date()) {
      return json({ error: 'trial_expired' }, 403);
    }
    const QUOTA = isTrial ? 5 : (profile?.ai_renders_quota ?? planRenderQuota(profile?.plan));

    const { data: countData, error: countErr } = await sb.rpc(
      'get_ai_renders_count_this_month',
      { p_user_id: user.id }
    );
    if (countErr) return json({ error: 'Could not check quota' }, 500);

    const usedCount = countData ?? 0;
    if (usedCount >= QUOTA) {
      return json({ error: 'quota_exceeded', used: usedCount, limit: QUOTA }, 429);
    }

    // ── 3. Parse body ────────────────────────────────────────────────────────
    const { image_front, image_3d, image_3d_right, extra_images, hex_color, project_id, preset_id, cabinet_spec, custom_prompt, single_view, model_tier, edit_image_url, edit_instruction } = await req.json();
    const CLOUD_NAME = Deno.env.get('CLOUDINARY_CLOUD_NAME')!;
    const isEdit = !!edit_image_url;
    if (isEdit) {
      if (!String(edit_instruction || '').trim()) return json({ error: 'edit_instruction required' }, 400);
      if (!String(edit_image_url).startsWith(`https://res.cloudinary.com/${CLOUD_NAME}/image/upload/`)) {
        return json({ error: 'invalid edit_image_url' }, 400);
      }
    } else if (!image_front) {
      return json({ error: 'image_front required' }, 400);
    }

    const tier = model_tier === 'pro' ? 'pro' : 'standard';
    const geminiModel = GEMINI_MODELS[tier];
    const spec = (cabinet_spec || {}) as Record<string, unknown>;
    const hasRightImage = !!image_3d_right;

    const instructions = isEdit
      ? editPrompt(String(edit_instruction).trim())
      : custom_prompt?.trim()
        ? custom_prompt.trim() + fidelityAppendix(spec)
        : buildDefaultPrompt(spec, hex_color, !!single_view, hasRightImage);

    // ── 4. Build Gemini parts (interleaved image labels) ─────────────────────
    const parts: Array<{ text?: string; inlineData?: { mimeType: string; data: string } }> = [];

    if (isEdit) {
      const srcUrl = String(edit_image_url).replace(TRIAL_WATERMARK, '/upload/');
      const srcRes = await fetch(srcUrl);
      if (!srcRes.ok) return json({ error: 'Could not load image to edit' }, 400);
      const srcMime = srcRes.headers.get('content-type') || 'image/jpeg';
      parts.push({ text: 'התמונה לעריכה:' });
      parts.push({ inlineData: { mimeType: srcMime, data: encodeBase64(new Uint8Array(await srcRes.arrayBuffer())) } });
    } else if (single_view) {
      const cleanFront = image_front.replace(/^data:image\/\w+;base64,/, '');
      parts.push({ text: 'תמונת ייחוס — מבט מהזווית הנוכחית:' });
      parts.push({ inlineData: { mimeType: 'image/jpeg', data: cleanFront } });
    } else {
      const cleanFront = image_front.replace(/^data:image\/\w+;base64,/, '');
      parts.push({ text: 'תמונת ייחוס 1 — חזית ישרה (פרופורציות מדויקות):' });
      parts.push({ inlineData: { mimeType: 'image/jpeg', data: cleanFront } });

      const mime3d = (image_3d || '').startsWith('data:image/png') ? 'image/png' : 'image/jpeg';
      const clean3d = (image_3d || image_front).replace(/^data:image\/\w+;base64,/, '');
      parts.push({ text: '\nתמונת ייחוס 2 — זווית תלת-ממד משמאל:' });
      parts.push({ inlineData: { mimeType: mime3d, data: clean3d } });

      if (image_3d_right) {
        const mime3dR = image_3d_right.startsWith('data:image/png') ? 'image/png' : 'image/jpeg';
        const clean3dR = image_3d_right.replace(/^data:image\/\w+;base64,/, '');
        parts.push({ text: '\nתמונת ייחוס 3 — זווית תלת-ממד מימין:' });
        parts.push({ inlineData: { mimeType: mime3dR, data: clean3dR } });
      }
    }

    if (extra_images && Array.isArray(extra_images)) {
      extra_images.forEach((img: string, i: number) => {
        if (!img) return;
        const extraMime = img.startsWith('data:image/png') ? 'image/png' : 'image/jpeg';
        const extraData = img.replace(/^data:image\/\w+;base64,/, '');
        parts.push({ text: isEdit ? `\nתמונת עזר ${i + 1} (לשימוש לפי ההוראה):` : `\nתמונת ייחוס נוספת ${i + 1}:` });
        parts.push({ inlineData: { mimeType: extraMime, data: extraData } });
      });
    }

    parts.push({ text: '\n\n' + instructions + (tier === 'pro'
      ? '\n\nמצב PRO (Nano Banana Pro): איכות מקסימלית, פרטים מיקרו-ריאליסטיים בתאורה, טקסטורות ורקע — תוך שמירה מוחלטת על זהות הארון מתמונות הייחוס.'
      : '') });

    const GEMINI_KEY = Deno.env.get('GEMINI_API_KEY')!;
    const geminiUrl = (model: string) =>
      `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${GEMINI_KEY}`;

    const generationConfig: Record<string, unknown> = {
      responseModalities: ['IMAGE', 'TEXT'],
    };
    if (tier === 'pro') {
      generationConfig.imageConfig = { imageSize: '2K' };
    }

    const callGemini = (model: string) => fetch(geminiUrl(model), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        contents: [{ role: 'user', parts }],
        generationConfig,
      }),
    });

    let geminiRes = await callGemini(geminiModel);
    if (!geminiRes.ok && tier === 'standard' && (geminiRes.status === 404 || geminiRes.status === 400)) {
      console.warn(`${geminiModel} unavailable (${geminiRes.status}): ${await geminiRes.text()} — falling back to ${GEMINI_STANDARD_FALLBACK}`);
      geminiRes = await callGemini(GEMINI_STANDARD_FALLBACK);
    }

    if (!geminiRes.ok) {
      const errText = await geminiRes.text();
      console.error('Gemini error:', errText);
      return json({ error: 'Gemini API error', details: errText }, 502);
    }

    const geminiData = await geminiRes.json();
    const imagePart = geminiData?.candidates?.[0]?.content?.parts?.find(
      (p: { inlineData?: { mimeType?: string } }) => p.inlineData?.mimeType?.startsWith('image/')
    );
    if (!imagePart) {
      console.error('No image part in Gemini response:', JSON.stringify(geminiData));
      return json({ error: 'No image returned from Gemini', details: geminiData }, 502);
    }

    const resultBase64 = `data:${imagePart.inlineData.mimeType};base64,${imagePart.inlineData.data}`;

    // ── 5. Upload to Cloudinary ──────────────────────────────────────────────
    const UPLOAD_PRESET = Deno.env.get('CLOUDINARY_UPLOAD_PRESET') ?? 'ai_renders';

    const formData = new FormData();
    formData.append('file', resultBase64);
    formData.append('upload_preset', UPLOAD_PRESET);
    formData.append('folder', 'ai_renders');

    const cloudRes = await fetch(
      `https://api.cloudinary.com/v1_1/${CLOUD_NAME}/image/upload`,
      { method: 'POST', body: formData }
    );
    if (!cloudRes.ok) {
      const errText = await cloudRes.text();
      console.error('Cloudinary error:', errText);
      return json({ error: 'Cloudinary upload failed', details: errText }, 502);
    }

    const { secure_url: uploadedUrl } = await cloudRes.json();
    const secure_url = isTrial ? String(uploadedUrl).replace('/upload/', TRIAL_WATERMARK) : uploadedUrl;

    // ── 6. Save to DB ────────────────────────────────────────────────────────
    const { data: inserted, error: insertErr } = await sb
      .from('ai_renders')
      .insert({
        user_id:      user.id,
        project_id:   project_id ?? null,
        image_url:    secure_url,
        hex_color:    hex_color ?? null,
        preset_id:    preset_id ?? null,
        cabinet_spec: cabinet_spec ?? null,
      })
      .select('id, created_at')
      .single();

    if (insertErr) {
      console.error('DB insert error:', insertErr);
      return json({ error: 'DB insert failed' }, 500);
    }

    return json({
      success: true,
      id:        inserted.id,
      image_url: secure_url,
      used:      usedCount + 1,
      limit:     QUOTA,
      model_tier: tier,
      created_at: inserted.created_at,
    });

  } catch (e) {
    console.error('Unhandled error:', e);
    return json({ error: 'Internal server error', details: String(e) }, 500);
  }
});

function json(data: unknown, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { ...CORS, 'Content-Type': 'application/json' },
  });
}
