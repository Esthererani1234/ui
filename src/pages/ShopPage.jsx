import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { ChevronDown, SlidersHorizontal } from "lucide-react";
import {
  fetchActiveProducts,
  readCachedProducts,
} from "../lib/catalogCache";
import { productPrice } from "../lib/pricing";
import {
  productSearchScore,
  suggestSearchCorrection,
  understandSearchQuery,
} from "../lib/productSearch";
import MarketTicker from "../components/MarketTicker";
import ProductCard from "../components/ProductCard";

const PAGE_SIZE = 24;

export default function ShopPage() {
  const [params, setParams] = useSearchParams();
  const cachedProducts = readCachedProducts();
  const [products, setProducts] = useState(cachedProducts || []);
  const [loading, setLoading] = useState(!cachedProducts);
  const [loadError, setLoadError] = useState(false);
  const [loadAttempt, setLoadAttempt] = useState(0);
  const [spot, setSpot] = useState(null);
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [visibleCount, setVisibleCount] = useState(PAGE_SIZE);
  const receivePrices = useCallback((next) => setSpot(next), []);
  const metal = params.get("metal") || "all";
  const category = params.get("category") || "all";
  const query = params.get("q") || "";
  const featured = params.get("featured") === "true";
  const sort = params.get("sort") || "recommended";
  const searchIntent = useMemo(() => understandSearchQuery(query), [query]);

  useEffect(() => {
    let mounted = true;
    setLoading(true);
    setLoadError(false);
    fetchActiveProducts()
      .then((data) => {
        if (!mounted) return;
        setProducts(data);
        setLoading(false);
      })
      .catch(() => {
        if (mounted) { setLoadError(true); setLoading(false); }
      });
    return () => {
      mounted = false;
    };
  }, [loadAttempt]);

  useEffect(() => {
    setVisibleCount(PAGE_SIZE);
  }, [metal, category, query, featured, sort]);

  const filtered = useMemo(() => {
    const hasQuery = Boolean(query.trim());
    const matches = [];
    for (const product of products) {
      if (metal !== "all" && product.metal !== metal) continue;
      if (category !== "all" && product.category !== category) continue;
      if (featured && !product.is_featured) continue;
      if (searchIntent.inStock && Number(product.inventory_count || 0) <= 0)
        continue;
      const livePrice = productPrice(product, spot);
      if (
        searchIntent.maximumPrice !== null &&
        livePrice !== null &&
        livePrice > searchIntent.maximumPrice
      ) continue;
      if (
        searchIntent.minimumPrice !== null &&
        livePrice !== null &&
        livePrice < searchIntent.minimumPrice
      ) continue;
      const relevance = hasQuery ? productSearchScore(product, query) : 0;
      if (hasQuery && relevance === null) continue;
      matches.push({
        product,
        relevance:
          relevance +
          (searchIntent.featured && product.is_featured ? 220 : 0),
      });
    }

    matches.sort((left, right) => {
      const a = left.product;
      const b = right.product;
      const effectiveSort =
        sort === "recommended" ? searchIntent.sort || sort : sort;
      if (effectiveSort === "price-low")
        return (productPrice(a, spot) ?? Infinity) -
          (productPrice(b, spot) ?? Infinity);
      if (effectiveSort === "price-high")
        return (productPrice(b, spot) ?? -Infinity) -
          (productPrice(a, spot) ?? -Infinity);
      if (effectiveSort === "name") return a.name.localeCompare(b.name);
      if (searchIntent.newest) {
        const dateDifference =
          new Date(b.created_at || 0).getTime() -
          new Date(a.created_at || 0).getTime();
        if (dateDifference) return dateDifference;
      }
      return (
        right.relevance - left.relevance ||
        Number(b.is_featured) - Number(a.is_featured) ||
        Number(a.sort_order) - Number(b.sort_order)
      );
    });
    return matches.map(({ product }) => product);
  }, [products, metal, category, query, featured, sort, spot, searchIntent]);

  const searchCorrection = useMemo(
    () => (query.trim() ? suggestSearchCorrection(products, query) : null),
    [products, query],
  );

  const setFilter = (key, value) => {
    const next = new URLSearchParams(params);
    if (value === "all" || !value || value === "recommended") next.delete(key);
    else next.set(key, value);
    setParams(next);
  };

  const hasFilters =
    metal !== "all" || category !== "all" || featured || Boolean(query);
  const grid = useRef(null);
  const nextIndex = useRef(null);
  useEffect(() => {
    if (nextIndex.current === null) return;
    grid.current?.children[nextIndex.current]?.querySelector("a")?.focus();
    nextIndex.current = null;
  }, [visibleCount]);
  const visibleProducts = filtered.slice(0, visibleCount);

  return (
    <>
      <div className="page-only-ticker">
        <MarketTicker onPrices={receivePrices} />
      </div>
      <section className="shop-hero">
        <div className="container">
          <span className="eyebrow">LIVE-PRICED BULLION</span>
          <h1>Shop precious metals</h1>
          <p>
            Investment-grade products with current inventory and live market
            pricing.
          </p>
        </div>
      </section>
      <section className="section shop-section">
        <div className="container">
          <div className="mobile-shop-controls">
            <button
              type="button"
              onClick={() => setFiltersOpen((open) => !open)}
              aria-controls="catalog-filters" aria-expanded={filtersOpen}
            >
              <SlidersHorizontal /> Filters
              {hasFilters && <b>Active</b>}
              <ChevronDown className={filtersOpen ? "open" : ""} />
            </button>
          </div>
          <div className="shop-layout">
            <aside id="catalog-filters" aria-label="Filter products" className={`filters${filtersOpen ? " open" : ""}`}>
              <h3>
                <SlidersHorizontal size={18} /> Filters
              </h3>
              <label>
                Metal
                <select
                  value={metal}
                  onChange={(event) => setFilter("metal", event.target.value)}
                >
                  <option value="all">All metals</option>
                  <option value="gold">Gold</option>
                  <option value="silver">Silver</option>
                  <option value="platinum">Platinum</option>
                  <option value="palladium">Palladium</option>
                </select>
              </label>
              <label>
                Product type
                <select
                  value={category}
                  onChange={(event) =>
                    setFilter("category", event.target.value)
                  }
                >
                  <option value="all">All types</option>
                  <option value="coin">Coins</option>
                  <option value="bar">Bars</option>
                  <option value="round">Rounds</option>
                </select>
              </label>
              <label className="check-row">
                <input
                  type="checkbox"
                  checked={featured}
                  onChange={(event) =>
                    setFilter("featured", event.target.checked ? "true" : "")
                  }
                />
                Best sellers only
              </label>
              {hasFilters && (
                <button
                  className="text-button"
                  onClick={() => setParams(sort === "recommended" ? {} : { sort })}
                >
                  Clear filters
                </button>
              )}
            </aside>
            <div className="shop-results">
              <div className="results-bar">
                <div role="status" aria-atomic="true">
                  <b>{loading ? "Loading" : filtered.length} products</b>
                  {query && <span> matching “{query}”</span>}
                </div>
                <label className="catalog-sort">
                  Sort
                  <select
                    value={sort}
                    onChange={(event) => setFilter("sort", event.target.value)}
                  >
                    <option value="recommended">Recommended</option>
                    <option value="price-low">Price: low to high</option>
                    <option value="price-high">Price: high to low</option>
                    <option value="name">Name</option>
                  </select>
                </label>
              </div>
              {searchCorrection && (
                <button
                  className="catalog-search-correction"
                  type="button"
                  onClick={() => setFilter("q", searchCorrection)}
                >
                  Did you mean <b>{searchCorrection}</b>?
                </button>
              )}
              {loadError && (
                <div className="form-message error" role="alert">
                  <h2>Catalog temporarily unavailable</h2>
                  <p>{products.length ? "Showing the last loaded products. Refresh to check the latest availability." : "We couldn’t load the catalog. Please try again."}</p>
                  <button type="button" className="button button-outline" onClick={() => setLoadAttempt((attempt) => attempt + 1)}>Try again</button>
                </div>
              )}
              {loading ? (
                <div className="catalog-loading">Loading secure catalog…</div>
              ) : filtered.length ? (
                <>
                  <div ref={grid} className="product-grid three">
                    {visibleProducts.map((product) => (
                      <ProductCard
                        key={product.id}
                        product={product}
                        spot={spot}
                      />
                    ))}
                  </div>
                  {visibleCount < filtered.length && (
                    <button
                      className="button button-outline catalog-load-more"
                      onClick={(event) => {
                        if (event.detail === 0) nextIndex.current = visibleCount;
                        setVisibleCount((count) => count + PAGE_SIZE);
                      }}
                    >
                      Show more products
                    </button>
                  )}
                </>
              ) : loadError ? null : (
                <div className="empty-state">
                  <h2>No products found</h2>
                  <p>Try removing a filter or search term.</p>
                  <button
                    className="button button-dark"
                    onClick={() => setParams({})}
                  >
                    View all bullion
                  </button>
                </div>
              )}
            </div>
          </div>
        </div>
      </section>
    </>
  );
}
