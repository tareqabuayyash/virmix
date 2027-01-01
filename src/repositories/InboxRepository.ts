// رسائل نصية خاصة: تُجلب بالدفعات، وعند تعطّل الشبكة تُستخدم النسخة المحلية.

const MAX_BODY = 2000;
const MAX_CACHED = 500;
const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const CURSOR = /^(\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,6})?(?:Z|\+00:00))\|([\w-]+)$/;

export type InboxMessage = {
  id: string;
  conversationId: string;
  senderId: string;
  body: string;
  idempotencyKey: string;
  createdAt: string;
  /** pending: بانتظار الشبكة. failed: رفضها الخادم. */
  status: "sent" | "pending" | "failed";
};

export type InboxPage = {
  /** الأحدث أولاً. الصفحة الأولى تتضمن أيضاً الرسائل التي لم تُرسل بعد. */
  items: InboxMessage[];
  nextCursor: string | null;
  source: "remote" | "local";
};

type MessageRow = {
  id: string;
  conversation_id: string;
  sender_id: string;
  body: string;
  idempotency_key: string;
  created_at: string;
};

type QueryResult = { data: unknown; error: { message: string } | null; status?: number };

interface Query extends PromiseLike<QueryResult> {
  eq(column: string, value: string): Query;
  or(filters: string): Query;
  order(column: string, options: { ascending: boolean }): Query;
  limit(count: number): Query;
  abortSignal(signal: AbortSignal): Query;
}

/** الجزء المستخدم من عميل Supabase. */
export interface InboxClient {
  rpc(fn: string, args: Record<string, unknown>): { abortSignal(signal: AbortSignal): PromiseLike<QueryResult> };
  /** النوع مبسّط لأن أنواع supabase-js أعمق من أن تُقارَن بنيوياً. */
  from(table: string): { select(columns: string): unknown };
}

export type InboxOptions = {
  userId: string;
  storage: Pick<Storage, "getItem" | "setItem" | "removeItem">;
  /** دون عميل يعمل المستودع محلياً فقط. */
  client?: InboxClient | null;
  timeoutMs?: number;
};

export class InboxError extends Error {
  readonly code: string;
  constructor(code: string) {
    super(code);
    this.name = "InboxError";
    this.code = code;
  }
}

/** عطل مؤقت: يُستخدم معه المسار المحلي بدل إظهار خطأ. */
class TransientError extends Error {}

/** ينظّف النص دون تغيير معناه: يبقي التشكيل والهمزات والأرقام والإيموجي. */
export function cleanArabicText(text: string): string {
  return text
    .replace(/\r\n?/g, "\n")
    // محارف تحكم وفراغات صفرية ومحارف قلب الاتجاه التي قد تُستخدم للتضليل
    .replace(/[^\P{Cc}\n\t]|\p{Cs}|[\u200B\u2060\uFEFF\u202A-\u202E\u2066-\u2069]/gu, "")
    // أشكال الحروف المنسوخة من PDF مثل ﻻ. تُستثنى الرموز مثل ﷺ
    .replace(/[\uFB50-\uFBFF\uFE70-\uFEFC]+/g, (s) => s.normalize("NFKC"))
    .normalize("NFC")
    .replace(/[^\S\n]+/g, " ")
    .replace(/ ?\n ?/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

export class InboxRepository {
  private readonly userId: string;
  private readonly storage: InboxOptions["storage"];
  private readonly client: InboxClient | null;
  private readonly timeoutMs: number;
  private readonly inFlight = new Map<string, { message: InboxMessage; result: Promise<InboxMessage> }>();

  constructor({ userId, storage, client = null, timeoutMs = 8000 }: InboxOptions) {
    this.userId = userId;
    this.storage = storage;
    this.client = client;
    this.timeoutMs = timeoutMs;
  }

  /** عند إعادة المحاولة مرّر idempotencyKey نفسه، فلا تتكرر الرسالة. */
  async send(conversationId: string, text: string, idempotencyKey: string = crypto.randomUUID()): Promise<InboxMessage> {
    const body = cleanArabicText(text);
    if (!body) throw new InboxError("empty_message");
    if ([...body].length > MAX_BODY) throw new InboxError("message_too_long");
    if (!UUID.test(idempotencyKey)) throw new InboxError("invalid_idempotency_key");
    const key = idempotencyKey.toLowerCase();

    const running = this.inFlight.get(key);
    const known = running?.message
      ?? this.read().find((m) => m.senderId === this.userId && m.idempotencyKey === key);
    if (known && (known.conversationId !== conversationId || known.body !== body)) {
      throw new InboxError("idempotency_key_reused");
    }
    if (running) return running.result;
    if (known?.status === "sent") return known;

    const message: InboxMessage = {
      id: `local-${key}`,
      conversationId,
      senderId: this.userId,
      body,
      idempotencyKey: key,
      createdAt: known?.createdAt ?? new Date().toISOString(),
      status: "pending"
    };
    const result = this.deliver(message).finally(() => this.inFlight.delete(key));
    this.inFlight.set(key, { message, result });
    return result;
  }

  /** الرسائل المعلّقة، الأقدم أولاً. للمراجعة قبل flushPending. */
  listPending(): InboxMessage[] {
    return this.read().filter((m) => m.status === "pending").sort(newestFirst).reverse();
  }

  /** يرسل المعلّق بالترتيب مرة واحدة، ويتوقف عند أول عطل مؤقت دون إعادة محاولة. */
  async flushPending(): Promise<{ sent: number; failed: number; pending: number }> {
    let sent = 0;
    let failed = 0;
    for (const m of this.listPending()) {
      try {
        const result = await this.send(m.conversationId, m.body, m.idempotencyKey);
        if (result.status === "pending") break;
        sent++;
      } catch {
        // رفضها الخادم وصارت failed، فلا توقف ما بعدها
        failed++;
      }
    }
    return { sent, failed, pending: this.listPending().length };
  }

  async list(conversationId: string, { cursor = null, limit = 20 }: { cursor?: string | null; limit?: number } = {}): Promise<InboxPage> {
    const size = Math.min(Math.max(Math.trunc(limit) || 20, 1), 50);
    const before = cursor === null ? null : parseCursor(cursor);

    try {
      const rows = await this.fetchPage(conversationId, before, size + 1);
      const page = rows.slice(0, size);
      this.save(page);
      const unsent = before ? [] : this.read().filter((m) => m.conversationId === conversationId && m.status !== "sent");
      return {
        items: [...unsent, ...page].sort(newestFirst),
        nextCursor: rows.length > size ? toCursor(page[size - 1]) : null,
        source: "remote"
      };
    } catch (error) {
      if (!(error instanceof TransientError)) throw error;
      const older = this.read()
        .filter((m) => m.conversationId === conversationId && (!before || newestFirst(before, m) < 0))
        .sort(newestFirst);
      const items = older.slice(0, size);
      return { items, nextCursor: older.length > size ? toCursor(items[size - 1]) : null, source: "local" };
    }
  }

  /** يحذف رسالة لم تُرسل من هذا الجهاز. المُرسلة لا تتأثر. */
  discard(idempotencyKey: string): void {
    const kept = this.read().filter((m) => m.status === "sent" || m.idempotencyKey !== idempotencyKey);
    try { this.storage.setItem(this.storageKey, JSON.stringify(kept)); } catch { /* تبقى ظاهرة ويُعاد الحذف */ }
  }

  /** تُستدعى عند تسجيل الخروج كي لا تبقى الرسائل على الجهاز. */
  clearLocal(): void {
    this.storage.removeItem(this.storageKey);
  }

  private async deliver(message: InboxMessage): Promise<InboxMessage> {
    const savedLocally = this.save([message]);
    try {
      const data = await this.request((client, signal) =>
        client.rpc("send_message_idempotent", {
          p_conversation_id: message.conversationId,
          p_body: message.body,
          p_idempotency_key: message.idempotencyKey
        }).abortSignal(signal)
      );
      const sent = fromRow(data as MessageRow);
      this.save([sent]);
      return sent;
    } catch (error) {
      if (!(error instanceof TransientError)) {
        this.save([{ ...message, status: "failed" }]);
        throw error;
      }
      if (!savedLocally) throw new InboxError("not_saved");
      return message;
    }
  }

  private async fetchPage(conversationId: string, before: Position | null, count: number): Promise<InboxMessage[]> {
    const data = await this.request((client, signal) => {
      const table = client.from("messages")
        .select("id,conversation_id,sender_id,body,idempotency_key,created_at") as Query;
      let query = table.eq("conversation_id", conversationId);
      if (before) {
        const older = `created_at.lt."${before.createdAt}"`;
        // معرّف الرسالة المحلية ليس UUID، فيكفي الوقت
        query = query.or(UUID.test(before.id) ? `${older},and(created_at.eq."${before.createdAt}",id.lt.${before.id})` : older);
      }
      return query
        .order("created_at", { ascending: false })
        .order("id", { ascending: false })
        .limit(count)
        .abortSignal(signal);
    });
    return (data as MessageRow[]).map(fromRow);
  }

  private async request(run: (client: InboxClient, signal: AbortSignal) => PromiseLike<QueryResult>): Promise<unknown> {
    if (!this.client) throw new TransientError("no_client");
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    let result: QueryResult;
    try {
      result = await Promise.race([
        run(this.client, controller.signal),
        new Promise<never>((_, reject) => {
          timer = setTimeout(() => {
            reject(new TransientError("timeout"));
            controller.abort();
          }, this.timeoutMs);
        })
      ]);
    } catch {
      throw new TransientError("network");
    } finally {
      clearTimeout(timer);
    }
    if (!result.error) return result.data;
    const status = result.status ?? 0;
    // 401 قد تعني انتهاء الجلسة: تبقى الرسالة معلّقة حتى تجديدها
    if (status === 0 || status === 401 || status === 408 || status === 429 || status >= 500) {
      throw new TransientError(result.error.message);
    }
    throw new InboxError(result.error.message);
  }

  private get storageKey(): string {
    return `virmix_inbox_v1:${this.userId}`;
  }

  private read(): InboxMessage[] {
    try {
      const list = JSON.parse(this.storage.getItem(this.storageKey) ?? "[]");
      return Array.isArray(list) ? list : [];
    } catch {
      return [];
    }
  }

  /** يستبدل النسخة السابقة من الرسالة نفسها. يعيد false إذا تعذّر الحفظ. */
  private save(messages: InboxMessage[]): boolean {
    const byKey = new Map(this.read().map((m) => [identity(m), m]));
    for (const m of messages) byKey.set(identity(m), m);
    const all = [...byKey.values()].sort(newestFirst);
    const unsent = all.filter((m) => m.status !== "sent");
    const sent = all.filter((m) => m.status === "sent").slice(0, MAX_CACHED);
    try {
      this.storage.setItem(this.storageKey, JSON.stringify([...unsent, ...sent]));
      return true;
    } catch {
      return false;
    }
  }
}

type Position = Pick<InboxMessage, "createdAt" | "id">;

const identity = (m: InboxMessage) => `${m.senderId}:${m.idempotencyKey}`;

/** يوحّد دقة الوقت (ملّي ثانية محلياً، ميكروثانية من الخادم) كي تصح مقارنته نصياً. */
const sortKey = ({ createdAt, id }: Position) => {
  const [seconds, fraction = ""] = createdAt.replace(/Z$|\+00:00$/, "").split(".");
  return `${seconds}.${fraction.padEnd(6, "0")}|${id}`;
};

const newestFirst = (a: Position, b: Position) => {
  const x = sortKey(a);
  const y = sortKey(b);
  return x < y ? 1 : x > y ? -1 : 0;
};

const toCursor = (m: Position) => `${m.createdAt}|${m.id}`;

function parseCursor(cursor: string): Position {
  const match = CURSOR.exec(cursor);
  if (!match) throw new InboxError("invalid_cursor");
  return { createdAt: match[1], id: match[2] };
}

const fromRow = (row: MessageRow): InboxMessage => ({
  id: row.id,
  conversationId: row.conversation_id,
  senderId: row.sender_id,
  body: row.body,
  idempotencyKey: row.idempotency_key,
  createdAt: row.created_at,
  status: "sent"
});
