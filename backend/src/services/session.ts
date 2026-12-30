// The cookie holds our own session token (services/identity/sessions.ts).
export const SESSION_COOKIE = "anything_session";
export const SESSION_MAX_AGE = 60 * 60 * 24 * 30; // 30 days in seconds
export const SESSION_MAX_AGE_MS = SESSION_MAX_AGE * 1000;

// The frontend's server-rendered pages forward the browser's cookies (frontend/lib/server-api.ts), and in production
// they run on a sibling subdomain (app.<domain>) of this API (api.<domain>): a host-only cookie never reaches them, so
// COOKIE_DOMAIN names the parent domain (e.g. "tendril.co.in"). Unset in dev, where localhost shares cookies across ports.
// The connect flows' state cookies need it too: they start on the site and their OAuth callback is on app.<domain>.
export const COOKIE_DOMAIN = process.env.COOKIE_DOMAIN || undefined;

export const SESSION_COOKIE_OPTIONS = {
  httpOnly: true,
  secure: process.env.NODE_ENV === "production",
  sameSite: "lax" as const,
  path: "/",
  domain: COOKIE_DOMAIN,
  maxAge: SESSION_MAX_AGE_MS,
};

/** Clearing must name the domain and path the cookie was set with, or the browser keeps it. */
export const SESSION_COOKIE_CLEAR_OPTIONS = { path: "/", domain: COOKIE_DOMAIN };
