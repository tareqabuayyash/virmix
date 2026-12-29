// منطق MixCut المستقل عن الصفحة والشبكة.
export const LIMITS = { minSec: 15, maxSec: 30, maxBytes: 100 * 1024 * 1024, caption: 300 };
// MOV هو تنسيق كاميرا الآيفون
const TYPES = ["video/mp4", "video/quicktime", "video/webm"];

export const mixcutError = (code, status = 0) => Object.assign(new Error(code), { code, status });

/** بعض المتصفحات تترك النوع فارغاً، فيُستنتج من الامتداد. */
export function fileType(file) {
  if (file.type) return file.type.split(";")[0];
  return { mp4: "video/mp4", mov: "video/quicktime", webm: "video/webm" }[file.name.split(".").pop().toLowerCase()] ?? "";
}

export function checkFile(file) {
  if (!TYPES.includes(fileType(file))) return "invalid_type";
  if (!file.size || file.size > LIMITS.maxBytes) return "invalid_size";
  return null;
}

export function checkVideo({ duration, width, height }) {
  if (!Number.isFinite(duration)) return "unreadable";
  // المدة ترسل مقرّبة، فيُقبل ما يُقرَّب إلى الحدود
  if (Math.round(duration) < LIMITS.minSec || Math.round(duration) > LIMITS.maxSec) return "invalid_duration";
  if (Math.abs(width / height - 9 / 16) > 0.03) return "invalid_ratio";
  return null;
}

/** تأخير متضاعف مع عشوائية كاملة، كي لا تعود كل الأجهزة معاً بعد انقطاع عام. */
export const backoffMs = (attempt, random = Math.random) => Math.round(random() * Math.min(8000, 500 * 2 ** attempt));

/** أعطال خادم لا تزول بإعادة المحاولة: إعداد أو رمز أو سعة يصلحها مالك المشروع. */
const NEEDS_OWNER = ["not_configured", "provider_auth", "provider_quota"];
const isTransient = (error) => !NEEDS_OWNER.includes(error.code)
  && (!error.status || error.status === 408 || error.status >= 500);

export async function withRetry(task, { retries = 2, sleep = (ms) => new Promise(r => setTimeout(r, ms)) } = {}) {
  for (let attempt = 0; ; attempt++) {
    try {
      return await task();
    } catch (error) {
      if (attempt >= retries || !isTransient(error)) throw error;
      await sleep(backoffMs(attempt));
    }
  }
}

/** صفحات بلا تكرار: المقطع المشارك أو المنشور أثناء التصفح قد يعود في صفحة لاحقة. */
export function createFeed(fetchPage, pageSize = 10) {
  const seen = new Set();
  let cursor = null;
  let done = false;
  let loading = null;

  const unique = (items) => items.filter(({ id }) => !seen.has(id) && seen.add(id));

  async function load() {
    const page = await fetchPage(cursor, pageSize);
    const last = page.at(-1);
    if (last) cursor = { createdAt: last.created_at, id: last.id };
    done = page.length < pageSize;
    return unique(page);
  }

  return {
    unique,
    get done() { return done; },
    /** النداءات المتزامنة لا تجلب الصفحة مرتين: الأول فقط يستلم عناصرها. */
    next() {
      if (done || loading) return Promise.resolve([]);
      loading = load().finally(() => { loading = null; });
      return loading;
    }
  };
}

/** نافذة الذاكرة: الظاهر فقط يحمّل ويعمل، والمجاور يبقى متوقفاً، والأبعد يُفرَّغ. */
export function windowState(index, active) {
  const distance = Math.abs(index - active);
  return distance === 0 ? "active" : distance === 1 ? "near" : "far";
}

/** إعجاب متفائل. الضغط السريع يُدمج في آخر حالة مطلوبة، والفشل يعيد آخر حالة أكدها الخادم. */
export function createLike({ liked, count }, send, onChange) {
  let confirmed = { liked, count };
  let wanted = liked;
  let sending = false;

  const optimistic = () => ({ liked: wanted, count: confirmed.count + (wanted - confirmed.liked) });

  async function sync() {
    if (sending) return;
    sending = true;
    try {
      while (wanted !== confirmed.liked) {
        const result = await send(wanted);
        confirmed = { liked: result.liked, count: result.likes_count };
      }
      onChange(confirmed);
    } catch (error) {
      wanted = confirmed.liked;
      onChange(confirmed, error);
    } finally {
      sending = false;
    }
  }

  return {
    toggle() {
      wanted = !wanted;
      onChange(optimistic());
      return sync();
    }
  };
}

// رفع عالق منذ أكثر من ذلك لن يكتمل بالانتظار، فلا يستمر السؤال عنه
const POLL_WINDOW_MS = 30 * 60 * 1000;

/** المقاطع التي تستحق انتظار اكتمالها. */
export const pendingClips = (items, now = Date.now()) =>
  items.filter(({ status, created_at: at }) => status === "processing" && now - Date.parse(at) < POLL_WINDOW_MS);

/** يكرر task ما دامت تعيد true. الطلب التالي يبدأ بعد انتهاء السابق، فلا تتراكم الطلبات على شبكة بطيئة. */
export function createPoller(task, delayMs = 5000) {
  let timer = null;
  let turn = 0;

  function stop() {
    turn++;
    clearTimeout(timer);
    timer = null;
  }
  function schedule() {
    const mine = turn;
    timer = setTimeout(async () => {
      const again = await task();
      if (mine === turn) again ? schedule() : stop();
    }, delayMs);
  }
  return {
    stop,
    start() {
      stop();
      schedule();
    }
  };
}

const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

export function shareUrl(id, base) {
  const url = new URL("mixcut.html", base);
  url.searchParams.set("v", id);
  return url.href;
}

export function sharedId(search) {
  const id = new URLSearchParams(search).get("v") ?? "";
  return UUID.test(id) ? id : null;
}
