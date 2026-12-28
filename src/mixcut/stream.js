// التشغيل من Cloudflare Stream، مصدر الفيديو الوحيد. البث بصيغة HLS والجودة تتكيف مع الشبكة.

/** يعيد null لمقطع من مصدر قديم أو بمرجع غير صالح. */
export function playback({ provider, video_ref: ref }, host) {
  if (provider !== "cloudflare" || !/^[0-9a-f]{32}$/.test(ref ?? "")) return null;
  return {
    src: `https://${host}/${ref}/manifest/video.m3u8`,
    poster: `https://${host}/${ref}/thumbnails/thumbnail.jpg?height=640`
  };
}

/**
 * يربط البث بعنصر الفيديو. سفاري وأندرويد يدعمان HLS مباشرة، وغيرهما يحمّل hls.js عند الحاجة فقط.
 * ready: يكتمل عندما يصح التشغيل. stop: يحرّر الذاكرة والاتصال.
 */
export function attach(video, src, onFatal) {
  if (video.canPlayType("application/vnd.apple.mpegurl")) {
    video.src = src;
    return { ready: Promise.resolve(), stop() {} };
  }
  let hls = null;
  let stopped = false;
  const ready = (async () => {
    const { default: Hls } = await import("hls.js/light");
    if (stopped) return;
    if (!Hls.isSupported()) throw new Error("hls_unsupported");
    // المقطع قصير ويُعاد: لا فائدة من تخزين أكثر من مدته
    hls = new Hls({ maxBufferLength: 15, maxMaxBufferLength: 30 });
    hls.on(Hls.Events.ERROR, (_event, { fatal, details }) => {
      if (!fatal) return;
      console.error("mixcut playback:", details);
      onFatal();
    });
    hls.loadSource(src);
    hls.attachMedia(video);
    await new Promise(resolve => hls.once(Hls.Events.MANIFEST_PARSED, resolve));
  })();
  ready.catch((error) => {
    console.error("mixcut playback:", error.message);
    if (!stopped) onFatal();
  });
  return {
    ready,
    stop() {
      stopped = true;
      hls?.destroy();
    }
  };
}
