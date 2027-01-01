import { readMixcutConfig } from "../lib/config.js";
import { createPostStore } from "../lib/posts.js";
import { createAuthorProfile } from "../authorProfile.js";
import { authorView, createClipAuthors } from "../lib/clipAuthors.js";
import { createProfileStore, savedSessionUserId } from "../lib/profileStore.js";
import { createRepost } from "../lib/reposts.js";
import { defaultProfile, seedPosts } from "../mocks/seed.js";
import { shareUrl } from "./core.js";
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
  const profile = createAuthorProfile({
    getClient: () => client, cdnHost: config.cdnHost, onOpenClip: (id) => location.assign(shareUrl(id, location.href))
  });
  initMixCut({
    client, root, cdnHost: config.cdnHost,
    // دون linked: هذه الصفحة لا تعرف أي المقاطع لصاحب الحساب
    authorOf: ({ id }) => ({ ...authorView(authors.of(id)), open: Boolean(authors.of(id)) }),
    onAuthor: ({ id }, closed) => profile.open({ clip: id }, closed),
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
