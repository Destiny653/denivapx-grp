# Denivapx Image Hosting — Implementation Plan

## Scope and approach
Denivapx is an image-hosting control plane and API surface for organizations. The Next.js dashboard loads live organization, image, key, settings, and request data from the FastAPI service. Dashboard changes are persisted through API requests; application data is not seeded from browser fixtures or `localStorage`.

The Python API uses Neon PostgreSQL for metadata and Cloudflare R2 for image bytes when configured. Local filesystem storage is retained for local development. Neon Managed Auth remains behind the Python API, with the frontend acting only as an API client.

## Product behavior
- Organizations create an account, choose a project, and issue/revoke access tokens.
- Token-authenticated clients upload an image through the SDK/API and receive a public access URL plus image ID, filename, dimensions, mime type, and byte size.
- Title and description are optional. Filename mode is configurable per organization: title slug or immutable image ID.
- Storage usage, upload-size limits, allowed mime types, and retention behavior are configurable, never hard-coded in the UI.
- Dashboard surfaces upload activity, image library, API request volume, current storage, configured limit, and operational status.
- Local filesystem storage supports development; Cloudflare R2 is used when server-side R2 configuration is complete.

## Project structure
- `app/` — Next.js App Router pages, dashboard, auth forms, and styling.
- `lib/api.ts` — frontend API origin configuration.
- `denivapx-server/` — canonical Python API service: versioned routes, authentication, validation, storage adapters, configuration, and tests.
- `denivapx-sdk/` — installable Python SDK package.
- `denivapx-js/` — installable, type-safe npm SDK package named `denivapx`.
- `README.md` — setup, local development, API contract, and migration notes.

## Design direction

### Considered styles
- **Monochrome operations console** — 0.07
- **Editorial developer ledger** — 0.06
- **Soft SaaS workspace** — 0.04

### Chosen style: Monochrome operations console

**Design movement:** Inspired by late-90s network operations panels and contemporary developer infrastructure consoles: high signal, low ornament, confident utility.

**Core principles:** (1) telemetry first, (2) every control has a visible state, (3) dense but calm hierarchy, (4) no decorative friction.

**Color philosophy:** Near-black for primary actions and navigation, paper white for the working canvas, cool gray for structure, and one muted green signal for healthy operational state. Color is reserved for meaning, not decoration.

**Layout paradigm:** A fixed left rail anchors the product identity and navigation while the main canvas uses asymmetrical horizontal bands: command header, telemetry strip, then a two-column working area with the upload queue and library taking priority over secondary activity.

**Signature elements:** 1) square status chips with left-edge signal bars, 2) oversized mono numerals for telemetry, 3) black utility panels with white code snippets.

**Interaction philosophy:** Controls expose the system state rather than hiding it. Upload is a drawer-like panel with an explicit drop target and visible post-upload response. Destructive actions are visually separated. Navigation changes the active workspace without losing context.

**Animation:** Use restrained 120–180ms opacity/translate transitions for tabs, drawers, and toast feedback. Avoid springy motion, parallax, or looping decoration.

**Typography system:** Use `Inter` for UI and `IBM Plex Mono` for tokens, metrics, URLs, and code. Headlines are compact semibold; body copy is neutral and short. Labels use uppercase mono microcopy with letter spacing.

**Brand essence:** Denivapx is an image delivery layer for teams that want an API they can understand and configure. Personality: exact, prepared, independent.

**Brand voice:** Direct, operational, and calm. Example lines: “Ship images without shipping your storage strategy.” “Your files stay local until you decide otherwise.”

**Wordmark & logo:** A compact square mark made from three offset horizontal bars, suggesting a file path, an API route, and a storage tier; the wordmark is set in a compact grotesk beside it.

**Signature brand color:** `#17191c` (ink black), paired with a single operational green `#7fc6a4`.

## Implementation notes
- Dashboard routes require a valid server-verified Neon Auth session.
- Server notes document the API boundary: generated organization-scoped bearer keys, image metadata, storage provider, and organization settings.
- Avoid rounded cards and pill UI. Use square corners, 1px borders, and strong horizontal rules.
- Keep public-facing URLs relative in the browser; production URLs are assembled by the API from the configured public origin.
