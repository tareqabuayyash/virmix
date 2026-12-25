import { readMixcutConfig } from "../lib/config.js";
import { initMixCut } from "./mixcut.js";

const root = document.getElementById("mixcut");
const config = readMixcutConfig(import.meta.env);

if (config) {
  const { createClient } = await import("@supabase/supabase-js");
  // الجلسة نفسها المحفوظة من صفحة VirMix الرئيسية. إعادة المحاولة تتولاها api.js
  const client = createClient(config.url, config.key, { db: { retry: false } });
  initMixCut({ client, root, cdnHost: config.cdnHost });
} else {
  root.querySelector('[data-mixcut="notice"]').hidden = false;
  root.querySelector('[data-mixcut="noticeText"]').textContent = "MixCut غير متاح حالياً";
  for (const name of ["open", "sound"]) root.querySelector(`[data-mixcut="${name}"]`).hidden = true;
}
