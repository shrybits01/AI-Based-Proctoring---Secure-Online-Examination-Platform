// Third Eye phone access over HTTPS on the local network.
//
// Phones only allow the camera on HTTPS pages, so the QR can't point at http://<LAN-IP>:3000.
// This starts a small HTTPS reverse proxy (default :3443) in front of the CRA dev server (:3000),
// including WebSockets (PeerJS signalling, CRA hot reload). The PC keeps using http://localhost:3000;
// only the phone uses https://<LAN-IP>:3443. The certificate is self-signed (generated once, cached
// in node_modules/.cache), so the phone shows a "connection is not private" page the first time:
// Advanced → Proceed. After that the camera works.
//
// Uses `selfsigned` and `http-proxy`, which are already installed in frontend/node_modules as
// dependencies of webpack-dev-server (no new packages).
import { createRequire } from "module";
import fs from "fs";
import https from "https";
import os from "os";
import path from "path";

const lanIps = () =>
  Object.values(os.networkInterfaces() || {})
    .flat()
    .filter((iface) => iface && iface.family === "IPv4" && !iface.internal)
    .map((iface) => iface.address)
    .sort();

const loadCertificate = (root, requireFrontend) => {
  const dir = path.join(root, "node_modules", ".cache", "examora-phone-https");
  const file = path.join(dir, "cert.json");
  const ips = lanIps();
  try {
    const cached = JSON.parse(fs.readFileSync(file, "utf8"));
    const fresh = Date.now() - cached.createdAt < 300 * 24 * 3600 * 1000;
    if (fresh && ips.every((ip) => cached.ips.includes(ip))) return cached;
  } catch {
    // no cached certificate yet
  }
  const selfsigned = requireFrontend("selfsigned");
  const pems = selfsigned.generate([{ name: "commonName", value: "EXAMORA Third Eye (dev)" }], {
    days: 365,
    keySize: 2048,
    algorithm: "sha256",
    extensions: [
      { name: "basicConstraints", cA: false },
      { name: "keyUsage", digitalSignature: true, keyEncipherment: true },
      { name: "extKeyUsage", serverAuth: true },
      {
        name: "subjectAltName",
        altNames: [
          { type: 2, value: "localhost" },
          { type: 7, ip: "127.0.0.1" },
          ...ips.map((ip) => ({ type: 7, ip })),
        ],
      },
    ],
  });
  const cert = { key: pems.private, cert: pems.cert, ips, createdAt: Date.now() };
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(file, JSON.stringify(cert));
  return cert;
};

export const startPhoneHttps = ({ root, frontend, port, target = "http://localhost:3000" }) => {
  const requireFrontend = createRequire(path.join(frontend, "package.json"));
  const { key, cert } = loadCertificate(root, requireFrontend);
  const httpProxy = requireFrontend("http-proxy");
  const proxy = httpProxy.createProxyServer({ target, ws: true, xfwd: true });

  proxy.on("error", (error, req, resOrSocket) => {
    if (resOrSocket && typeof resOrSocket.writeHead === "function") {
      if (!resOrSocket.headersSent) resOrSocket.writeHead(502, { "Content-Type": "text/plain" });
      resOrSocket.end("Frontend dev server is not reachable yet. Try again in a moment.");
    } else {
      resOrSocket?.destroy?.();
    }
  });

  const server = https.createServer({ key, cert }, (req, res) => proxy.web(req, res));
  server.on("upgrade", (req, socket, head) => proxy.ws(req, socket, head));
  // A nodemon restart can start the new backend before the old one has released the port: retry.
  let retries = 5;
  server.on("error", (error) => {
    if (error.code === "EADDRINUSE" && retries > 0) {
      retries -= 1;
      setTimeout(() => server.listen(port, "0.0.0.0"), 1000);
      return;
    }
    console.warn(`[phone-https] could not listen on :${port}: ${error.message}`);
  });
  server.on("listening", () => {
    // Same preference as /api/config/ip: home/office Wi-Fi ranges before virtual adapters.
    const rank = (ip) => (ip.startsWith("192.168.") ? 0 : ip.startsWith("10.") ? 1 : 2);
    const ips = lanIps().sort((a, b) => rank(a) - rank(b));
    console.log(
      `[phone-https] Third Eye phone link: https://${ips[0] || "<this-PC-IP>"}:${port}  ` +
        "(self-signed: on the phone tap Advanced → Proceed once)"
    );
  });
  server.listen(port, "0.0.0.0");
  return server;
};
