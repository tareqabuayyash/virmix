// تخزين المختبر: بادئة خاصة فوق localStorage، فلا يقرأ أو يكتب مفاتيح الموقع.
// تبدأ بـ virmix_ كي يشملها "مسح بيانات الجهاز" في الإعدادات.
export const LAB_PREFIX = "virmix_lab:";

export const createLabStorage = (storage) => ({
  getItem: (key) => storage.getItem(LAB_PREFIX + key),
  setItem: (key, value) => storage.setItem(LAB_PREFIX + key, value),
  removeItem: (key) => storage.removeItem(LAB_PREFIX + key)
});
