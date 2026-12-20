import "dotenv/config";
import { connectDB, mongoClient, db } from "../db.js";
import { auth } from "../auth.js";

const adminEmail = (process.env.SEED_ADMIN_EMAIL || "admin@mentorlagbe.local")
  .trim()
  .toLowerCase();
const adminPassword = process.env.SEED_ADMIN_PASSWORD || "Admin@12345";
const tutorEmail = (process.env.SEED_TUTOR_EMAIL || "tutor@mentorlagbe.local")
  .trim()
  .toLowerCase();
const tutorPassword = process.env.SEED_TUTOR_PASSWORD || "Tutor@12345";
const studentEmail = (
  process.env.SEED_STUDENT_EMAIL || "student@mentorlagbe.local"
)
  .trim()
  .toLowerCase();
const studentPassword = process.env.SEED_STUDENT_PASSWORD || "Student@12345";

function uniqueByEmail(items) {
  const seen = new Set();
  return items.filter((item) => {
    const key = item.email.trim().toLowerCase();
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

async function ensureUser({
  name,
  email,
  role,
  password: userPassword,
  image,
  bio,
  phone,
}) {
  const normalizedEmail = email.trim().toLowerCase();
  const existing = await db
    .collection("users")
    .findOne({ email: normalizedEmail });
  if (existing) {
    // Preserve existing user profile data, role overrides, password, and active subscriptions on re-seed.
    return { user: existing, created: false };
  }
  try {
    await auth.api.signUpEmail({
      body: {
        name,
        email: normalizedEmail,
        password: userPassword,
        role: role === "admin" ? "student" : role,
      },
    });
  } catch (error) {
    // BetterAuth may report an email conflict if a previous seed was interrupted.
    const afterFailure = await db
      .collection("users")
      .findOne({ email: normalizedEmail });
    if (afterFailure) return { user: afterFailure, created: false };
    throw error;
  }
  const createdDoc = await db
    .collection("users")
    .findOne({ email: normalizedEmail });
  const now = new Date();
  await db.collection("users").updateOne(
    { email: normalizedEmail },
    {
      $set: {
        role,
        plan: createdDoc?.plan || "free",
        savedTuitionIds: Array.isArray(createdDoc?.savedTuitionIds)
          ? createdDoc.savedTuitionIds
          : [],
        image: image || createdDoc?.image || "",
        bio: bio || createdDoc?.bio || "",
        phone: phone || createdDoc?.phone || "",
        updatedAt: now,
      },
    },
  );
  return {
    user: await db.collection("users").findOne({ email: normalizedEmail }),
    created: true,
  };
}

const tutorProfiles = uniqueByEmail([
  {
    name: "Demo Tutor",
    email: tutorEmail,
    role: "tutor",
    image: "https://images.unsplash.com/photo-1507003211169-0a1dd7228f2d?w=600",
    bio: "Experienced MentorLagbe demo tutor ready to publish and manage tuition listings.",
    phone: "+880 1712-000100",
  },
  {
    name: "Nadia Rahman",
    email: "nadia@mentorlagbe.local",
    role: "tutor",
    image: "https://images.unsplash.com/photo-1551836022-d5d88e9218df?w=600",
    bio: "Mathematics mentor with 7 years of classroom and online teaching experience.",
    phone: "+880 1712-000101",
  },
  {
    name: "Arif Hossain",
    email: "arif@mentorlagbe.local",
    role: "tutor",
    image: "https://images.unsplash.com/photo-1500648767791-00dcc994a43e?w=600",
    bio: "Physics graduate focused on concept-first HSC and university admission preparation.",
    phone: "+880 1712-000102",
  },
  {
    name: "Sadia Islam",
    email: "sadia@mentorlagbe.local",
    role: "tutor",
    image: "https://images.unsplash.com/photo-1534528741775-53994a69daeb?w=600",
    bio: "English language coach helping learners communicate with confidence.",
    phone: "+880 1712-000103",
  },
]);

const studentProfiles = uniqueByEmail([
  {
    name: "Demo Student",
    email: studentEmail,
    role: "student",
    image: "https://images.unsplash.com/photo-1494790108377-be9c29b29330?w=600",
    bio: "MentorLagbe demo student account for browsing, bookmarking, and applying to tuitions.",
    phone: "+880 1811-000200",
  },
  {
    name: "Raihan Kabir",
    email: "raihan@mentorlagbe.local",
    role: "student",
    image: "https://images.unsplash.com/photo-1506794778202-cad84cf45f1d?w=600",
    bio: "HSC science student.",
    phone: "+880 1811-000201",
  },
  {
    name: "Maliha Noor",
    email: "maliha@mentorlagbe.local",
    role: "student",
    image: "https://images.unsplash.com/photo-1544005313-94ddf0286df2?w=600",
    bio: "University admission candidate.",
    phone: "+880 1811-000202",
  },
]);

const seedTuitions = [
  {
    title: "HSC Higher Mathematics — Concept to Mastery",
    subject: "Mathematics",
    classLevel: "HSC (Class 11–12)",
    mode: "Online",
    location: "Online · Google Meet",
    monthlyFee: 4500,
    daysPerWeek: 4,
    bannerImage:
      "https://images.unsplash.com/photo-1635070041078-e363dbe005cb?w=1200",
    description:
      "Build a strong foundation in calculus, trigonometry, matrices and vectors with structured weekly lessons, practice sheets and individual feedback.",
    tutorEmail: "nadia@mentorlagbe.local",
  },
  {
    title: "Physics for HSC — Visual Learning Batch",
    subject: "Physics",
    classLevel: "HSC (Class 11–12)",
    mode: "Offline",
    location: "Dhanmondi, Dhaka",
    monthlyFee: 5000,
    daysPerWeek: 3,
    bannerImage:
      "https://images.unsplash.com/photo-1636466497217-26a8cbeaf0aa?w=1200",
    description:
      "Learn mechanics, waves, electricity and modern physics using demonstrations, exam-focused problem solving and small-group mentoring.",
    tutorEmail: "arif@mentorlagbe.local",
  },
  {
    title: "IELTS Speaking & Writing Studio",
    subject: "English",
    classLevel: "IELTS / Adult Learner",
    mode: "Online",
    location: "Online · Zoom",
    monthlyFee: 6000,
    daysPerWeek: 3,
    bannerImage:
      "https://images.unsplash.com/photo-1455390582262-044cdead277a?w=1200",
    description:
      "A practical IELTS preparation track with speaking simulations, writing feedback, vocabulary building and personalised band-score guidance.",
    tutorEmail: "sadia@mentorlagbe.local",
  },
  {
    title: "Class 9–10 General Mathematics",
    subject: "Mathematics",
    classLevel: "Class 9–10",
    mode: "Offline",
    location: "Uttara, Dhaka",
    monthlyFee: 3500,
    daysPerWeek: 4,
    bannerImage:
      "https://images.unsplash.com/photo-1509228468518-180dd4864904?w=1200",
    description:
      "A friendly, exam-focused programme for algebra, geometry, mensuration and statistics with regular quizzes and parent progress updates.",
    tutorEmail: "nadia@mentorlagbe.local",
  },
  {
    title: "Programming Fundamentals with Python",
    subject: "Programming",
    classLevel: "University / Beginner",
    mode: "Online",
    location: "Online · Google Meet",
    monthlyFee: 5500,
    daysPerWeek: 3,
    bannerImage:
      "https://images.unsplash.com/photo-1516321318423-f06f85e504b3?w=1200",
    description:
      "Start coding with Python through hands-on sessions, weekly mini projects, problem-solving practice and clear explanations of core programming ideas.",
    tutorEmail: "arif@mentorlagbe.local",
  },
  {
    title: "English Grammar & Communication",
    subject: "English",
    classLevel: "Class 6–8",
    mode: "Offline",
    location: "Mirpur 10, Dhaka",
    monthlyFee: 2800,
    daysPerWeek: 3,
    bannerImage:
      "https://images.unsplash.com/photo-1503676260728-1c00da094a0b?w=1200",
    description:
      "Strengthen grammar, reading comprehension and everyday communication through engaging exercises, guided reading and speaking practice.",
    tutorEmail: "sadia@mentorlagbe.local",
  },
  {
    title: "Chemistry — HSC Complete Preparation",
    subject: "Chemistry",
    classLevel: "HSC (Class 11–12)",
    mode: "Online",
    location: "Online · Zoom",
    monthlyFee: 4800,
    daysPerWeek: 4,
    bannerImage:
      "https://images.unsplash.com/photo-1532094349884-543bc11b234d?w=1200",
    description:
      "Master organic, inorganic and physical chemistry with chapter-wise concept sessions, equation practice and board-question analysis.",
    tutorEmail: "arif@mentorlagbe.local",
  },
  {
    title: "Biology & Human Physiology Mentorship",
    subject: "Biology",
    classLevel: "HSC (Class 11–12)",
    mode: "Offline",
    location: "Chattogram, GEC Circle",
    monthlyFee: 4200,
    daysPerWeek: 3,
    bannerImage:
      "https://images.unsplash.com/photo-1576091160399-112ba8d25d1d?w=1200",
    description:
      "Explore core biology with diagrams, memory techniques and focused preparation for HSC and medical admission examinations.",
    tutorEmail: "nadia@mentorlagbe.local",
  },
  {
    title: "University Calculus — One-to-One Coaching",
    subject: "Mathematics",
    classLevel: "University / Beginner",
    mode: "Online",
    location: "Online · Google Meet",
    monthlyFee: 7000,
    daysPerWeek: 2,
    bannerImage:
      "https://images.unsplash.com/photo-1509228468518-180dd4864904?w=1200",
    description:
      "Individual support in limits, differentiation, integration and applications, shaped around your course outline and learning pace.",
    tutorEmail: "nadia@mentorlagbe.local",
  },
  {
    title: "Admission Physics Problem Solving",
    subject: "Physics",
    classLevel: "Admission Test",
    mode: "Offline",
    location: "Agrabad, Chattogram",
    monthlyFee: 5200,
    daysPerWeek: 4,
    bannerImage:
      "https://images.unsplash.com/photo-1636466497217-26a8cbeaf0aa?w=1200",
    description:
      "Targeted preparation for engineering and university admission tests through timed problem sets, conceptual revision and mock examinations.",
    tutorEmail: "arif@mentorlagbe.local",
  },
  {
    title: "Spoken English Confidence Course",
    subject: "English",
    classLevel: "IELTS / Adult Learner",
    mode: "Online",
    location: "Online · Zoom",
    monthlyFee: 3900,
    daysPerWeek: 3,
    bannerImage:
      "https://images.unsplash.com/photo-1523240795612-9a054b0db644?w=1200",
    description:
      "Develop fluent everyday communication with guided conversation, pronunciation practice, useful vocabulary and constructive feedback.",
    tutorEmail: "sadia@mentorlagbe.local",
  },
  {
    title: "Web Development Starter Mentorship",
    subject: "Programming",
    classLevel: "University / Beginner",
    mode: "Online",
    location: "Online · Google Meet",
    monthlyFee: 6500,
    daysPerWeek: 3,
    bannerImage:
      "https://images.unsplash.com/photo-1498050108023-c5249f4df085?w=1200",
    description:
      "Learn HTML, CSS, JavaScript and React foundations by building a portfolio-ready project with mentor reviews and weekly milestones.",
    tutorEmail: "arif@mentorlagbe.local",
  },
  {
    title: "HSC ICT — Logic, C Programming & Database",
    subject: "ICT",
    classLevel: "HSC (Class 11–12)",
    mode: "Online",
    location: "Online · Google Meet",
    monthlyFee: 3800,
    daysPerWeek: 3,
    bannerImage:
      "https://images.unsplash.com/photo-1516321318423-f06f85e504b3?w=1200",
    description:
      "Complete HSC ICT guidance covering number systems, digital logic, HTML, C programming fundamentals and relational database concepts with board-exam practice.",
    tutorEmail: "nadia@mentorlagbe.local",
  },
];

try {
  await connectDB();
  const results = [];
  results.push(
    await ensureUser({
      name: "MentorLagbe Admin",
      email: adminEmail,
      role: "admin",
      password: adminPassword,
      bio: "Platform administrator.",
    }),
  );
  for (const tutor of tutorProfiles)
    results.push(await ensureUser({ ...tutor, password: tutorPassword }));
  for (const student of studentProfiles)
    results.push(await ensureUser({ ...student, password: studentPassword }));
  const createdCount = results.filter((item) => item.created).length;
  const skippedCount = results.length - createdCount;

  const userMap = new Map(
    await db
      .collection("users")
      .find({})
      .toArray()
      .then((items) => items.map((user) => [user.email, user])),
  );
  const now = new Date();
  for (const seed of seedTuitions) {
    const tutor = userMap.get(seed.tutorEmail);
    await db.collection("tuitions").updateOne(
      { title: seed.title, tutorEmail: seed.tutorEmail },
      {
        $setOnInsert: {
          ...seed,
          tutorId: String(tutor?._id || tutor?.id || ""),
          tutorName: tutor?.name || seed.tutorEmail,
          approvalStatus: "approved",
          isActive: true,
          reviews: [],
          createdAt: now,
          updatedAt: now,
        },
      },
      { upsert: true },
    );
  }
  for (const tutor of tutorProfiles) {
    const count = await db
      .collection("tuitions")
      .countDocuments({ tutorEmail: tutor.email });
    await db
      .collection("users")
      .updateOne(
        { email: tutor.email },
        { $set: { tuitionPostQuotaCount: count, updatedAt: now } },
      );
  }

  // Connected demo applications (idempotent via unique tuitionId + studentEmail index).
  const appSeeds = [
    {
      title: seedTuitions[0].title,
      studentEmail: "raihan@mentorlagbe.local",
      status: "accepted",
      daysAgo: 4,
      schedule: "Weekdays after 6:00 PM",
      note: "I would like to strengthen my calculus fundamentals before the next examination.",
    },
    {
      title: seedTuitions[4].title,
      studentEmail: "raihan@mentorlagbe.local",
      status: "pending",
      daysAgo: 1,
      schedule: "Weekends, morning batch",
      note: "New to coding and looking for a structured weekly plan to build my first project.",
    },
    {
      title: seedTuitions[2].title,
      studentEmail: "maliha@mentorlagbe.local",
      status: "pending",
      daysAgo: 2,
      schedule: "Evenings after 8:00 PM",
      note: "Targeting an IELTS band of 7.5 for a university application next year.",
    },
    {
      title: seedTuitions[5].title,
      studentEmail: "maliha@mentorlagbe.local",
      status: "rejected",
      daysAgo: 6,
      schedule: "Friday mornings",
      note: "Looking to improve grammar confidence for university coursework.",
    },
  ];
  for (const seed of appSeeds) {
    const tuition = await db
      .collection("tuitions")
      .findOne({ title: seed.title });
    const student = userMap.get(seed.studentEmail);
    if (!tuition || !student) continue;
    await db.collection("applications").updateOne(
      { tuitionId: String(tuition._id), studentEmail: student.email },
      {
        $setOnInsert: {
          tuitionId: String(tuition._id),
          tuitionTitle: tuition.title,
          subject: tuition.subject,
          monthlyFee: tuition.monthlyFee,
          tutorName: tuition.tutorName,
          tutorEmail: tuition.tutorEmail,
          studentName: student.name,
          studentEmail: student.email,
          studentPhone: student.phone || "+880 1811-000201",
          studentPlan: student.plan || "free",
          priority: student.plan === "pro",
          preferredSchedule: seed.schedule,
          studentNote: seed.note,
          status: seed.status,
          appliedAt: new Date(Date.now() - 86400000 * seed.daysAgo),
          ...(seed.status !== "pending"
            ? {
                reviewedAt: new Date(
                  Date.now() - 86400000 * Math.max(0, seed.daysAgo - 1),
                ),
              }
            : {}),
        },
      },
      { upsert: true },
    );
  }

  console.log("\nMentorLagbe seed completed.");
  console.log(
    `Accounts checked: ${results.length} (${createdCount} created, ${skippedCount} already existed and preserved).`,
  );
  console.log(`Admin:   ${adminEmail} (role: admin)`);
  console.log(`Tutor:   ${tutorEmail} (role: tutor)`);
  console.log(`Student: ${studentEmail} (role: student)`);
  console.log(
    "Ensured 13 approved and active tuition listings (including ICT) and 4 connected sample applications (no fake Stripe payments created).\n",
  );
} catch (error) {
  console.error("Seeding failed:", error);
  process.exitCode = 1;
} finally {
  await mongoClient.close();
}
