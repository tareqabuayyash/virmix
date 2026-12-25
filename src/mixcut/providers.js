// روابط التشغيل لكل مزوّد. لتبديل المزوّد أو وضع CDN أمامه يُعدَّل هذا الملف فقط.
const PROVIDERS = {
  bunny: ({ video_ref: ref, rendition }, host) => ({
    src: `https://${host}/${ref}/play_${rendition}p.mp4`,
    poster: `https://${host}/${ref}/thumbnail.jpg`
  })
};

/** يعيد null لمزوّد غير معروف أو مرجع غير صالح. */
export function playback(item, host) {
  if (!Object.hasOwn(PROVIDERS, item.provider) || !/^[\w-]+$/.test(item.video_ref ?? "")) return null;
  return PROVIDERS[item.provider](item, host);
}
