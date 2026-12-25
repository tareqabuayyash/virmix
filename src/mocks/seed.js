// بيانات ترحيب وهمية يعرضها التطبيق عند أول تشغيل
export const defaultProfile = { name: "مستخدم", bio: "مساحة شبابية • تفاعل حقيقي" };

export const seedPosts = () => ([
  {
    id: "seed-1",
    author: defaultProfile.name,
    type: "نقاش",
    text: "أهلاً بكم في النسخة التجريبية لـ VirMix. شو أول ميزة تتمنوها تكون موجودة في الريلز والدردشة؟",
    media: "",
    time: "الآن",
    likes: 1,
    liked: false,
    saved: true,
    comments: [{ author: "فريق VirMix", text: "سرعة التحميل والخصوصية أولاً." }]
  }
]);
