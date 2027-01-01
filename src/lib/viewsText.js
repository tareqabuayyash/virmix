const VIEW_WORDS = { few: "مشاهدات", many: "مشاهدة", other: "مشاهدة" };
/** "12 مشاهدة" أو "1.2 ألف مشاهدة". عدد غائب أو تالف: نص فارغ، لا صفر مختلق. */
export function viewsText(count) {
  if (!Number.isInteger(count) || count < 0) return "";
  if (count < 3) return ["لا مشاهدات بعد", "مشاهدة واحدة", "مشاهدتان"][count];
  const number = count.toLocaleString("ar", { notation: "compact" });
  return `${number} ${count < 1000 ? VIEW_WORDS[new Intl.PluralRules("ar").select(count)] : "مشاهدة"}`;
}
