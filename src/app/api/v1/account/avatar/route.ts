// Settings › Account's photo for native clients, as the web's `uploadAvatar`/`removeAvatar` (src/server/actions/avatar.ts):
// PUT a multipart `photo` (JPEG, PNG or WebP under 1 MB; the app crops it to 512 px), DELETE to go back to the
// Google photo or the outline icon. Both answer the new `avatar` src.
import type { NextRequest } from "next/server";
import { revalidatePath } from "next/cache";
import { avatarSrc, setAvatar, uploadAvatarFile } from "@/server/avatar";
import { apiError, json, session } from "../../_lib";

export async function PUT(req: NextRequest) {
  const s = await session(req);
  if (s instanceof Response) return s;
  const form = await req.formData().catch(() => null);
  const error = await uploadAvatarFile(s.ctx.db, s.user.userId, form?.get("photo"));
  if (error) return apiError(400, error);
  revalidatePath("/", "layout");
  return json({ avatar: await avatarSrc(s.ctx.db, s.user.userId) });
}

export async function DELETE(req: NextRequest) {
  const s = await session(req);
  if (s instanceof Response) return s;
  await setAvatar(s.ctx.db, s.user.userId, null);
  revalidatePath("/", "layout");
  return json({ avatar: await avatarSrc(s.ctx.db, s.user.userId) });
}
