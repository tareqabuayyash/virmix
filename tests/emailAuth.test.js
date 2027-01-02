import { expect, it, vi } from "vitest";
import { authMessage, checkNewPassword, createEmailAuth, hasPassword, linkError, normalizeCode } from "../src/lib/emailAuth.js";

it.each([
  ["123456", "123456"], [" ١٢٣ ٤٥٦ ", "123456"], ["۱۲۳-۴۵۶", "123456"], ["12345678", "12345678"],
  ["12345", null], ["12a456", null], ["", null]
])("normalizeCode: %j", (input, expected) => {
  expect(normalizeCode(input)).toBe(expected);
});

it("استعادة الدخول برمز لا تنشئ حساباً جديداً", async () => {
  const auth = {
    signInWithOtp: vi.fn(async () => ({ error: null })),
    verifyOtp: vi.fn(async () => ({ error: null }))
  };
  const { sendCode, verifyCode } = createEmailAuth(auth);
  await sendCode(" mock@example.com ");
  await verifyCode("mock@example.com", "١٢٣٤٥٦");
  expect(auth.signInWithOtp).toHaveBeenCalledWith({ email: "mock@example.com", options: { shouldCreateUser: false } });
  expect(auth.verifyOtp).toHaveBeenCalledWith({ email: "mock@example.com", token: "123456", type: "email" });
});

it("المدخلات الخاطئة لا تصل إلى الخادم، وأخطاؤه تظهر بالعربية", async () => {
  const auth = {
    signInWithOtp: vi.fn(),
    verifyOtp: vi.fn(async () => ({ error: { code: "over_request_rate_limit" } }))
  };
  const { sendCode, verifyCode } = createEmailAuth(auth);
  await expect(sendCode("not-an-email")).rejects.toMatchObject({ code: "invalid_email" });
  await expect(verifyCode("mock@example.com", "12")).rejects.toMatchObject({ code: "invalid_code" });
  expect(auth.signInWithOtp).not.toHaveBeenCalled();
  expect(auth.verifyOtp).not.toHaveBeenCalled();

  const error = await verifyCode("mock@example.com", "123456").catch(e => e);
  expect(authMessage(error)).toBe("محاولات كثيرة، انتظر قليلاً ثم حاول مجدداً");
  expect(auth.verifyOtp).toHaveBeenCalledTimes(1);
  expect(authMessage(new TypeError("Failed to fetch"))).toBe("تعذّر الاتصال، حاول مرة أخرى");
});

it("رمز تأكيد الحساب الجديد يُقبل بنوع signup", async () => {
  const verifyOtp = vi.fn(async ({ type }) => ({ error: type === "signup" ? null : { code: "otp_expired" } }));
  await createEmailAuth({ verifyOtp }).verifyCode("mock@example.com", "123456", "signup");
  expect(verifyOtp.mock.calls.map(([args]) => args.type)).toEqual(["email", "signup"]);
});

it("يميّز الرمز غير المطابق من المنتهي بحسب وقت الإرسال", async () => {
  let time = 0;
  const { sendCode, verifyCode } = createEmailAuth({
    signInWithOtp: async () => ({ error: null }),
    verifyOtp: async () => ({ error: { code: "otp_expired" } })
  }, () => time);
  await sendCode("mock@example.com");
  time = 5 * 60 * 1000;
  await expect(verifyCode("mock@example.com", "123456")).rejects.toMatchObject({ code: "code_mismatch" });
  time = 61 * 60 * 1000;
  await expect(verifyCode("mock@example.com", "123456")).rejects.toMatchObject({ code: "code_expired" });
  await sendCode("mock@example.com");
  await expect(verifyCode("mock@example.com", "123456")).rejects.toMatchObject({ code: "code_mismatch" });
});

it.each([
  ["", null],
  ["#access_token=mock&type=magiclink", null],
  ["#error=access_denied&error_code=otp_expired&error_description=x", "link_expired"],
  ["#error=server_error", "link_invalid"]
])("linkError: %j", (hash, expected) => {
  expect(linkError(hash)?.code ?? null).toBe(expected);
});

it("إنشاء الحساب: جلسة فورية أو انتظار التأكيد", async () => {
  const signUp = vi.fn()
    .mockResolvedValueOnce({ data: { session: null }, error: null })
    .mockResolvedValueOnce({ data: { session: {} }, error: null });
  const auth = createEmailAuth({ signUp });
  expect(await auth.signUp(" mock@example.com ", " mock pass ", " mock pass ")).toBe(false);
  expect(await auth.signUp("other@example.com", "mock pass", "mock pass")).toBe(true);
  // المسافات جزء من كلمة السر، ولا تُحذف
  expect(signUp).toHaveBeenNthCalledWith(1, {
    email: "mock@example.com", password: " mock pass ", options: { data: { password_set: true } }
  });
});

it("كلمة السر الجديدة تُفحص قبل الإرسال، والقديمة لا يُفحص طولها عند الدخول", async () => {
  const auth = {
    signUp: vi.fn(), updateUser: vi.fn(async () => ({ data: {}, error: null })),
    signInWithPassword: vi.fn(async () => ({ data: {}, error: null }))
  };
  const { signUp, signIn, changePassword } = createEmailAuth(auth);
  await expect(signUp("mock@example.com", "short", "short")).rejects.toMatchObject({ code: "short_password" });
  await expect(changePassword("ب".repeat(40))).rejects.toMatchObject({ code: "long_password" });
  await expect(signIn("mock@example.com", "")).rejects.toMatchObject({ code: "missing_password" });
  expect(auth.signUp).not.toHaveBeenCalled();
  expect(auth.updateUser).not.toHaveBeenCalled();
  await signIn("mock@example.com", "old");
  await changePassword("كلمة سر وهمية");
  expect(auth.updateUser).toHaveBeenCalledWith({ password: "كلمة سر وهمية", data: { password_set: true } });
  expect(["1234567", "12345678", "😀".repeat(8)].map(checkNewPassword)).toEqual(["short_password", null, null]);
});

it("خطأ الدخول لا يكشف هل الحساب مسجّل", () => {
  expect(authMessage({ code: "invalid_credentials" })).toBe("بيانات الدخول أو كلمة السر غير صحيحة");
});

it("رمز الاستعادة لا يجرّب نوع signup، فلا يستهلك محاولتين", async () => {
  const verifyOtp = vi.fn(async () => ({ error: { code: "otp_expired" } }));
  await expect(createEmailAuth({ verifyOtp }).verifyCode("mock@example.com", "123456", "recover"))
    .rejects.toMatchObject({ code: "code_mismatch" });
  expect(verifyOtp).toHaveBeenCalledTimes(1);
});

it("لا يُرسل البريد نفسه مرتين خلال دقيقة، ولو من نموذج آخر أو بحالة أحرف مختلفة", async () => {
  let time = 0;
  const ok = async () => ({ data: { session: null }, error: null });
  const auth = { signInWithOtp: vi.fn(ok), resend: vi.fn(ok), signUp: vi.fn(ok) };
  const { signUp, sendCode, resendConfirmation, secondsUntilResend } = createEmailAuth(auth, () => time);

  await signUp("mock@example.com", "mock pass", "mock pass");
  expect(await resendConfirmation("Mock@Example.com ")).toBe(false);
  time = 20_000;
  expect(secondsUntilResend("mock@example.com")).toBe(40);
  expect(await sendCode("other@example.com")).toBe(true);
  expect(secondsUntilResend("mock@example.com")).toBe(40);
  time = 60_000;
  expect(await resendConfirmation("mock@example.com")).toBe(true);
  expect(auth.resend).toHaveBeenCalledTimes(1);
});

it("رفض الخادم للتكرار يضبط العدّاد على مدته، وتعطّل خادم البريد يظهر بوضوح", async () => {
  let time = 0;
  const signInWithOtp = vi.fn()
    .mockResolvedValueOnce({ error: { code: "over_email_send_rate_limit", status: 429, message: "you can only request this after 43 seconds." } })
    .mockResolvedValueOnce({ error: { code: "unexpected_failure", status: 500, message: "Error sending magic link email" } });
  const { sendCode, secondsUntilResend } = createEmailAuth({ signInWithOtp }, () => time);
  await expect(sendCode("mock@example.com")).rejects.toMatchObject({ code: "over_email_send_rate_limit" });
  expect(secondsUntilResend("mock@example.com")).toBe(43);
  time = 43_000;
  await expect(sendCode("mock@example.com")).rejects.toMatchObject({ code: "send_failed" });
  // لم تُرسل رسالة، فلا انتظار
  expect(secondsUntilResend("mock@example.com")).toBe(0);
});

it("فشل الخادم أو الشبكة أو حد المشروع: لا عدّاد ولا رسالة وهمية، والإعادة ترسل طلباً فوراً", async () => {
  const cases = [
    [{ status: 500, message: "Error sending confirmation email" }, "send_failed"],
    [{ status: 500, message: "Database error saving new user" }, "server_failed"],
    [{ status: 504, message: "HTTP 504" }, "server_failed"],
    [{ status: 0, message: "Failed to fetch" }, undefined],
    [{ status: 429, code: "over_email_send_rate_limit", message: "email rate limit exceeded" }, "send_limit"]
  ];
  for (const [error, code] of cases) {
    const request = vi.fn(async () => ({ data: {}, error: Object.assign(new Error(error.message), error) }));
    const auth = createEmailAuth({ signUp: request, resend: request, signInWithOtp: request }, () => 0);
    for (const send of [() => auth.signUp("mock@example.com", "mock pass", "mock pass"), () => auth.resendConfirmation("mock@example.com"), () => auth.sendCode("mock@example.com")]) {
      const failure = await send().then(() => "لم يفشل", (reason) => reason);
      expect(failure.code, error.message).toBe(code);
      expect(authMessage(failure)).not.toMatch(/أُرسلت/);
      expect(auth.secondsUntilResend("mock@example.com"), error.message).toBe(0);
    }
    expect(request).toHaveBeenCalledTimes(3);
  }
});

it("hasPassword: من علامة الحساب أو من طريقة الدخول الحالية", () => {
  const session = (amr, metadata = {}) => ({
    access_token: `x.${btoa(JSON.stringify({ amr }))}.x`, user: { user_metadata: metadata }
  });
  expect(hasPassword(session([{ method: "password" }]))).toBe(true);
  expect(hasPassword(session([{ method: "otp" }]))).toBe(false);
  expect(hasPassword(session([{ method: "otp" }], { password_set: true }))).toBe(true);
  expect(hasPassword({ access_token: "broken", user: {} })).toBe(false);
});

it("إنشاء الحساب لا يصل إلى الخادم إلا بكلمة سر كافية ومطابقة لتأكيدها", async () => {
  const signUp = vi.fn(async () => ({ data: { session: null }, error: null }));
  const auth = createEmailAuth({ signUp });
  // القصيرة أولاً، ولو كانت غير مطابقة أيضاً
  await expect(auth.signUp("mock@example.com", "short", "x")).rejects.toMatchObject({ code: "short_password" });
  for (const confirmation of ["", "Mock pass", "mock pass "]) {
    await expect(auth.signUp("mock@example.com", "mock pass", confirmation)).rejects.toMatchObject({ code: "password_mismatch" });
  }
  expect(signUp).not.toHaveBeenCalled();
  expect(authMessage({ code: "password_mismatch" })).toBe("كلمتا السر غير متطابقتين");
  await auth.signUp("mock@example.com", "mock pass", "mock pass");
  expect(signUp).toHaveBeenCalledTimes(1);
  // التأكيد فحص في الواجهة، ولا يُرسل
  expect(JSON.stringify(signUp.mock.calls)).not.toContain("confirm");
});
