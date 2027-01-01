/** The one place the product name lives. */
export const APP = {
  name: "zcash-linkcheck",
  version: "0.1.0",
  /** Where reports and the user agent point people. Change when the site is deployed. */
  homepage: "https://github.com/jerydam/zcash-linkcheck",
  configFile: ".zcash-linkcheck.json",
  rulesFile: ".zcash-linkcheck.rules.json",
  /** Where update-rules gets its file. */
  rulesUrl: "https://raw.githubusercontent.com/jerydam/zcash-linkcheck/main/rules/pack.json",
} as const;
