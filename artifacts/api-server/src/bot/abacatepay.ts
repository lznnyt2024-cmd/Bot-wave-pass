import QRCode from "qrcode";
import { logger } from "../lib/logger";

const API_BASE = "https://api.abacatepay.com/v1";

export interface BillingResult {
  billingId: string;
  pixCode: string | null;
  billingUrl: string;
  qrCodeBuffer: Buffer;
}

export async function createBilling(
  discordUserId: string,
  productName: string,
  productPrice: number,
): Promise<BillingResult> {
  const apiKey = process.env["ABACATEPAY_API_KEY"];
  if (!apiKey) throw new Error("ABACATEPAY_API_KEY não configurada");

  const body = {
    frequency: "ONE_TIME",
    methods: ["PIX"],
    products: [
      {
        externalId: `discord-${discordUserId}-${Date.now()}`,
        name: productName,
        description: productName,
        quantity: 1,
        price: Math.round(productPrice * 100), // centavos
      },
    ],
    metadata: { discordUserId },
    returnUrl: "https://discord.com",
    completionUrl: "https://discord.com",
  };

  const res = await fetch(`${API_BASE}/billing/create`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${apiKey}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(body),
  });

  const json = (await res.json()) as Record<string, unknown>;
  logger.info({ json }, "AbacatePay billing response");

  if (!res.ok) {
    throw new Error(`AbacatePay erro ${res.status}: ${JSON.stringify(json)}`);
  }

  const data = (json["data"] ?? json) as Record<string, unknown>;
  const billingId = String(data["id"] ?? "");
  const billingUrl = String(data["url"] ?? "");

  // Tenta encontrar o código Pix EMV em diferentes campos possíveis
  const pixInfo = data["pixInfo"] as Record<string, unknown> | undefined;
  const pixCode = (
    pixInfo?.["brCode"] ??
    data["brCode"] ??
    data["pixCode"] ??
    data["emv"] ??
    null
  ) as string | null;

  // Tenta encontrar imagem base64 do QR code na resposta
  const qrCodeBase64 = (
    pixInfo?.["brCodeBase64"] ??
    data["brCodeBase64"] ??
    data["qrCodeBase64"] ??
    null
  ) as string | null;

  let qrCodeBuffer: Buffer;

  if (qrCodeBase64) {
    const base64Data = qrCodeBase64.replace(/^data:image\/\w+;base64,/, "");
    qrCodeBuffer = Buffer.from(base64Data, "base64");
  } else {
    // Gera QR code do código Pix ou da URL de pagamento como fallback
    const qrSource = pixCode ?? billingUrl;
    qrCodeBuffer = await QRCode.toBuffer(qrSource, {
      type: "png",
      width: 400,
      margin: 2,
    });
  }

  return { billingId, pixCode, billingUrl, qrCodeBuffer };
}
