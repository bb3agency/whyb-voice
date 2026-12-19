/**
 * A picture a person chose, made ready for a WhatsApp profile: the middle square of it, 640
 * pixels a side, as a JPEG. WhatsApp shows the profile picture in a circle, so a square is what
 * is seen anyway, and a phone photo of 4 MB becomes one of about 100 KB that uploads at once.
 * Drawing it again also drops what a camera writes into a file, the place it was taken included.
 *
 * 640 is ours: Meta's pages name the formats and no size (read 19 Dec 2026).
 */
export const PICTURE_SIDE = 640;

export class PictureUnreadable extends Error {
  constructor() {
    super("We could not open that picture. Choose a JPG or PNG.");
  }
}

export async function squarePicture(file: Blob): Promise<Blob> {
  let image: ImageBitmap;
  try {
    // `from-image` turns a phone photo the way it was held.
    image = await createImageBitmap(file, { imageOrientation: "from-image" });
  } catch {
    throw new PictureUnreadable();
  }
  const canvas = document.createElement("canvas");
  canvas.width = PICTURE_SIDE;
  canvas.height = PICTURE_SIDE;
  const pen = canvas.getContext("2d");
  if (!pen) throw new PictureUnreadable();
  // A see-through logo would turn black in a JPEG.
  pen.fillStyle = "#ffffff";
  pen.fillRect(0, 0, PICTURE_SIDE, PICTURE_SIDE);
  const side = Math.min(image.width, image.height);
  pen.drawImage(
    image,
    (image.width - side) / 2,
    (image.height - side) / 2,
    side,
    side,
    0,
    0,
    PICTURE_SIDE,
    PICTURE_SIDE,
  );
  image.close();
  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new PictureUnreadable())), "image/jpeg", 0.9);
  });
}
