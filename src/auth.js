import { betterAuth } from "better-auth";
import { mongodbAdapter } from "@better-auth/mongo-adapter";
import { jwt } from "better-auth/plugins";
import { connectDB, db } from "./db.js";

// BetterAuth creates field indexes during adapter construction. Connect first so
// those index operations never run against an uninitialized or expired session.
await connectDB();

const production = process.env.NODE_ENV === "production";
const trustedOrigins = (process.env.FRONTEND_URL || process.env.CLIENT_URL || (production ? "" : "http://localhost:3000"))
  .split(",")
  .map((origin) => origin.trim().replace(/\/+$/, ""))
  .filter(Boolean);

const baseURL = (
  process.env.BETTER_AUTH_URL ||
  (production ? "" : `http://localhost:${process.env.PORT || 5000}`)
).replace(/\/+$/, "");

export const auth = betterAuth({
  appName: "MentorLagbe",
  baseURL,
  secret: process.env.BETTER_AUTH_SECRET,
  trustedOrigins,
  database: mongodbAdapter(db),
  emailAndPassword: {
    enabled: true,
    minPasswordLength: 8,
    maxPasswordLength: 128,
  },
  user: {
    modelName: "users",
    additionalFields: {
      // Signup can select Student or Tutor; database hooks reject self-promotion to Admin.
      role: { type: "string", required: false, defaultValue: "student", input: true },
      phone: { type: "string", required: false, input: true },
      bio: { type: "string", required: false, input: true },
      plan: { type: "string", required: false, defaultValue: "free", input: false },
      // Bookmarked tuition ids live on the user document (no extra collection).
      savedTuitionIds: { type: "string[]", required: false, defaultValue: [], input: false },
    },
  },
  databaseHooks: {
    user: {
      create: {
        // Role selection is available on sign-up, but an untrusted client can never create an admin.
        before: async (user) => ({
          data: {
            ...user,
            role: user.role === "tutor" ? "tutor" : "student",
          },
        }),
      },
      update: {
        // Role, subscription plan, and bookmarks are managed only by protected server workflows.
        before: async (userData) => {
          const { role: _requestedRole, plan: _requestedPlan, savedTuitionIds: _saved, bookmarks: _bookmarks, ...safeData } = userData;
          return { data: safeData };
        },
      },
    },
  },
  session: {
    modelName: "sessions",
    expiresIn: 60 * 60 * 24 * 14,
    updateAge: 60 * 60 * 24,
  },
  account: { modelName: "accounts" },
  verification: { modelName: "verifications" },
  advanced: {
    defaultCookieAttributes: {
      sameSite: production ? "none" : "lax",
      secure: production,
      httpOnly: true,
    },
  },
  plugins: [
    jwt({
      jwt: {
        expirationTime: "15m",
        // Keep JWT claims minimal; include session id (sid) so sign-out revokes Bearer JWTs immediately.
        definePayload: ({ user, session }) => ({
          email: String(user.email || "").toLowerCase(),
          sid: session.id,
        }),
      },
    }),
  ],
});
