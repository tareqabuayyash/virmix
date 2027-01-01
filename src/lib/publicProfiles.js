// الملف العام والمتابعة والبحث على الخادم (20270114 و20270115). الحظر والصلاحيات يفرضها الخادم لا هذا الملف.
import { toPublicPost } from "./publicPosts.js";

const TIMEOUT_MS = 10000;
export const CLIPS_PAGE = 12;
/** PGRST202 و42883: قبل الهجرة. 42501: الزائر قبلها. */
const MISSING = ["PGRST202", "42883", "42501"];
const KNOWN = ["rate_limited", "profile_not_found", "own_profile", "not_authenticated", "not_allowed"];

async function call(client, name, params) {
  const { data, error } = await client.rpc(name, params).abortSignal(AbortSignal.timeout(TIMEOUT_MS));
  if (!error) return data;
  const code = MISSING.includes(error.code) ? "unavailable" : KNOWN.includes(error.message) ? error.message : "failed";
  throw Object.assign(new Error(code), { code });
}

export function createProfileApi(client) {
  return {
    /** source: { key } أو { clip } أو { post }. null: غير موجود أو محجوب. قبل 20270115 يعود ملف دون مفتاح أو متابعة. */
    async open(source) {
      const from = { p_mixcut_id: source.clip ?? null, p_post_id: source.post ?? null };
      try {
        return (await call(client, "open_profile", { p_key: source.key ?? null, ...from }))[0] ?? null;
      } catch (error) {
        if (error.code !== "unavailable" || source.key) throw error;
        return (await call(client, "author_profile", from))[0] ?? null;
      }
    },
    /** source: { key } إن عُرف المفتاح. next = null: آخر صفحة. */
    async clips(source, after = null) {
      const page = { p_before: after?.created_at ?? null, p_before_id: after?.id ?? null };
      const clips = source.key ? await call(client, "profile_clips", { p_key: source.key, ...page })
        : await call(client, "author_clips", { p_mixcut_id: source.clip ?? null, p_post_id: source.post ?? null, ...page });
      const last = clips.at(-1);
      return { clips, next: clips.length === CLIPS_PAGE ? { created_at: last.created_at, id: last.id } : null };
    },
    /** بشكل رد createLike. */
    async follow(key, on) {
      const [row] = await call(client, "set_follow", { p_key: key, p_follow: on });
      return { liked: row.is_following, likes_count: row.followers_count };
    },
    people: (query) => call(client, "search_people", { p_query: query }),
    searchClips: (query) => call(client, "search_clips", { p_query: query }),
    async searchPosts(query) {
      const rows = await call(client, "search_posts", { p_query: query });
      const ids = [...new Set(rows.map(row => row.author_id))];
      // تعذّر الأسماء لا يمنع القراءة
      const profiles = ids.length ? await call(client, "public_profiles", { p_ids: ids }).catch(() => []) : [];
      const byId = new Map(profiles.map(profile => [profile.id, profile]));
      return rows.filter(row => row.visibility === "public" && !row.removed_at).map(row => toPublicPost(row, byId.get(row.author_id)));
    }
  };
}
