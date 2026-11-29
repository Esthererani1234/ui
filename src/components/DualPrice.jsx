import { money } from "../lib/pricing";

export default function DualPrice({ prices, unavailable = "Updating prices…" }) {
  if (!prices) return <span>{unavailable}</span>;
  return <span className="dual-price">
    <strong>{money(prices.wire)}</strong>
    <span className="wire-label">Wire transfer price</span>
    <span className="regular-price">Credit / debit card <b>{money(prices.regular)}</b></span>
  </span>;
}
