// MixCut الحقيقي داخل إطار المختبر، ببيانات وفيديو من المتصفح نفسه.
import page from "../../mixcut.html?raw";
import { createSoundPref } from "../lib/soundPref.js";
import { initMixCut } from "../mixcut/mixcut.js";
import { installDrawnVideo } from "./drawnVideo.js";
import { createLabStorage } from "./labStorage.js";
import { createMockClient, OWN_CLIP } from "./mockClient.js";

installDrawnVideo();
const root = document.createElement("main");
root.className = "mixcut";
root.innerHTML = /<main class="mixcut"[^>]*>([^]*)<\/main>/.exec(page)[1];
document.body.prepend(root);

const saved = new Set();
const written = new Map();
initMixCut({
  client: createMockClient(), root, cdnHost: "lab.invalid", sound: createSoundPref(createLabStorage(localStorage)),
  authorOf: ({ id }) => id === OWN_CLIP
    ? { name: "حساب تجريبي", avatarUrl: null, letter: "ت", linked: true }
    : { name: "مقطع من مجتمع VirMix", avatarUrl: null, letter: "M", linked: false },
  onProfile() {},
  comments: {
    list: (id) => written.get(id) ?? [],
    add: (id, text) => { if (text.trim()) written.set(id, [...(written.get(id) ?? []), { author: "حساب تجريبي", text: text.trim() }]); }
  },
  saves: {
    has: (id) => saved.has(id),
    toggle: ({ id }) => !saved.delete(id) && Boolean(saved.add(id))
  }
});
// الرجوع يغلق العرض في الموقع. داخل الإطار يبدأ التجربة من جديد بدل فتح الموقع كله هنا
root.querySelector('[data-mixcut="back"]').addEventListener("click", (event) => {
  event.preventDefault();
  location.reload();
});
