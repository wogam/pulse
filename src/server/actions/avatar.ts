"use server";
// Settings › Account: upload or remove the avatar photo.
import { revalidatePath } from "next/cache";
import { currentUser, SIGNED_OUT } from "../auth";
import { setAvatar, uploadAvatarFile } from "../avatar";
import { getDb } from "../db";
import type { ActionResult } from "./journal";

export async function uploadAvatar(form: FormData): Promise<ActionResult> {
  const user = await currentUser();
  if (!user) return SIGNED_OUT;
  const error = await uploadAvatarFile(getDb(), user.userId, form.get("photo"));
  if (error) return { ok: false, error };
  revalidatePath("/", "layout");
  return { ok: true, data: undefined };
}

export async function removeAvatar(): Promise<ActionResult> {
  const user = await currentUser();
  if (!user) return SIGNED_OUT;
  await setAvatar(getDb(), user.userId, null);
  revalidatePath("/", "layout");
  return { ok: true, data: undefined };
}
