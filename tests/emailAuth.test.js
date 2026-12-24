import { expect, it, vi } from "vitest";
import { authMessage, createEmailAuth, normalizeCode } from "../src/lib/emailAuth.js";

it.each([
  ["123456", "123456"], [" ١٢٣ ٤٥٦ ", "123456"], ["۱۲۳-۴۵۶", "123456"], ["12345678", "12345678"],
  ["12345", null], ["12a456", null], ["", null]
])("normalizeCode: %j", (input, expected) => {
  expect(normalizeCode(input)).toBe(expected);
});

it("يرسل الرمز ويتحقق منه دون كلمة مرور", async () => {
  const auth = {
    signInWithOtp: vi.fn(async () => ({ error: null })),
    verifyOtp: vi.fn(async () => ({ error: null }))
  };
  const { sendCode, verifyCode } = createEmailAuth(auth);
  const email = await sendCode(" mock@example.com ");
  await verifyCode(email, "١٢٣٤٥٦");
  expect(auth.signInWithOtp).toHaveBeenCalledWith({ email: "mock@example.com" });
  expect(auth.verifyOtp).toHaveBeenCalledWith({ email: "mock@example.com", token: "123456", type: "email" });
});

it("المدخلات الخاطئة لا تصل إلى الخادم، وأخطاؤه تظهر بالعربية", async () => {
  const auth = {
    signInWithOtp: vi.fn(),
    verifyOtp: vi.fn(async () => ({ error: { code: "otp_expired" } }))
  };
  const { sendCode, verifyCode } = createEmailAuth(auth);
  await expect(sendCode("not-an-email")).rejects.toMatchObject({ code: "invalid_email" });
  await expect(verifyCode("mock@example.com", "12")).rejects.toMatchObject({ code: "invalid_code" });
  expect(auth.signInWithOtp).not.toHaveBeenCalled();
  expect(auth.verifyOtp).not.toHaveBeenCalled();

  const error = await verifyCode("mock@example.com", "123456").catch(e => e);
  expect(authMessage(error)).toBe("الرمز غير صحيح أو انتهت صلاحيته");
  expect(authMessage(new TypeError("Failed to fetch"))).toBe("تعذّر الاتصال، حاول مرة أخرى");
});
