# MentorLagbe — Server API

**Smart Tuition & Mentorship Platform (Express.js + MongoDB + BetterAuth + Stripe Backend)**

This repository provides the REST API, authentication server, authorization middleware, database indexing/seeding, image upload proxy, and Stripe payment/webhook processing for MentorLagbe.

## Table of Contents

- [Key Backend Features](#key-backend-features)
- [Technology Stack](#technology-stack)
- [Project Structure](#project-structure)
- [Installation & Setup](#installation--setup)
- [Environment Variables](#environment-variables)
- [MongoDB Database Structure](#mongodb-database-structure)
- [API Documentation](#api-documentation)
- [Authentication & Authorization](#authentication--authorization)
- [Stripe Integration](#stripe-integration)
- [Image Upload (ImgBB)](#image-upload-imgbb)
- [Running Locally](#running-locally)
- [Database Seeding](#database-seeding)
- [Deployment](#deployment)
- [Troubleshooting](#troubleshooting)

---

## Key Backend Features

- **REST API:** Organized Express 4 router under `/api` with strict request validation and consistent HTTP status codes (`400`, `401`, `403`, `404`, `409`, `410`, `413`, `429`, `500`, `502`, `503`).
- **MongoDB Integration:** Connects to local MongoDB or Atlas using the official MongoDB Node driver with automatic index creation on startup.
- **Authentication:** BetterAuth (`@better-auth/mongo-adapter` + `jwt` plugin) mounted at `/api/auth/*`, issuing `HttpOnly` cookie sessions and short-lived `EdDSA` (`Ed25519`) JWTs verified via remote JWKS (`/api/auth/jwks`).
- **Instant Session Revocation:** Embedded `sid` claim checked against MongoDB `sessions` in `verifyToken` so sign-out immediately invalidates Bearer JWTs.
- **Role-Based Authorization:** Server-side `verifyToken`, `verifyStudent`, `verifyTutor`, and `verifyAdmin` middleware loading fresh user `role` and `plan` from MongoDB.
- **Public Search, Filtering & Pagination:** MongoDB regex search (escaped safely) by title/subject, class level and mode filters, and `.skip()`/`.limit()` pagination returning metadata (`page`, `currentPage`, `limit`, `total`, `totalItems`, `totalPages`, `hasNextPage`, `hasPreviousPage`).
- **Tuition & Application Workflows:** Free tutor `2`-post cap (serialized per tutor), re-moderation to `pending` on tutor edits, public visibility strictly enforced (`approvalStatus: "approved"` and `isActive: true`), duplicate application prevention via unique index, own-tuition application guard, and strict ownership/transition checks on applicant acceptance/rejection.
- **Bookmarks:** Stored in `users.savedTuitionIds` with atomic MongoDB `$expr` cap (`5` for free students, unlimited for Pro).
- **Reviews & Ratings:** Embedded in `tuitions.reviews[]`, restricted to students with an `accepted` application, integer `1–5` rating, strict `10–1000`-character feedback validation, atomic duplicate prevention (`409`), and server-computed aggregates.
- **Stripe Subscriptions & Webhooks:** Hosted Checkout (`$10` USD Student Pro / `$15` USD Tutor Pro), raw-body webhook signature verification at `POST /api/stripe/webhook` (plus alias `/api/payments/webhook`), amount/currency/role verification, idempotent payment upserts, and user payment history (`GET /api/payments/me`).
- **ImgBB Upload Proxy:** Authenticated `POST /api/uploads/image` using Multer memory storage (`8MB` limit) and strict image MIME allowlist so `IMGBB_API_KEY` stays server-side.

---

## Technology Stack

| Package | Version | Purpose |
| --- | --- | --- |
| `express` | `^4.22.3` | HTTP server & REST routing |
| `express-async-errors` | `^3.1.1` | Forward async route errors to Express error handler |
| `mongodb` | `^7.10.0` | MongoDB database driver |
| `better-auth` | `^1.7.30` | Email/password authentication, sessions & JWT plugin |
| `@better-auth/mongo-adapter` | `^1.7.30` | BetterAuth MongoDB adapter |
| `jose` | `^6.3.1` | Remote JWKS & `EdDSA` JWT verification |
| `stripe` | `^23.3.0` | Checkout sessions, verification & webhook signature checks |
| `multer` | `^2.5.0` | Multipart image upload handling (`memoryStorage`, 8MB limit) |
| `axios` / `form-data` | `^1.22.0` / `^4.0.7` | Server-side ImgBB multipart forwarding |
| `cors` | `^2.8.6` | Cross-origin credentialed requests |
| `dotenv` | `^18.0.10` | Environment variable loading |

**Node.js requirement:** `>=20.19.0` (ES Modules, `"type": "module"`).

---

## Project Structure

```text
server/
├── .env.example
├── .gitignore
├── package.json
└── src/
    ├── index.js                 # Express bootstrap, CORS, BetterAuth, raw webhook mount
    ├── db.js                    # MongoDB connection & startup indexes
    ├── auth.js                  # BetterAuth config, role/plan hooks, JWT plugin
    ├── utils.js                 # ObjectId, URL, boolean, safeText & public projections
    ├── middleware/
    │   └── auth.js              # verifyToken (JWKS + sid revocation), verifyStudent/Tutor/Admin
    ├── routes/
    │   └── api.js               # All REST routes + handleStripeWebhook
    └── scripts/
        └── seed.js              # Idempotent development demo data seed
```

---

## Installation & Setup

```bash
git clone YOUR_SERVER_REPOSITORY_URL
cd server
npm install
```

Copy the environment template:

```bash
# macOS / Linux
cp .env.example .env

# Windows (PowerShell)
Copy-Item .env.example .env
```

---

## Environment Variables

Configure these in `server/.env` (never commit `.env`):

```env
NODE_ENV=development
PORT=5000
FRONTEND_URL=http://localhost:3000
# Optional fallback if FRONTEND_URL is not set:
# CLIENT_URL=http://localhost:3000

MONGODB_URI=mongodb://127.0.0.1:27017
DB_NAME=mentorlagbe

BETTER_AUTH_SECRET=replace-this-with-a-random-secret-at-least-32-characters
BETTER_AUTH_URL=http://localhost:5000

IMGBB_API_KEY=

STRIPE_SECRET_KEY=
STRIPE_WEBHOOK_SECRET=

SEED_ADMIN_EMAIL=admin@mentorlagbe.local
SEED_ADMIN_PASSWORD=replace-with-local-admin-password
SEED_TUTOR_EMAIL=tutor@mentorlagbe.local
SEED_TUTOR_PASSWORD=replace-with-local-tutor-password
SEED_STUDENT_EMAIL=student@mentorlagbe.local
SEED_STUDENT_PASSWORD=replace-with-local-student-password
```

| Variable | Required | Purpose |
| --- | --- | --- |
| `NODE_ENV` | No | Set to `production` on live deployments (enforces `HTTPS` redirects & `SameSite=None; Secure` cookies). |
| `PORT` | No | HTTP listen port (default: `5000`). |
| `FRONTEND_URL` | Yes | Comma-separated allowed frontend origins for CORS & BetterAuth `trustedOrigins`. Trailing slashes are stripped automatically. |
| `CLIENT_URL` | No | Optional alias fallback if `FRONTEND_URL` is unset. |
| `MONGODB_URI` | Yes | MongoDB connection string (local or Atlas SRV). |
| `DB_NAME` | No | Target database name (default: `mentorlagbe`). |
| `BETTER_AUTH_SECRET` | Yes | High-entropy secret (`>= 32` characters) used by BetterAuth to sign cookies and encrypt JWKS private keys. |
| `BETTER_AUTH_URL` | Yes | Public origin of this API server (derives JWT `issuer`, `audience`, and JWKS URL). |
| `IMGBB_API_KEY` | For uploads | ImgBB API key kept strictly server-side (`POST /api/uploads/image` returns `503` if unset). |
| `STRIPE_SECRET_KEY` | For billing | Stripe server key (`sk_test_...` or `sk_live_...`). Checkout/verify return `503` if unset. |
| `STRIPE_WEBHOOK_SECRET` | For webhooks | Stripe signing secret (`whsec_...`). Webhook route returns `503` if unset. |
| `SEED_*` | For seeding | Optional demo account overrides read by `src/scripts/seed.js`. |

---

## MongoDB Database Structure

The application uses **exactly four business collections**:

1. **`users`**
   - Key fields: `_id`, `name`, `email`, `image`, `role` (`student` \| `tutor` \| `admin`), `phone`, `bio`, `plan` (`free` \| `pro`), `savedTuitionIds` (`string[]`), `createdAt`, `updatedAt`.
   - Indexes: `users_email_uidx` (unique, managed by BetterAuth), `savedTuitionIds_1` (sparse).
2. **`tuitions`**
   - Key fields: `_id`, `title`, `subject`, `classLevel`, `mode` (`Online` \| `Offline`), `location`, `monthlyFee`, `daysPerWeek`, `bannerImage`, `description`, `tutorId`, `tutorName`, `tutorEmail`, `approvalStatus` (`pending` \| `approved` \| `rejected`), `isActive`, `reviews` (embedded array: `id`, `studentId`, `studentEmail`, `studentName`, `studentImage`, `rating`, `feedback`, `comment`, `createdAt`), `reviewedAt`, `reviewedBy`, `createdAt`, `updatedAt`.
   - Indexes: `tutorEmail_1_createdAt_-1`, `approvalStatus_1_isActive_1_createdAt_-1`, `approvalStatus_1_isActive_1_subject_1_classLevel_1_mode_1`, `reviews.studentEmail_1` (sparse).
3. **`applications`**
   - Key fields: `_id`, `tuitionId`, `tuitionTitle`, `subject`, `monthlyFee`, `tutorName`, `tutorEmail`, `studentName`, `studentEmail`, `studentPhone`, `studentPlan`, `priority`, `preferredSchedule`, `studentNote`, `status` (`pending` \| `accepted` \| `rejected`), `appliedAt`, `reviewedAt`.
   - Indexes: `tuitionId_1_studentEmail_1` (unique), `tutorEmail_1_status_1`.
4. **`payments`**
   - Key fields: `_id`, `userEmail`, `userName`, `userRole`, `planName`, `amount`, `currency`, `transactionId`, `stripeSessionId`, `paymentStatus` (`paid`), `paidAt`.
   - Indexes: `stripeSessionId_1` (unique, sparse), `userEmail_1_paidAt_-1`.

**Relationships:** `users.email -> tuitions.tutorEmail`, `tuitions._id -> applications.tuitionId`, `users.email -> applications.studentEmail`, `tuitions.tutorEmail -> applications.tutorEmail`, `users.email -> payments.userEmail`.

**BetterAuth internal collections:** BetterAuth additionally manages `accounts` (hashed credentials), `sessions`, `verifications`, and `jwks` (encrypted signing key pairs). Plain-text passwords are never stored in `users`.

---

## API Documentation

Base URL: `http://localhost:5000`

Protected routes require `Authorization: Bearer <jwt>` obtained from BetterAuth's `GET /api/auth/token`. Common error shape: `{ "message": "..." }`.

### Authentication (BetterAuth)

| Method | Endpoint | Auth | Purpose |
| --- | --- | --- | --- |
| `ALL` | `/api/auth/*` | Public / Cookie | BetterAuth endpoints (including `POST /api/auth/sign-up/email`, `POST /api/auth/sign-in/email`, `POST /api/auth/sign-out`, `GET /api/auth/get-session`, `GET /api/auth/token`, `GET /api/auth/jwks`). |

### Public Health, Stats & Tuitions

| Method | Endpoint | Auth | Purpose / Params |
| --- | --- | --- | --- |
| `GET` | `/api/health` | Public | API health status (`{ status: "ok", service, time }`). |
| `GET` | `/api/stats/public` | Public | Live aggregate counts (`approvedTuitions`, `tutors`, `students`, `acceptanceRate`, `reviewedApplications`). |
| `GET` | `/api/tuitions` | Public | List approved & active tuitions. Query: `search`, `subject`, `classLevel`, `mode`, `page` (default `1`), `limit` (`1–24`, default `9`). Returns `{ success, data, pagination }`. |
| `GET` | `/api/tuitions/:id` | Public | Single approved & active tuition with sanitized public tutor profile (`tutorEmail`/`tutorPhone` stripped). Errors: `400`, `404`. |

### Reviews (Embedded in `tuitions`)

| Method | Endpoint | Auth / Role | Purpose / Body |
| --- | --- | --- | --- |
| `GET` | `/api/tuitions/:id/reviews/summary` | Public | Returns `{ success, data: { averageRating, totalReviews } }`. |
| `GET` | `/api/tuitions/:id/reviews` | Public | Returns sanitized public reviews (no `studentEmail`/`studentId`) + `summary`. |
| `GET` | `/api/tuitions/:id/reviews/eligibility` | `verifyToken`, `verifyStudent` | Returns `{ canReview, hasAcceptedApplication, alreadyReviewed, existingReview }`. |
| `POST` | `/api/tuitions/:id/reviews` | `verifyToken`, `verifyStudent` | Body: `{ rating (integer 1–5), feedback (10–1000 chars) }` (`comment` also accepted). Requires accepted application; prevents duplicates atomically (`409`). Returns `201`. |

### Users, Bookmarks & Image Upload

| Method | Endpoint | Auth / Role | Purpose / Body |
| --- | --- | --- | --- |
| `GET` | `/api/users/me` | `verifyToken` | Returns sanitized profile of authenticated user. |
| `PATCH` | `/api/users/me` | `verifyToken` | Body: `{ name, phone, bio, image }`. Ignores `role`, `plan`, and `savedTuitionIds`; propagates name/image updates to owned records/reviews. |
| `GET` | `/api/users/bookmarks` | `verifyToken`, `verifyStudent` | Returns `{ success, data, ids }` for approved & active saved tuitions. |
| `POST` | `/api/users/bookmarks/:tuitionId` | `verifyToken`, `verifyStudent` | Atomically saves tuition (idempotent `200`; free cap `5`, then `403`). |
| `DELETE` | `/api/users/bookmarks/:tuitionId` | `verifyToken`, `verifyStudent` | Removes bookmark safely (even if tuition was deleted). |
| `POST` | `/api/uploads/image` | `verifyToken` | `multipart/form-data` field `image` (`JPG`/`PNG`/`WEBP`/`GIF`, max `8MB`). Returns `{ success, data: { url, displayUrl, deleteUrl } }`. Errors: `400`, `413`, `502`, `503`. |

### Student Applications

| Method | Endpoint | Auth / Role | Purpose / Body |
| --- | --- | --- | --- |
| `POST` | `/api/applications` | `verifyToken`, `verifyStudent` | Body: `{ tuitionId, phone, preferredSchedule, studentNote }`. Blocks missing/pending/inactive (`404`), own tuition (`400`), and duplicate (`409`). Returns `201`. |
| `GET` | `/api/applications/me` | `verifyToken`, `verifyStudent` | List authenticated student's applications (newest first). |
| `DELETE` | `/api/applications/:id` | `verifyToken`, `verifyStudent` | Cancel own `pending` application (`403` wrong owner, `409` not pending). |

### Tutor Operations

| Method | Endpoint | Auth / Role | Purpose / Body |
| --- | --- | --- | --- |
| `GET` | `/api/tutor/tuitions` | `verifyToken`, `verifyTutor` | List authenticated tutor's listings. |
| `POST` | `/api/tutor/tuitions` | `verifyToken`, `verifyTutor` | Create listing (`approvalStatus: "pending"`, `isActive: true`). Free cap: `2` non-deleted posts (`403`). Returns `201`. |
| `PATCH` | `/api/tutor/tuitions/:id` | `verifyToken`, `verifyTutor` | Update own listing; always resets `approvalStatus` to `"pending"`. |
| `PATCH` | `/api/tutor/tuitions/:id/active` | `verifyToken`, `verifyTutor` | Body: `{ isActive: true | false }` (strict boolean). |
| `DELETE` | `/api/tutor/tuitions/:id` | `verifyToken`, `verifyTutor` | Delete own listing, its applications, and pull from user bookmarks. |
| `GET` | `/api/tutor/applicants` | `verifyToken`, `verifyTutor` | List applicants for own listings (Pro students sorted first). |
| `PATCH` | `/api/tutor/applicants/:id/status` | `verifyToken`, `verifyTutor` | Body: `{ status: "accepted" | "rejected" }`. Verifies tuition ownership (`403`) and `pending` status (`409`). |

### Payments & Stripe Webhooks

| Method | Endpoint | Auth | Purpose / Body |
| --- | --- | --- | --- |
| `GET` | `/api/payments/me` | `verifyToken` | Authenticated user's payment history (`403` if query tries another `userEmail`/`email`). |
| `POST` | `/api/payments/checkout` | `verifyToken` | Optional `{ targetRole }` (must match account role or `403`). Rejects admins (`403`), existing Pro (`409`), concurrent lock (`429`). Returns `{ data: { url, sessionId } }`. |
| `POST` | `/api/payments/verify` | `verifyToken` | Body: `{ sessionId }`. Validates `cs_(test|live)_...` (`400`), ownership (`403`), returns `202` pending, `410` expired, `404` missing, or `200` with verified payment receipt. |
| `POST` | `/api/stripe/webhook` | Stripe Signature | Primary raw-body webhook handler (mounted before `express.json()`). |
| `POST` | `/api/payments/webhook` | Stripe Signature | Backwards-compatible alias for `/api/stripe/webhook`. |

### Admin Operations

| Method | Endpoint | Auth / Role | Purpose / Params / Body |
| --- | --- | --- | --- |
| `GET` | `/api/admin/stats` | `verifyToken`, `verifyAdmin` | `totalUsers`, `totalTutors`, `pendingTuitions`, `approvedTuitions`, `totalRevenue` (verified `paid` only), `recentUsers`, `recentPayments`. |
| `GET` | `/api/admin/users` | `verifyToken`, `verifyAdmin` | List/search users (`?search=`). |
| `PATCH` | `/api/admin/users/:id/role` | `verifyToken`, `verifyAdmin` | Body: `{ role: "student" | "tutor" | "admin" }`. Blocks self-change and demoting the last admin (`400`). |
| `GET` | `/api/admin/tuitions` | `verifyToken`, `verifyAdmin` | List tuitions (optional `?status=pending|approved|rejected`). |
| `PATCH` | `/api/admin/tuitions/:id/review` | `verifyToken`, `verifyAdmin` | Body: `{ approvalStatus: "approved" | "rejected" }`. |
| `GET` | `/api/admin/payments` | `verifyToken`, `verifyAdmin` | Filter/sort payment records (`search`, `role`, `status`, `sort`). |

---

### Key Response Examples

`GET /api/tuitions?search=physics&mode=Online&page=1&limit=9` (`200 OK`):

```json
{
  "success": true,
  "data": [
    {
      "id": "<object-id>",
      "title": "HSC Physics Concept Batch",
      "subject": "Physics",
      "classLevel": "HSC (Class 11–12)",
      "mode": "Online",
      "monthlyFee": 5000,
      "daysPerWeek": 3,
      "tutorName": "Arif Hossain",
      "tutorPlan": "free",
      "averageRating": 0,
      "reviewCount": 0,
      "approvalStatus": "approved",
      "isActive": true
    }
  ],
  "pagination": {
    "page": 1,
    "currentPage": 1,
    "limit": 9,
    "total": 1,
    "totalItems": 1,
    "totalPages": 1,
    "hasNextPage": false,
    "hasPreviousPage": false
  }
}
```

`POST /api/payments/verify` (`200 OK` when confirmed, `202` while settling, `410` if expired):

```json
{
  "status": "paid",
  "data": {
    "userEmail": "student@example.com",
    "userName": "Demo Student",
    "userRole": "student",
    "planName": "MentorLagbe Pro Student",
    "amount": 10,
    "currency": "USD",
    "transactionId": "sub_...",
    "stripeSessionId": "cs_test_...",
    "paymentStatus": "paid",
    "paidAt": "2026-12-20T12:00:00.000Z"
  },
  "message": "Payment confirmed. Your Pro plan is now active."
}
```

## Authentication & Authorization

- BetterAuth runs at `/api/auth/*` (mounted before `express.json()` so request streams stay untouched).
- `databaseHooks.user.create.before` downgrades any public non-`tutor` signup role (including `admin`) to `student`.
- `databaseHooks.user.update.before` strips `role`, `plan`, `savedTuitionIds`, and `bookmarks`.
- JWT plugin signs `EdDSA` (`Ed25519`) tokens expiring in `15m` with minimal claims (`email`, `sid`).
- `verifyToken` verifies signature, `issuer`, `audience`, `algorithms: ["EdDSA"]`, `exp`, and checks `payload.sid` against MongoDB `sessions` (revoked immediately on sign-out), then attaches fresh user data (`role`, `plan`) from `users`.

---

## Stripe Integration

- **Plans:** Student Pro = `$10 USD/month`; Tutor Pro = `$15 USD/month` (always determined server-side from `req.user.role`).
- **Webhook route:** `POST /api/stripe/webhook` (alias: `POST /api/payments/webhook`), mounted with `express.raw({ type: "application/json", limit: "1mb" })` ahead of `express.json()`.
- **Events handled:** `checkout.session.completed`, `checkout.session.async_payment_succeeded`, `checkout.session.async_payment_failed`, and `checkout.session.expired`.
- **Verification & idempotency:** Verifies `stripe-signature` via `stripe.webhooks.constructEvent`, checks `mode === "subscription"`, `payment_status === "paid"`, `currency === "usd"`, exact `amount_total` (`1000` / `1500`), `metadata.app`, `userId`, `userEmail`, and DB `user.role`. Upserts into `payments` using `$setOnInsert` with unique `stripeSessionId` and runs idempotent `users.updateOne({ _id, role }, { $set: { plan: "pro" } })`. Returns `500` on database failures so Stripe retries cleanly.
- **Local webhook testing:**

```bash
stripe listen --forward-to http://localhost:5000/api/stripe/webhook
```

```mermaid
sequenceDiagram
    participant C as Next.js Client
    participant S as Express API
    participant ST as Stripe
    participant DB as MongoDB
    C->>S: POST /api/payments/checkout { targetRole }
    S->>ST: Create subscription session ($10 student / $15 tutor)
    ST-->>S: { url, sessionId }
    S-->>C: Redirect URL
    C->>ST: User completes Checkout
    ST->>S: POST /api/stripe/webhook (raw body + Stripe-Signature)
    S->>S: Verify signature, amount, currency, role & metadata
    S->>DB: Upsert payment ($setOnInsert) & set users.plan="pro"
    C->>S: POST /api/payments/verify { sessionId }
    S->>ST: Retrieve session to confirm paid status
    S-->>C: 200 receipt (or 202 pending / 410 expired)
```

---

## Image Upload (ImgBB)

- Endpoint: `POST /api/uploads/image` (authenticated).
- Field name: `image` (`multipart/form-data`).
- Validation: Multer `memoryStorage`, `8MB` max (`413` on overflow), strict MIME allowlist (`image/jpeg`, `image/png`, `image/webp`, `image/gif`).
- Forwards file buffer to `https://api.imgbb.com/1/upload` using server-only `IMGBB_API_KEY` and validates the returned image URL before responding.

---

## Running Locally

Available scripts in `package.json`:

| Script | Command | Description |
| --- | --- | --- |
| `dev` | `npm run dev` | Start API with watch reload (`node --watch src/index.js`). |
| `start` | `npm run start` | Start API in production mode (`node src/index.js`). |
| `seed` | `npm run seed` | Run idempotent demo data seed (`node src/scripts/seed.js`). |
| `check` | `npm run check` | Syntax-check all server JS modules (`node --check`). |

Health check: `GET http://localhost:5000/api/health`.

---

## Database Seeding

Run the idempotent development seed script:

```bash
npm run seed
```

- Creates/preserves demo accounts using `SEED_ADMIN_EMAIL` / `SEED_ADMIN_PASSWORD`, `SEED_TUTOR_EMAIL` / `SEED_TUTOR_PASSWORD`, `SEED_STUDENT_EMAIL` / `SEED_STUDENT_PASSWORD` (defaults: `admin@mentorlagbe.local`, `tutor@mentorlagbe.local`, `student@mentorlagbe.local`) plus connected mentor/learner demo profiles.
- Ensures **13** approved & active tuition listings (including ICT) and **4** connected sample applications.
- Creates **zero** fake Stripe payment records.
- Safe to re-run repeatedly: uses `$setOnInsert` and skips existing user profiles/passwords/subscriptions.
- Passwords are hashed by BetterAuth (`accounts` collection) — never stored in plaintext. Set your own seed passwords in `server/.env` and never use demo credentials in production.

---

## Deployment

- Host on any Node.js `>=20.19.0` platform (Render, Railway, Fly.io, VPS, etc.).
- Set `NODE_ENV=production`, `MONGODB_URI`, `DB_NAME`, strong `BETTER_AUTH_SECRET`, HTTPS `BETTER_AUTH_URL`, and HTTPS `FRONTEND_URL` (your deployed Vercel origin).
- Use matching **live** Stripe credentials (`sk_live_...` and the live endpoint `whsec_...`) in production; never mix test and live keys.
- In the Stripe Dashboard, register the webhook endpoint as `https://<your-api-domain>/api/stripe/webhook` subscribing to:
  - `checkout.session.completed`
  - `checkout.session.async_payment_succeeded`
  - `checkout.session.async_payment_failed`
  - `checkout.session.expired`

---

## Troubleshooting

- **MongoDB `ECONNREFUSED` / Atlas timeout:** Verify `MONGODB_URI` in `server/.env`. For Atlas, allowlist your IP in Network Access. For local MongoDB, start `mongod` / the MongoDB service.
- **CORS blocked:** Add the exact frontend origin (protocol + host + port) to `FRONTEND_URL` (comma-separated for multiple origins).
- **JWT verification failed (`401`):** Confirm `BETTER_AUTH_URL` matches the exact origin serving `/api/auth/jwks` and that `BETTER_AUTH_SECRET` has not rotated without clearing old sessions.
- **Webhook signature verification failed (`400`):** Confirm `STRIPE_WEBHOOK_SECRET` matches the active Stripe CLI listener or Dashboard endpoint, and ensure no proxy modifies the raw JSON body.
- **`503` on upload or checkout:** Confirm `IMGBB_API_KEY` or `STRIPE_SECRET_KEY` is populated in `server/.env` and restart the server.
- **Multiple backend instances note:** Free-tutor concurrent post locking (`withTutorCreateLock`) is currently in-memory per process; move it to a distributed lock if running multiple replicas. (Bookmarks and Stripe payment idempotency are already atomic in MongoDB.)
