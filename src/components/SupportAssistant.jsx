import { useEffect, useRef, useState } from "react";
import { Bot, Send, Sparkles, X } from "lucide-react";
import { Link, useLocation } from "react-router-dom";
import { supabase } from "../lib/supabase";

import { supportFaqs } from "../lib/supportKnowledge";
import { fetchMarketPrices } from "../lib/marketPrices";
import { fetchActiveProducts } from "../lib/catalogCache";
import { searchProducts } from "../lib/productSearch";
import { money } from "../lib/pricing";

const pricingQuestion = /\b(spot|pric(?:e|es|ing)|how much|costs?|surcharge|discount|card fee|payment (?:options|methods)|pay by|ach price|wire price)\b/i;
const obsoleteCardFee = /(?:card.{0,45}(?:surcharge|processing fee)|(?:surcharge|processing fee).{0,45}card)/i;
const paymentFaq = supportFaqs.find(item => item.id === "payment");

async function answerPricing(question, pathname) {
  const fallback = {answer: paymentFaq.answer, links: [{label: "See current prices", to: "/shop"}, ...paymentFaq.links]};
  if (/payment (?:options|methods)|surcharge|card fee/i.test(question)) return fallback;
  const [products, market] = await Promise.all([fetchActiveProducts(), fetchMarketPrices()]).catch(() => []);
  if (!products || !market?.prices) return fallback;
  if (/\bspot\b|^what are (?:the )?live prices\??$/i.test(question)) {
    const metals = Object.entries(market.metals);
    const named = metals.filter(([metal]) => question.toLowerCase().includes(metal));
    const prices = (named.length ? named : metals).map(([metal, price]) => `${metal} ${money(price)}`);
    return {answer: `Current spot per troy ounce — ${prices.join(" · ")}. Listings show the wire, card and ACH selling prices.`, links: fallback.links};
  }
  const query = question.replace(/\b(?:how much|how|what|does|is|are|do|the|a|an|costs?|price[sd]?|pricing|of|for|by|with|at|pay|wire|card|ach|credit|debit|please|today|live|current)\b/gi, " ").replace(/[^a-z0-9 ]/gi, "").trim();
  const current = products.find(item => pathname === "/product/" + item.slug);
  const matches = query ? searchProducts(products, query, 3) : [];
  const items = (matches.length ? matches : current ? [current] : []).filter(item => market.prices[item.id]);
  if (!items.length) return fallback;
  const lines = items.map(item => {
    const {wire, regular, ach} = market.prices[item.id];
    return `${item.name} — Wire ${money(wire)} · Credit / debit ${money(regular)} · ACH ${money(ach)}`;
  });
  return {answer: lines.join("\n"), links: items.map(item => ({label: item.name, to: "/product/" + item.slug}))};
}

const prompts = ["What are live prices?", "How does shipping work?", "Where is my order?", "Payment options"];

export default function SupportAssistant() {
  const location = useLocation();
  const [open, setOpen] = useState(false);
  const [input, setInput] = useState("");
  const [busy, setBusy] = useState(false);
  const [messages, setMessages] = useState([{ role: "assistant", text: "Hi—I’m the Gold Assistant. I can explain live pricing, products, payment, shipping, accounts, and order support.", links: [] }]);
  const launcher = useRef(null);
  const closeAssistant = () => {
    setOpen(false);
    launcher.current?.focus({ preventScroll: true });
  };
  const logRef = useRef(null);

  useEffect(() => setOpen(false), [location.pathname]);
  useEffect(() => { logRef.current?.scrollTo({ top: logRef.current.scrollHeight, behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "instant" : "smooth" }); }, [messages]);

  const ask = async (value) => {
    const question = value.trim().slice(0, 800);
    if (!question || busy) return;
    const pendingId = crypto.randomUUID();
    setMessages((current) => [...current, { role: "user", text: question, links: [], localPricing: pricingQuestion.test(question) }, { id: pendingId, role: "assistant", text: "Thinking…", links: [], pending: true }].slice(-20));
    setInput("");
    setBusy(true);
    try {
      let result;
      if (pricingQuestion.test(question)) {
        result = await answerPricing(question, location.pathname);
      } else {
        const history = messages.filter(message => !message.localPricing).slice(-8).map(message => ({role: message.role, content: message.text}));
        const response = await supabase.functions.invoke("store-assistant", {body: {message: question, history}});
        if (response.error || !response.data?.answer) throw response.error || new Error("Assistant unavailable");
        result = response.data;
        const linkedProduct = Array.isArray(result.links) && result.links.find(link => link?.to?.startsWith("/product/"));
        if (obsoleteCardFee.test(result.answer) || (linkedProduct && /\$\s*\d/.test(result.answer))) {
          result = await answerPricing(question, linkedProduct?.to || location.pathname);
        }
      }
      const links = Array.isArray(result.links) ? result.links.filter((link) => typeof link?.to === "string" && link.to.startsWith("/")).slice(0, 3) : [];
      setMessages((current) => [...current.filter((message) => message.id !== pendingId), { role: "assistant", text: result.answer, links, localPricing: pricingQuestion.test(question) }].slice(-20));
    } catch {
      setMessages((current) => [...current.filter((message) => message.id !== pendingId), { role: "assistant", text: "I’m having trouble connecting right now. Please try again in a moment or contact support.", links: [{ label: "Contact support", to: "/support" }] }].slice(-20));
    } finally {
      setBusy(false);
    }
  };

  return <>
    <button ref={launcher} className="assistant-launcher" onClick={() => setOpen((value) => !value)} aria-label={open ? "Close Gold Assistant" : "Ask Gold Assistant"} aria-expanded={open}><Sparkles /><span>Ask Gold Assistant</span></button>
    {open && <section className="assistant-panel" aria-label="Gold Assistant" role="dialog" onKeyDown={(event) => {
        if (event.key === "Escape") closeAssistant();
      }}>
      <header><span><Bot /><b>Gold Assistant</b><small>Product guidance • AI-assisted</small></span><button autoFocus onClick={closeAssistant} aria-label="Close assistant"><X /></button></header>
      <div className="assistant-log" ref={logRef} aria-live="polite">{messages.map((message, index) => <div className={`assistant-message ${message.role}${message.pending ? " pending" : ""}`} key={message.id || `${message.role}-${index}`}><p>{message.text}</p>{message.links?.length > 0 && <div>{message.links.map((link) => <Link key={`${link.to}-${link.label}`} to={link.to}>{link.label} →</Link>)}</div>}</div>)}</div>
      {messages.length === 1 && <div className="assistant-prompts">{prompts.map((prompt) => <button key={prompt} onClick={() => ask(prompt)}>{prompt}</button>)}</div>}
      <form onSubmit={(event) => { event.preventDefault(); ask(input); }}><input value={input} onChange={(event) => setInput(event.target.value)} maxLength="800" placeholder="Ask a detailed product or order question…" aria-label="Ask Gold Assistant" readOnly={busy} /><button disabled={busy || !input.trim()} aria-label="Send question"><Send /></button></form>
      <footer>Never share passwords, verification codes, card numbers, or bank credentials in chat. <Link to="/privacy#assistant-and-support-conversations">How chat information is used</Link>.</footer>
    </section>}
  </>;
}
