// رابط الملف العام: معاملات على الصفحة نفسها لا مسار، فيعمل التحديث والمشاركة على GitHub Pages دون 404.
const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
/** المفتاح العام (20270115)، أو مقطع أو منشور للناشر قبل معرفة مفتاحه. */
const PARAMS = { key: "u", clip: "author_clip", post: "author_post" };

/** { key } أو { clip } أو { post }، أو null لأي صفحة أخرى. */
export function profileSource(search) {
  const params = new URLSearchParams(search);
  for (const [kind, name] of Object.entries(PARAMS)) {
    const id = params.get(name);
    if (id !== null) return UUID.test(id) ? { [kind]: id } : null;
  }
  return null;
}

export function profileHref(source) {
  const [[kind, id]] = Object.entries(source);
  return `?${PARAMS[kind]}=${id}`;
}

export const sameSource = (a, b) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
