import {money} from "../lib/pricing";

export default function PaymentPriceSummary({quote,method="wire"}) {
  if(!quote) return <p role="status">Updating payment prices…</p>;
  const wire=method==="wire",card=method==="card";
  const other=method==="ach"?quote.ach_total:quote.crypto_total;
  const total=wire?quote.wire_total:card?quote.card_total:other;
  return <div className="checkout-totals">
    <div><span>Regular merchandise{quote.promo_code ? " after promo · "+quote.promo_code : ""}</span><b>{money(quote.subtotal)}</b></div>
    {wire && quote.wire_discount>0 && <div><span>Wire transfer discount</span><b>−{money(quote.wire_discount)}</b></div>}
    {!wire && !card && Number(quote.subtotal)>Number(quote.basis_subtotal) && <div><span>Bank / alternative payment discount</span><b>−{money(quote.alternative_discount)}</b></div>}
    {method==="ach" && <div><span>ACH fee (2%)</span><b>{money(quote.ach_fee)}</b></div>}
    <div><span>{quote.pickup?"Office pickup":"Insured shipping"}</span><b>{quote.shipping?money(quote.shipping):"Free"}</b></div>
    <div><span>Wire transfer total</span><b>{money(quote.wire_total)}</b></div>
    <div><span>Credit / debit card total</span><b>{money(quote.card_total)}</b></div>
    <div className="checkout-total"><span>Total</span><strong>{money(total)}</strong></div>
  </div>;
}
