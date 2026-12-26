import { Parser } from "htmlparser2";
import type { Via } from "./types.ts";

export interface Segment {
  text: string;
  /** Offset in the source, for line numbers. */
  start: number;
  via: Via;
  /** True when offsets inside `text` match offsets in the source. */
  exact: boolean;
  /** Nearby class names, ids and labels that hint at what this is for. */
  hint: string;
}

export interface HtmlInfo {
  segments: Segment[];
  links: { href: string; text: string }[];
  images: string[];
  title: string;
  visibleLength: number;
  scripts: number;
}

const INLINE = new Set("a abbr b bdi bdo code em font i kbd mark s samp small span strong sub sup tt u var wbr".split(" "));
const HIDDEN = new Set(["style", "template", "noscript"]);
const HINT_ATTRS = ["class", "id", "aria-label", "title", "name", "data-label"];
const MAX_HINT = 200;

/**
 * Splits HTML into text, attributes and scripts. Text of inline elements is joined without a gap, so an address split
 * over several spans (a common way to colour its first characters) is still found.
 */
export function readHtml(html: string): HtmlInfo {
  const info: HtmlInfo = { segments: [], links: [], images: [], title: "", visibleLength: 0, scripts: 0 };
  const stack: { name: string; hint: string }[] = [];
  let buf = "";
  let bufStart = 0;
  let link: { href: string; text: string } | null = null;
  const hint = () =>
    stack
      .slice(-4)
      .map((s) => s.hint)
      .join(" ")
      .slice(0, MAX_HINT);
  const flush = () => {
    if (buf.trim() !== "") {
      info.segments.push({ text: buf, start: bufStart, via: "text", exact: false, hint: hint() });
      info.visibleLength += buf.trim().length;
    }
    buf = "";
  };
  const parser = new Parser(
    {
      onopentag(name, attrs) {
        if (!INLINE.has(name)) flush();
        const h = HINT_ATTRS.map((a) => attrs[a] ?? "")
          .join(" ")
          .slice(0, MAX_HINT);
        stack.push({ name, hint: h });
        if (name === "script") info.scripts++;
        if (name === "a" && attrs["href"]) {
          link = { href: attrs["href"], text: h };
          info.links.push(link);
        }
        for (const src of [name === "img" ? attrs["src"] : undefined, name === "image" ? (attrs["href"] ?? attrs["xlink:href"]) : undefined, attrs["data-src"]])
          if (src) info.images.push(src);
        for (const [key, value] of Object.entries(attrs)) {
          if (value.length >= 20 && !value.startsWith("data:"))
            info.segments.push({ text: value, start: parser.startIndex, via: "attribute", exact: false, hint: `${key} ${hint()}` });
        }
      },
      ontext(text) {
        const top = stack[stack.length - 1]?.name;
        if (top === "script") {
          info.segments.push({ text, start: parser.startIndex, via: "script", exact: true, hint: "" });
          return;
        }
        if (top === "title") info.title += text;
        if (top && HIDDEN.has(top)) return;
        if (buf === "") bufStart = parser.startIndex;
        const clean = text.replace(/[\u00ad\u200b-\u200d\u2060\ufeff]/g, "");
        buf += clean;
        if (link) link.text = `${link.text} ${clean}`.slice(0, 300);
      },
      onclosetag(name) {
        if (!INLINE.has(name)) flush();
        if (name === "a") link = null;
        stack.pop();
      },
    },
    { decodeEntities: true, lowerCaseTags: true },
  );
  parser.write(html);
  parser.end();
  flush();
  return info;
}
