// الاسم والنبذة: محلياً للزائر، ومن جدول profiles في Supabase للمسجّل مع نسخة محلية لكل حساب.
// ملف الزائر وملف الحساب منفصلان، فلا يكتب أحدهما فوق الآخر على جهاز مشترك.
import { safeAvatarUrl, safeCoverUrl } from "./avatar.js";

const GUEST_KEY = "virmix_profile_v1";
const accountKey = (userId) => `virmix_account_profile_v1:${userId}`;
// قيمة profiles.display_name الابتدائية في قاعدة البيانات: تعني أن المستخدم لم يختر اسماً
const DB_DEFAULT_NAME = "مستخدم";
// نبذة افتراضية كانت نسخ سابقة تحفظها كأن المستخدم كتبها، فتعود بعد كل تحديث للصفحة
const LEGACY_BIO = "مساحة شبابية • تفاعل حقيقي";
/** ما يُحفظ عند إكمال الحساب إذا ترك المستخدم الحقل فارغاً. */
export const ONBOARDING_DEFAULTS = { name: DB_DEFAULT_NAME, bio: "منصة عربية" };

/** مطابق لقيود جدول profiles: لا محارف تحكم أو قلب اتجاه، و40 و120 حرفاً. */
export function cleanProfile({ name, bio }) {
  const clean = (text, max) => [...String(text ?? "")
    .replace(/[\u0001-\u001F\u007F\u202A-\u202E\u2066-\u2069]+/g, " ")
    .trim()].slice(0, max).join("");
  const cleanBio = clean(bio, 120);
  return { name: clean(name, 40), bio: cleanBio === LEGACY_BIO ? "" : cleanBio };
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

  /** previous: النسخة المحلية السابقة. صف بلا cover_url (قبل هجرة 20261231) لا يمحو الغلاف المعروف. */
  const fromRow = (row, previous) => ({
    ...cleanProfile({ name: row.display_name === DB_DEFAULT_NAME ? "" : row.display_name, bio: row.bio }),
    avatarUrl: safeAvatarUrl(row.avatar_url),
    coverUrl: safeCoverUrl("cover_url" in row ? row.cover_url : previous?.coverUrl),
    onboarded: row.onboarding_completed === true,
    updatedAt: row.updated_at,
    dirty: false
  });

  async function runSync({ remote, key }) {
    const row = await remote.fetch();
    const local = read(key);
    const server = fromRow(row, local);

    if (!local?.dirty) {
      write(key, server);
      return "synced";
    }
    // تغيّر الملف من جهاز آخر بعد آخر مزامنة: نسخة الخادم هي الأحدث
    const base = local.updatedAt;
    const saved = base === row.updated_at ? await remote.update(cleanProfile(local), base) : null;
    if (saved) {
      const latest = read(key);
      // تعديل أحدث أثناء الرفع يبقى معلّقاً للمزامنة التالية في الطابور
      const newer = latest?.dirty && (latest.name !== local.name || latest.bio !== local.bio);
      write(key, newer ? { ...latest, updatedAt: saved.updated_at } : fromRow(saved, latest));
      return "synced";
    }
    write(key, fromRow(await remote.fetch(), local));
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
      if (!saved || !(saved.name || saved.bio || saved.avatarUrl || saved.coverUrl)) return null;
      return {
        name: saved.name, bio: saved.bio,
        avatarUrl: safeAvatarUrl(saved.avatarUrl), coverUrl: safeCoverUrl(saved.coverUrl)
      };
    },

    /** رابط غلاف حساب محدد من آخر نسخة معروفة. لا يعود إلى ملف الزائر أبداً. */
    coverUrl: (userId) => userId ? safeCoverUrl(read(accountKey(userId))?.coverUrl) : null,

    /** هل أكمل هذا الحساب بياناته؟ من آخر نسخة معروفة على هذا الجهاز، دون شبكة. */
    isOnboarded: (userId) => read(accountKey(userId))?.onboarded === true,

    /** ما كتبه المستخدم زائراً، لتعبئة شاشة إكمال الحساب. */
    guest: () => read(GUEST_KEY) ?? { name: "", bio: "" },

    /** يعتمد صفاً أعاده الخادم بعد تحديث مباشر، مثل إكمال الحساب أو تغيير الصورة. */
    accept(userId, row) { write(accountKey(userId), fromRow(row, read(accountKey(userId)))); },

    /** يحفظ محلياً فوراً. المزامنة خطوة منفصلة عبر sync. */
    save(profile) {
      const clean = cleanProfile(profile);
      if (!account) return write(GUEST_KEY, clean);
      write(account.key, { ...read(account.key), ...clean, dirty: true });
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

const COLUMNS = "display_name,bio,avatar_url,onboarding_completed,updated_at";
const UNDEFINED_COLUMN = "42703";

export function createProfileRemote(client, userId, timeoutMs = 8000) {
  let columns = `${COLUMNS},cover_url`;

  /** build يستلم قائمة الأعمدة. قبل تطبيق هجرة الغلاف يُعاد الطلب دونه، فلا تتعطل مزامنة الملف كله. */
  async function run(build) {
    const { data, error } = await build(columns).abortSignal(AbortSignal.timeout(timeoutMs)).maybeSingle();
    if (error?.code === UNDEFINED_COLUMN && columns !== COLUMNS) {
      columns = COLUMNS;
      return run(build);
    }
    if (error) throw Object.assign(new Error(error.message), { code: error.code });
    return data;
  }
  // المفتاح الأساسي id مطابق لـ auth.uid()، فكل استعلام يقرأ صفاً واحداً من الفهرس الأساسي
  const updateRow = (values) => client.from("profiles").update(values).eq("id", userId);

  async function patch(values) {
    const row = await run(list => updateRow(values).select(list));
    // تحديث لم يطابق أي صف لا يعيد خطأ، فلا يُعامل كنجاح
    if (!row) throw new Error("profile_missing");
    return row;
  }

  return {
    async fetch() {
      const row = await run(list => client.from("profiles").select(list).eq("id", userId));
      if (!row) throw new Error("profile_missing");
      return row;
    },
    /** يعيد null إذا تغيّر الصف منذ baseUpdatedAt. */
    update: ({ name, bio }, baseUpdatedAt) => run(
      list => updateRow({ display_name: name || DB_DEFAULT_NAME, bio }).eq("updated_at", baseUpdatedAt).select(list)
    ),
    setAvatar: (avatarUrl) => patch({ avatar_url: avatarUrl }),
    setCover: (coverUrl) => patch({ cover_url: coverUrl }),
    /** نوع الحساب من 20270124، أو null قبل اختياره. الخطأ يحمل code: 42703 قبل الهجرة. */
    async accountType() {
      const { data, error } = await client.from("profiles").select("account_type").eq("id", userId).abortSignal(AbortSignal.timeout(timeoutMs)).maybeSingle();
      if (error) throw Object.assign(new Error(error.message), { code: error.code });
      return data?.account_type ?? null;
    },
    /** مرة واحدة: بعدها يرفض الخادم أي قيمة أخرى برسالة account_type_locked. */
    async setAccountType(type) {
      const { data, error } = await updateRow({ account_type: type }).select("account_type").abortSignal(AbortSignal.timeout(timeoutMs)).maybeSingle();
      if (error) throw Object.assign(new Error(error.message), { code: error.code });
      if (!data) throw new Error("profile_missing");
      return data.account_type;
    },
    /** كل الحقول وعلامة الإكمال في تحديث واحد: إما تُحفظ معاً أو لا شيء. */
    completeOnboarding: ({ name, bio, avatarUrl }) => patch({
      display_name: name || ONBOARDING_DEFAULTS.name,
      bio: bio || ONBOARDING_DEFAULTS.bio,
      ...(avatarUrl && { avatar_url: avatarUrl }),
      onboarding_completed: true
    })
  };
}

/** معرّف صاحب الجلسة المحفوظة قبل تحميل supabase-js. لاختيار الشاشة الأولى فقط، لا للصلاحيات. */
export function savedSessionUserId(storage) {
  for (let i = 0; i < storage.length; i++) {
    if (!/^sb-.+-auth-token$/.test(storage.key(i))) continue;
    try { return JSON.parse(storage.getItem(storage.key(i))).user.id ?? null; } catch { return null; }
  }
  return null;
}
