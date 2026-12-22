// `npm run dev`: starts the backend (nodemon, :5000) and the frontend (CRA, :3000) together.
//
// Both processes are started with the current `node` executable and the packages' JS entry points,
// so this works even when Windows command shims are missing (e.g. `npm.cmd`, `cross-env.cmd`),
// which made the old `concurrently "npm run server" "npm run client"` fail with
// "'npm' is not recognized". Uses the existing `concurrently` dev dependency (no new packages).
import concurrently from "concurrently";
import fs from "fs";
import { startPhoneAccess } from "./phone-access.mjs";
import path from "path";
import { fileURLToPath } from "url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const frontend = path.join(root, "frontend");
const q = (p) => `"${p}"`;
const node = q(process.execPath);

const nodemonJs = path.join(root, "node_modules", "nodemon", "bin", "nodemon.js");
const reactScriptsJs = path.join(frontend, "node_modules", "react-scripts", "bin", "react-scripts.js");

const missing = [
  [nodemonJs, "npm install            (in the project root)"],
  [reactScriptsJs, "npm install            (in frontend/)"],
].filter(([file]) => !fs.existsSync(file));
if (missing.length) {
  console.error("Missing dependencies. Run:");
  missing.forEach(([, fix]) => console.error(`  ${fix}`));
  process.exit(1);
}

// Third Eye: phones only open the camera on HTTPS pages. Start the Cloudflare quick tunnel (if
// cloudflared is installed) and the LAN HTTPS proxy here, so backend restarts (nodemon) don't
// restart them; see phone-access.mjs. THIRD_EYE_ACCESS=external tells the backend not to start its own.
const { phoneHttpsPort, tunnelMetrics } = startPhoneAccess({ root, frontend });

const serverEnv = {
  THIRD_EYE_ACCESS: "external",
  ...(tunnelMetrics ? { THIRD_EYE_TUNNEL_METRICS: tunnelMetrics } : {}),
  THIRD_EYE_HTTPS_PORT: phoneHttpsPort ? String(phoneHttpsPort) : "off",
};

const { result } = concurrently(
  [
    {
      name: "server",
      prefixColor: "blue",
      cwd: root,
      env: serverEnv,
      // Watch only the backend: frontend edits no longer restart the API server.
      command: `${node} ${q(nodemonJs)} --watch backend backend/server.js`,
    },
    {
      name: "client",
      prefixColor: "green",
      cwd: frontend,
      // Same as frontend's `npm start` (cross-env HOST=0.0.0.0 react-scripts start).
      env: { HOST: process.env.HOST || "0.0.0.0" },
      command: `${node} ${q(reactScriptsJs)} start`,
    },
  ],
  { killOthers: ["failure"], restartTries: 0 }
);

result.then(
  () => process.exit(0),
  () => process.exit(1)
);
