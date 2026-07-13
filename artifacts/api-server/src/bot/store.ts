/**
 * In-memory store that maps AbacatePay billing IDs to Discord user IDs.
 * Cleared on restart — sufficient for short-lived Pix charges.
 */
const pendingPayments = new Map<string, string>();

export function registerPayment(billingId: string, discordUserId: string): void {
  pendingPayments.set(billingId, discordUserId);
}

export function resolvePayment(billingId: string): string | undefined {
  const userId = pendingPayments.get(billingId);
  if (userId) pendingPayments.delete(billingId);
  return userId;
}
