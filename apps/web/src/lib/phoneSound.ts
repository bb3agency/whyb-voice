/**
 * A SOUND FILE, AS THE PHONE TAKES IT: whatever the browser can play, turned into one channel of
 * 16-bit samples at 16,000 a second in a WAV file. The browser does it so that no server has to
 * open a file a stranger made.
 */

export const SAMPLE_RATE = 16_000;
const HEADER_BYTES = 44;

/** What the owner picked cannot be used, and why. */
export class SoundRefused extends Error {
  constructor(
    readonly why: "unreadable" | "too_long" | "empty",
    /** How long it is, where that is known. */
    readonly seconds: number | null = null,
  ) {
    super(why);
    this.name = "SoundRefused";
  }
}

/** The most a second of ordinary sound takes: two channels of 32-bit samples, 96,000 a second. */
const MOST_BYTES_A_SECOND = 96_000 * 2 * 4;

/** Samples from -1 to 1 as a whole WAV file. */
export function wavOf(samples: Float32Array, rate = SAMPLE_RATE): ArrayBuffer {
  const bytes = samples.length * 2;
  const out = new ArrayBuffer(HEADER_BYTES + bytes);
  const view = new DataView(out);
  const word = (at: number, text: string) => [...text].forEach((c, i) => view.setUint8(at + i, c.charCodeAt(0)));
  word(0, "RIFF");
  view.setUint32(4, 36 + bytes, true);
  word(8, "WAVEfmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true); // PCM
  view.setUint16(22, 1, true); // one channel
  view.setUint32(24, rate, true);
  view.setUint32(28, rate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  word(36, "data");
  view.setUint32(40, bytes, true);
  for (let i = 0; i < samples.length; i += 1) {
    const s = Math.max(-1, Math.min(1, samples[i]!));
    view.setInt16(HEADER_BYTES + i * 2, Math.round(s < 0 ? s * 0x8000 : s * 0x7fff), true);
  }
  return out;
}

/** Every channel in equal parts, so a side recorded alone is not lost. */
export function oneChannel(sound: Pick<AudioBuffer, "numberOfChannels" | "length" | "getChannelData">): Float32Array {
  const mixed = new Float32Array(sound.length);
  for (let c = 0; c < sound.numberOfChannels; c += 1) {
    const channel = sound.getChannelData(c);
    for (let i = 0; i < mixed.length; i += 1) mixed[i]! += channel[i]! / sound.numberOfChannels;
  }
  return mixed;
}

/**
 * The length a player reads off the file, or null when it cannot say in time. Asked first, because
 * a long file is small as an MP3 and fills a phone's memory once it is opened.
 */
function lengthOf(file: Blob): Promise<number | null> {
  return new Promise((resolve) => {
    const player = new Audio();
    const url = URL.createObjectURL(file);
    const done = (seconds: number | null) => {
      window.clearTimeout(timer);
      player.onloadedmetadata = player.onerror = null;
      player.removeAttribute("src");
      URL.revokeObjectURL(url);
      resolve(seconds);
    };
    const timer = window.setTimeout(() => done(null), 3_000);
    player.preload = "metadata";
    player.onloadedmetadata = () => done(Number.isFinite(player.duration) ? player.duration : null);
    player.onerror = () => done(null);
    player.src = url;
  });
}

/** The file as a WAV ready to send, or `SoundRefused`. */
export async function toPhoneSound(file: Blob, maxSeconds: number): Promise<Blob> {
  if (file.size === 0) throw new SoundRefused("empty");
  if (file.size > maxSeconds * MOST_BYTES_A_SECOND) throw new SoundRefused("too_long");
  const said = await lengthOf(file);
  if (said !== null && said > maxSeconds) throw new SoundRefused("too_long", said);

  let sound: AudioBuffer;
  try {
    // Opening a file in a context gives it that context's rate, so nothing is left to convert. An
    // offline one does not ask for the speakers, which a phone may refuse.
    sound = await new OfflineAudioContext(1, 1, SAMPLE_RATE).decodeAudioData(await file.arrayBuffer());
  } catch {
    throw new SoundRefused("unreadable");
  }
  if (sound.length === 0) throw new SoundRefused("empty");
  if (sound.duration > maxSeconds) throw new SoundRefused("too_long", sound.duration);
  return new Blob([wavOf(oneChannel(sound))], { type: "audio/wav" });
}
