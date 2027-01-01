import { readdirSync, readFileSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";
import { afterAll, beforeAll, expect, it } from "vitest";

const user = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const [A, B, C, D] = [1, 2, 3, 4].map(user);
const FILE = "20270125_classic_inbox.sql";
let db;
let keys = 0;
let old;
const apply = (name) => db.exec(readFileSync(`supabase/migrations/${name}`, "utf8"));
const as = (id, sql, params) => db.transaction(async (tx) => {
  await tx.query("select set_config('request.jwt.claims', $1, true)", [id ? JSON.stringify({ sub: id }) : ""]);
  await tx.exec(`set local role ${id ? "authenticated" : "anon"}`);
  return (await tx.query(sql, params)).rows;
});
const start = async (by, to) => (await as(by, "select start_direct_conversation($1) as id", [to]))[0].id;
const send = async (by, chat, body = "نص") => (await as(by, "select id, created_at::text as at from send_message_idempotent($1, $2, $3)", [chat, body, `00000000-0000-4000-9000-${String(++keys).padStart(12, "0")}`]))[0];
const inbox = async (by, folder = "inbox", ...rest) => (await as(by, `select my_inbox($1${rest.map((_, i) => `, $${i + 2}`).join("")}) as r`, [folder, ...rest]))[0].r;
const ids = async (by, folder) => (await inbox(by, folder)).threads.map(({ id }) => id);
const one = async (by, chat) => (await inbox(by, "inbox", 20, null, null, chat)).threads[0];
const read = async (by, chat, at) => (await as(by, "select mark_conversation_read($1, $2) as n", [chat, at]))[0].n;
const befriend = async (a, b) => {
  await as(a, "insert into friendships (requester_id, addressee_id) values ($1, $2)", [a, b]);
  await as(b, "update friendships set status = 'accepted' where requester_id = $1", [a]);
};
const addUsers = async () => {
  for (const [id, name, type] of [[A, "أحمد", "personal"], [B, "ليلى", "personal"], [C, "فاطمة", null], [D, "متجر", "merchant"]]) {
    await db.query("insert into auth.users values ($1, 'x')", [id]);
    await db.query("update profiles set display_name = $2, account_type = $3, onboarding_completed = true where id = $1", [id, name, type]);
  }
};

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
  for (const name of readdirSync("supabase/migrations").filter(each => each.endsWith(".sql") && each < FILE).sort()) await apply(name);
  await addUsers();
  old = { chat: await start(A, B), empty: await start(A, C) };
  await send(A, old.chat, "قديمة");
  await send(B, old.chat, "رد قديم");
  for (let i = 0; i < 2; i++) await apply(FILE);
}, 60000);
afterAll(() => db?.close());

it("المحادثات السابقة باقية في الوارد لغير الأصدقاء أيضاً، والفارغة عند من بدأها وحده", async () => {
  expect((await ids(A)).sort()).toEqual([old.chat, old.empty].sort());
  expect([await ids(B), await ids(C), (await db.query("select count(*)::int n from messages")).rows[0].n]).toEqual([[old.chat], [], 2]);
  expect(await one(B, old.chat)).toMatchObject({ last_preview: "رد قديم", last_mine: true, unread_count: 0, display_name: "أحمد", account_type: "personal" });
});

const clean = async () => {
  await db.exec("delete from conversations; delete from auth.users; delete from reports");
  await addUsers();
};

it("المجلد: الصديق والتاجر إلى الوارد، وغير الصديق إلى الطلبات", async () => {
  await clean();
  await befriend(A, B);
  const friend = await start(A, B);
  const stranger = await start(A, C);
  const shop = await start(A, D);
  expect([await ids(B), await ids(C, "requests")]).toEqual([[], []]);
  for (const chat of [friend, stranger, shop]) await send(A, chat);
  expect([await ids(B), await ids(C), await ids(C, "requests"), await ids(D)]).toEqual([[friend], [], [stranger], [shop]]);
  // المرسل لا يُقال له إن رسالته بين الطلبات
  expect(new Set(await ids(A))).toEqual(new Set([friend, stranger, shop]));
  expect((await inbox(C)).unread).toEqual({ inbox: 0, requests: 1 });
});

it("الطلب يخرج بالقبول أو بالرد أو بالصداقة، ولا يعود", async () => {
  await clean();
  const chats = [await start(A, C), await start(B, C), await start(D, C)];
  for (const [i, by] of [A, B, D].entries()) await send(by, chats[i]);
  await as(C, "select accept_message_request($1)", [chats[0]]);
  await send(C, chats[1], "أهلاً");
  expect([new Set(await ids(C)), await ids(C, "requests")]).toEqual([new Set(chats.slice(0, 2)), [chats[2]]]);
  await befriend(D, C);
  expect(await ids(C, "requests")).toEqual([]);
  await send(A, chats[0], "ثانية");
  expect((await ids(C))[0]).toBe(chats[0]);
  await expect(as(A, "select accept_message_request($1)", [chats[1]])).rejects.toMatchObject({ message: "not_a_member" });
});

it("غير المقروء يزيد عند المستقبل، ويصفّره الفتح، وما وصل بعد آخر ما ظهر يبقى", async () => {
  await clean();
  const chat = await start(A, D);
  const [first, , third] = [await send(A, chat, "1"), await send(A, chat, "2"), await send(A, chat, "  3\n\n سطر ")];
  expect([(await one(D, chat)).unread_count, (await one(A, chat)).unread_count]).toEqual([3, 0]);
  expect((await one(D, chat)).last_preview).toBe("3 سطر");
  expect([await read(D, chat, first.at), await read(D, chat, third.at), await read(D, chat, third.at)]).toEqual([2, 0, 0]);
  // غير العضو لا أثر له ولا يعرف شيئاً
  await send(A, chat);
  expect([await read(C, chat, "2999-01-01"), (await one(D, chat)).unread_count, await one(C, chat)]).toEqual([0, 1, undefined]);
  await send(D, chat, "رد");
  expect((await one(D, chat)).unread_count).toBe(0);
  expect((await one(A, chat)).unread_count).toBe(1);
});

it("الحالة خاصة بصاحبها: لا جدول يُقرأ، ولا رسائل لغير الأعضاء، ولا نداء من زائر", async () => {
  await clean();
  const chat = await start(A, D);
  await send(A, chat);
  await expect(as(A, "select * from private.conversation_states")).rejects.toMatchObject({ code: "42501" });
  expect(await as(C, "select * from messages")).toEqual([]);
  await expect(send(C, chat)).rejects.toMatchObject({ message: "not_a_member" });
  for (const call of ["my_inbox()", `mark_conversation_read('${chat}', now())`, `accept_message_request('${chat}')`]) await expect(as(null, `select ${call}`)).rejects.toMatchObject({ code: "42501" });
  await expect(inbox(A, "spam")).rejects.toMatchObject({ message: "invalid_folder" });
  const columns = (await db.query("select column_name c from information_schema.columns where table_name = 'conversation_members'")).rows.map(({ c }) => c);
  expect(columns).toEqual(["conversation_id", "user_id", "joined_at"]);
});

it("الحظر: تختفي عند الحاظر وشارتها، ولا إرسال في الاتجاهين، والمحظور لا يرى اسمه", async () => {
  await clean();
  const chat = await start(A, D);
  await send(A, chat);
  await as(D, "select block_user($1)", [A]);
  expect(await inbox(D)).toEqual({ threads: [], unread: { inbox: 0, requests: 0 } });
  expect(await one(A, chat)).toMatchObject({ display_name: null, avatar_url: null });
  for (const by of [A, D]) await expect(send(by, chat)).rejects.toMatchObject({ message: "not_allowed" });
  await as(D, "select unblock_user($1)", [A]);
  expect((await inbox(D)).unread.inbox).toBe(1);
});

it("حذف حساب يمحو معاينة رسائله وغير المقروء منها عند الطرف الآخر", async () => {
  await clean();
  const chat = await start(D, A);
  await send(D, chat, "من المتجر");
  await send(A, chat, "سر أحمد");
  expect((await one(D, chat)).last_preview).toBe("سر أحمد");
  await db.query("delete from auth.users where id = $1", [A]);
  expect(await one(D, chat)).toMatchObject({ last_preview: "من المتجر", last_mine: true, unread_count: 0, peer_id: null });
  expect((await db.query("select count(*)::int n from private.conversation_states")).rows[0].n).toBe(1);
});

it("صفحات القائمة بالمؤشر دون تكرار أو فقد، والأداء من الفهرس", async () => {
  await clean();
  await db.exec(`insert into auth.users select ('10000000-0000-4000-8000-' || lpad(g::text, 12, '0'))::uuid, 'x' from generate_series(1, 2000) g;
    insert into conversations (id, created_by, created_at) select ('20000000-0000-4000-8000-' || lpad(g::text, 12, '0'))::uuid, '${D}', now() - (g / 5) * interval '1 hour' from generate_series(1, 2000) g;
    insert into conversation_members (conversation_id, user_id) select ('20000000-0000-4000-8000-' || lpad(g::text, 12, '0'))::uuid, u from generate_series(1, 2000) g, lateral (values ('${D}'::uuid), (('10000000-0000-4000-8000-' || lpad(g::text, 12, '0'))::uuid)) v(u);
    analyze private.conversation_states;`);
  const seen = [];
  for (let cursor = [null, null]; seen.length < 120;) {
    const { threads } = await inbox(D, "inbox", 7, ...cursor);
    seen.push(...threads.map(({ id }) => id));
    cursor = [threads.at(-1).active_at, threads.at(-1).id];
  }
  expect(new Set(seen).size).toBe(seen.length);
  const plan = (await db.query(`explain select * from private.conversation_states s where s.user_id = '${D}' and s.folder = 'inbox' and s.last_message_at is not null
    and (s.last_message_at, s.conversation_id) < (now(), '${D}') order by s.last_message_at desc, s.conversation_id desc limit 20`)).rows.map(row => row["QUERY PLAN"]).join("\n");
  expect(plan).toContain("conversation_states_list_idx");
  expect(plan).not.toMatch(/Sort|Seq Scan/);
}, 30000);
