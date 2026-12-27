import { afterEach, describe, expect, it, vi } from "vitest";

import { fileProblem } from "@/lib/api/verifyBusiness";
import { shrinkPhoto } from "@/lib/shrinkPhoto";

/** A phone's photo of a PAN card is 4 to 12 MB, and the papers take 5. */

const MB = 1024 * 1024;

function file(name: string, type: string, size: number): File {
  const made = new File(["x"], name, { type });
  Object.defineProperty(made, "size", { value: size });
  return made;
}

/** A browser that can read pictures: jsdom has no canvas. */
function readsPictures(width: number, height: number, bytes: number) {
  const drawn: number[][] = [];
  const read = vi.fn(async () => ({ width, height, close: () => undefined }));
  vi.stubGlobal("createImageBitmap", read);
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue({
    fillRect: () => undefined,
    drawImage: (_: unknown, ...at: number[]) => drawn.push(at),
  } as never);
  vi.spyOn(HTMLCanvasElement.prototype, "toBlob").mockImplementation((done, type) =>
    done(new Blob([new Uint8Array(bytes)], { type })),
  );
  return { drawn, read };
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("a photo of a paper taken on a phone", () => {
  it("is taken whatever its size, and sent smaller, the right way up", async () => {
    const { drawn, read } = readsPictures(4000, 3000, 900_000);
    const photo = file("IMG_20270104.jpeg", "image/jpeg", 9 * MB);
    expect(fileProblem(photo)).toBeNull();
    const sent = await shrinkPhoto(photo);
    expect([sent.name, sent.type, sent.size]).toEqual(["IMG_20270104.jpg", "image/jpeg", 900_000]);
    expect(drawn).toEqual([[0, 0, 2600, 1950]]);
    expect(read).toHaveBeenCalledWith(photo, { imageOrientation: "from-image" });
  });

  it("goes as it is when small, when it is no picture, or when the browser cannot read it", async () => {
    const { read } = readsPictures(4000, 3000, 900_000);
    const small = file("pan.jpg", "image/jpeg", MB);
    const paper = file("udyam.pdf", "application/pdf", 4 * MB);
    expect(await shrinkPhoto(small)).toBe(small);
    expect(await shrinkPhoto(paper)).toBe(paper);
    expect(read).not.toHaveBeenCalled();
    const large = file("pan.png", "image/png", 4 * MB);
    read.mockRejectedValueOnce(new Error("not a picture"));
    expect(await shrinkPhoto(large)).toBe(large);
  });

  it("still refuses a PDF over the limit, with something the owner can do", () => {
    expect(fileProblem(file("udyam.pdf", "application/pdf", 6 * MB))).toContain("Take a photo");
  });
});
