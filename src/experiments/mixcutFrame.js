// شاشة هاتف: خلاصة المقاطع وصندوق النشر وMixCut بوحدات الموقع نفسها، ببيانات وفيديو من المتصفح.
// الربط بينها هنا يطابق app.js، وأي اختلاف في السلوك يُراجع هناك قبل اعتماده.
import home from "../../index.html?raw";
import { createClips } from "../clips.js";
import { initComposer } from "../composer.js";
import { createSoundPref } from "../lib/soundPref.js";
import { createMixcutView } from "../mixcutView.js";
import { sharedId } from "../mixcut/core.js";
import { installDrawnVideo } from "./drawnVideo.js";
import { createLabStorage } from "./labStorage.js";
import { createMockClient } from "./mockClient.js";
import { applyVariant } from "./variants.js";

const options = new URLSearchParams(location.search);
installDrawnVideo({ fail: options.get("fail") ?? "once", policy: options.get("policy") ?? "off" });

const $ = (id) => document.getElementById(id);
const composerMarkup = home.slice(home.indexOf('<div id="homeComposer">'), home.indexOf('<section class="card" id="analyticsPanel"'));
$("feedView").innerHTML = `${composerMarkup}<button class="btn lab-open" id="openMixcut" type="button">MixCut</button><div id="feed"></div>`;

const toast = (text) => {
  $("toast").textContent = text;
  $("toast").classList.add("show");
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => $("toast").classList.remove("show"), 2200);
};
const storage = createLabStorage(localStorage);
const sound = createSoundPref(storage);
const authorOf = ({ id }) => clips.isMine(id)
  ? { name: "حساب تجريبي", avatarUrl: null, letter: "ت", linked: true }
  : { name: "مقطع من مجتمع VirMix", avatarUrl: null, letter: "M", linked: false };

const render = () => clips.mount($("feed"), () => {
  $("feed").innerHTML = clips.items().map(({ id }) => `<div data-clip="${id}"></div>`).join("");
}, authorOf);
const clips = createClips({ cdnHost: "lab.invalid", storage, onChange: render, toast, getName: () => "حساب تجريبي", sound });
const view = createMixcutView({
  cdnHost: "lab.invalid", watch: clips.watch, comments: clips.comments, saves: clips.saves, likes: clips.likes, sound, authorOf,
  onClose(changed) {
    clips.preview.resume();
    if (changed) clips.refresh();
  },
  onProfile: () => toast("هنا تُفتح الصفحة الشخصية في الموقع")
});
function openMixcut(id) {
  clips.preview.suspend();
  sound.requestByOpening();
  view.open(id);
}

const client = createMockClient();
const composer = initComposer({ toast, publishPost: () => toast("المختبر لا يحفظ المنشورات"), videoReady: true, onClipReady() {} });
composer.setProfile({ name: "حساب تجريبي", avatarUrl: null, letter: "ت" });
composer.setAccount({ userId: "lab", client });
clips.setClient(client, "lab");
view.setClient(client, "lab");
applyVariant(options.get("variant") ?? "now", { sound });

$("openMixcut").addEventListener("click", () => openMixcut());
$("feed").addEventListener("click", (event) => {
  const target = event.target.closest(".clip-play, .clip-open");
  if (!target) return;
  event.preventDefault();
  event.stopPropagation();
  openMixcut(sharedId(new URL(target.closest(".clip").querySelector(".clip-open").href).search));
}, true);
