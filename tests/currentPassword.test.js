import { expect, it, vi } from "vitest";
import { authMessage, createEmailAuth, needsCurrentPassword } from "../src/lib/emailAuth.js";

const NOW = Date.UTC(2027, 0, 1);
const MINUTE = 60 * 1000;
const session = (method, age = 0, metadata = {}) => ({
  user: { email: "mock@example.com", user_metadata: metadata },
  access_token: `h.${Buffer.from(JSON.stringify({ amr: [{ method, timestamp: (NOW - age) / 1000 }] })).toString("base64url")}.s`
});
const SET = { password_set: true };

function setup(current, replies = {}) {
  const calls = [];
  const reply = (name) => vi.fn(async (body) => {
    calls.push([name, body]);
    return { data: {}, error: replies[name] ?? null };
  });
  const auth = { getSession: async () => ({ data: { session: current } }), signInWithPassword: reply("signIn"), updateUser: reply("update") };
  return { calls, ...createEmailAuth(auth, () => NOW) };
}

it("الحالية تُطلب ممن له كلمة سر، إلا من دخل برمز خلال ساعة", () => {
  const asks = (...args) => needsCurrentPassword(session(...args), NOW);
  expect(asks("password", 90 * 24 * 60 * MINUTE)).toBe(true);
  for (const method of ["otp", "magiclink", "recovery"]) {
    expect(asks(method, 59 * MINUTE, SET), method).toBe(false);
    // Supabase يعفي هذه الجلسة ما دامت مفتوحة. الواجهة لا تعفيها
    expect(asks(method, 61 * MINUTE, SET), method).toBe(true);
  }
  // حساب الرمز وحده لا كلمة له، وكذلك من دخل بمزوّد خارجي
  expect([asks("otp", 90 * MINUTE), asks("oauth", 90 * MINUTE)]).toEqual([false, false]);
  expect(needsCurrentPassword({ user: {}, access_token: "تالف" }, NOW)).toBe(false);
});

it("الخادم يتحقق من الحالية بدخول جديد قبل إرسال الجديدة، وتُرسل معها", async () => {
  const { calls, replacePassword } = setup(session("password"));
  await replacePassword("old mock", "new mock pass");
  expect(calls).toEqual([
    ["signIn", { email: "mock@example.com", password: "old mock" }],
    ["update", { password: "new mock pass", current_password: "old mock", data: SET }]
  ]);
});

it("حالية خاطئة أو ناقصة أو مطابقة للجديدة: لا يصل طلب تغيير", async () => {
  const wrong = setup(session("password"), { signIn: { code: "invalid_credentials" } });
  await expect(wrong.replacePassword("bad mock", "new mock pass")).rejects.toMatchObject({ code: "current_password_invalid" });
  const limited = setup(session("password"), { signIn: { code: "over_request_rate_limit" } });
  await expect(limited.replacePassword("bad mock", "new mock pass")).rejects.toMatchObject({ code: "over_request_rate_limit" });
  const same = setup(session("password"));
  await expect(same.replacePassword("", "new mock pass")).rejects.toMatchObject({ code: "current_password_required" });
  await expect(same.replacePassword("same mock pass", "same mock pass")).rejects.toMatchObject({ code: "same_password" });
  await expect(same.replacePassword("old mock", "short")).rejects.toMatchObject({ code: "short_password" });
  expect([...wrong.calls, ...limited.calls, ...same.calls].filter(([name]) => name === "update")).toEqual([]);
  expect(same.calls).toEqual([]);
  expect(authMessage({ code: "current_password_invalid" })).toBe("كلمة السر الحالية غير صحيحة");
});

it("من نسيها ودخل برمز، ومن لا كلمة له، يعيّنان كلمة دون الحالية", async () => {
  for (const current of [session("otp", MINUTE, SET), session("otp", 90 * MINUTE)]) {
    const { calls, replacePassword, asksCurrentPassword } = setup(current);
    expect(await asksCurrentPassword()).toBe(false);
    await replacePassword("", "new mock pass");
    expect(calls).toEqual([["update", { password: "new mock pass", data: SET }]]);
  }
});
