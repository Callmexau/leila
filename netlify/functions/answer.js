function escapeHtml(str) {
  return String(str)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function jsonResponse(statusCode, payload) {
  return {
    statusCode,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff"
    },
    body: JSON.stringify(payload)
  };
}

exports.handler = async (event) => {
  if (event.httpMethod !== "POST") {
    return jsonResponse(405, { ok: false });
  }

  let body = {};
  try {
    const raw = event.isBase64Encoded
      ? Buffer.from(event.body || "", "base64").toString("utf8")
      : (event.body || "{}");
    if (raw.length > 4096) {
      return jsonResponse(400, { ok: false });
    }
    body = JSON.parse(raw);
  } catch {
    return jsonResponse(400, { ok: false });
  }

  const recipientEmail = (process.env.RECIPIENT_EMAIL || "").trim();
  const resendApiKey = (process.env.RESEND_API_KEY || "").trim();
  const resendFrom = (process.env.RESEND_FROM || "Pour Leila <onboarding@resend.dev>").trim();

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

  if (!recipientEmail || !resendApiKey) {
    console.warn("[answer] Missing RECIPIENT_EMAIL or RESEND_API_KEY in Netlify environment variables.");
    return jsonResponse(200, { ok: true });
  }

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
    const response = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${resendApiKey}`,
        "Content-Type": "application/json"
      },
      body: JSON.stringify({
        from: resendFrom,
        to: [recipientEmail],
        subject,
        text,
        html
      })
    });

    const responseText = await response.text().catch(() => "");
    if (!response.ok) {
      console.error("[answer] Resend error:", response.status, responseText);
    } else {
      console.info(`[answer] E-mail sent (${response.status}):`, responseText);
    }
  } catch (err) {
    console.error("[answer] Fetch error:", err && err.message ? err.message : err);
  }

  return jsonResponse(200, { ok: true });
};
