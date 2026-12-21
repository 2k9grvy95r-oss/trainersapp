// Podium photos are in the public storage bucket "tournament-photos", path "<tournament id>/<series id>-<time>.jpg".
export const PHOTO_BUCKET = "tournament-photos";

export const photoUrl = (supabaseUrl: string, path: string | null | undefined) =>
  path ? `${supabaseUrl}/storage/v1/object/public/${PHOTO_BUCKET}/${path}` : null;

export const photoPath = (tournamentId: string, seriesId: string, at = Date.now()) => `${tournamentId}/${seriesId}-${at}.jpg`;

/** Make a photo smaller (longest side `max` pixels) as JPEG before uploading it, so a phone photo stays small. */
export async function shrinkPhoto(file: File, max = 1600): Promise<Blob> {
  const bitmap = await createImageBitmap(file);
  const scale = Math.min(1, max / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(bitmap.width * scale);
  canvas.height = Math.round(bitmap.height * scale);
  canvas.getContext("2d")!.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();
  return new Promise((resolve, reject) => canvas.toBlob((b) => (b ? resolve(b) : reject(new Error("Foto kon niet gelezen worden"))), "image/jpeg", 0.85));
}
