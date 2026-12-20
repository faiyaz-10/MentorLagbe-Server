import { Router } from "express";
import axios from "axios";
import FormData from "form-data";
import multer from "multer";
import Stripe from "stripe";
import { db } from "../db.js";
import {
  verifyToken,
  verifyStudent,
  verifyTutor,
  verifyAdmin,
} from "../middleware/auth.js";
import {
  asObjectId,
  safeText,
  validUrl,
  publicUser,
  publicTutorProfile,
  parseBooleanStrict,
} from "../utils.js";

const router = Router();
const users = db.collection("users");
const tuitions = db.collection("tuitions");
const applications = db.collection("applications");
const payments = db.collection("payments");
const stripe = process.env.STRIPE_SECRET_KEY
  ? new Stripe(process.env.STRIPE_SECRET_KEY)
  : null;
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 8 * 1024 * 1024 },
});

const tuitionFields = [
  "title",
  "subject",
  "classLevel",
  "mode",
  "location",
  "description",
  "bannerImage",
];
const allowedRoles = ["student", "tutor", "admin"];

function sendError(res, status, message) {
  return res.status(status).json({ message });
}

const allowedImageMimeTypes = new Set([
  "image/jpeg",
  "image/png",
  "image/webp",
  "image/gif",
]);

function computeReviewSummary(reviews = []) {
  const list = Array.isArray(reviews) ? reviews : [];
  const totalReviews = list.length;
  if (!totalReviews) return { averageRating: 0, totalReviews: 0 };
  const sum = list.reduce((acc, item) => acc + (Number(item?.rating) || 0), 0);
  return {
    averageRating: Math.round((sum / totalReviews) * 10) / 10,
    totalReviews,
  };
}

function toPublicReview(review) {
  const text = review.feedback || review.comment || "";
  return {
    id: String(
      review.id ||
        `${review.studentId || "rev"}-${new Date(review.createdAt || Date.now()).getTime()}`,
    ),
    studentName: review.studentName || "Student",
    studentImage: review.studentImage || "",
    rating: Number(review.rating) || 0,
    feedback: text,
    comment: text,
    createdAt: review.createdAt || null,
  };
}

function toTuition(doc) {
  if (!doc) return null;
  const summary = computeReviewSummary(doc.reviews);
  return {
    ...doc,
    id: String(doc._id),
    _id: String(doc._id),
    averageRating: summary.averageRating,
    reviewCount: summary.totalReviews,
  };
}

function toPublicTuition(doc) {
  if (!doc) return null;
  const {
    tutorEmail: _email,
    tutorId: _tutorId,
    reviewedBy: _reviewedBy,
    reviews,
    ...safeDoc
  } = doc;
  const summary = computeReviewSummary(reviews);
  return {
    ...safeDoc,
    id: String(doc._id),
    _id: String(doc._id),
    averageRating: summary.averageRating,
    reviewCount: summary.totalReviews,
  };
}

function toApplication(doc) {
  if (!doc) return null;
  return { ...doc, id: String(doc._id), _id: String(doc._id) };
}

function escapeRegex(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function tuitionPayload(body, existing = {}) {
  const payload = {};
  for (const field of tuitionFields) {
    if (body[field] !== undefined)
      payload[field] = safeText(
        body[field],
        field === "description" ? 3000 : 180,
      );
    else if (existing[field] !== undefined) payload[field] = existing[field];
  }
  payload.monthlyFee =
    body.monthlyFee !== undefined
      ? Number(body.monthlyFee)
      : Number(existing.monthlyFee);
  payload.daysPerWeek =
    body.daysPerWeek !== undefined
      ? Number(body.daysPerWeek)
      : Number(existing.daysPerWeek);
  payload.description = payload.description || "";
  if (!payload.title || payload.title.length < 6)
    throw new Error("Add a descriptive tuition title (at least 6 characters).");
  if (!payload.subject) throw new Error("Choose a subject.");
  if (!payload.classLevel) throw new Error("Choose a class level.");
  if (!["Online", "Offline"].includes(payload.mode))
    throw new Error("Mode must be Online or Offline.");
  if (
    !Number.isFinite(payload.monthlyFee) ||
    payload.monthlyFee < 500 ||
    payload.monthlyFee > 500000
  )
    throw new Error("Enter a valid monthly fee (৳500–৳500,000).");
  if (
    !Number.isInteger(payload.daysPerWeek) ||
    payload.daysPerWeek < 1 ||
    payload.daysPerWeek > 7
  )
    throw new Error("Days per week must be between 1 and 7.");
  if (!payload.bannerImage || !validUrl(payload.bannerImage))
    throw new Error("Upload a valid tuition banner image before submitting.");
  if (payload.description.length < 30)
    throw new Error("Description should be at least 30 characters.");
  if (payload.mode === "Offline" && !payload.location)
    throw new Error("Add a location for offline tuition.");
  return payload;
}

const STRIPE_PLANS = {
  student: {
    role: "student",
    amountUsd: 10,
    amountCents: 1000,
    planName: "MentorLagbe Pro Student",
    description:
      "Unlimited saved tuitions and priority placement in tutor applicant queues.",
  },
  tutor: {
    role: "tutor",
    amountUsd: 15,
    amountCents: 1500,
    planName: "MentorLagbe Pro Tutor",
    description: "Unlimited tuition posts and a Pro tutor profile.",
  },
};

function getPrimaryFrontendUrl() {
  const raw = (process.env.FRONTEND_URL || process.env.CLIENT_URL || "")
    .split(",")[0]
    .trim();
  const candidate =
    raw ||
    (process.env.NODE_ENV === "production" ? "" : "http://localhost:3000");
  if (!candidate) return null;
  try {
    const parsed = new URL(candidate);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:")
      return null;
    if (process.env.NODE_ENV === "production" && parsed.protocol !== "https:")
      return null;
    return parsed.origin;
  } catch {
    return null;
  }
}

function isValidStripeSessionId(value) {
  return (
    typeof value === "string" &&
    value.length <= 200 &&
    /^cs_(test|live)_[A-Za-z0-9_]+$/.test(value)
  );
}

function extractTransactionId(session) {
  const paymentIntent =
    typeof session.payment_intent === "string"
      ? session.payment_intent
      : session.payment_intent?.id;
  if (paymentIntent) return String(paymentIntent);
  const subscription =
    typeof session.subscription === "string"
      ? session.subscription
      : session.subscription?.id;
  if (subscription) return String(subscription);
  const invoice =
    typeof session.invoice === "string" ? session.invoice : session.invoice?.id;
  if (invoice) return String(invoice);
  return String(session.id);
}

function serializePayment(doc) {
  if (!doc) return null;
  return {
    userEmail: doc.userEmail,
    userName: doc.userName,
    userRole: doc.userRole,
    planName: doc.planName,
    amount: doc.amount,
    currency: doc.currency,
    transactionId: doc.transactionId,
    stripeSessionId: doc.stripeSessionId,
    paymentStatus: doc.paymentStatus,
    paidAt: doc.paidAt,
  };
}

function paymentError(status, message) {
  const error = new Error(message);
  error.status = status;
  return error;
}

async function resolveUserForStripeSession(session) {
  const metadata = session.metadata || {};
  const metadataUserId =
    typeof metadata.userId === "string" ? metadata.userId.trim() : "";
  const clientRefId =
    typeof session.client_reference_id === "string"
      ? session.client_reference_id.trim()
      : "";
  const userId = metadataUserId || clientRefId;
  const metadataEmail =
    typeof metadata.userEmail === "string"
      ? metadata.userEmail.trim().toLowerCase()
      : "";

  if (!metadataEmail) {
    throw paymentError(
      400,
      "Stripe session is missing verified user metadata.",
    );
  }

  let user = null;
  if (userId) {
    const objId = asObjectId(userId);
    user = await users.findOne(
      objId
        ? { $or: [{ _id: objId }, { _id: userId }, { id: userId }] }
        : { $or: [{ _id: userId }, { id: userId }] },
    );
  }
  if (!user) {
    user = await users.findOne({ email: metadataEmail });
  }
  if (!user) {
    throw paymentError(
      404,
      "Cannot match Stripe payment to a registered MentorLagbe account.",
    );
  }

  const dbEmail = String(user.email || "").toLowerCase();
  if (dbEmail !== metadataEmail) {
    throw paymentError(
      403,
      "Stripe session email does not match the account record.",
    );
  }
  if (userId && String(user._id || user.id) !== userId) {
    throw paymentError(
      403,
      "Stripe session user ID does not match the account record.",
    );
  }
  return { user, userEmail: dbEmail };
}

async function recordPaidSession(session) {
  if (
    !session ||
    typeof session.id !== "string" ||
    !session.id.startsWith("cs_")
  ) {
    throw paymentError(400, "Invalid Stripe checkout session.");
  }
  if (session.mode && session.mode !== "subscription") {
    throw paymentError(400, "Invalid Stripe checkout session mode.");
  }
  if (session.payment_status !== "paid") {
    throw paymentError(402, "Stripe session payment is not complete.");
  }

  const metadata = session.metadata || {};
  if (metadata.app && metadata.app !== "mentorlagbe") {
    throw paymentError(400, "Stripe session does not belong to MentorLagbe.");
  }

  const { user, userEmail } = await resolveUserForStripeSession(session);
  if (!["student", "tutor"].includes(user.role)) {
    throw paymentError(
      403,
      "Only student and tutor accounts can hold a Pro subscription.",
    );
  }
  if (metadata.userRole && metadata.userRole !== user.role) {
    throw paymentError(
      403,
      "Stripe session role does not match the account role.",
    );
  }

  const expectedPlan = STRIPE_PLANS[user.role];
  const currency = String(session.currency || "").toLowerCase();
  if (currency !== "usd") {
    throw paymentError(400, "Unexpected payment currency.");
  }
  if (Number(session.amount_total) !== expectedPlan.amountCents) {
    throw paymentError(
      400,
      "Payment amount does not match the required subscription price.",
    );
  }

  const payment = {
    userEmail,
    userName: String(metadata.userName || user.name || "MentorLagbe member"),
    userRole: expectedPlan.role,
    planName: expectedPlan.planName,
    amount: expectedPlan.amountUsd,
    currency: "USD",
    transactionId: extractTransactionId(session),
    stripeSessionId: session.id,
    paymentStatus: "paid",
    paidAt: new Date(),
  };

  try {
    await payments.updateOne(
      { stripeSessionId: session.id },
      { $setOnInsert: payment },
      { upsert: true },
    );
  } catch (error) {
    if (error?.code !== 11000) throw error;
  }

  // Always run the idempotent plan upgrade so retries heal any prior partial write.
  await users.updateOne(
    { _id: user._id, role: expectedPlan.role },
    { $set: { plan: "pro", updatedAt: new Date() } },
  );

  return (await payments.findOne({ stripeSessionId: session.id })) || payment;
}

export async function handleStripeWebhook(req, res) {
  if (!stripe || !process.env.STRIPE_WEBHOOK_SECRET) {
    return sendError(res, 503, "Stripe webhook is not configured.");
  }
  const signature = req.headers["stripe-signature"];
  if (!signature || typeof signature !== "string") {
    return sendError(res, 400, "Missing Stripe signature header.");
  }
  if (!Buffer.isBuffer(req.body)) {
    return sendError(
      res,
      400,
      "Webhook payload must be received as a raw buffer.",
    );
  }

  let event;
  try {
    event = stripe.webhooks.constructEvent(
      req.body,
      signature,
      process.env.STRIPE_WEBHOOK_SECRET,
    );
  } catch (error) {
    return sendError(
      res,
      400,
      `Webhook signature verification failed: ${error.message}`,
    );
  }

  try {
    if (
      event.type === "checkout.session.completed" ||
      event.type === "checkout.session.async_payment_succeeded"
    ) {
      const session = event.data?.object;
      if (!session?.metadata?.userEmail && !session?.client_reference_id) {
        return res.json({ received: true, ignored: true });
      }
      if (session.payment_status === "paid") {
        await recordPaidSession(session);
      }
    } else if (event.type === "checkout.session.async_payment_failed") {
      console.warn(
        "Stripe async payment failed for session:",
        event.data?.object?.id || "unknown",
      );
    } else if (event.type === "checkout.session.expired") {
      console.info(
        "Stripe checkout session expired:",
        event.data?.object?.id || "unknown",
      );
    }
    return res.json({ received: true });
  } catch (error) {
    if (error?.status && error.status >= 400 && error.status < 500) {
      console.warn("Stripe webhook rejected session:", error.message);
      return sendError(res, error.status, error.message);
    }
    console.error("Stripe webhook processing error:", error?.message || error);
    return sendError(res, 500, "Webhook processing failed.");
  }
}

// Public health and listings -------------------------------------------------
router.get("/health", (_req, res) =>
  res.json({
    status: "ok",
    service: "mentorlagbe-api",
    time: new Date().toISOString(),
  }),
);

router.get("/stats/public", async (_req, res) => {
  // Figures are derived from live records; the UI falls back gracefully on zeros.
  const [approvedTuitions, tutors, students, accepted, reviewed] =
    await Promise.all([
      tuitions.countDocuments({ approvalStatus: "approved", isActive: true }),
      users.countDocuments({ role: "tutor" }),
      users.countDocuments({ role: "student" }),
      applications.countDocuments({ status: "accepted" }),
      applications.countDocuments({
        status: { $in: ["accepted", "rejected"] },
      }),
    ]);
  const acceptanceRate = reviewed ? Math.round((accepted / reviewed) * 100) : 0;
  res.json({
    data: {
      approvedTuitions,
      tutors,
      students,
      acceptanceRate,
      reviewedApplications: reviewed,
    },
  });
});

router.get("/tuitions", async (req, res) => {
  try {
    const rawPage = Number.parseInt(String(req.query.page ?? "1"), 10);
    const rawLimit = Number.parseInt(String(req.query.limit ?? "9"), 10);
    const requestedPage = Number.isFinite(rawPage) && rawPage > 0 ? rawPage : 1;
    const limit =
      Number.isFinite(rawLimit) && rawLimit > 0 ? Math.min(24, rawLimit) : 9;
    const filter = { approvalStatus: "approved", isActive: true };
    const search = safeText(req.query.search, 80);
    const subject = safeText(req.query.subject, 80);
    const classLevel = safeText(req.query.classLevel, 80);
    const mode = safeText(req.query.mode, 20);
    if (search) {
      const regex = new RegExp(escapeRegex(search), "i");
      filter.$or = [{ title: regex }, { subject: regex }];
    }
    if (subject && subject !== "All subjects") filter.subject = subject;
    if (classLevel && classLevel !== "All levels")
      filter.classLevel = classLevel;
    if (["Online", "Offline"].includes(mode)) filter.mode = mode;
    const total = await tuitions.countDocuments(filter);
    const totalPages = Math.max(1, Math.ceil(total / limit));
    const page = Math.min(requestedPage, totalPages);
    const docs = await tuitions
      .find(filter)
      .sort({ createdAt: -1 })
      .skip((page - 1) * limit)
      .limit(limit)
      .toArray();
    const tutorEmails = [
      ...new Set(docs.map((doc) => doc.tutorEmail).filter(Boolean)),
    ];
    const tutorPlans = tutorEmails.length
      ? await users
          .find(
            { email: { $in: tutorEmails } },
            { projection: { email: 1, plan: 1 } },
          )
          .toArray()
      : [];
    const planByEmail = new Map(
      tutorPlans.map((tutor) => [tutor.email, tutor.plan || "free"]),
    );
    res.json({
      success: true,
      data: docs.map((doc) => ({
        ...toPublicTuition(doc),
        tutorPlan: planByEmail.get(doc.tutorEmail) || "free",
      })),
      pagination: {
        page,
        currentPage: page,
        limit,
        total,
        totalItems: total,
        totalPages,
        hasNextPage: page < totalPages,
        hasPreviousPage: page > 1,
      },
    });
  } catch (error) {
    console.error(error);
    sendError(res, 500, "Could not load tuition listings.");
  }
});

router.get("/tuitions/:id", async (req, res) => {
  const id = asObjectId(req.params.id);
  if (!id) return sendError(res, 400, "Invalid tuition ID.");
  const doc = await tuitions.findOne({
    _id: id,
    approvalStatus: "approved",
    isActive: true,
  });
  if (!doc) return sendError(res, 404, "This tuition is no longer available.");
  const tutor = await users.findOne({ email: doc.tutorEmail });
  res.json({
    success: true,
    data: {
      ...toPublicTuition(doc),
      tutorPlan: tutor?.plan || "free",
      tutor: publicTutorProfile(tutor),
    },
  });
});

// Tuition reviews & rating summary (embedded in tuitions collection) --------
router.get("/tuitions/:id/reviews/summary", async (req, res) => {
  const id = asObjectId(req.params.id);
  if (!id) return sendError(res, 400, "Invalid tuition ID.");
  const doc = await tuitions.findOne(
    { _id: id, approvalStatus: "approved", isActive: true },
    { projection: { reviews: 1 } },
  );
  if (!doc) return sendError(res, 404, "Tuition not found.");
  res.json({ success: true, data: computeReviewSummary(doc.reviews) });
});

router.get("/tuitions/:id/reviews", async (req, res) => {
  const id = asObjectId(req.params.id);
  if (!id) return sendError(res, 400, "Invalid tuition ID.");
  const doc = await tuitions.findOne(
    { _id: id, approvalStatus: "approved", isActive: true },
    { projection: { reviews: 1 } },
  );
  if (!doc) return sendError(res, 404, "Tuition not found.");
  const list = Array.isArray(doc.reviews)
    ? [...doc.reviews].sort(
        (a, b) => new Date(b.createdAt || 0) - new Date(a.createdAt || 0),
      )
    : [];
  res.json({
    success: true,
    data: list.map(toPublicReview),
    summary: computeReviewSummary(list),
  });
});

router.get(
  "/tuitions/:id/reviews/eligibility",
  verifyToken,
  verifyStudent,
  async (req, res) => {
    const id = asObjectId(req.params.id);
    if (!id) return sendError(res, 400, "Invalid tuition ID.");
    const tuition = await tuitions.findOne(
      { _id: id, approvalStatus: "approved", isActive: true },
      { projection: { reviews: 1 } },
    );
    if (!tuition) return sendError(res, 404, "Tuition not found.");
    const acceptedApp = await applications.findOne({
      tuitionId: String(id),
      studentEmail: req.user.email,
      status: "accepted",
    });
    const existingReviewDoc = Array.isArray(tuition.reviews)
      ? tuition.reviews.find(
          (rev) =>
            String(rev.studentEmail || "").toLowerCase() === req.user.email,
        )
      : null;
    const alreadyReviewed = Boolean(existingReviewDoc);
    res.json({
      success: true,
      data: {
        canReview: Boolean(acceptedApp) && !alreadyReviewed,
        hasAcceptedApplication: Boolean(acceptedApp),
        alreadyReviewed,
        existingReview: existingReviewDoc
          ? toPublicReview(existingReviewDoc)
          : null,
      },
    });
  },
);

router.post(
  "/tuitions/:id/reviews",
  verifyToken,
  verifyStudent,
  async (req, res) => {
    const id = asObjectId(req.params.id);
    if (!id) return sendError(res, 400, "Invalid tuition ID.");
    const rawRating = req.body?.rating;
    if (
      rawRating === null ||
      rawRating === undefined ||
      rawRating === "" ||
      typeof rawRating === "boolean" ||
      Array.isArray(rawRating)
    ) {
      return sendError(
        res,
        400,
        "Rating must be a whole number between 1 and 5.",
      );
    }
    const rating = Number(rawRating);
    if (!Number.isInteger(rating) || rating < 1 || rating > 5) {
      return sendError(
        res,
        400,
        "Rating must be a whole number between 1 and 5.",
      );
    }
    const rawFeedback = req.body?.feedback ?? req.body?.comment;
    if (typeof rawFeedback !== "string") {
      return sendError(
        res,
        400,
        "Please write at least 10 characters of feedback.",
      );
    }
    const trimmedFeedback = rawFeedback.trim();
    if (trimmedFeedback.length < 10) {
      return sendError(
        res,
        400,
        "Please write at least 10 characters of feedback.",
      );
    }
    if (trimmedFeedback.length > 1000) {
      return sendError(res, 400, "Feedback must be 1000 characters or fewer.");
    }
    const tuition = await tuitions.findOne({
      _id: id,
      approvalStatus: "approved",
      isActive: true,
    });
    if (!tuition)
      return sendError(res, 404, "This tuition is not available for reviews.");
    const acceptedApp = await applications.findOne({
      tuitionId: String(id),
      studentEmail: req.user.email,
      status: "accepted",
    });
    if (!acceptedApp) {
      return sendError(
        res,
        403,
        "Only students whose application was accepted can review this tuition.",
      );
    }
    const review = {
      id: `${req.user.id}-${Date.now()}`,
      studentId: req.user.id,
      studentEmail: req.user.email,
      studentName: req.user.name,
      studentImage: req.user.image || "",
      rating,
      feedback: trimmedFeedback,
      comment: trimmedFeedback,
      createdAt: new Date(),
    };
    const updateResult = await tuitions.updateOne(
      { _id: id, "reviews.studentEmail": { $ne: req.user.email } },
      { $push: { reviews: review }, $set: { updatedAt: new Date() } },
    );
    if (!updateResult.modifiedCount) {
      return sendError(
        res,
        409,
        "You have already submitted a review for this tuition.",
      );
    }
    const refreshed = await tuitions.findOne(
      { _id: id },
      { projection: { reviews: 1 } },
    );
    res.status(201).json({
      success: true,
      data: toPublicReview(review),
      summary: computeReviewSummary(refreshed?.reviews),
      message: "Thank you for sharing your review!",
    });
  },
);

// User profile + bookmarks --------------------------------------------------
router.get("/users/me", verifyToken, async (req, res) => {
  const user = await users.findOne({ email: req.user.email });
  res.json({ data: publicUser(user) });
});

router.patch("/users/me", verifyToken, async (req, res) => {
  const name = safeText(req.body.name, 80);
  const phone = safeText(req.body.phone, 30);
  const bio = safeText(req.body.bio, 500);
  const image = safeText(req.body.image, 500);
  if (name.length < 2)
    return sendError(
      res,
      400,
      "Your name must contain at least two characters.",
    );
  if (phone && !/^[0-9+\-\s()]{7,30}$/.test(phone))
    return sendError(res, 400, "Enter a valid phone number.");
  if (!validUrl(image))
    return sendError(res, 400, "Profile image must be a valid HTTP/HTTPS URL.");
  await users.updateOne(
    { email: req.user.email },
    { $set: { name, phone, bio, image, updatedAt: new Date() } },
  );
  if (name !== req.user.name) {
    if (req.user.role === "tutor") {
      await Promise.all([
        tuitions.updateMany(
          { tutorEmail: req.user.email },
          { $set: { tutorName: name } },
        ),
        applications.updateMany(
          { tutorEmail: req.user.email },
          { $set: { tutorName: name } },
        ),
      ]);
    } else if (req.user.role === "student") {
      await Promise.all([
        applications.updateMany(
          { studentEmail: req.user.email },
          { $set: { studentName: name } },
        ),
        tuitions.updateMany(
          { "reviews.studentEmail": req.user.email },
          {
            $set: {
              "reviews.$[rev].studentName": name,
              "reviews.$[rev].studentImage": image,
            },
          },
          { arrayFilters: [{ "rev.studentEmail": req.user.email }] },
        ),
      ]);
    }
  } else if (image !== req.user.image && req.user.role === "student") {
    await tuitions.updateMany(
      { "reviews.studentEmail": req.user.email },
      { $set: { "reviews.$[rev].studentImage": image } },
      { arrayFilters: [{ "rev.studentEmail": req.user.email }] },
    );
  }
  const user = await users.findOne({ email: req.user.email });
  res.json({
    data: publicUser(user),
    message: "Profile updated successfully.",
  });
});

router.post(
  "/users/bookmarks/:tuitionId",
  verifyToken,
  verifyStudent,
  async (req, res) => {
    const id = asObjectId(req.params.tuitionId);
    if (!id) return sendError(res, 400, "Invalid tuition ID.");
    const tuition = await tuitions.findOne({
      _id: id,
      approvalStatus: "approved",
      isActive: true,
    });
    if (!tuition) return sendError(res, 404, "Tuition not found.");
    const tuitionId = String(tuition._id);
    const user = await users.findOne({ email: req.user.email });
    if (!user) return sendError(res, 404, "Account not found.");
    const existingSaved = Array.isArray(user.savedTuitionIds)
      ? user.savedTuitionIds
      : Array.isArray(user.bookmarks)
        ? user.bookmarks
        : [];
    if (existingSaved.includes(tuitionId)) {
      return res.json({ message: "Tuition is already saved." });
    }
    if ((user.plan || "free") === "pro") {
      await users.updateOne(
        { _id: user._id },
        { $addToSet: { savedTuitionIds: tuitionId, bookmarks: tuitionId } },
      );
      return res.json({ message: "Tuition saved." });
    }
    // Atomic server-side cap (max 5 saved tuitions for free students) safe under concurrent requests.
    const result = await users.updateOne(
      {
        _id: user._id,
        savedTuitionIds: { $ne: tuitionId },
        $expr: { $lt: [{ $size: { $ifNull: ["$savedTuitionIds", []] } }, 5] },
      },
      { $addToSet: { savedTuitionIds: tuitionId, bookmarks: tuitionId } },
    );
    if (!result.modifiedCount) {
      const latest = await users.findOne(
        { _id: user._id },
        { projection: { savedTuitionIds: 1 } },
      );
      if (
        Array.isArray(latest?.savedTuitionIds) &&
        latest.savedTuitionIds.includes(tuitionId)
      ) {
        return res.json({ message: "Tuition is already saved." });
      }
      return sendError(
        res,
        403,
        "Free plan includes up to 5 saved tuitions. Upgrade to Pro for unlimited bookmarks.",
      );
    }
    res.json({ message: "Tuition saved." });
  },
);

router.delete(
  "/users/bookmarks/:tuitionId",
  verifyToken,
  verifyStudent,
  async (req, res) => {
    const id = asObjectId(req.params.tuitionId);
    if (!id) return sendError(res, 400, "Invalid tuition ID.");
    const tuitionId = String(id);
    await users.updateOne(
      { email: req.user.email },
      { $pull: { savedTuitionIds: tuitionId, bookmarks: tuitionId } },
    );
    res.json({ message: "Saved tuition removed." });
  },
);

router.get("/users/bookmarks", verifyToken, verifyStudent, async (req, res) => {
  const user = await users.findOne({ email: req.user.email });
  const ids = (user?.savedTuitionIds || user?.bookmarks || [])
    .map(asObjectId)
    .filter(Boolean);
  const docs = ids.length
    ? await tuitions
        .find({ _id: { $in: ids }, approvalStatus: "approved", isActive: true })
        .toArray()
    : [];
  const tutorEmails = [
    ...new Set(docs.map((doc) => doc.tutorEmail).filter(Boolean)),
  ];
  const tutorPlans = tutorEmails.length
    ? await users
        .find(
          { email: { $in: tutorEmails } },
          { projection: { email: 1, plan: 1 } },
        )
        .toArray()
    : [];
  const planByEmail = new Map(
    tutorPlans.map((tutor) => [tutor.email, tutor.plan || "free"]),
  );
  const safeData = docs.map((doc) => ({
    ...toPublicTuition(doc),
    tutorPlan: planByEmail.get(doc.tutorEmail) || "free",
  }));
  res.json({
    success: true,
    data: safeData,
    ids: safeData.map((item) => item.id),
  });
});

// ImgBB image upload --------------------------------------------------------
router.post(
  "/uploads/image",
  verifyToken,
  upload.single("image"),
  async (req, res) => {
    if (!process.env.IMGBB_API_KEY)
      return sendError(
        res,
        503,
        "Image upload is not configured. Add IMGBB_API_KEY to the server environment.",
      );
    if (!req.file) return sendError(res, 400, "Choose an image file first.");
    if (!allowedImageMimeTypes.has(req.file.mimetype))
      return sendError(
        res,
        400,
        "Only JPG, PNG, WEBP, or GIF images are allowed.",
      );
    try {
      const form = new FormData();
      form.append("image", req.file.buffer, {
        filename: req.file.originalname,
        contentType: req.file.mimetype,
      });
      const result = await axios.post(
        `https://api.imgbb.com/1/upload?key=${encodeURIComponent(process.env.IMGBB_API_KEY)}`,
        form,
        {
          headers: form.getHeaders(),
          maxBodyLength: Infinity,
          timeout: 30000,
        },
      );
      const uploadedUrl = result.data?.data?.url;
      if (!uploadedUrl || !validUrl(uploadedUrl)) {
        return sendError(
          res,
          502,
          "Image host returned an invalid response. Please try again.",
        );
      }
      res.json({
        success: true,
        data: {
          url: uploadedUrl,
          displayUrl: result.data.data.display_url || uploadedUrl,
          deleteUrl: result.data.data.delete_url || "",
        },
      });
    } catch (error) {
      console.error(
        "ImgBB upload failed:",
        error.response?.data || error.message,
      );
      sendError(res, 502, "Image upload failed. Please try another image.");
    }
  },
);

// Student applications ------------------------------------------------------
router.post("/applications", verifyToken, verifyStudent, async (req, res) => {
  const tuitionId = asObjectId(req.body.tuitionId);
  if (!tuitionId) return sendError(res, 400, "Invalid tuition listing.");
  const phone = safeText(req.body.phone, 30);
  const preferredSchedule = safeText(req.body.preferredSchedule, 160);
  const studentNote = safeText(req.body.studentNote, 800);
  if (phone.length < 7)
    return sendError(res, 400, "Enter a valid phone number.");
  if (preferredSchedule.length < 3)
    return sendError(res, 400, "Please share your preferred schedule.");
  const tuition = await tuitions.findOne({
    _id: tuitionId,
    approvalStatus: "approved",
    isActive: true,
  });
  if (!tuition)
    return sendError(
      res,
      404,
      "This tuition is no longer accepting applications.",
    );
  if (String(tuition.tutorEmail || "").toLowerCase() === req.user.email) {
    return sendError(res, 400, "You cannot apply to your own tuition listing.");
  }
  const duplicate = await applications.findOne({
    tuitionId: String(tuition._id),
    studentEmail: req.user.email,
  });
  if (duplicate)
    return sendError(res, 409, "You have already applied to this tuition.");
  const doc = {
    tuitionId: String(tuition._id),
    tuitionTitle: tuition.title,
    subject: tuition.subject,
    monthlyFee: tuition.monthlyFee,
    tutorName: tuition.tutorName,
    tutorEmail: tuition.tutorEmail,
    studentName: req.user.name,
    studentEmail: req.user.email,
    studentPhone: phone,
    studentPlan: req.user.plan || "free",
    priority: req.user.plan === "pro",
    preferredSchedule,
    studentNote,
    status: "pending",
    appliedAt: new Date(),
  };
  try {
    const result = await applications.insertOne(doc);
    res
      .status(201)
      .json({
        data: { ...doc, id: String(result.insertedId) },
        message: "Application submitted successfully.",
      });
  } catch (error) {
    if (error.code === 11000)
      return sendError(res, 409, "You have already applied to this tuition.");
    throw error;
  }
});

router.get("/applications/me", verifyToken, verifyStudent, async (req, res) => {
  const docs = await applications
    .find({ studentEmail: req.user.email })
    .sort({ appliedAt: -1 })
    .toArray();
  res.json({ data: docs.map(toApplication) });
});

router.delete(
  "/applications/:id",
  verifyToken,
  verifyStudent,
  async (req, res) => {
    const id = asObjectId(req.params.id);
    if (!id) return sendError(res, 400, "Invalid application ID.");
    const current = await applications.findOne({ _id: id });
    if (!current) return sendError(res, 404, "Application not found.");
    if (String(current.studentEmail || "").toLowerCase() !== req.user.email) {
      return sendError(res, 403, "You can only cancel your own applications.");
    }
    if (current.status !== "pending") {
      return sendError(res, 409, "Only pending applications can be cancelled.");
    }
    const result = await applications.deleteOne({
      _id: id,
      studentEmail: req.user.email,
      status: "pending",
    });
    if (!result.deletedCount) {
      return sendError(res, 409, "Only pending applications can be cancelled.");
    }
    res.json({ message: "Application cancelled." });
  },
);

// Tutor tuition management --------------------------------------------------
router.get("/tutor/tuitions", verifyToken, verifyTutor, async (req, res) => {
  const docs = await tuitions
    .find({ tutorEmail: req.user.email })
    .sort({ createdAt: -1 })
    .toArray();
  res.json({ data: docs.map(toTuition) });
});

router.post("/tutor/tuitions", verifyToken, verifyTutor, async (req, res) => {
  try {
    const payload = tuitionPayload(req.body);
    let reservedFreePost = false;
    const tutorDoc = await users.findOne(
      { email: req.user.email },
      { projection: { plan: 1, tuitionPostQuotaCount: 1 } },
    );

    if ((tutorDoc?.plan || "free") !== "pro") {
      const actualCount = await tuitions.countDocuments({
        tutorEmail: req.user.email,
      });
      if (actualCount >= 2) {
        throw paymentError(
          403,
          "Free tutors can have up to 2 tuition posts (including pending, approved, and rejected). Upgrade to Pro for unlimited listings.",
        );
      }
      if (
        typeof tutorDoc?.tuitionPostQuotaCount !== "number" ||
        tutorDoc.tuitionPostQuotaCount !== actualCount
      ) {
        await users.updateOne(
          { email: req.user.email },
          {
            $set: { tuitionPostQuotaCount: actualCount, updatedAt: new Date() },
          },
        );
      }
      const reserved = await users.findOneAndUpdate(
        {
          email: req.user.email,
          plan: { $ne: "pro" },
          $expr: { $lt: [{ $ifNull: ["$tuitionPostQuotaCount", 0] }, 2] },
        },
        { $inc: { tuitionPostQuotaCount: 1 }, $set: { updatedAt: new Date() } },
        { returnDocument: "after" },
      );
      if (!reserved) {
        throw paymentError(
          403,
          "Free tutors can have up to 2 tuition posts (including pending, approved, and rejected). Upgrade to Pro for unlimited listings.",
        );
      }
      reservedFreePost = true;
    }

    const now = new Date();
    const doc = {
      ...payload,
      tutorId: req.user.id,
      tutorName: req.user.name,
      tutorEmail: req.user.email,
      approvalStatus: "pending",
      isActive: true,
      reviews: [],
      createdAt: now,
      updatedAt: now,
    };
    let created;
    try {
      const result = await tuitions.insertOne(doc);
      created = { ...doc, id: String(result.insertedId) };
    } catch (error) {
      if (reservedFreePost) {
        await users.updateOne(
          {
            email: req.user.email,
            $expr: { $gt: [{ $ifNull: ["$tuitionPostQuotaCount", 0] }, 0] },
          },
          {
            $inc: { tuitionPostQuotaCount: -1 },
            $set: { updatedAt: new Date() },
          },
        );
      }
      throw error;
    }
    res
      .status(201)
      .json({ data: created, message: "Tuition submitted for admin review." });
  } catch (error) {
    sendError(
      res,
      error?.status || 400,
      error.message || "Unable to create tuition.",
    );
  }
});

router.patch(
  "/tutor/tuitions/:id",
  verifyToken,
  verifyTutor,
  async (req, res) => {
    const id = asObjectId(req.params.id);
    if (!id) return sendError(res, 400, "Invalid tuition ID.");
    const current = await tuitions.findOne({
      _id: id,
      tutorEmail: req.user.email,
    });
    if (!current) return sendError(res, 404, "Tuition not found.");
    try {
      const payload = tuitionPayload(req.body, current);
      await tuitions.updateOne(
        { _id: id },
        {
          $set: {
            ...payload,
            approvalStatus: "pending",
            updatedAt: new Date(),
          },
        },
      );
      const updated = await tuitions.findOne({ _id: id });
      res.json({
        data: toTuition(updated),
        message: "Tuition updated and sent for review.",
      });
    } catch (error) {
      sendError(res, 400, error.message || "Unable to update tuition.");
    }
  },
);

router.patch(
  "/tutor/tuitions/:id/active",
  verifyToken,
  verifyTutor,
  async (req, res) => {
    const id = asObjectId(req.params.id);
    if (!id) return sendError(res, 400, "Invalid tuition ID.");
    const nextActive = parseBooleanStrict(req.body.isActive);
    if (nextActive === null)
      return sendError(res, 400, "Send isActive as true or false.");
    const result = await tuitions.updateOne(
      { _id: id, tutorEmail: req.user.email },
      { $set: { isActive: nextActive, updatedAt: new Date() } },
    );
    if (!result.matchedCount) return sendError(res, 404, "Tuition not found.");
    res.json({ message: "Listing availability updated." });
  },
);

router.delete(
  "/tutor/tuitions/:id",
  verifyToken,
  verifyTutor,
  async (req, res) => {
    const id = asObjectId(req.params.id);
    if (!id) return sendError(res, 400, "Invalid tuition ID.");
    const current = await tuitions.findOne({
      _id: id,
      tutorEmail: req.user.email,
    });
    if (!current) return sendError(res, 404, "Tuition not found.");
    const tuitionId = String(id);
    await Promise.all([
      tuitions.deleteOne({ _id: id }),
      applications.deleteMany({ tuitionId }),
      users.updateMany(
        { $or: [{ savedTuitionIds: tuitionId }, { bookmarks: tuitionId }] },
        { $pull: { savedTuitionIds: tuitionId, bookmarks: tuitionId } },
      ),
      users.updateOne(
        {
          email: req.user.email,
          $expr: { $gt: [{ $ifNull: ["$tuitionPostQuotaCount", 0] }, 0] },
        },
        {
          $inc: { tuitionPostQuotaCount: -1 },
          $set: { updatedAt: new Date() },
        },
      ),
    ]);
    res.json({ message: "Tuition and its applications were removed." });
  },
);

router.get("/tutor/applicants", verifyToken, verifyTutor, async (req, res) => {
  const docs = await applications
    .find({ tutorEmail: req.user.email })
    .sort({ priority: -1, appliedAt: -1 })
    .toArray();
  res.json({ data: docs.map(toApplication) });
});

router.patch(
  "/tutor/applicants/:id/status",
  verifyToken,
  verifyTutor,
  async (req, res) => {
    const id = asObjectId(req.params.id);
    const status = req.body.status;
    if (!id || !["accepted", "rejected"].includes(status))
      return sendError(res, 400, "Invalid application update.");
    const current = await applications.findOne({ _id: id });
    if (!current) return sendError(res, 404, "Application not found.");
    if (String(current.tutorEmail || "").toLowerCase() !== req.user.email) {
      return sendError(
        res,
        403,
        "You can only review applications for your own tuitions.",
      );
    }
    if (current.status !== "pending") {
      return sendError(res, 409, "Only pending applications can be updated.");
    }
    const tuitionId = asObjectId(current.tuitionId);
    const ownedTuition = tuitionId
      ? await tuitions.findOne({ _id: tuitionId, tutorEmail: req.user.email })
      : null;
    if (!ownedTuition) {
      return sendError(
        res,
        403,
        "The referenced tuition does not belong to your account.",
      );
    }
    const result = await applications.updateOne(
      { _id: id, tutorEmail: req.user.email, status: "pending" },
      { $set: { status, reviewedAt: new Date() } },
    );
    if (!result.modifiedCount) {
      return sendError(res, 409, "Only pending applications can be updated.");
    }
    res.json({ message: `Application ${status}.` });
  },
);

// Admin workspace -----------------------------------------------------------
router.get("/admin/stats", verifyToken, verifyAdmin, async (_req, res) => {
  const [
    totalUsers,
    totalTutors,
    pendingTuitions,
    approvedTuitions,
    revenueAgg,
    recentUsers,
    recentPayments,
  ] = await Promise.all([
    users.countDocuments({}),
    users.countDocuments({ role: "tutor" }),
    tuitions.countDocuments({ approvalStatus: "pending" }),
    tuitions.countDocuments({ approvalStatus: "approved" }),
    payments
      .aggregate([
        { $match: { paymentStatus: "paid" } },
        { $group: { _id: null, total: { $sum: "$amount" } } },
      ])
      .toArray(),
    users.find({}).sort({ createdAt: -1 }).limit(5).toArray(),
    payments
      .find({ paymentStatus: "paid" })
      .sort({ paidAt: -1 })
      .limit(5)
      .toArray(),
  ]);
  res.json({
    data: {
      totalUsers,
      totalTutors,
      pendingTuitions,
      approvedTuitions,
      totalRevenue: revenueAgg[0]?.total || 0,
      recentUsers: recentUsers.map(publicUser),
      recentPayments,
    },
  });
});

router.get("/admin/users", verifyToken, verifyAdmin, async (req, res) => {
  const search = safeText(req.query.search, 80);
  const filter = search
    ? {
        $or: [
          { name: new RegExp(escapeRegex(search), "i") },
          { email: new RegExp(escapeRegex(search), "i") },
        ],
      }
    : {};
  const docs = await users
    .find(filter)
    .sort({ createdAt: -1 })
    .limit(200)
    .toArray();
  res.json({ data: docs.map(publicUser) });
});

router.patch(
  "/admin/users/:id/role",
  verifyToken,
  verifyAdmin,
  async (req, res) => {
    const role = req.body.role;
    if (!allowedRoles.includes(role))
      return sendError(res, 400, "Invalid user role.");
    const objectId = asObjectId(req.params.id);
    const target = await users.findOne(
      objectId
        ? { $or: [{ _id: objectId }, { id: req.params.id }] }
        : { id: req.params.id },
    );
    if (!target) return sendError(res, 404, "User not found.");
    if (
      String(target._id || target.id) === req.user.id ||
      String(target.email || "").toLowerCase() === req.user.email
    ) {
      return sendError(res, 400, "You cannot change your own role.");
    }
    if (target.role === role)
      return res.json({ message: "User already has this role." });
    if (target.role === "admin" && role !== "admin") {
      // Never let the last administrator lose access.
      const adminCount = await users.countDocuments({ role: "admin" });
      if (adminCount <= 1)
        return sendError(
          res,
          400,
          "The platform needs at least one administrator.",
        );
    }
    await users.updateOne(
      { _id: target._id },
      { $set: { role, updatedAt: new Date() } },
    );
    res.json({ message: "User role updated." });
  },
);

router.get("/admin/tuitions", verifyToken, verifyAdmin, async (req, res) => {
  const status = ["pending", "approved", "rejected"].includes(req.query.status)
    ? req.query.status
    : null;
  const filter = status ? { approvalStatus: status } : {};
  const docs = await tuitions
    .find(filter)
    .sort({ createdAt: -1 })
    .limit(250)
    .toArray();
  res.json({ data: docs.map(toTuition) });
});

router.patch(
  "/admin/tuitions/:id/review",
  verifyToken,
  verifyAdmin,
  async (req, res) => {
    const id = asObjectId(req.params.id);
    const approvalStatus = req.body.approvalStatus;
    if (!id || !["approved", "rejected"].includes(approvalStatus))
      return sendError(res, 400, "Invalid moderation decision.");
    const result = await tuitions.updateOne(
      { _id: id },
      {
        $set: {
          approvalStatus,
          reviewedAt: new Date(),
          reviewedBy: req.user.email,
          updatedAt: new Date(),
        },
      },
    );
    if (!result.matchedCount) return sendError(res, 404, "Tuition not found.");
    res.json({ message: `Tuition ${approvalStatus}.` });
  },
);

router.get("/admin/payments", verifyToken, verifyAdmin, async (req, res) => {
  const filter = {};
  const role = safeText(req.query.role, 20);
  const status = safeText(req.query.status, 20);
  const search = safeText(req.query.search, 80);
  if (["student", "tutor"].includes(role)) filter.userRole = role;
  if (status && status !== "all") filter.paymentStatus = status;
  if (search) {
    const regex = new RegExp(escapeRegex(search), "i");
    filter.$or = [
      { userName: regex },
      { userEmail: regex },
      { transactionId: regex },
      { planName: regex },
    ];
  }
  const sortParam = safeText(req.query.sort, 20);
  const sortMap = {
    oldest: { paidAt: 1 },
    amount_desc: { amount: -1, paidAt: -1 },
    amount_asc: { amount: 1, paidAt: -1 },
  };
  const docs = await payments
    .find(filter)
    .sort(sortMap[sortParam] || { paidAt: -1 })
    .limit(500)
    .toArray();
  res.json({ data: docs });
});

// Stripe subscription flow --------------------------------------------------
router.get("/payments/me", verifyToken, async (req, res) => {
  const requestedEmail = safeText(
    req.query.userEmail || req.query.email,
    160,
  ).toLowerCase();
  if (requestedEmail && requestedEmail !== req.user.email) {
    return sendError(res, 403, "You can only view your own payment history.");
  }
  const docs = await payments
    .find({ userEmail: req.user.email })
    .sort({ paidAt: -1 })
    .limit(100)
    .toArray();
  res.json({ success: true, data: docs.map(serializePayment) });
});

router.post("/payments/checkout", verifyToken, async (req, res) => {
  if (!stripe) return sendError(res, 503, "Stripe is not configured yet.");
  if (!["student", "tutor"].includes(req.user.role))
    return sendError(res, 403, "Only students and tutors can upgrade.");
  if (req.user.plan === "pro")
    return sendError(res, 409, "Your account is already on the Pro plan.");

  // Reject explicit cross-role subscription attempts (never trust client-provided role or price).
  const requestedRoleRaw = req.body?.targetRole ?? req.body?.role;
  if (
    requestedRoleRaw !== undefined &&
    requestedRoleRaw !== null &&
    requestedRoleRaw !== ""
  ) {
    const requestedRole = String(requestedRoleRaw).trim().toLowerCase();
    if (requestedRole !== req.user.role) {
      return sendError(
        res,
        403,
        `You can only subscribe to the Pro plan matching your ${req.user.role} account.`,
      );
    }
  }

  const plan = STRIPE_PLANS[req.user.role];
  const frontendUrl = getPrimaryFrontendUrl();
  if (!frontendUrl) {
    return sendError(
      res,
      503,
      "FRONTEND_URL (HTTPS in production) is not properly configured.",
    );
  }

  try {
    const metadata = {
      app: "mentorlagbe",
      userId: req.user.id,
      userEmail: req.user.email,
      userName: req.user.name,
      userRole: plan.role,
      planName: plan.planName,
      expectedAmountCents: String(plan.amountCents),
    };
    const session = await stripe.checkout.sessions.create(
      {
        mode: "subscription",
        client_reference_id: req.user.id,
        customer_email: req.user.email,
        line_items: [
          {
            price_data: {
              currency: "usd",
              unit_amount: plan.amountCents,
              recurring: { interval: "month" },
              product_data: {
                name: plan.planName,
                description: plan.description,
              },
            },
            quantity: 1,
          },
        ],
        metadata,
        subscription_data: { metadata },
        success_url: `${frontendUrl}/payment/success?session_id={CHECKOUT_SESSION_ID}`,
        cancel_url: `${frontendUrl}/payment/cancel`,
        billing_address_collection: "auto",
      },
      {
        idempotencyKey: `mentorlagbe_${req.user.id}_${plan.role}_${Math.floor(Date.now() / 60000)}`,
      },
    );
    if (!session.url) {
      return sendError(
        res,
        502,
        "Stripe did not return a checkout URL. Please try again.",
      );
    }
    res.json({ data: { url: session.url, sessionId: session.id } });
  } catch (error) {
    console.error("Stripe checkout error:", error?.message || error);
    sendError(res, 502, "Could not start secure checkout. Please try again.");
  }
});

router.post("/payments/verify", verifyToken, async (req, res) => {
  if (!stripe) return sendError(res, 503, "Stripe is not configured yet.");
  const sessionId = safeText(req.body?.sessionId, 200);
  if (!isValidStripeSessionId(sessionId)) {
    return sendError(res, 400, "Invalid or missing checkout session ID.");
  }
  try {
    const session = await stripe.checkout.sessions.retrieve(sessionId);
    const metadataEmail = String(session.metadata?.userEmail || "")
      .trim()
      .toLowerCase();
    const ownerId = String(
      session.metadata?.userId || session.client_reference_id || "",
    ).trim();

    if (!metadataEmail && !ownerId) {
      return sendError(
        res,
        403,
        "This checkout session does not belong to your account.",
      );
    }
    if (metadataEmail && metadataEmail !== req.user.email) {
      return sendError(
        res,
        403,
        "This checkout session belongs to another account.",
      );
    }
    if (ownerId && ownerId !== req.user.id) {
      return sendError(
        res,
        403,
        "This checkout session belongs to another account.",
      );
    }
    if (session.status === "expired") {
      return res
        .status(410)
        .json({
          status: "expired",
          message:
            "This checkout session has expired. No payment was completed.",
        });
    }
    if (session.status !== "complete" || session.payment_status !== "paid") {
      return res.status(202).json({
        status: "pending",
        message:
          "Your payment is still being confirmed by Stripe. This usually takes just a few seconds.",
      });
    }

    const payment = await recordPaidSession(session);
    res.json({
      status: "paid",
      data: serializePayment(payment),
      message: "Payment confirmed. Your Pro plan is now active.",
    });
  } catch (error) {
    if (error?.status && error.status >= 400 && error.status < 500) {
      return sendError(res, error.status, error.message);
    }
    if (error?.code === "resource_missing" || error?.statusCode === 404) {
      return sendError(res, 404, "Checkout session not found.");
    }
    console.error("Stripe verification error:", error?.message || error);
    sendError(
      res,
      502,
      "Payment verification could not be completed. Please retry shortly.",
    );
  }
});

export default router;
