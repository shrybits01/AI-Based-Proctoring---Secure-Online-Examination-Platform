import dotenv from "dotenv";
import path from "path";
import { fileURLToPath } from "url";
import net from "net"; // Import the net module

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
dotenv.config({ path: path.resolve(__dirname, ".env") });

// Function to check for missing environment variables
const checkEnvVariables = () => {
  const requiredVars = [
    "MONGO_URL",
    "JWT_SECRET",
    "CLOUDINARY_CLOUD_NAME",
    "CLOUDINARY_API_KEY",
    "CLOUDINARY_API_SECRET",
    "EMAIL_USER",
    "EMAIL_PASS",
    "GEMINI_API_KEY",
  ];
  let missing = [];
  for (const V of requiredVars) {
    if (!process.env[V]) {
      missing.push(V);
    }
  }
  if (missing.length > 0) {
    console.warn(`\n--- ⚠️ WARNING: Missing Environment Variables ⚠️ ---`);
    console.warn(`The following environment variables are not set in your backend .env file:`);
    missing.forEach(V => console.warn(`- ${V}`));
    console.warn(`Please add them to ensure all backend features function correctly.`);
    console.warn(`--- ⚠️ -------------------------------------- ⚠️ ---\n`);
  }
};

checkEnvVariables(); // Run the check at startup

import express from "express";
import http from "http";
import os from "os";
import cors from "cors";
import compression from "compression";
import { ExpressPeerServer } from "peer";
import connectDB from "./config/db.js";
import userRoutes from "./routes/userRoutes.js";
import examRoutes from "./routes/examRoutes.js";
import chatRoutes from "./routes/chatRoutes.js";
import { notFound, errorHandler } from "./middleware/errorMiddleware.js";

// Connect to the database
connectDB();
//console.log("CHECK:", process.env.MONGO_URL);

const app = express();

// ── Middleware ────────────────────────────────────────────────────────────────
app.use(compression());
app.use(cors());
app.use(express.json());

// ── Routes ────────────────────────────────────────────────────────────────────
app.use("/api/users", userRoutes);
app.use("/api/users/exam", examRoutes);
app.use("/api/chat", chatRoutes);

// Health-check / test route
app.get("/", (req, res) => {
  res.send("Server running successfully");
});

// Local IP route (for QR code generation so phones can connect)
app.get("/api/config/ip", (req, res) => {
  const interfaces = os.networkInterfaces();
  for (const name of Object.keys(interfaces)) {
    for (const iface of interfaces[name]) {
      if (iface.family === "IPv4" && !iface.internal) {
        return res.json({ ip: iface.address });
      }
    }
  }
  res.json({ ip: "localhost" });
});

// ── Server & PeerJS Initialization ───────────────────────────────────────────
const port = process.env.PORT || 5000; // Changed default port to 5000

// Create HTTP server to share between Express and PeerJS
const server = http.createServer(app);

const peerServer = ExpressPeerServer(server, {
  debug: false,
  path: "/",
});

// Register the PeerJS middleware
app.use("/peerjs", peerServer);

// ── Global Error Handling ───────────────────────────────────────────────────
app.use(notFound);
app.use(errorHandler);

// Function to check if a port is in use
const isPortInUse = (portToCheck) => {
  return new Promise((resolve, reject) => {
    const tester = net.createServer()
      .once('error', (err) => {
        if (err.code === 'EADDRINUSE') {
          resolve(true);
        } else {
          reject(err);
        }
      })
      .once('listening', () => {
        tester.once('close', () => {
          resolve(false);
        }).close();
      })
      .listen(portToCheck);
  });
};

// Start the integrated server
(async () => {
  const targetPort = parseInt(port, 10);
  try {
    const inUse = await isPortInUse(targetPort);
    if (inUse) {
      console.error(`\n--- ❌ ERROR: Port ${targetPort} is already in use ❌ ---`);
      console.error(`Please free up port ${targetPort} to run the backend server.`);
      console.error(`You can try the following:`);
      console.error(`  1. Close any other application using port ${targetPort}.`);
      console.error(`  2. On Windows, open PowerShell as Administrator and run:`);
      console.error(`     netstat -ano | findstr :${targetPort}`);
      console.error(`     taskkill /PID <PID> /F  (Replace <PID> with the process ID from netstat)`);
      console.error(`--- ❌ ------------------------------------------ ❌ ---\n`);
      process.exit(1); // Exit with an error code
    } else {
      server.listen(targetPort, () => {
        console.log(`\n--- ✅ Integrated Server running on http://localhost:${targetPort} ✅ ---`);
        console.log(`Backend API available at http://localhost:${targetPort}/api`);
        console.log(`PeerJS server available at http://localhost:${targetPort}/peerjs`);
        console.log(`--- ✅ -------------------------------------------------------- ✅ ---\n`);
      });
    }
  } catch (err) {
    console.error(`Failed to check port ${targetPort}:`, err.message);
    process.exit(1);
  }
})();

// Robust timeouts
server.keepAliveTimeout = 65000;
server.headersTimeout  = 66000;
// trigger restart
