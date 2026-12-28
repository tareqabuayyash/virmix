import { expect, it } from "vitest";
import { createPostPrefs } from "../src/lib/postPrefs.js";
import { placeMenu, submenuSide } from "../src/postMenu.js";

const memory = () => {
  const store = new Map();
  return { getItem: k => store.get(k) ?? null, setItem: (k, v) => void store.set(k, v) };
};
const menu = { width: 248, height: 330 };
const view = { width: 360, height: 730, top: 64 };
const at = (left, top) => ({ left, top, bottom: top + 44 });

it("القائمة تصطف مع الزر يساراً، وتبقى داخل الشاشة", () => {
  expect(placeMenu(at(20, 100), menu, view)).toEqual({ left: 20, top: 148 });
  expect(placeMenu(at(2, 100), menu, view).left).toBe(8);
  expect(placeMenu(at(300, 100), menu, view).left).toBe(104);
  // أسفل الشاشة تفتح إلى أعلى
  expect(placeMenu(at(20, 650), menu, view).top).toBe(316);
  // لا تتسع في أي جهة: تبقى تحت الشريط العلوي وفوق السفلي
  const tight = placeMenu(at(20, 300), { width: 248, height: 460 }, { ...view, height: 560 });
  expect([tight.top >= 72, tight.top + 460 <= 552]).toEqual([true, true]);
});

it("القائمة الفرعية: يساراً، ثم يميناً، ثم داخل القائمة على الهاتف", () => {
  expect(submenuSide({ left: 300, right: 548 }, 1280)).toBe("left");
  expect(submenuSide({ left: 140, right: 388 }, 1280)).toBe("right");
  expect(submenuSide({ left: 20, right: 268 }, 360)).toBe("inline");
});

it("الإخفاء محلي ويمكن التراجع عنه", () => {
  const storage = memory();
  createPostPrefs(storage).hide("a");
  const prefs = createPostPrefs(storage);
  expect(prefs.filter([{ id: "a" }, { id: "b" }])).toEqual([{ id: "b" }]);
  expect(prefs.hiddenCount()).toBe(1);
  prefs.showHidden();
  expect(prefs.filter([{ id: "a" }])).toHaveLength(1);
});

it("الكتم ينتهي في وقته، ويمكن إلغاؤه، ولا يمس المخفي", () => {
  let time = 1000;
  const prefs = createPostPrefs(memory(), () => time);
  prefs.hide("x");
  prefs.mute("a", "hour");
  prefs.mute("b", "always");
  expect([prefs.mutedUntil("a"), prefs.mutedUntil("b"), prefs.mutedUntil("c")]).toEqual([1000 + 3600000, "always", null]);
  time += 3600001;
  expect([prefs.mutedUntil("a"), prefs.mutedUntil("b")]).toEqual([null, "always"]);
  prefs.unmute("b");
  expect([prefs.mutedUntil("b"), prefs.hiddenCount()]).toEqual([null, 1]);
});

it("بيانات تالفة لا تعطّل الخلاصة", () => {
  const storage = memory();
  storage.setItem("virmix_post_prefs_v1", "{x");
  expect(createPostPrefs(storage).filter([{ id: "a" }])).toHaveLength(1);
});
