// المتصفح لا يشغّل TypeScript، فيُولَّد منه ملف JS بحذف الأنواع فقط (Node 22.13 أو أحدث).
import { readFileSync, writeFileSync } from "node:fs";
import { stripTypeScriptTypes } from "node:module";
import { pathToFileURL } from "node:url";

const source = new URL("../src/repositories/InboxRepository.ts", import.meta.url);
const target = new URL("../src/generated/InboxRepository.js", import.meta.url);

export function buildInbox() {
  const code = stripTypeScriptTypes(readFileSync(source, "utf8"))
    .replace(/[^\S\n]+$/gm, "")
    .replace(/\n{3,}/g, "\n\n");
  return `// مولَّد من src/repositories/InboxRepository.ts. لا تعدّله يدوياً: npm run build:inbox\n${code}`;
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) writeFileSync(target, buildInbox());
