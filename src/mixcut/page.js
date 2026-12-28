import { readMixcutConfig } from "../lib/config.js";
import { initMixCut, showUnavailable } from "./mixcut.js";

const root = document.getElementById("mixcut");
const config = readMixcutConfig(import.meta.env);

if (config) {
  const { createClient } = await import("@supabase/supabase-js");
  // الجلسة نفسها المحفوظة من صفحة VirMix الرئيسية. إعادة المحاولة تتولاها api.js
  const client = createClient(config.url, config.key, { db: { retry: false } });
  initMixCut({ client, root, cdnHost: config.cdnHost });
} else {
  showUnavailable(root);
}
