import { copyFileSync, writeFileSync } from "node:fs";
import { defineConfig, loadEnv } from "vite";
import { ENV_NAMES, readConfig, readMixcutConfig } from "./src/lib/config.js";
import { contentPolicy } from "./src/lib/csp.js";

const STATIC_FILES = ["manifest.json", "CNAME"];

export default defineConfig(({ command, mode }) => {
  // يوقف البناء إذا كان المفتاح سرياً، قبل أن يُكتب في ملفات المتصفح
  let policy = "";
  if (command === "build") {
    const env = loadEnv(mode, process.cwd(), ENV_NAMES);
    policy = contentPolicy(readConfig(env) ?? readMixcutConfig(env), readMixcutConfig(env));
  }
  return {
    base: "./",
    envPrefix: ENV_NAMES,
    build: { target: "es2022", rolldownOptions: { input: ["index.html", "mixcut.html"] } },
    plugins: [{
      name: "virmix-static",
      apply: "build",
      // بعد الترميز وقبل أي ملف يُحمَّل
      transformIndexHtml: (html) => html.replace('<meta charset="UTF-8" />', (tag) => `${tag}\n  <meta http-equiv="Content-Security-Policy" content="${policy}" />\n  <meta name="referrer" content="strict-origin-when-cross-origin" />`),
      writeBundle({ dir }) {
        // بأسمائها الأصلية لأن الـ manifest يشير إليها
        for (const file of STATIC_FILES) copyFileSync(file, `${dir}/${file}`);
        // dist يحمل إعدادات البيئة، فيُستثنى من Git دون تغيير .gitignore الرئيسي
        writeFileSync(`${dir}/.gitignore`, "*\n");
      }
    }]
  };
});
