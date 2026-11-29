import { validWireAgreement } from "../_shared/wireAgreement.js";
import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2.110.6";

import { checkSession, safeLog } from "../_shared/security.ts";

const allowedOrigins = new Set([
  "https://goldonthespot.com",
  "https://www.goldonthespot.com",
  "https://ui-plum-alpha.vercel.app",
  "https://ui-git-agent-goldonthespot-store-esther-eranis-projects.vercel.app",
  "http://localhost:5173",
]);

const isAllowedOrigin = (request: Request) => allowedOrigins.has(request.headers.get("origin") || "");

const corsHeaders = (request: Request) => {
  const origin = request.headers.get("origin") || "";
  return {
    ...(allowedOrigins.has(origin) ? { "access-control-allow-origin": origin } : {}),
    "access-control-allow-headers": "authorization, x-client-info, apikey, content-type",
    "access-control-allow-methods": "POST, OPTIONS",
    "vary": "Origin",
  };
};

const json = (request: Request, body: unknown, status = 200) => new Response(JSON.stringify(body), {
  status,
  headers: { ...corsHeaders(request), "content-type": "application/json; charset=utf-8", "cache-control": "no-store" },
});

const readDefaultKey = (modernName: string, legacyName: string) => {
  const modern = Deno.env.get(modernName);
  if (modern) return JSON.parse(modern).default as string;
  return Deno.env.get(legacyName) || "";
};

const jwtPayload = (token: string) => {
  try {
    const encoded = token.split(".")[1].replaceAll("-", "+").replaceAll("_", "/");
    const padded = encoded.padEnd(Math.ceil(encoded.length / 4) * 4, "=");
    return JSON.parse(atob(padded)) as Record<string, unknown>;
  } catch {
    return {};
  }
};

Deno.serve(async (request: Request) => {
  if (request.method === "OPTIONS") {
    if (!isAllowedOrigin(request)) return new Response("Forbidden", { status: 403, headers: { "cache-control": "no-store" } });
    return new Response("ok", { headers: corsHeaders(request) });
  }
  if (request.method !== "POST") return json(request, { error: "Method not allowed" }, 405);
  if (!isAllowedOrigin(request)) return json(request, { error: "Origin not allowed" }, 403);

  const contentLength = Number(request.headers.get("content-length") || 0);
  if (contentLength > 50_000) return json(request, { error: "Checkout request is too large." }, 413);
  if (!(request.headers.get("content-type") || "").toLowerCase().startsWith("application/json")) {
    return json(request, { error: "Content-Type must be application/json." }, 415);
  }

  try {
    const authHeader = request.headers.get("authorization");
    if (!authHeader?.startsWith("Bearer ")) return json(request, { error: "Please sign in before checkout." }, 401);

    const supabaseUrl = Deno.env.get("SUPABASE_URL") || "";
    const publishableKey = readDefaultKey("SUPABASE_PUBLISHABLE_KEYS", "SUPABASE_ANON_KEY");
    const secretKey = readDefaultKey("SUPABASE_SECRET_KEYS", "SUPABASE_SERVICE_ROLE_KEY");
    if (!supabaseUrl || !publishableKey || !secretKey) throw new Error("The checkout service is not configured");

    const userClient = createClient(supabaseUrl, publishableKey, { global: { headers: { Authorization: authHeader } } });
    const token = authHeader.slice(7);
    const { data: { user }, error: userError } = await userClient.auth.getUser(token);
    if (userError || !user) return json(request, { error: "Your session expired. Please sign in again." }, 401);

    const rawBody = await request.text();
    if (new TextEncoder().encode(rawBody).byteLength > 50_000) return json(request, { error: "Checkout request is too large." }, 413);
    let body: Record<string, unknown>;
    try {
      const parsed: unknown = JSON.parse(rawBody);
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
        return json(request, { error: "Checkout request must be a JSON object." }, 400);
      }
      body = parsed as Record<string, unknown>;
    } catch {
      return json(request, { error: "Checkout request must be valid JSON." }, 400);
    }

    if(Object.keys(body).some(key=>!["quote_id","cart","contact","shipping","payment_method","notes","terms","wire_agreement","fulfillment","pickup_name","tax_assessment_id"].includes(key)))
      return json(request,{error:"Invalid checkout fields."},400);
    const admin = createClient(supabaseUrl, secretKey, { auth: { persistSession: false, autoRefreshToken: false } });
    const sessionId = String(jwtPayload(token).session_id || "");
    const [{ data: risk, error: riskError }, { data: securitySettings, error: settingsError }, { data: smsSession, error: smsError }] =
      await Promise.all([
        admin
          .from("customer_risk_profiles")
          .select("status, checkout_disabled")
          .eq("user_id", user.id)
          .maybeSingle(),
        admin
          .from("app_settings")
          .select("key, value")
          .in("key", ["sms_provider_ready", "customer_sms_mfa_required", "accepting_orders"]),
        sessionId
          ? admin.from("customer_sms_sessions").select("session_id").eq("user_id", user.id).eq("session_id", sessionId).gt("expires_at", new Date().toISOString()).maybeSingle()
          : Promise.resolve({ data: null, error: null }),
      ]);
    if (riskError || settingsError || smsError) throw riskError || settingsError || smsError;
    await checkSession(admin, user.id, sessionId, true);
    if (risk?.status === "blocked" || risk?.checkout_disabled)
      return json(request, { error: "Checkout is disabled for this account. Contact support for review." }, 403);
    const authSettings = Object.fromEntries(
      (securitySettings || []).map((row) => [row.key, row.value]),
    );
    if (authSettings.accepting_orders === false)
      return json(request, { error: "Checkout is temporarily paused. Your cart is saved; please try again later." }, 503);
    const smsRequired =
      authSettings.customer_sms_mfa_required !== false;
    if (smsRequired && !smsSession)
      return json(request, { error: "Verify the SMS code on your account before checkout." }, 403);

    const { data: withinLimit, error: limitError } = await admin.rpc("check_checkout_rate_limit", { p_user_id: user.id });
    if (limitError) throw limitError;
    if (!withinLimit) return json(request, { error: "Too many checkout attempts. Please wait and try again." }, 429);

    const quoteId = typeof body.quote_id === "string" && /^[0-9a-f-]{36}$/i.test(body.quote_id)
      ? body.quote_id
      : null;
    if (!quoteId) return json(request, { error: "Refresh your checkout to get a secure price quote." }, 400);
    const requestedPaymentMethod = typeof body.payment_method === "string" ? body.payment_method : "";
    if (!["wire", "card", "crypto", "ach"].includes(requestedPaymentMethod))
      return json(request, { error: "Unsupported payment method" }, 400);
    for (const [key, allowed] of [["contact", ["first_name","last_name","email","phone"]], ["shipping", ["address_line_1","address_line_2","city","state","postal_code","country"]], ["terms", ["accepted","version","investment_purchase"]]] as const) {
      const value = body[key];
      if (!value || typeof value !== "object" || Array.isArray(value) || Object.keys(value).some(field => !(allowed as readonly string[]).includes(field)))
        return json(request, {error:"Checkout contains invalid fields."},400);
    }
    if(body.fulfillment!==undefined && body.fulfillment!=="pickup")return json(request,{error:"Invalid fulfillment method."},400);
    if(body.fulfillment==="pickup"){
      if(typeof body.pickup_name!=="string" || !body.pickup_name.trim() || body.pickup_name.length>120)return json(request,{error:"Enter a valid pickup name."},400);
      body.shipping={address_line_1:"149 Madison Avenue",address_line_2:"Floor 6, Room 614",city:"New York",state:"NY",postal_code:"10016",country:"US",fulfillment:"pickup",pickup_name:body.pickup_name.trim()};
    }
    const address = body.shipping as Record<string, unknown>;
    const details = body.contact as Record<string, unknown>;
    if ([details.first_name,details.last_name,details.phone,address.address_line_1,address.city].some(value => typeof value !== "string" || !value.trim() || value.length>160)
      || !/^[A-Z]{2}$/.test(String(address.state || "")) || !/^\d{5}(-\d{4})?$/.test(String(address.postal_code || "")) || address.country !== "US"
      || (address.address_line_2 !== undefined && (typeof address.address_line_2 !== "string" || address.address_line_2.length>160)))
      return json(request,{error:"Enter complete contact details and a valid US delivery address."},400);
    const terms = body.terms && typeof body.terms === "object" ? body.terms as Record<string, unknown> : {};
    if (terms.accepted !== true || !["2026-10-22", "2026-10-22-v2","2026-11-29"].includes(String(terms.version)))
      return json(request, { error: "Accept the current Terms of Purchase before placing the order." }, 400);
    if (terms.investment_purchase !== undefined && terms.investment_purchase !== true)
      return json(request, {error:"Invalid purchase agreement."}, 400);
    if (terms.investment_purchase === true) address.investment_purchase = true;
    if (requestedPaymentMethod === "wire" && !validWireAgreement(body.wire_agreement))
      return json(request, { error: "Accept the bank-wire purchase agreement before continuing." }, 400);
    const contact =
      body.contact && typeof body.contact === "object"
        ? { ...(body.contact as Record<string, unknown>), email: user.email }
        : { email: user.email };
    const forwardedIp = (request.headers.get("x-forwarded-for") || "").split(",")[0].trim();
    const ipSalt = Deno.env.get("ORDER_AUDIT_IP_SALT") || "";
    const ipDigest = forwardedIp && ipSalt
      ? Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(`${forwardedIp}|${ipSalt}`))), byte => byte.toString(16).padStart(2, "0")).join("")
      : null;
    if (body.tax_assessment_id !== undefined) {
      if (typeof body.tax_assessment_id !== 'string' || !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(body.tax_assessment_id))
        return json(request, {error: "Refresh the checkout tax calculation."}, 400);
      address.tax_assessment_id = body.tax_assessment_id;
    }
    const { data, error } = await admin.rpc("place_checkout_order", {
      p_user_id: user.id, p_quote_id: quoteId, p_contact: contact, p_shipping: body.shipping || {},
      p_payment_method: requestedPaymentMethod, p_notes: typeof body.notes === "string" ? body.notes.slice(0,1000) : null,
      p_terms: terms, p_wire_agreement: body.wire_agreement || null,
      p_user_agent: (request.headers.get("user-agent") || "").slice(0,500), p_ip_hash: ipDigest,
    });
    if (error) {
      safeLog("create_order_failed", error);
      const safe = ["P2005", "P2006"].includes(error.code) || error.message === "The price lock expired. Review the refreshed total and try again.";
      return json(request, { error: safe ? error.message : "We could not lock this order. Check your orders, then refresh the cart and try again." }, 400);
    }
    return json(request, data, 201);
  } catch (error) {
    safeLog("checkout_error", error);
    const safe=error as {status?:number;message?:string};
    return json(request, { error: safe.status && safe.status<500 ? safe.message : "Checkout is temporarily unavailable. Please try again." }, safe.status || 500);
  }
});
