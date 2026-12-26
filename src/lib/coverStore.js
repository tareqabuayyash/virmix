// الغلاف محفوظ على هذا الجهاز، منفصلاً لكل حساب. لا عمود له في profiles ولا مسار في Storage بعد.
const keyOf = (userId) => `virmix_cover_v1:${userId ?? "guest"}`;
const isCover = (value) => /^data:image\/jpeg;base64,[A-Za-z0-9+/]+=*$/.test(value ?? "");

export function createCoverStore(storage) {
  return {
    /** رابط data: جاهز للعرض، أو null. */
    get(userId) {
      const value = storage.getItem(keyOf(userId));
      return isCover(value) ? value : null;
    },
    async save(userId, blob) {
      const bytes = new Uint8Array(await blob.arrayBuffer());
      let binary = "";
      for (let i = 0; i < bytes.length; i += 8192) binary += String.fromCharCode(...bytes.subarray(i, i + 8192));
      try {
        storage.setItem(keyOf(userId), `data:image/jpeg;base64,${btoa(binary)}`);
      } catch {
        // تجاوز المساحة لا يمس الغلاف السابق أو المنشورات
        throw Object.assign(new Error("cover_storage"), { code: "cover_storage" });
      }
    },
    remove: (userId) => storage.removeItem(keyOf(userId))
  };
}
