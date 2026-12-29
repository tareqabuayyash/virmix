import { expect, it } from "vitest";
import { clipSignals, postSignals, RANKING, rankItems, scoreItem } from "../src/lib/rank.js";

const NOW = Date.UTC(2026, 11, 29, 12);
const HOUR = 3600000;
const item = (id, hoursAgo, change) => ({
  signals: { id, creator: null, createdAt: NOW - hoursAgo * HOUR, likes: 0, comments: 0, views: 0, ...change }
});
const order = (items, options) => rankItems(items, { now: NOW, ...options }).map(({ signals }) => signals.id);
const score = (hoursAgo, change, weights) => scoreItem(item("x", hoursAgo, change).signals, NOW, weights);

it("الحداثة تنتصف كل halfLifeHours، والوقت المستقبلي لا يرفعها", () => {
  const { freshnessWeight, halfLifeHours } = RANKING;
  expect(score(0)).toBeCloseTo(freshnessWeight);
  expect(score(halfLifeHours)).toBeCloseTo(freshnessWeight / 2);
  expect(score(-5)).toBe(score(0));
});

it("نسبة التفاعل: حد أدنى للمشاهدات، وسقف 1", () => {
  const engagement = (change) => (score(0, change) - score(0)) / RANKING.engagementWeight;
  expect(engagement({ likes: 1 })).toBeCloseTo(1 / RANKING.minViews);
  expect(engagement({ likes: 1, views: 1 })).toBeCloseTo(1 / RANKING.minViews);
  expect(engagement({ likes: 10, views: 100 })).toBeCloseTo(0.1);
  expect(engagement({ comments: 1 })).toBeCloseTo(RANKING.commentWeight / RANKING.minViews);
  expect(engagement({ likes: 500 })).toBeCloseTo(1);
});

it("الحقول الغائبة أو التالفة 0 أو null، والدرجة رقم دائماً", () => {
  expect(clipSignals({ id: "c" })).toEqual({ id: "c", creator: null, createdAt: null, likes: 0, comments: 0, views: 0 });
  expect(postSignals({ id: "seed-1", likes: "3", comments: null })).toEqual({ id: "seed-1", creator: null, createdAt: null, likes: 0, comments: 0, views: 0 });
  expect(scoreItem(clipSignals({ id: "c", likes_count: null, views_count: -4, created_at: "x" }), NOW)).toBe(0);
  expect(postSignals({ id: `p-${NOW}`, likes: 2, comments: [{}] }, "me")).toMatchObject({ createdAt: NOW, likes: 2, comments: 1, creator: "me" });
});

it("الأحدث أولاً عند تساوي التفاعل، والتفاعل يرفع الأقدم، وبلا وقت آخراً", () => {
  const seed = item("seed", 0, { createdAt: null });
  expect(order([item("old", 10), seed, item("new", 1)])).toEqual(["new", "old", "seed"]);
  expect(order([item("new", 1), item("liked", 4, { likes: 15 })])).toEqual(["liked", "new"]);
});

it("المقطع الجديد بلا مشاهدات أو إعجابات يسبق الأقدم، ولو بلغ تفاعله السقف", () => {
  const fresh = { signals: clipSignals({ id: "new", created_at: new Date(NOW).toISOString() }) };
  expect(fresh.signals).toMatchObject({ likes: 0, views: 0 });
  for (const change of [{ likes: 500 }, { likes: 500, views: 500 }, { comments: 100 }]) {
    expect(order([item("old", 12, change), fresh])).toEqual(["new", "old"]);
  }
  // لا يلغي التفاعل: مقطع حديث مثله وعليه تفاعل كبير يبقى قبله
  expect(order([fresh, item("hot", 2, { likes: 500 })])).toEqual(["hot", "new"]);
});

it("خصم المنشئ المتكرر يفسح لغيره إن تقاربت الدرجات، ولا يمس منشئاً مجهولاً", () => {
  const a = (id, hours) => item(id, hours, { creator: "a" });
  expect(order([a("a1", 0), a("a2", 1), a("a3", 2), item("b", 4, { creator: "b" })])).toEqual(["a1", "b", "a2", "a3"]);
  expect(order([a("a1", 0), a("a2", 1), item("far", 60, { creator: "b" })])).toEqual(["a1", "a2", "far"]);
  expect(order([item("x", 0), item("y", 1), item("z", 2)])).toEqual(["x", "y", "z"]);
  const weights = { ...RANKING, sameCreatorPenalty: 0 };
  expect(order([a("a1", 0), a("a2", 1), item("b", 4, { creator: "b" })], { weights })).toEqual(["a1", "a2", "b"]);
});

it("الأوزان قابلة للضبط، والدرجة المحفوظة تثبّت المكان بعد الإعجاب", () => {
  const list = (likes) => [item("new", 1), item("liked", 4, { likes })];
  expect(order(list(15), { weights: { ...RANKING, engagementWeight: 0 } })).toEqual(["new", "liked"]);
  const scores = new Map();
  expect([order(list(0), { scores }), order(list(20), { scores })]).toEqual([["new", "liked"], ["new", "liked"]]);
});

it("لا يفقد عنصراً ولا يغيّر القائمة الأصلية", () => {
  const list = Array.from({ length: 40 }, (_, i) => item(`i${i}`, (i * 7) % 40, { creator: i % 3 ? "a" : "b" }));
  const before = [...list];
  expect(order(list).toSorted()).toEqual(before.map(({ signals }) => signals.id).toSorted());
  expect(list).toEqual(before);
});
