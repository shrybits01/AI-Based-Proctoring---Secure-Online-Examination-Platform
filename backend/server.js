import "./config/env.js"; // must stay the first import: loads .env before any other module runs
import path from "path";
import { fileURLToPath } from "url";
import net from "net"; // Import the net module

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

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
import dns from "dns";
import cors from "cors";
import compression from "compression";
import { ExpressPeerServer } from "peer";
import connectDB from "./config/db.js";
import userRoutes from "./routes/userRoutes.js";
import examRoutes from "./routes/examRoutes.js";
import chatRoutes from "./routes/chatRoutes.js";
import { thirdEyeHeartbeat } from "./controllers/thirdEyeController.js";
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
// Third Eye phone heartbeat: public (the phone isn't logged in); the QR token is the credential.
app.post("/api/third-eye/heartbeat", thirdEyeHeartbeat);

// Health-check / test route
app.get("/", (req, res) => {
  res.send("Server running successfully");
});

// Third Eye phone access over HTTPS (LAN proxy :3443 + Cloudflare tunnel, scripts/phone-access.mjs).
// The root `npm run dev` starts them itself (THIRD_EYE_ACCESS=external). When the backend runs on
// its own in development (`cd backend; npm run dev`), start them here, else the QR would fall back
// to http://<LAN-IP>:3000 and the phone browser refuses the camera.
let phoneHttpsServer = null;
if (process.env.THIRD_EYE_ACCESS !== "external" && process.env.NODE_ENV !== "production") {
  try {
    const { startPhoneAccess } = await import("../scripts/phone-access.mjs");
    const root = path.resolve(__dirname, "..");
    const access = startPhoneAccess({ root, frontend: path.join(root, "frontend") });
    phoneHttpsServer = access.httpsServer;
    if (access.tunnelMetrics) process.env.THIRD_EYE_TUNNEL_METRICS = access.tunnelMetrics;
  } catch (error) {
    console.warn(`[third-eye] phone HTTPS access not started: ${error.message}`);
  }
}
const getPhoneHttpsPort = () => {
  if (phoneHttpsServer) return phoneHttpsServer.listening ? phoneHttpsServer.address().port : null;
  if (process.env.THIRD_EYE_ACCESS === "external") return Number(process.env.THIRD_EYE_HTTPS_PORT) || null;
  return null;
};

// Public HTTPS URL for the Third Eye QR (phones only allow the camera on HTTPS pages).
// PUBLIC_APP_URL (e.g. your own tunnel/domain) wins; otherwise ask the Cloudflare quick tunnel
// started by `npm run dev` (scripts/dev.mjs passes its metrics address in THIRD_EYE_TUNNEL_METRICS).
const getPublicAppUrl = async () => {
  const configured = (process.env.PUBLIC_APP_URL || "").trim().replace(/\/+$/, "");
  if (/^https:\/\//i.test(configured)) return configured;
  const metrics = process.env.THIRD_EYE_TUNNEL_METRICS;
  if (!metrics) return null;
  try {
    const response = await fetch(`http://${metrics}/quicktunnel`, { signal: AbortSignal.timeout(1500) });
    if (!response.ok) return null;
    const { hostname } = await response.json();
    if (!hostname) return null;
    // Cloudflare sometimes hands out a quick-tunnel name that never gets DNS (error 1016);
    // only offer the tunnel once its name resolves, else the QR uses the LAN HTTPS port.
    await dns.promises.resolve4(hostname);
    return `https://${hostname}`;
  } catch {
    return null; // tunnel still starting or not running: fall back to the LAN address
  }
};

// Local IP route (for QR code generation so phones can connect)
app.get("/api/config/ip", async (req, res) => {
  const publicUrl = await getPublicAppUrl();
  // LAN HTTPS proxy for the phone (scripts/phone-https.mjs, started by `npm run dev`).
  const phoneHttpsPort = getPhoneHttpsPort();
  const excludedAdapter = /vEthernet|VirtualBox|VMware|WSL|Hyper-V|Loopback|Tailscale|ZeroTier|VPN/i;
  const getAddressPriority = (address) => {
    const octets = address.split(".").map(Number);
    if (octets[0] === 192 && octets[1] === 168) return 0;
    if (octets[0] === 10) return 1;
    if (octets[0] === 172 && octets[1] >= 16 && octets[1] <= 31) return 2;
    return 3;
  };

  try {
    const interfaces = os.networkInterfaces() || {};
    const candidates = Object.entries(interfaces)
      .filter(([name]) => !excludedAdapter.test(name))
      .flatMap(([name, addresses]) => (addresses || [])
        .filter((iface) => iface && iface.family === "IPv4" && !iface.internal)
        .map((iface) => ({
          ip: iface.address,
          interface: name,
          priority: getAddressPriority(iface.address),
        })))
      .sort((a, b) => a.priority - b.priority)
      .map(({ ip, interface: interfaceName }) => ({ ip, interface: interfaceName }));

    res.json({
      ip: candidates[0]?.ip || "localhost",
      candidates,
      publicUrl,
      phoneHttpsPort,
    });
  } catch (error) {
    console.error("Could not inspect network interfaces for Third Eye:", error);
    res.json({ ip: "localhost", candidates: [], publicUrl, phoneHttpsPort });
  }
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
