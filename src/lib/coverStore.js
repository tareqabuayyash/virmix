// نسخة الجهاز من الغلاف. للمسجّل: مؤقتة، والأصل profiles.cover_url. للزائر: الأصل نفسه، بمفتاح منفصل.
const keyOf = (userId) => `virmix_cover_v1:${userId ?? "guest"}`;
const isImage = (value) => typeof value === "string" && /^data:image\/jpeg;base64,[A-Za-z0-9+/]+=*$/.test(value);

async function toDataUrl(blob) {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  let binary = "";
  for (let i = 0; i < bytes.length; i += 8192) binary += String.fromCharCode(...bytes.subarray(i, i + 8192));
  return `data:image/jpeg;base64,${btoa(binary)}`;
}

export function createCoverStore(storage) {
  /** { url, image }. url = null لغلاف لم يُرفع: غلاف زائر، أو غلاف حساب حُفظ قبل إضافة cover_url. */
  function read(userId) {
    const value = storage.getItem(keyOf(userId));
    if (isImage(value)) return { url: null, image: value };
    try {
      const { url, image } = JSON.parse(value);
      return typeof url === "string" && isImage(image) ? { url, image } : null;
    } catch { return null; }
  }

  return {
    /** ما يُعرض: نسخة الجهاز إن طابقت رابط الخادم، وإلا الرابط نفسه. نسخة غلاف حُذف من الخادم لا تُعرض. */
    get(userId, serverUrl = null) {
      const saved = read(userId);
      if (serverUrl) return saved?.url === serverUrl ? saved.image : serverUrl;
      return saved && saved.url === null ? saved.image : null;
    },

    /** غلاف الزائر. لا نسخة أخرى له، ففشل الحفظ خطأ يظهر للمستخدم. */
    async saveGuest(blob) {
      const image = await toDataUrl(blob);
      try {
        storage.setItem(keyOf(null), image);
      } catch {
        // تجاوز المساحة لا يمس الغلاف السابق أو المنشورات
        throw Object.assign(new Error("cover_storage"), { code: "cover_storage" });
      }
    },

    /** بعد نجاح الرفع والحفظ في الحساب. الفشل هنا لا يضر، فالغلاف يُحمَّل من رابطه. */
    async cache(userId, url, blob) {
      const image = await toDataUrl(blob);
      storage.removeItem(keyOf(userId));
      try { storage.setItem(keyOf(userId), JSON.stringify({ url, image })); } catch { /* المساحة ممتلئة */ }
    },

    remove: (userId) => storage.removeItem(keyOf(userId))
  };
}
