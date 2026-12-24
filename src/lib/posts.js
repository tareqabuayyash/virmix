import { hasText } from "./text.js";

export const normalizePosts = (list) => (Array.isArray(list) ? list : [])
  .filter(p => p && typeof p === "object")
  .map(p => hasText(p.author) ? p : { ...p, author: "مستخدم" });
