import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { badgeText } from "../src/notifications.js";

const read = (path) => readFileSync(path, "utf8");
const html = read("index.html");
const header = html.slice(html.indexOf('<header class="topbar">'), html.indexOf("</header>"));

it("من اليمين: الشعار، البحث، السهم والصورة، الجرس", () => {
  const order = ['id="homeBtn"', 'id="q"', 'id="loginBtn"', 'id="headerMenuBtn"', 'id="profileBtn"', 'id="notifyBtn"'].map(mark => header.indexOf(mark));
  expect(order).not.toContain(-1);
  expect(order).toEqual([...order].sort((a, b) => a - b));
  expect(header).toContain('placeholder="ابحث في VirMix"');
});

it("الشارة مخفية وفارغة في الصفحة، وتختفي عند الصفر، ولا رقم ثابت", () => {
  expect(header).toMatch(/id="notifyBadge" aria-hidden="true" hidden><\/span>/);
  expect([0, 1, 9, 10, 250].map(badgeText)).toEqual(["", "1", "9", "9+", "9+"]);
  expect(read("src/notifications.js")).not.toMatch(/setInterval|\.channel\(|Math\.random/);
});

it("السهم يفتح قائمة الحساب الموجودة، والصورة تبقى رابط الصفحة الشخصية", () => {
  expect(header).toMatch(/id="headerMenuBtn"[^>]*aria-haspopup="menu" aria-expanded="false" aria-controls="accountMenu"/);
  expect(header).toMatch(/id="profileBtn" data-tab="حسابي"/);
  expect(html.match(/id="accountMenu"/g)).toHaveLength(1);
  expect(read("src/app.js")).toContain("`الصفحة الشخصية: ${badge.name}`");
});
