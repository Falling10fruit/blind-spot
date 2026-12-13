# MapSpot

**After the headlines.** MapSpot is a community-driven Progressive Web App for reporting and verifying unexploded ordnance (UXO), landmines and other explosive hazards.

> ⚠ Never approach, touch or move suspected munitions. Keep your distance, warn others, and contact local authorities or a mine-action organisation.

Live: <https://blind-spot-33a21.firebaseapp.com> (installable as a PWA). Icon made with Claude.

## Features

- **Hazard maps**: create a map, pick exactly where it opens (click, drag, search, GPS or typed coordinates) and share its 8-character code.
- **Reporting**: an explicit *Report Hazard* mode (so panning never creates reports by accident) or *Report at My GPS Location*, with hazard type, danger radius and description.
- **Real-time markers**: amber dashed radius for unverified reports, solid crimson for verified hazards, muted slate for cleared ones (hideable).
- **Invite-only verifiers**: the creator (and any verifier) generates single- or multi-use invite links (`?mapId=<id>&invite=<code>`); redeeming one grants verifier clearance in a single Firestore transaction. Only verifiers can verify, clear or delete reports, enforced in `firestore.rules`.
- **Map management**: members can leave a map; the creator can delete it (with all reports and invites) and remove verifiers.
- **Opt-in proximity alerts**: while the app is open, alerts you (system notification plus in-app banner) when you enter a report's danger radius. Off by default; GPS stops when the page is hidden or closed.
- **Offline-tolerant**: Firestore's persistent cache keeps maps readable and queues reports while you're offline; the service worker caches the app shell.

## Development

```bash
npm install
cp .env.example .env   # or create .env with the keys below
npm run dev
```

`.env`:

```
VITE_GOOGLE_MAPS_API_KEY=...        # Maps JavaScript API (+ Places API for search)
VITE_GOOGLE_MAPS_MAP_ID=...         # optional; defaults to DEMO_MAP_ID
```

## Build & deploy

```bash
npm run build                                   # outputs dist/ incl. favicon, manifest, sw.js
firebase deploy --only firestore:rules,firestore:indexes,hosting
```

## Data model

| Path | Notes |
| --- | --- |
| `maps/{mapId}` | `title, description, regionLabel?, initialCenter (GeoPoint), initialZoom, defaultAlertRadiusMeters, createdBy, createdAt, verifierUids[], memberUids[]` |
| `maps/{mapId}/reports/{id}` | `location (GeoPoint), hazardType, description, dangerRadiusMeters, status, reportedBy, reportedAt, verifiedBy, verifiedAt, verifierNote` |
| `maps/{mapId}/invites/{code}` | `code, label, createdBy, createdAt, maxUses, usedCount, revoked` |
| `maps/{mapId}/redemptions/{uid}` | `inviteCode, redeemedAt, name?`: one per redeemed invite; lets the rules tie the `usedCount` increment to the `verifierUids` change |
| `users/{uid}` | `name, updatedAt` (owner-only) |
