import { ObjectId } from "mongodb";

export function asObjectId(value) {
  return ObjectId.isValid(value) ? new ObjectId(value) : null;
}

export function publicUser(user) {
  if (!user) return null;
  return {
    id: String(user._id || user.id),
    name: user.name || "MentorLagbe member",
    email: user.email,
    image: user.image || "",
    role: user.role || "student",
    plan: user.plan || "free",
    phone: user.phone || "",
    bio: user.bio || "",
    createdAt: user.createdAt || null,
  };
}

// Public tutor projection for unauthenticated listing endpoints (never exposes email/phone).
export function publicTutorProfile(user) {
  if (!user) return null;
  return {
    id: String(user._id || user.id),
    name: user.name || "MentorLagbe tutor",
    image: user.image || "",
    role: user.role || "tutor",
    plan: user.plan || "free",
    bio: user.bio || "",
  };
}

export function safeText(value, max = 2000) {
  return typeof value === "string" ? value.trim().slice(0, max) : "";
}

export function validUrl(value) {
  if (!value) return true;
  try {
    const url = new URL(value);
    return url.protocol === "https:" || url.protocol === "http:";
  } catch {
    return false;
  }
}

export function parseBooleanStrict(value) {
  if (typeof value === "boolean") return value;
  return null;
}
