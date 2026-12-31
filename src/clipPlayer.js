// مشغّل بطاقة المقطع في الصفحة الشخصية: يبدأ بلمسة، ويتبع تفضيل الصوت المشترك مع الخلاصة وMixCut.
import { playWithSound } from "./lib/soundPref.js";
import { attach } from "./mixcut/stream.js";
import { addSoundButton } from "./soundButton.js";

/** على اللمس يغني زر الصوت واللمس عن أزرار المتصفح، التي يضعها سفاري فوق زوايا الفيديو. */
const nativeControls = () => !matchMedia("(pointer: coarse)").matches;

/**
 * frame: إطار المقطع، وbutton: زر التشغيل فوقه. onStart(video): بدأ مقطع جديد. onPlay(video): قبل كل تشغيل.
 * سفاري يسمح بالصوت داخل اللمسة وحدها، فكل تشغيل أو فتح للصوت يُستدعى مباشرة دون انتظار قبله.
 */
export function createClipPlayer({ frame, button, urls, sound, onStart, onPlay, onError }) {
  const player = { video: null, stream: null, play, stop };
  const toggle = addSoundButton(frame, toggleSound);
  const label = button.getAttribute("aria-label");
  /** آخر كتم ضبطه الكود. اختلاف الفيديو عنه يعني أن المستخدم غيّره من أزرار المتصفح. */
  let expected = null;
  /** محاولة تشغيل جارية: قد يعود الكود فيها إلى الكتم، وليس ذلك اختيار المستخدم. */
  let settling = null;

  function show() {
    const { video } = player;
    const running = Boolean(video && !video.paused);
    toggle.hidden = !video;
    toggle.setAttribute("aria-pressed", String(Boolean(video && !video.muted)));
    frame.classList.toggle("previewing", running);
    frame.classList.toggle("clip-started", Boolean(video));
    button.setAttribute("aria-label", running ? "إيقاف المقطع" : label);
  }

  function play() {
    const { video } = player;
    if (!video) return;
    onPlay(video);
    const result = playWithSound(video, sound.on);
    expected = video.muted;
    settling = result;
    return result.then(() => {
      if (settling === result) settling = null;
      if (player.video !== video) return;
      expected = video.muted;
      show();
    });
  }

  function stop() {
    const { video, stream } = player;
    player.video = player.stream = null;
    stream?.stop();
    if (video) {
      video.pause();
      video.removeAttribute("src");
      video.load();
      video.remove();
    }
    button.hidden = false;
    show();
  }

  function start() {
    onError("");
    const video = document.createElement("video");
    const controls = nativeControls();
    Object.assign(video, { controls, playsInline: true, loop: true, poster: urls.poster });
    const fail = () => {
      if (player.video !== video) return;
      stop();
      onError("تعذّر تشغيل المقطع. اضغط لإعادة المحاولة");
    };
    video.addEventListener("error", () => { if (video.getAttribute("src")) fail(); });
    for (const type of ["playing", "pause"]) video.addEventListener(type, () => { if (player.video === video) show(); });
    video.addEventListener("volumechange", () => {
      if (player.video !== video || settling || video.muted === expected) return;
      expected = video.muted;
      sound.set(!video.muted);
      show();
    });
    // الزر شفاف فوق الفيديو على اللمس. مع أزرار المتصفح يختفي كي لا يغطيها
    button.hidden = controls;
    frame.prepend(video);
    player.video = video;
    onStart(video);
    player.stream = attach(video, urls.src, fail);
    // المصدر مباشر (سفاري): التشغيل الآن داخل اللمسة. غيره ينتظر hls.js
    if (video.getAttribute("src")) play();
    else player.stream.ready.then(() => { if (player.video === video) play(); }, () => {});
    show();
    if (controls) video.focus();
  }

  function toggleSound() {
    const { video } = player;
    if (!video) return;
    const on = video.muted;
    sound.set(on);
    if (on && !video.paused) return void play();
    video.muted = expected = !on;
    show();
  }

  button.addEventListener("click", () => {
    const { video } = player;
    if (!video) {
      // ضغط التشغيل طلب للمقطع بصوته، كفتحه في MixCut، إلا لمن كتم بنفسه
      sound.requestByOpening();
      start();
    } else if (video.paused) play();
    else video.pause();
  });
  return player;
}
