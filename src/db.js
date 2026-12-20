import { MongoClient } from "mongodb";

const uri = process.env.MONGODB_URI;
if (!uri) throw new Error("MONGODB_URI is required");

export const mongoClient = new MongoClient(uri, {
  maxPoolSize: process.env.NODE_ENV === "production" ? 10 : 20,
  serverSelectionTimeoutMS: 10000,
});
export const db = mongoClient.db(process.env.DB_NAME || "mentorlagbe");

let connectPromise = null;
let indexPromise = null;

export async function connectDB() {
  if (!connectPromise) {
    connectPromise = (async () => {
      await mongoClient.connect();
      await db.command({ ping: 1 });
      return db;
    })().catch((error) => {
      connectPromise = null;
      throw error;
    });
  }
  await connectPromise;

  if (!indexPromise) {
    indexPromise = Promise.all([
      db.collection("tuitions").createIndex({ tutorEmail: 1, createdAt: -1 }),
      db
        .collection("tuitions")
        .createIndex({ approvalStatus: 1, isActive: 1, createdAt: -1 }),
      db.collection("tuitions").createIndex({
        approvalStatus: 1,
        isActive: 1,
        subject: 1,
        classLevel: 1,
        mode: 1,
      }),
      db
        .collection("tuitions")
        .createIndex({ "reviews.studentEmail": 1 }, { sparse: true }),
      db
        .collection("users")
        .createIndex({ savedTuitionIds: 1 }, { sparse: true }),
      db
        .collection("applications")
        .createIndex({ tuitionId: 1, studentEmail: 1 }, { unique: true }),
      db.collection("applications").createIndex({ tutorEmail: 1, status: 1 }),
      db
        .collection("payments")
        .createIndex({ stripeSessionId: 1 }, { unique: true, sparse: true }),
      db.collection("payments").createIndex({ userEmail: 1, paidAt: -1 }),
    ]).catch((error) => {
      indexPromise = null;
      throw error;
    });
  }
  await indexPromise;

  if (!mongoClient.__mentorlagbeLogged) {
    mongoClient.__mentorlagbeLogged = true;
    console.log(`MongoDB connected: ${db.databaseName}`);
  }
  return db;
}
