import { readFileSync } from "node:fs";
import { expect, it } from "vitest";

const read = (path) => readFileSync(path, "utf8");
const html = read("index.html");
const page = html.slice(html.indexOf('<section id="settingsPage"'), html.indexOf("\n    </section>\n", html.indexOf('<section id="settingsPage"')));

it("كل وظيفة في الصفحة السابقة باقية بمعرّفها، ولكل معرّف يقرؤه الكود عنصر واحد", () => {
  for (const id of ["settingsTitle", "accountCard", "accountEmail", "passwordForm", "newPassword", "savePassword", "newPasswordError", "accountSignedOut", "plansCard", "exportBtn", "importBtn", "importFile",
    "moderationBlock", "blockedList", "showReportedBtn", "showHiddenBtn", "deleteAccountBtn", "deleteAccountSignedOut", "clearDeviceBtn"]) expect(page.split(`id="${id}"`), id).toHaveLength(2);
  for (const link of ["./privacy.html", "./terms.html", "./delete-account.html"]) expect(page).toContain(`href="${link}"`);
});

it("البريد للقراءة فقط، وحقل التأكيد يُفحص قبل الخادم ويُمسح مع بقية الأسرار", () => {
  expect(page).toMatch(/<bdi id="accountEmail"><\/bdi>/);
  const auth = read("src/auth.js");
  const handler = auth.slice(auth.indexOf('$("passwordForm").addEventListener'), auth.indexOf("for (const button of revealButtons)", auth.indexOf('$("passwordForm").addEventListener')));
  expect(handler.indexOf("password_mismatch")).toBeGreaterThan(0);
  expect(handler.indexOf("password_mismatch")).toBeLessThan(handler.indexOf("emailAuth.replacePassword("));
  expect(auth.slice(0, auth.indexOf("];"))).toContain('"currentPassword", "newPassword", "confirmPassword"');
  // كل زر إظهار يشير إلى حقله، داخل الحقل نفسه
  for (const id of ["currentPassword", "newPassword", "confirmPassword"]) expect(page).toMatch(new RegExp(`class="password-box">\\s*<input id="${id}" type="password"[^>]*>\\s*<button class="reveal-icon" data-reveal="${id}"`));
});

it("لا أقسام خارج النطاق ولا وعد بما لا يعمل", () => {
  expect(page).toContain(">إعدادات الحساب</h2>");
  // مخفي حتى تؤكد الجلسة أن لصاحبها كلمة سر يعرفها
  expect(page).toMatch(/id="currentPasswordRow" hidden>[^]*?autocomplete="current-password"/);
  expect(page).not.toMatch(/تفضيلات|الجلسات|onclick|style=/);
});
