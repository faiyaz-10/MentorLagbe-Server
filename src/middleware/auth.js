import { createRemoteJWKSet, jwtVerify } from "jose";
import { connectDB, db } from "../db.js";
import { ObjectId } from "mongodb";

const authBase = (
  process.env.BETTER_AUTH_URL ||
  (process.env.NODE_ENV === "production"
    ? ""
    : `http://localhost:${process.env.PORT || 5000}`)
).replace(/\/+$/, "");
const jwks = createRemoteJWKSet(new URL(`${authBase}/api/auth/jwks`), {
  cooldownDuration: 30000,
  timeoutDuration: 5000,
});

export async function verifyToken(req, res, next) {
  try {
    await connectDB();
    const header = req.headers.authorization || "";
    const token = header.startsWith("Bearer ") ? header.slice(7).trim() : null;
    if (!token)
      return res.status(401).json({ message: "Authentication required." });

    const { payload } = await jwtVerify(token, jwks, {
      issuer: authBase,
      audience: authBase,
      algorithms: ["EdDSA"],
    });
    if (!payload.sub)
      return res.status(401).json({ message: "Invalid access token." });

    // Check backing BetterAuth session when `sid` claim is present so sign-out revokes tokens immediately.
    if (payload.sid) {
      const sid = String(payload.sid);
      const sessionFilter = ObjectId.isValid(sid)
        ? { $or: [{ _id: new ObjectId(sid) }, { _id: sid }, { id: sid }] }
        : { $or: [{ _id: sid }, { id: sid }] };
      const activeSession = await db
        .collection("sessions")
        .findOne(sessionFilter, { projection: { expiresAt: 1, userId: 1 } });
      if (!activeSession) {
        return res
          .status(401)
          .json({ message: "Your session has ended. Please sign in again." });
      }
      if (
        activeSession.expiresAt &&
        new Date(activeSession.expiresAt).getTime() <= Date.now()
      ) {
        return res
          .status(401)
          .json({ message: "Your session has expired. Please sign in again." });
      }
      if (
        activeSession.userId &&
        String(activeSession.userId) !== String(payload.sub)
      ) {
        return res.status(401).json({ message: "Invalid access token." });
      }
    }

    const users = db.collection("users");
    let user = await users.findOne({ _id: payload.sub });
    if (!user && ObjectId.isValid(payload.sub))
      user = await users.findOne({ _id: new ObjectId(payload.sub) });
    if (!user) user = await users.findOne({ id: payload.sub });
    if (!user && payload.email)
      user = await users.findOne({
        email: String(payload.email).toLowerCase(),
      });
    if (!user) return res.status(401).json({ message: "Account not found." });

    req.user = {
      id: String(user._id || user.id),
      name: user.name,
      email: String(user.email || "").toLowerCase(),
      role: user.role || "student",
      plan: user.plan || "free",
      image: user.image || "",
      phone: user.phone || "",
      bio: user.bio || "",
      bookmarks: user.savedTuitionIds || user.bookmarks || [],
      savedTuitionIds: user.savedTuitionIds || user.bookmarks || [],
    };
    next();
  } catch (error) {
    console.error(
      "JWT verification failed:",
      error?.code || error?.message || "invalid token",
    );
    const expired = error?.code === "ERR_JWT_EXPIRED";
    return res.status(401).json({
      message: expired
        ? "Your session has expired. Please sign in again."
        : "Your session is invalid or has expired. Please sign in again.",
    });
  }
}

function requireRole(...roles) {
  return (req, res, next) => {
    if (!req.user || !roles.includes(req.user.role)) {
      return res
        .status(403)
        .json({
          message: "You do not have permission to perform this action.",
        });
    }
    next();
  };
}

export const verifyStudent = requireRole("student");
export const verifyTutor = requireRole("tutor");
export const verifyAdmin = requireRole("admin");
