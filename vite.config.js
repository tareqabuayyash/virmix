import { copyFileSync, writeFileSync } from "node:fs";
import { defineConfig, loadEnv } from "vite";
import { ENV_NAMES, readConfig } from "./src/lib/config.js";

const STATIC_FILES = ["manifest.json", "icon-192.jpeg", "icon-512.jpeg", "CNAME"];

export default defineConfig(({ command, mode }) => {
  // يوقف البناء إذا كان المفتاح سرياً، قبل أن يُكتب في ملفات المتصفح
  if (command === "build") readConfig(loadEnv(mode, process.cwd(), ENV_NAMES));
  return {
    base: "./",
    envPrefix: ENV_NAMES,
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
