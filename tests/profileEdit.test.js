import { readFileSync } from "node:fs";
import { expect, it, vi } from "vitest";
import { ACCOUNT_TYPES, accountType, AUDIENCES, createTypeStore, DEFAULT_TYPE } from "../src/profileEdit.js";

const html = readFileSync("index.html", "utf8");
const card = html.slice(html.indexOf('<article class="card identity">'), html.indexOf("</article>", html.indexOf('<article class="card identity">')));
const form = card.slice(card.indexOf('<form class="profile-edit"'), card.indexOf("</form>"));
const memory = () => {
  const store = new Map();
  return { getItem: k => store.get(k) ?? null, setItem: (k, v) => void store.set(k, v) };
};

it("النموذج داخل بطاقة الملف نفسها، بترتيب الصورة المرجعية، ودون أزرار إزالة الصور", () => {
  expect(form).not.toBe("");
  const order = ["تعديل الملف الشخصي</h2>", "cancelEditBtn", "saveProfileBtn", 'id="inName"', 'id="typeBtn"', 'id="inBio"', "من يظهر له ملفك الشخصي؟", 'id="audienceBtn"'].map(mark => form.indexOf(mark));
  expect(order).not.toContain(-1);
  expect(order).toEqual([...order].sort((a, b) => a - b));
  expect(html).not.toContain("data-photo-remove");
  expect(card.match(/data-photo-pick="(cover|avatar)"/g)).toHaveLength(2);
  expect(readFileSync("src/profileCard.css", "utf8")).toContain(".identity:has(#profileEdit:not([hidden])) .identity-body>:not(.avatar-wrap,#profileEdit){display:none}");
});

it("أربع حالات ثابتة، وخصوصية واحدة هي المطبَّقة فعلاً، والنبذة بحد قاعدة البيانات", () => {
  expect(Object.values(ACCOUNT_TYPES).map(({ label }) => label)).toEqual(["تاجر", "منشئ محتوى", "علامة تجارية", "حساب شخصي"]);
  expect(Object.values(AUDIENCES).map(({ label }) => label)).toEqual(["الكل"]);
  expect([null, undefined, "admin", "constructor"].map(accountType)).toEqual(Array(4).fill(DEFAULT_TYPE));
  expect(form).toMatch(/id="inBio" maxlength="120"/);
  expect(readFileSync("supabase/migrations/20261225_profiles_and_direct_conversations.sql", "utf8")).toContain("char_length(bio) <= 120");
});

it("الحالة تُحفظ في الحساب، والفشل لا يُعدّ حفظاً، ولكل حساب حالته", async () => {
  const store = createTypeStore(memory());
  let metadata = {};
  const auth = {
    updateUser: vi.fn(async ({ data }) => { metadata = { ...metadata, ...data }; return { error: null }; }),
    getSession: async () => ({ data: { session: { user: { user_metadata: metadata } } } })
  };
  const me = { userId: "a", client: { auth } };
  expect(await store.load(me)).toBe("personal");
  await store.save(me, "brand");
  expect(auth.updateUser.mock.calls).toEqual([[{ data: { account_type: "brand" } }]]);
  expect([store.cached(me), await store.load(me), store.cached({ userId: "b" }), store.cached(null)]).toEqual(["brand", "brand", "personal", "personal"]);
  metadata = { account_type: "merchant" };
  expect(await store.load(me)).toBe("merchant");
  auth.updateUser.mockResolvedValueOnce({ error: new Error("x") });
  await expect(store.save(me, "creator")).rejects.toThrow("x");
  expect(store.cached(me)).toBe("merchant");
});
