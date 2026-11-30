import { money } from "../lib/pricing";

const methodNames = { wire: "Wire transfer", ach: "ACH", card: "Card", crypto: "Crypto" };

export default function PaymentPriceSummary({ quote, method = "wire" }) {
  const merchandise = quote?.merchandise?.[method];
  const total = quote?.[`${method}_total`];
  if (merchandise == null || total == null) return <p role="status">Updating payment prices…</p>;

  return <div className="checkout-totals">
    <div><span>Merchandise{quote.promo_code && ` · ${quote.promo_code} applied`}</span><b>{money(merchandise)}</b></div>
    <div><span>{quote.pickup ? "Office pickup" : "Insured shipping"}</span><b>{quote.shipping ? money(quote.shipping) : "Free"}</b></div>
    <div className="checkout-total"><span>{methodNames[method]} total</span><strong>{money(total)}</strong></div>
  </div>;
}
