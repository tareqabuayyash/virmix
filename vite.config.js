import { copyFileSync, writeFileSync } from "node:fs";
import { defineConfig, loadEnv } from "vite";
import { ENV_NAMES, readConfig, readMixcutConfig } from "./src/lib/config.js";

const STATIC_FILES = ["manifest.json", "CNAME"];

export default defineConfig(({ command, mode }) => {
  // يوقف البناء إذا كان المفتاح سرياً، قبل أن يُكتب في ملفات المتصفح
  if (command === "build") {
    const env = loadEnv(mode, process.cwd(), ENV_NAMES);
    readConfig(env);
    readMixcutConfig(env);
  }
  return {
    base: "./",
    envPrefix: ENV_NAMES,
    build: { target: "es2022", rolldownOptions: { input: ["index.html", "mixcut.html", "experiments.html", "experiments-mixcut.html"] } },
    plugins: [{
      name: "virmix-static",
      apply: "build",
      writeBundle({ dir }) {
        // بأسمائها الأصلية لأن الـ manifest يشير إليها
        for (const file of STATIC_FILES) copyFileSync(file, `${dir}/${file}`);
        // dist يحمل إعدادات البيئة، فيُستثنى من Git دون تغيير .gitignore الرئيسي
        writeFileSync(`${dir}/.gitignore`, "*\n");
      }
    }]
  };
});
