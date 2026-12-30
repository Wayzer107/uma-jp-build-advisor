# Build View regression checks

The server can return a valid result that a cached or interrupted widget cannot display. The release checks start the bundled MCP server over stdio with a temporary home, synthetic profiles and a tiny WebP image. They read the HTML through its registered MCP resource and exercise it inside a browser iframe. Neither an account nor a running tunnel is needed.

## Run locally

Use Node.js 22, Corepack and a checkout with Git history. Shallow checkouts must include the last two changes to the packaged HTML and release 0.14.2. Run these commands in `mcp-server/`.

~~~sh
corepack pnpm install --frozen-lockfile
corepack pnpm exec playwright install chromium webkit
corepack pnpm test
~~~

On Linux, use Playwright's `install --with-deps chromium webkit` on a test host that needs the browser libraries. For Chromium the runner also accepts `CHROMIUM` as an executable path and uses `/usr/bin/chromium` when the managed browser is absent. A missing required browser fails the run.

| Command | What it checks |
| --- | --- |
| `corepack pnpm test` | Rebuild, run MCP workflows, test replay and open the real widget in Chromium. Set `WIDGET_BROWSER=webkit` to run the same cases in WebKit. |
| `corepack pnpm test:server` | Fast server checks against the existing build for development. This skips browser coverage. |
| `corepack pnpm release:stage` | Rebuild, check versions, run all suites in both engines, then copy only the verified server and HTML into the plugin package. |
| `corepack pnpm release:check` | Rebuild, require byte-for-byte package parity and run the suites against the packaged server. The CI matrix runs this command once per engine. |

## Before a release

1. Set the same release version in `mcp-server/package.json`, `mcp-server/src/version.ts` and `plugin-package/uma-build-advisor/plugin.json`. Keep the prior resource URI in `BUILD_VIEW_ALIASES`. A changed widget needs a fresh resource address.
2. Run `corepack pnpm release:stage`. A test failure stops staging before the packaged files are replaced. Include the verified bundles in the release commit. Staging does not restart the tunnel or change the account plugin.
3. Review both jobs in [MCP Build View](../.github/workflows/build-view.yml) on pull requests and pushes to main. It also supports manual runs. The workflow has read-only repository access. It cannot deploy or change branch protection.
4. After deployment, check the connected tool version, both catalogs, both profile reads and tunnel health. In ordinary ChatGPT web and on the target phone, show a fresh linked lineup, switch runners and decks, reopen it, and compare the selected cards and downloaded reports to the receipt. Record the client and result separately. Playwright simulates the host and cannot establish how ChatGPT cached the resource or selected tools.

## What must work

- All historical widget URIs resolve to the current resource. Discovery, server version, widget handshake and plugin manifest agree. New replies must also work in the actual 0.14.2 reader and the preceding shipped reader retrieved from Git. These checks cover full results and restoration by receipt.
- Six distinct JP outfits carry four simulated decks each. The tests tap through every option and compare ordered support IDs, all five stats, gross SP and Team Trials percentiles to the server output. A Global static build, single-trainee comparisons, draft completion, follow-ups, selection retention and a complete Markdown download are covered too.
- Wrapped replies, split updates in both orders, a shortened echo during loading, missing metadata, blocked calls, retry, saved state and a near-limit reply must recover the right team. Mixed servers, duplicate IDs, corrupt compressed data and conflicting links must never be treated as a complete result.
- Browser checks cover 320, 390, 760 and 1280 pixel viewports, light and dark themes, rendered image decoding, horizontal overflow, unexpected network access, browser errors and warnings. Purple test images are synthetic and never sourced from a player account.

## Investigate a failure

The failing test prints its case, browser, viewport and temporary fixture directory. CI retains synthetic failure screenshots for seven days. Set `WIDGET_SCREENSHOTS` to an external directory to capture selected successful views. Use the retained synthetic data to rerun a focused case locally.

~~~sh
WIDGET_CASES_DIR=/path/from/failure WIDGET_BROWSER=webkit node --test --test-name-pattern='native deltas' test/widget.mjs
~~~

Never commit a real tool response, account snapshot, report, screenshot or credential as a fixture. Reproduce the delivery shape with synthetic inputs in `test/widget-fixtures.mjs` and `test/widget-host.mjs`. For a new defect, check that the case fails on the previous build before accepting the fix.
