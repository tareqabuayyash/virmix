// لوحات من أسفل الشاشة: المشاركة، و"المزيد" (إبلاغ وحظر)، والتعليقات. واحدة لكل المقاطع، تُملأ عند الفتح.

/**
 * comments: { list(id), add(id, text) } أو null. onShare وonReport وonBlock تستلم المقطع.
 * النافذة الأصلية تتولى حبس التركيز وEscape وإعادة التركيز إلى الزر.
 */
export function setupSheets({ $, comments, onShare, onReport, onBlock }) {
  const share = $("shareDialog");
  const more = $("moreDialog");
  const sheet = $("commentsDialog");
  let target = null;
  let onAdded = () => {};

  function paint() {
    const list = comments.list(target.id);
    $("commentList").replaceChildren(...list.map(({ author, text }) => {
      const row = document.createElement("li");
      const name = document.createElement("strong");
      name.textContent = author;
      const body = document.createElement("span");
      body.dir = "auto";
      body.textContent = text;
      row.append(name, body);
      return row;
    }));
    $("commentEmpty").hidden = list.length > 0;
  }

  $("shareNow").addEventListener("click", () => {
    share.close();
    onShare(target);
  });
  $("shareMore").addEventListener("click", () => {
    share.close();
    more.showModal();
  });
  for (const [button, action] of [["moreReport", onReport], ["moreBlock", onBlock]]) {
    $(button).addEventListener("click", () => {
      more.close();
      action(target);
    });
  }
  $("commentForm").addEventListener("submit", (event) => {
    event.preventDefault();
    $("commentError").textContent = "";
    try {
      comments.add(target.id, $("commentInput").value);
    } catch {
      $("commentError").textContent = "لم يُحفظ التعليق: مساحة المتصفح ممتلئة";
      return;
    }
    $("commentForm").reset();
    paint();
    $("commentList").lastElementChild?.scrollIntoView({ block: "nearest" });
    onAdded();
  });
  for (const [dialog, button] of [[share, "closeShare"], [more, "closeMore"], [sheet, "closeComments"]]) {
    $(button).addEventListener("click", () => dialog.close());
    // الضغط خارج اللوحة يصل إلى النافذة نفسها لا إلى محتواها
    dialog.addEventListener("click", (event) => { if (event.target === dialog) dialog.close(); });
  }

  return {
    share(item) {
      target = item;
      share.showModal();
    },
    more(item) {
      target = item;
      more.showModal();
    },
    /** added: بعد كل تعليق جديد، لتحديث العدد. */
    comments(item, added) {
      target = item;
      onAdded = added;
      $("commentError").textContent = "";
      paint();
      sheet.showModal();
    }
  };
}
