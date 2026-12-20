import "dotenv/config";
import "express-async-errors";
import express from "express";
import cors from "cors";
import { toNodeHandler } from "better-auth/node";
import { auth } from "./auth.js";
import { connectDB } from "./db.js";
import apiRouter, { handleStripeWebhook } from "./routes/api.js";

const app = express();

const rawFrontendOrigins =
  process.env.FRONTEND_URL || process.env.CLIENT_URL || "";
const allowedOrigins = (
  rawFrontendOrigins ||
  (process.env.NODE_ENV === "production" ? "" : "http://localhost:3000")
)
  .split(",")
  .map((origin) => origin.trim().replace(/\/+$/, ""))
  .filter(Boolean);

app.set("trust proxy", 1);
app.use(
  cors({
    origin(origin, callback) {
      if (!origin || allowedOrigins.includes(origin))
        return callback(null, true);
      return callback(new Error("Origin is not allowed by CORS."));
    },
    credentials: true,
    methods: ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
    allowedHeaders: ["Content-Type", "Authorization", "Stripe-Signature"],
  }),
);

app.use(async (_req, _res, next) => {
  try {
    await connectDB();
    next();
  } catch (error) {
    next(error);
  }
});

// BetterAuth needs the untouched request stream; mount it before express.json().
app.all("/api/auth/*", toNodeHandler(auth));

// Stripe signature checks require the raw body, so webhook routes precede JSON parsing.
app.post(
  "/api/stripe/webhook",
  express.raw({ type: "application/json", limit: "1mb" }),
  handleStripeWebhook,
);
app.post(
  "/api/payments/webhook",
  express.raw({ type: "application/json", limit: "1mb" }),
  handleStripeWebhook,
);

app.use(express.json({ limit: "1mb" }));
app.use("/api", apiRouter);

app.use((_req, res) =>
  res.status(404).json({ message: "API route not found." }),
);
app.use((error, _req, res, _next) => {
  if (
    error?.name === "MongoServerSelectionError" ||
    error?.name === "MongoNetworkError"
  ) {
    console.error("Database unavailable:", error.message);
    return res
      .status(503)
      .json({ message: "The database is temporarily unavailable." });
  }
  console.error("Unhandled API error:", error);
  if (error?.code === "LIMIT_FILE_SIZE") {
    return res.status(413).json({ message: "Image must be smaller than 8MB." });
  }
  const status = error.status || 500;
  res
    .status(status)
    .json({
      message:
        status === 500 ? "Something went wrong on the server." : error.message,
    });
});

export default app;
