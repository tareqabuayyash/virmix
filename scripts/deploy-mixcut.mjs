// نشر خادم MixCut كاملاً: رابط الـ Webhook لدى Cloudflare، والأسرار، والهجرة، والدالة.
// التشغيل من جذر المستودع بعد "npx supabase login":  node scripts/deploy-mixcut.mjs PROJECT_REF
// القيم السرية تُكتب عند الطلب دون أن تظهر، ولا تُحفظ في المستودع. إعادة التشغيل آمنة.
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";

const MIGRATION = "supabase/migrations/20270102_mixcut_cloudflare.sql";
const [ref] = process.argv.slice(2);
if (!/^[a-z]{20}$/.test(ref ?? "")) fail("الاستخدام: node scripts/deploy-mixcut.mjs PROJECT_REF");
const target = `--remote=${ref}`;

function fail(message) {
  console.error(`\n✗ ${message}`);
  process.exit(1);
}

function supabase(args, stdio = "inherit") {
  // shell لأن npx على ويندوز ملف cmd. الوسائط ثابتة أو مفحوصة أعلاه، ولا تمر فيها أسرار
  return spawnSync("npx", ["--yes", "supabase", ...args], { stdio, shell: process.platform === "win32" }).status === 0;
}

function ask(question, hidden = false) {
  return new Promise((resolve) => {
    const rl = createInterface({ input: process.stdin, output: process.stdout, terminal: process.stdin.isTTY });
    rl.question(question, (answer) => {
      rl.close();
      if (hidden) console.log();
      resolve(answer.trim());
    });
    if (hidden) rl._writeToOutput = () => {};
  });
}

async function cloudflare(account, token, path, init = {}) {
  const response = await fetch(`https://api.cloudflare.com/client/v4/accounts/${account}/stream${path}`, {
    ...init, headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" }
  });
  return { status: response.status, result: (await response.json().catch(() => null))?.result };
}

console.log("1/5 فحص الدخول إلى Supabase");
if (!supabase(["secrets", "list", target], "ignore")) fail('شغّل "npx supabase login" أولاً، وتأكد من معرّف المشروع.');

const account = process.env.CLOUDFLARE_ACCOUNT_ID ?? await ask("Cloudflare Account ID: ");
if (!/^[0-9a-f]{32}$/.test(account)) fail("Account ID مكوّن من 32 خانة. تجده في لوحة Cloudflare.");
const token = process.env.CLOUDFLARE_STREAM_TOKEN ?? await ask("Cloudflare API token (Stream: Edit، لن يظهر أثناء الكتابة): ", true);

console.log("2/5 Cloudflare: فحص الرمز وتسجيل الـ Webhook");
const videos = await cloudflare(account, token, "");
if (videos.status !== 200) fail(`Cloudflare رفض الرمز (${videos.status}). يلزم اشتراك Stream وصلاحية Stream: Edit.`);
const notificationUrl = `https://${ref}.supabase.co/functions/v1/mixcut/webhook`;
const current = (await cloudflare(account, token, "/webhook")).result?.notificationUrl;
// Cloudflare يسمح برابط واحد لكل حساب، فلا نستبدل رابط مشروع آخر
if (current && current !== notificationUrl) fail(`في الحساب Webhook آخر: ${current}\nاحذفه أولاً إن لم تعد تحتاجه.`);
const hook = await cloudflare(account, token, "/webhook", { method: "PUT", body: JSON.stringify({ notificationUrl }) });
if (!hook.result?.secret) fail(`تعذّر تسجيل الـ Webhook (${hook.status}).`);

console.log("3/5 حفظ الأسرار في Supabase");
const folder = mkdtempSync(join(tmpdir(), "mixcut-"));
let saved = false;
try {
  const file = join(folder, "secrets.env");
  writeFileSync(file, `CLOUDFLARE_ACCOUNT_ID=${account}\nCLOUDFLARE_STREAM_TOKEN=${token}\nCLOUDFLARE_WEBHOOK_SECRET=${hook.result.secret}\n`, { mode: 0o600 });
  saved = supabase(["secrets", "set", "--env-file", process.platform === "win32" ? `"${file}"` : file, target]);
} finally {
  rmSync(folder, { recursive: true, force: true });
}
if (!saved) fail("لم تُحفظ الأسرار.");

console.log("4/5 تطبيق الهجرة");
if (!supabase(["db", "query", "--file", MIGRATION, "--yes", target])) {
  fail("لم تُطبَّق الهجرة. إن ظهر mixcuts is missing فطبّق هجرات MixCut السابقة أولاً (docs/MIXCUT.md).");
}

console.log("5/5 نشر الدالة");
if (!supabase(["functions", "deploy", "mixcut", "--use-api", target])) fail("لم تُنشر الدالة.");

const host = videos.result?.map(video => URL.parse(video.playback?.hls ?? "")?.host).find(Boolean);
console.log(`\n✓ الخادم جاهز. بقي في GitHub ← Settings ← Secrets and variables ← Actions ← Variables:
  MIXCUT_CDN_HOST = ${host ?? "customer-<CODE>.cloudflarestream.com (من صفحة Stream في لوحة Cloudflare)"}
ثم ادمج الفرع، فيُنشر الموقع تلقائياً.`);
