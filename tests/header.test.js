import { readFileSync } from "node:fs";
import { expect, it, vi } from "vitest";
import { badgeText, incomingRequests, panelHtml } from "../src/notifications.js";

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

it("الطلبات الواردة وحدها، وتعذّر الأسماء لا يخفيها", async () => {
  const filters = [];
  const query = { select: () => query, eq: (...args) => { filters.push(args); return query; }, order: () => query, limit: () => query, abortSignal: async () => ({ data: [{ requester_id: "a" }, { requester_id: "b" }] }) };
  const client = (rpc) => ({ from: vi.fn(() => query), rpc: () => ({ abortSignal: rpc }) });
  expect(await incomingRequests(client(async () => ({ data: [{ id: "a", display_name: "ليلى", avatar_url: "https://track.test/x.png" }] })), "me"))
    .toEqual([{ id: "a", name: "ليلى", avatarUrl: null }, { id: "b", name: "مستخدم", avatarUrl: null }]);
  expect(filters).toEqual([["addressee_id", "me"], ["status", "pending"]]);
  expect(await incomingRequests(client(async () => { throw new Error("x"); }), "me")).toHaveLength(2);
});

it("اللوحة: المصدران، والفراغ، والاسم مهرَّب", () => {
  expect(panelHtml({ chats: 0, requests: [] })).toContain("لا إشعارات جديدة");
  const filled = panelHtml({ chats: 2, requests: [{ id: "a", name: "<b>x</b>" }] });
  expect(filled).toContain('data-tab="رسائل"');
  expect(filled).toContain('data-notify="accept"');
  expect(filled).not.toMatch(/<b>x|لا إشعارات/);
});
