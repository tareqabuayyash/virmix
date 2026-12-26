// الصورة الشخصية: تُقص مربعة وتُصغَّر في المتصفح، فيُحذف معها موقع التصوير وبقية بيانات الملف.
const BUCKET = "avatars";
const SIZE = 256;
const MAX_INPUT_BYTES = 15 * 1024 * 1024;

const avatarError = (code) => Object.assign(new Error(code), { code });
const pathOf = (userId) => `${userId}/avatar.jpg`;

export function checkAvatarFile(file) {
  if (!/^image\/(jpeg|png|webp|heic|heif)$/.test(file.type)) return "avatar_type";
  if (file.size > MAX_INPUT_BYTES) return "avatar_size";
  return null;
}

/** أكبر مربع في وسط الصورة. */
export function cropSquare(width, height) {
  const side = Math.min(width, height);
  return { x: Math.round((width - side) / 2), y: Math.round((height - side) / 2), side };
}

export async function prepareAvatar(file) {
  const problem = checkAvatarFile(file);
  if (problem) throw avatarError(problem);
  let bitmap;
  try {
    bitmap = await createImageBitmap(file);
  } catch {
    throw avatarError("avatar_unreadable");
  }
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = SIZE;
  const context = canvas.getContext("2d");
  context.fillStyle = "#fff"; // خلفية الصور الشفافة
  context.fillRect(0, 0, SIZE, SIZE);
  const { x, y, side } = cropSquare(bitmap.width, bitmap.height);
  context.drawImage(bitmap, x, y, side, side, 0, 0, SIZE, SIZE);
  bitmap.close();
  const blob = await new Promise(resolve => canvas.toBlob(resolve, "image/jpeg", 0.85));
  if (!blob) throw avatarError("avatar_unreadable");
  return blob;
}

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
