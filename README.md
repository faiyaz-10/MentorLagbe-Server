# MentorLagbe API

Express + MongoDB + BetterAuth + JWT + Stripe API for the MentorLagbe tuition marketplace.

## Local setup

1. Install Node.js 20.19 or newer and MongoDB (local or Atlas).
2. Copy `.env.example` to `.env` and set `MONGODB_URI`, `DB_NAME`, `BETTER_AUTH_SECRET`, and `BETTER_AUTH_URL`.
3. Install dependencies with `npm install`.
4. Seed the local demo workspace with `npm run seed`.
5. Start the API with `npm run dev`.

The API runs at `http://localhost:5000`. Health check: `GET /api/health`.

## Local demo accounts

These credentials are created by the development seed script only. Do not use them for a public deployment.

| Role | Email | Password |
| --- | --- | --- |
| Admin | `admin@mentorlagbe.local` | `Admin@12345` |
| Tutor | `nadia@mentorlagbe.local` | `Tutor@12345` |
| Student | `raihan@mentorlagbe.local` | `Student@12345` |

You can override these values with `SEED_ADMIN_EMAIL`, `SEED_ADMIN_PASSWORD`, `SEED_TUTOR_PASSWORD`, and `SEED_STUDENT_PASSWORD` in `.env`.

## Environment variables

- `MONGODB_URI`, `DB_NAME`: MongoDB connection.
- `BETTER_AUTH_SECRET`, `BETTER_AUTH_URL`: BetterAuth signing and origin configuration.
- `FRONTEND_URL`: Comma-separated trusted client origins; production must use HTTPS.
- `IMGBB_API_KEY`: server-only ImgBB image upload key.
- `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET`: Stripe test/live mode credentials.

Never commit `.env`, expose server keys through `NEXT_PUBLIC_*`, or use the demo passwords in production.

## API map

- Public: `GET /api/health`, `GET /api/tuitions`, `GET /api/tuitions/:id`.
- BetterAuth: `/api/auth/*` (email/password + JWT plugin).
- Profile and saved items: `/api/users/me`, `/api/users/bookmarks`.
- Student: `/api/applications`, `/api/applications/me`.
- Tutor: `/api/tutor/tuitions`, `/api/tutor/applicants`.
- Admin: `/api/admin/stats`, `/api/admin/users`, `/api/admin/tuitions`, `/api/admin/payments`.
- Upload: `POST /api/uploads/image` (multipart field: `image`).
- Billing: `POST /api/payments/checkout`, `POST /api/payments/verify`; webhook: `POST /api/payments/webhook`.

All protected business routes require a BetterAuth JWT in `Authorization: Bearer <token>`. The API verifies signatures against BetterAuth's JWKS and loads the authoritative user role from MongoDB.

## MongoDB model note

The application has exactly four **business data** collections: `users`, `tuitions`, `applications`, and `payments`. BetterAuth additionally manages internal collections for credentials, sessions, verification and JWT signing keys. Those records are required by the requested authentication system and are not extra marketplace domain collections.
