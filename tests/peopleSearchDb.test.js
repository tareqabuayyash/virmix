import { readdirSync, readFileSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";
import { afterAll, beforeAll, expect, it } from "vitest";

const user = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const FILE = "20270128_people_search_index.sql";
const read = (name) => readFileSync(`supabase/migrations/${name}`, "utf8");
let db;
const as = (id, sql, params) => db.transaction(async (tx) => {
  await tx.query("select set_config('request.jwt.claims', $1, true)", [id ? JSON.stringify({ sub: id }) : ""]);
  await tx.exec(`set local role ${id ? "authenticated" : "anon"}`);
  return (await tx.query(sql, params)).rows;
});
/** النتيجة كاملة بترتيبها. الحد الأقصى للبحث يُصفَّر قبل كل نداء. */
async function search(name, query, by = user(1)) {
  await db.exec("delete from private.searches");
  return (await as(by, `select * from ${name}($1)`, [query])).map(({ display_name: shown, username }) => `${shown}|${username}`);
}
const FIRST = ["أحمد", "احمد", "محمد", "مُحمّد", "فاطمة", "فاطمه", "آمنة", "Sara", "sara", "عبد الله", "ليلى", "رؤى"];
const LAST = ["حداد", "المصري", "أبو زيد", "O'Neil", "100%", "سليمان", "_x_", "محمدي", "Khan", "الأحمد"];

beforeAll(async () => {
  db = new PGlite();
  await db.exec(`create role anon; create role authenticated; create role service_role; create schema auth; create table auth.users (id uuid primary key, email text);
    create function auth.uid() returns uuid language sql stable as $$ select (nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'sub')::uuid $$;
    create schema storage; create table storage.buckets (id text primary key, name text, public boolean, file_size_limit bigint, allowed_mime_types text[]);
    create table storage.objects (id uuid, bucket_id text, name text, created_at timestamptz not null default now()); alter table storage.objects enable row level security;
    create function storage.foldername(name text) returns text[] language sql as $$ select string_to_array(name, '/') $$;
    grant usage on schema auth, public to anon, authenticated;
    alter default privileges in schema public grant all on tables to anon, authenticated;
    alter default privileges in schema public grant execute on functions to anon, authenticated;`);
  for (const name of readdirSync("supabase/migrations").filter(each => each.endsWith(".sql") && each < FILE).sort()) await db.exec(read(name));
  // الدالة السابقة باسم آخر، للمقارنة
  const before = read("20270115_profile_follow_search.sql");
  const at = before.indexOf("create or replace function public.search_people");
  await db.exec(before.slice(at, before.indexOf("\n$$;", at) + 4).replace("public.search_people", "public.old_search"));
  await db.exec("grant execute on function public.old_search(text) to authenticated");
  for (let i = 0; i < 2; i++) await db.exec(read(FILE));
  for (let n = 1; n <= 240; n++) {
    await db.query("insert into auth.users values ($1, 'x')", [user(n)]);
    await db.query("update profiles set display_name = $2, onboarding_completed = $3 where id = $1",
      [user(n), `${FIRST[n % FIRST.length]} ${LAST[(n * 7) % LAST.length]}${n % 4 ? ` ${n}` : ""}`, n % 11 !== 0]);
    if (n % 2) await db.query("insert into usernames (username, user_id) values ($1, $2)", [`${n % 3 ? "sara" : "user"}_${n}${n % 5 ? "" : "_khan"}`, user(n)]);
  }
  await as(user(1), "select block_user($1)", [user(7)]);
  await as(user(13), "select block_user($1)", [user(1)]);
}, 60000);
afterAll(() => db?.close());

it("النتائج وترتيبها كالدالة السابقة: تطبيع، وبادئة، ووسط الكلمة، وحرفان، ورموز، وأسماء المستخدمين", async () => {
  let found = 0;
  for (const query of ["زيد", "حداد 2", "اد", "آمنه", "امنة حداد", "@user_3", "user_3", "_khan", "15_kh", "khan 1", "O'N", "0%", "_x", "x_", "سليمان 17", "رؤى", "روي", "لا يوجد", "%%", "'; drop", "عبد  الله س", "1", "", null]) {
    const expected = await search("old_search", query);
    found += expected.length;
    expect([query, await search("search_people", query)]).toEqual([query, expected]);
  }
  expect(found).toBeGreaterThan(60);
});

it("أكثر من 20 يبدأ بالكلمة: 20 نتيجة، كلها من أفضل درجة موجودة", async () => {
  for (const query of ["محمد", "احمد", "sara"]) {
    const [next, before] = [await search("search_people", query), await search("old_search", query)];
    expect([next.length, before.length]).toEqual([20, 20]);
    const starts = (row) => row.split("|").some(part => part.normalize("NFC").replace(/[\u064B-\u0652]/g, "").replace(/[أإآ]/g, "ا").toLowerCase().startsWith(query));
    expect(next.every(starts)).toBe(true);
  }
});

it("المحظور في الاتجاهين وغير المكتمل لا يظهران، والصلاحيات والحد كما كانت", async () => {
  const names = (await db.query("select id, display_name n from profiles where id = any ($1)", [[7, 13, 11].map(user)])).rows;
  for (const { n } of names) expect((await search("search_people", n)).map(row => row.split("|")[0])).not.toContain(n);
  await expect(as(null, "select * from search_people('محمد')")).rejects.toMatchObject({ code: "42501" });
  await db.exec("delete from private.searches");
  for (let i = 0; i < 40; i++) await as(user(1), "select 1 from search_people('زيد')");
  await expect(as(user(1), "select 1 from search_people('زيد')")).rejects.toMatchObject({ message: "rate_limited" });
});

it("صاحب الملف يغيّر اسمه والخادم يغيّر نوع حسابه، فيتحدث الفهرس دون خطأ صلاحية", async () => {
  await as(user(2), "update profiles set display_name = 'زكرياء الفرزدق'");
  expect(await search("search_people", "فرزدق")).toEqual(["زكرياء الفرزدق|null"]);
  await db.exec("grant usage on schema public to service_role; grant select, update on profiles to service_role; alter role service_role bypassrls");
  await db.transaction(async (tx) => {
    await tx.exec("set local role service_role");
    expect((await tx.query("update profiles set account_type = 'brand', onboarding_completed = true where id = $1", [user(2)])).affectedRows).toBe(1);
  });
});

it("الفهارس تُستخدم: لا مسح لجدول profiles", async () => {
  await db.exec("analyze profiles; set enable_seqscan = off");
  const plan = async (where) => (await db.query(`explain select f.id from profiles f where f.onboarding_completed and ${where}`)).rows.map(row => row["QUERY PLAN"]).join("\n");
  expect(await plan("private.search_grams(f.display_name) @> private.search_grams('فرزدق')")).toContain("profiles_search_grams_idx");
  const prefix = await plan(`private.normalize_search(f.display_name) collate "C" >= 'محمد' and private.normalize_search(f.display_name) collate "C" < 'محمد' || chr(1114111)
    order by private.normalize_search(f.display_name) collate "C", f.display_name, f.id limit 20`);
  expect(prefix).toContain("profiles_search_name_idx");
  expect(prefix).not.toContain("Sort");
  await db.exec("reset enable_seqscan");
});
