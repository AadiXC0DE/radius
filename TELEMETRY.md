# Telemetry & Privacy

## Open-Source & Local Builds: Off by Default

When you clone this repository and build or run Radius Browser from source (`pnpm dev` or `pnpm build:mac:unsigned`), **all outbound telemetry and analytics are disabled by default**:

- **Sentry:** `RADIUS_BROWSER_SENTRY_DSN` is empty (`""`), so neither the main nor renderer Sentry SDK initializes.
- **Product Analytics (PostHog):** `MAIN_VITE_INSPECTOR_API_BASE_URL` is unset, so no analytics timers start and no events are queued or sent.
- **Chat & Agent Evaluation Telemetry (Braintrust):** `shareChatTelemetry` defaults to `false`, only runs in packaged official builds when opted in, and no backend URL is configured in OSS builds.
- **Hosted Auth, Sync & Cloud Agents:** All default to **off** without explicit build/runtime configuration.

You can also force-disable all telemetry and update checks in any build by setting:

```bash
RADIUS_TELEMETRY_DISABLED=1
```

See `radius/src/main/lib/observability/telemetry-switch.ts` for the master switch implementation.

---

## Official Signed Releases: What Is Collected

Official signed Radius Browser releases distributed from [radiusbrowser.com](https://radiusbrowser.com) inject production backend and Sentry configuration at release build time. Here is a complete breakdown of every telemetry pipeline in the app:

### 1. Crash & Performance Diagnostics — **Sentry**
- **Code:** `radius/src/main/lib/observability/sentry-runtime.ts`, `radius/src/renderer/lib/observability/sentry-runtime.ts`, `packages/observability/`
- **What is sent:** Uncaught main/renderer exceptions, native crash minidumps, sampled performance traces, 5% main-process CPU profiling (`@sentry/profiling-node`), periodic 60-second runtime health gauges (CPU, memory, event-loop lag, tab renderer count), structured diagnostic logs, and bounded diagnostic snapshots for specific failures (e.g. tab-close or browser-import error classification). Tagged with app version, release channel (`stable`/`nightly`), OS version, and either the signed-in account ID (for crash remediation/follow-up) or a random per-install ID when signed out.
- **Privacy protections:** `sendDefaultPii: false`. Events, breadcrumbs, logs, and attachments pass through `packages/observability` sanitizers (`sanitizeSentryEvent`, `sanitizeSentryBreadcrumb`, `sanitizeSentryLog`) to strip credentials, bearer/API tokens, JWTs, query strings, `/Users/<name>` home paths, private payload keys (prompts, responses, cookies, headers, code/diffs), and third-party visited webpage URLs. Session Replay (`0.5%` baseline / `1%` on error) runs with `privateReplayOptions` masking text and inputs.
- **Availability:** Off by default in source/OSS builds (empty `RADIUS_BROWSER_SENTRY_DSN`). In official releases, crash diagnostics are enabled to diagnose stability regressions (`RADIUS_TELEMETRY_DISABLED=1` disables main-process outbound Sentry transport).

### 2. Product Analytics — **PostHog** (via Radius Backend)
- **Code:** `radius/src/main/lib/product-analytics.ts`, `radius/src/shared/product-analytics/contracts.ts`, `radius/src/main/features/browser-harness/telemetry/production.ts`
- **Endpoint:** `POST /api/analytics/events` on the configured Radius backend (the desktop app embeds no PostHog API key; events are forwarded server-side to PostHog). Requests include `X-Install-Id` and, when signed in, `Authorization: Bearer <access token>` to associate usage counts with the account.
- **What is sent:** Strict allowlisted event names and coarse enum/numeric properties only:
  - Activity & core usage counts: `radius_active_interval`, `radius_message_sent` (includes `model` and `harness`), `radius_omnibox_search`
  - Onboarding funnel steps: `radius_nux_started`, `radius_nux_step_viewed`, `radius_nux_step_completed`, `radius_nux_interaction`, `radius_nux_step_failed`, `radius_nux_completed`, `radius_nux_abandoned` (includes `nux_run_id`, `app_version`, `is_packaged`, `provider`, `harness`, `setup_lane`, `source`, `reason`)
  - Browser-agent tool health: coarse action names, durations, and failure categories (no URLs, DOM content, or arguments)
- **What is never sent:** Prompts, model outputs, visited URLs, search queries, page contents, file paths, or credentials.
- **How to disable:** Launch with `RADIUS_TELEMETRY_DISABLED=1`, or build from source.

### 3. Chat & Agent Quality Evaluation — **Braintrust / Evaluation Pipeline** (Opt-In)
- **Code:** `radius/src/main/lib/observability/chat-telemetry/chat-turn-recorder.ts`, `config.ts`, `client.ts`
- **Gating:** Controlled by **Settings → Privacy → "Use my chats to improve Radius"** (`shareChatTelemetry`). Defaults to **`false`**, is disabled in unpackaged/source builds, and honors `RADIUS_TELEMETRY_DISABLED=1`.
- **What is sent (only when enabled in official builds):** When a chat turn finishes, the prompt, assistant reply, tool call names with size-bounded payloads, and turn metadata (provider, model ID, mode, reasoning effort, token usage, `domainSkill`, `errorMessage`, `appVersion`, `environment`, and conversation/session/turn IDs) are posted to the Radius backend (`POST /api/telemetry/chat-turns`) with `X-Install-Id` and, when signed in, `Authorization: Bearer <access token>`. The desktop app holds no Braintrust or third-party telemetry API keys.
- **What is never sent when disabled:** Turning off **"Use my chats to improve Radius"** stops all turn recording immediately (including any in-flight turn); no prompt or assistant text leaves your machine.

### 4. Auto-Update Checks
- **Code:** `radius/src/main/lib/updates/update-controller.ts`, `radius/build/radius-build-metadata.ts`
- **What is sent:** Official signed builds check the configured ReleaseKit update feed (`release-kit.dev`) for new versions (`stable` / `nightly`), transmitting app version, OS/arch, update channel, a per-install ID (`installId`/`deviceId`), and update lifecycle events (`check-started`, download/install outcomes).
- **How to disable:** Disabled automatically in source/dev/unsigned builds and whenever `RADIUS_TELEMETRY_DISABLED=1` is set.

---

## Summary Table

| Service | Purpose | Source / OSS Builds | Official Releases | Opt-Out |
| --- | --- | --- | --- | --- |
| **Sentry** | Crashes, errors, perf traces (PII-scrubbed) | **Off** | On | `RADIUS_TELEMETRY_DISABLED=1` |
| **PostHog** (via backend) | Coarse feature & NUX event counts | **Off** | On | `RADIUS_TELEMETRY_DISABLED=1` |
| **Braintrust / Chat Eval** (via backend) | Agent turn transcripts & tool telemetry | **Off** | Opt-in (`shareChatTelemetry`) | Settings toggle or `RADIUS_TELEMETRY_DISABLED=1` |
| **Update Checks** | Version check against release feed | **Off** | On | `RADIUS_TELEMETRY_DISABLED=1` |
