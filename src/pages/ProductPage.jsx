import DualPrice from "../components/DualPrice";
import ProductReviews from '../components/ProductReviews';
import { useCallback, useEffect, useState } from "react";
import { Link, useParams } from "react-router-dom";
import {
  Check,
  CheckCircle2,
  Minus,
  Plus,
  ShieldCheck,
  ShoppingCart,
  Truck,
} from "lucide-react";
import {
  fetchActiveProducts,
  findCachedProduct,
} from "../lib/catalogCache";
import { money, productPrice } from "../lib/pricing";
import { useCart } from "../state/CartContext";
import MarketTicker from "../components/MarketTicker";
import ProductGallery from "../components/ProductGallery";
import { trackEvent } from "../lib/analytics";

export default function ProductPage() {
  const { slug } = useParams();
  const { add, items, lastAdded } = useCart();
  const [product, setProduct] = useState(() => findCachedProduct(slug));
  const [loadError, setLoadError] = useState(false);
  const [loadAttempt, setLoadAttempt] = useState(0);
  const [spot, setSpot] = useState(null);
  const [quantity, setQuantity] = useState("1");
  const receivePrices = useCallback((next) => setSpot(next), []);

  useEffect(() => {
    const cached = findCachedProduct(slug);
    setProduct(cached);
    setLoadError(false);
    setQuantity("1");
    let mounted = true;
    fetchActiveProducts()
      .then((products) => {
        if (mounted)
          setProduct(
            products.find((item) => item.slug === slug) || false,
          );
      })
      .catch(() => {
        if (mounted) setLoadError(true);
      });
    return () => {
      mounted = false;
    };
  }, [slug, loadAttempt]);

  useEffect(() => {
    if (!product?.id) return;
    trackEvent("product_view", {
      productId: product.id,
      path: `/product/${product.slug}`,
      metadata: { slug: product.slug },
    });
  }, [product?.id, product?.slug]);

  if (loadError && !product)
    return (
      <div className="empty-state standalone" role="alert">
        <h1>Product details temporarily unavailable</h1>
        <p>We couldn’t load this product. Please try again.</p>
        <button type="button" className="button button-dark" onClick={() => setLoadAttempt((attempt) => attempt + 1)}>Try again</button>
        <Link className="button button-outline" to="/shop">Back to shop</Link>
      </div>
    );
  if (product === false)
    return (
      <div className="empty-state standalone">
        <h1>Product not found</h1>
        <Link className="button button-dark" to="/shop">
          Back to shop
        </Link>
      </div>
    );
  if (!product)
    return <div className="page-loader">Loading bullion details…</div>;
  const price = productPrice(product, spot);
  const gallery = [
    ...new Set(
      [product.image_url, ...(product.image_urls || [])].filter(Boolean),
    ),
  ];
  const features = Array.isArray(product.features)
    ? product.features.filter(Boolean).slice(0, 12)
    : [];
  const inventoryCount = Math.max(0, Number(product.inventory_count) || 0);
  const cartQuantity =
    items.find((item) => item.product.id === product.id)?.quantity || 0;
  const remainingInventory = Math.max(0, inventoryCount - cartQuantity);
  const isAtLimit = inventoryCount > 0 && remainingInventory < 1;
  const wasJustAdded = lastAdded?.productId === product.id;
  const parsedQuantity = Number(quantity);
  const quantityIsWholeNumber = Number.isInteger(parsedQuantity);
  const quantityIsValid =
    quantity !== "" &&
    quantityIsWholeNumber &&
    parsedQuantity >= 1 &&
    parsedQuantity <= remainingInventory;
  const quantityError =
    inventoryCount > 0 &&
    remainingInventory > 0 &&
    quantity !== "" &&
    quantityIsWholeNumber &&
    parsedQuantity > remainingInventory
      ? cartQuantity > 0
        ? `${cartQuantity} already in your cart. Only ${inventoryCount} available total.`
        : `Only ${inventoryCount} available.`
      : quantity !== "" && (!quantityIsWholeNumber || parsedQuantity < 1)
        ? "Enter a quantity of at least 1."
        : "";

  const changeQuantity = (value) => {
    if (value === "" || /^\d+$/.test(value)) setQuantity(value);
  };

  return (
    <>
      <div className="page-only-ticker">
        <MarketTicker onPrices={receivePrices} />
      </div>
      <section className="section product-detail-section">
        <div className="container">
          {loadError && <div className="form-message error" role="alert"><p>Product details could not be refreshed. Showing the last loaded details.</p><button type="button" className="button button-outline" onClick={() => setLoadAttempt((attempt) => attempt + 1)}>Try again</button></div>}
          <div className="breadcrumbs">
            <Link to="/shop">Shop</Link>
            <span>/</span>
            <Link to={`/shop?metal=${product.metal}`}>{product.metal}</Link>
            <span>/</span>
            <b>{product.name}</b>
          </div>
          <div className="product-detail-grid">
            <ProductGallery product={product} images={gallery} />
            <div className="detail-copy">
              <span className="product-kicker">
                {product.metal} • {product.category} • SKU {product.sku}
              </span>
              <h1>{product.name}</h1>
              <p className="detail-lead">{product.description}</p>
              <div className="live-price-box">
                <DualPrice prices={spot?.prices?.[product.id]} unavailable={product.price_mode === "quote" ? "Request quote" : "Updating prices…"} />
                <small>
                  Price refreshes with the {product.metal} market. Final total
                  is recalculated at checkout.
                </small>
              </div>
              <div className="inventory-line">
                <b
                  className={
                    product.inventory_count > 0 ? "stock in" : "stock out"
                  }
                >
                  {product.inventory_count > 0
                    ? "In stock"
                    : "Out of stock"}
                </b>
              </div>
              <div className="buy-row">
                <div className="quantity">
                  <button
                    type="button"
                    aria-label="Decrease quantity"
                    disabled={parsedQuantity <= 1}
                    onClick={() =>
                      setQuantity(String(Math.max(1, parsedQuantity - 1)))
                    }
                  >
                    <Minus size={16} />
                  </button>
                  <input
                    type="number"
                    min="1"
                    step="1"
                    inputMode="numeric"
                    aria-label={`${product.name} quantity`}
                    aria-invalid={Boolean(quantityError)}
                    aria-describedby={quantityError ? "quantity-error" : undefined}
                    value={quantity}
                    onChange={(event) => changeQuantity(event.target.value)}
                    onBlur={() => {
                      if (quantity === "") setQuantity("1");
                    }}
                  />
                  <button
                    type="button"
                    aria-label="Increase quantity"
                    disabled={parsedQuantity >= remainingInventory}
                    onClick={() =>
                      setQuantity(
                        String(Math.min(remainingInventory, parsedQuantity + 1)),
                      )
                    }
                  >
                    <Plus size={16} />
                  </button>
                </div>
                <button
                  className={`button button-gold grow${wasJustAdded ? " added" : ""}`}
                  disabled={
                    !product.inventory_count ||
                    price == null ||
                    !quantityIsValid ||
                    isAtLimit
                  }
                  onClick={() => add(product, parsedQuantity)}
                >
                  {wasJustAdded ? (
                    <><Check size={18} /> Added to cart</>
                  ) : isAtLimit ? (
                    <><Check size={18} /> Maximum in cart</>
                  ) : (
                    <><ShoppingCart size={18} /> Add to cart</>
                  )}
                </button>
              </div>
              {isAtLimit && inventoryCount > 0 && !wasJustAdded && (
                <p className="quantity-note">All available units are already in your cart.</p>
              )}
              {quantityError && (
                <p className="quantity-error" id="quantity-error" role="alert">
                  {quantityError}
                </p>
              )}
              <div className="detail-assurances">
                <span>
                  <ShieldCheck /> Authenticity guaranteed
                </span>
                <span>
                  <Truck /> Insured, signature-required shipping
                </span>
              </div>
            </div>
          </div>
          <ProductReviews productId={product.id}/>
          <div className="product-information-grid">
            {features.length > 0 && (
              <section className="product-highlights">
                <span className="eyebrow dark">PRODUCT DETAILS</span>
                <h2>Highlights</h2>
                <ul>
                  {features.map((feature) => (
                    <li key={feature}>
                      <CheckCircle2 /> <span>{feature}</span>
                    </li>
                  ))}
                </ul>
              </section>
            )}
            <section className="product-specs">
              <span className="eyebrow dark">AT A GLANCE</span>
              <h2>Product specifications</h2>
              <dl>
                <div>
                  <dt>Metal</dt>
                  <dd>{product.metal}</dd>
                </div>
                <div>
                  <dt>Pure metal weight</dt>
                  <dd>{product.metal_weight_oz} troy oz</dd>
                </div>
                {product.mint_or_refiner && <div><dt>Mint or refiner</dt><dd>{product.mint_or_refiner}</dd></div>}
                {product.fineness != null && <div><dt>Purity</dt><dd>{String(Number(product.fineness)).replace(/^0\./, ".")} fine</dd></div>}
                {product.metal === "gold" && product.gold_karat != null && <div><dt>Gold karat</dt><dd>{product.gold_karat}K</dd></div>}
                {product.gross_weight_g != null && <div><dt>Total weight (unpackaged)</dt><dd>{Number(product.gross_weight_g).toLocaleString("en-US", { maximumFractionDigits: 6 })} g</dd></div>}
                <div>
                  <dt>Type</dt>
                  <dd>{product.category}</dd>
                </div>
                <div>
                  <dt>SKU</dt>
                  <dd>{product.sku}</dd>
                </div>
              </dl>
            </section>
          </div>
        </div>
      </section>
    </>
  );
}
