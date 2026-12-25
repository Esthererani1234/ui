import OfficeAddress from './OfficeAddress';
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { Link, NavLink, Outlet, useLocation, useNavigate } from "react-router-dom";
import { CheckCircle2, Menu, ShieldCheck, ShoppingCart, User, X } from "lucide-react";
import { useCart } from "../state/CartContext";
import { useAuth } from "../state/AuthContext";
import SupportAssistant from "./SupportAssistant";
import SmartSearch from "./SmartSearch";
import { supabase } from "../lib/supabase";
import '../styles/sellPortal.css';
import '../styles/storeNavigation.css';

function Logo() {
  return (
    <Link className="brand" to="/" aria-label="GoldOnTheSpot home">
      <span className="brand-mark">G</span>
      <span className="brand-copy"><b>GoldOnTheSpot</b><small>PRECIOUS METALS • PRICED RIGHT</small></span>
    </Link>
  );
}

export default function Layout() {
  const { count, lastAdded, clearLastAdded } = useCart();
  const { user, isAdmin } = useAuth();
  const [menuOpen, setMenuOpen] = useState(false);
  const [search, setSearch] = useState("");
  const [announcement, setAnnouncement] = useState("");
  const location = useLocation();
  const previousPath = useRef(location.pathname);
  useLayoutEffect(() => {
    const changed = previousPath.current !== location.pathname;
    previousPath.current = location.pathname;
    if (changed && !location.hash && location.pathname !== "/support" &&
        !document.querySelector('#main-content :focus')) {
      document.getElementById("main-content")?.focus({ preventScroll: true });
    }
  }, [location.pathname, location.hash]);
  const navigate = useNavigate();
  const shopLink = (label, query) => {
    const active = location.pathname === '/shop' && location.search === `?${query}`;
    return <Link key={query} to={`/shop?${query}`} className={active ? 'active' : undefined} aria-current={active ? 'page' : undefined}>{label}</Link>;
  };

  useEffect(() => {
    if (!menuOpen) return;
    const close = (event) => {
      if (event.key === 'Escape') {
        setMenuOpen(false);
        document.getElementById('store-menu-toggle')?.focus();
      }
    };
    document.addEventListener('keydown', close);
    return () => document.removeEventListener('keydown', close);
  }, [menuOpen]);

  useEffect(() => {
    // The router owns page positioning; browser history must not restore an old
    // document offset after our route reset.
    const previous = window.history.scrollRestoration;
    window.history.scrollRestoration = "manual";
    return () => { window.history.scrollRestoration = previous; };
  }, []);

  useLayoutEffect(() => {
    setMenuOpen(false);
    const query = new URLSearchParams(location.search);
    // Support deep links place focus at the conversation or new-request form.
    if (!location.hash && (location.pathname !== "/support" || (!query.get("ticket") && query.get("new") !== "1")))
      window.scrollTo({ top: 0, left: 0, behavior: "instant" });
  }, [location.key, location.pathname, location.search, location.hash]);
  useEffect(() => {
    const activeQuery =
      location.pathname === "/shop"
        ? new URLSearchParams(location.search).get("q") || ""
        : "";
    setSearch(activeQuery);
  }, [location.pathname, location.search]);
  useEffect(() => {
    if (!lastAdded) return undefined;
    const timer = window.setTimeout(clearLastAdded, 2800);
    return () => window.clearTimeout(timer);
  }, [lastAdded]);
  useEffect(() => {
    const titles = { "/": "GoldOnTheSpot | Precious Metals, Priced Right", "/shop": "Shop Live-Priced Bullion | GoldOnTheSpot", "/cart": "Shopping Cart | GoldOnTheSpot", "/checkout": "Secure Checkout | GoldOnTheSpot", "/login": "Customer Sign In | GoldOnTheSpot", "/verify-phone": "SMS Verification | GoldOnTheSpot", "/account": "Your Account | GoldOnTheSpot", "/support": "Customer Support | GoldOnTheSpot", "/shipping": "Shipping & Insurance | GoldOnTheSpot", "/terms": "Terms & Conditions | GoldOnTheSpot", "/privacy": "Privacy Policy | GoldOnTheSpot", "/about": "About GoldOnTheSpot" };
    document.title = location.pathname === "/selling-centre" ? "Your Selling Centre | GoldOnTheSpot" : location.pathname === "/sell" ? "Sell Gold, Silver, Platinum & Palladium | GoldOnTheSpot" : location.pathname.startsWith("/product/") ? "Bullion Product | GoldOnTheSpot" : titles[location.pathname] || "GoldOnTheSpot";
  }, [location.pathname]);
  useEffect(() => {
    supabase
      .from("app_settings")
      .select("value")
      .eq("key", "store_announcement")
      .maybeSingle()
      .then(({ data }) => setAnnouncement(typeof data?.value === "string" ? data.value : ""));
  }, []);

  const submitSearch = (value = search) => {
    const query = value.trim();
    navigate(query ? `/shop?q=${encodeURIComponent(query)}` : "/shop");
  };

  return (
    <div className="app-shell">
      <a className="skip-link" href="#main-content">Skip to main content</a>
      <div className="utility-bar">
        <div className="container utility-inner">
          <span><ShieldCheck size={14} /> Secure bullion ordering</span>
          <span>Questions? <a href="mailto:support@goldonthespot.com">support@goldonthespot.com</a></span>
        </div>
      </div>
      <header className="site-header">
        <div className="container header-main">
          <Logo />
          <SmartSearch
            search={search}
            setSearch={setSearch}
            onSubmit={submitSearch}
          />
          <div className="header-actions">
            <Link className="header-action" aria-label={user ? "My account" : "Sign in"} to={user ? "/account" : "/login"}><User size={22} /><span>{user ? "Account" : "Sign in"}</span></Link>
            <Link className={`header-action cart-link${lastAdded ? " cart-bump" : ""}`} aria-label={`Cart${count ? `, ${count} items` : ""}`} to="/cart"><ShoppingCart size={22} /><span>Cart</span>{count > 0 && <b>{count}</b>}</Link>
            <button id="store-menu-toggle" type="button" className="menu-button" onClick={() => setMenuOpen((open) => !open)} aria-label={menuOpen ? "Close menu" : "Open menu"} aria-controls="store-menu" aria-expanded={menuOpen}>{menuOpen ? <X /> : <Menu />}</button>
          </div>
        </div>
        <nav aria-label="Main navigation" className={menuOpen ? "main-nav store-nav open" : "main-nav store-nav"}>
          <div className="container nav-inner">
            <div className="store-nav-primary">
              {['gold', 'silver', 'platinum', 'palladium'].map(metal => shopLink(metal[0].toUpperCase() + metal.slice(1), `metal=${metal}`))}
              <NavLink className="sell-nav" to="/sell">Sell to us</NavLink>
            </div>
            <div id="store-menu" className="store-nav-more">
              <div className="store-nav-formats">
                {shopLink('Coins', 'category=coin')}
                {shopLink('Bars', 'category=bar')}
                {shopLink('Best sellers', 'featured=true')}
              </div>
              <div className="store-nav-help">
                <NavLink to="/about">Why us</NavLink>
                <NavLink to="/support">Support</NavLink>
                {isAdmin && <NavLink className="admin-link" to="/admin">Admin</NavLink>}
              </div>
            </div>
          </div>
        </nav>
      </header>
      {announcement && <div className="store-announcement" role="status"><span>{announcement}</span></div>}
      <span className="sr-only" role="status" aria-atomic="true">
        {lastAdded && `Added ${lastAdded.quantity} × ${lastAdded.productName} to cart. Cart quantity: ${count}.`}
      </span>
      {lastAdded && (
        <div className="cart-toast" key={lastAdded.id}>
          {lastAdded.productImage ? <img className="cart-toast-image" src={lastAdded.productImage} alt="" /> : <CheckCircle2 />}
          <span>
            <b>Added to cart</b>
            <small>
              {lastAdded.quantity > 1 ? `${lastAdded.quantity} × ` : ""}
              {lastAdded.productName}
            </small>
          </span>
          <Link to="/cart" onClick={clearLastAdded}>View cart</Link>
        </div>
      )}
      <main id="main-content" tabIndex={-1}><Outlet /></main>
      <footer className="site-footer">
        <div className="container footer-grid">
          <div className="footer-brand">
            <Logo />
            <p>Investment-grade precious metals with live market pricing and careful fulfillment.</p>
            <OfficeAddress>
              <a href="tel:+13474720136" aria-label="Call the New York office at (347) 472-0136">(347) 472-0136</a>
            </OfficeAddress>
          </div>
          <div><h4>Shop</h4><Link to="/shop?metal=gold">Gold</Link><Link to="/shop?metal=silver">Silver</Link><Link to="/shop?metal=platinum">Platinum</Link><Link to="/shop">All bullion</Link></div>
          <div><h4>Customer care</h4><Link to="/support">Help center</Link><Link to="/shipping">Shipping & insurance</Link><Link to="/account?tab=orders">Order status</Link><a href="mailto:support@goldonthespot.com">Email support</a><a href="mailto:support@goldonthespot.com?subject=Website%20accessibility%20help">Accessibility help</a></div>
          <div><h4>Company</h4><Link to="/about">About us</Link><a href="/guides/index.html">Bullion buyer guides</a><Link to="/sell">Sell to us</Link><Link to="/terms">Terms of purchase</Link><Link to="/terms#cancellations-returns-and-refunds">Returns & refunds</Link><Link to="/privacy">Privacy & choices</Link></div>
        </div>
        <div className="container footer-bottom">
          <span>© 2026 GoldOnTheSpot. All rights reserved.</span>
          <span>Precious metals involve risk. Prices may rise or fall.</span>
        </div>
      </footer>
      {location.pathname !== "/admin" && <SupportAssistant />}
    </div>
  );
}
