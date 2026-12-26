# Security

Everything we scan is treated as hostile. Report a weakness privately through the repo's **Security** tab, not in an issue.

## Protections and where they are tested

| Threat                                       | Protection                                                                                                                                                                                                                                                  | Tests                                     |
| -------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------- |
| Reaching internal systems (SSRF)             | One guard for all outbound traffic: http and https on ports 80 and 443 only, no credentials in URLs, private and reserved IPv4 and IPv6 ranges refused. The name is resolved once and the connection goes to that address. Every redirect is checked again. | `packages/fetchers/test/security.test.ts` |
| The same through Chromium                    | The browser has no direct network access. All its requests pass a local proxy with the same guard.                                                                                                                                                          | same file                                 |
| The same through webhooks                    | Webhook addresses pass the guard when saved and at each delivery.                                                                                                                                                                                           | `apps/worker/test/worker.test.ts`         |
| Decompression bombs, slow or endless answers | Limits on size before and after unpacking, on time per request and per scan.                                                                                                                                                                                | security tests                            |
| Path traversal in archives                   | Archives are read as a stream. Nothing is written to disk, run or installed.                                                                                                                                                                                | security tests                            |
| Slow regular expressions                     | Linear-time scanning, with a time limit test on hostile input.                                                                                                                                                                                              | core and security tests                   |
| Script injection through findings            | React escapes all text; links are only made for http and https; the content security policy allows only scripts with a fresh nonce. Terminal and Markdown output is escaped.                                                                                | `e2e/site.spec.ts`, core tests            |
| A takeover of the browser or scanner         | Each scan runs in its own process, without database address or API keys, and is killed when it takes too long. The container runs as a normal user.                                                                                                         | worker tests                              |
| Reading another account's data               | Row-level security on every table. Requests for a user run as that user, so the rules also hold for our own code.                                                                                                                                           | worker tests, `e2e/site.spec.ts`          |
| Leaking a key we find                        | The value is dropped where it is found. Only type and place go into reports, logs, errors and the database.                                                                                                                                                 | core tests                                |
| Sign-in links used up by mail scanners       | Opening the link does nothing; a button press signs in.                                                                                                                                                                                                     | `e2e/site.spec.ts`                        |
| Finding out who has an account               | The sign-in form gives the same answer for every address.                                                                                                                                                                                                   | -                                         |

## Known trade-offs

- `style-src` allows inline styles, because Next.js needs them. Scripts don't have this exception.
- The scan process keeps the container's network access. It is the guard in the code that limits it, not a firewall.
- If the host doesn't allow Chromium's own sandbox, `ZLC_CHROMIUM_NO_SANDBOX=1` turns it off. The separate process and the
  normal user then remain. Avoid it if you can.
- One request a second per site is counted per worker, so run one worker instance.
- The server connects to Postgres as the owner role. There is no Supabase secret key anywhere in the system.
