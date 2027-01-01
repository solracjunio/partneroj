<p align="center">
  <img src="docs/partneroj-readme-icon.png" alt="Partneroj app icon" width="96" />
</p>

<h1 align="center">Partneroj</h1>

> **v1.0**, released in January 2027. Built since November 2026.

<p align="center">
  <strong><a href="https://demo.partneroj.com.br">Try the live demo</a></strong><br />
  No sign-up: one tap gets you a fictitious project of your own, erased every night. The app is in Portuguese.
</p>

<p align="center">
  <img src="docs/demo.gif" alt="A visitor enters the demo, records an expense and casts the vote that closes a ballot" width="320" />
</p>

**Watch the 80-second tour** (no sound, captions in English):

https://github.com/user-attachments/assets/ced96aaf-5146-4c1e-b82f-9285446643f1

An open-source API and web app for business partners to manage a shared venture together: expenses with receipts, a notification to everyone on every entry, voting to dispute an entry, and a final settlement based on each partner's share.

Its first real use is the construction of a house shared by three partners, starting in January 2027.

_Partneroj_ is Esperanto for "partners".

## What this project shows

- **Money rules that are tested, not assumed:** property-based tests on splits and balances, mutation testing that must leave no survivor in the domain, and entries the database refuses to change.
- **Security by design:** passwordless sign-in with passkeys, and each partnership isolated from the others, with a test on the API routes.
- **The same engine as production:** database tests run on a real Postgres, and CI drives the built app in a browser from entry to vote.

## Core ideas

- **Money as integer cents** (`bigint`), never floating point.
- **Immutable entries:** mistakes are fixed with a reversal entry, never by editing or deleting.
- **A tested invariant:** the sum of the partners' balances always equals the sum of the accounts' balances.
- **Full transparency:** every partner sees everything and gets notified of every entry.
- **Fair splits:** shares are integer weights, and rounding uses the largest remainder method, so equal partners never differ by more than one cent.

## Stack

TypeScript · NestJS · PostgreSQL + Drizzle · pg-boss · React + Vite (PWA) · Web Push · Passkeys · Zod · Scalar (API reference) · Vitest + Testcontainers + fast-check + Stryker + Playwright · Docker Compose · Caddy

## Technical decisions

Every significant decision is recorded as an ADR in [`docs/adr/`](docs/adr/). ADRs and docs are written in Portuguese, the code in English ([ADR 0001](docs/adr/0001-idioma-do-projeto.md)).

## Disclaimer

Partneroj does not replace an accountant and does not determine who owns an asset. It records who contributed how much.

## License

[MIT](LICENSE)
