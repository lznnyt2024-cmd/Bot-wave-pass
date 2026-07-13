/**
 * In-memory store que mapeia billing ID → { discordUserId, roleId }.
 * Suficiente para cobranças Pix de curta duração.
 */
interface PaymentEntry {
  discordUserId: string;
  roleId: string;
}

const pendingPayments = new Map<string, PaymentEntry>();

export function registerPayment(
  billingId: string,
  discordUserId: string,
  roleId: string,
): void {
  pendingPayments.set(billingId, { discordUserId, roleId });
}

export function resolvePayment(billingId: string): PaymentEntry | undefined {
  const entry = pendingPayments.get(billingId);
  if (entry) pendingPayments.delete(billingId);
  return entry;
}
