// الصورة الشخصية والغلاف: تُقصّ الصورة وتُصغَّر في المتصفح، فيُحذف معها موقع التصوير وبقية بيانات الملف.
const BUCKET = "avatars";
const COVER_BUCKET = "covers";
const SIZE = 256;
/** لحقول اختيار الملف. الآيفون يحوّل HEIC إلى JPEG تلقائياً عند هذه القائمة. */
export const PHOTO_TYPES = "image/png,image/jpeg,image/webp";
const POST_SIDE = 1280;
const POST_BYTES = 250 * 1024;
/** صورة الرسالة: هدف الضغط، والحد الذي يفرضه الخادم (20270117). */
const MESSAGE_SIDE = 1600;
const MESSAGE_BYTES = 400 * 1024;
const MESSAGE_MAX_BYTES = 1024 * 1024;
const MAX_INPUT_BYTES = 15 * 1024 * 1024;

const avatarError = (code) => Object.assign(new Error(code), { code });
const pathOf = (userId) => `${userId}/avatar.jpg`;
const coverPathOf = (userId) => `${userId}/cover.jpg`;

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

async function openImage(file) {
  const problem = checkAvatarFile(file);
  if (problem) throw avatarError(problem);
  try {
    return await createImageBitmap(file);
  } catch {
    throw avatarError("avatar_unreadable");
  }
}

function draw(bitmap, crop, width, height) {
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext("2d");
  context.fillStyle = "#fff"; // خلفية الصور الشفافة
  context.fillRect(0, 0, width, height);
  context.drawImage(bitmap, crop.x, crop.y, crop.width, crop.height, 0, 0, width, height);
  bitmap.close();
  return canvas;
}

async function toJpeg(canvas, quality) {
  const blob = await new Promise(resolve => canvas.toBlob(resolve, "image/jpeg", quality));
  if (!blob) throw avatarError("avatar_unreadable");
  return blob;
}

async function prepare(file, width, height) {
  const bitmap = await openImage(file);
  return toJpeg(draw(bitmap, cropTo(bitmap.width, bitmap.height, width / height), width, height), 0.85);
}

/** كاملة دون قص، وبجودة أقل حتى تصل إلى الحجم المطلوب أو آخر درجة. */
async function shrink(file, side, bytes) {
  const bitmap = await openImage(file);
  const { width, height } = bitmap;
  const scale = Math.min(1, side / Math.max(width, height));
  const canvas = draw(bitmap, { x: 0, y: 0, width, height }, Math.max(1, Math.round(width * scale)), Math.max(1, Math.round(height * scale)));
  let blob;
  for (const quality of [0.82, 0.65, 0.45]) {
    blob = await toJpeg(canvas, quality);
    if (blob.size <= bytes) break;
  }
  return blob;
}

/** صورة رسالة خاصة، JPEG دون موقع التصوير أو بيانات الملف. */
export async function prepareMessageImage(file) {
  const blob = await shrink(file, MESSAGE_SIDE, MESSAGE_BYTES);
  if (blob.size > MESSAGE_MAX_BYTES) throw avatarError("avatar_size");
  return blob;
}

/** صورة تعليق، JPEG دون موقع التصوير. الحد 512 كيلوبايت يفرضه الخادم أيضاً (20270122). */
export async function prepareCommentImage(file) {
  const blob = await shrink(file, POST_SIDE, POST_BYTES);
  if (blob.size > 512 * 1024) throw avatarError("avatar_size");
  return blob;
}

/** صورة منشور كاملة دون قص، بصيغة data: لأن المنشورات محفوظة في localStorage ومساحته نحو 5 ميغابايت. */
export async function preparePostImage(file) {
  const blob = await shrink(file, POST_SIDE, POST_BYTES);
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(avatarError("avatar_unreadable"));
    reader.readAsDataURL(blob);
  });
}

export const prepareAvatar = (file) => prepare(file, SIZE, SIZE);
export const prepareCover = (file) => prepare(file, 1200, 400);

/** يرفع الصورة ويعيد رابطها. ?v يكسر الكاش لأن المسار ثابت لكل حساب. */
async function upload(client, bucket, path, blob, code, now) {
  const files = client.storage.from(bucket);
  const { error } = await files.upload(path, blob, { contentType: "image/jpeg", upsert: true });
  // السبب الأصلي يبقى للسجل، والمستخدم يرى رسالة واحدة واضحة
  if (error) throw Object.assign(avatarError(code), { cause: error });
  return `${files.getPublicUrl(path).data.publicUrl}?v=${now()}`;
}

export const uploadAvatar = (client, userId, blob, now = Date.now) =>
  upload(client, BUCKET, pathOf(userId), blob, "avatar_upload", now);
export const uploadCover = (client, userId, blob, now = Date.now) =>
  upload(client, COVER_BUCKET, coverPathOf(userId), blob, "cover_upload", now);

export const removeAvatar = (client, userId) => client.storage.from(BUCKET).remove([pathOf(userId)]);
export const removeCover = (client, userId) => client.storage.from(COVER_BUCKET).remove([coverPathOf(userId)]);

/** لا يُعرض إلا رابط https من مجلد الصور في Supabase، فلا يصبح الحقل وسيلة لتتبّع أو تحميل خارجي. */
function safeUrl(value, bucket) {
  try {
    const url = new URL(value);
    const local = url.hostname === "localhost";
    return (url.protocol === "https:" || local) && url.pathname.includes(`/storage/v1/object/public/${bucket}/`) ? url.href : null;
  } catch { return null; }
}
export const safeAvatarUrl = (value) => safeUrl(value, BUCKET);
export const safeCoverUrl = (value) => safeUrl(value, COVER_BUCKET);
