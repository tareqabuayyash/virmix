// رابط منشور عام واحد: معامل على الصفحة نفسها، فيعمل على GitHub Pages دون 404. من يحق له قراءته يقرره الخادم.
const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

/** معرّف المنشور على الخادم من العنوان، أو null. */
export function linkedPostId(search) {
  const id = new URLSearchParams(search).get("post") ?? "";
  return UUID.test(id) ? id : null;
}

export function postUrl(id, base) {
  const url = new URL("./", base);
  url.searchParams.set("post", id);
  return url.href;
}
