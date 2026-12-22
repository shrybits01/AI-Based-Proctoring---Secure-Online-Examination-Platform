// Third Eye: how the phone reaches the exam app over HTTPS (phones only open the camera on HTTPS pages).
//
// Started by `npm run dev` (scripts/dev.mjs) or, when the backend runs on its own (`cd backend;
// npm run dev`), by backend/server.js in development. Two options, the QR prefers the first:
//  1. Cloudflare quick tunnel (if cloudflared is installed): trusted https://….trycloudflare.com URL.
//     The backend reads its name from the metrics endpoint (THIRD_EYE_TUNNEL_METRICS).
//  2. LAN HTTPS proxy https://<LAN-IP>:3443 → http://localhost:3000 (phone-https.mjs, self-signed).
// Env switches: THIRD_EYE_TUNNEL=off, THIRD_EYE_HTTPS_PORT=off|<port>, CLOUDFLARED_PATH.
import { spawn } from "child_process";
import fs from "fs";
import path from "path";
import { startPhoneHttps } from "./phone-https.mjs";

const isOff = (value) => /^(off|0|false|no)$/i.test(value || "");

const findCloudflared = () => {
  const candidates = [
    process.env.CLOUDFLARED_PATH,
    path.join(process.env["ProgramFiles(x86)"] || "C:\\Program Files (x86)", "cloudflared", "cloudflared.exe"),
    path.join(process.env.ProgramFiles || "C:\\Program Files", "cloudflared", "cloudflared.exe"),
    ...(process.env.PATH || "").split(path.delimiter).flatMap((dir) => [
      path.join(dir, "cloudflared.exe"),
      path.join(dir, "cloudflared"),
    ]),
  ].filter(Boolean);
  return candidates.find((file) => fs.existsSync(file) && fs.statSync(file).isFile());
};

const startTunnel = ({ cloudflared, root, metrics }) => {
  const tunnel = spawn(
    cloudflared,
    ["tunnel", "--no-autoupdate", "--metrics", metrics, "--url", "http://localhost:3000"],
    { cwd: root, stdio: ["ignore", "pipe", "pipe"], windowsHide: true }
  );
  let announced = false;
  const onOutput = (chunk) => {
    for (const line of chunk.toString().split(/\r?\n/)) {
      const url = line.match(/https:\/\/[a-z0-9-]+\.trycloudflare\.com/i)?.[0];
      if (url && !announced) {
        announced = true;
        console.log(`[tunnel] Third Eye HTTPS URL: ${url}  (the exam QR uses it once it resolves)`);
      } else if (/\bERR\b|error/i.test(line) && !/Cannot determine default (configuration|origin certificate)/i.test(line)) {
        console.log(`[tunnel] ${line.trim()}`);
      }
    }
  };
  tunnel.stdout.on("data", onOutput);
  tunnel.stderr.on("data", onOutput);
  tunnel.on("error", (error) => console.warn(`[tunnel] could not start cloudflared: ${error.message}`));
  tunnel.on("exit", (code) => {
    if (code) console.warn(`[tunnel] cloudflared exited (${code}); the phone QR uses the LAN HTTPS address.`);
  });
  // Ctrl+C reaches cloudflared directly (same console); nodemon restarts kill the whole process tree
  // on Windows. The exit hook covers a normal exit.
  process.on("exit", () => {
    if (tunnel.exitCode === null) tunnel.kill();
  });
  return tunnel;
};

/**
 * Starts the LAN HTTPS proxy and (if available) the Cloudflare tunnel.
 * Returns { httpsServer, phoneHttpsPort, tunnelMetrics }; each is null when not started.
 * httpsServer.listening tells whether the proxy actually got its port.
 */
export const startPhoneAccess = ({ root, frontend }) => {
  const result = { httpsServer: null, phoneHttpsPort: null, tunnelMetrics: null };

  const httpsSetting = process.env.THIRD_EYE_HTTPS_PORT || "3443";
  if (!isOff(httpsSetting)) {
    const port = Number(httpsSetting);
    try {
      result.httpsServer = startPhoneHttps({ root, frontend, port });
      result.phoneHttpsPort = port;
    } catch (error) {
      console.warn(`[phone-https] not started: ${error.message}`);
    }
  }

  const cloudflared = isOff(process.env.THIRD_EYE_TUNNEL) ? null : findCloudflared();
  if (cloudflared) {
    const metrics = process.env.THIRD_EYE_TUNNEL_METRICS || "127.0.0.1:49650";
    startTunnel({ cloudflared, root, metrics });
    result.tunnelMetrics = metrics;
  }
  return result;
};
