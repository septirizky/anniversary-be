# BDG Anniversary Experience Server

Express + MongoDB/Mongoose + Socket.IO backend. It is an independent Node.js application with its own dependencies and lockfile.

## Requirements

- Node.js 22.12+
- npm 10+
- MongoDB local or hosted instance

## Setup and development

```bash
npm install
cp .env.example .env
npm run dev
```

## First administrator

After setting `MONGODB_URI` and starting MongoDB, create the first admin manually:

```bash
npm run bootstrap:admin
```

The script asks for a username and display name, then reads the password
without echoing it and asks for confirmation. The bootstrap password must be
at least 8 characters. This lower minimum applies only to the one-time initial
Admin bootstrap; passwords set through staff account management still require
at least 12 characters. Change any temporary development password before
using the application in production. It exits without creating another account when an Admin
already exists. There is no public registration endpoint. For a
non-interactive terminal, `BOOTSTRAP_ADMIN_PASSWORD` may be supplied through
the process environment; do not put it in shell history or commit it.

Use the Admin account to create staff accounts from the `/staff` page.
Staff account management and all role checks are enforced by the backend.
Admins can manage invitations at `/invitations`; the public invitation/RSVP
flow creates individual participant records and ticket tokens. Seed the
initial 120-entry seafood catalog with `npm run seed:characters`. This command
is idempotent and inserts missing character codes without replacing existing
catalog rows. Illustration asset keys are placeholders until character art is
provided.

The API and Socket.IO server listen on port 5000 by default. Run the client separately from `../client`; its Vite server proxies `/api` and `/socket.io` to this server.

The server starts if MongoDB is temporarily unavailable and retries its connection. `GET /api/health` responds with HTTP 503 and `status: "degraded"` until MongoDB is connected.

In deployment, terminate HTTPS at the hosting platform or trusted reverse proxy. Set `TRUST_PROXY=true` only when there is exactly one trusted proxy hop.

## Environment

Copy `.env.example` to `.env` and set `MONGODB_URI` as needed. Set a random `SESSION_SECRET` with at least 32 characters in production; a blank value in development uses a temporary process-only secret, so local sessions expire when the server restarts. `SESSION_MAX_AGE_MS` defaults to eight hours. The `.env` file is ignored by Git. Keep AWS and session secrets on the server; never expose them through client environment variables.

## Commands

```bash
npm run dev
npm start
npm run check
npm test
npm run seed:characters
```

The integration tests exercise login/logout/session and role permissions,
plus invitation creation, public RSVP, participant persistence, character
claim concurrency, QR ticket validation, concurrent QR check-in, manual
attendance, and photo upload/access/replacement with a mock S3 client when
MongoDB is reachable.
MongoDB-independent tests cover password hashing, input validation, and the
role permission matrix.

The backend uses a modular monolith structure under `src/modules/`. Domain events and authenticated socket commands are added with their feature modules and authorization policies.

## Stage 3 API overview

- Admin invitations: `/api/admin/invitations` (Admin permission only).
- Public invitation lookup and RSVP: `/api/invitations/:token` and `/api/invitations/:token/rsvp`.
- Staff participant search/detail: `/api/admin/participants` (role permission enforced).
- Public ticket validation/details: `/api/participants/tickets/:token`.
- Public character catalog: `/api/characters`.

Invitation and ticket tokens are random and only their hashes are stored.
MongoDB transactions are used for RSVP capacity, participant creation, and
character allocation; configure MongoDB as a replica set or transaction-capable
cluster. The current implementation rejects RSVP changes after the first
response and blocks revoking invitations with participants pending final
product-policy confirmation.

## Stage 4 participant photos

Photo upload is available from each participant's private profile link at
`/participant/:token`, returned with the RSVP result. The participant must
explicitly consent before each upload. JPEG, PNG, and WebP are accepted up to
5 MiB; uploads are inspected and processed by the backend. The bucket must be
private with all four S3 Block Public Access settings enabled. MongoDB stores
only photo metadata and object keys. The backend issues short-lived signed
view URLs to the participant and Admin. AWS credentials stay server-side.

Set `AWS_REGION`, `S3_BUCKET_NAME`, `AWS_ACCESS_KEY_ID`, and
`AWS_SECRET_ACCESS_KEY` in `server/.env` (or provide credentials through the
AWS SDK's default credential chain). For compatibility with existing local
configurations, `AWS_S3_BUCKET` is accepted when `S3_BUCKET_NAME` is empty.
The server's AWS identity needs `s3:GetPublicAccessBlock` on the bucket and
object read/write/delete permissions under its photo key prefix. No real AWS
credentials are needed for automated tests; S3 calls are mocked.

Photo replacement/deletion after check-in and post-event retention remain
product decisions. Current behavior allows the participant to replace or
remove a photo while their participant record is active.

## Stage 5 QR check-in

Check-in Operator and Admin sessions can use the React route `/checkin`.
`POST /api/checkins/scan` validates a QR token hash and returns a confirmation
preview; the operator then confirms through `POST /api/checkins/confirm`.
That endpoint accepts a ticket token and UUID `idempotencyKey`, never a
participant ID. For camera failure, `GET /api/checkins/search?q=...` and
`POST /api/checkins/manual` provide a separate, audited manual-search flow.
Every confirmed transition uses an atomic MongoDB transaction and records the
participant, timestamp, operator, source, attempt, and audit event. QR token
contents are not stored in check-in records or logs.

The Admin-only page `/checkin/admin` reads attendance statistics and a
searchable check-in list from MongoDB. Socket.IO sends persisted check-in
updates only to authenticated Admin and Check-in Operator sessions. Camera
access requires HTTPS in deployment; localhost is supported for development.
The scanner prefers the rear camera and falls back to manual search if the
browser denies access. Offline check-in is not enabled; after a connection
error the UI keeps the pending confirmation available for a safe retry.
