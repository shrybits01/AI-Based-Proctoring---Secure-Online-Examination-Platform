import dotenv from "dotenv";
import path from "path";
import { fileURLToPath } from "url";
import User from "../models/User.js";
import connectDB from "../config/db.js";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
dotenv.config({ path: path.resolve(__dirname, "../.env") });

const isBcryptHash = (value) => (
  typeof value === "string" &&
  /^\$2[aby]\$\d{2}\$[./A-Za-z0-9]{53}$/.test(value)
);

try {
  await connectDB();
  const users = await User.find({}, { email: 1, password: 1 }).lean();
  const nonLowercaseEmails = [];
  const nonBcryptPasswords = [];
  const emailsByNormalizedValue = new Map();

  users.forEach((user) => {
    const email = typeof user.email === "string" ? user.email : "";
    if (email !== email.toLowerCase()) {
      nonLowercaseEmails.push({ userId: String(user._id) });
    }

    const normalizedEmail = email.trim().toLowerCase();
    if (normalizedEmail) {
      const matches = emailsByNormalizedValue.get(normalizedEmail) || [];
      matches.push({ userId: String(user._id) });
      emailsByNormalizedValue.set(normalizedEmail, matches);
    }

    if (!isBcryptHash(user.password)) {
      nonBcryptPasswords.push({ userId: String(user._id) });
    }
  });

  const duplicateNormalizedEmails = Array.from(emailsByNormalizedValue.values())
    .filter((matches) => matches.length > 1)
    .map((matches) => ({ users: matches }));

  console.log("Read-only user authentication audit");
  console.log(`Users checked: ${users.length}`);
  console.log(`Emails not lowercase: ${nonLowercaseEmails.length}`);
  console.log(JSON.stringify(nonLowercaseEmails, null, 2));
  console.log(`Duplicate emails after trim/lowercase normalization: ${duplicateNormalizedEmails.length}`);
  console.log(JSON.stringify(duplicateNormalizedEmails, null, 2));
  console.log(`Passwords not recognized as bcrypt hashes: ${nonBcryptPasswords.length}`);
  console.log(JSON.stringify(nonBcryptPasswords, null, 2));
} catch (error) {
  console.error("User audit failed:", error.message);
  process.exitCode = 1;
} finally {
  await User.db?.close().catch((error) => {
    console.error("Could not close the user audit database connection:", error.message);
    process.exitCode = 1;
  });
}
