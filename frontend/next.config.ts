import type { NextConfig } from "next";
import { SITE_URL } from "./lib/site";

const nextConfig: NextConfig = {
  reactStrictMode: true,
  transpilePackages: ["@app/shared"],
  // The Express backend owns /api, but OAuth callbacks, webhooks, app-files URLs, the ZIP
  // download and exported apps all address /api on this origin; forwarding keeps those
  // URLs working without re-registering them.
  async rewrites() {
    const backend = (process.env.BACKEND_INTERNAL_URL || process.env.NEXT_PUBLIC_API_URL || "http://localhost:4000").replace(/\/+$/, "")
    return [{ source: "/api/:path*", destination: `${backend}/api/:path*` }]
  },
  // The site moved from app.tendril.co.in. Its pages redirect, but /api stays: OAuth callbacks, webhooks and apps
  // people already built call it there. /_next and /preview stay for tabs opened before the move. Off until
  // tendril.co.in serves this site, or every visitor would be sent to an address that isn't ours yet.
  async redirects() {
    if (process.env.REDIRECT_APP_HOST !== "1") return []
    return [
      {
        source: "/:path((?!api/|_next/|preview/).*)",
        has: [{ type: "host", value: "app.tendril.co.in" }],
        destination: `${SITE_URL}/:path`,
        permanent: true,
      },
    ]
  },
  // Preview frames are sandboxed (opaque origin), so the runtime's font needs CORS.
  async headers() {
    return [
      {
        source: "/preview/:path*",
        headers: [
          { key: "Access-Control-Allow-Origin", value: "*" },
          { key: "Cache-Control", value: "public, max-age=300, must-revalidate" },
        ],
      },
    ];
  },
};

export default nextConfig;
