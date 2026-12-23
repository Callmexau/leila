const http = require("http");
const tls = require("tls");
const fs = require("fs");
const path = require("path");

/* -------------------------------------------
 * Chargement minimal du fichier .env (zéro dépendance)
 * Les vraies variables d'environnement ont toujours priorité.
 * ----------------------------------------- */
function loadEnvFile(filePath) {
  if (!fs.existsSync(filePath)) return;
  const content = fs.readFileSync(filePath, "utf8");
  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#")) continue;
    const sepIndex = line.indexOf("=");
    if (sepIndex === -1) continue;
    const key = line.slice(0, sepIndex).trim();
    let value = line.slice(sepIndex + 1).trim();
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }
    if (process.env[key] === undefined) {
      process.env[key] = value;
    }
  }
}

loadEnvFile(path.join(__dirname, ".env"));

const PORT = Number(process.env.PORT || 8000);
const HOST = process.env.HOST || "0.0.0.0";
const RECIPIENT_EMAIL = (process.env.RECIPIENT_EMAIL || "").trim();
const SMTP_HOST = (process.env.SMTP_HOST || "smtp.gmail.com").trim();
const SMTP_PORT = Number(process.env.SMTP_PORT || 465);
const SMTP_USER = (process.env.SMTP_USER || "").trim();
const SMTP_PASS = (process.env.SMTP_PASS || "").replace(/\s+/g, "");
const RESEND_API_KEY = (process.env.RESEND_API_KEY || "").trim();
const RESEND_FROM = (process.env.RESEND_FROM || "Pour Leila <onboarding@resend.dev>").trim();

/* -------------------------------------------
 * Liste blanche stricte des fichiers publics
 * (bloque tout accès à .env, server.js, package.json, .git...)
 * ----------------------------------------- */
const PUBLIC_FILES = new Map([
  ["/", { file: "index.html", type: "text/html; charset=utf-8" }],
  ["/index.html", { file: "index.html", type: "text/html; charset=utf-8" }],
  ["/style.css", { file: "style.css", type: "text/css; charset=utf-8" }],
  ["/script.js", { file: "script.js", type: "text/javascript; charset=utf-8" }],
  ["/videos/1.mp4", { file: "WhatsApp Video 2026-12-25 at 14.46.29.mp4", type: "video/mp4", stream: true }],
  ["/videos/2.mp4", { file: "WhatsApp Video 2026-12-25 at 14.46.31.mp4", type: "video/mp4", stream: true }],
  ["/videos/3.mp4", { file: "WhatsApp Video 2026-12-25 at 14.46.33.mp4", type: "video/mp4", stream: true }],
  ["/videos/4.mp4", { file: "WhatsApp Video 2026-12-25 at 14.46.37.mp4", type: "video/mp4", stream: true }]
]);

const MAX_BODY_BYTES = 4096;
const RATE_WINDOW_MS = 60_000;
const RATE_MAX_REQUESTS = 6;
const rateBuckets = new Map();

function isRateLimited(ip) {
  const now = Date.now();
  const entry = rateBuckets.get(ip);
  if (!entry || now > entry.resetAt) {
    rateBuckets.set(ip, { count: 1, resetAt: now + RATE_WINDOW_MS });
    return false;
  }
  entry.count += 1;
  return entry.count > RATE_MAX_REQUESTS;
}

setInterval(() => {
  const now = Date.now();
  for (const [ip, entry] of rateBuckets.entries()) {
    if (now > entry.resetAt) rateBuckets.delete(ip);
  }
}, RATE_WINDOW_MS).unref();

function escapeHtml(str) {
  return String(str)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function sanitizeHeader(str) {
  return String(str).replace(/[\r\n]+/g, " ").trim();
}

function wrapBase64(str) {
  const encoded = Buffer.from(str, "utf8").toString("base64");
  return encoded.replace(/.{1,76}/g, "$&\r\n").trimEnd();
}

function encodeMimeHeader(str) {
  return `=?UTF-8?B?${Buffer.from(sanitizeHeader(str), "utf8").toString("base64")}?=`;
}

function isSmtpConfigured() {
  return Boolean(RECIPIENT_EMAIL && SMTP_HOST && SMTP_PORT && SMTP_USER && SMTP_PASS);
}

function isResendConfigured() {
  return Boolean(RECIPIENT_EMAIL && RESEND_API_KEY);
}

/* -------------------------------------------
 * Client SMTPS natif (TLS port 465, zéro dépendance)
 * Compatible Gmail avec mot de passe d'application.
 * ----------------------------------------- */
function sendViaSmtpTls({ from, to, subject, text, html }) {
  return new Promise((resolve, reject) => {
    const socket = tls.connect({
      host: SMTP_HOST,
      port: SMTP_PORT,
      servername: SMTP_HOST,
      timeout: 15_000
    });

    let buffer = "";
    let currentResolve = null;
    let currentReject = null;
    let finished = false;

    function done(err, result) {
      if (finished) return;
      finished = true;
      try {
        socket.end();
        socket.destroy();
      } catch {
        // ignore
      }
      if (err) reject(err);
      else resolve(result);
    }

    function readResponse() {
      return new Promise((res, rej) => {
        currentResolve = res;
        currentReject = rej;
        processBuffer();
      });
    }

    function processBuffer() {
      if (!currentResolve) return;
      const lines = buffer.split(/\r?\n/);
      // Attend au moins une ligne complète (terminée par \r\n ou \n)
      if (lines.length < 2) return;

      for (let i = 0; i < lines.length - 1; i++) {
        const line = lines[i];
        // Dernière ligne d'une réponse SMTP : 3 chiffres suivis d'un espace
        if (/^\d{3} /.test(line)) {
          const fullReply = lines.slice(0, i + 1).join("\n");
          const code = Number(line.slice(0, 3));
          buffer = lines.slice(i + 1).join("\n");
          const res = currentResolve;
          currentResolve = null;
          currentReject = null;
          res({ code, reply: fullReply });
          return;
        }
      }
    }

    async function sendCommand(command, expectedCodes) {
      socket.write(`${command}\r\n`);
      const { code, reply } = await readResponse();
      if (!expectedCodes.includes(code)) {
        throw new Error(`SMTP ${code}: ${reply}`);
      }
      return { code, reply };
    }

    socket.on("data", (chunk) => {
      buffer += chunk.toString("utf8");
      processBuffer();
    });

    socket.on("timeout", () => {
      const err = new Error("SMTP timeout");
      if (currentReject) currentReject(err);
      done(err);
    });

    socket.on("error", (err) => {
      if (currentReject) currentReject(err);
      done(err);
    });

    (async () => {
      try {
        const greeting = await readResponse();
        if (greeting.code !== 220) {
          throw new Error(`SMTP greeting ${greeting.code}: ${greeting.reply}`);
        }

        await sendCommand("EHLO localhost", [250]);
        await sendCommand("AUTH LOGIN", [334]);
        await sendCommand(Buffer.from(SMTP_USER, "utf8").toString("base64"), [334]);
        await sendCommand(Buffer.from(SMTP_PASS, "utf8").toString("base64"), [235]);
        await sendCommand(`MAIL FROM:<${sanitizeHeader(from)}>`, [250]);
        await sendCommand(`RCPT TO:<${sanitizeHeader(to)}>`, [250, 251]);
        await sendCommand("DATA", [354]);

        const boundary = `leila_${Date.now().toString(16)}_${Math.random().toString(16).slice(2)}`;
        const message = [
          `From: ${encodeMimeHeader("Pour Leïla")} <${sanitizeHeader(from)}>`,
          `To: <${sanitizeHeader(to)}>`,
          `Subject: ${encodeMimeHeader(subject)}`,
          `Date: ${new Date().toUTCString()}`,
          "MIME-Version: 1.0",
          `Content-Type: multipart/alternative; boundary="${boundary}"`,
          "",
          `--${boundary}`,
          "Content-Type: text/plain; charset=utf-8",
          "Content-Transfer-Encoding: base64",
          "",
          wrapBase64(text),
          "",
          `--${boundary}`,
          "Content-Type: text/html; charset=utf-8",
          "Content-Transfer-Encoding: base64",
          "",
          wrapBase64(html),
          "",
          `--${boundary}--`,
          "."
        ].join("\r\n");

        socket.write(`${message}\r\n`);
        const dataResult = await readResponse();
        if (dataResult.code !== 250) {
          throw new Error(`SMTP DATA ${dataResult.code}: ${dataResult.reply}`);
        }

        await sendCommand("QUIT", [221]).catch(() => null);
        done(null, true);
      } catch (err) {
        done(err);
      }
    })();
  });
}

/* -------------------------------------------
 * Envoi optionnel via API HTTPS Resend (Node 18+ fetch)
 * ----------------------------------------- */
async function sendViaResend({ to, subject, text, html }) {
  const response = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${RESEND_API_KEY}`,
      "Content-Type": "application/json"
    },
    body: JSON.stringify({
      from: RESEND_FROM,
      to: [to],
      subject,
      text,
      html
    })
  });

  if (!response.ok) {
    const errText = await response.text().catch(() => "");
    throw new Error(`Resend ${response.status}: ${errText}`);
  }
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    let raw = "";
    let size = 0;

    req.on("data", (chunk) => {
      size += chunk.length;
      if (size > MAX_BODY_BYTES) {
        reject(new Error("Payload too large"));
        req.destroy();
        return;
      }
      raw += chunk.toString("utf8");
    });

    req.on("end", () => {
      if (!raw) {
        resolve({});
        return;
      }
      try {
        resolve(JSON.parse(raw));
      } catch {
        reject(new Error("Invalid JSON"));
      }
    });

    req.on("error", reject);
  });
}

function sendJson(res, status, payload) {
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff"
  });
  res.end(JSON.stringify(payload));
}

function getClientIp(req) {
  const forwarded = req.headers["x-forwarded-for"];
  if (typeof forwarded === "string" && forwarded.trim()) {
    return forwarded.split(",")[0].trim();
  }
  return req.socket.remoteAddress || "unknown";
}

function isSameOriginAllowed(req) {
  const origin = req.headers.origin;
  if (!origin) return true;
  const host = req.headers.host;
  if (!host) return false;
  try {
    return new URL(origin).host === host;
  } catch {
    return false;
  }
}

async function handleAnswer(req, res) {
  if (!isSameOriginAllowed(req)) {
    sendJson(res, 403, { ok: false });
    return;
  }

  if (isRateLimited(getClientIp(req))) {
    sendJson(res, 429, { ok: false });
    return;
  }

  let body;
  try {
    body = await readJsonBody(req);
  } catch {
    sendJson(res, 400, { ok: false });
    return;
  }

  const choice = typeof body.choice === "string" && body.choice.trim()
    ? body.choice.trim().slice(0, 120)
    : "Oui, j’en meurs d’envie";

  const dodgeCountRaw = Number(body.dodgeCount);
  const dodgeCount = Number.isFinite(dodgeCountRaw)
    ? Math.max(0, Math.min(9999, Math.floor(dodgeCountRaw)))
    : 0;

  const device = typeof body.device === "string" && body.device.trim()
    ? body.device.trim().slice(0, 60)
    : "Inconnu";

  const dateStr = new Intl.DateTimeFormat("fr-FR", {
    dateStyle: "full",
    timeStyle: "medium",
    timeZone: process.env.TZ || "Europe/Paris"
  }).format(new Date());

  // Réponse immédiate pour Leïla (zéro latence, zéro trace d'e-mail côté client)
  sendJson(res, 200, { ok: true });

  const subject = `Réponse de Leïla : ${choice}`;
  const text = [
    "Leïla a appuyé sur le bouton !",
    "",
    `Réponse : ${choice}`,
    `Tentatives sur Non : ${dodgeCount}`,
    `Date et heure : ${dateStr}`,
    `Appareil : ${device}`
  ].join("\n");

  const html = `
    <div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif; color: #3b1d2a; max-width: 520px; margin: 0 auto; padding: 24px; background: #fff7f9; border-radius: 18px; border: 1px solid #f7d1dc;">
      <h2 style="margin: 0 0 14px; color: #e83f6f;">Leïla a appuyé sur le bouton !</h2>
      <table style="width: 100%; border-collapse: collapse; background: #ffffff; border-radius: 12px; overflow: hidden;">
        <tr>
          <td style="padding: 12px 14px; font-weight: 600; border-bottom: 1px solid #f5e1e7; width: 42%;">Réponse</td>
          <td style="padding: 12px 14px; border-bottom: 1px solid #f5e1e7;">${escapeHtml(choice)}</td>
        </tr>
        <tr>
          <td style="padding: 12px 14px; font-weight: 600; border-bottom: 1px solid #f5e1e7;">Tentatives sur Non</td>
          <td style="padding: 12px 14px; border-bottom: 1px solid #f5e1e7;">${escapeHtml(dodgeCount)}</td>
        </tr>
        <tr>
          <td style="padding: 12px 14px; font-weight: 600; border-bottom: 1px solid #f5e1e7;">Date et heure</td>
          <td style="padding: 12px 14px; border-bottom: 1px solid #f5e1e7;">${escapeHtml(dateStr)}</td>
        </tr>
        <tr>
          <td style="padding: 12px 14px; font-weight: 600;">Appareil</td>
          <td style="padding: 12px 14px;">${escapeHtml(device)}</td>
        </tr>
      </table>
    </div>
  `;

  try {
    if (isResendConfigured()) {
      await sendViaResend({ to: RECIPIENT_EMAIL, subject, text, html });
      console.info(`[server] E-mail envoyé via Resend (${dateStr}).`);
    } else if (isSmtpConfigured()) {
      await sendViaSmtpTls({ from: SMTP_USER, to: RECIPIENT_EMAIL, subject, text, html });
      console.info(`[server] E-mail envoyé via SMTP (${dateStr}).`);
    } else {
      console.warn("[server] Envoi e-mail non configuré : renseigne SMTP_PASS (ou RESEND_API_KEY) dans .env.");
      console.info(`[server] Réponse enregistrée dans le terminal -> "${choice}" | Tentatives Non: ${dodgeCount} | Appareil: ${device} | ${dateStr}`);
    }
  } catch (err) {
    console.error("[server] Erreur d'envoi :", err && err.message ? err.message : err);
  }
}

function serveVideoStream(req, res, entry) {
  const fullPath = path.join(__dirname, entry.file);
  fs.stat(fullPath, (err, stats) => {
    if (err || !stats.isFile()) {
      res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
      res.end("Not found");
      return;
    }

    const totalSize = stats.size;
    const rangeHeader = req.headers.range;
    const commonHeaders = {
      "Content-Type": entry.type,
      "Accept-Ranges": "bytes",
      "Cache-Control": "private, max-age=3600",
      "X-Content-Type-Options": "nosniff",
      "Referrer-Policy": "no-referrer"
    };

    if (rangeHeader) {
      const match = /^bytes=(\d*)-(\d*)$/.exec(rangeHeader.trim());
      if (!match) {
        res.writeHead(416, { "Content-Range": `bytes */${totalSize}` });
        res.end();
        return;
      }

      const start = match[1] ? Number(match[1]) : 0;
      const end = match[2] ? Math.min(Number(match[2]), totalSize - 1) : totalSize - 1;

      if (!Number.isFinite(start) || !Number.isFinite(end) || start > end || start >= totalSize) {
        res.writeHead(416, { "Content-Range": `bytes */${totalSize}` });
        res.end();
        return;
      }

      res.writeHead(206, {
        ...commonHeaders,
        "Content-Range": `bytes ${start}-${end}/${totalSize}`,
        "Content-Length": end - start + 1
      });

      if (req.method === "HEAD") {
        res.end();
        return;
      }

      const stream = fs.createReadStream(fullPath, { start, end });
      stream.on("error", () => res.destroy());
      res.on("close", () => stream.destroy());
      stream.pipe(res);
      return;
    }

    res.writeHead(200, {
      ...commonHeaders,
      "Content-Length": totalSize
    });

    if (req.method === "HEAD") {
      res.end();
      return;
    }

    const stream = fs.createReadStream(fullPath);
    stream.on("error", () => res.destroy());
    res.on("close", () => stream.destroy());
    stream.pipe(res);
  });
}

function servePublicFile(req, res, entry) {
  if (entry.stream) {
    serveVideoStream(req, res, entry);
    return;
  }

  const fullPath = path.join(__dirname, entry.file);
  fs.readFile(fullPath, (err, data) => {
    if (err) {
      res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
      res.end("Not found");
      return;
    }
    res.writeHead(200, {
      "Content-Type": entry.type,
      "X-Content-Type-Options": "nosniff",
      "Referrer-Policy": "no-referrer"
    });
    res.end(data);
  });
}

const server = http.createServer((req, res) => {
  const urlPath = (req.url || "/").split("?")[0];

  if (req.method === "POST" && urlPath === "/api/answer") {
    handleAnswer(req, res);
    return;
  }

  if (req.method === "GET" || req.method === "HEAD") {
    const publicEntry = PUBLIC_FILES.get(urlPath);
    if (publicEntry) {
      servePublicFile(req, res, publicEntry);
      return;
    }
  }

  res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
  res.end("Not found");
});

server.listen(PORT, HOST, () => {
  console.log(`Server running at http://localhost:${PORT}`);
  if (isResendConfigured()) {
    console.log("[server] Mode Resend actif.");
  } else if (isSmtpConfigured()) {
    console.log("[server] Mode SMTP TLS actif.");
  } else {
    console.log("[server] En attente de SMTP_PASS (ou RESEND_API_KEY) dans .env.");
  }
});
