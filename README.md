# ReLife Digital Product Passport and Repairability Platform

ReLife is a responsive full-stack local prototype for keeping private, source-aware digital product passports. It was implemented from the supplied project report and deliberately does not claim unbuilt integrations.

## What works

- Account registration, sign-in, sign-out, and local account deletion
- Salted Node `scrypt` password hashes and opaque, HTTP-only session cookies
- Owner-scoped product creation, editing, and deletion
- Digital product passports with explicit **User provided** field provenance
- Warranty date and status tracking
- Private document upload, type and 2 MB size validation, owner-only download, and removal
- Lifecycle events for maintenance, repair, part replacement, refurbishment, inspection, and other activity
- Repairability information that can only be marked available when it has a source reference
- A deliberately empty service directory until reliable provider records are added
- Revocable and optionally expiring share links with generated QR images
- Public shared-passport view limited to owner-selected identity, warranty, sourced repairability, and/or event sections; it excludes documents, identifiers, notes, costs, account data, and purchase details
- Responsive desktop and mobile interface with keyboard-friendly native controls

## Actual stack

- **Node.js 20+** and built-in Node modules only; no package installation is required.
- A single Node HTTP server provides the API, static files, file access controls, and client-app fallback routes.
- JSON persistence at `data/relife-data.json` and private document bytes under `data/uploads/`.
- Vanilla HTML, CSS, and browser JavaScript for a dependency-free front end.

The QR image is rendered by the public `api.qrserver.com` endpoint from the already-public share URL; the textual share link remains available if that image service is offline. ReLife does not send documents, product identifiers, or account data to that QR renderer. It does send the share URL, including its secret token, so generate the QR image yourself before any public deployment. Because the server listens only on `127.0.0.1`, share links and QR codes open only on this computer.

## Folder layout

`server.js`, `package.json` and `start-relife.cmd` sit in the project root; `index.html`, `app.js` and `styles.css` go in `public/`; `data/` is created on first run. Do not commit or share `data/`: it holds email addresses, password hashes, and private documents.

## Run locally

1. Double-click `start-relife.cmd` in this folder. It uses the bundled Node runtime when available, so it does not require `npm`.
2. Keep the command window open while using the app.
3. Visit `http://127.0.0.1:4173`.

Alternatively, from PowerShell in this folder, run:

```powershell
& "$env:USERPROFILE\.cache\codex-runtimes\codex-primary-runtime\dependencies\node\bin\node.exe" .\server.js
```

If neither command finds Node, install Node.js 20 or newer, close and reopen PowerShell, then use `npm start` or `node .\server.js`.

For development with automatic restart, use `npm run dev` with Node 20 or newer.

## Verification checklist

The intended end-to-end flow is:

1. Register an account with a password of 10 or more characters.
2. Create a product passport with the required name, brand, and category fields.
3. Add a lifecycle event and confirm it appears in the dashboard and timeline.
4. Upload an allowed document smaller than 2 MB, download it, then remove it.
5. Set Availability to **Available with a source** but leave Source reference empty (the server must reject it), then add a source reference.
6. Generate a time-bound share link, open it in a separate browser tab, and confirm private identifiers and documents are absent.
7. Revoke the link and confirm its shared route returns an unavailable state.

## Prototype boundary and production path

This local build has actual application workflows and owner checks, but it is not ready for handling real-user data on the public internet. Its JSON persistence and file system are intentionally local; server sessions are in memory and are invalidated on server restart. Before deployment, move product records to a managed database, move uploads to protected object storage (for example Vercel Blob), use production authentication with secure secret management, enforce HTTPS and rate limiting, add CSRF protection, validate malware/file content, configure logging/backups, and review legal/privacy obligations.

No manufacturer integration, automatic authenticity validation, payment, logistics, warranty adjudication, live provider network, or external AI feature is represented as implemented.
