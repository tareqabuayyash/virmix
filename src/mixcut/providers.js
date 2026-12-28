// روابط التشغيل. مصدر الفيديو الوحيد هو Bunny Stream.

/** يعيد null لأي مزوّد آخر أو مرجع غير صالح. */
export function playback({ provider, video_ref: ref, rendition }, host) {
  if (provider !== "bunny" || !/^[\w-]+$/.test(ref ?? "")) return null;
  return {
    src: `https://${host}/${ref}/play_${rendition}p.mp4`,
    poster: `https://${host}/${ref}/thumbnail.jpg`
  };
}
