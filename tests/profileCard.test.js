import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { cardActions } from "../src/profileCard.js";

const labels = (state) => cardActions(state).map(({ label }) => label);

it("ثلاثة أزرار بالترتيب، والنص يتبع الحالة", () => {
  expect(labels({ following: false, friend: "none" })).toEqual(["follow", "none", "message"]);
  expect(labels({ following: true, friend: "pending" })).toEqual(["following", "pending", "message"]);
  expect(labels({ following: true, friend: "friends" })).toEqual(["following", "friends", "message"]);
  expect(cardActions({ following: true, friend: "pending" }).map(({ on }) => on)).toEqual([true, false, false]);
});

it("دون مصدر للمتابعة والصداقة: الرسالة وحدها تعمل", () => {
  expect(cardActions(null).map(({ disabled }) => disabled)).toEqual([true, true, false]);
});

it("نسبة المصدر والرخصة محفوظة في كل ملف مأخوذ منه", () => {
  for (const file of ["profileCard.js", "profileCard.css", "cover-pattern.svg"]) {
    expect(readFileSync(`src/${file}`, "utf8").slice(0, 300)).toContain("From Uiverse.io by andrew-demchenk0 - https://uiverse.io/andrew-demchenk0/chatty-hound-50");
  }
});
