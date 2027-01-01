// أسماء ناشري المقاطع من الخادم (20270113). الخادم يقرر من يُكشف اسمه، ولا يرسل معرّف الحساب.
import { safeAvatarUrl } from "./avatar.js";

const TIMEOUT_MS = 10000;
const MAX_IDS = 50;
const MISSING = ["PGRST202", "42883"];

/** onChange: وصلت أسماء جديدة. */
export function createClipAuthors({ onChange }) {
  /** null: زائر. */
  let client = null;
  let known = new Map();
  let asked = new Set();
  let waiting = [];

  async function load() {
    const current = client;
    const ids = waiting.splice(0, MAX_IDS);
    if (!current || !ids.length) return;
    if (waiting.length) setTimeout(load);
    try {
      const { data, error } = await current.rpc("mixcut_authors", { p_ids: ids }).abortSignal(AbortSignal.timeout(TIMEOUT_MS));
      if (client !== current) return;
      if (error) {
        // قبل 20270113: لا سؤال آخر في هذه الجلسة
        if (MISSING.includes(error.code)) client = null;
        return;
      }
      const rows = new Map(data.map(row => [row.mixcut_id, row]));
      let changed = false;
      for (const id of ids) {
        const name = rows.get(id)?.display_name?.trim();
        const next = name ? { name, avatarUrl: safeAvatarUrl(rows.get(id).avatar_url) } : null;
        if (JSON.stringify(next) === JSON.stringify(known.get(id) ?? null)) continue;
        changed = true;
        // غاب من الرد بعد حظر مثلاً: يُنسى الاسم
        if (next) known.set(id, next);
        else known.delete(id);
      }
      if (changed) onChange();
    } catch { /* يبقى الاسم العام، ويُعاد السؤال مع التحديث التالي */ }
  }

  return {
    setClient(next) {
      client = next;
      known = new Map();
      asked = new Set();
      waiting = [];
    },
    /** يُسأل الخادم من جديد، والأسماء الظاهرة تبقى حتى يصل الرد. */
    refresh() { asked = new Set(); },
    /** { name, avatarUrl } أو null. أول سؤال عن مقطع يطلبه مع غيره في طلب واحد. */
    of(id) {
      if (client && !asked.has(id)) {
        asked.add(id);
        if (waiting.push(id) === 1) setTimeout(load);
      }
      return known.get(id) ?? null;
    }
  };
}
