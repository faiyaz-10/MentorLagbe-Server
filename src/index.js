import "dotenv/config";
import app from "./app.js";
import { connectDB, mongoClient } from "./db.js";

const port = Number(process.env.PORT || 5000);

// Fail fast with a readable message instead of a generic crash later on.
if (process.env.NODE_ENV === "production") {
  const missing = [
    ["MONGODB_URI", process.env.MONGODB_URI],
    [
      "BETTER_AUTH_SECRET",
      process.env.BETTER_AUTH_SECRET?.length >= 32 ? "set" : "",
    ],
    ["BETTER_AUTH_URL", process.env.BETTER_AUTH_URL],
    ["FRONTEND_URL", process.env.FRONTEND_URL || process.env.CLIENT_URL],
  ]
    .filter(([, value]) => !value)
    .map(([name]) => name);
  if (missing.length) {
    throw new Error(`Production configuration missing: ${missing.join(", ")}`);
  }
}
if (
  !process.env.BETTER_AUTH_SECRET ||
  process.env.BETTER_AUTH_SECRET.length < 32
) {
  console.warn(
    "BETTER_AUTH_SECRET is missing or shorter than 32 characters — set it in server/.env.",
  );
}
const rawFrontendOrigins =
  process.env.FRONTEND_URL || process.env.CLIENT_URL || "";
if (!rawFrontendOrigins) {
  console.warn(
    "FRONTEND_URL (or CLIENT_URL) is not set — defaulting CORS/browser origin to http://localhost:3000.",
  );
}
// Safe Stripe configuration status check (never prints secret values).
const stripeKey = process.env.STRIPE_SECRET_KEY || "";
const stripeWebhookSecret = process.env.STRIPE_WEBHOOK_SECRET || "";
if (!stripeKey) {
  console.warn(
    "STRIPE_SECRET_KEY is not set — Stripe Checkout and verification are disabled.",
  );
} else if (
  !/^sk_(test|live)_/.test(stripeKey) &&
  !/^rk_(test|live)_/.test(stripeKey)
) {
  console.warn(
    "STRIPE_SECRET_KEY has an unexpected prefix — verify your Stripe server key.",
  );
} else if (
  process.env.NODE_ENV === "production" &&
  /^(sk|rk)_test_/.test(stripeKey)
) {
  console.warn(
    "NODE_ENV is production while STRIPE_SECRET_KEY uses test mode.",
  );
} else if (
  process.env.NODE_ENV !== "production" &&
  /^(sk|rk)_live_/.test(stripeKey)
) {
  console.warn(
    "WARNING: Non-production environment is configured with a live Stripe secret key.",
  );
}
if (!stripeWebhookSecret) {
  console.warn(
    "STRIPE_WEBHOOK_SECRET is not set — Stripe webhook verification is disabled.",
  );
} else if (!stripeWebhookSecret.startsWith("whsec_")) {
  console.warn(
    "STRIPE_WEBHOOK_SECRET has an unexpected prefix (expected whsec_).",
  );
}

try {
  await connectDB();
  app.listen(port, () =>
    console.log(`MentorLagbe API listening on port ${port}`),
  );
} catch (error) {
  const isRefused =
    error?.name === "MongoServerSelectionError" ||
    /ECONNREFUSED/.test(error?.message || "");
  console.error("Failed to start MentorLagbe API:", error?.message || error);
  if (isRefused) {
    console.error(
      [
        "",
        "MongoDB is unreachable — the API cannot start without it.",
        "  • Local MongoDB: start the service (e.g. `mongod`, or `net start MongoDB` on Windows)",
        "    and confirm MONGODB_URI in server/.env (expected: mongodb://127.0.0.1:27017).",
        "  • MongoDB Atlas: set MONGODB_URI to your SRV connection string and allowlist your IP.",
        "  • DB_NAME must be a dedicated database, e.g. mentorlagbe.",
        "Then run `npm run seed` (optional demo data) and restart `npm run dev`.",
        "",
      ].join("\n"),
    );
  }
  await mongoClient.close().catch(() => {});
  process.exit(1);
}

process.on("SIGINT", async () => {
  await mongoClient.close();
  process.exit(0);
});
process.on("SIGTERM", async () => {
  await mongoClient.close();
  process.exit(0);
});
