import { readFileSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { createAnalytics, panelHtml } from "../src/analytics.js";
import { change, clipTotals, loadAnalytics, periodStart } from "../src/lib/analytics.js";

const DAY = 86400000;
const metric = (current, previous) => ({ current, previous });
const DATA = { views: metric(150, 100), engagement: metric(5, 10), followers: metric(3, 3) };
/** client.rpc وهمي. reply: نتيجة أو دالة تعيدها. */
const fakeClient = (reply) => {
  const rpc = vi.fn(() => ({ abortSignal: async () => (typeof reply === "function" ? reply() : reply) }));
  return { rpc };
};
const text = (html) => html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();

describe("الأعداد", () => {
  it("نسبة التغير، ولا نسبة مختلقة حين تكون الفترة السابقة صفراً", () => {
    expect(change(150, 100)).toEqual({ direction: "up", percent: 50 });
    expect(change(5, 10)).toEqual({ direction: "down", percent: 50 });
    expect(change(0, 4)).toEqual({ direction: "down", percent: 100 });
    expect(change(3, 3).direction).toBe("same");
    expect(change(4, 0)).toEqual({ direction: "up", percent: null });
    for (const [a, b] of [[0, 0], [5, null], [undefined, 2]]) expect(change(a, b).direction).toBeNull();
  });

  it("اليوم من منتصف الليل المحلي، وغيره آخر N يوماً", () => {
    const now = new Date(2027, 0, 15, 14, 30);
    expect(periodStart(1, now)).toEqual(new Date(2027, 0, 15));
    expect(now - periodStart(7, now)).toBe(7 * DAY);
    expect(now - periodStart(30, now)).toBe(30 * DAY);
  });

  it("الهجرة غير مطبّقة: أعداد إجمالية، والمجهول منها ليس صفراً", async () => {
    const getTotals = vi.fn(async () => ({ views: 40, engagement: null, followers: 2 }));
    const result = await loadAnalytics({ client: fakeClient({ error: { code: "PGRST202" } }), getTotals }, 30);
    expect(result).toEqual({ mode: "totals", metrics: { views: metric(40, null), engagement: metric(null, null), followers: metric(2, null) } });
  });

  it("إجمالي المقاطع من الخادم: حساب بلا مقاطع صفر، والعطل مجهول لا صفر", async () => {
    const answer = (result) => ({ abortSignal: async () => result });
    const inIds = vi.fn(() => answer({ data: [{ views_count: 7, likes_count: 2 }, { views_count: 3, likes_count: 0 }] }));
    const client = (mine) => ({ rpc: () => answer(mine), from: () => ({ select: () => ({ in: inIds }) }) });
    expect(await clipTotals(client({ data: [{ id: "a", status: "ready" }, { id: "b", status: "removed" }, { id: "c", status: "ready" }] }))).toEqual({ views: 10, engagement: 2 });
    expect(inIds).toHaveBeenCalledWith("id", ["a", "c"]);
    expect(await clipTotals(client({ data: [] }))).toEqual({ views: 0, engagement: 0 });
    expect(await clipTotals(client({ error: { code: "57014" } }))).toEqual({ views: null, engagement: null });
  });

  it("عطل آخر أو رد ناقص خطأ، ولا يُعرض كأعداد إجمالية", async () => {
    const getTotals = vi.fn();
    for (const reply of [{ error: { code: "57014" } }, { data: null }, { data: { ...DATA, views: metric("9", 1) } }]) {
      await expect(loadAnalytics({ client: fakeClient(reply), getTotals }, 7)).rejects.toThrow();
    }
    expect(getTotals).not.toHaveBeenCalled();
  });
});

describe("الواجهة", () => {
  const ready = (metrics, mode = "period") => panelHtml({ status: "ready", days: 30, result: { mode, metrics } });

  it("ثلاث بطاقات فقط، دون أرباح، مع اتجاه التغير", () => {
    const html = ready(DATA);
    expect([...html.matchAll(/data-metric="(\w+)"/g)].map(([, key]) => key)).toEqual(["views", "engagement", "followers"]);
    expect(text(html)).toMatch(/↑ ارتفاع 50%.*↓ انخفاض 50%.*ثابت/);
    const page = readFileSync("index.html", "utf8");
    expect(html + page.slice(page.indexOf('id="analyticsPanel"'), page.indexOf('id="feed"'))).not.toMatch(/أرباح|ربح|دولار|\$/);
  });

  it("لكل بطاقة عنوان ورقم وسطر واحد، والمقارنة مكتوبة مرة واحدة", () => {
    const html = ready(DATA);
    for (const part of ["<dt>", 'class="stat-value"', 'class="stat-foot"', 'class="stat-badge', 'class="stat-about"']) expect(html.split(part)).toHaveLength(4);
    expect(html.match(/السابقة/g)).toHaveLength(1);
  });

  it("مؤشر لكل بطاقة: أعلى، وأسفل، ومحايد عند الصفر أو الثبات، بلا نسبة مضللة", () => {
    const badges = (html) => [...html.matchAll(/class="(stat-badge[^"]*)"/g)].map(([, name]) => name);
    expect(badges(ready(DATA))).toEqual(["stat-badge up", "stat-badge down", "stat-badge"]);
    const zero = metric(0, 0);
    const none = ready({ views: zero, engagement: zero, followers: zero });
    expect(badges(none)).toEqual(Array(3).fill("stat-badge"));
    expect(text(none)).toMatch(/– ثابت/);
    expect(none).not.toMatch(/%|↑|↓/);
    const css = readFileSync("src/analytics.css", "utf8");
    expect(css).toMatch(/\.stat-badge\.up\{[^}]*color:var\(--ok\)/);
    expect(css).toMatch(/\.stat-badge\.down\{[^}]*color:var\(--bad\)/);
    expect(ready({ ...DATA, views: metric(123456, 1) })).not.toMatch(/data-metric="views"[^]*?999[^]*?data-metric="engagement"/);
  });

  it("التحميل والفراغ والإجمالي والخطأ والخروج: لكل حالة نص واضح", () => {
    expect(text(panelHtml({ status: "loading", days: 30 }))).toContain("جارٍ تحميل التحليلات");
    const zero = metric(0, 0);
    expect(text(ready({ views: zero, engagement: zero, followers: zero }))).toMatch(/0 – ثابت مشاهدات مقاطعك.*0 – ثابت إعجابات مقاطعك.*0 – ثابت متابعون جدد لا نشاط في هذه الفترة بعد/);
    const totals = text(ready({ views: metric(9, null), engagement: metric(null, null), followers: metric(1, null) }, "totals"));
    expect(totals).toContain("إجمالية لآخر 20 مقطعاً");
    expect(totals).toContain("غير متاح");
    expect(totals).not.toMatch(/↑|↓|ثابت|%/);
    expect(panelHtml({ status: "error" })).toContain("data-analytics-retry");
    expect(panelHtml({ status: "signedOut", canLogin: true })).toContain('data-auth-open="signIn"');
    expect(panelHtml({ status: "signedOut", canLogin: false })).not.toContain("<button");
  });

  it("كود اللوحة بلا أرقام أو بيانات تجريبية: المصدر Supabase وحده", () => {
    for (const file of ["src/analytics.js", "src/lib/analytics.js"]) {
      expect(readFileSync(file, "utf8")).not.toMatch(/mock|dummy|seed|Math\.random|localStorage/i);
    }
  });

  it("فتح التحليلات يخفي صندوق النشر دون إزالته، ويحترم تقليل الحركة", () => {
    const app = readFileSync("src/app.js", "utf8");
    expect(app).toMatch(/feed\.hidden = activeTab === ANALYTICS_TAB;[^]{0,160}getElementById\("homeComposer"\)\.hidden = feed\.hidden \|\| searching\(\);/);
    expect(app).toMatch(/prefers-reduced-motion: reduce[^]{0,160}scrollIntoView/);
  });

  it("الفترات في الصفحة: 30 يوماً هي الافتراضية", () => {
    const page = readFileSync("index.html", "utf8");
    expect([...page.matchAll(/data-period="(\d+)" type="button" aria-pressed="(\w+)"/g)].map(([, days, on]) => [days, on]))
      .toEqual([["30", "true"], ["7", "false"], ["1", "false"]]);
  });
});

describe("حالة اللوحة", () => {
  let body, buttons, click, root;
  beforeEach(() => {
    body = { innerHTML: "", setAttribute: vi.fn() };
    buttons = ["30", "7", "1"].map(period => ({ dataset: { period }, setAttribute(name, value) { this[name] = value; } }));
    root = {
      hidden: true, querySelector: () => body, querySelectorAll: () => buttons,
      addEventListener: (_type, listener) => { click = listener; }
    };
  });
  const press = (selector, element) => click({ target: { closest: (wanted) => (wanted === selector ? element : null) } });
  const settle = () => new Promise(resolve => setTimeout(resolve));
  const pressed = () => buttons.find(button => button["aria-pressed"] === "true")?.dataset.period;

  it("لا طلب قبل الفتح، وطلب واحد مهما أُعيد رسم الصفحة", async () => {
    const client = fakeClient({ data: DATA });
    const panel = createAnalytics({ root });
    panel.setAccount({ client }, true);
    panel.show(false);
    expect(client.rpc).not.toHaveBeenCalled();
    panel.show(true);
    expect([root.hidden, text(body.innerHTML).includes("جارٍ")]).toEqual([false, true]);
    panel.show(true);
    await settle();
    expect(client.rpc).toHaveBeenCalledTimes(1);
    expect(client.rpc.mock.calls[0][1].p_days).toBe(30);
    expect(body.innerHTML).toContain("150");
  });

  it("تغيير الفترة يطلبها، والرد المتأخر للفترة السابقة يُهمل", async () => {
    const replies = [];
    const client = fakeClient(() => new Promise(resolve => replies.push(resolve)));
    const panel = createAnalytics({ root });
    panel.setAccount({ client }, true);
    panel.show(true);
    press("[data-period]", buttons[1]);
    expect([client.rpc.mock.calls[1][1].p_days, pressed()]).toEqual([7, "7"]);
    replies[1]({ data: { ...DATA, views: metric(77, 1) } });
    await settle();
    replies[0]({ data: { ...DATA, views: metric(888, 1) } });
    await settle();
    expect(body.innerHTML).toContain("77");
    expect(body.innerHTML).not.toContain("888");
  });

  it("إعادة المحاولة بعد الخطأ، والخروج يمسح الأعداد", async () => {
    let reply = { error: { code: "57014" } };
    const panel = createAnalytics({ root });
    panel.setAccount({ client: fakeClient(() => reply) }, true);
    panel.show(true);
    await settle();
    expect(body.innerHTML).toContain("تعذّر تحميل التحليلات");
    reply = { data: DATA };
    press("[data-analytics-retry]", {});
    await settle();
    expect(body.innerHTML).toContain("150");
    panel.setAccount(null, true);
    expect(body.innerHTML).not.toContain("150");
    expect(body.innerHTML).toContain("سجّل الدخول");
    expect(buttons.every(button => button.disabled)).toBe(true);
  });
});

describe("creator_analytics في قاعدة البيانات", () => {
  const user = (n) => `00000000-0000-4000-8000-00000000000${n}`;
  const [OWNER, A, B] = [1, 2, 3].map(user);
  const [MINE, OTHERS] = [7, 8].map(user);
  let db;
  const as = (id, sql, params) => db.transaction(async (tx) => {
    await tx.query("select set_config('request.jwt.claims', $1, true)", [id ? JSON.stringify({ sub: id }) : ""]);
    await tx.exec(`set local role ${id ? "authenticated" : "anon"}`);
    return (await tx.query(sql, params)).rows;
  });
  const ask = async (id, days, since = new Date(Date.now() - days * DAY)) =>
    (await as(id, "select creator_analytics($1, $2) as r", [since.toISOString(), days]))[0].r;

  beforeAll(async () => {
    db = new PGlite();
    await db.exec(`
      create role anon; create role authenticated; create role service_role;
      create schema auth; create table auth.users (id uuid primary key, email text);
      create function auth.uid() returns uuid language sql stable as
        $$ select (nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'sub')::uuid $$;
      create schema storage;
      create table storage.buckets (id text primary key, name text, public boolean, file_size_limit bigint, allowed_mime_types text[]);
      create table storage.objects (id uuid default gen_random_uuid(), bucket_id text, name text);
      alter table storage.objects enable row level security;
      grant usage on schema auth, public to anon, authenticated;
      alter default privileges in schema public grant all on tables to anon, authenticated;
      alter default privileges in schema public grant execute on functions to anon, authenticated;
    `);
    // الأخيرة مرتان: آمنة التكرار
    for (const name of [
      "20261224_inbox_foundation", "20261225_profiles_and_direct_conversations", "20261226_mixcut_schema", "20261227_safety_and_account_deletion",
      "20261229_profiles_onboarding", "20270103_social_graph", "20270104_mixcut_views", "20270106_creator_analytics", "20270106_creator_analytics"
    ]) await db.exec(readFileSync(`supabase/migrations/${name}.sql`, "utf8"));
    await db.query("insert into auth.users select id from unnest($1::uuid[]) id", [[OWNER, A, B]]);
    await db.query(`insert into mixcuts (id, user_id, status, video_ref, rendition, idempotency_key)
      values ($1, $3, 'ready', 'r1', 720, gen_random_uuid()), ($2, $4, 'ready', 'r2', 720, gen_random_uuid())`, [MINE, OTHERS, OWNER, A]);
    // قبل يومين، وقبل 10 أيام، وقبل 40 يوماً. مقطع غيره لا يُحتسب
    await db.query(`insert into private.mixcut_views values ($1, $3, now() - interval '2 days'), ($1, $4, now() - interval '10 days'),
      ($1, $5, now() - interval '40 days'), ($2, $4, now() - interval '1 day')`, [MINE, OTHERS, A, B, OWNER]);
    await db.query("insert into mixcut_likes values ($1, $3, now() - interval '1 day'), ($2, $3, now() - interval '1 day')", [MINE, OTHERS, B]);
    await db.exec("alter table follows disable trigger user");
    await db.query("insert into follows (follower_id, following_id, created_at) values ($1, $3, now() - interval '3 days'), ($2, $3, now() - interval '9 days')", [A, B, OWNER]);
  }, 60000);
  afterAll(() => db?.close());

  it("الفترة والسابقة لها، لصاحب الحساب وحده", async () => {
    expect(await ask(OWNER, 7)).toEqual({ views: metric(1, 1), engagement: metric(1, 0), followers: metric(1, 1) });
    expect(await ask(OWNER, 30)).toEqual({ views: metric(2, 1), engagement: metric(1, 0), followers: metric(2, 0) });
    expect(await ask(B, 30)).toEqual({ views: metric(0, 0), engagement: metric(0, 0), followers: metric(0, 0) });
  });

  it("اليوم يُقارن بالأمس حتى الساعة نفسها، لا بالأمس كله", async () => {
    // "منتصف الليل" قبل ساعتين: مشاهدة قبل 25 ساعة ضمن المقارنة، وقبل 23 ساعة خارجها
    await db.exec("truncate private.mixcut_views");
    await db.query("insert into private.mixcut_views values ($1, $2, now() - interval '1 hour'), ($1, $3, now() - interval '25 hours'), ($1, $4, now() - interval '23 hours')", [MINE, A, B, OWNER]);
    expect((await ask(OWNER, 1, new Date(Date.now() - 2 * 3600000))).views).toEqual(metric(1, 1));
  });

  it("الزائر ممنوع، والفترة غير المعقولة مرفوضة", async () => {
    await expect(ask(null, 7)).rejects.toMatchObject({ code: "42501" });
    for (const [days, since] of [[0], [365], [7, new Date(0)]]) await expect(ask(OWNER, days, since)).rejects.toMatchObject({ code: "PT400" });
  });
});
