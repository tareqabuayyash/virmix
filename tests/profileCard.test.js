import { readFileSync } from "node:fs";
import { expect, it, vi } from "vitest";
import { cardActions, planAction } from "../src/profileCard.js";

const none = { isFollowing: false, friendshipStatus: "none", isRequester: false };
const labels = (change) => cardActions({ ...none, ...change }).map(({ label }) => label);

it("ثلاثة أزرار بالترتيب، والنص يتبع الحالة", () => {
  expect(labels({})).toEqual(["follow", "add", "message"]);
  expect(labels({ isFollowing: true, friendshipStatus: "pending", isRequester: true })).toEqual(["following", "pending", "message"]);
  expect(labels({ friendshipStatus: "pending" })).toEqual(["follow", "accept", "message"]);
  expect(labels({ friendshipStatus: "accepted" })).toEqual(["follow", "friends", "message"]);
});

it("نوع الحساب يحدد الزر: الشخصي للصداقة وغيره للمتابعة، وعلاقة سابقة يبقى زرها حتى تُنهى", () => {
  const typed = (type, change) => cardActions({ ...none, ...change }, type).map(({ label }) => label);
  expect(typed("personal")).toEqual(["add", "message"]);
  for (const type of ["merchant", "creator", "brand"]) expect(typed(type)).toEqual(["follow", "message"]);
  expect(typed("personal", { isFollowing: true })).toEqual(["following", "add", "message"]);
  expect(typed("brand", { friendshipStatus: "accepted" })).toEqual(["follow", "friends", "message"]);
});

it("قبل معرفة الحالة: الرسالة وحدها متاحة", () => {
  expect(cardActions(null).map(({ disabled }) => disabled)).toEqual([true, true, false]);
});

it("كل ضغطة تعرض الحالة المتوقعة وتستدعي الدالة المقابلة", async () => {
  const names = ["toggleFollow", "sendFriendRequest", "acceptFriendRequest", "cancelOrRemoveFriend"];
  const press = async (action, change) => {
    const graph = Object.fromEntries(names.map(name => [name, vi.fn()]));
    const { next, run } = planAction(action, { ...none, ...change }, graph, "p");
    await run();
    const [name] = names.filter(each => graph[each].mock.calls.length);
    return [name, graph[name].mock.calls[0], next];
  };
  expect(await press("follow", {})).toEqual(["toggleFollow", ["p", true], { ...none, isFollowing: true }]);
  expect(await press("follow", { isFollowing: true })).toEqual(["toggleFollow", ["p", false], none]);
  expect(await press("friend", {})).toEqual(["sendFriendRequest", ["p"], { ...none, friendshipStatus: "pending", isRequester: true }]);
  expect(await press("friend", { friendshipStatus: "pending" })).toEqual(["acceptFriendRequest", ["p"], { ...none, friendshipStatus: "accepted" }]);
  for (const [action, change] of [
    ["friend", { friendshipStatus: "pending", isRequester: true }], ["friend", { friendshipStatus: "accepted" }], ["decline", { friendshipStatus: "pending" }]
  ]) expect(await press(action, change)).toEqual(["cancelOrRemoveFriend", ["p"], none]);
});

it("نسبة المصدر والرخصة محفوظة في كل ملف مأخوذ منه", () => {
  for (const file of ["profileCard.js", "profileCard.css", "cover-pattern.svg"]) {
    expect(readFileSync(`src/${file}`, "utf8").slice(0, 300)).toContain("From Uiverse.io by andrew-demchenk0 - https://uiverse.io/andrew-demchenk0/chatty-hound-50");
  }
});
