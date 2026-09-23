# RideMate

University carpooling for Bangladesh: students offer and join rides, pool onto shared
requests, chat and call each other, negotiate fares, and follow the driver live on a map.

- **App** — React 19 + TypeScript + Vite + Tailwind v4, wrapped for Android with Capacitor.
- **API** — Express + Prisma + PostgreSQL (`server/`).
- **Hosting** — frontend on Vercel, API on Render (`render.yaml`), database on Neon.

## What's in it

| Area | What it does |
| --- | --- |
| Rides & pools | Search by route, join a ride or a pool request, per-segment fair fares, favourites, ratings |
| Fare offers | Riders can offer their own price for a seat; the driver accepts, counters or declines |
| Live trip tracking | The driver starts a trip and shares their location; riders see them on a map with an ETA |
| Messages | Inbox + Messenger-style chat between a driver and each matched rider, with read receipts |
| Calls | Free in-app voice calls (WebRTC) or a regular phone call |
| Push notifications | Messages, incoming calls, offers and trip updates reach the phone when the app is closed |

## Running it locally

```bash
npm install
npm --prefix server install
cp server/.env.example server/.env      # fill in DATABASE_URL and JWT_SECRET at minimum
npm --prefix server run db:migrate
npm run dev:all                          # Vite on :5173, API on :4000
```

Useful scripts (root): `npm run build`, `npm run lint`, `npm run test:e2e`, `npm run cap:sync`.
Server (`server/`): `npm test`, `npm run typecheck`, `npm run db:seed`.

Tests need a Postgres reachable through `DATABASE_URL` — CI uses a service container.
Don't point `npm test` at a database you care about: the tests create and delete their own rows.

## Configuration

Server (`server/.env`, see `server/.env.example`):

| Variable | Purpose |
| --- | --- |
| `DATABASE_URL` | PostgreSQL connection string |
| `JWT_SECRET` | Signs sessions. **Required in production** — the server refuses to start without it |
| `GROQ_API_KEY` | Helpline chatbot |
| `GMAIL_*` | OTP emails via the Gmail API |
| `FIREBASE_SERVICE_ACCOUNT` | Optional. Service-account JSON (one line) that enables push notifications |
| `TURN_URLS`, `TURN_USERNAME`, `TURN_CREDENTIAL` | Optional TURN relay so free calls connect on every mobile network |

Frontend (`.env`): `VITE_API_HOST` (LAN IP, for a real phone in dev) or `VITE_API_BASE_URL`
(deployed API, for Vercel / release APKs).

## Push notifications (one-time setup)

Push uses Firebase Cloud Messaging. The code is in place; it stays dormant until you add credentials:

1. Create a Firebase project and add an **Android app** with package name `com.ridemate.app`.
2. Download `google-services.json` into `android/app/`. (The Gradle build already applies the
   Google-services plugin whenever that file exists.)
3. In Firebase → Project settings → Service accounts, generate a private key. Set the JSON, minified
   to one line, as `FIREBASE_SERVICE_ACCOUNT` on Render.
4. `npm run cap:sync`, then rebuild the APK.

Without the env var the server simply skips sending; without `google-services.json` the app skips
registering. Neither breaks anything else.

Incoming calls arrive as a high-priority notification on a dedicated "Calls" channel. Tapping it
opens RideMate straight to the ringing call screen. It is not a native lock-screen call UI.

## Project layout

```
src/               React app (pages, components, contexts, lib)
server/src/        Express routes, Prisma access, push + email helpers
server/prisma/     schema.prisma and migrations
server/tests/      Vitest + Supertest API tests
e2e/               Playwright tests
android/           Capacitor Android project
docs/              Sprint plans and diagrams
```

## Deploying

`git push` to `main` deploys both halves: Render runs `prisma migrate deploy` before starting the
API, and Vercel builds the frontend. See `render.yaml` and `vercel.json`.
