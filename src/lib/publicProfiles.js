// الملف العام والمتابعة والبحث على الخادم (20270114 و20270115)، والصداقة والرسالة بمفتاح الملف (20270116). الحظر والصلاحيات يفرضها الخادم لا هذا الملف.
import { toPublicPost } from "./publicPosts.js";

const TIMEOUT_MS = 10000;
export const CLIPS_PAGE = 12;
/** PGRST202 و42883: قبل الهجرة. 42501: الزائر قبلها. */
const MISSING = ["PGRST202", "42883", "42501"];
const KNOWN = ["rate_limited", "profile_not_found", "own_profile", "not_authenticated", "not_allowed", "request_gone"];
export const POSTS_PAGE = 20;
export const SUGGESTIONS_PAGE = 20;

async function call(client, name, params) {
  const { data, error } = await client.rpc(name, params).abortSignal(AbortSignal.timeout(TIMEOUT_MS));
  if (!error) return data;
  const code = MISSING.includes(error.code) ? "unavailable" : KNOWN.includes(error.message) ? error.message : "failed";
  throw Object.assign(new Error(code), { code });
}

const RELATIONS = {
  none: { friendshipStatus: "none", isRequester: false },
  sent: { friendshipStatus: "pending", isRequester: true },
  received: { friendshipStatus: "pending", isRequester: false },
  accepted: { friendshipStatus: "accepted", isRequester: false }
};
/** رد set_friendship بحالات get_community_suggestions. */
const SUGGESTED = { none: "none", sent: "pending_sent", received: "pending_received", accepted: "friends" };
export const relationOf = (friendship) => RELATIONS[friendship] ?? null;

export function createProfileApi(client) {
  let suggestionKinds = true;
  /** صفوف posts إلى منشورات، بأسماء أصحابها. تعذّر الأسماء لا يمنع القراءة. */
  async function toPosts(rows) {
    const ids = [...new Set(rows.map(row => row.author_id))];
    const profiles = ids.length ? await call(client, "public_profiles", { p_ids: ids }).catch(() => []) : [];
    const byId = new Map(profiles.map(profile => [profile.id, profile]));
    return rows.filter(row => row.visibility === "public" && !row.removed_at).map(row => toPublicPost(row, byId.get(row.author_id)));
  }
  const social = async (key) => (await call(client, "profile_social", { p_key: key }))[0] ?? null;
  const friendship = (action) => (key) => call(client, "set_friendship", { p_key: key, p_action: action });
  return {
    /** { cover_url, friends_count, friendship }، أو null قبل 20270116. */
    social: (key) => social(key).catch((error) => {
      if (error.code === "unavailable") return null;
      throw error;
    }),
    /** بواجهة socialGraph نفسها، والمفتاح مكان معرّف الحساب، فيعمل معها planAction. */
    graph: {
      async getRelationshipState(key) {
        const state = relationOf((await social(key))?.friendship);
        if (!state) throw Object.assign(new Error("gone"), { code: "profile_not_found" });
        return state;
      },
      sendFriendRequest: friendship("request"),
      acceptFriendRequest: friendship("accept"),
      cancelOrRemoveFriend: friendship("end")
    },
    /** يعيد معرّف المحادثة. */
    chat: (key) => call(client, "start_profile_chat", { p_key: key }),
    /** بشكل createPublicPosts.page. */
    async posts(key, after = null) {
      const rows = await call(client, "profile_posts", { p_key: key, p_before: after?.created_at ?? null, p_before_id: after?.id ?? null });
      const last = rows.at(-1);
      return { posts: await toPosts(rows), next: rows.length === POSTS_PAGE ? { created_at: last.created_at, id: last.id } : null };
    },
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
    /**
     * أشخاص مقترحون. kind: all أو friends أو follow. next = null: آخر صفحة.
     * kinds = false: خادم قبل 20270126، فالرد القائمة كلها دون أقسام.
     */
    async suggestions({ kind = "all", after = null } = {}) {
      const page = { p_limit: SUGGESTIONS_PAGE, p_cursor: after?.created_at ?? null, p_cursor_id: after?.id ?? null };
      const people = await (suggestionKinds ? call(client, "get_community_suggestions", { ...page, p_kind: kind }).catch((error) => {
        if (error.code !== "unavailable") throw error;
        suggestionKinds = false;
      }) : null) ?? await call(client, "get_community_suggestions", page);
      const last = people.at(-1);
      return { people, next: people.length === SUGGESTIONS_PAGE ? { created_at: last.created_at, id: last.id } : null, kinds: suggestionKinds };
    },
    /** run: follow أو unfollow أو request أو accept أو end. يعيد الحالة كما صارت على الخادم. */
    async relate(key, run) {
      if (run === "follow" || run === "unfollow") {
        const [row] = await call(client, "set_follow", { p_key: key, p_follow: run === "follow" });
        return { relation: row.is_following ? "following" : "none", followers_count: row.followers_count };
      }
      return { relation: SUGGESTED[await friendship(run)(key)] };
    },
    people: (query) => call(client, "search_people", { p_query: query }),
    searchClips: (query) => call(client, "search_clips", { p_query: query }),
    searchPosts: async (query) => toPosts(await call(client, "search_posts", { p_query: query }))
  };
}
