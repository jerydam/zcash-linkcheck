# Benchmark

Measured on 26 December 2026 against live, public targets: 51 websites and 49 GitHub repos connected with Zcash, such as
wallets, shops, charities, community sites, tools and developer projects. They were chosen by hand from public lists and
searches, so they are not a random sample. No target is named here. Nobody was contacted.

## Result

|                                          | First run                              | Final run                            |
| ---------------------------------------- | -------------------------------------- | ------------------------------------ |
| Targets                                  | 100                                    | 100                                  |
| Read in full                             | 46                                     | 59                                   |
| Read in part                             | 30                                     | 33                                   |
| Not read                                 | 24 (19 timed out, 4 failed, 1 blocked) | 8 (1 timed out, 5 failed, 2 blocked) |
| Findings of severity error or critical   | 87                                     | 49                                   |
| False alarms among them, checked by hand | 39 (45%)                               | 3 (6.1%)                             |

In the final run, 17 targets had at least one error, and all 17 have at least one real problem. Three have it where people are
asked to pay, and 16 in code. Some have both.

## How the false alarms were counted

Every finding of severity error or critical was read by hand with its surrounding text, and unclear ones were opened at the
source. A finding counts as false if there is nothing for the owner to fix. Warnings and notices were not reviewed, so no rate
is given for them.

**The goal was less than 5%, and the final run misses it: 3 of 49.** All three are rule ZLC012, exposed keys: two seed phrases of
demo wallets in a demo app, and one viewing key that a community site publishes on purpose. The keys are real and they are
public, but intentionally so. A scanner can't know that, and staying silent about a real exposed key would be worse. An ignore
entry with a reason settles it. The other rules had no false alarms in 46 findings.

**The final figure is optimistic.** The rules were corrected with the false alarms of the first run, on the same targets.
Expect a higher rate on projects that look different. After the final run, one more pattern was tightened, because a correct
finding also listed six places that name related images. That changes no count above.

The benchmark doesn't measure missed problems. For that, someone would have to read all 100 targets in full.

## What the first run changed

- zcashd's own source code, its forks, and files about Zebra's `zcashd-compat` mode are recognised.
- A `zcash.conf` that only tells lightwalletd where to find Zebra is no longer reported.
- More kinds of test files, app previews, screenshots and lint baselines count as test material.
- Key formats that other coins share need Zcash evidence close by.
- Most timeouts came from slow name lookups on the test machine. Names are now looked up directly.

## Speed

|              | Targets read | Median | 90th percentile | Slowest |
| ------------ | ------------ | ------ | --------------- | ------- |
| Websites     | 43           | 26.0 s | 26.9 s          | 31.0 s  |
| GitHub repos | 49           | 5.7 s  | 46.1 s          | 90.1 s  |

The goal for a typical site was 30 seconds. One site took longer. Sites are read at one request a second, so most scans use
their whole time budget, and 22 of 43 sites were read only in part. The report then says so and lists what was left out.

The website itself, on a simulated slow phone (4 times slower processor, 1.6 Mbit/s): start page 173 KB, largest content after
1.1 seconds, no layout shift.

## Repeat it

Put one target per line in a file, then:

```bash
node packages/cli/src/bin.ts batch targets.txt --out benchmark-private/run
```

`benchmark-private/` is ignored by git. Keep named results there.
