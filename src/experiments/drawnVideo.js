// يستبدل بث Cloudflare برسم متحرك ونغمة خافتة، داخل إطار المختبر وحده. المشغّل لا يعرف الفرق.
import { BROKEN_REF } from "./mockClient.js";

const COLORS = { a: "#831843", b: "#1e3a5f", c: "#14532d", d: "#7c2d12", e: "#4c1d95" };
const refOf = (url) => /\/([0-9a-f]{32})\//.exec(url)?.[1] ?? null;

function paint(canvas, ref, seconds) {
  const { width, height } = canvas;
  const pen = canvas.getContext("2d");
  pen.fillStyle = COLORS[ref[0]] ?? "#333";
  pen.fillRect(0, 0, width, height);
  pen.fillStyle = "rgba(255,255,255,.18)";
  pen.beginPath();
  pen.arc(width / 2, height / 2 + Math.sin(seconds * 2) * 90, 70, 0, Math.PI * 2);
  pen.fill();
  pen.fillStyle = "#fff";
  pen.textAlign = "center";
  pen.font = "bold 26px system-ui, sans-serif";
  pen.fillText("مقطع تجريبي", width / 2, height / 2 + 9);
}
const makeCanvas = () => Object.assign(document.createElement("canvas"), { width: 360, height: 640 });

/**
 * fail: "once" أو "always" لمقطع الأعطال.
 * policy: "off"، أو "first" (الصوت ممنوع قبل أول لمسة)، أو "strict" (كل تشغيل بالصوت يحتاج لمسة قريبة، كما قد يفعل سفاري).
 */
export function installDrawnVideo({ fail = "once", policy = "off" } = {}) {
  const media = HTMLMediaElement.prototype;
  const src = Object.getOwnPropertyDescriptor(media, "src");
  const poster = Object.getOwnPropertyDescriptor(HTMLVideoElement.prototype, "poster");
  const { load, play } = media;
  const running = new Map();
  let failOnce = true;
  let audio = null;

  /** نغمة لكل مقطع. الصوت لا يبدأ قبل أول لمسة، كما في المتصفح الحقيقي. */
  function tone(ref) {
    audio ??= new AudioContext();
    const out = audio.createMediaStreamDestination();
    const [wave, volume] = [audio.createOscillator(), audio.createGain()];
    wave.frequency.value = 220 + parseInt(ref[0], 16) * 22;
    volume.gain.value = 0.05;
    wave.connect(volume).connect(out);
    wave.start();
    return { track: out.stream.getAudioTracks()[0], stop: () => wave.stop() };
  }
  addEventListener("pointerdown", () => audio?.resume(), true);

  // ليختار المشغّل video.src مباشرة، دون تحميل hls.js
  media.canPlayType = () => "probably";
  Object.defineProperty(media, "src", {
    ...src,
    set(url) {
      const ref = refOf(url);
      if (!ref) return void src.set.call(this, url);
      if (ref === BROKEN_REF && (fail === "always" || failOnce)) {
        failOnce = false;
        return void src.set.call(this, "data:video/mp4,lab");
      }
      const canvas = makeCanvas();
      const sound = tone(ref);
      const began = performance.now();
      paint(canvas, ref, 0);
      const timer = setInterval(() => paint(canvas, ref, (performance.now() - began) / 1000), 1000 / 24);
      const stream = canvas.captureStream(24);
      stream.addTrack(sound.track);
      running.set(this, () => { clearInterval(timer); sound.stop(); });
      this.srcObject = stream;
    }
  });
  Object.defineProperty(HTMLVideoElement.prototype, "poster", {
    ...poster,
    set(url) {
      const ref = refOf(url);
      if (!ref) return void poster.set.call(this, url);
      const canvas = makeCanvas();
      paint(canvas, ref, 0);
      poster.set.call(this, canvas.toDataURL("image/jpeg", 0.7));
    }
  });
  // صور البطاقات تُكتب عبر innerHTML: تُستبدل قبل أن يطلبها المتصفح، فلا يخرج طلب إلى الشبكة
  const markup = Object.getOwnPropertyDescriptor(Element.prototype, "innerHTML");
  Object.defineProperty(Element.prototype, "innerHTML", {
    ...markup,
    set(html) {
      markup.set.call(this, String(html).replace(/https:\/\/lab\.invalid\/([0-9a-f]{32})\/thumbnails[^"]*/g, (_all, ref) => {
        const canvas = makeCanvas();
        paint(canvas, ref, 0);
        return canvas.toDataURL("image/jpeg", 0.7);
      }));
    }
  });

  let touched = -Infinity;
  for (const type of ["pointerup", "keydown"]) addEventListener(type, () => { touched = performance.now(); }, true);
  media.play = function () {
    const allowed = policy === "off" || (policy === "first" ? touched > 0 : performance.now() - touched < 1000);
    if (!this.muted && !allowed) return Promise.reject(new DOMException("lab: sound blocked", "NotAllowedError"));
    return play.call(this);
  };

  // المشغّل يستدعي load بعد إفراغ المصدر: هنا يتوقف الرسم والنغمة
  media.load = function () {
    running.get(this)?.();
    running.delete(this);
    if (this.srcObject) this.srcObject = null;
    return load.call(this);
  };
}
