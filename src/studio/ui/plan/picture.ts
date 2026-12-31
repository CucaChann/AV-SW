/** The drawing's picture, small enough to be kept with the plan in the browser. */

/** Pixels, and letters of the data address. The browser keeps about five million letters for all rooms together. */
export const KEPT = { side: 1600, letters: 350 * 1024 };

/** What to try, from good to small. */
const TRIES = [1, 0.8, 0.64, 0.5, 0.38, 0.28].flatMap((share) => [0.82, 0.6, 0.42].map((quality) => ({ share, quality })));

const load = (address: string) =>
  new Promise<HTMLImageElement>((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error("The picture can't be drawn"));
    image.src = address;
  });

/** A smaller copy as a data address; the same one when it is small already, and null when nothing gets it small enough. */
export async function smallPicture(address: string): Promise<string | null> {
  const image = await load(address);
  const { naturalWidth: width, naturalHeight: height } = image;
  const largest = Math.min(1, KEPT.side / Math.max(width, height, 1));
  if (largest === 1 && address.length <= KEPT.letters) return address;
  const canvas = document.createElement("canvas");
  for (const { share, quality } of TRIES) {
    canvas.width = Math.max(1, Math.round(width * largest * share));
    canvas.height = Math.max(1, Math.round(height * largest * share));
    const context = canvas.getContext("2d");
    if (!context) return null;
    context.imageSmoothingQuality = "high";
    // Paper is white where the picture has holes.
    context.fillStyle = "#fff";
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.drawImage(image, 0, 0, canvas.width, canvas.height);
    const small = canvas.toDataURL("image/webp", quality);
    // Browsers that can't write WebP give a PNG, which is larger than a JPEG here.
    const kept = small.startsWith("data:image/webp") ? small : canvas.toDataURL("image/jpeg", quality);
    if (kept.length <= KEPT.letters) return kept;
    await new Promise((resolve) => setTimeout(resolve, 0));
  }
  return null;
}
