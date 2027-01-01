import { readMixcutConfig } from "../lib/config.js";
import { createPostStore } from "../lib/posts.js";
import { profileHref } from "../lib/profileRoute.js";
import { authorView, createClipAuthors } from "../lib/clipAuthors.js";
import { createProfileStore, savedSessionUserId } from "../lib/profileStore.js";
import { createRepost } from "../lib/reposts.js";
import { defaultProfile, seedPosts } from "../mocks/seed.js";
import { initMixCut, showUnavailable } from "./mixcut.js";

const root = document.getElementById("mixcut");
const config = readMixcutConfig(import.meta.env);

if (config) {
  const { createClient } = await import("@supabase/supabase-js");
  // الجلسة نفسها المحفوظة من صفحة VirMix الرئيسية. إعادة المحاولة تتولاها api.js
  const client = createClient(config.url, config.key, { db: { retry: false } });
  // المنشورات نفسها التي تعرضها الصفحة الرئيسية
  const posts = createPostStore(localStorage, seedPosts);
  const authors = createClipAuthors({ onChange() {} });
  authors.setClient(client);
  initMixCut({
    client, root, cdnHost: config.cdnHost,
    // دون linked: هذه الصفحة لا تعرف أي المقاطع لصاحب الحساب
    authorOf: ({ id }) => ({ ...authorView(authors.of(id)), open: Boolean(authors.of(id)) }),
    // الملف العام صفحة في التطبيق نفسه. زر الرجوع في المتصفح يعود إلى هنا
    onAuthor: ({ id }) => location.assign(new URL(`./${profileHref({ clip: id })}`, location.href)),
    repost(source, comment) {
      const profile = createProfileStore(localStorage);
      const owner = savedSessionUserId(localStorage) ?? undefined;
      profile.setAccount(owner, null);
      const author = profile.get()?.name || defaultProfile.name;
      posts.save([createRepost({ source, comment, author, owner }), ...posts.load()]);
    }
  });
} else {
  showUnavailable(root);
}
