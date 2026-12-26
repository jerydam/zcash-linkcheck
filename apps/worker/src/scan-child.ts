// Runs one scan in its own process, which gets no secrets and can be stopped at any moment.
import type { HeightInfo } from "@zcash-linkcheck/core";
import { findChromium, scanTarget, type Target } from "@zcash-linkcheck/fetchers";

process.once("message", (m: { target: Target; height: HeightInfo }) => {
  void scanTarget(m.target, { height: m.height, chromium: findChromium() }).then((report) => process.send!(report, () => process.exit(0)));
});
