import { createRewardRedemption, getRewardRedemption, previewRewardRedemption } from "@/lib/api";

export async function redeemCartReward(offerId, cartId, idempotencyKey) {
  try {
    const preview = await previewRewardRedemption({ offerId, cartId });
    if (!preview?.eligible) throw new Error(preview?.reason || "This cart is not eligible for that reward.");
    return await createRewardRedemption({ offerId, cartId, cartFingerprint: preview.cartFingerprint, idempotencyKey }, idempotencyKey);
  } catch (error) {
    const redeemed = idempotencyKey ? await getRewardRedemption(idempotencyKey).catch(() => null) : null;
    if (redeemed?.status === "cart_bound" && redeemed.offerId === offerId && redeemed.cartId === cartId) return { redemption: redeemed, hud: null };
    throw error;
  }
}
