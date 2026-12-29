import { z } from "zod";

// شكل البيانات الذي يعتمد عليه التطبيق. للاختبارات فقط، ولا يُحمَّل في المتصفح.
const requiredText = z.string().trim().min(1);

export const commentSchema = z.object({ author: requiredText, text: requiredText });

export const postSchema = z.object({
  id: requiredText,
  author: requiredText,
  type: z.enum(["منشور", "ريلز", "نقاش"]),
  text: z.string().max(600),
  media: z.union([z.literal(""), z.url({ protocol: /^https?$/ }), z.string().startsWith("data:image/jpeg;base64,")]),
  time: z.string(),
  likes: z.number().int().nonnegative(),
  liked: z.boolean(),
  saved: z.boolean(),
  comments: z.array(commentSchema)
});

export const profileSchema = z.object({
  name: requiredText.max(40),
  bio: z.string().max(120)
});

export const backupSchema = z.object({ profile: profileSchema, posts: z.array(postSchema) });
