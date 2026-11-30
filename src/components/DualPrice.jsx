import { money } from "../lib/pricing";

export default function DualPrice({ prices, perUnit = false, unavailable = "Updating prices…" }) {
  if (!prices) return <span>{unavailable}</span>;
  return <span className="dual-price">
    <strong>{money(prices.wire)}</strong>
    <span className="wire-label">{perUnit ? "Wire price per item" : "Wire transfer price"}</span>
    <span className="regular-price">Credit / debit card <b>{money(prices.regular)}</b></span>
    {prices.ach != null && <span className="regular-price">ACH <b>{money(prices.ach)}</b></span>}
  </span>;
}
