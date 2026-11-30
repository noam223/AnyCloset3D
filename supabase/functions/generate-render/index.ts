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
  if (presetId === 'bathroom') return 'חדר אמבטיה מודרני ונקי, עם כיור ומראה ברקע (לא מסתירים את הארון).';
  if (presetId === 'sliding' || presetId === 'walkin') return 'חדר הלבשה / חדר שינה גדול עם ארון בגדים מובנה לאורך הקיר.';
  if (presetId === 'corner-left' || presetId === 'corner-right') return 'פינת חדר שינה מעוצבת עם הארון בפינה.';
  return 'חדר שינה מעוצב ואיכותי, הארון צמוד לקיר האחורי.';
}

function closureCeilingNote(): string {
  return '- ללא סגירה לתקרה: אל תוסיף לוח אופקי, "כובע" או מסגרת מעל הארון. גובה הארון מסתיים בקו העליון של גוף הארון בלבד.';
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

function fidelityAppendix(): string {
  return `\n---\nהגבלות חובה:\n` +
    `- הארון חייב להיות זהה לתמונות הייחוס: מידות, פרופורציות, חלוקה לעמודות, מספר דלתות/מגירות, ידיות, צבעים, גובה צוקל ועומק.\n` +
    `- אין לשנות את עיצוב הארון, אין להוסיף או להסיר דלתות, מגירות, מדפים או אלמנטים שלא מופיעים בייחוס.\n` +
    `- ללא טקסט, לוגו, סימן מים או מסגרת מסך בתוצאה.\n` +
    `- ${closureCeilingNote().replace(/^- /, '')}`;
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
  hasOpenImage = false,
): string {
  const imagesIntro = single_view
    ? 'מצורפת תמונת ייחוס אחת מהזווית הנוכחית בתוכנת התכנון.'
    : hasOpenImage
      ? 'מצורפות תמונות ייחוס של אותו ארון (סדר חשוב):\n1) חזית עם דלתות — פרופורציות\n2) אותה חזית בלי דלתות — מבנה פנימי\n3) זווית 2 עם דלתות סגורות — זווית הפלט הראשית' +
        (hasRightImage ? '\n4) זווית משלימה מימין' : '')
      : hasRightImage
        ? 'מצורפות 3 תמונות ייחוס של אותו ארון (סדר חשוב):\n1) חזית — פרופורציות מדויקות\n2) זווית 2 — זווית הפלט הראשית\n3) זווית תלת-ממד מימין'
        : 'מצורפות 2 תמונות ייחוס:\n1) חזית\n2) זווית תלת-ממד — זווית הפלט';

  const dims = [
    spec.widthCm ? `רוחב ${spec.widthCm} ס"מ` : '',
    spec.heightCm ? `גובה ${spec.heightCm} ס"מ` : '',
    spec.depthCm ? `עומק ${spec.depthCm} ס"מ` : '',
  ].filter(Boolean).join(', ');

  const bodyKey = String(spec.materialBody || spec.materialExternal || '');
  const colorLine = hex_color
    ? `צבע גוף/חזית דומיננטי: ${hex_color}${MATERIAL_HE[bodyKey] ? ` (${MATERIAL_HE[bodyKey]})` : ''}.`
    : (MATERIAL_HE[bodyKey] ? `גוון גוף: ${MATERIAL_HE[bodyKey]}.` : '');

  const specLines = [
    dims ? `מידות חיצוניות: ${dims}.` : '',
    colorLine,
    spec.columns ? `חלוקה: ${spec.columns} עמודות אנכיות.` : '',
    (spec.plinthHeightCm as number) > 0 ? `צוקל בגובה ${spec.plinthHeightCm} ס"מ — שמור בדיוק.` : '',
    spec.hasDrawers ? 'כולל מגירות בחלק התחתון — שמור על מיקום ופרופורציה.' : '',
    spec.hasDoors === false ? 'ללא דלתות — כל התאים פתוחים מהחזית.' : '',
    spec.hasSideDesk ? 'כולל שולחן צד משולב — שמור על מיקומו ביחס לארון.' : '',
    spec.numSlidingDoors ? `ארון הזזה עם ${spec.numSlidingDoors} דלתות הזזה — שמור מסילות, פרופיל וחלוקת פנלים כבתמונות.` : '',
    openCellsNote(spec),
    closureCeilingNote(),
  ].filter(Boolean);

  const mission = hasOpenImage
    ? 'משימה: באותה תשובה החזר שתי תמונות פוטוריאליסטיות נפרדות של אותו ארון בחדר אמיתי:\n' +
      '1) תמונה ראשונה — דלתות סגורות, מזווית מצלמה זהה לייחוס (3).\n' +
      '2) תמונה שנייה — אותה זווית מצלמה כמו (3), בלי דלתות; המבנה הפנימי לפי ייחוס החזית הפתוחה (2) — לא לפי זווית צד.\n' +
      'אותה סביבה ותאורה בשתי התמונות. שתי תמונות נפרדות — לא קולאז׳.'
    : 'משימה: צור תמונה פוטוריאליסטית אחת (צילום אדריכלי פנים) של אותו ארון בדיוק, מותקן בסביבה אמיתית, מזווית מצלמה זהה לייחוס (2).';

  return imagesIntro + '\n\n' +
    mission + '\n\n' +
    'דיוק מוחלט (אל תסטה מהייחוס):\n' +
    '- שמור זהות מלאה של הארון: צורה, חלוקה, ידיות, צבעים, עומק וגובה.\n' +
    '- אל תוסיף דלתות לתאים פתוחים ואל תסגור תאים שפתוחים בייחוס.\n' +
    `- ${closureCeilingNote().replace(/^- /, '')}\n` +
    (specLines.length ? '\nמפרט:\n' + specLines.map(l => (l.startsWith('- ') ? l : `- ${l}`)).join('\n') + '\n' : '\n') +
    '\nסביבה וצילום:\n' +
    `- ${roomContext(spec.presetId as string)}\n` +
    '- הארון צמוד לקיר, לא חוסם אותו ריהוט אחר.\n' +
    '- תאורה: אור יום רך מחלון בצד, צללים טבעיים, ללא פלאש קשה.\n' +
    '- זווית מצלמה: זהה לייחוס (2) — לא חזית ישרה ולא זווית אחרת. תחושת עדשת 35mm.\n' +
    '- טקסטורות מלמינה/עץ מציאותיות, ללא מראה "רינדור מחשב" או פלסטיקי.';
}

function openInteriorPrompt(baseInstructions: string): string {
  return baseInstructions +
    '\n\n---\nמשימה ממוקדת לתמונה זו בלבד:\n' +
    '- צור תמונה פוטוריאליסטית אחת מזווית מצלמה זהה לייחוס זווית 2 (תמונה 3).\n' +
    '- בלי דלתות/חזיתות — הצג את המבנה הפנימי (מדפים, תאים, מגירות פנים) כפי שמופיע בייחוס החזית הפתוחה (תמונה 2).\n' +
    '- אל תשתמש בזווית צד כבסיס למבנה הפנימי.\n' +
    '- אותה סביבה ותאורה כמו בתמונת החוץ; רק מצב הדלתות שונה.';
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
    const { image_front, image_3d, image_3d_right, image_3d_open, open_interior, extra_images, hex_color, project_id, preset_id, cabinet_spec, custom_prompt, single_view, model_tier, edit_image_url, edit_instruction } = await req.json();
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
    // open_interior: second output uses front-without-doors (already in image_front) — no separate angle-open shot
    const hasOpenImage = !single_view && !isEdit && (!!open_interior || !!image_3d_open);

    const instructions = isEdit
      ? editPrompt(String(edit_instruction).trim())
      : custom_prompt?.trim()
        ? custom_prompt.trim() + fidelityAppendix()
        : buildDefaultPrompt(spec, hex_color, !!single_view, hasRightImage, hasOpenImage);

    type GeminiPart = { text?: string; inlineData?: { mimeType: string; data: string } };

    // ── 4. Build Gemini parts (interleaved image labels) ─────────────────────
    const buildBaseParts = (): GeminiPart[] => {
      const parts: GeminiPart[] = [];
      if (isEdit) return parts; // filled below
      if (single_view) {
        const cleanFront = image_front.replace(/^data:image\/\w+;base64,/, '');
        parts.push({ text: 'תמונת ייחוס — מבט מהזווית הנוכחית:' });
        parts.push({ inlineData: { mimeType: 'image/jpeg', data: cleanFront } });
        return parts;
      }
      const cleanFront = image_front.replace(/^data:image\/\w+;base64,/, '');
      parts.push({ text: 'תמונת ייחוס 1 — חזית עם דלתות (פרופורציות מדויקות):' });
      parts.push({ inlineData: { mimeType: 'image/jpeg', data: cleanFront } });

      if (image_3d_open) {
        const mimeOpen = image_3d_open.startsWith('data:image/png') ? 'image/png' : 'image/jpeg';
        const cleanOpen = image_3d_open.replace(/^data:image\/\w+;base64,/, '');
        parts.push({ text: '\nתמונת ייחוס 2 — אותה חזית בלי דלתות (מבנה פנימי לתמונה השנייה):' });
        parts.push({ inlineData: { mimeType: mimeOpen, data: cleanOpen } });
      }

      const mime3d = (image_3d || '').startsWith('data:image/png') ? 'image/png' : 'image/jpeg';
      const clean3d = (image_3d || image_front).replace(/^data:image\/\w+;base64,/, '');
      const angleN = image_3d_open ? 3 : 2;
      parts.push({ text: `\nתמונת ייחוס ${angleN} — זווית 2 עם דלתות (זווית הפלט הראשית):` });
      parts.push({ inlineData: { mimeType: mime3d, data: clean3d } });

      if (image_3d_right) {
        const mime3dR = image_3d_right.startsWith('data:image/png') ? 'image/png' : 'image/jpeg';
        const clean3dR = image_3d_right.replace(/^data:image\/\w+;base64,/, '');
        parts.push({ text: `\nתמונת ייחוס ${angleN + 1} — זווית משלימה מימין:` });
        parts.push({ inlineData: { mimeType: mime3dR, data: clean3dR } });
      }
      return parts;
    };

    const appendExtras = (parts: GeminiPart[]) => {
      if (!extra_images || !Array.isArray(extra_images)) return;
      extra_images.forEach((img: string, i: number) => {
        if (!img) return;
        const extraMime = img.startsWith('data:image/png') ? 'image/png' : 'image/jpeg';
        const extraData = img.replace(/^data:image\/\w+;base64,/, '');
        parts.push({ text: isEdit ? `\nתמונת עזר ${i + 1} (לשימוש לפי ההוראה):` : `\nתמונת ייחוס נוספת ${i + 1}:` });
        parts.push({ inlineData: { mimeType: extraMime, data: extraData } });
      });
    };

    const parts: GeminiPart[] = [];
    if (isEdit) {
      const srcUrl = String(edit_image_url).replace(TRIAL_WATERMARK, '/upload/');
      const srcRes = await fetch(srcUrl);
      if (!srcRes.ok) return json({ error: 'Could not load image to edit' }, 400);
      const srcMime = srcRes.headers.get('content-type') || 'image/jpeg';
      parts.push({ text: 'התמונה לעריכה:' });
      parts.push({ inlineData: { mimeType: srcMime, data: encodeBase64(new Uint8Array(await srcRes.arrayBuffer())) } });
    } else {
      parts.push(...buildBaseParts());
    }
    appendExtras(parts);

    const proNote = tier === 'pro'
      ? '\n\nמצב PRO (Nano Banana Pro): איכות מקסימלית, פרטים מיקרו-ריאליסטיים בתאורה, טקסטורות ורקע — תוך שמירה מוחלטת על זהות הארון מתמונות הייחוס.'
      : '';

    // Prefer ONE Gemini call for closed + open (saves latency/cost). Fall back to 2nd call if needed.
    const dualInstructions = hasOpenImage
      ? (instructions + '\n\n---\nחובה: החזר בדיוק שתי תמונות נפרדות באותה תשובה (שני חלקי image), בסדר הזה:\n' +
        '1) תמונה ראשונה — דלתות/חזיתות סגורות, מזווית מצלמה זהה לייחוס זווית 2.\n' +
        '2) תמונה שנייה — אותה זווית מצלמה בדיוק, בלי דלתות; מבנה פנימי לפי ייחוס החזית הפתוחה.\n' +
        'אותה סביבה ותאורה בשתי התמונות. אל תמזג לשתי סצנות בתוך תמונה אחת.')
      : instructions;

    parts.push({ text: '\n\n' + dualInstructions + proNote });

    const GEMINI_KEY = Deno.env.get('GEMINI_API_KEY')!;
    const geminiUrl = (model: string) =>
      `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${GEMINI_KEY}`;

    const generationConfig: Record<string, unknown> = {
      responseModalities: ['IMAGE', 'TEXT'],
    };
    if (tier === 'pro') {
      generationConfig.imageConfig = { imageSize: '2K' };
    }

    const callGemini = (model: string, requestParts: GeminiPart[]) => fetch(geminiUrl(model), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        contents: [{ role: 'user', parts: requestParts }],
        generationConfig,
      }),
    });

    const extractImages = (geminiData: { candidates?: Array<{ content?: { parts?: Array<{ inlineData?: { mimeType?: string; data?: string } }> } }> }) => {
      const partsOut = geminiData?.candidates?.[0]?.content?.parts || [];
      return partsOut
        .filter((p) => p.inlineData?.mimeType?.startsWith('image/') && p.inlineData?.data)
        .map((p) => `data:${p.inlineData!.mimeType};base64,${p.inlineData!.data}`);
    };

    const runGeminiForImages = async (requestParts: GeminiPart[]) => {
      let geminiRes = await callGemini(geminiModel, requestParts);
      if (!geminiRes.ok && tier === 'standard' && (geminiRes.status === 404 || geminiRes.status === 400)) {
        console.warn(`${geminiModel} unavailable (${geminiRes.status}): ${await geminiRes.text()} — falling back to ${GEMINI_STANDARD_FALLBACK}`);
        geminiRes = await callGemini(GEMINI_STANDARD_FALLBACK, requestParts);
      }
      if (!geminiRes.ok) {
        const errText = await geminiRes.text();
        console.error('Gemini error:', errText);
        return { error: errText as string, images: [] as string[] };
      }
      const geminiData = await geminiRes.json();
      const images = extractImages(geminiData);
      if (!images.length) {
        console.error('No image part in Gemini response:', JSON.stringify(geminiData));
        return { error: 'No image returned', details: geminiData, images: [] as string[] };
      }
      return { images };
    };

    const primaryBatch = await runGeminiForImages(parts);
    if (!primaryBatch.images.length) {
      return json({ error: 'Gemini API error', details: primaryBatch.error || primaryBatch.details }, 502);
    }

    let primaryBase64 = primaryBatch.images[0];
    let openBase64: string | null = hasOpenImage && primaryBatch.images.length >= 2
      ? primaryBatch.images[1]
      : null;

    // Fallback: model returned only one image — second dedicated call for open interior
    if (hasOpenImage && !openBase64) {
      console.warn('[generate-render] dual call returned 1 image — falling back to open-interior call');
      const openParts = buildBaseParts();
      appendExtras(openParts);
      openParts.push({ text: '\n\n' + openInteriorPrompt(instructions) + proNote });
      const openResult = await runGeminiForImages(openParts);
      if (openResult.images[0]) openBase64 = openResult.images[0];
      else console.warn('[generate-render] open-interior image failed:', openResult.error);
    }

    // ── 5. Upload to Cloudinary ──────────────────────────────────────────────
    const UPLOAD_PRESET = Deno.env.get('CLOUDINARY_UPLOAD_PRESET') ?? 'ai_renders';

    const uploadBase64 = async (dataUrl: string) => {
      const formData = new FormData();
      formData.append('file', dataUrl);
      formData.append('upload_preset', UPLOAD_PRESET);
      formData.append('folder', 'ai_renders');
      const cloudRes = await fetch(
        `https://api.cloudinary.com/v1_1/${CLOUD_NAME}/image/upload`,
        { method: 'POST', body: formData }
      );
      if (!cloudRes.ok) {
        const errText = await cloudRes.text();
        console.error('Cloudinary error:', errText);
        return null;
      }
      const { secure_url: uploadedUrl } = await cloudRes.json();
      return isTrial ? String(uploadedUrl).replace('/upload/', TRIAL_WATERMARK) : uploadedUrl;
    };

    const secure_url = await uploadBase64(primaryBase64);
    if (!secure_url) return json({ error: 'Cloudinary upload failed' }, 502);

    let openUrl: string | null = null;
    if (openBase64) {
      openUrl = await uploadBase64(openBase64);
    }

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

    let insertedOpen: { id: string; created_at: string } | null = null;
    if (openUrl) {
      const { data: openRow, error: openInsErr } = await sb
        .from('ai_renders')
        .insert({
          user_id:      user.id,
          project_id:   project_id ?? null,
          image_url:    openUrl,
          hex_color:    hex_color ?? null,
          preset_id:    preset_id ?? null,
          cabinet_spec: cabinet_spec ?? null,
        })
        .select('id, created_at')
        .single();
      if (openInsErr) console.error('DB insert open image error:', openInsErr);
      else insertedOpen = openRow;
    }

    return json({
      success: true,
      id:        inserted.id,
      image_url: secure_url,
      id_open:   insertedOpen?.id ?? null,
      image_url_open: openUrl,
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
