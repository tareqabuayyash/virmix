import { cleanDetails, isUsername, latestBirthDate, normalizeUsername } from "./lib/account.js";
import { prepareAvatar, uploadAvatar } from "./lib/avatar.js";
import { paintAvatar, profileMessage } from "./onboarding.js";

const dismissKey = (userId) => `virmix_later_v1:${userId}`;
// العربية أولاً، ثم بقية رموز ISO 3166-1. الأسماء من المتصفح
const ARAB = "PS JO SA EG IQ SY LB AE KW QA BH OM YE LY TN DZ MA MR SD SO DJ KM".split(" ");
const OTHERS = ("AD AF AG AI AL AM AO AQ AR AS AT AU AW AX AZ BA BB BD BE BF BG BI BJ BL BM BN BO BQ BR BS BT BV BW BY BZ CA CC CD CF CG CH CI CK CL CM CN CO CR CU CV CW CX CY CZ DE DK DM DO EC EE EH ER ES ET FI FJ FK FM FO FR GA GB GD GE GF GG GH GI GL GM GN GP GQ GR GS GT GU GW GY HK HM HN HR HT HU ID IE IL IM IN IO IR IS IT JE JM JP KE KG KH KI KN KP KR KY KZ LA LC LI LK LR LS LT LU LV MC MD ME MF MG MH MK ML MM MN MO MP MQ MS MT MU MV MW MX MY MZ NA NC NE NF NG NI NL NO NP NR NU NZ PA PE PF PG PH PK PL PM PN PR PT PW PY RE RO RS RU RW SB SC SE SG SH SI SJ SK SL SM SN SR SS ST SV SX SZ TC TD TF TG TH TJ TK TL TM TO TR TT TV TW TZ UA UG UM US UY UZ VA VC VE VG VI VN VU WF WS YT ZA ZM ZW").split(" ");

const ERRORS = {
  invalid_username: "اسم المستخدم من 3 إلى 20 حرفاً إنجليزياً أو رقماً أو _، ويبدأ بحرف",
  username_taken: "اسم المستخدم غير متاح. جرّب غيره",
  username_already_set: "لحسابك اسم مستخدم بالفعل. حدّث الصفحة لعرضه",
  birth_date: "تحقق من تاريخ الميلاد. VirMix لمن بلغ 13 سنة فأكثر",
  not_ready: "هذه التفاصيل غير متاحة حالياً. حاول لاحقاً",
  load: "تعذّر تحميل تفاصيلك الحالية. أغلق النافذة ثم افتحها مجدداً"
};

const codeError = (code) => Object.assign(new Error(code), { code });

/**
 * الشاشة الاختيارية بعد الدخول، وبطاقتها أعلى الخلاصة.
 * getProfile يعيد { name, bio, avatarUrl }. saveBio يحفظ النبذة ويزامنها.
 */
export function initProfileLater({ getProfile, saveBio, onSaved, toast }) {
  const $ = (id) => document.getElementById(id);
  const dialog = $("laterDialog");
  const save = $("laterSave");
  let account = null;
  /** ready: حُمّلت التفاصيل. missing: الهجرة غير مطبّقة. null: لم تُحمَّل، فلا يُحفظ فوقها فراغ. */
  let details = null;
  let avatarBlob = null;
  let preview = null;

  const names = new Intl.DisplayNames(["ar"], { type: "region" });
  const others = OTHERS.map(code => [code, names.of(code)]).sort((a, b) => a[1].localeCompare(b[1], "ar"));
  $("laterCountry").append(new Option("غير محدد", ""), ...ARAB.map(code => new Option(names.of(code), code)),
    ...others.map(([code, name]) => new Option(name, code)));

  const showError = (error) => {
    $("laterError").textContent = error ? ERRORS[error.code] ?? profileMessage(error) : "";
  };
  const paint = () => {
    const { name, avatarUrl } = getProfile();
    paintAvatar($("laterAvatar"), preview ?? avatarUrl, ([...name][0] ?? "م").toUpperCase());
  };

  function setPhoto(blob) {
    if (preview) URL.revokeObjectURL(preview);
    avatarBlob = blob;
    preview = blob && URL.createObjectURL(blob);
    paint();
  }

  async function open() {
    const current = account;
    if (!current) return;
    $("laterForm").reset();
    showError(null);
    setPhoto(null);
    details = null;
    $("laterBio").value = getProfile().bio;
    $("laterBirth").max = latestBirthDate();
    $("laterUsernameRow").hidden = Boolean(current.username);
    $("laterDetails").hidden = false;
    save.disabled = true;
    dialog.showModal();
    try {
      const row = await current.extra.details();
      if (current !== account) return;
      $("laterBirth").value = row?.birth_date ?? "";
      $("laterCountry").value = row?.country ?? "";
      $("laterRegion").value = row?.region ?? "";
      details = "ready";
    } catch (error) {
      if (current !== account) return;
      // دون الهجرة تبقى الصورة والنبذة متاحتين
      if (error.code === "not_ready") {
        details = "missing";
        $("laterDetails").hidden = $("laterUsernameRow").hidden = true;
      } else showError(codeError("load"));
    }
    save.disabled = !details;
  }

  document.addEventListener("click", (e) => { if (e.target.closest("[data-later-open]")) open(); });
  $("laterCancel").addEventListener("click", () => dialog.close());
  $("laterDismiss").addEventListener("click", () => {
    localStorage.setItem(dismissKey(account.userId), "1");
    render();
  });

  $("laterPhoto").addEventListener("change", async (e) => {
    showError(null);
    try {
      setPhoto(e.target.files[0] ? await prepareAvatar(e.target.files[0]) : null);
    } catch (error) {
      e.target.value = "";
      setPhoto(null);
      showError(error);
    }
  });

  $("laterForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    const current = account;
    if (save.disabled || !current) return;
    save.disabled = true;
    save.setAttribute("aria-busy", "true");
    save.textContent = "جارٍ الحفظ…";
    showError(null);
    try {
      // كل خطوة آمنة التكرار، فإعادة المحاولة بعد فشل جزئي تكمل الباقي
      const values = details === "ready" && cleanDetails({
        birthDate: $("laterBirth").value, country: $("laterCountry").value, region: $("laterRegion").value
      });
      if ($("laterBirth").validity.badInput) throw codeError("birth_date");
      const name = normalizeUsername($("laterUsername").value);
      if (details === "ready" && !current.username && name) {
        if (!isUsername(name)) throw codeError("invalid_username");
        current.username = await current.extra.claimUsername(name);
        current.usernameTaken = false;
      }
      if (values) await current.extra.saveDetails(values);
      if (avatarBlob) {
        await current.remote.setAvatar(await uploadAvatar(current.client, current.userId, avatarBlob));
        avatarBlob = null;
      }
      if (current !== account) return;
      await saveBio($("laterBio").value);
      if (current !== account) return;
      localStorage.setItem(dismissKey(current.userId), "1");
      dialog.close();
      render();
      onSaved();
      toast("حُفظت تفاصيلك");
    } catch (error) {
      console.error("profile details:", error.code ?? error.message);
      showError(error);
    } finally {
      save.disabled = false;
      save.removeAttribute("aria-busy");
      save.textContent = "حفظ";
    }
  });

  function render() {
    $("laterCard").hidden = !account || Boolean(localStorage.getItem(dismissKey(account.userId)));
    $("laterCardText").textContent = account?.usernameTaken
      ? `حُجز اسم المستخدم @${account.wantedUsername} قبل تأكيد حسابك. اختر اسماً آخر.`
      : "أضف صورة ونبذة وتفاصيل أخرى متى شئت. كلها اختيارية.";
    for (const button of document.querySelectorAll("#accountMenu [data-later-open]")) button.hidden = !account;
    $("idUsername").hidden = !account?.username;
    $("idUsername").textContent = account?.username ? `@${account.username}` : "";
  }

  return {
    render,
    setAccount(next) {
      account = next;
      dialog.close();
      setPhoto(null);
      render();
    }
  };
}
