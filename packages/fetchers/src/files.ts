const SKIP_DIR =
  /(?:^|\/)(?:node_modules|bower_components|vendor|third[_-]party|\.git|\.hg|\.svn|\.next|\.nuxt|\.venv|venv|site-packages|__pycache__|target|Pods|Carthage|\.gradle|\.yarn|\.pnpm-store|coverage)\//;
const SKIP_FILE =
  /(?:\.min\.(?:js|css)|\.bundle\.js|\.map|-lock\.(?:json|yaml)|\.lock|\.sum|\.svg|\.woff2?|\.ttf|\.eot|\.otf|\.ico|\.webp|\.avif|\.bmp|\.tiff?|\.pdf|\.zip|\.gz|\.xz|\.bz2|\.7z|\.tar|\.jar|\.so|\.dylib|\.dll|\.exe|\.bin|\.wasm|\.o|\.a|\.class|\.pyc|\.mp[34]|\.mov|\.webm|\.wav|\.psd|\.sketch|\.params|\.dat|\.db|\.sqlite3?|\.parquet|\.csv)$/i;
const IMAGE = /\.(?:png|jpe?g|gif)$/i;

export const MAX_FILE_BYTES = 1_000_000;
export const MAX_IMAGE_BYTES = 2_000_000;

export type FileKind = "text" | "image" | "skip" | "too_large";

/** Decides from the name and size alone what to do with a file in a repo or folder. */
export function fileKind(path: string, size: number): FileKind {
  if (SKIP_DIR.test(`/${path}`) || SKIP_FILE.test(path)) return "skip";
  if (IMAGE.test(path)) return size <= MAX_IMAGE_BYTES && size > 100 ? "image" : "skip";
  return size > MAX_FILE_BYTES ? "too_large" : "text";
}

export const skipDirectory = (path: string): boolean => SKIP_DIR.test(`/${path}/`);
export const docFormat = (path: string): "html" | "text" => (/\.x?html?$/i.test(path) ? "html" : "text");

/** Text, or null for binary and minified content. */
export function toText(path: string, data: Buffer): string | null {
  if (data.subarray(0, 8000).includes(0)) return null;
  const text = data.toString("utf8");
  if (/\.(?:js|mjs|cjs|css)$/i.test(path) && text.length > 20_000 && text.length / text.split("\n").length > 1000) return null;
  return text;
}
