import { useEffect, useRef, useState } from "react";
import { Check, Gift, Tag } from "lucide-react";
import { Link } from "react-router-dom";
import JourneySessionGuide from "@/components/JourneySessionGuide";
import { productFor } from "../../../../shared/merchandising.mjs";
import { claimRewardGift, getShowroomCommerceCatalog } from "@/lib/api";
import { checkoutReviewKey, checkoutSuggestions, savedCheckoutProducts } from "@/lib/cart/checkoutLounge.mjs";
import { redeemCartReward } from "@/lib/cart/redeemCartReward";
import { useStore } from "@/lib/useStore";
import { refreshRewardsState } from "@/state/rewardsStore";
import "./checkout-lounge.css";

const browseState = { commerceOrigin: { path: "/cart", label: "Back to Checkout Lounge" } };

function productPath(handle, size) {
  const params = new URLSearchParams({ product: handle });
  if (size) params.set("size", size);
  return "/shop?" + params;
}

function money(value) {
  if (!value?.currencyCode || !Number.isFinite(Number(value.amount))) return "";
  return new Intl.NumberFormat("en-US", { style: "currency", currency: value.currencyCode }).format(Number(value.amount));
}

function Thumbnail({ src }) {
  return <img className="checkout-lounge__thumbnail" src={src || "/no-image.svg"} alt=""
    onError={(event) => { if (!event.currentTarget.src.endsWith("/no-image.svg")) event.currentTarget.src = "/no-image.svg"; }} />;
}

function productPhoto(product) {
  return product?.images?.[0]?.url || product?.featuredImage?.url || product?.imageUrl;
}

function ProductCard({ product, reason, size }) {
  return (
    <article className="checkout-lounge__product">
      <Thumbnail src={productPhoto(product)} />
      <div>
        <h3>{product.title}</h3>
        {reason && <p>{reason}</p>}
        <Link className="checkout-lounge__link" to={productPath(product.handle, size)} state={browseState}>
          {size ? "Choose options" : "View product"}
        </Link>
      </div>
    </article>
  );
}

export default function CheckoutLounge({
  journey, shopperId, cartId, items, rewards, busy, checkoutLoading, onCheckout, onQuantity,
  onRemove, onRetry, onFinancing, notice, error,
}) {
  const pricing = useStore((state) => state.cartPricing);
  const applyDiscount = useStore((state) => state.applyCheckoutDiscount);
  const syncCart = useStore((state) => state.syncCartFromShopify);
  const [catalog, setCatalog] = useState(null);
  const [catalogRetry, setCatalogRetry] = useState(0);
  const [catalogError, setCatalogError] = useState(false);
  const [discountCode, setDiscountCode] = useState("");
  const [message, setMessage] = useState(null);
  const [working, setWorking] = useState("");
  const [reviewedSavings, setReviewedSavings] = useState("");
  const [reviewedTotal, setReviewedTotal] = useState("");
  const [savingsOpen, setSavingsOpen] = useState(false);
  const [editId, setEditId] = useState("");
  const action = useRef(false);
  const redemptionKeys = useRef(new Map());

  useEffect(() => {
    let active = true;
    setCatalogError(false);
    getShowroomCommerceCatalog().then((result) => {
      if (!Array.isArray(result?.products)) throw new Error();
      if (active) setCatalog(result.products);
    }).catch(() => { if (active) setCatalogError(true); });
    return () => { active = false; };
  }, [catalogRetry]);

  const products = catalog || [];
  const saved = savedCheckoutProducts(journey);
  const suggestions = checkoutSuggestions(journey, products, items);
  const reviewKey = checkoutReviewKey(cartId, items, pricing);
  const offers = rewards.offers.filter((offer) => offer.unlocked && offer.status === "unlocked" && offer.offerType !== "completion_gift");
  const rewardsLoading = Boolean(shopperId) && ["idle", "loading"].includes(rewards.status);
  const savingsReviewed = reviewedSavings === reviewKey;
  const totalReviewed = savingsReviewed && reviewedTotal === reviewKey;
  const canReviewSavings = Boolean(items.length && cartId && pricing && !discountCode.trim() && !rewardsLoading);
  const canCheckout = Boolean(items.length && totalReviewed && !busy && !working && !error);
  const unavailable = busy || Boolean(working);
  const subtotal = money(pricing?.subtotal);
  const total = money(pricing?.total);

  async function applySavings(kind, offer) {
    if (action.current || unavailable || !shopperId || (kind !== "gift" && (!items.length || !cartId))) return;
    if (kind === "code" && !discountCode.trim()) return;
    action.current = true;
    setWorking(kind);
    setMessage(null);
    setReviewedSavings("");
    setReviewedTotal("");
    try {
      if (kind === "code") {
        const result = await applyDiscount(discountCode.trim());
        if (!result?.discountApplied) {
          setMessage({ error: true, text: result?.discountConflict
            ? "That code can’t be combined with your current savings."
            : "This code doesn’t apply to your cart. Check the code or remove it to continue." });
          return;
        }
        setDiscountCode("");
      } else if (kind === "reward") {
        const attempt = cartId + ":" + offer.id;
        if (!redemptionKeys.current.has(attempt)) redemptionKeys.current.set(attempt, crypto.randomUUID());
        const result = await redeemCartReward(offer.id, cartId, redemptionKeys.current.get(attempt));
        const code = result?.redemption?.discountCode;
        await Promise.all([syncCart({ sourcePage: "checkout-reward", force: true }), refreshRewardsState({ force: true })]);
        const applied = useStore.getState().cartPricing?.codes || [];
        if (!code || !applied.includes(code)) throw new Error("We couldn’t confirm that reward on your cart. Refresh and check your savings.");
      } else {
        const gift = await claimRewardGift();
        if (!["claimed", "fulfilled"].includes(gift?.status)) throw new Error("We couldn’t confirm the gift claim. Try again.");
        await refreshRewardsState({ force: true });
      }
      setMessage({ text: kind === "code" ? "Discount applied." : kind === "reward" ? "Reward applied." : "Sleep mask claimed." });
    } catch (error) {
      setMessage({ error: true, text: error?.message || "Couldn’t apply the savings. Try again." });
    } finally {
      setWorking("");
      action.current = false;
    }
  }

  return (
    <div className="checkout-lounge" data-checkout-lounge>
      <header className="checkout-lounge__header">
        <div><img src="/mysnoozepod-logo.png" alt="MySnoozePod" /><h1>Checkout Lounge</h1></div>
        <Link className="checkout-lounge__button" to="/shop" state={browseState}>Browse all products</Link>
      </header>
      <div className="checkout-lounge__grid">
        <div className="checkout-lounge__products">
        <section className="checkout-lounge__panel" aria-labelledby="checkout-saved">
          <h2 id="checkout-saved">Saved Products</h2>
          {saved.length ? saved.map((handle) => (
            <ProductCard key={handle} product={products.find((entry) => entry.handle === handle) || productFor(handle)} />
          )) : <p>{shopperId ? "Products you save during your visit show up here." : "Connect your Snooze Session to see your saved products."}</p>}
        </section>
        <section className="checkout-lounge__panel" id="checkout-cart" aria-labelledby="checkout-cart-title">
          <h2 id="checkout-cart-title">In Cart</h2>
          <JourneySessionGuide surface="cart" hasCartItems={items.length > 0} />
          {items.length ? items.map((item) => {
            const id = item.lineId || item.id;
            const editing = editId === id;
            const lineTotal = money({ amount: item.unitPrice * item.quantity, currencyCode: pricing?.subtotal?.currencyCode });
            return (
              <article className="checkout-lounge__line" key={id} data-cart-line={id}>
                <Thumbnail src={item.imageUrl || productPhoto(products.find((entry) => entry.handle === item.handle))} />
                <div>
                  <h3>{item.productTitle || item.title}</h3>
                  <p>{[item.configurationLabel || item.variantTitle, "Qty " + item.quantity].filter(Boolean).join(" · ")}</p>
                  <div className="checkout-lounge__line-actions">
                    {lineTotal && <strong>{lineTotal}</strong>}
                    <button type="button" className="checkout-lounge__link" aria-expanded={editing}
                      onClick={() => setEditId(editing ? "" : id)}>{editing ? "Done" : "Edit"}</button>
                  </div>
                  {editing && <div className="checkout-lounge__actions">
                    <button type="button" className="checkout-lounge__button" aria-label={"Decrease " + item.title + " quantity"}
                      disabled={unavailable || item.quantity <= 1} onClick={() => onQuantity(id, item.quantity - 1)}>−</button>
                    <button type="button" className="checkout-lounge__button" aria-label={"Increase " + item.title + " quantity"}
                      disabled={unavailable} onClick={() => onQuantity(id, item.quantity + 1)}>+</button>
                    <button type="button" className="checkout-lounge__link" disabled={unavailable} onClick={() => onRemove(id)}>Remove</button>
                    {shopperId && item.handle && item.lineId && item.merchandiseId && (
                      <Link className="checkout-lounge__link" to={productPath(item.handle)} state={{
                        ...browseState, editCartLine: { lineId: item.lineId, merchandiseId: item.merchandiseId },
                      }}>Change options</Link>
                    )}
                  </div>}
                </div>
              </article>
            );
          }) : <p>{busy ? "Checking your cart…" : "Your cart is empty. Add a product when you’re ready."}</p>}
        </section>
        <section className="checkout-lounge__panel checkout-lounge__suggestions" aria-labelledby="checkout-suggestions">
          <h2 id="checkout-suggestions">You may also need…</h2>
          {suggestions.length > 0 ? (
            <div className="checkout-lounge__suggestion-grid">
              {suggestions.map(({ product, size, reason }) => <ProductCard key={product.handle + (size || "")} product={product} size={size} reason={reason} />)}
            </div>
          ) : catalogError ? (
            <p role="status">Product suggestions couldn’t load.{" "}
              <button type="button" className="checkout-lounge__link" onClick={() => setCatalogRetry((value) => value + 1)}>Try again</button>
            </p>
          ) : !catalog ? (
            <p role="status">Checking product options…</p>
          ) : !shopperId ? (
            <p>Connect your Snooze Session to see suggestions based on your visit.</p>
          ) : items.length === 0 && !saved.length ? (
            <p>Suggestions appear here when Snoozer finds a match for your sleep profile or cart.</p>
          ) : (
            <p>No additional products match your visit right now.</p>
          )}
        </section>
        </div>
        <section className="checkout-lounge__panel checkout-lounge__purchase" aria-labelledby="checkout-checklist-title">
          <h2 id="checkout-checklist-title">Complete your purchase</h2>
          <div className="checkout-lounge__total" aria-live="polite">
            <span>Cart total</span>
            <strong>{total || "—"}</strong>
          </div>
          {subtotal && total !== subtotal && <p className="checkout-lounge__subtotal">Subtotal before savings <strong>{subtotal}</strong></p>}
          <ol className="checkout-lounge__checklist" aria-label="Purchase checklist">
            <li data-complete={Boolean(items.length)}>
              <div><h3>Review products</h3><p>Check the options and quantities in your cart.</p></div>
              {items.length > 0 && <Check aria-label="Cart has items" size={18} />}
            </li>
            <li data-complete={savingsReviewed}>
              <div>
                <h3>Apply rewards &amp; discounts</h3>
                {!shopperId && <p>Connect your Snooze Session to use rewards or a code.</p>}
                <button type="button" className="checkout-lounge__link" aria-expanded={savingsOpen} aria-controls="checkout-savings-options"
                  onClick={() => setSavingsOpen(!savingsOpen)} disabled={unavailable}>
                  {savingsOpen ? "Hide savings options" : savingsReviewed ? "Review savings again" : "Review savings"}
                </button>
                <div id="checkout-savings-options" className="checkout-lounge__savings" hidden={!savingsOpen}>
                {rewardsLoading && <p role="status">Checking your rewards…</p>}
                {rewards.summary?.availableSleepPoints > 0 && <p>{rewards.summary.availableSleepPoints} Sleep Points</p>}
                {shopperId && !rewardsLoading && (rewards.status === "error" || rewards.error) && (
                  <button type="button" className="checkout-lounge__link" disabled={unavailable}
                    onClick={() => void refreshRewardsState({ force: true })}>Retry rewards check</button>
                )}
                {shopperId && !rewardsLoading && rewards.status === "ready" && !rewards.error && !offers.length && <p>No unlocked cart rewards.</p>}
                {offers.some((offer) => offer.cartRedemptionAvailable === false) && <p>Some unlocked rewards can’t be applied to the cart right now. A sleep specialist can help.</p>}
                {offers.filter((offer) => offer.cartRedemptionAvailable !== false).map((offer) => (
                  <button key={offer.id} type="button" disabled={unavailable || !items.length}
                    className="checkout-lounge__button" onClick={() => void applySavings("reward", offer)}>
                    <Gift size={17} aria-hidden="true" /> {working === "reward" ? "Checking reward…" : "Apply " + offer.label}
                  </button>
                ))}
                {rewards.gift?.status === "unlocked" && (
                  <button type="button" className="checkout-lounge__button" disabled={unavailable}
                    onClick={() => void applySavings("gift")}><Gift size={17} aria-hidden="true" /> Claim sleep mask</button>
                )}
                {shopperId && <form className="checkout-lounge__code" onSubmit={(event) => { event.preventDefault(); void applySavings("code"); }}>
                  <label htmlFor="checkout-discount">Discount code</label>
                  <input id="checkout-discount" placeholder="Enter code" value={discountCode} maxLength={100}
                    disabled={unavailable || !items.length} onChange={(event) => { setDiscountCode(event.target.value); setReviewedSavings(""); setReviewedTotal(""); }} />
                  <button type="submit" className="checkout-lounge__button" disabled={unavailable || !items.length || !discountCode.trim()}>
                    <Tag size={16} aria-hidden="true" /> Apply
                  </button>
                  {discountCode && <button className="checkout-lounge__link" type="button" disabled={unavailable}
                    onClick={() => { setDiscountCode(""); setMessage(null); }}>Clear code</button>}
                </form>}
                {message && <p role={message.error ? "alert" : "status"}>{message.text}</p>}
                {items.length > 0 && !savingsReviewed && (
                  <button type="button" className="checkout-lounge__link" disabled={!canReviewSavings || unavailable}
                    onClick={() => { setReviewedSavings(reviewKey); setSavingsOpen(false); }}>Done with rewards &amp; discounts</button>
                )}
                </div>
                {pricing?.codes?.length > 0 && <p>Applied to cart · {pricing.codes.length} {pricing.codes.length === 1 ? "code" : "codes"}</p>}
              </div>
              {savingsReviewed && <Check aria-label="Savings reviewed" size={18} />}
            </li>
            <li data-complete={totalReviewed}>
              <div>
                <h3>Review total</h3>
                <p>Shipping and tax are finalized in the payment step.</p>
                <div className="checkout-lounge__actions">
                  {onFinancing && <Link to="/financing" className="checkout-lounge__link">View financing options</Link>}
                  {!totalReviewed && <button type="button" className="checkout-lounge__link" disabled={!savingsReviewed || !total || unavailable}
                    onClick={() => setReviewedTotal(reviewKey)}>Confirm total</button>}
                </div>
              </div>
              {totalReviewed && <Check aria-label="Total confirmed" size={18} />}
            </li>
            <li>
              <button type="button" className="checkout-lounge__button checkout-lounge__button--primary" disabled={!canCheckout}
                onClick={() => onCheckout(reviewKey)}>{checkoutLoading ? "Opening payment…" : "Continue to Payment"}</button>
            </li>
          </ol>
          {error && <p role="alert">{error} <button type="button" className="checkout-lounge__link" disabled={unavailable} onClick={onRetry}>Refresh cart</button></p>}
          {notice && <p role="status">{notice}</p>}
        </section>
      </div>
    </div>
  );
}
