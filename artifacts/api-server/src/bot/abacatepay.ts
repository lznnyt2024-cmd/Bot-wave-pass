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
): Promise<BillingResult> {
  const apiKey = process.env["ABACATEPAY_API_KEY"];
  const productName = process.env["PRODUCT_NAME"] ?? "Produto";
  const productPrice = Number(process.env["PRODUCT_PRICE"] ?? "0");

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
        price: Math.round(productPrice * 100), // em centavos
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
    throw new Error(
      `AbacatePay erro ${res.status}: ${JSON.stringify(json)}`,
    );
  }

  const data = (json["data"] ?? json) as Record<string, unknown>;

  const billingId = String(data["id"] ?? "");
  const billingUrl = String(data["url"] ?? "");

  // Tenta obter o código Pix (EMV) em diferentes campos possíveis da API
  const pixCode =
    (
      (data["pixInfo"] as Record<string, unknown> | undefined)?.[
        "brCode"
      ] ??
      data["brCode"] ??
      data["pixCode"] ??
      data["emv"] ??
      null
    ) as string | null;

  // Tenta obter imagem do QR code embutida na resposta
  const qrCodeBase64 =
    (
      (data["pixInfo"] as Record<string, unknown> | undefined)?.[
        "brCodeBase64"
      ] ??
      data["brCodeBase64"] ??
      data["qrCodeBase64"] ??
      null
    ) as string | null;

  let qrCodeBuffer: Buffer;

  if (qrCodeBase64) {
    // Remove prefixo data:image/png;base64, se presente
    const base64Data = qrCodeBase64.replace(/^data:image\/\w+;base64,/, "");
    qrCodeBuffer = Buffer.from(base64Data, "base64");
  } else {
    // Gera QR code a partir do código Pix ou da URL de pagamento
    const qrSource = pixCode ?? billingUrl;
    qrCodeBuffer = await QRCode.toBuffer(qrSource, {
      type: "png",
      width: 400,
      margin: 2,
    });
  }

  return { billingId, pixCode, billingUrl, qrCodeBuffer };
}
