import { MongoClient } from "mongodb";

const uri = process.env.MONGODB_URI;
if (!uri) throw new Error("MONGODB_URI is required");

export const mongoClient = new MongoClient(uri, {
  maxPoolSize: 20,
  serverSelectionTimeoutMS: 10000,
});
export const db = mongoClient.db(process.env.DB_NAME || "mentorlagbe");

export async function connectDB() {
  await mongoClient.connect();
  await db.command({ ping: 1 });

  // Four application collections. BetterAuth manages its own auth-support collections.
  await Promise.all([
    db.collection("tuitions").createIndex({ tutorEmail: 1, createdAt: -1 }),
    db.collection("tuitions").createIndex({ approvalStatus: 1, isActive: 1, createdAt: -1 }),
    db.collection("tuitions").createIndex({ approvalStatus: 1, isActive: 1, subject: 1, classLevel: 1, mode: 1 }),
    db.collection("tuitions").createIndex({ "reviews.studentEmail": 1 }, { sparse: true }),
    db.collection("users").createIndex({ savedTuitionIds: 1 }, { sparse: true }),
    db.collection("applications").createIndex({ tuitionId: 1, studentEmail: 1 }, { unique: true }),
    db.collection("applications").createIndex({ tutorEmail: 1, status: 1 }),
    db.collection("payments").createIndex({ stripeSessionId: 1 }, { unique: true, sparse: true }),
    db.collection("payments").createIndex({ userEmail: 1, paidAt: -1 }),
  ]);

  console.log(`MongoDB connected: ${db.databaseName}`);
  return db;
}
