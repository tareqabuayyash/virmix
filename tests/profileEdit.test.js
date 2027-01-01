import { readFileSync } from "node:fs";
import { expect, it, vi } from "vitest";
import { ACCOUNT_TYPES, AUDIENCES, createTypeStore, TYPE_NOTES } from "../src/profileEdit.js";

const html = readFileSync("index.html", "utf8");
const card = html.slice(html.indexOf('<article class="card identity">'), html.indexOf("</article>", html.indexOf('<article class="card identity">')));
const form = card.slice(card.indexOf('<form class="profile-edit"'), card.indexOf("</form>"));

it("النموذج داخل بطاقة الملف نفسها، بترتيب الصورة المرجعية، ودون أزرار إزالة الصور", () => {
  expect(form).not.toBe("");
  const order = ["تعديل الملف الشخصي</h2>", "cancelEditBtn", "saveProfileBtn", 'id="inName"', 'id="typeBtn"', 'id="inBio"', "من يظهر له ملفك الشخصي؟", 'id="audienceBtn"'].map(mark => form.indexOf(mark));
  expect(order).not.toContain(-1);
  expect(order).toEqual([...order].sort((a, b) => a - b));
  expect(html).not.toContain("data-photo-remove");
  expect(card.match(/data-photo-pick="(cover|avatar)"/g)).toHaveLength(2);
  expect(readFileSync("src/profileCard.css", "utf8")).toContain(".identity:has(#profileEdit:not([hidden])) .identity-body>:not(.avatar-wrap,#profileEdit){display:none}");
});

it("أربعة أنواع ثابتة، وخصوصية واحدة هي المطبَّقة فعلاً، والنبذة بحد قاعدة البيانات", () => {
  expect(Object.values(ACCOUNT_TYPES).map(({ label }) => label)).toEqual(["تاجر", "منشئ محتوى", "علامة تجارية", "حساب شخصي"]);
  const migration = readFileSync("supabase/migrations/20270124_account_types_relations.sql", "utf8");
  const allowed = /account_type in \(([^)]+)\)/.exec(migration)[1].match(/\w+/g);
  expect(Object.keys(ACCOUNT_TYPES).sort()).toEqual(allowed.sort());
  expect(Object.values(AUDIENCES).map(({ label }) => label)).toEqual(["الكل"]);
  expect(form).toMatch(/id="inBio" maxlength="120"/);
  expect(TYPE_NOTES.locked).toBe("لا يمكن تغيير نوع الحساب بعد اختياره");
});

it("نوع الحساب: يُقرأ من الخادم، ويُقفل بعد الاختيار، ولكل حساب نوعه", async () => {
  const store = createTypeStore();
  const account = (userId, accountType) => ({ userId, remote: { accountType: vi.fn(accountType), setAccountType: vi.fn(async (type) => type) } });
  const me = account("a", async () => null);
  expect(await store.load(me)).toEqual({ status: "choose", type: null });
  await store.save(me, "brand");
  expect([await store.load(me), await store.load(me)]).toEqual(Array(2).fill({ status: "locked", type: "brand" }));
  // المثبّت لا يُسأل عنه ثانية
  expect(me.remote.accountType).toHaveBeenCalledOnce();
  expect(await store.load(account("b", async () => "merchant"))).toEqual({ status: "locked", type: "merchant" });
  for (const [code, status] of [["42703", "unavailable"], ["x", "failed"]]) {
    expect(await store.load(account("c", async () => { throw Object.assign(new Error(), { code }); }))).toEqual({ status, type: null });
  }
  expect((await store.load(null)).status).toBe("unavailable");
  const late = account("d", async () => null);
  late.remote.setAccountType.mockRejectedValueOnce(new Error("account_type_locked"));
  await expect(store.save(late, "creator")).rejects.toThrow("account_type_locked");
  expect((await store.load(late)).status).toBe("choose");
});
