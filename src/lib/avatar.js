// الصورة الشخصية والغلاف: تُقصّ الصورة وتُصغَّر في المتصفح، فيُحذف معها موقع التصوير وبقية بيانات الملف.
const BUCKET = "avatars";
const SIZE = 256;
/** لحقول اختيار الملف. الآيفون يحوّل HEIC إلى JPEG تلقائياً عند هذه القائمة. */
export const PHOTO_TYPES = "image/png,image/jpeg,image/webp";
const MAX_INPUT_BYTES = 15 * 1024 * 1024;

const avatarError = (code) => Object.assign(new Error(code), { code });
const pathOf = (userId) => `${userId}/avatar.jpg`;

export function checkAvatarFile(file) {
  if (!/^image\/(jpeg|png|webp)$/.test(file.type)) return "avatar_type";
  if (file.size > MAX_INPUT_BYTES) return "avatar_size";
  return null;
}

/** أكبر مستطيل بنسبة ratio (العرض إلى الارتفاع) في وسط الصورة. */
export function cropTo(width, height, ratio) {
  const w = Math.min(width, height * ratio);
  const h = w / ratio;
  return { x: Math.round((width - w) / 2), y: Math.round((height - h) / 2), width: Math.round(w), height: Math.round(h) };
}

async function prepare(file, width, height) {
  const problem = checkAvatarFile(file);
  if (problem) throw avatarError(problem);
  let bitmap;
  try {
    bitmap = await createImageBitmap(file);
  } catch {
    throw avatarError("avatar_unreadable");
  }
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext("2d");
  context.fillStyle = "#fff"; // خلفية الصور الشفافة
  context.fillRect(0, 0, width, height);
  const crop = cropTo(bitmap.width, bitmap.height, width / height);
  context.drawImage(bitmap, crop.x, crop.y, crop.width, crop.height, 0, 0, width, height);
  bitmap.close();
  const blob = await new Promise(resolve => canvas.toBlob(resolve, "image/jpeg", 0.85));
  if (!blob) throw avatarError("avatar_unreadable");
  return blob;
}

export const prepareAvatar = (file) => prepare(file, SIZE, SIZE);
export const prepareCover = (file) => prepare(file, 1200, 400);

/** يرفع الصورة ويعيد رابطها. ?v يكسر الكاش لأن المسار ثابت لكل حساب. */
export async function uploadAvatar(client, userId, blob, now = Date.now) {
  const files = client.storage.from(BUCKET);
  const { error } = await files.upload(pathOf(userId), blob, { contentType: "image/jpeg", upsert: true });
  if (error) throw avatarError("avatar_upload");
  return `${files.getPublicUrl(pathOf(userId)).data.publicUrl}?v=${now()}`;
}

export const removeAvatar = (client, userId) => client.storage.from(BUCKET).remove([pathOf(userId)]);

/** لا يُعرض إلا رابط https من مجلد الصور في Supabase، فلا يصبح الحقل وسيلة لتتبّع أو تحميل خارجي. */
export function safeAvatarUrl(value) {
  try {
    const url = new URL(value);
    const local = url.hostname === "localhost";
    return (url.protocol === "https:" || local) && url.pathname.includes(`/storage/v1/object/public/${BUCKET}/`) ? url.href : null;
  } catch { return null; }
}
