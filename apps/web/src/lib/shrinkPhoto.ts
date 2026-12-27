/** A picture larger than this is made smaller before it is sent. */
const SHRINK_OVER_BYTES = 2 * 1024 * 1024;
/** Enough to read the small print of an A4 page. */
const LONGEST_SIDE = 2600;
const QUALITY = 0.85;

export function isPhoto(file: File): boolean {
  return file.type === "image/jpeg" || file.type === "image/png" || /\.(jpe?g|png)$/i.test(file.name);
}

/**
 * A phone's photo at a size worth sending. Phones take 4 to 12 MB a picture, over what a paper
 * may be, and an owner cannot be asked to make one smaller. A paper of any other kind, a small
 * picture and one this browser cannot read are sent as they are, for the server to judge.
 */
export async function shrinkPhoto(file: File): Promise<File> {
  if (!isPhoto(file) || file.size <= SHRINK_OVER_BYTES || typeof createImageBitmap !== "function") return file;
  try {
    // Turned the way the photo was taken: the picture we send carries no turn mark of its own.
    const picture = await createImageBitmap(file, { imageOrientation: "from-image" });
    const scale = Math.min(1, LONGEST_SIDE / Math.max(picture.width, picture.height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(picture.width * scale);
    canvas.height = Math.round(picture.height * scale);
    const pen = canvas.getContext("2d");
    if (!pen) return file;
    // A PNG may be clear where a JPEG would be black.
    pen.fillStyle = "white";
    pen.fillRect(0, 0, canvas.width, canvas.height);
    pen.drawImage(picture, 0, 0, canvas.width, canvas.height);
    picture.close();
    const smaller = await new Promise<Blob | null>((done) => canvas.toBlob(done, "image/jpeg", QUALITY));
    if (!smaller || smaller.size >= file.size) return file;
    return new File([smaller], file.name.replace(/\.[^.]*$/, "") + ".jpg", { type: "image/jpeg" });
  } catch {
    return file;
  }
}
