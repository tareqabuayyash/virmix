// تعليقات المقاطع على الخادم (20270122): نص وإشارات وصورة واحدة. الملكية والحظر والحدود يفرضها الخادم لا هذا الملف.
import { createFileCleaner } from "./messageImages.js";

const TIMEOUT_MS = 20000;
const MAX_IDS = 50;
/** الخلاصة ترسم بطاقاتها معاً: تُجمع أسئلة أعدادها. */
const GATHER_MS = 150;
export const COMMENT_BUCKET = "comment-images";
export const COMMENTS_PAGE = 10;
export const MAX_COMMENT = 300;
export const MAX_MENTIONS = 5;
export const PREVIEWS = 3;
const MISSING = ["PGRST202", "42883"];

export const COMMENT_ERRORS = {
  unavailable: "التعليقات غير متاحة بعد",
  mixcut_not_found: "لم يعد هذا المقطع متاحاً",
  comment_not_found: "لم يعد هذا التعليق متاحاً",
  rate_limited: "محاولات كثيرة. انتظر قليلاً ثم أعد المحاولة",
  invalid_comment: `اكتب تعليقاً حتى ${MAX_COMMENT} حرف`,
  too_many_mentions: `يمكنك الإشارة إلى ${MAX_MENTIONS} أشخاص في التعليق الواحد`,
  image_limit: "وصلت إلى حد 10 صور في اليوم. يمكنك التعليق بالنص، أو الصورة غداً",
  image_upload: "لم تُرفع الصورة. تحقق من الاتصال ثم أعد المحاولة",
  image_open: "تعذّر فتح الصورة. ربما حُذفت",
  avatar_type: "الصيغ المقبولة: JPEG أو PNG أو WebP",
  avatar_size: "الصورة كبيرة. اختر صورة أصغر",
  avatar_unreadable: "تعذّرت قراءة الصورة. جرّب صورة أخرى",
  own_content: "هذا تعليقك. يمكنك حذفه",
  not_authenticated: "سجّل الدخول أولاً",
  failed: "تعذّر الإرسال. تحقق من الاتصال وأعد المحاولة"
};
export const commentMessage = (error) => COMMENT_ERRORS[error?.code] ?? COMMENT_ERRORS.failed;

const fail = (code) => Object.assign(new Error(code), { code });

/** النمط نفسه في add_clip_comment: ما قبله حرف أو نقطة بريد إلكتروني لا إشارة. */
const MENTION = /(^|[^a-zA-Z0-9_@.])@([a-zA-Z][a-zA-Z0-9_]{2,19})(?![a-zA-Z0-9_])/g;
/** أسماء مختلفة في النص، بحروف صغيرة. */
export const mentionsIn = (text) => [...new Set([...text.matchAll(MENTION)].map(([, , name]) => name.toLowerCase()))];
/** أجزاء النص: { text, handle, key }. handle: اسم بـ @. key لمن أكد الخادم الإشارة إليه وحده، فيصير رابطاً. */
export function commentParts(body, mentions = []) {
  const keys = new Map(mentions.map(({ username, key }) => [username, key]));
  const parts = [];
  let from = 0;
  for (const match of body.matchAll(MENTION)) {
    const at = match.index + match[1].length;
    parts.push({ text: body.slice(from, at) }, { text: `@${match[2]}`, handle: true, key: keys.get(match[2].toLowerCase()) ?? null });
    from = at + match[2].length + 1;
  }
  return [...parts, { text: body.slice(from) }].filter(({ text }) => text);
}
/** الكلمة التي تُكتب الآن إن كانت إشارة: { start, prefix }، أو null. */
export function mentionAt(text, caret) {
  const match = /(^|[^a-zA-Z0-9_@.])@([^\s@]{0,20})$/.exec(text.slice(0, caret));
  return match && { start: caret - match[2].length - 1, prefix: match[2] };
}

export function createClipCommentsApi({ client, userId }) {
  const files = () => client.storage.from(COMMENT_BUCKET);
  async function call(name, params) {
    const { data, error } = await client.rpc(name, params).abortSignal(AbortSignal.timeout(TIMEOUT_MS));
    if (!error) return data;
    throw fail(MISSING.includes(error.code) ? "unavailable" : error.message in COMMENT_ERRORS || error.message === "image_missing" ? error.message : "failed");
  }
  let previews = true;
  const removeFile = (path) => files().remove([path]).catch(() => {});

  return {
    /** العدد وأفضل 3 تعليقات لكل مقطع، في طلب واحد. قبل 20270123: العدد وحده، دون comments. */
    async overview(ids) {
      if (previews) {
        try {
          return await call("clip_comment_previews", { p_ids: ids });
        } catch (error) {
          if (error.code !== "unavailable") throw error;
          previews = false;
        }
      }
      return call("clip_comment_counts", { p_ids: ids });
    },
    page: (clipId, after = null) => call("clip_comments_page", { p_mixcut_id: clipId, p_before: after?.created_at ?? null, p_before_id: after?.id ?? null }),
    /** clientId نفسه عند إعادة المحاولة: لا ملف ثانٍ ولا تعليق ثانٍ. blob: صورة جاهزة أو null. */
    async add(clipId, clientId, body, blob = null) {
      let upload = null;
      if (blob) {
        const path = await call("prepare_comment_image", { p_mixcut_id: clipId, p_client_id: clientId });
        upload = (await files().upload(path, blob, { contentType: "image/jpeg", upsert: false })).error;
      }
      try {
        return (await call("add_clip_comment", { p_mixcut_id: clipId, p_client_id: clientId, p_body: body, p_with_image: Boolean(blob) }))[0];
      } catch (error) {
        // فشل الرفع لا يُحكم به وحده: قد يكون وصل في محاولة سابقة، والخادم يعرف
        throw error.code === "image_missing" || (upload && error.code === "failed") ? fail("image_upload") : error;
      }
    },
    /** التعليق أولاً ثم ملفه. فشل حذف الملف يعالجه sweep لاحقاً. */
    async remove(id) {
      const path = await call("delete_clip_comment", { p_comment_id: id });
      if (path) await removeFile(path);
    },
    /** صورة اختيرت ولم يُرسل تعليقها. */
    discard: (clipId, clientId) => removeFile(`${userId}/${clipId}/${clientId}.jpg`),
    async image(path) {
      const { data, error } = await files().download(path);
      if (error) throw fail("image_open");
      return data;
    },
    suggest: (clipId, prefix) => call("mention_suggestions", { p_mixcut_id: clipId, p_prefix: prefix }),
    report: (id, reason) => call("report_clip_comment", { p_comment_id: id, p_reason: reason }),
    block: (id) => call("block_clip_comment_author", { p_comment_id: id }),
    /** ملفات بقيت بلا تعليق: انقطاع بعد الحذف، أو مقطع حُذف. مرة لكل جلسة، وفشلها صامت. */
    async sweep() {
      const names = await call("stale_comment_images", {}).catch(() => []);
      if (names.length) await files().remove(names).catch(() => {});
    }
  };
}

/** قبل حذف الحساب: حذفه لا يحذف ملفات Storage. يرمي إن تعذّر. */
export const removeCommentImages = createFileCleaner(COMMENT_BUCKET);

/**
 * أعداد التعليقات ومعاينتها. ready: true بعد رد الخادم، وfalse قبل الهجرة أو للزائر: تبقى تعليقات الجهاز.
 * onChange(): وصلت أعداد أو عُرف أن الخادم لا يدعمها.
 */
export function createCommentCounts({ onChange, gatherMs = GATHER_MS }) {
  let api = null;
  let ready = false;
  let counts = new Map();
  /** المقطع ← أفضل تعليقاته كما وصلت. */
  let best = new Map();
  let asked = new Set();
  let waiting = [];

  async function load() {
    const current = api;
    const ids = waiting.splice(0, MAX_IDS);
    if (!current || !ids.length) return;
    if (waiting.length) setTimeout(load);
    try {
      const rows = await current.overview(ids);
      if (api !== current) return;
      if (!ready) current.sweep();
      ready = true;
      const known = new Map(rows.map(row => [row.mixcut_id, row]));
      for (const id of ids) {
        counts.set(id, known.get(id)?.comments_count ?? 0);
        best.set(id, known.get(id)?.comments ?? []);
      }
      onChange();
    } catch (error) {
      if (api !== current) return;
      if (error.code === "unavailable") api = null;
      // انقطاع: يُعاد السؤال مع الرسم التالي
      else ids.forEach(id => asked.delete(id));
    }
  }

  function of(id) {
    if (api && !asked.has(id)) {
      asked.add(id);
      if (waiting.push(id) === 1) setTimeout(load, gatherMs);
    }
    return counts.get(id) ?? 0;
  }

  return {
    get ready() { return ready; },
    of,
    best: (id) => best.get(id) ?? [],
    setApi(next) {
      api = next;
      ready = false;
      counts = new Map();
      best = new Map();
      asked = new Set();
      waiting = [];
    },
    /** تعليق أُضيف أو حُذف في هذه الصفحة. comment: تعليقك من الخلاصة، يظهر أولاً حتى القراءة التالية. دونه تُقرأ المعاينة من جديد. */
    add(id, change, comment = null) {
      counts.set(id, Math.max(0, (counts.get(id) ?? 0) + change));
      if (comment) best.set(id, [comment, ...(best.get(id) ?? [])].slice(0, PREVIEWS));
      onChange();
      if (comment) return;
      asked.delete(id);
      of(id);
    },
    /** بعد حظر: يتغير ما يظهر من تعليقات. */
    refresh() {
      if (!api) return;
      const ids = [...asked];
      asked = new Set();
      ids.forEach(of);
    }
  };
}
