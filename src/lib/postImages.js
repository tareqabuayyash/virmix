// صور منشورات نُشرت من جهاز آخر. المجلد خاص، فتُجلب بجلسة صاحبها وتبقى في الذاكرة فقط: لا تملأ localStorage ولا تبقى بعد إغلاق الصفحة.

/** onLoad: وصلت صورة أو تعذّرت، فتُملأ أماكنها. */
export function createPostImages({ onLoad }) {
  let remote = null;
  /** المعرّف ← رابط blob، أو null أثناء التحميل، أو false إن تعذّر. */
  const urls = new Map();

  async function load(id) {
    const from = remote;
    urls.set(id, null);
    const blob = await from.image(id).catch(() => null);
    if (from !== remote) return;
    urls.set(id, blob ? URL.createObjectURL(blob) : false);
    onLoad();
  }

  return {
    /** null عند الخروج: لا تبقى صور حساب في الذاكرة لحساب آخر. */
    setRemote(next) {
      for (const url of urls.values()) if (url) URL.revokeObjectURL(url);
      urls.clear();
      remote = next;
    },
    /** بعد عودة الاتصال: ما تعذّر يُطلب من جديد مع الرسم التالي. */
    retry() { for (const [id, url] of urls) if (url === false) urls.delete(id); },
    url: (id) => urls.get(id) || null,
    paint(root) {
      for (const box of root.querySelectorAll("[data-post-image]")) {
        const id = box.dataset.postImage;
        if (!urls.has(id) && remote) load(id);
        const url = urls.get(id);
        box.classList.toggle("failed", url === false);
        if (!url || box.firstChild) continue;
        const image = document.createElement("img");
        image.src = url;
        image.alt = "";
        box.classList.add("loaded");
        box.append(image);
      }
    }
  };
}
