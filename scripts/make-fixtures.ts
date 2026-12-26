// Rebuilds fixtures/ from the addresses in packages/core/test/helpers.ts. Run: node scripts/make-fixtures.ts
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import qrcode from "qrcode";
import { ADDR, R0 } from "../packages/core/test/helpers.ts";

const root = join(import.meta.dirname, "../fixtures");
rmSync(root, { recursive: true, force: true });
const put = (path: string, data: string | Buffer) => {
  mkdirSync(dirname(join(root, path)), { recursive: true });
  writeFileSync(join(root, path), data);
};
const html = (title: string, body: string) =>
  `<!doctype html>\n<html lang="en">\n<head><meta charset="utf-8"><title>${title}</title></head>\n<body>\n${body}\n</body>\n</html>\n`;
const filler =
  "<p>We are a small animal rescue run by volunteers. Every week we feed and house dozens of cats and dogs, and we could not do it without the people who help us. Thank you for reading, and please visit us any weekend.</p>";

// Sites: one folder per host, served as <name>.test
put("sites/clean/index.html", html("Clean shop", `${filler}<p>Donate with Zcash: <code>${ADDR.uaOrchard}</code></p><a href="/about">About</a>`));
put("sites/clean/about.html", html("About", `${filler}<a href="zcash:${ADDR.uaAll}?amount=0.1&amp;label=Tea%20fund">Pay</a>`));

put("sites/broken/index.html", html("Broken charity", `${filler}<nav><a href="/news">News</a> <a href="/donate">Donate</a></nav>`));
put(
  "sites/broken/donate.html",
  html(
    "Donate",
    `<h1>Donate</h1>\n<p>Send ZEC to <span>${ADDR.zs1.slice(0, 8)}</span><span>${ADDR.zs1.slice(8)}</span></p>\n<p>Or our unified address: ${ADDR.uaSaplingT}</p>\n<a href="zcash:${ADDR.uaOrchard}?amount=1,50">Pay 1.50 ZEC</a>`,
  ),
);
put("sites/broken/news.html", html("News", filler));

put(
  "sites/js-only/index.html",
  html(
    "App",
    `<div id="root"></div>\n<script>setTimeout(() => { document.getElementById("root").innerHTML = "<h1>Donate</h1><p>Send ZEC to " + ${JSON.stringify(ADDR.zs1.slice(0, 40))} + ${JSON.stringify(ADDR.zs1.slice(40))} + "</p>"; }, 50)</script>`,
  ),
);

put("sites/qr-only/index.html", html("Tip jar", `${filler}<p>Scan to tip us:</p><img src="/img/tips-qr.png" alt="Payment code">`));
put("sites/qr-only/img/tips-qr.png", await qrcode.toBuffer(`zcash:${ADDR.zs1}?amount=0.5`, { scale: 5 }));

const btc = "bc1qw508d6qejxtdg4y5r3zarvary0c5xw7kv8f3t4"; // BIP 173 example
put(
  "sites/bitcoin-only/index.html",
  html("Bitcoin shop", `${filler}<p>Donate: ${btc} or 1BoatSLRHtKNngkdXEeobR76b53LETtpyT</p><a href="bitcoin:${btc}?amount=0.01">Pay</a>`),
);

// Repos: one folder each
put("repos/clean/README.md", `# Shop\n\nDonate: ${ADDR.uaOrchard}\n`);
put("repos/clean/src/pay.ts", `// Uses Zallet.\nexport const pay = (rpc: Rpc) => rpc.z_sendmany("account", [{ address: "${ADDR.uaAll}", amount: 1 }]);\n`);
put("repos/broken/README.md", `# Wallet service\n\nSupport this project: ${ADDR.zs1}\n`);
put("repos/broken/docker-compose.yml", "services:\n  node:\n    image: electriccoinco/zcashd:v6.1.0\n    ports: ['8232:8232']\n");
put(
  "repos/broken/src/wallet.py",
  `# Talks to zcashd over RPC.\ndef balance(rpc, addr):\n    return rpc.z_getbalance(addr)\n\n\ndef total(rpc):\n    return rpc.getbalance()\n`,
);
put("repos/broken/test/fixtures.py", `OLD = "${ADDR.uaSaplingT}"\n`);
put("repos/bitcoin-only/README.md", `# Bitcoin tools\n\nDonate: ${btc}\n\nRun \`bitcoin-cli getbalance\` to see your balance.\n`);
put(
  "repos/bitcoin-only/src/node.js",
  `// Talks to bitcoind.\nconst rpc = require("./rpc");\nmodule.exports = {\n  balance: () => rpc.call("getbalance", []),\n  send: (a, n) => rpc.call("sendtoaddress", [a, n]),\n  address: () => rpc.getnewaddress(),\n  list: () => rpc.call("listunspent"),\n  raw: (i, o) => rpc.createrawtransaction(i, o),\n};\n`,
);
put("repos/bitcoin-only/docker-compose.yml", "services:\n  node:\n    image: bitcoin/bitcoin:28\n    command: bitcoind -daemon\n");
put("repos/bitcoin-only/wallet/seed.txt", "ozone drill grab fiber curtain grace pudding thank cruise elder eight picnic\n"); // BIP 39 test vector
put(
  "repos/vectors/test-vectors/unified.json",
  `${JSON.stringify(
    R0.slice(0, 12).map((r) => r.address),
    null,
    2,
  )}\n`,
);
put("repos/vectors/src/lib.rs", `pub fn parse() {}\n\n#[cfg(test)]\nmod tests {\n    const A: &str = "${ADDR.zs1}";\n}\n`);
put("repos/vectors/CHANGELOG.md", `# 1.0\n\n- The old donation address was ${ADDR.sprout}\n`);
