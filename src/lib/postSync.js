// مزامنة منشورات الحساب بين الجهاز والخادم. الجهاز أولاً: النشر والحذف فوريان، والخادم يلحق بهما.
// على المنشور المحلي: owner = معرّف صاحبه، وsynced = وصل إلى الخادم. دون owner: منشور قديم أو لزائر، لا يُرفع إلا بموافقة صاحبه.
import { repostOf } from "./reposts.js";

const UPLOADABLE = /^p-\d{13}$/;
const LOCAL_IMAGE = /^data:image\/jpeg;base64,/;
const KINDS = ["منشور", "نقاش", "ريلز"];
const deletesKey = (userId) => `virmix_post_deletes_v1:${userId}`;

export const isUploadable = ({ id }) => UPLOADABLE.test(id);
const timeOf = ({ id }) => Number(/^p-(\d+)$/.exec(id)?.[1] ?? 0);

export function toRow(post) {
  const source = repostOf(post);
  const hasImage = LOCAL_IMAGE.test(post.media ?? "");
  return {
    client_id: post.id, kind: KINDS.includes(post.type) ? post.type : KINDS[0], body: post.text ?? "",
    media_url: !hasImage && /^https?:\/\//i.test(post.media ?? "") ? post.media : null, has_image: hasImage,
    repost_clip: source?.kind === "clip" ? source.id : null, repost_post: source?.kind === "post" ? source.id : null
  };
}

/** الإعجاب والحفظ والتعليق على المنشور تبقى على الجهاز، فتبدأ من الصفر على جهاز جديد. */
export function fromRow(row, { userId, author }) {
  const post = {
    id: row.client_id, author, type: row.kind, text: row.body, media: row.media_url ?? "",
    time: new Date(timeOf({ id: row.client_id })).toLocaleTimeString("ar", { hour: "2-digit", minute: "2-digit" }),
    likes: 0, liked: false, saved: false, comments: [], owner: userId, synced: true
  };
  if (row.has_image) post.image = true;
  if (row.visibility) post.visibility = row.visibility;
  if (row.id) post.remoteId = row.id;
  if (row.repost_clip) post.repost = { kind: "clip", id: row.repost_clip };
  if (row.repost_post) post.repost = { kind: "post", id: row.repost_post };
  return post;
}

/**
 * لا يُحذف منشور محلي لمجرد غيابه عن الخادم: الغائب يُرفع من جديد، وسجل الحذف وحده يحذف.
 * keepVisibility: تغيّرت الرؤية أثناء القراءة، فما قُرئ قد يكون أقدم.
 * unfinished: منشورات لم يكتمل رفعها. قد يكون صفها على الخادم دون صورتها، فلا تُعد محفوظة.
 */
export function mergePosts(posts, { rows, deleted, pending, userId, author, keepVisibility = false, unfinished = new Set() }) {
  const gone = new Set(deleted);
  const server = new Map(rows.map(row => [row.client_id, row]));
  const mine = (post) => post.owner === userId;
  const kept = posts.filter(post => !(mine(post) && gone.has(post.id))).map((post) => {
    if (mine(post) && !post.synced && unfinished.has(post.id)) return post;
    if (mine(post) || !post.owner) {
      if (server.has(post.id)) {
        const { visibility } = keepVisibility ? post : server.get(post.id);
        return { ...post, owner: userId, synced: true, visibility, remoteId: server.get(post.id).id };
      }
      if (mine(post) && post.synced) return { ...post, synced: false, visibility: undefined, remoteId: undefined };
    }
    return post;
  });
  const local = new Set(kept.filter(mine).map(({ id }) => id));
  const added = rows.filter(({ client_id: id }) => !local.has(id) && !gone.has(id) && !pending.includes(id))
    .map(row => fromRow(row, { userId, author }));
  return added.length ? [...kept, ...added].sort((a, b) => timeOf(b) - timeOf(a)) : kept;
}

const toBlob = (dataUrl) => new Blob([Uint8Array.from(atob(dataUrl.slice(dataUrl.indexOf(",") + 1)), char => char.charCodeAt(0))], { type: "image/jpeg" });

/** store: { load, save }. onChange: تغيّرت المنشورات أو الحالة. */
export function createPostSync({ store, storage, getName, onChange }) {
  let account = null;
  let status = "off";
  let running = false;
  let again = false;
  /** الخادم يدعم الرؤية (20270108). */
  let canShare = false;
  /** منشورات ينتظر تغيير رؤيتها رد الخادم. */
  const changing = new Set();
  let edits = 0;

  const readDeletes = (userId) => {
    try {
      const ids = JSON.parse(storage.getItem(deletesKey(userId)));
      return Array.isArray(ids) ? ids.filter(id => UPLOADABLE.test(id)) : [];
    } catch { return []; }
  };
  const writeDeletes = (userId, ids) => storage.setItem(deletesKey(userId), JSON.stringify(ids));
  const change = (id, next) => store.save(store.load().flatMap(post => (post.id === id ? next(post) : [post])));

  async function upload(remote, post) {
    const row = toRow(post);
    await remote.add(row);
    if (!row.has_image) return;
    try { await remote.addImage(post.id, toBlob(post.media)); } catch (error) { throw Object.assign(error, { imageOnly: true }); }
  }

  /** ما يتعذّر رفعه أو حذفه لا يمنع قراءة الخادم، فيبقى تغيير رؤية المنشورات المحفوظة ممكناً. يُرمى الخطأ في النهاية. */
  async function pass(current) {
    const { userId, remote } = current;
    const stale = () => account !== current;
    let failure = null;
    for (const id of readDeletes(userId)) {
      try {
        await remote.remove(id);
        writeDeletes(userId, readDeletes(userId).filter(each => each !== id));
      } catch (error) {
        if (error.code === "unavailable") throw error;
        failure = error;
      }
      if (stale()) return;
    }
    // الأقدم أولاً، فإن توقف النقل عند الحد اليومي يكمل من حيث وصل
    const waiting = store.load().filter(post => post.owner === userId && !post.synced && isUploadable(post)).reverse();
    const unfinished = new Set(waiting.map(({ id }) => id));
    for (const post of waiting) {
      if (readDeletes(userId).includes(post.id)) continue;
      try {
        await upload(remote, post);
        if (stale()) return;
        change(post.id, latest => [{ ...latest, synced: true }]);
        unfinished.delete(post.id);
      } catch (error) {
        if (stale()) return;
        if (error.code === "deleted") change(post.id, () => []);
        // منشور لا يقبله الخادم يبقى على الجهاز، ولا يوقف غيره
        else if (error.code === "unavailable") throw error;
        else if (error.code !== "invalid") {
          failure = error;
          // صورة منشور واحد لا توقف ما بعده. أما رفض الصف فحد يومي أو انقطاع يصيب الباقي
          if (!error.imageOnly) break;
        }
      }
    }
    const before = edits;
    const { rows, deleted, canShare: supported = false } = await remote.list();
    if (stale()) return;
    canShare = supported;
    const keepVisibility = changing.size > 0 || before !== edits;
    if (keepVisibility) again = true;
    store.save(mergePosts(store.load(), { rows, deleted, pending: readDeletes(userId), userId, author: getName(), keepVisibility, unfinished }));
    if (failure) throw failure;
  }

  async function sync() {
    if (!account || status === "unavailable") return;
    if (running) {
      again = true;
      return;
    }
    running = true;
    do {
      again = false;
      const current = account;
      if (!current) break;
      let next = "synced";
      try { await pass(current); } catch (error) { next = error.code === "unavailable" ? "unavailable" : "error"; }
      if (account === current) {
        status = next;
        onChange();
      } else again = Boolean(account);
    } while (again);
    running = false;
  }

  return {
    get status() { return status; },
    /** next: { userId, remote } أو null للزائر. */
    setAccount(next) {
      account = next;
      status = next ? "syncing" : "off";
      canShare = false;
      changing.clear();
      return sync();
    },
    sync,
    /** هل يستطيع صاحب المنشور تغيير رؤيته الآن؟ منشور لم يصل إلى الخادم يبقى خاصاً. */
    canChange: (post) => canShare && Boolean(account) && post.owner === account.userId && post.synced === true,
    isChanging: (id) => changing.has(id),
    /** القيمة المعروضة هي المحفوظة على الخادم: لا تتغير قبل تأكيده. يعيد true إن حُفظت. */
    async setVisibility(id, value) {
      const current = account;
      if (!current || changing.has(id)) return false;
      changing.add(id);
      edits++;
      let saved = true;
      try {
        onChange();
        await current.remote.setVisibility(id, value);
      } catch { saved = false; }
      // خرج المستخدم أثناء الانتظار: قيمة الخادم تصل مع دخوله التالي
      if (account !== current) return saved;
      changing.delete(id);
      edits++;
      if (saved) change(id, post => [post.owner === current.userId ? { ...post, visibility: value } : post]);
      onChange();
      // انقطاع بعد وصول الطلب: قد يكون الخادم حفظه، فتُقرأ القيمة الفعلية
      if (!saved) sync();
      return saved;
    },
    /** يُستدعى مع حذف المنشور من الجهاز. منشور لم يصل قد يكون رفعه جارياً، فيُسجَّل أيضاً. */
    remove(post) {
      if (!post.owner || !isUploadable(post)) return;
      writeDeletes(post.owner, [...new Set([...readDeletes(post.owner), post.id])]);
      sync();
    },
    /** بموافقة المستخدم: منشورات الجهاز السابقة تصبح لحسابه وتُرفع. */
    adopt(ids) {
      if (!account) return;
      const { userId } = account;
      store.save(store.load().map(post => (!post.owner && ids.includes(post.id) ? { ...post, owner: userId, synced: false } : post)));
      return sync();
    }
  };
}
