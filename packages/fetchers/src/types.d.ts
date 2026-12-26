declare module "pngjs" {
  interface Raw {
    width: number;
    height: number;
    data: Uint8Array;
  }
  export const PNG: { sync: { read(b: Buffer): Raw; write(p: Raw): Buffer } };
}
declare module "omggif" {
  interface Reader {
    decodeAndBlitFrameRGBA(frame: number, out: Uint8Array): void;
  }
  const _default: { GifReader: new (b: Uint8Array) => Reader };
  export default _default;
}
