import { readdirSync, readFileSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";
import { afterAll, beforeAll, beforeEach, expect, it } from "vitest";

const user = (n) => `00000000-0000-4000-8000-00000000000${n}`;
const key = (n) => `00000000-0000-4000-9000-${String(n).padStart(12, "0")}`;
const [A, B, C] = [1, 2, 3].map(user);
const FILE = "20270117_text_image_messaging.sql";
let db;
let added;
let chat;
const apply = (name) => db.exec(readFileSync(`supabase/migrations/${name}`, "utf8"));
const as = (id, sql, params) => db.transaction(async (tx) => {
  await tx.query("select set_config('request.jwt.claims', $1, true)", [id ? JSON.stringify({ sub: id }) : ""]);
  await tx.exec(`set local role ${id ? "authenticated" : "anon"}`);
  return (await tx.query(sql, params)).rows;
});
const prepare = async (by, n, to = chat) => (await as(by, "select prepare_message_image($1, $2) as path", [to, key(n)]))[0].path;
const upload = (by, path) => as(by, "insert into storage.objects (bucket_id, name) values ('message-images', $1)", [path]);
const sendImage = async (by, n, body = "", to = chat) => (await as(by, "select * from send_image_message($1, $2, $3)", [to, body, key(n)]))[0];
const sendText = async (by, n, body = "نص", to = chat) => (await as(by, "select * from send_message_idempotent($1, $2, $3)", [to, body, key(n)]))[0];
const files = async (by) => (await as(by, "select name from storage.objects where bucket_id = 'message-images'")).map(({ name }) => name);
const block = (by, target) => as(by, "select block_user($1)", [target]);
async function image(by, n, body) {
  const path = await prepare(by, n);
  await upload(by, path);
  return { path, message: await sendImage(by, n, body) };
}
const snapshot = async () => {
  const queries = {
    functions: "select p.oid::regprocedure::text n, pg_get_functiondef(p.oid) d, p.proacl::text a from pg_proc p join pg_namespace s on s.oid = p.pronamespace where s.nspname in ('public','private') and p.prokind = 'f'",
    policies: "select * from pg_policies",
    triggers: "select pg_get_triggerdef(oid) d from pg_trigger where not tgisinternal",
    tables: "select c.oid::regclass::text t, c.relacl::text a, c.relrowsecurity r from pg_class c join pg_namespace s on s.oid = c.relnamespace where s.nspname in ('public','private','storage')",
    columns: "select attrelid::regclass::text t, attname, atttypid, attacl::text a from pg_attribute a join pg_class c on c.oid = a.attrelid join pg_namespace s on s.oid = c.relnamespace where s.nspname in ('public','private','storage') and attnum > 0",
    constraints: "select conrelid::regclass::text t, conname, pg_get_constraintdef(oid) d from pg_constraint",
    buckets: "select * from storage.buckets"
  };
  return Object.fromEntries(await Promise.all(Object.entries(queries).map(async ([name, sql]) => [name, (await db.query(sql)).rows.map(row => JSON.stringify(row))])));
};

beforeAll(async () => {
  db = new PGlite();
  await db.exec(`create role anon; create role authenticated; create role service_role; create schema auth; create table auth.users (id uuid primary key, email text);
    create function auth.uid() returns uuid language sql stable as $$ select (nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'sub')::uuid $$;
    create schema storage; create table storage.buckets (id text primary key, name text, public boolean, file_size_limit bigint, allowed_mime_types text[]);
    create table storage.objects (id uuid default gen_random_uuid(), bucket_id text, name text, unique (bucket_id, name)); alter table storage.objects enable row level security;
    create function storage.foldername(name text) returns text[] language sql as $$ select string_to_array(name, '/') $$;
    grant usage on schema auth, public, storage to anon, authenticated; grant all on storage.objects to anon, authenticated;
    alter default privileges in schema public grant all on tables to anon, authenticated;
    alter default privileges in schema public grant execute on functions to anon, authenticated;`);
  for (const name of readdirSync("supabase/migrations").filter(each => each.endsWith(".sql") && each < FILE).sort()) await apply(name);
  const before = await snapshot();
  for (let i = 0; i < 2; i++) await apply(FILE);
  const after = await snapshot();
  added = Object.fromEntries(Object.entries(before).map(([name, rows]) => [name, { lost: rows.filter(row => !after[name].includes(row)).length, more: after[name].length - rows.length }]));
}, 60000);
afterAll(() => db?.close());
beforeEach(async () => {
  await db.exec("delete from public.conversations; delete from auth.users; delete from reports; delete from storage.objects");
  for (const id of [A, B, C]) {
    await db.query("insert into auth.users values ($1, 'x')", [id]);
    await db.query("insert into profiles (id, display_name, onboarding_completed) values ($1, 'س', true) on conflict (id) do update set onboarding_completed = true", [id]);
  }
  const { rows: [{ k }] } = await db.query("select private.profile_key($1) k", [B]);
  chat = (await as(A, "select start_profile_chat($1) as id", [k]))[0].id;
});

it("إضافة فقط: لا شيء سابق تغيّر أو حُذف", () => {
  expect(Object.values(added).map(({ lost }) => lost)).toEqual(Object.values(added).map(() => 0));
  expect([added.triggers.more, added.policies.more, added.functions.more, added.buckets.more]).toEqual([1, 4, 8, 1]);
});

it("المجلد خاص، JPEG حتى ميغابايت، ولا فيديو أو صوت", async () => {
  const { rows: [bucket] } = await db.query("select * from storage.buckets where id = 'message-images'");
  expect(bucket).toMatchObject({ public: false, allowed_mime_types: ["image/jpeg"] });
  expect(Number(bucket.file_size_limit)).toBe(1048576);
});

it("صورة بنص أو دونه، مرة واحدة مهما أُعيد الإرسال، ويقرؤها الطرفان وحدهما", async () => {
  const { path, message } = await image(A, 1);
  expect([path, message.body]).toEqual([`${A}/${chat}/${key(1)}.jpg`, "📷 صورة"]);
  expect((await sendImage(A, 1)).id).toBe(message.id);
  expect((await image(A, 2, "  شوف  ")).message.body).toBe("شوف");
  await expect(sendImage(A, 1, "نص آخر")).rejects.toMatchObject({ message: "idempotency_key_reused" });
  // اسم غير متوقع في المجلد يُرفض دون خطأ
  await db.exec("insert into storage.objects (bucket_id, name) values ('message-images', 'x/y'), ('message-images', 'a.jpg')");
  expect([(await files(A)).length, (await files(B)).length, await files(C)]).toEqual([2, 2, []]);
  for (const [by, count] of [[A, 2], [B, 2], [C, 0]]) expect(await as(by, "select * from message_images")).toHaveLength(count);
});

it("لا رفع دون حجز، ولا إلى مسار غيرك، ولا إرسال دون ملف", async () => {
  await expect(upload(A, `${A}/${chat}/${key(1)}.jpg`)).rejects.toMatchObject({ code: "42501" });
  const path = await prepare(A, 1);
  for (const name of [path.replace(A, B), path.replace(".jpg", ".mp4"), `${path}/x`, path.replace(key(1), key(2))]) await expect(upload(A, name)).rejects.toMatchObject({ code: "42501" });
  await expect(upload(B, path)).rejects.toMatchObject({ code: "42501" });
  await expect(sendImage(A, 1)).rejects.toMatchObject({ message: "image_missing" });
  await upload(A, path);
  // مرفوعة ولم تُرسل: لا يراها الطرف الآخر
  expect(await files(B)).toEqual([]);
  await as(B, "delete from storage.objects where name = $1", [path]);
  await as(A, "update storage.objects set name = 'x' where name = $1", [path]);
  expect(await files(A)).toEqual([path]);
  await as(A, "delete from storage.objects where name = $1", [path]);
  expect(await files(A)).toEqual([]);
});

it("غير العضو والزائر: لا شيء", async () => {
  await expect(prepare(C, 1)).rejects.toMatchObject({ code: "PT403", message: "not_a_member" });
  await expect(sendImage(C, 1)).rejects.toMatchObject({ message: "not_a_member" });
  for (const call of [`prepare_message_image('${chat}', '${key(1)}')`, `send_image_message('${chat}', 'x', '${key(1)}')`, `report_image_message('${key(1)}', 'spam')`]) await expect(as(null, `select ${call}`)).rejects.toMatchObject({ code: "42501" });
  for (const sql of ["select * from private.message_uploads", "insert into message_images values (gen_random_uuid())", "delete from message_images", `select private.can_write_conversation('${chat}')`]) await expect(as(A, sql)).rejects.toMatchObject({ code: "42501" });
});

it("الحظر في أي اتجاه يمنع الحجز والرفع والإرسال من الطرفين", async () => {
  for (const [by, target] of [[A, B], [B, A]]) {
    await db.exec("delete from user_blocks");
    const path = await prepare(A, 1);
    await block(by, target);
    for (const each of [A, B]) {
      await expect(prepare(each, 5)).rejects.toMatchObject({ code: "PT403", message: "not_allowed" });
      await expect(sendText(each, 6)).rejects.toMatchObject({ message: "not_allowed" });
    }
    await expect(upload(A, path)).rejects.toMatchObject({ code: "42501" });
    await expect(sendImage(A, 1)).rejects.toMatchObject({ message: "not_allowed" });
  }
});

it("من حظر لا يرى صور المحادثة، كرسائلها", async () => {
  await image(A, 1);
  await block(B, A);
  expect([await files(B), await as(B, "select * from message_images"), await as(B, "select * from messages")]).toEqual([[], [], []]);
});

it("الحدود: 20 صورة و500 رسالة يومياً، وحذف الملف لا يعيد الحد", async () => {
  for (let n = 1; n <= 20; n++) await prepare(A, n);
  await prepare(A, 20);
  await expect(prepare(A, 21)).rejects.toMatchObject({ code: "PT403", message: "image_limit" });
  await prepare(B, 22);
  await db.query("insert into messages (conversation_id, sender_id, body, idempotency_key, created_at) select $1, $2, 'x', gen_random_uuid(), now() - interval '1 hour' from generate_series(1, 500)", [chat, B]);
  await expect(sendText(B, 30)).rejects.toMatchObject({ code: "PT403", message: "daily_limit" });
  await sendText(A, 31);
});

it("النص: 2000 حرف على الخادم أيضاً، مع الصورة ودونها", async () => {
  await sendText(A, 1, "ن".repeat(2000));
  await expect(sendText(A, 2, "ن".repeat(2001))).rejects.toMatchObject({ code: "23514" });
  await upload(A, await prepare(A, 3));
  await expect(sendImage(A, 3, "ن".repeat(2001))).rejects.toMatchObject({ code: "23514" });
});

it("البلاغ يحمل مسار الصورة، ولا يُقبل من غير عضو أو عن رسالتك", async () => {
  const { path, message } = await image(A, 1, "مسيء");
  const report = (by) => as(by, "select report_image_message($1, 'sexual')", [message.id]);
  await expect(report(C)).rejects.toMatchObject({ message: "message_not_found" });
  await expect(report(A)).rejects.toMatchObject({ message: "own_content" });
  await report(B);
  expect((await db.query("select target_type, snapshot from reports")).rows).toEqual([{ target_type: "message", snapshot: `مسيء\nimage: ${path}` }]);
});

it("محادثة واحدة لكل شخصين مهما تكرر الفتح", async () => {
  const k = (await db.query("select private.profile_key($1) k", [A])).rows[0].k;
  expect((await as(B, "select start_profile_chat($1) as id", [k]))[0].id).toBe(chat);
});
