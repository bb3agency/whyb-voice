/**
 * THE COLOURS OF OUR LIGHT (founder, 25 Dec 2026: "use all of them in various places"), one mix for
 * each place.
 *
 * Five stops along one path and, last, the light that lies over them. A path and not five free
 * colours, because only neighbours on it ever mix: green beside orange makes khaki, and green, lime,
 * yellow, orange does not.
 */
export const LIGHTS = {
  /** The home page's first picture, and a business being set up. */
  sunrise: ["#e4432c", "#f9653c", "#ff935a", "#ffcf9c", "#e4f6cb", "#c2f2c1"],
  /** The owner's own answers. */
  festival: ["#16a75f", "#8fd65f", "#ffd34f", "#ff9f5a", "#fb7fa4", "#fff0d2"],
  /** An agent getting its name and voice. */
  garden: ["#0c8f58", "#22b465", "#8fdc6c", "#ffe070", "#ffb37a", "#fff3cf"],
  /** Signing in, and meeting the agent. */
  sea: ["#0f9d58", "#19b88a", "#2fbfd0", "#62b8f7", "#a9d8ff", "#f3fbdf"],
  /** After the call. */
  evening: ["#16a75f", "#22b8b0", "#4b9bf5", "#9a86f5", "#ff9fb0", "#ffeccb"],
  /** Our own: ready to go live. */
  green: ["#0d8f4e", "#1fae63", "#5fcf8c", "#a5e8a8", "#d8f3b4", "#f8f7d2"],
  /** Campaigns and what waits on a person, in the consoles; and an agent's mark, as the two below. */
  rose: ["#c92a68", "#ec4f86", "#ff86a6", "#ffb3b0", "#ffd9c4", "#fff0dc"],
  night: ["#16408f", "#2c63cf", "#5b8ff0", "#9bbcf8", "#cfe0ff", "#f4f1e0"],
  plum: ["#5f2160", "#8e3a86", "#bd66a8", "#e39ac0", "#f8cdd2", "#fff0dc"],
} as const;

export type LightName = keyof typeof LIGHTS;
export const LIGHT_NAMES = Object.keys(LIGHTS) as LightName[];

/** The first moment of the moving light as a small soft picture (`scripts/light-stills.mjs`). */
export const lightStill = (name: LightName) => `/brand/light/${name}.webp`;
/** The film grain over every light, one tile. */
export const LIGHT_GRAIN = "/brand/light/grain.webp";

/** A light standing still behind something, as styles for the box itself. */
export const lightGround = (light: LightName, position = "50% 60%", size = "cover") => ({
  backgroundImage: `url(${LIGHT_GRAIN}), url(${lightStill(light)})`,
  backgroundSize: `8rem, ${size}`,
  backgroundPosition: `0 0, ${position}`,
});

function linear(channel: number): number {
  const c = channel / 255;
  return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
}

/** A hex colour in OKLab, where a mix of two colours keeps its strength (bottosson.github.io/posts/oklab). */
function oklab(hex: string): [number, number, number] {
  const [r, g, b] = [1, 3, 5].map((at) => linear(Number.parseInt(hex.slice(at, at + 2), 16))) as [number, number, number];
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  return [
    0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
    1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
    0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
  ];
}

/** A light's six stops as the shader takes them: eighteen numbers. */
export function lightStops(name: LightName): Float32Array {
  return new Float32Array(LIGHTS[name].flatMap(oklab));
}
