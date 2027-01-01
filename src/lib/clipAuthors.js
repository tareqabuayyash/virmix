// أسماء ناشري المقاطع من الخادم (20270113 و20270114). الخادم يقرر من يُكشف اسمه، ولا يرسل معرّف الحساب.
import { safeAvatarUrl } from "./avatar.js";

const TIMEOUT_MS = 10000;
const MAX_IDS = 50;
/** 42501: الزائر قبل 20270114. */
const MISSING = ["PGRST202", "42883", "42501"];
const NO_NAME = "مستخدم";

/** ما يُعرض مكان الناشر. undefined: لم يصل الرد بعد. null: محجوب أو تعذّر الجلب. */
export const authorView = (author) => (author === undefined ? { name: "", avatarUrl: null, letter: "" }
  : author ? { ...author, letter: [...author.name][0].toUpperCase() }
    : { name: "مقطع من مجتمع VirMix", avatarUrl: null, letter: "M" });

/** onChange: وصلت أسماء جديدة، أو عُرف أنها لن تصل. يُطلق أيضاً virmix:authors لعرض MixCut. */
export function createClipAuthors({ onChange }) {
  let client = null;
  let known = new Map();
  let asked = new Set();
  /** مقاطع عُرف ردها مرة على الأقل. */
  let answered = new Set();
  let waiting = [];

  async function load() {
    const current = client;
    const ids = waiting.splice(0, MAX_IDS);
    if (!current || !ids.length) return;
    if (waiting.length) setTimeout(load);
    let rows = null;
    try {
      const { data, error } = await current.rpc("mixcut_authors", { p_ids: ids }).abortSignal(AbortSignal.timeout(TIMEOUT_MS));
      if (error && client === current && MISSING.includes(error.code)) client = null;
      else if (!error) rows = new Map(data.map(row => [row.mixcut_id, row]));
    } catch { /* يبقى ما عُرف سابقاً، ويُعاد السؤال مع التحديث التالي */ }
    if (client !== current && client !== null) return;
    let changed = false;
    for (const id of ids) {
      if (!answered.has(id)) changed = true;
      answered.add(id);
      if (!rows) continue;
      const row = rows.get(id);
      const next = row ? { name: row.display_name?.trim() || NO_NAME, avatarUrl: safeAvatarUrl(row.avatar_url) } : null;
      if (JSON.stringify(next) === JSON.stringify(known.get(id) ?? null)) continue;
      changed = true;
      // غاب من الرد بعد حظر مثلاً: يُنسى الاسم
      if (next) known.set(id, next);
      else known.delete(id);
    }
    if (!changed) return;
    onChange();
    globalThis.document?.dispatchEvent(new Event("virmix:authors"));
  }

  return {
    setClient(next) {
      client = next;
      known = new Map();
      asked = new Set();
      answered = new Set();
      waiting = [];
    },
    /** يُسأل الخادم من جديد، والأسماء الظاهرة تبقى حتى يصل الرد. */
    refresh() { asked = new Set(); },
    /** { name, avatarUrl }، أو undefined قبل الرد، أو null. أول سؤال عن مقطع يطلبه مع غيره في طلب واحد. */
    of(id) {
      if (client && !asked.has(id)) {
        asked.add(id);
        if (waiting.push(id) === 1) setTimeout(load);
      }
      return known.get(id) ?? (client && !answered.has(id) ? undefined : null);
    }
  };
}
