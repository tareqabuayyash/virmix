// أي زر يظهر لأي حساب: الشخصي يُصادَق، والتاجر والمنشئ والعلامة يُتابَعون. الخادم يفرض القاعدة نفسها (20270124).
const FOLLOWED = ["merchant", "creator", "brand"];

/** "follow" أو "friend"، أو null لمن لم يختر نوعه بعد (أو خادم قبل الهجرة): يقبل الاثنين كما كان. */
export const relationKind = (accountType) => (FOLLOWED.includes(accountType) ? "follow" : accountType === "personal" ? "friend" : null);

/**
 * الأزرار الظاهرة في ملف شخص. علاقة سابقة من النوع الآخر يبقى زرها حتى تُنهى، وإلا علقت بلا مخرج.
 * @param {{ isFollowing?: boolean, friendshipStatus?: string } | null} state
 */
export function relationActions(accountType, state) {
  const kind = relationKind(accountType);
  return [
    ...(kind !== "friend" || state?.isFollowing ? ["follow"] : []),
    ...(kind !== "follow" || (state?.friendshipStatus ?? "none") !== "none" ? ["friend"] : [])
  ];
}

/**
 * زر المقترحات: واحد لكل شخص، واثنان للطلب الوارد. من لم يختر نوعه يُصادَق.
 * relation: none أو following أو pending_sent أو pending_received أو friends.
 * next: الحالة بعد نجاح الضغطة. run: اسم الفعل في createSuggestions. الأصدقاء دون فعل: الإزالة من الملف نفسه بتأكيد.
 */
export function suggestionButtons({ account_type: type, relation }) {
  if (relationKind(type) === "follow") {
    return relation === "following" ? [{ run: "unfollow", label: "متابَع", on: true, next: "none" }] : [{ run: "follow", label: "متابعة", next: "following" }];
  }
  if (relation === "friends") return [{ run: null, label: "أصدقاء", on: true }];
  if (relation === "pending_sent") return [{ run: "end", label: "تم الإرسال", title: "إلغاء طلب الصداقة", on: true, next: "none" }];
  if (relation === "pending_received") return [{ run: "accept", label: "قبول", next: "friends" }, { run: "end", label: "رفض", quiet: true, next: "none" }];
  return [{ run: "request", label: "إضافة صديق", next: "pending_sent" }];
}
