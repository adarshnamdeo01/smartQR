# PRD: Lucy Branch Bento Reframe & Admin Scan/Code Controls

## Introduction
Upgrade the SmartQR platform on the `Lucy` branch with a reframed Frosted Glass Bento customer experience (`PublicBusiness`), editable 4-digit shop codes without changing QR/NFC links, and complete scan-count management (last scanned timestamp + per-shop and global scan resets) in the admin panel.

## Goals
- Reframe `PublicBusiness` with a Frosted Glass Bento mobile UI free of removed review-generation copy.
- Allow editing the 4-digit `shopCode` on existing businesses without changing `businessId`, QR URLs, or NFC URLs.
- Track and display `lastScannedAt` across admin views and enable single-shop and global scan resets synced with `Scan` logs.

## User Stories

### US-001: Store lastScannedAt timestamp on scan
**Description:** As an admin, I want each scan to record `lastScannedAt` on the business so I know when a shop was last visited.
**Acceptance Criteria:**
- [ ] `lastScannedAt` (`Date | null`, default `null`) exists on `Business` schema.
- [ ] QR, NFC, and 4-digit code lookups atomically increment `scans` and set `lastScannedAt`.
- [ ] Syntax check passes (`node --check`).

### US-002: Admin scan reset endpoints and legacy timestamp fallback
**Description:** As an admin, I want endpoints to reset scan counts per shop or globally and backfill missing `lastScannedAt` values from existing `Scan` logs.
**Acceptance Criteria:**
- [ ] `POST /api/businesses/reset-scans` resets all `Business.scans` to `0`, `lastScannedAt` to `null`, and deletes all `Scan` docs.
- [ ] `POST /api/businesses/:id/reset-scans` resets one business's `scans`/`lastScannedAt` and removes its `Scan` logs, returning `404` for unknown IDs.
- [ ] `GET /api/businesses` and `GET /api/businesses/:id` surface `lastScannedAt` (falling back to latest `Scan.createdAt` if unset).
- [ ] Syntax check passes (`node --check`).

### US-003: Admin UI for editable shop code, last scanned time, and scan resets
**Description:** As an admin, I want to edit a shop's 4-digit code, view last scanned dates/times, and reset scans from the overview, businesses list, and individual shop page with confirmation.
**Acceptance Criteria:**
- [ ] `BusinessForm` unlocks `shopCode` + "Generate unique ID" in edit mode with a note that QR/NFC links remain unchanged.
- [ ] `Dashboard`, `Businesses`, and `BusinessForm` display formatted `lastScannedAt` and accessible native `<dialog>` confirmations to reset one shop or all scans.
- [ ] Production build passes (`npm run build`).
- [ ] Verify in browser.

### US-004: Reframe PublicBusiness as Frosted Glass Bento
**Description:** As a customer scanning a QR/NFC tag, I want a balanced, responsive Frosted Glass Bento profile without leftover review-copy captions or cropped logos.
**Acceptance Criteria:**
- [ ] Remove `"Copies a ready-to-paste review automatically"` caption, unused `reviewDraft` generation, and review clipboard toast from `PublicBusiness`.
- [ ] Reframe logo medallion and bento cards with shop-accent radial glow, `backdrop-filter` glass surfaces, tactile tap feedback, forced-colors support, and `in oklab` fallbacks.
- [ ] Add a balanced Frosted Bento quick-share action card so bottom spacing stays cohesive on mobile viewports.
- [ ] Production build passes (`npm run build`).
- [ ] Verify in browser at mobile width.
