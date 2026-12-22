// Loads backend/.env. server.js must import this module FIRST.
// ES module imports are hoisted and evaluated before the importing file's own code,
// so calling dotenv.config() inside server.js ran *after* modules such as
// config/cloudinary.js had already read process.env (and got undefined).
import dotenv from "dotenv";
import path from "path";
import { fileURLToPath } from "url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
dotenv.config({ path: path.resolve(__dirname, "../.env") });
