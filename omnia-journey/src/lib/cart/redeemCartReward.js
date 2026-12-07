import { createRewardRedemption, previewRewardRedemption } from "@/lib/api";

export async function redeemCartReward(offerId, cartId, idempotencyKey) {
  const preview = await previewRewardRedemption({ offerId, cartId });
  if (!preview?.eligible) throw new Error(preview?.reason || "This cart is not eligible for that reward.");
  return createRewardRedemption({ offerId, cartId, cartFingerprint: preview.cartFingerprint, idempotencyKey }, idempotencyKey);
}
