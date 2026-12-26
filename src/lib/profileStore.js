// الاسم والنبذة: محلياً للزائر، ومن جدول profiles في Supabase للمسجّل مع نسخة محلية لكل حساب.
// ملف الزائر وملف الحساب منفصلان، فلا يكتب أحدهما فوق الآخر على جهاز مشترك.
import { hasText } from "./text.js";

const GUEST_KEY = "virmix_profile_v1";
const accountKey = (userId) => `virmix_account_profile_v1:${userId}`;
// قيمة profiles.display_name الابتدائية في قاعدة البيانات: تعني أن المستخدم لم يختر اسماً
const DB_DEFAULT_NAME = "مستخدم";
// نبذات افتراضية كانت نسخ سابقة تحفظها كأن المستخدم كتبها، فتعود بعد كل تحديث للصفحة
const LEGACY_BIOS = ["مساحة شبابية • تفاعل حقيقي", "منصة عربية"];

/** مطابق لقيود جدول profiles: لا محارف تحكم أو قلب اتجاه، و40 و120 حرفاً. */
export function cleanProfile({ name, bio }) {
  const clean = (text, max) => [...String(text ?? "")
    .replace(/[\u0001-\u001F\u007F\u202A-\u202E\u2066-\u2069]+/g, " ")
    .trim()].slice(0, max).join("");
  const cleanBio = clean(bio, 120);
  return { name: clean(name, 40), bio: LEGACY_BIOS.includes(cleanBio) ? "" : cleanBio };
}

export function createProfileStore(storage) {
  let account = null;
  // عمليات المزامنة بالتتابع، فلا يسبق حفظٌ قديم حفظاً أحدث
  let queue = Promise.resolve();

  function read(key) {
    try {
      const data = JSON.parse(storage.getItem(key));
      return data && typeof data === "object" ? { ...data, ...cleanProfile(data) } : null;
    } catch { return null; }
  }
  const write = (key, data) => storage.setItem(key, JSON.stringify(data));

  const fromRow = (row) => ({
    ...cleanProfile({ name: row.display_name === DB_DEFAULT_NAME ? "" : row.display_name, bio: row.bio }),
    updatedAt: row.updated_at,
    dirty: false
  });

  async function runSync({ remote, key }) {
    const row = await remote.fetch();
    const server = fromRow(row);
    const local = read(key);
    const guest = read(GUEST_KEY);

    let edits = null;
    if (local?.dirty) edits = local;
    // أول ربط: حساب بلا اسم أو نبذة يأخذ ما كتبه المستخدم قبل التسجيل
    else if (!local && !server.name && !server.bio && hasText(guest?.name)) edits = guest;

    if (!edits) {
      write(key, server);
      return "synced";
    }
    // تغيّر الملف من جهاز آخر بعد آخر مزامنة: نسخة الخادم هي الأحدث
    const base = local ? local.updatedAt : row.updated_at;
    const saved = base === row.updated_at ? await remote.update(cleanProfile(edits), base) : null;
    if (saved) {
      const latest = read(key);
      // تعديل أحدث أثناء الرفع يبقى معلّقاً للمزامنة التالية في الطابور
      const newer = latest?.dirty && (latest.name !== edits.name || latest.bio !== edits.bio);
      write(key, newer ? { ...latest, updatedAt: saved.updated_at } : fromRow(saved));
      return "synced";
    }
    write(key, fromRow(await remote.fetch()));
    return "conflict";
  }

  return {
    /** remote: { fetch, update } للحساب المسجّل، أو null للزائر. */
    setAccount(userId, remote) {
      account = userId ? { key: accountKey(userId), remote } : null;
    },

    /** null إذا لم يكتب المستخدم شيئاً بعد. */
    get() {
      const saved = read(account?.key ?? GUEST_KEY) ?? (account ? read(GUEST_KEY) : null);
      return saved && (saved.name || saved.bio) ? { name: saved.name, bio: saved.bio } : null;
    },

    /** يحفظ محلياً فوراً. المزامنة خطوة منفصلة عبر sync. */
    save(profile) {
      const clean = cleanProfile(profile);
      if (!account) return write(GUEST_KEY, clean);
      write(account.key, { ...clean, updatedAt: read(account.key)?.updatedAt, dirty: true });
    },

    /** يعيد synced، أو conflict إذا اعتُمدت نسخة أحدث من جهاز آخر، أو null للزائر. */
    sync() {
      const target = account;
      if (!target) return Promise.resolve(null);
      const result = queue.then(() => runSync(target));
      queue = result.catch(() => {});
      return result;
    }
  };
}

const COLUMNS = "display_name,bio,updated_at";

export function createProfileRemote(client, userId, timeoutMs = 8000) {
  async function run(query) {
    const { data, error } = await query.abortSignal(AbortSignal.timeout(timeoutMs)).maybeSingle();
    if (error) throw new Error(error.message);
    return data;
  }
  return {
    async fetch() {
      const row = await run(client.from("profiles").select(COLUMNS).eq("id", userId));
      if (!row) throw new Error("profile_missing");
      return row;
    },
    /** يعيد null إذا تغيّر الصف منذ baseUpdatedAt. */
    update: ({ name, bio }, baseUpdatedAt) => run(
      client.from("profiles")
        .update({ display_name: name || DB_DEFAULT_NAME, bio })
        .eq("id", userId).eq("updated_at", baseUpdatedAt)
        .select(COLUMNS)
    )
  };
}
