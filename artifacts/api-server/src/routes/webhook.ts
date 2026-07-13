import { Router } from "express";
import { resolvePayment } from "../bot/store";
import { assignRole } from "../bot/discord";
import { logger } from "../lib/logger";

const webhookRouter = Router();

/**
 * POST /api/webhook/abacatepay
 * Recebe notificações de pagamento da AbacatePay e atribui cargos no Discord.
 */
webhookRouter.post("/webhook/abacatepay", async (req, res) => {
  const body = req.body as Record<string, unknown>;
  logger.info({ body }, "Webhook AbacatePay recebido");

  try {
    const event = body["event"] as string | undefined;

    // Suporta diferentes formatos de evento da AbacatePay
    if (!event?.includes("paid") && !event?.includes("PAID")) {
      res.json({ ok: true, skipped: true });
      return;
    }

    // Tenta extrair o billing ID de diferentes formatos de payload
    const data = body["data"] as Record<string, unknown> | undefined;
    const billing =
      (data?.["billing"] as Record<string, unknown> | undefined) ??
      (data?.["pixQrCode"] as Record<string, unknown> | undefined) ??
      data;

    const billingId = String(
      billing?.["id"] ?? body["id"] ?? "",
    );

    if (!billingId) {
      logger.warn({ body }, "Webhook sem billing ID");
      res.status(400).json({ ok: false, error: "billing ID ausente" });
      return;
    }

    const discordUserId = resolvePayment(billingId);
    if (!discordUserId) {
      logger.warn({ billingId }, "Billing ID não encontrado no store");
      res.json({ ok: true, note: "billing não mapeado (pode já ter sido processado)" });
      return;
    }

    await assignRole(discordUserId);
    res.json({ ok: true, discordUserId, billingId });
  } catch (err) {
    logger.error({ err }, "Erro ao processar webhook");
    res.status(500).json({ ok: false, error: "erro interno" });
  }
});

export default webhookRouter;
