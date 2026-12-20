import "dotenv/config";
import "express-async-errors";
import express from "express";
import cors from "cors";
import { toNodeHandler } from "better-auth/node";
import { auth } from "./auth.js";
import { connectDB, mongoClient } from "./db.js";
import apiRouter, { handleStripeWebhook } from "./routes/api.js";

const app = express();
const port = Number(process.env.PORT || 5000);

// Fail fast with a readable message instead of a generic crash later on.
if (!process.env.BETTER_AUTH_SECRET || process.env.BETTER_AUTH_SECRET.length < 32) {
  console.warn("BETTER_AUTH_SECRET is missing or shorter than 32 characters — set it in server/.env.");
}
const rawFrontendOrigins = process.env.FRONTEND_URL || process.env.CLIENT_URL || "";
if (!rawFrontendOrigins) {
  console.warn("FRONTEND_URL (or CLIENT_URL) is not set — defaulting CORS/browser origin to http://localhost:3000.");
}
const allowedOrigins = (rawFrontendOrigins || "http://localhost:3000")
  .split(",").map((origin) => origin.trim().replace(/\/+$/, "")).filter(Boolean);

// Safe Stripe configuration status check (never prints secret values).
const stripeKey = process.env.STRIPE_SECRET_KEY || "";
const stripeWebhookSecret = process.env.STRIPE_WEBHOOK_SECRET || "";
if (!stripeKey) {
  console.warn("STRIPE_SECRET_KEY is not set — Stripe Checkout and verification are disabled.");
} else if (!/^sk_(test|live)_/.test(stripeKey) && !/^rk_(test|live)_/.test(stripeKey)) {
  console.warn("STRIPE_SECRET_KEY has an unexpected prefix — verify your Stripe server key.");
} else if (process.env.NODE_ENV === "production" && /^(sk|rk)_test_/.test(stripeKey)) {
  console.warn("NODE_ENV is production while STRIPE_SECRET_KEY uses test mode.");
} else if (process.env.NODE_ENV !== "production" && /^(sk|rk)_live_/.test(stripeKey)) {
  console.warn("WARNING: Non-production environment is configured with a live Stripe secret key.");
}
if (!stripeWebhookSecret) {
  console.warn("STRIPE_WEBHOOK_SECRET is not set — Stripe webhook verification is disabled.");
} else if (!stripeWebhookSecret.startsWith("whsec_")) {
  console.warn("STRIPE_WEBHOOK_SECRET has an unexpected prefix (expected whsec_).");
}

app.set("trust proxy", 1);
app.use(cors({
  origin(origin, callback) {
    if (!origin || allowedOrigins.includes(origin)) return callback(null, true);
    return callback(new Error("Origin is not allowed by CORS."));
  },
  credentials: true,
  methods: ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
  allowedHeaders: ["Content-Type", "Authorization", "Stripe-Signature"],
}));
// BetterAuth needs the untouched request stream; mount it before express.json().
app.all("/api/auth/*", toNodeHandler(auth));

// Stripe signature checks require the raw body, so webhook routes must precede JSON parsing.
// Primary endpoint: /api/stripe/webhook. Alias kept for backwards compatibility: /api/payments/webhook.
app.post("/api/stripe/webhook", express.raw({ type: "application/json", limit: "1mb" }), handleStripeWebhook);
app.post("/api/payments/webhook", express.raw({ type: "application/json", limit: "1mb" }), handleStripeWebhook);

app.use(express.json({ limit: "1mb" }));
app.use("/api", apiRouter);

app.use((_req, res) => res.status(404).json({ message: "API route not found." }));
app.use((error, _req, res, _next) => {
  console.error("Unhandled API error:", error);
  if (error?.code === "LIMIT_FILE_SIZE") {
    return res.status(413).json({ message: "Image must be smaller than 8MB." });
  }
  const status = error.status || 500;
  res.status(status).json({ message: status === 500 ? "Something went wrong on the server." : error.message });
});

try {
  await connectDB();
  app.listen(port, () => console.log(`MentorLagbe API listening on port ${port}`));
} catch (error) {
  const isRefused = error?.name === "MongoServerSelectionError" || /ECONNREFUSED/.test(error?.message || "");
  console.error("Failed to start MentorLagbe API:", error?.message || error);
  if (isRefused) {
    console.error([
      "",
      "MongoDB is unreachable — the API cannot start without it.",
      "  • Local MongoDB: start the service (e.g. `mongod`, or `net start MongoDB` on Windows)",
      "    and confirm MONGODB_URI in server/.env (expected: mongodb://127.0.0.1:27017).",
      "  • MongoDB Atlas: set MONGODB_URI to your SRV connection string and allowlist your IP.",
      "  • DB_NAME must be a dedicated database, e.g. mentorlagbe.",
      "Then run `npm run seed` (optional demo data) and restart `npm run dev`.",
      "",
    ].join("\n"));
  }
  await mongoClient.close().catch(() => {});
  process.exit(1);
}

process.on("SIGINT", async () => { await mongoClient.close(); process.exit(0); });
process.on("SIGTERM", async () => { await mongoClient.close(); process.exit(0); });
