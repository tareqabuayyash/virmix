// قراءة منشورات الآخرين العامة. RLS تحجب الخاص والمُزال ومن بينهما حظر وما أبلغ عنه القارئ (20270108 و20270109).
import { safeAvatarUrl } from "./avatar.js";

const TIMEOUT_MS = 10000;
export const PAGE_SIZE = 20;
/** removed_at من 20270109: طلبه يفشل قبلها، فلا تُعرض منشورات الآخرين دون الحظر والإبلاغ والإزالة. */
const COLUMNS = "id,author_id,client_id,kind,body,media_url,has_image,repost_clip,repost_post,visibility,removed_at,created_at";
const NOT_INSTALLED = ["42703", "42P01", "PGRST205", "42501"];
const NO_NAME = "مستخدم";

async function run(query) {
  const { data, error } = await query.abortSignal(AbortSignal.timeout(TIMEOUT_MS));
  if (error) throw Object.assign(new Error(error.message), { code: NOT_INSTALLED.includes(error.code) ? "unavailable" : "failed" });
  return data;
}

/** بشكل منشور postHtml. id المحلي ليس بشكل p-: لا يُرفع ولا يختلط بمنشورات الجهاز. */
export function toPublicPost(row, profile) {
  return {
    id: `s-${row.id}`, author: profile?.display_name?.trim() || NO_NAME, avatarUrl: safeAvatarUrl(profile?.avatar_url),
    type: row.kind, text: row.body, link: row.media_url, hasImage: row.has_image, imagePath: `${row.author_id}/${row.client_id}.jpg`,
    clip: row.repost_clip, sharesPost: Boolean(row.repost_post),
    time: new Date(row.created_at).toLocaleString("ar", { dateStyle: "short", timeStyle: "short" }),
    synced: true, visibility: "public", server: { id: row.id, authorId: row.author_id }
  };
}

export function createPublicPosts(client, userId) {
  async function withNames(rows) {
    const authors = [...new Set(rows.map(({ author_id: id }) => id))];
    // تعذّر الأسماء لا يمنع القراءة
    const profiles = authors.length ? await run(client.rpc("public_profiles", { p_ids: authors })).catch(() => []) : [];
    const byId = new Map(profiles.map(profile => [profile.id, profile]));
    return rows.filter(row => row.visibility === "public").map(row => toPublicPost(row, byId.get(row.author_id)));
  }
  return {
    /** الصورة المرفوعة، بجلسة القارئ. ترمي إن لم يسمح الخادم، أو قبل 20270111. */
    async image({ imagePath }) {
      const { data, error } = await client.storage.from("post-images").download(imagePath);
      if (error) throw Object.assign(new Error("image"), { code: "failed" });
      return data;
    },
    /** منشور عام واحد من رابطه، ولو كان لك. null: غير موجود أو لا يحق للقارئ، دون تمييز. */
    async one(id) {
      const [row] = await run(client.from("posts").select(COLUMNS).eq("id", id).eq("visibility", "public").is("removed_at", null).limit(1));
      if (!row || row.visibility !== "public") return null;
      const [profile] = await run(client.rpc("public_profiles", { p_ids: [row.author_id] })).catch(() => []);
      return toPublicPost(row, profile);
    },
    /** منشورات محفوظة بمعرّفاتها. ما أُزيل أو صار خاصاً أو حُظر صاحبه يغيب. */
    async many(ids) {
      const rows = await run(client.from("posts").select(COLUMNS).in("id", ids).eq("visibility", "public").is("removed_at", null));
      return withNames(rows);
    },
    /**
     * after: { created_at, id } لآخر صف وصل، أو null للأحدث. يعيد { posts, next }، وnext = null في الآخر.
     * authorId: منشورات شخص واحد. دونه منشورات كل الآخرين.
     */
    async page(after = null, authorId = null) {
      let query = client.from("posts").select(COLUMNS).eq("visibility", "public").is("removed_at", null).neq("author_id", userId)
        .order("created_at", { ascending: false }).order("id", { ascending: false }).limit(PAGE_SIZE);
      if (authorId) query = query.eq("author_id", authorId);
      if (after) query = query.or(`created_at.lt."${after.created_at}",and(created_at.eq."${after.created_at}",id.lt.${after.id})`);
      const rows = await run(query);
      const last = rows.at(-1);
      return {
        // تكرار لشرطي الخادم: خطأ في سياسة لاحقة لا يكفي وحده لعرض خاص أو منشوراتك كأنها لغيرك
        posts: await withNames(rows.filter(row => row.author_id !== userId)),
        next: rows.length === PAGE_SIZE ? { created_at: last.created_at, id: last.id } : null
      };
    }
  };
}
