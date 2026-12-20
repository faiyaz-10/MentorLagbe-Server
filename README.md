# MentorLagbe — Smart Tuition & Mentorship Platform (Server API)

Express.js + MongoDB backend powering authentication, role-based authorization, tuition moderation, student applications, bookmarks, verified reviews, ImgBB uploads, and Stripe subscriptions for **MentorLagbe**.

**Live Application:** [https://mentorlagbe-client-red.vercel.app/](https://mentorlagbe-client-red.vercel.app/)

The live URL was reachable during documentation verification and returned HTTP 200. Backend account, database, Stripe, and ImgBB behavior must be confirmed against the deployed environment.
---

## Table of Contents

- [Key Features](#key-features)
- [Technology Stack](#technology-stack)
- [Backend Architecture](#backend-architecture)
- [Database Design](#database-design)
- [API Documentation](#api-documentation)
- [Authentication & Security](#authentication--security)
- [Installation & Local Development](#installation--local-development)
- [Environment Variables](#environment-variables)
- [Error Handling & Validation](#error-handling--validation)
- [Deployment](#deployment)
- [Related Documentation](#related-documentation)

---

## Key Features

### Authentication & Authorization

- **BetterAuth + MongoDB Adapter:** Mounted at `/api/auth/*` before `express.json()`, handling email/password sign-up/sign-in, `HttpOnly` cookie sessions, and hashed credentials inside BetterAuth's `accounts` collection.
- **Short-lived `EdDSA` JWTs:** Signs `Ed25519` tokens (`15m` expiry) containing minimal claims (`email`, `sid`); `verifyToken` validates signature, `issuer`, `audience`, and `algorithms: ["EdDSA"]` via remote JWKS (`/api/auth/jwks`).
- **Instant Sign-Out Revocation:** Verifies `payload.sid` against MongoDB `sessions` on every authenticated request so sign-out immediately invalidates previously issued Bearer JWTs (`401`).
- **Role-Based Access Control:** `verifyStudent`, `verifyTutor`, and `verifyAdmin` middleware load authoritative `role` and `plan` values directly from MongoDB.

### User Management

- **Profile API (`/api/users/me`):** Read and update `name`, `phone`, `bio`, and `image` with URL/phone validation; propagates updated tutor/student names and student avatars into owned tuitions, applications, and embedded reviews.
- **Tamper Protection:** `databaseHooks.user.create.before` blocks public `admin` sign-up; `databaseHooks.user.update.before` and `PATCH /api/users/me` strip `role`, `plan`, and `savedTuitionIds`.
- **Admin Role Control (`/api/admin/users`):** Search members and assign `student`, `tutor`, or `admin` while blocking self-role-change and preventing demotion of the last admin account.

### Tuition Management

- **Lifecycle & Moderation:** New posts default to `approvalStatus: "pending"` and `isActive: true`; tutor edits automatically reset `approvalStatus` to `"pending"` so material changes cannot bypass review.
- **Free / Pro Quotas:** Free tutors cap at `2` non-deleted posts (pending, approved, rejected, active, or closed), enforced with a MongoDB atomic quota counter and fresh DB plan lookups; Pro tutors post without limit.
- **Visibility & Cascading Deletes:** Public reads strictly require `approvalStatus: "approved"` and `isActive: true`; deleting a tuition removes its applications and pulls its ID from user bookmarks.
- **Search, Filtering & Pagination:** Escaped case-insensitive MongoDB regex search (title/subject), subject/class-level/mode filters, and `.skip()`/`.limit()` pagination returning `page`, `currentPage`, `limit`, `total`, `totalItems`, `totalPages`, `hasNextPage`, and `hasPreviousPage`.

### Application Management

- **Validated Submissions (`POST /api/applications`):** Verifies the tuition exists, is approved and active, does not belong to the applicant (`400`), and has no existing duplicate (`409`, backed by unique compound index).
- **Identity Integrity:** Derives `studentEmail`/`studentName`/`studentPlan`/`priority` from the authenticated session and `tutorEmail`/`tutorName` from the actual tuition document.
- **Lifecycle Controls:** Students cancel only their own `pending` applications (`deletedCount` guarded); tutors view applicants for own listings (Pro students sorted first) and transition `pending` applications to `accepted` or `rejected` after verifying tuition ownership.

### Bookmarks & Reviews

- **Bookmarks (`users.savedTuitionIds`):** Save, remove, and retrieve approved/active saved tuitions with idempotent duplicate handling and an atomic MongoDB `$expr` cap (`5` Free / unlimited Pro) safe under concurrent requests.
- **Verified Reviews (`tuitions.reviews[]`):** Restricted to students with an `accepted` application, integer `1–5` rating, strict `10–1000`-char feedback validation (rejects oversized payloads rather than truncating), atomic duplicate prevention (`409`), and public privacy stripping (`studentEmail`/`studentId` omitted).
- **Aggregates & Eligibility:** Server computes `averageRating` and `totalReviews` dynamically on every read; `GET /api/tuitions/:id/reviews/eligibility` also returns `existingReview` for the authenticated student.

### Payment & Subscription (Stripe)

- **Server-Derived Pricing:** `POST /api/payments/checkout` charges strictly `$10 USD/mo` (Student) or `$15 USD/mo` (Tutor) from `req.user.role`, rejects cross-role attempts (`403`), blocks admins (`403`) and existing Pro users (`409`), and prevents rapid duplicate creations (`429`).
- **Hardened Raw-Body Webhooks:** `POST /api/stripe/webhook` (plus backwards-compatible alias `POST /api/payments/webhook`) mounts `express.raw()` ahead of `express.json()`, verifies `stripe-signature`, handles `completed`, `async_payment_succeeded`, `async_payment_failed`, and `expired` events, and safely ignores synthetic CLI events lacking app metadata.
- **Validation & Idempotency:** Confirms `mode === "subscription"`, `payment_status === "paid"`, `currency === "usd"`, exact `amount_total`, `metadata.app`, `userId`, `userEmail`, and DB `user.role`; upserts via `$setOnInsert` with unique `stripeSessionId` and heals plan upgrades on retries (`500` returned on DB errors).
- **Verification & History:** `POST /api/payments/verify` returns `200` receipt, `202` pending, `410` expired, or `404` missing; `GET /api/payments/me` returns only the authenticated user's payments (`403` on cross-email queries).

### Image Upload (ImgBB)

- **Server-Side Proxy (`POST /api/uploads/image`):** Authenticated upload using `multer` memory storage (`8MB` limit, `413` on overflow) and a strict MIME allowlist (`image/jpeg`, `image/png`, `image/webp`, `image/gif`).
- **Credential Protection:** Forwards file buffers using server-only `IMGBB_API_KEY` and validates returned URLs before responding.

### Database & Data Management

- **Four Business Collections:** Preserves `users`, `tuitions`, `applications`, and `payments` with startup index creation in `src/db.js` (BetterAuth manages internal `accounts`, `sessions`, `verifications`, `jwks`).
- **Idempotent Seeding (`src/scripts/seed.js`):** Reads all six `SEED_*` env vars, hashes passwords via BetterAuth, preserves existing users/passwords/plans, seeds `13` approved listings (including ICT) and `4` connected applications, and creates zero fake Stripe payments.

---

## Technology Stack

### Production Dependencies

| Package | Purpose |
| --- | --- |
| `express` `^4.22.3` | HTTP server, middleware chain, and REST routing |
| `express-async-errors` `^3.1.1` | Forwards asynchronous route errors to centralized error handling |
| `mongodb` `^7.10.0` | MongoDB connection, native queries, aggregation, atomic updates, and indexes |
| `better-auth` `^1.7.30` | Email/password authentication, sessions, cookies, hooks, and JWT plugin |
| `@better-auth/mongo-adapter` `^1.7.30` | Persists BetterAuth users, sessions, accounts, and verification records |
| `jose` `^6.3.1` | Fetches BetterAuth JWKS and verifies EdDSA JWTs |
| `stripe` `^23.3.0` | Stripe Checkout sessions, payment verification, and webhook signature handling |
| `multer` `^2.5.0` | Buffers multipart image uploads in memory with an 8 MB limit |
| `axios` `^1.22.0` | Sends server-proxied ImgBB upload requests |
| `form-data` `^4.0.7` | Builds multipart form bodies for ImgBB |
| `cors` `^2.8.6` | Credentialed, allowlisted cross-origin browser access |
| `dotenv` `^18.0.10` | Loads `server/.env` into `process.env` |

### Development Dependencies

The server has no separate `devDependencies` package. Validation uses Node.js built-in syntax checks through `npm run check`; no test framework or compiler is configured.

**Runtime requirement:** Node.js `>=20.19.0` (ES Modules, `"type": "module"`).

---

## Backend Architecture

```mermaid
flowchart LR
    C["Next.js Client"] -->|"CORS + Credentials"| EX["Express App (index.js)"]
    EX -->|"/api/auth/*"| BA["BetterAuth Handler"]
    EX -->|"/api/stripe/webhook\n(express.raw)"| WH["handleStripeWebhook"]
    EX -->|"/api/* (express.json)"| RT["REST Router (routes/api.js)"]
    RT --> MW["verifyToken (JWKS + sid)\nverifyStudent / Tutor / Admin"]
    MW --> DB[("MongoDB\nusers · tuitions · applications · payments")]
    BA --> DB
    WH --> ST["Stripe Webhook Verify"]
    WH --> DB
    RT -->|"POST /api/uploads/image"| IMG["ImgBB API"]
```

Middleware order in `src/index.js` is deliberate: CORS runs first, BetterAuth mounts before `express.json()` so it receives the untouched request stream, raw-body Stripe webhook routes mount before `express.json()` so signature verification receives the exact `Buffer`, and `apiRouter` handles JSON routes afterward.

---

## Database Design

Four business collections (plus BetterAuth internal collections `accounts`, `sessions`, `verifications`, `jwks`):

| Collection | Key Fields | Indexes |
| --- | --- | --- |
| `users` | `_id`, `name`, `email`, `image`, `role` (`student`\|`tutor`\|`admin`), `phone`, `bio`, `plan` (`free`\|`pro`), `savedTuitionIds[]`, `createdAt`, `updatedAt` | `users_email_uidx` (unique), `savedTuitionIds_1` (sparse) |
| `tuitions` | `_id`, `title`, `subject`, `classLevel`, `mode`, `location`, `monthlyFee`, `daysPerWeek`, `bannerImage`, `description`, `tutorId`, `tutorName`, `tutorEmail`, `approvalStatus` (`pending`\|`approved`\|`rejected`), `isActive`, `reviews[]`, `reviewedAt`, `reviewedBy`, `createdAt`, `updatedAt` | `tutorEmail_1_createdAt_-1`, `approvalStatus_1_isActive_1_createdAt_-1`, `approvalStatus_1_isActive_1_subject_1_classLevel_1_mode_1`, `reviews.studentEmail_1` (sparse) |
| `applications` | `_id`, `tuitionId`, `tuitionTitle`, `subject`, `monthlyFee`, `tutorName`, `tutorEmail`, `studentName`, `studentEmail`, `studentPhone`, `studentPlan`, `priority`, `preferredSchedule`, `studentNote`, `status` (`pending`\|`accepted`\|`rejected`), `appliedAt`, `reviewedAt` | `tuitionId_1_studentEmail_1` (unique), `tutorEmail_1_status_1` |
| `payments` | `_id`, `userEmail`, `userName`, `userRole`, `planName`, `amount`, `currency`, `transactionId`, `stripeSessionId`, `paymentStatus` (`paid`), `paidAt` | `stripeSessionId_1` (unique, sparse), `userEmail_1_paidAt_-1` |

Relationships link `users.email -> tuitions.tutorEmail`, `tuitions._id -> applications.tuitionId`, `users.email -> applications.studentEmail`, `tuitions.tutorEmail -> applications.tutorEmail`, and `users.email -> payments.userEmail`.

---

## API Documentation

Base URL: `http://localhost:5000`. Protected routes expect `Authorization: Bearer <jwt>` from `GET /api/auth/token`.

### Authentication & Public Health

| Method | Endpoint | Description | Auth | Role |
| --- | --- | --- | --- | --- |
| `ALL` | `/api/auth/*` | BetterAuth handlers (`sign-up/email`, `sign-in/email`, `sign-out`, `get-session`, `token`, `jwks`) | Cookie / Public | Any |
| `GET` | `/api/health` | Service health check (`{ status: "ok", service, time }`) | Public | Any |
| `GET` | `/api/stats/public` | Aggregate counts (`approvedTuitions`, `tutors`, `students`, `acceptanceRate`, `reviewedApplications`) | Public | Any |

### Tuitions

| Method | Endpoint | Description | Auth | Role |
| --- | --- | --- | --- | --- |
| `GET` | `/api/tuitions` | Search (`search`), filter (`subject`, `classLevel`, `mode`), paginate (`page`, `limit` `1–24`) approved & active listings | Public | Any |
| `GET` | `/api/tuitions/:id` | Single approved & active listing with sanitized public tutor profile | Public | Any |
| `GET` | `/api/tutor/tuitions` | List authenticated tutor's own listings | Required | Tutor |
| `POST` | `/api/tutor/tuitions` | Create listing (`pending`, `isActive: true`; Free cap `2`) | Required | Tutor |
| `PATCH` | `/api/tutor/tuitions/:id` | Edit own listing (resets `approvalStatus` to `pending`) | Required | Tutor |
| `PATCH` | `/api/tutor/tuitions/:id/active` | Toggle visibility (`{ isActive: boolean }`) | Required | Tutor |
| `DELETE` | `/api/tutor/tuitions/:id` | Delete own listing, cascade applications, clean bookmarks | Required | Tutor |

### Users, Bookmarks & Image Upload

| Method | Endpoint | Description | Auth | Role |
| --- | --- | --- | --- | --- |
| `GET` | `/api/users/me` | Fetch sanitized authenticated profile | Required | Any |
| `PATCH` | `/api/users/me` | Update `name`, `phone`, `bio`, `image` (ignores `role`/`plan`/`savedTuitionIds`) | Required | Any |
| `GET` | `/api/users/bookmarks` | List approved & active bookmarked tuitions (`data` + `ids`) | Required | Student |
| `POST` | `/api/users/bookmarks/:tuitionId` | Atomically save tuition (idempotent; Free cap `5`) | Required | Student |
| `DELETE` | `/api/users/bookmarks/:tuitionId` | Remove bookmark safely | Required | Student |
| `POST` | `/api/uploads/image` | Multipart upload (field `image`, max `8MB`) proxied to ImgBB | Required | Any |

### Applications & Tutor Applicants

| Method | Endpoint | Description | Auth | Role |
| --- | --- | --- | --- | --- |
| `POST` | `/api/applications` | Submit application (`{ tuitionId, phone, preferredSchedule, studentNote }`) | Required | Student |
| `GET` | `/api/applications/me` | List authenticated student's applications | Required | Student |
| `DELETE` | `/api/applications/:id` | Cancel own `pending` application | Required | Student |
| `GET` | `/api/tutor/applicants` | List applicants for own tuitions (Pro priority first) | Required | Tutor |
| `PATCH` | `/api/tutor/applicants/:id/status` | Transition `pending` application to `accepted` or `rejected` | Required | Tutor |

### Reviews

| Method | Endpoint | Description | Auth | Role |
| --- | --- | --- | --- | --- |
| `GET` | `/api/tuitions/:id/reviews/summary` | Computed `{ averageRating, totalReviews }` | Public | Any |
| `GET` | `/api/tuitions/:id/reviews` | Sanitized public reviews + `summary` | Public | Any |
| `GET` | `/api/tuitions/:id/reviews/eligibility` | `{ canReview, hasAcceptedApplication, alreadyReviewed, existingReview }` | Required | Student |
| `POST` | `/api/tuitions/:id/reviews` | Submit `{ rating (1–5), feedback (10–1000 chars) }` (`comment` alias supported) | Required | Student |

### Payments & Stripe Webhooks

| Method | Endpoint | Description | Auth | Role |
| --- | --- | --- | --- | --- |
| `GET` | `/api/payments/me` | Authenticated user's payment history (`403` on other email query) | Required | Any |
| `POST` | `/api/payments/checkout` | Create Stripe subscription Checkout session (optional `{ targetRole }`) | Required | Student / Tutor |
| `POST` | `/api/payments/verify` | Retrieve & verify Checkout session (`{ sessionId }`) | Required | Owner |
| `POST` | `/api/stripe/webhook` | Primary raw-body Stripe webhook endpoint | `Stripe-Signature` | Stripe |
| `POST` | `/api/payments/webhook` | Backwards-compatible alias for `/api/stripe/webhook` | `Stripe-Signature` | Stripe |

### Admin Operations

| Method | Endpoint | Description | Auth | Role |
| --- | --- | --- | --- | --- |
| `GET` | `/api/admin/stats` | Platform KPIs, verified revenue, recent users & paid payments | Required | Admin |
| `GET` | `/api/admin/users` | List/search members (`?search=`) | Required | Admin |
| `PATCH` | `/api/admin/users/:id/role` | Update role (`student`/`tutor`/`admin`); blocks self & last-admin demotion | Required | Admin |
| `GET` | `/api/admin/tuitions` | List tuitions (optional `?status=pending\|approved\|rejected`) | Required | Admin |
| `PATCH` | `/api/admin/tuitions/:id/review` | Approve or reject listing (`{ approvalStatus }`) | Required | Admin |
| `GET` | `/api/admin/payments` | Filter/sort transactions (`search`, `role`, `status`, `sort`) | Required | Admin |

### Verified Response Examples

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

`POST /api/payments/verify` (`200 OK` on paid; `202` pending; `410` expired):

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

---

## Authentication & Security

- **JWKS + Revocation:** `verifyToken` pins `algorithms: ["EdDSA"]`, verifies `iss`/`aud`/`exp`, confirms `payload.sid` is active in `sessions`, and fetches authoritative user fields from `users`.
- **Privilege Guards:** Public sign-up cannot assign `admin`; profile updates strip `role`, `plan`, and `savedTuitionIds`; ownership filters protect edits, deletes, cancellations, applicant transitions, and payment history.
- **Payment Security:** Checkout ignores client amounts/currencies/currencies; webhooks verify raw-body signatures, exact `amount_total`, `currency`, `metadata.app`, `userId`, `userEmail`, and DB role before idempotent upserts.
- **Secret Hygiene:** Startup checks log only prefix/mode status (never secret values). `server/.gitignore` excludes `.env`, `.env.*`, and `node_modules/`.
- **Durable Coordination:** Free-tutor quota reservations and Stripe checkout idempotency are database/Stripe coordination mechanisms rather than process-local locks.

---

## Installation & Local Development

```bash
git clone https://github.com/faiyaz-10/MentorLagbe-Server.git
cd server
npm ci
cp .env.example .env      # Fill in MongoDB, BetterAuth, Stripe & ImgBB vars
```

Available scripts (`package.json`):

```bash
npm run seed    # Idempotent demo seed (accounts, 13 tuitions, 4 applications, 0 fake payments)
npm run dev     # Start API with watch reload on http://localhost:5000
npm run check   # Node syntax checks across all src/*.js modules
npm run start   # Production start (node src/index.js)
```

*(Note: No automated test runner script is defined in `package.json`. For local Stripe webhook testing, run `stripe listen --forward-to http://localhost:5000/api/stripe/webhook`.)*

---

## Environment Variables

| Variable | Purpose | Required |
| --- | --- | --- |
| `NODE_ENV` | `development` or `production` (controls HTTPS enforcement & cookie flags) | No |
| `PORT` | Listen port (default `5000`) | No |
| `FRONTEND_URL` | Comma-separated allowed CORS / BetterAuth frontend origins (trailing slashes stripped) | Yes |
| `CLIENT_URL` | Optional alias fallback if `FRONTEND_URL` is unset | No |
| `MONGODB_URI` | Local MongoDB or Atlas SRV connection string | Yes |
| `DB_NAME` | Database name (default `mentorlagbe`) | No |
| `BETTER_AUTH_SECRET` | High-entropy secret (`>=32` chars) for cookies & encrypted JWKS keys | Yes |
| `BETTER_AUTH_URL` | Public origin of this API (JWT `iss`, `aud`, JWKS URL) | Yes |
| `IMGBB_API_KEY` | Server-only ImgBB API key (`503` on upload if unset) | For uploads |
| `STRIPE_SECRET_KEY` | Stripe key (`sk_test_...` / `sk_live_...`) (`503` if unset) | For billing |
| `STRIPE_WEBHOOK_SECRET` | Stripe signing secret (`whsec_...`) (`503` if unset) | For webhooks |
| `SEED_ADMIN_EMAIL` / `SEED_ADMIN_PASSWORD` | Demo admin account for `npm run seed` | For seeding |
| `SEED_TUTOR_EMAIL` / `SEED_TUTOR_PASSWORD` | Demo tutor account for `npm run seed` | For seeding |
| `SEED_STUDENT_EMAIL` / `SEED_STUDENT_PASSWORD` | Demo student account for `npm run seed` | For seeding |

Safe `.env.example` template (placeholders only):

```env
NODE_ENV=development
PORT=5000
FRONTEND_URL=http://localhost:3000
# CLIENT_URL=http://localhost:3000

MONGODB_URI=mongodb://127.0.0.1:27017
DB_NAME=mentorlagbe

BETTER_AUTH_SECRET=replace-with-a-random-secret-at-least-32-characters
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

---

## Error Handling & Validation

All API errors return JSON `{ "message": "<safe user-facing message>" }` without exposing stack traces, credentials, or raw tokens.

| Status | Meaning / Example |
| --- | --- |
| `400` | Invalid ObjectId, malformed checkout session ID, invalid rating/feedback length, bad signature, self-role change |
| `401` | Missing/invalid/expired JWT or revoked session |
| `403` | Insufficient role, wrong owner, cross-role checkout, Free plan cap reached (`2` posts / `5` bookmarks), non-accepted review attempt |
| `404` | Missing, unapproved, rejected, or inactive resource |
| `409` | Duplicate application, duplicate review, non-pending cancel/update, already Pro |
| `410` | Expired Stripe Checkout session |
| `413` | Uploaded image exceeds `8MB` |
| `429` | Concurrent duplicate checkout session request in progress |
| `500` / `502` / `503` | Unexpected server/DB error (triggers Stripe retry on webhooks), upstream failure, or missing provider env key |

---

## Deployment

- Deploy on any Node.js `>=20.19.0` host (Render, Railway, Fly.io, VPS).
- Set `NODE_ENV=production`, Atlas `MONGODB_URI` (IP allowlisted), `DB_NAME`, strong `BETTER_AUTH_SECRET`, HTTPS `BETTER_AUTH_URL`, and HTTPS `FRONTEND_URL`.
- Configure **live** Stripe credentials (`sk_live_...` and matching `whsec_...`) and point the Stripe Dashboard webhook to `https://<api-domain>/api/stripe/webhook` for: `checkout.session.completed`, `checkout.session.async_payment_succeeded`, `checkout.session.async_payment_failed`, and `checkout.session.expired`.
- Do **not** run `npm run seed` with default demo credentials on a public production database.

---
