# OpenCLI Fork Notes

This document tracks **fork-only** changes on branch `dev` relative to upstream OpenCLI.
Use it when merging back to mainline or rebasing onto upstream.

**Plugin adapters** (e.g. `chatgpt-agent`) live in a separate plugin repo:

- `~/proj/my-opencli/packages/chatgpt-agent` — install with `opencli plugin install ~/proj/my-opencli/packages/chatgpt-agent`

---

## Why this fork exists

1. **Long-lived stream capture** for ChatGPT protocol streams: WebSocket frames (without relying on `webSocketCreated` for already-open sockets) and incremental HTTP SSE bodies while the stream is still open.
2. **Hardened `setFileInput`** with pure-CDP objectId/backendNodeId and nodeId fallback (no picker interception or in-page click).
3. **Repeatable CLI flags** (`Arg.repeatable`) for multi `--file a --file b`.
4. **Tab-scoped download waits** that route Page download events by command tab and narrow final Chrome-download association.
5. Supporting the **chatgpt-agent** plugin workflow (protocol-first turns, human-like downloads, sequential uploads).

---

## Changelog (fork)

### 2026-12-14

#### Dynamic per-invocation plugin loading (`--plugin` / `OPENCLI_PLUGINS`)

CLI `2.0.2-fengwk.7` / unchanged extension `1.0.39`.

Added repeatable root `--plugin <path>` and `OPENCLI_PLUGINS` (delimited by `path.delimiter`) so adapters stored inside skills or local workspaces run directly without `opencli plugin install`. Supports single `.js`/`.mjs` files, standalone plugin directories, plugin collection directories (immediate child plugins only, ignoring hidden dirs and `node_modules`), and `opencli-plugin.json` monorepo roots. Host `@jackwener/opencli/*` imports and `createRequire().resolve` resolve in-process without writing `node_modules/` symlinks into dynamic plugin directories. Propagated through `cli-argv-preprocess`, `list --manifest`, `adapter check`, and `adapter test`. No extension, daemon, or protocol changes.

### 2026-11-10

#### Click hit-testing for ancestor pseudo-overlays

CLI `2.0.2-fengwk.6` / unchanged extension `1.0.39`.

Ordinary ancestor hits (including ChatGPT's HTML pseudo-overlay) are no longer treated as proof that a trusted click reaches a descendant button. They use the existing DOM fallback. Only actual hosts on the target's shadow-root chain retain the `ancestor` native-click classification. No permissions, daemon body limits, download routing or input security checks change.

### 2026-11-05

#### Douyin search command budget

CLI `2.0.2-fengwk.5` / unchanged extension `1.0.39`.

The builtin `douyin search` adapter uses one `--timeout` budget (default 120 seconds) for navigation and result polling instead of an independent 15-second render cutoff. It stops polling on expiry without leaving a page observer, preserves early login/security/empty-result errors, and exports the argument in `cli-manifest.json`. The core timeout framework and independent `douyin-ext` plugin are unchanged.

### 2026-11-01

#### Hub adapter manifest export & metadata completeness

CLI `2.0.2-fengwk.2` / extension `1.0.37`.

Added `opencli list --manifest` to export full adapter registry metadata without pagination, preserving command metadata for OpenCLI Hub integration.

| Area | Change | Paths |
|------|--------|-------|
| list --manifest | Added `--manifest` flag to `opencli list` to dump unpaginated full adapter metadata (builtin, user overrides, dynamic plugins) while omitting management commands. Returns 2.0 wire envelope `{ ok: true, data: [...] }`. Supports `--site` filtering; mutually exclusive with `query`, `--limit`, and `--offset` (throws `ArgumentError`). | `src/commands/list.ts`, `src/commands/list.test.ts`, `tests/e2e/management.test.ts` |
| metadata completeness | Restored `args[].repeatable` in `serializeArg` and `defaultWindowMode` in `serializeCommand` to ensure full parity with adapter definitions without modifying other fields. | `src/serialization.ts`, `src/serialization.test.ts` |

#### Upstream v2.0.2 merge & security / capability preservation

CLI `2.0.2-fengwk.1` / extension `1.0.37`.

This release merges upstream `origin/main` at `97dc0cd5214b9602bcda78d7422f231ee8a803e9` (`v2.0.2`).

| Area | Change | Paths |
|------|--------|-------|
| upstream merge | Merged upstream OpenCLI 2.0 architecture: site slots scheduling, command admission, output formatters, new Douyin/Xiaohongshu/Proton/DBLP commands, undici 7.30.1 security patch, and removal of obsolete Electron desktop automation. | across repo |
| fork capabilities preserved | Preserved long-lived stream capture (WS frames & HTTP SSE streams), hardened pure-CDP `setFileInput` (objectId/backendNodeId with nodeId fallback), repeatable CLI flags (`Arg.repeatable`), tab-scoped download routing, and single-policy context-scoped adapter tab reclamation (`adapter-tab-reclaim-v1`). | `extension/`, `src/browser/`, `src/daemon.ts`, `src/execution.ts` |
| extension bridge | Bumped extension version to `1.0.37`, integrated upstream idle placeholder URL and chrome-call/describe handlers alongside fork adapter tab ledger. | `extension/` |


#### Production dependency security patch

CLI `1.8.8-fengwk.5` / extension `1.0.36` in `fork-v1.8.8-fengwk.5` supersede the `.4` pair. Pinned `undici` to `7.30.0` to resolve the production Security Audit high-severity findings against `7.29.0`; the Node requirement remains `>=20.18.1`. The extension and adapter tab reclamation protocol are unchanged.

#### Single-policy context-scoped adapter tab reclamation

Paired as CLI `1.8.8-fengwk.4` and extension `1.0.36` in `fork-v1.8.8-fengwk.4`; both must be updated together for capability `adapter-tab-reclaim-v1` and action `reclaim-adapter-tabs` (also includes CLI `1.8.8-fengwk.3` ChatGPT active composer form submit fix).

| Area | Change | Paths |
|------|--------|-------|
| single-policy adapter tab lifecycle | Removed the legacy per-tab TTL CLI option, runtime/browser/protocol TTL fields, and per-tab Chrome alarm expiry. Standalone OpenCLI no longer auto-expires adapter tabs: releasing an adapter lease only detaches automation state and keeps the page open for later reuse while never sharing an active lease. | `src/commanderAdapter.ts`, `src/cli-argv-preprocess.ts`, `src/execution.ts`, `src/help.ts`, `src/runtime.ts`, `src/browser/`, `extension/src/protocol.ts`, `extension/src/background.ts` |
| explicit context reclaim (`reclaim-adapter-tabs`) | Added daemon & extension capability `adapter-tab-reclaim-v1` and action `reclaim-adapter-tabs` (`POST /command` with `{id, action: "reclaim-adapter-tabs", contextId, surface: "adapter", deadlineAt, timeout}`). OpenCLI Hub schedules explicit context-scoped reclamation when an instance is idle; `persistent` (`siteSession: 'persistent'`) and `--keep-tab` adapter tabs are **not** exempt in Hub reclamation. Surplus owned adapter tabs are closed and the last tab in the dedicated automation window is reset to `about:blank` while preserving the window and profile/cookies. | `src/daemon.ts`, `src/daemon-reclaim.ts`, `extension/src/protocol.ts`, `extension/src/background.ts` |
| ownership ledger & legacy alarm cleanup | `adapterTabLedger` persists owned adapter physical tab IDs in `chrome.storage.session` across MV3 service-worker restarts (covering active leases, released tabs, and tabs replaced via `tabs new`). Startup performs a one-time cleanup migration that adopts tab IDs from any legacy `opencli:warm-tab:<tabId>` alarms into the ledger and clears those alarms (cleanup only, no TTL fallback). User tabs, borrowed (`bind`) tabs, `browser`-surface tabs, and tabs moved to user windows are never closed. | `extension/src/background.ts`, `extension/src/background.test.ts` |

### 2026-09-25

#### HTTP SSE stream capture

CLI `1.8.8-fengwk.2` / extension `1.0.35` are paired in `fork-v1.8.8-fengwk.2`;
both must be installed together for the new protocol actions.

| Area | Change | Paths |
|------|--------|-------|
| SSE capture | `startSseCapture` / `readSseCapture` / `stopSseCapture`: incremental capture of `text/event-stream` response bodies via `Network.streamResourceContent` (buffered prefix first, then `Network.dataReceived` chunks in wire order), bounded by an aggregate count + byte budget with oldest-first eviction reported through `dropped`, per-chunk 1 MiB cap flagged via `payloadTruncated`, `sse-error` entries for a failed arm and for `Network.loadingFailed` abnormal termination instead of a silently empty stream, no page fetch/XHR patching and no `Network.*` additions to the `cdp` allowlist. | `extension/src/cdp.ts`, `extension/src/protocol.ts`, `extension/src/background.ts`, `src/browser/page.ts`, `src/browser/cdp.ts`, `src/browser/daemon-client.ts`, `src/types.ts` |
| SSE design note | Capture semantics, ordering, limits, lifecycle | `docs/design/sse-stream-capture.md` |
| direct CDP network drain | Clear stale in-flight request indexes after draining ordinary HTTP capture so late responses cannot throw or corrupt a newer entry. | `src/browser/cdp.ts`, `src/browser/cdp.test.ts` |
| upstream sync | Merged `origin/main` at `24136945847afbfad266c6c46a8cd335377f9112`: removed site sitemaps and the external CLI hub; the fork's browser and plugin features do not depend on either. | `src/cli.ts`, `src/external.ts`, `sitemaps/`, `docs/` |

### 2026-09-15

#### Upstream v1.8.8 merge & security / E2E hardening

Released as CLI `1.8.8-fengwk.1` with paired extension `1.0.34`.

This release includes upstream `origin/main` at `8271afc67e8504bda94c147f446ee29775d08274` (`v1.8.8`).

| Area | Change | Paths |
|------|--------|-------|
| upstream merge | Merged upstream v1.8.8: Xiaohongshu ask chunk-fingerprint lookup and /ai_chat entry, soft-block cooldown retry, duck-typing cross-package CliError, explicit CDP endpoint via `OPENCLI_CDP_ENDPOINT`, Dribbble commands, packaged bundle size reduction (-35%). | `clis/xiaohongshu/`, `src/errors.ts`, `src/runtime.ts`, `package.json` |
| security audit | Upgraded `js-yaml` from `4.3.1` to `4.3.2` to resolve high-severity vulnerability GHSA-2883-xcg3-v3hh. | `package.json`, `package-lock.json` |
| e2e tolerance | Added network restriction / timeout skip guards for dictionary public API e2e tests. | `tests/e2e/public-commands.test.ts` |
| website dispatch | Added secret check to avoid failing website rebuild dispatch in fork repos. | `.github/workflows/docs.yml` |

#### Configurable per-tab reclamation (historical; superseded)

Released as CLI `1.8.7-fengwk.12` with paired extension `1.0.33`; superseded by the single-policy `reclaim-adapter-tabs` architecture in CLI `1.8.8-fengwk.4` / extension `1.0.36`.

| Area | Change | Paths |
|------|--------|-------|
| per-tab TTL (removed in `1.8.8-fengwk.4`) | Historical per-command adapter tab TTL option and protocol field; removed in favor of explicit context-scoped `reclaim-adapter-tabs` scheduled by OpenCLI Hub. | `src/commanderAdapter.ts`, `src/execution.ts`, `src/browser/` |
| MV3 alarm expiry (removed in `1.0.36`) | Historical one-shot Chrome alarms keyed by physical tab ID; replaced by `adapterTabLedger` ownership tracking plus one-time startup alarm cleanup migration. | `extension/src/background.ts`, `extension/src/protocol.ts` |

### 2026-09-02

#### Ephemeral warm-tab reuse

Released as CLI `1.8.7-fengwk.11` with paired extension `1.0.32`.

| Area | Change | Paths |
|------|--------|-------|
| adapter tab lifecycle | Releasing an owned ephemeral adapter lease now detaches automation state but leaves the tab open at its current URL. Later ephemeral sessions may reuse an idle tab from the dedicated adapter window, preferring an exact target URL; actively leased tabs remain ineligible. Persistent and borrowed-tab cleanup semantics are unchanged. | `extension/src/background.ts`, `extension/src/background.test.ts` |

#### Tab-scoped downloads & attach lifecycle

Released as CLI `1.8.7-fengwk.10` with paired extension `1.0.31`.

| Area | Change | Paths |
|------|--------|-------|
| tab-scoped downloads | Resolve the active command tab before `wait-download` and route tab-scoped waits via `chrome.debugger` `Page.downloadWillBegin`/`Page.downloadProgress` events (`source.tabId`); `chrome.downloads` is consulted only to attach the final DownloadItem through begin-evidence/time/claim correlation (Chrome offers no guid→DownloadItem join, so the match is narrowed correlation, not proven absolute). Concurrent ephemeral tabs no longer consume each other's Page download events. | `extension/src/background.ts`, `extension/src/cdp.ts` |
| attach lifecycle & packaging | Coalesce concurrent per-tab attach calls, await `Page.enable` on attach/re-attach, and pause/resume tab download waiters across forced detach. `scripts/package-fork.sh` allows `Page.enable` for download event routing while continuing to forbid file chooser interception and `showPicker`. | `extension/src/cdp.ts`, `scripts/package-fork.sh` |

### 2026-08-28

#### Upstream merge / release

This fork now includes upstream `origin/main` at
`90d507091cbec9d01334a0d0a8c784c522d490f3` through a two-parent merge
commit. The merge commit intentionally kept the previous fork versions
(`1.8.7-fengwk.8` / `1.0.29`); this release then bumps them independently to
CLI `1.8.7-fengwk.9` and extension `1.0.30`.

| Area | Upstream increment carried into the fork | Paths |
|------|------------------------------------------|--------|
| security / dependencies | Patched `js-yaml` at `4.3.1`, the dependency refresh for CVE-2026-13697, and the `undici` `7.29.0` lock update are retained; the Node floor is declared as `>=20.18.1` to match `undici` 7.x. | `package.json`, `package-lock.json`, `bun.lock` |
| runtime | Cross-platform `scripts/prepare.cjs` is retained with the fork's `OPENCLI_SKIP_PREPARE_BUILD=1` packaging fence. Preferred profile routing, `OPENCLI_SITE_SESSION`, structured network capture with credential/CSRF redaction, and credential-free extension `/ping` requests are retained. | `scripts/prepare.cjs`, `src/browser/`, `src/daemon*.ts`, `src/execution.ts`, `extension/src/background.ts` |
| adapters | The browser-backed Gmail adapter and new/updated Pinterest, Midjourney, Trip.com, Google Images, Pixiv novel, and structured Jike capabilities are included, together with the upstream adapter drift fixes and sitemap/docs updates. | `clis/`, `docs/adapters/`, `sitemaps/`, `cli-manifest.json` |
| fork capabilities retained | Long-lived WebSocket capture, pure-CDP `setFileInput`, repeatable arguments, session lease/recovery (including bounded signal recovery), startup-placeholder reuse, fork update policy, and fork packaging/release scripts remain available. | `src/browser/`, `src/session-lease.ts`, `extension/src/`, `src/update-check.ts`, `scripts/package-fork.sh`, `.github/workflows/fork-release.yml` |

### 2026-07-22

#### Runtime / extension

||| Area | Change | Paths |
|||------|--------|--------|
||| startup placeholder reuse | New `findStartupPlaceholderWindow` / `adoptStartupPlaceholderWindow` flow in the service-worker lease bootstrap adopts the Chrome startup placeholder tab (`about:blank` / `chrome://newtab/` / `chrome://new-tab-page/`) instead of calling `chrome.windows.create` for the `automation` role. The candidate must be a normal window holding exactly one tab that is un-leased, un-grouped, and whose URL is in the `STARTUP_PLACEHOLDER_URLS` whitelist; `adoptStartupPlaceholderWindow` re-queries and re-validates the candidate before claim so any TOCTOU mutation (window closed, second tab opened, URL navigated away, tab leased/grouped by another session) returns null and falls through to `chrome.windows.create`. Interactive role deliberately skips adoption so the chrome.tabs.group flow that owns the visible tab group keeps working. `windowId` is persisted to `chrome.storage.session` immediately so a worker crash before the next `tabs.update` does not duplicate the owned window. | `extension/src/background.ts`, `extension/src/background.test.ts` |

### 2026-07-21

#### Runtime / extension

|| Area | Change | Paths |
||------|--------|--------|
|| setFileInput nodeId | Replace `Page.setInterceptFileChooserDialog` / `el.showPicker()` / `el.click()` fallback with a pure-CDP `DOM.getDocument` → `DOM.querySelector({nodeId, selector})` → `DOM.setFileInputFiles({ files, nodeId })` path (the shape Windows Chrome accepts from direct CDP attachments when objectId+backendNodeId is rejected with `-32000 Not allowed`). Raw `{code,message}` CDP rejections are normalized to Error via `normalizeCdpError` so the predicate no longer silently breaks on `[object Object]`. DOM.describeNode protocol rejections route to the same fallback. Direct transport/lifecycle failures still surface the original error. `Runtime.releaseObject` released best-effort. `Page.setInterceptFileChooserDialog`, `Page.fileChooserOpened`, and `Page.enable` are gone from the file-chooser path — no chooser interception, no in-page picker driving, no DataTransfer fallback. A later download-wait change uses `Page.enable` only to receive Page download lifecycle events. Strict HTMLInputElement[type=file] validation + legacy "No element found matching selector: <query>" prefix preserved across both direct and fallback paths. | `extension/src/cdp.ts`, `extension/src/cdp.test.ts` |
|| setFileInput 1.0.26 (superseded) | Direct CDP path: `Runtime.evaluate` → `objectId` + `DOM.describeNode({objectId})` → `DOM.setFileInputFiles({ files, objectId, backendNodeId })`; its chooser fallback is superseded by the pure-CDP nodeId path above. `Runtime.releaseObject` released best-effort. Strict HTMLInputElement[type=file] validation with precise not-file-input error; legacy "No element found matching selector: <query>" message preserved for plugin selector fallback. | `extension/src/cdp.ts`, `extension/src/cdp.test.ts` |
|| daemon body cap | 1 MiB cap preserved; over-limit requests now drain + respond with structured HTTP 413 (`errorCode: request_body_too_large`, `error`, `errorHint`, `receivedBytes`, `limit`). No `req.destroy()` / socket reset. Extracted reader to `src/daemon-body.ts` for unit-testing. | `src/daemon.ts`, `src/daemon-body.ts`, `src/daemon-body.test.ts`, `src/daemon-utils.ts`, `src/daemon.test.ts` |
|| daemon-client 413 | 413 response is surfaced as a typed `BrowserCommandError(code='request_body_too_large')` and never auto-retried (1 fetch attempt, no `ensureBrowserBridgeReady`, no `daemon_shutting_down` retry). Daemon's own `error`/`errorHint` preserved verbatim. | `src/browser/daemon-client.ts`, `src/browser/daemon-client.test.ts` |
|| js-yaml security | Raised the direct production dependency floor from `^4.1.0` to `^4.3.0`, outside the `GHSA-52cp-r559-cp3m` affected range `<4.3.0`. | `package.json`, `package-lock.json` |

### 2026-07-18

#### Runtime / extension

| Area | Change | Paths |
|------|--------|--------|
| WS capture | `startWsCapture` / `readWsCapture`; arm before Network.enable; empty URL pattern for dedicated tabs | `extension/src/cdp.ts`, `extension/src/protocol.ts`, `extension/src/background.ts`, `src/browser/page.ts`, `src/browser/cdp.ts`, `src/browser/daemon-client.ts`, `src/types.ts` |
| WS design note | Capture semantics & pitfalls | `docs/design/ws-stream-capture.md` |
| setFileInput (historical; superseded) | Prefer `showPicker()`, 8s chooser wait, `DOM.describeNode` backendNodeId fallback; superseded by the 2026-07-21 pure-CDP nodeId path. | `extension/src/cdp.ts` |
| CLI args | `Arg.repeatable` + Commander collect; manifest field | `src/registry.ts`, `src/commanderAdapter.ts`, `src/manifest-types.ts`, `src/build-manifest.ts` |

#### Adapter (plugin only — not in core `clis/`)

| Area | Change | Location |
|------|--------|----------|
| chatgpt-agent | Protocol stream ask, sequential upload, file chip download, image export | `~/proj/my-opencli/packages/chatgpt-agent` via official `opencli plugin install` |

#### Packaging / release

| Item | Purpose |
|------|---------|
| `scripts/package-fork.sh` | Build CLI + extension; emit versioned npm `.tgz`, extension zip, `SHA256SUMS`, `build-info.json` under `artifacts/` (or `--output-dir`) |
| `.github/workflows/fork-release.yml` | Tag `fork-v*` / manual dispatch packaging; Actions artifact upload; GitHub Release attach for tags only (no npm publish) |

**Current versions**

| Component | Version |
|-----------|---------|
| CLI (`@jackwener/opencli`) | `2.0.2-fengwk.7` (paired tag: `fork-v2.0.2-fengwk.7`) |
| Extension | `1.0.39` (`compatRange`: `>=1.8.7`) |

### Auto-update policy (fork)

Fork builds (`*-fengwk.*` versions) are **not** published to upstream npm and must **not** use upstream auto-update discovery:

- CLI background update check (npm registry `@jackwener/opencli`) is disabled.
- Exit-time update notices and doctor “latest extension” cache reads from upstream GitHub Releases are disabled.
- Upgrade by installing the fork Release artifacts (`.tgz` / extension zip) from `fengwk/OpenCLI` tags `fork-v*`, not via `npm install -g @jackwener/opencli`.
- Optional override for any build: set `OPENCLI_DISABLE_UPDATE_CHECK=1|true|yes`.

---

## Merge checklist (into upstream)

1. **Stream capture APIs (WS + SSE)** — review for multi-tab lease safety; document extension version bump if protocol actions are new.
2. **setFileInput** — upstream may already have partial chooser work (#2108); rebase carefully on `extension/src/cdp.ts`.
3. **`Arg.repeatable`** — low risk; useful beyond this fork.
4. **chatgpt-agent** — prefer shipping as **plugin**, not core `clis/`, unless upstream wants a first-party agent adapter.
5. Drop fork-only docs (`FORK.md`) or fold into upstream CHANGELOG when landing.
6. Do **not** land fork release workflow / version branding as-is without renaming.

---

## Runtime requirements for chatgpt-agent plugin

| Capability | Source |
|------------|--------|
| `page.startWsCapture` / `readWsCapture` | This fork’s extension + CLI |
| `page.startSseCapture` / `readSseCapture` / `stopSseCapture` | This fork’s extension + CLI |
| `page.setFileInput` | Extension CDP (reload after package) |
| `page.waitForDownload` | Fork extension; completion is scoped to the command tab |
| `clis/chatgpt/utils.js` | Host package (plugin resolves via `host-chatgpt.js`) |

---

## Quick build / package

```bash
cd ~/proj/OpenCLI
npm ci
(cd extension && npm ci)

# Default output: ./artifacts/
./scripts/package-fork.sh

# Explicit output directory (CI / temp validation)
./scripts/package-fork.sh --output-dir /tmp/opencli-artifacts

# Optional Windows Downloads copy (never used by CI)
./scripts/package-fork.sh --copy-to-windows-downloads
```

Artifacts (version-based names, no timestamps):

- `jackwener-opencli-1.8.8-fengwk.5.tgz`
- `opencli-extension-v1.0.36.zip`
- `SHA256SUMS`
- `build-info.json`

```bash
# install CLI from the tarball (not npm publish)
npm install -g ./artifacts/jackwener-opencli-1.8.8-fengwk.5.tgz
opencli --version   # → 1.8.8-fengwk.5

# plugin
opencli plugin install ~/proj/my-opencli/packages/chatgpt-agent
opencli chatgpt-agent ask --help
```

### GitHub fork release

1. Ensure `package.json` version is `X` and commit any regenerated `cli-manifest.json` / `extension/dist`.
2. Tag exactly `fork-vX` (example: `fork-v1.8.8-fengwk.5`) and push the tag.
3. Workflow `Fork Release` packages, uploads the Actions artifact bundle, and attaches tgz/zip/SHA256SUMS/build-info.json to the GitHub Release.
4. Never runs `npm publish` or upstream website dispatch jobs.
