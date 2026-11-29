import {useState} from 'react';
import {Link} from 'react-router-dom';
import {useCart} from '../state/CartContext';
import {useCartEstimate} from '../lib/useCartEstimate';
import PaymentPriceSummary from '../components/PaymentPriceSummary';
import DualPrice from '../components/DualPrice';

export default function PricingPreview(){
  const {items}=useCart();
  const [method,setMethod]=useState('wire');
  const [pickup,setPickup]=useState(false);
  const response=useCartEstimate(items,pickup);
  return <section className="section"><div className="container narrow">
    <h1>Checkout preview</h1><p>Review both payment totals. Orders and payments are disabled in this preview.</p>
    {!items.length ? <Link className="button button-gold" to="/shop">Choose a product</Link> :
    <div className="cart-layout"><div className="cart-items">{items.map(({product,quantity})=><article className="cart-item" key={product.id}>
      <div><h3>{product.name}</h3><small>Quantity {quantity}</small></div><DualPrice prices={response?.prices?.[product.id]}/></article>)}</div>
      <aside className="order-summary"><h2>Order summary</h2>
      <label>Payment method<select value={method} onChange={e=>setMethod(e.target.value)}><option value="wire">Wire transfer</option><option value="card">Credit / debit card</option><option value="ach">ACH</option></select></label>
      <label><input type="checkbox" checked={pickup} onChange={e=>setPickup(e.target.checked)}/> Office pickup</label>
      <PaymentPriceSummary method={method} quote={response && {...response.estimate,pickup}}/></aside></div>}
  </div></section>;
}
