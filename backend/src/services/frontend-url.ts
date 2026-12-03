/** Where the browser app lives; redirects from the backend (OAuth returns, connect callbacks) land here. */
export const FRONTEND_URL = (process.env.FRONTEND_URL || process.env.NEXT_PUBLIC_APP_URL || "http://localhost:3000").replace(/\/+$/, "")
