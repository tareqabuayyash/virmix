// المتابعة والصداقة (هجرة 20270103). الصلاحيات والقيود تفرضها قاعدة البيانات، لا هذا الملف.
const TIMEOUT_MS = 8000;
const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const DUPLICATE = "23505";
// الجدول أو العمود غير موجود: الهجرة لم تُطبَّق بعد
const MISSING = ["42P01", "PGRST205", "42703"];

const graphError = (code) => Object.assign(new Error(code), { code });

/**
 * @typedef {{ isFollowing: boolean, friendshipStatus: "none" | "pending" | "accepted", isRequester: boolean }} Relationship
 * رموز الأخطاء: unavailable، not_allowed، rate_limited، request_gone، invalid_user، failed.
 */
export function createSocialGraph({ client, userId }) {
  async function run(query) {
    const { data, count, error } = await query.abortSignal(AbortSignal.timeout(TIMEOUT_MS));
    // طلب العدد وحده لا يعيد صفوفاً
    if (!error) return data ?? count;
    if (MISSING.includes(error.code)) throw graphError("unavailable");
    if (error.code === DUPLICATE) throw graphError("duplicate");
    throw graphError(["not_allowed", "rate_limited"].includes(error.message) ? error.message : "failed");
  }

  /** المعرّف يدخل في نص مرشّح PostgREST، فيُفحص شكله أولاً. */
  function check(targetUserId) {
    if (!UUID.test(targetUserId ?? "") || targetUserId === userId) throw graphError("invalid_user");
  }

  const pair = (target) =>
    `and(requester_id.eq.${userId},addressee_id.eq.${target}),and(requester_id.eq.${target},addressee_id.eq.${userId})`;

  const isFollowing = async (target) => (await run(client.from("follows").select("following_id")
    .eq("follower_id", userId).eq("following_id", target))).length > 0;

  /** @returns {Promise<Relationship>} */
  async function getRelationshipState(targetUserId) {
    check(targetUserId);
    const [following, [friendship]] = await Promise.all([
      isFollowing(targetUserId),
      // المرفوض كأنه لا علاقة
      run(client.from("friendships").select("requester_id,status").or(pair(targetUserId)).neq("status", "declined"))
    ]);
    return {
      isFollowing: following,
      friendshipStatus: friendship?.status ?? "none",
      isRequester: friendship?.requester_id === userId
    };
  }

  /**
   * follow: النتيجة المطلوبة كما يراها المستخدم. دونها تُقرأ الحالة أولاً وتُعكس.
   * تكرار الطلب نفسه لا يغيّر النتيجة. تعيد حالة المتابعة الجديدة.
   */
  async function toggleFollow(targetUserId, follow) {
    check(targetUserId);
    const next = follow ?? !await isFollowing(targetUserId);
    if (next) {
      await run(client.from("follows").insert({ follower_id: userId, following_id: targetUserId }))
        .catch((error) => { if (error.code !== "duplicate") throw error; });
    } else {
      await run(client.from("follows").delete().eq("follower_id", userId).eq("following_id", targetUserId));
    }
    return next;
  }

  /** إن سبقه طلب بين الشخصين، ولو من الطرف الآخر، لا يُنشأ ثانٍ. */
  async function sendFriendRequest(targetUserId) {
    check(targetUserId);
    const insert = () => run(client.from("friendships").insert({ requester_id: userId, addressee_id: targetUserId }));
    await insert().catch(async (error) => {
      if (error.code !== "duplicate") throw error;
      // سبق أن رفضتُ طلبه، والآن أبدأ أنا
      const old = await run(client.from("friendships").delete()
        .eq("requester_id", targetUserId).eq("addressee_id", userId).eq("status", "declined").select("status"));
      if (old.length) await insert();
    });
  }

  /** request_gone: ألغى المرسل طلبه، أو قُبل من جهاز آخر. */
  async function acceptFriendRequest(targetUserId) {
    check(targetUserId);
    const rows = await run(client.from("friendships").update({ status: "accepted" })
      .eq("requester_id", targetUserId).eq("addressee_id", userId).eq("status", "pending").select("status"));
    if (!rows.length) throw graphError("request_gone");
  }

  /** يلغي طلباً مرسلاً، أو يرفض طلباً وارداً (ويُحفظ الرفض)، أو ينهي الصداقة. */
  async function cancelOrRemoveFriend(targetUserId) {
    check(targetUserId);
    let failure = null;
    // قبل 20270124 لا حالة declined، فيُرفض التحديث ويبقى الحذف
    const declined = await run(client.from("friendships").update({ status: "declined" })
      .eq("requester_id", targetUserId).eq("addressee_id", userId).eq("status", "pending").select("status")).catch((error) => { failure = error; return []; });
    if (declined.length) return;
    const removed = await run(client.from("friendships").delete().or(pair(targetUserId)).neq("status", "declined").select("status"));
    if (failure && !removed.length) throw failure;
  }

  /** أعداد صاحب الحساب من صفه في profiles: قراءة واحدة بلا عدّ. قبل 20270124 تُعد الصفوف. */
  async function getFollowCounts() {
    try {
      const [row] = await run(client.from("profiles").select("followers_count,friends_count").eq("id", userId));
      return { followers: row?.followers_count ?? 0, friends: row?.friends_count ?? 0 };
    } catch (error) { if (error.code !== "unavailable") throw error; }
    const [followers, friends] = await Promise.all([
      run(client.from("follows").select("*", { count: "exact", head: true }).eq("following_id", userId)),
      run(client.from("friendships").select("*", { count: "exact", head: true }).eq("status", "accepted").or(`requester_id.eq.${userId},addressee_id.eq.${userId}`))
    ]);
    return { followers: followers ?? 0, friends: friends ?? 0 };
  }

  return { getFollowCounts, getRelationshipState, toggleFollow, sendFriendRequest, acceptFriendRequest, cancelOrRemoveFriend };
}
