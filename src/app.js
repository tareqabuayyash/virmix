import { readMixcutConfig } from "./lib/config.js";
import { esc, hasText } from "./lib/text.js";
import { normalizePosts } from "./lib/posts.js";
import { checkBackup } from "./lib/backup.js";
import { clearDeviceData, createModeration, isSameName, REASONS } from "./lib/moderation.js";
import { ACCOUNT_STATUS, profileBadge } from "./lib/profile.js";
import { parseMedia } from "./lib/media.js";
import { seedPosts, defaultProfile } from "./mocks/seed.js";

const DB_KEY = "virmix_pro_v1";
const PF_KEY = "virmix_profile_v1";
let activeTab = "الكل";
const OTHER_PAGES = ["رسائل", "حسابي"];
// "ريلز" قيمة محفوظة في منشورات المستخدمين، فتتغير تسميتها عند العرض فقط
const typeLabel = (type) => type === "ريلز" ? "MixCut" : type;
let queryText = "";
const moderation = createModeration(localStorage);
let accountStatus = "local";

const loadPosts = () => {
  try {
    const raw = localStorage.getItem(DB_KEY);
    if (raw === null) {
      const init = seedPosts();
      localStorage.setItem(DB_KEY, JSON.stringify(init));
      return init;
    }
    return normalizePosts(JSON.parse(raw));
  } catch { return []; }
};
const savePosts = (list) => localStorage.setItem(DB_KEY, JSON.stringify(normalizePosts(list)));

const loadSavedProfile = () => {
  try { return JSON.parse(localStorage.getItem(PF_KEY)); } catch { return null; }
};
const loadProfile = () => {
  const pf = loadSavedProfile();
  return hasText(pf?.name) ? { ...defaultProfile, ...pf } : defaultProfile;
};
const saveProfile = (p) => localStorage.setItem(PF_KEY, JSON.stringify(p));

const toast = (msg) => {
  const el = document.getElementById("toast");
  el.textContent = msg;
  el.classList.add("show");
  clearTimeout(toast._t);
  toast._t = setTimeout(() => el.classList.remove("show"), 2200);
};

function syncNav() {
  const targets = [
    ...document.querySelectorAll("#sideNav .nav-btn"),
    ...document.querySelectorAll("#chips .chip"),
    ...document.querySelectorAll("#bottomNav button"),
    document.getElementById("profileBtn")
  ];
  targets.forEach(b => b.classList.toggle("active", b.dataset.tab === activeTab));
}

function renderProfileAndStats() {
  const pf = loadProfile();
  const posts = loadPosts();
  document.getElementById("pName").textContent = pf.name;
  document.getElementById("pBio").textContent = pf.bio;
  document.getElementById("avaLetter").textContent = (pf.name.trim()[0] || "V").toUpperCase();
  const badge = profileBadge(loadSavedProfile());
  document.getElementById("chipLabel").textContent = badge.label;
  document.getElementById("chipInitial").textContent = badge.initial ?? "";
  document.getElementById("chipIcon").toggleAttribute("hidden", Boolean(badge.initial));
  document.getElementById("profileBtn").setAttribute("aria-label", badge.name ? `حسابي: ${badge.name}` : "حسابي");
  document.getElementById("stPosts").textContent = posts.length;
  document.getElementById("stLikes").textContent = posts.reduce((a, p) => a + (p.likes || 0), 0);
  document.getElementById("stSaved").textContent = posts.filter(p => p.saved).length;
}

function renderFeed() {
  renderProfileAndStats();
  syncNav();
  document.getElementById("feedView").hidden = OTHER_PAGES.includes(activeTab);
  document.getElementById("inboxView").hidden = activeTab !== "رسائل";
  document.getElementById("profilePage").hidden = activeTab !== "حسابي";
  if (activeTab === "حسابي") renderProfilePage();
  const feed = document.getElementById("feed");
  const q = queryText.trim().toLowerCase();

  const list = moderation.filter(loadPosts()).filter(p => {
    const tabOk =
      activeTab === "الكل" ? true :
      activeTab === "محفوظ" ? !!p.saved :
      p.type === activeTab;
    const qOk = !q || (p.text + " " + p.author + " " + p.type + " " + typeLabel(p.type)).toLowerCase().includes(q);
    return tabOk && qOk;
  });

  if (!list.length) {
    feed.innerHTML = `<div class="card muted" style="text-align:center;padding:28px">لا توجد عناصر مطابقة حالياً.</div>`;
    return;
  }

  feed.innerHTML = list.map(p => {
    const commentsHtml = (p.comments || []).map(c =>
      `<div class="c-item"><strong>${esc(c.author)}:</strong> ${esc(c.text)}</div>`
    ).join("");

    return `
      <article class="post" data-id="${esc(p.id)}">
        <div class="post-head">
          <div class="post-author">
            <div class="mini-ava">${esc((p.author[0] || "V").toUpperCase())}</div>
            <div>
              <div style="font-weight:700;font-size:14px">${esc(p.author)}</div>
              <div class="muted">${esc(typeLabel(p.type))} • ${esc(p.time)}</div>
            </div>
          </div>
          <button class="act-btn" data-act="del" title="حذف">حذف</button>
        </div>
        <div class="post-body">${esc(p.text)}</div>
        ${parseMedia(p.media)}
        <div class="post-actions">
          <button class="act-btn ${p.liked ? "on" : ""}" data-act="like">إعجاب (${p.likes || 0})</button>
          <button class="act-btn" data-act="commentToggle">تعليقات (${(p.comments || []).length})</button>
          <button class="act-btn ${p.saved ? "on" : ""}" data-act="save">${p.saved ? "محفوظ" : "حفظ"}</button>
          <button class="act-btn" data-act="report">إبلاغ</button>
          ${canBlock(p) ? `<button class="act-btn" data-act="block">حظر</button>` : ""}
        </div>
        <div class="comments" data-comments>
          ${commentsHtml}
          <form class="c-form" data-cform>
            <input type="text" placeholder="اكتب تعليقاً..." required />
            <button class="btn sm" type="submit">إرسال</button>
          </form>
        </div>
      </article>
    `;
  }).join("");
}

const postText = document.getElementById("postText");
postText.addEventListener("input", () => {
  document.getElementById("charCount").textContent = `${postText.value.length} / 600`;
});

document.getElementById("publishBtn").addEventListener("click", () => {
  const text = postText.value.trim();
  const media = document.getElementById("postMedia").value.trim();
  const type = document.getElementById("postType").value;
  if (!text && !media) { toast("اكتب نصاً أو أضف رابطاً أولاً"); return; }

  const pf = loadProfile();
  const posts = loadPosts();
  posts.unshift({
    id: "p-" + Date.now(),
    author: pf.name,
    type,
    text: text || "مشاركة وسائط",
    media,
    time: new Date().toLocaleTimeString("ar", { hour: "2-digit", minute: "2-digit" }),
    likes: 0,
    liked: false,
    saved: false,
    comments: []
  });
  savePosts(posts);
  postText.value = "";
  document.getElementById("postMedia").value = "";
  document.getElementById("mediaAdd").open = false;
  document.getElementById("charCount").textContent = "0 / 600";
  activeTab = "الكل";
  renderFeed();
  toast("تم النشر بنجاح");
});

document.getElementById("feed").addEventListener("click", (e) => {
  const card = e.target.closest(".post");
  if (!card) return;
  const id = card.dataset.id;
  const actBtn = e.target.closest("[data-act]");
  const posts = loadPosts();
  const idx = posts.findIndex(p => p.id === id);
  if (idx === -1) return;

  if (actBtn) {
    const act = actBtn.dataset.act;
    if (act === "like") {
      posts[idx].liked = !posts[idx].liked;
      posts[idx].likes = Math.max(0, (posts[idx].likes || 0) + (posts[idx].liked ? 1 : -1));
      savePosts(posts);
      renderFeed();
    } else if (act === "save") {
      posts[idx].saved = !posts[idx].saved;
      savePosts(posts);
      renderFeed();
      toast(posts[idx].saved ? "تم الحفظ" : "تمت الإزالة من المحفوظات");
    } else if (act === "commentToggle") {
      card.querySelector("[data-comments]").classList.toggle("open");
    } else if (act === "del") {
      posts.splice(idx, 1);
      savePosts(posts);
      renderFeed();
      toast("تم حذف المنشور");
    } else if (act === "report") {
      reportPost(posts[idx]);
    } else if (act === "block") {
      blockAuthor(posts[idx]);
    }
  }
});

document.getElementById("feed").addEventListener("submit", (e) => {
  const form = e.target.closest("[data-cform]");
  if (!form) return;
  e.preventDefault();
  const card = form.closest(".post");
  const input = form.querySelector("input");
  const text = input.value.trim();
  if (!text) return;

  const posts = loadPosts();
  const p = posts.find(item => item.id === card.dataset.id);
  if (!p) return;
  p.comments = p.comments || [];
  p.comments.push({ author: loadProfile().name, text });
  savePosts(posts);
  renderFeed();
  const updated = document.querySelector(`.post[data-id="${CSS.escape(p.id)}"] [data-comments]`);
  if (updated) updated.classList.add("open");
});

document.addEventListener("click", (e) => {
  const nav = e.target.closest("[data-tab]");
  if (nav) { activeTab = nav.dataset.tab; renderFeed(); }
});

document.getElementById("q").addEventListener("input", (e) => {
  queryText = e.target.value;
  if (OTHER_PAGES.includes(activeTab)) activeTab = "الكل"; // البحث في المنشورات فقط
  renderFeed();
});

// ---------- الصفحة الشخصية ----------

function renderProfilePage() {
  const { name, initial } = profileBadge(loadSavedProfile());
  const posts = loadPosts();
  const set = (id, value) => { document.getElementById(id).textContent = value; };
  set("idAvatar", initial ?? defaultProfile.name[0]);
  set("idName", name ?? defaultProfile.name);
  set("idBio", name ? loadProfile().bio : "أضف اسمك ونبذة عنك ليظهرا على منشوراتك");
  set("idStatus", ACCOUNT_STATUS[accountStatus]);
  document.getElementById("idStatus").dataset.status = accountStatus;
  set("idPosts", posts.length);
  set("idSaved", posts.filter(p => p.saved).length);
  set("idReports", moderation.reportCount());
  set("idBlocked", moderation.blocked().length);
  document.getElementById("profileLoginBtn").hidden = accountStatus !== "signedOut";
  renderModeration();
}

function closeEdit() {
  document.getElementById("profileEdit").hidden = true;
  document.getElementById("openEditBtn").focus();
}

document.getElementById("profileBtn").addEventListener("click", () => scrollTo({ top: 0 }));
document.getElementById("openEditBtn").addEventListener("click", () => {
  const { name } = profileBadge(loadSavedProfile());
  document.getElementById("inName").value = name ?? "";
  document.getElementById("inBio").value = name ? loadProfile().bio : "";
  document.getElementById("profileEdit").hidden = false;
  document.getElementById("inName").focus();
});
document.getElementById("cancelEditBtn").addEventListener("click", closeEdit);
document.getElementById("profileEdit").addEventListener("submit", (e) => {
  e.preventDefault();
  const name = document.getElementById("inName").value.trim();
  if (!name) { toast("اكتب اسمك أولاً"); return; }
  const bio = document.getElementById("inBio").value.trim() || defaultProfile.bio;
  saveProfile({ name, bio });
  renderFeed();
  closeEdit();
  toast("تم تحديث الملف الشخصي");
});

document.getElementById("exportBtn").addEventListener("click", () => {
  const blob = new Blob([JSON.stringify({ profile: loadProfile(), posts: loadPosts() }, null, 2)], { type: "application/json" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = "virmix-backup.json";
  a.click();
  URL.revokeObjectURL(a.href);
  toast("تم تصدير النسخة الاحتياطية");
});

const importFile = document.getElementById("importFile");
document.getElementById("importBtn").addEventListener("click", () => importFile.click());
importFile.addEventListener("change", async () => {
  const file = importFile.files?.[0];
  if (!file) return;
  try {
    const data = JSON.parse(await file.text());
    // تحقّق من الملف كاملاً قبل حفظ أي شيء
    const { hasPosts, hasProfile, error } = checkBackup(data);
    if (error === "no-data") throw new Error("no data");
    if (error === "no-name") {
      toast("لم يتم الاستيراد: اسم الملف الشخصي مفقود");
      importFile.value = "";
      return;
    }
    if (hasPosts) savePosts(data.posts);
    if (hasProfile) saveProfile(data.profile);
    renderFeed();
    document.getElementById("profileEdit").hidden = true; // حقوله تعرض الاسم السابق للاستيراد
    toast("تم استيراد البيانات");
  } catch { toast("ملف غير صالح"); }
  importFile.value = "";
});

// ---------- الإبلاغ والحظر ----------

const reportDialog = document.getElementById("reportDialog");
let sendReport = null;
document.getElementById("reportReasons").innerHTML = Object.entries(REASONS).map(([value, label]) =>
  `<label class="check"><input type="radio" name="reason" value="${value}" required /> <span>${label}</span></label>`
).join("");

/** نافذة واحدة للمنشورات والرسائل. onSend يستلم { reason, block }. */
function openReport({ title, note, name, canBlock, onSend }) {
  sendReport = onSend;
  document.getElementById("reportForm").reset();
  document.getElementById("reportTitle").textContent = title;
  document.getElementById("reportNote").textContent = note;
  document.getElementById("blockName").textContent = name;
  document.getElementById("blockRow").hidden = !canBlock;
  reportDialog.returnValue = "";
  reportDialog.showModal();
}

reportDialog.addEventListener("close", () => {
  if (reportDialog.returnValue !== "send") return;
  sendReport({
    reason: new FormData(document.getElementById("reportForm")).get("reason"),
    block: document.getElementById("blockAuthor").checked
  });
});

// لا يحظر المستخدم اسمه، وإلا اختفت منشوراته
const canBlock = (post) => !isSameName(post.author, loadProfile().name);

function blockAuthor(post) {
  moderation.block(post.author);
  renderFeed();
  toast(`حُظر ${post.author}. التراجع من "حسابي"`);
}

function reportPost(post) {
  openReport({
    title: "الإبلاغ عن منشور",
    note: "المنشورات محفوظة على هذا الجهاز، فيُخفى المنشور ويُحفظ البلاغ هنا فقط ولا يصل إلى فريق VirMix.",
    name: post.author,
    canBlock: canBlock(post),
    onSend({ reason, block }) {
      moderation.report(post.id, reason);
      if (block) return blockAuthor(post);
      renderFeed();
      toast("أُخفي المنشور");
    }
  });
}

function renderModeration() {
  const blocked = moderation.blocked();
  const reports = moderation.reportCount();
  document.getElementById("moderationBlock").hidden = !blocked.length && !reports;
  document.getElementById("showReportedBtn").hidden = !reports;
  document.getElementById("blockedList").innerHTML = blocked.map(name =>
    `<li><bdi>${esc(name)}</bdi> <button class="btn sm ghost" data-unblock="${esc(name)}" type="button">إلغاء الحظر</button></li>`
  ).join("");
}

document.getElementById("blockedList").addEventListener("click", (e) => {
  const button = e.target.closest("[data-unblock]");
  if (!button) return;
  moderation.unblock(button.dataset.unblock);
  renderFeed();
});

document.getElementById("showReportedBtn").addEventListener("click", () => {
  moderation.clearReports();
  renderFeed();
});

const wipeDialog = document.getElementById("wipeDialog");
document.getElementById("clearDeviceBtn").addEventListener("click", () => {
  document.getElementById("wipeCount").textContent = `${loadPosts().length} منشور`;
  document.getElementById("wipeConfirm").checked = false;
  document.getElementById("wipeNow").disabled = true;
  wipeDialog.returnValue = "";
  wipeDialog.showModal();
});
document.getElementById("wipeConfirm").addEventListener("change", (e) => {
  document.getElementById("wipeNow").disabled = !e.target.checked;
});
document.getElementById("wipeExport").addEventListener("click", () => document.getElementById("exportBtn").click());
wipeDialog.addEventListener("close", () => {
  if (wipeDialog.returnValue !== "wipe") return;
  clearDeviceData(localStorage);
  location.replace("./");
});

// ---------- الاتصال والعمل دون إنترنت ----------

const showConnection = () => { document.getElementById("netBanner").hidden = navigator.onLine; };
addEventListener("online", showConnection);
addEventListener("offline", showConnection);
showConnection();

// في النسخة المبنية فقط، كي لا يحفظ ملفات التطوير
if (import.meta.env?.PROD && "serviceWorker" in navigator) {
  navigator.serviceWorker.register("./sw.js").catch(() => {});
}

// الزر يظهر بإضافة ?admin إلى العنوان. إخفاء بصري لا حماية، فلا يوضع في البطاقة ما هو سرّي
const adminPreviewBtn = document.getElementById("adminPreviewBtn");
adminPreviewBtn.hidden = !new URLSearchParams(location.search).has("admin");
adminPreviewBtn.addEventListener("click", () => {
  const card = document.getElementById("launchCard");
  card.hidden = !card.hidden;
  adminPreviewBtn.setAttribute("aria-expanded", String(!card.hidden));
});

document.getElementById("resetDemoBtn").addEventListener("click", () => {
  savePosts(seedPosts());
  activeTab = "الكل";
  renderFeed();
  toast("تمت إعادة التعيين");
});

renderFeed();

document.getElementById("mixcutLink").hidden = !readMixcutConfig(import.meta.env);

// تُستدعى فقط عند ضبط إعدادات Supabase. دونها يبقى الوضع المحلي كما هو.
function onSession({ signedIn, initial }) {
  document.getElementById("loginBtn").hidden = signedIn;
  accountStatus = signedIn ? "signedIn" : "signedOut";
  if (activeTab === "حسابي") renderProfilePage();
  // بوابة الدخول أول ما يراه الزائر، إلا إذا بدأ الكتابة قبل تحميلها
  if (initial && !signedIn && document.activeElement === document.body) {
    activeTab = "رسائل";
    renderFeed();
  }
}

// استيراد مستقل: تعطّل الرسائل لا يوقف باقي التطبيق
import("./inbox.js")
  .then(({ initInbox }) => initInbox({ toast, onSession, openReport }))
  .catch(() => {
    document.getElementById("inboxView").textContent = "تعذّر تحميل الرسائل.";
  });
