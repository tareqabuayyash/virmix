// اسم المستخدم والتفاصيل الاختيارية (هجرة 20261230). منفصلة عن profiles.
const TIMEOUT_MS = 6000;
export const MIN_AGE = 13;

const codeError = (code) => Object.assign(new Error(code), { code });

/** يقبل "@Sara_1 " ويعيد "sara_1". */
export const normalizeUsername = (input) => input.trim().replace(/^@/, "").toLowerCase();

/** مطابق لقيد الجدول usernames. */
export const isUsername = (name) => /^[a-z][a-z0-9_]{2,19}$/.test(name);

/** آخر تاريخ ميلاد مقبول، بصيغة YYYY-MM-DD. */
export function latestBirthDate(now = new Date()) {
  const date = new Date(Date.UTC(now.getUTCFullYear() - MIN_AGE, now.getUTCMonth(), now.getUTCDate()));
  return date.toISOString().slice(0, 10);
}

/** الفارغ يصبح null كي يُمسح من الخادم. */
export function cleanDetails({ birthDate, country, region }, now) {
  if (birthDate && (birthDate < "1900-01-01" || birthDate > latestBirthDate(now))) throw codeError("birth_date");
  const place = region.replace(/[\u0001-\u001F\u007F\u202A-\u202E\u2066-\u2069]+/g, " ").trim();
  return {
    birth_date: birthDate || null,
    country: country || null,
    region: [...place].slice(0, 60).join("") || null
  };
}

// PostgREST: الدالة أو الجدول غير موجود، أي أن الهجرة لم تُطبَّق بعد
const isMissing = (error) => ["PGRST202", "PGRST205", "42P01"].includes(error?.code);

/** لا يحتاج جلسة. unknown: تعذّر السؤال، فلا يُمنع التسجيل بسببه. */
export async function usernameStatus(client, name) {
  try {
    const { data, error } = await client.rpc("username_available", { candidate: name })
      .abortSignal(AbortSignal.timeout(TIMEOUT_MS));
    if (error || typeof data !== "boolean") return "unknown";
    return data ? "available" : "taken";
  } catch { return "unknown"; }
}

export function createAccountRemote(client, userId) {
  async function run(query) {
    const { data, error } = await query.abortSignal(AbortSignal.timeout(TIMEOUT_MS));
    if (!error) return data;
    if (isMissing(error)) throw codeError("not_ready");
    if (error.message === "username_taken" || error.message === "username_already_set") throw codeError(error.message);
    throw codeError("network");
  }
  return {
    async username() {
      const row = await run(client.from("usernames").select("username").eq("user_id", userId).maybeSingle());
      return row?.username ?? null;
    },
    claimUsername: (name) => run(client.rpc("claim_username", { candidate: name })),
    details: () => run(client.from("account_details").select("birth_date,country,region").eq("user_id", userId).maybeSingle()),
    saveDetails: (details) => run(client.from("account_details").upsert({ user_id: userId, ...details }))
  };
}
