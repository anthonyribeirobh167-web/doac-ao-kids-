import crypto from "crypto";

const PIXEL_ID = "DC691JJC77U0A5LSTEO0";
const ACCESS_TOKEN =
  process.env.TIKTOK_ACCESS_TOKEN || "82266db80ab399d4cc56b790b5859bdbe9ffa7f4";

function sha256(value) {
  if (!value) return undefined;
  return crypto
    .createHash("sha256")
    .update(String(value).trim().toLowerCase())
    .digest("hex");
}

function extractAmount(payload) {
  const candidates = [
    payload?.amount,
    payload?.total_amount,
    payload?.value,
    payload?.price,
    payload?.transaction?.amount,
    payload?.order?.amount,
    payload?.data?.amount
  ];
  for (const val of candidates) {
    if (typeof val === "number" && !Number.isNaN(val)) {
      return val > 1000 && Number.isInteger(val) ? Number((val / 100).toFixed(2)) : val;
    }
    if (typeof val === "string" && val.trim() !== "") {
      const cleaned = Number(val.replace(",", "."));
      if (!Number.isNaN(cleaned)) return cleaned;
    }
  }
  return 0;
}

function extractCustomer(payload) {
  const customer =
    payload?.customer ||
    payload?.buyer ||
    payload?.client ||
    payload?.transaction?.customer ||
    payload?.data?.customer ||
    {};

  const email = customer.email || payload?.email || "";
  const phoneRaw = customer.phone || customer.cellphone || payload?.phone || "";
  const phoneDigits = String(phoneRaw).replace(/\D/g, "");
  const phoneFormatted = phoneDigits
    ? phoneDigits.startsWith("55")
      ? `+${phoneDigits}`
      : `+55${phoneDigits}`
    : "";

  return {
    emailHash: sha256(email),
    phoneHash: sha256(phoneFormatted),
    ip:
      payload?.ip ||
      customer?.ip ||
      undefined,
    userAgent:
      payload?.user_agent ||
      customer?.user_agent ||
      undefined
  };
}

export default async function handler(req, res) {
  if (req.method !== "POST") {
    return res.status(200).json({ ok: true, message: "Endpoint ativo. Use POST." });
  }

  try {
    const payload = typeof req.body === "string" ? JSON.parse(req.body) : req.body || {};
    const eventNameRaw = String(
      payload?.event ||
      payload?.event_name ||
      payload?.status ||
      payload?.transaction?.status ||
      ""
    ).toLowerCase();

    // Garante que só dispara Purchase para transação paga / aprovada
    const isPaid =
      eventNameRaw.includes("paga") ||
      eventNameRaw.includes("paid") ||
      eventNameRaw.includes("approved") ||
      eventNameRaw.includes("aprovad") ||
      eventNameRaw.includes("completed");

    if (eventNameRaw && !isPaid) {
      return res.status(200).json({ ok: true, ignored: true, event: eventNameRaw });
    }

    const value = extractAmount(payload);
    const currency = payload?.currency || "BRL";
    const orderId = String(
      payload?.id ||
      payload?.transaction_id ||
      payload?.order_id ||
      payload?.data?.id ||
      Date.now()
    );

    const customerData = extractCustomer(payload);
    const eventTime = Math.floor(Date.now() / 1000);

    const tiktokPayload = {
      event_source: "web",
      event_source_id: PIXEL_ID,
      data: [
        {
          event: "Purchase",
          event_time: eventTime,
          event_id: orderId,
          user: {
            ...(customerData.emailHash ? { email: customerData.emailHash } : {}),
            ...(customerData.phoneHash ? { phone: customerData.phoneHash } : {}),
            ...(customerData.ip ? { ip: customerData.ip } : {}),
            ...(customerData.userAgent ? { user_agent: customerData.userAgent } : {})
          },
          properties: {
            currency,
            value,
            content_type: "product",
            order_id: orderId
          }
        }
      ]
    };

    const response = await fetch("https://business-api.tiktok.com/open_api/v1.3/event/track/", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "Access-Token": ACCESS_TOKEN
      },
      body: JSON.stringify(tiktokPayload)
    });

    const result = await response.json();

    if (!response.ok || result.code !== 0) {
      return res.status(500).json({
        ok: false,
        tiktok_response: result
      });
    }

    return res.status(200).json({
      ok: true,
      event: "Purchase",
      order_id: orderId,
      value,
      tiktok_code: result.code
    });
  } catch (err) {
    return res.status(500).json({
      ok: false,
      error: err.message || "Erro interno"
    });
  }
}
