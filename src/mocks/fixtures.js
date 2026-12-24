// بيانات وهمية للاختبارات فقط، لا يستوردها التطبيق
export const mockProfile = { name: "مستخدم تجريبي", bio: "نبذة وهمية" };

export const mockPosts = [
  {
    id: "mock-post", author: "مستخدم تجريبي", type: "منشور", text: "منشور وهمي",
    media: "https://example.com/photo.jpg", time: "10:00 ص",
    likes: 0, liked: false, saved: false, comments: []
  },
  {
    id: "mock-reel", author: "حساب وهمي", type: "ريلز", text: "ريل وهمي",
    media: "https://example.com/clip.mp4", time: "10:05 ص",
    likes: 3, liked: true, saved: true,
    comments: [{ author: "مستخدم تجريبي", text: "تعليق وهمي" }]
  }
];

export const mockBackup = { profile: mockProfile, posts: mockPosts };
