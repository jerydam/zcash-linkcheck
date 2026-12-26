import jpeg from "jpeg-js";
import * as jsqrModule from "jsqr";
import omggif from "omggif";
import { PNG } from "pngjs";

type JsQr = (data: Uint8ClampedArray, w: number, h: number, o?: { inversionAttempts?: "attemptBoth" }) => { data: string } | null;
// jsqr is CommonJS with a nested default export; Node and bundlers unwrap it differently.
const m = jsqrModule as unknown as { default: JsQr | { default: JsQr } };
const jsQR: JsQr = typeof m.default === "function" ? m.default : m.default.default;

const MAX_PIXELS = 4_000_000;

/** Reads the size from the header, so an image that would unpack to gigabytes is refused before decoding. */
export function imageSize(b: Buffer): { type: "png" | "jpeg" | "gif"; width: number; height: number } | null {
  if (b.length > 24 && b.readUInt32BE(0) === 0x89504e47) return { type: "png", width: b.readUInt32BE(16), height: b.readUInt32BE(20) };
  if (b.length > 10 && b.toString("latin1", 0, 3) === "GIF") return { type: "gif", width: b.readUInt16LE(6), height: b.readUInt16LE(8) };
  if (b.length > 4 && b.readUInt16BE(0) === 0xffd8) {
    for (let i = 2; i + 9 < b.length;) {
      if (b[i] !== 0xff) return null;
      const marker = b[i + 1]!;
      if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc)
        return { type: "jpeg", height: b.readUInt16BE(i + 5), width: b.readUInt16BE(i + 7) };
      i += 2 + b.readUInt16BE(i + 2);
    }
  }
  return null;
}

/** The text of a QR code in an image, or null. Never throws on damaged images. */
export function readQr(b: Buffer): string | null {
  const size = imageSize(b);
  if (!size || size.width < 21 || size.height < 21 || size.width * size.height > MAX_PIXELS) return null;
  try {
    let { width, height } = size;
    let data: Uint8Array;
    if (size.type === "png") ({ width, height, data } = PNG.sync.read(b));
    else if (size.type === "jpeg") ({ width, height, data } = jpeg.decode(b, { useTArray: true, maxResolutionInMP: 4, maxMemoryUsageInMB: 128 }));
    else {
      data = new Uint8Array(width * height * 4);
      new omggif.GifReader(b).decodeAndBlitFrameRGBA(0, data);
    }
    if (width * height > MAX_PIXELS) return null;
    // Transparent pixels count as white, as on a normal page.
    const px = new Uint8ClampedArray(data.length);
    for (let i = 0; i < data.length; i += 4) {
      const a = data[i + 3]! / 255;
      for (let k = 0; k < 3; k++) px[i + k] = data[i + k]! * a + 255 * (1 - a);
      px[i + 3] = 255;
    }
    return jsQR(px, width, height, { inversionAttempts: "attemptBoth" })?.data || null;
  } catch {
    return null;
  }
}
