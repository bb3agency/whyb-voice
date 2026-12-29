import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { SoundRefused, oneChannel, toPhoneSound, wavOf } from "@/lib/phoneSound";

/** The owner's sound file, as the phone takes it: a 16-bit, one-channel WAV at 16,000 a second. */

function opened(channels: number[][], seconds: number) {
  return {
    numberOfChannels: channels.length,
    length: channels[0]!.length,
    duration: seconds,
    getChannelData: (c: number) => Float32Array.from(channels[c]!),
  };
}

const text = (view: DataView, at: number, n: number) => Array.from({ length: n }, (_, i) => String.fromCharCode(view.getUint8(at + i))).join("");

/** What the browser says of the file: its length off the header, then the opened sound. */
function browserReads({ said, sound }: { said: number | null; sound: ReturnType<typeof opened> | Error }) {
  const decode = vi.fn(async () => {
    if (sound instanceof Error) throw sound;
    return sound;
  });
  vi.stubGlobal(
    "Audio",
    class {
      duration = said ?? Number.NaN;
      onloadedmetadata: (() => void) | null = null;
      onerror: (() => void) | null = null;
      removeAttribute() {}
      set src(_: string) {
        queueMicrotask(() => (said === null ? this.onerror?.() : this.onloadedmetadata?.()));
      }
    },
  );
  const rates: number[] = [];
  vi.stubGlobal(
    "OfflineAudioContext",
    class {
      constructor(_channels: number, _length: number, rate: number) {
        rates.push(rate);
      }
      decodeAudioData = decode;
    },
  );
  return { decode, rates };
}

beforeEach(() => {
  vi.stubGlobal("URL", Object.assign(URL, { createObjectURL: () => "blob:one", revokeObjectURL: () => undefined }));
});
afterEach(() => vi.unstubAllGlobals());

describe("a WAV for the phone", () => {
  it("says what it is and holds every sample", () => {
    const view = new DataView(wavOf(Float32Array.from([0, 1, -1, 0.5, 2])));
    expect(text(view, 0, 4) + text(view, 8, 8) + text(view, 36, 4)).toBe("RIFFWAVEfmt data");
    expect([view.getUint16(20, true), view.getUint16(22, true), view.getUint32(24, true), view.getUint16(34, true)]).toEqual([1, 1, 16_000, 16]);
    expect(view.getUint32(28, true)).toBe(32_000);
    expect(view.getUint32(40, true)).toBe(10);
    expect(view.getUint32(4, true)).toBe(view.byteLength - 8);
    // Louder than the loudest is held at the loudest, never wrapped round to a crack.
    expect(Array.from({ length: 5 }, (_, i) => view.getInt16(44 + i * 2, true))).toEqual([0, 32767, -32768, 16384, 32767]);
  });

  it("mixes the sides in equal parts", () => {
    expect([...oneChannel(opened([[1, 0], [0, 0.5]], 1))]).toEqual([0.5, 0.25]);
  });
});

describe("a file the owner picked", () => {
  it("is opened at the phone's rate and sent as one channel", async () => {
    const { rates } = browserReads({ said: 2, sound: opened([[0.5, 0.5], [0.5, -0.5]], 2) });
    const out = await toPhoneSound(new Blob(["sound"]), 60);
    expect(rates).toEqual([16_000]);
    expect(out.type).toBe("audio/wav");
    expect(out.size).toBe(44 + 2 * 2);
  });

  it("is refused by its length before it is opened, and says how long it is", async () => {
    const { decode } = browserReads({ said: 95, sound: opened([[0]], 95) });
    await expect(toPhoneSound(new Blob(["sound"]), 60)).rejects.toMatchObject({ why: "too_long", seconds: 95 });
    expect(decode).not.toHaveBeenCalled();
  });

  it("is refused after it is opened when only that tells its length", async () => {
    browserReads({ said: null, sound: opened([[0]], 61) });
    await expect(toPhoneSound(new Blob(["sound"]), 60)).rejects.toMatchObject({ why: "too_long", seconds: 61 });
  });

  it("is refused when it holds no sound the browser can open", async () => {
    browserReads({ said: null, sound: new Error("EncodingError") });
    await expect(toPhoneSound(new Blob(["words"]), 60)).rejects.toMatchObject({ why: "unreadable" });
    await expect(toPhoneSound(new Blob([]), 60)).rejects.toBeInstanceOf(SoundRefused);
  });
});
