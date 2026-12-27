import { REASONS } from "../lib/moderation.js";

/** نافذتا الإبلاغ والحظر. الإخفاء الدائم تفرضه قاعدة البيانات، وonHidden وonBlocked يحدّثان الصفحة المفتوحة. */
export function setupModeration({ $, api, toast, messageOf, onHidden, onBlocked }) {
  const reportDialog = $("reportDialog");
  const blockDialog = $("blockDialog");
  let target = null;
  /** وصل البلاغ وفشل الحظر بعده: المقطع يُخفى ولو أُغلقت النافذة. */
  let reported = false;
  let busy = false;

  $("reasons").innerHTML = Object.entries(REASONS).map(([value, label]) =>
    `<label class="mixcut-check"><input type="radio" name="reason" value="${value}" required /> <span>${label}</span></label>`
  ).join("");

  async function open(dialog, item) {
    if (!await api.isSignedIn()) return toast(messageOf("not_authenticated"));
    target = item;
    reported = false;
    $("reportForm").reset();
    $("reportError").textContent = $("blockError").textContent = "";
    dialog.showModal();
  }

  /** يمنع الضغط المكرر والإغلاق أثناء الطلب، ويعرض الخطأ داخل النافذة. */
  async function run(dialog, button, error, action) {
    if (busy) return;
    const label = button.textContent;
    const buttons = dialog.querySelectorAll("button");
    busy = true;
    for (const each of buttons) each.disabled = true;
    button.setAttribute("aria-busy", "true");
    button.textContent = "لحظة…";
    error.textContent = "";
    try {
      await action();
    } catch (failure) {
      error.textContent = reported ? `وصل بلاغك، لكن تعذّر الحظر. ${messageOf(failure)}` : messageOf(failure);
    } finally {
      busy = false;
      for (const each of buttons) each.disabled = false;
      button.removeAttribute("aria-busy");
      button.textContent = label;
    }
  }

  $("reportForm").addEventListener("submit", (event) => {
    event.preventDefault();
    const item = target;
    const data = new FormData($("reportForm"));
    run(reportDialog, $("sendReport"), $("reportError"), async () => {
      // إعادة المحاولة بعد فشل الحظر لا تكرر البلاغ: قاعدة البيانات تتجاهل المكرر
      await api.report(item.id, data.get("reason"));
      reported = true;
      if (data.has("block")) {
        await api.block(item.id);
        reported = false;
        reportDialog.close();
        onBlocked();
        toast("وصل بلاغك، وحُظر صاحب المقطع");
        return;
      }
      reportDialog.close();
      toast("وصل بلاغك إلى فريق VirMix، ولن يظهر لك هذا المقطع");
    });
  });

  $("confirmBlock").addEventListener("click", () => {
    const item = target;
    run(blockDialog, $("confirmBlock"), $("blockError"), async () => {
      await api.block(item.id);
      blockDialog.close();
      onBlocked();
      toast("حُظر صاحب المقطع واختفت مقاطعه");
    });
  });

  $("cancelReport").addEventListener("click", () => reportDialog.close());
  $("cancelBlock").addEventListener("click", () => blockDialog.close());
  for (const dialog of [reportDialog, blockDialog]) {
    dialog.addEventListener("cancel", (event) => { if (busy) event.preventDefault(); });
  }
  reportDialog.addEventListener("close", () => { if (reported) onHidden(target.id); });

  return {
    report: (item) => open(reportDialog, item),
    block: (item) => open(blockDialog, item)
  };
}
