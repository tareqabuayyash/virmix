import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import { cleanDetails, createAccountRemote, isUsername, latestBirthDate, normalizeUsername, usernameStatus } from "../src/lib/account.js";
import { dynamicText, HTML_EN } from "../src/lib/authText.js";
import { authMessage, createEmailAuth, readIdentifier } from "../src/lib/emailAuth.js";

const migration = readFileSync("supabase/migrations/20261230_usernames_and_details.sql", "utf8");
const ok = (data = {}) => vi.fn(async () => ({ data, error: null }));

it("اسم المستخدم: تنظيف وصيغة مطابقة لقيد القاعدة", () => {
  expect(normalizeUsername(" @Sara_1 ")).toBe("sara_1");
  expect(["sara", "a_1", "a".repeat(20)].every(isUsername)).toBe(true);
  expect(["", "ab", "1sara", "_sara", "sa ra", "سارة", "a".repeat(21), "sara-x"].some(isUsername)).toBe(false);
  expect(migration.match(/\^\[a-z\]\[a-z0-9_\]\{2,19\}\$/g)).toHaveLength(1);
});

it("قائمة الأسماء المحجوزة في مكان واحد، يستخدمه القيد ودالة الفحص", () => {
  expect(migration.match(/'undefined'/g)).toHaveLength(1);
  expect(migration.match(/private\.is_username_allowed\((username|candidate)\)/g)).toHaveLength(2);
});

it("الهجرة معاملة واحدة، تبدأ بفحص ما تعتمد عليه", () => {
  const code = migration.replace(/--.*$/gm, "").trim();
  expect(code).toMatch(/^begin;\s+do \$\$[\s\S]*?to_regprocedure\('private\.touch_profile\(\)'\)/);
  expect(code.endsWith("commit;")).toBe(true);
});

it("الهجرة لا تلمس profiles أو جداول الرسائل", () => {
  const code = migration.replace(/--.*$/gm, "");
  expect(code).not.toMatch(/public\.(profiles|messages|conversations|conversation_members)/);
});

it.each([
  [{ data: true }, "available"], [{ data: false }, "taken"],
  [{ error: { code: "PGRST202" } }, "unknown"], [{ data: null }, "unknown"]
])("usernameStatus: %j", async (result, expected) => {
  const client = { rpc: () => ({ abortSignal: async () => result }) };
  expect(await usernameStatus(client, "sara")).toBe(expected);
});

it("حجز الاسم: المحجوز والهجرة الناقصة يُميَّزان", async () => {
  const claim = (error) => createAccountRemote({ rpc: () => ({ abortSignal: async () => ({ error }) }) }, "u1").claimUsername("sara");
  await expect(claim({ code: "PT409", message: "username_taken" })).rejects.toMatchObject({ code: "username_taken" });
  await expect(claim({ code: "PGRST202", message: "x" })).rejects.toMatchObject({ code: "not_ready" });
  await expect(claim({ code: "503", message: "x" })).rejects.toMatchObject({ code: "network" });
});

it("التفاصيل الاختيارية: الفارغ null، ومن دون 13 سنة يُرفض", () => {
  const now = new Date("2026-12-26T12:00:00Z");
  expect(latestBirthDate(now)).toBe("2013-12-26");
  const empty = { birthDate: "", country: "", region: "  " };
  expect(cleanDetails(empty, now)).toEqual({ birth_date: null, country: null, region: null });
  expect(cleanDetails({ birthDate: "2013-12-26", country: "PS", region: " رام الله " }, now))
    .toEqual({ birth_date: "2013-12-26", country: "PS", region: "رام الله" });
  for (const birthDate of ["2013-12-27", "1899-12-31"]) {
    expect(() => cleanDetails({ ...empty, birthDate }, now)).toThrow("birth_date");
  }
});

it.each([
  [" a@b.co ", { email: "a@b.co" }], ["+970 59-123 4567", { phone: "+970591234567" }],
  ["00970591234567", { phone: "+970591234567" }], ["+٩٧٠٥٩١٢٣٤٥٦٧", { phone: "+970591234567" }]
])("readIdentifier: %j", (input, expected) => expect(readIdentifier(input)).toEqual(expected));

it("رقم بلا رمز دولة، أو نص ليس بريداً، يُرفض برسالته", () => {
  expect(() => readIdentifier("0591234567")).toThrow("invalid_phone");
  expect(() => readIdentifier("sara")).toThrow("invalid_email");
  expect(() => readIdentifier("")).toThrow("invalid_email");
});

it("الهاتف: التسجيل والرمز وإعادة الإرسال بنوع sms", async () => {
  let time = 0;
  const auth = { signUp: ok({ session: null }), verifyOtp: ok(), resend: ok(), signInWithPassword: ok() };
  const emailAuth = createEmailAuth(auth, () => time);
  await emailAuth.signUp("+970591234567", "mock pass", "mock pass", { full_name: "سارة" });
  expect(auth.signUp).toHaveBeenCalledWith({
    phone: "+970591234567", password: "mock pass", options: { data: { full_name: "سارة", password_set: true } }
  });
  // الصيغة المختلفة للرقم نفسه لا تتجاوز الانتظار
  expect(emailAuth.secondsUntilResend("00970 591234567")).toBe(60);
  await emailAuth.verifyCode("+970591234567", "123456", "signup");
  expect(auth.verifyOtp).toHaveBeenCalledWith({ phone: "+970591234567", token: "123456", type: "sms" });
  time = 60_000;
  await emailAuth.resendConfirmation("+970591234567");
  expect(auth.resend).toHaveBeenCalledWith({ type: "sms", phone: "+970591234567" });
});

it("بعد التأكيد تُعتمد كلمة سر من أكّد الرمز، والمطابقة ليست خطأ", async () => {
  const updateUser = vi.fn()
    .mockResolvedValueOnce({ data: null, error: { code: "same_password" } })
    .mockResolvedValueOnce({ data: {}, error: null });
  await createEmailAuth({ updateUser }).confirmSignup({ password: "mock pass", profile: { username: "sara" } });
  const data = { username: "sara", password_set: true };
  expect(updateUser.mock.calls).toEqual([[{ password: "mock pass", data }], [{ data }]]);
});

describe("لغة شاشات الدخول", () => {
  const html = readFileSync("index.html", "utf8");
  const start = html.indexOf('id="authScreen"');
  const screen = html.slice(start, html.indexOf("</dialog>", start));

  it("لكل نص في الشاشة ترجمة، ولا ترجمة زائدة", () => {
    const keys = new Set([...screen.matchAll(/data-i18n="(\w+)"/g)].map(([, key]) => key));
    expect([...keys].sort()).toEqual(Object.keys(HTML_EN).sort());
  });

  it("لا يبقى نص عربي في الشاشة دون ترجمة، عدا المبدّل وأزرار الإظهار", () => {
    const rest = screen.replace(/<([a-z0-9]+)[^>]*data-i18n="[^"]*"[^>]*>[^<]*<\/\1>/g, "")
      .replace(/<(button|label)[^>]*(data-reveal|data-language|data-identifier-label)[^>]*>[^<]*<\/\1>/g, "")
      .replace(/aria-label="[^"]*"/g, "");
    expect(rest).not.toMatch(/[\u0600-\u06FF]/);
  });

  it("الرسائل المتغيرة وأخطاء الدخول باللغتين", () => {
    expect(dynamicText("ar", "resendIn", { n: 5 })).toBe("إعادة الإرسال (5)");
    expect(dynamicText("en", "resendIn", { n: 5 })).toBe("Resend (5)");
    for (const code of ["invalid_email", "missing_consent", "username_taken", "code_mismatch", "invalid_credentials", "x"]) {
      expect(authMessage({ code }, "en")).not.toMatch(/[\u0600-\u06FF]/);
      expect(authMessage({ code })).toMatch(/[\u0600-\u06FF]/);
    }
  });
});
