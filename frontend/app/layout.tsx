import "./globals.css";
import type { Metadata, Viewport } from "next";
import localFont from "next/font/local";
import { AuthProvider } from "@/components/auth/auth-provider";
import { QueryProvider } from "@/components/query-provider";
import { SiteAnalytics } from "@/components/site-analytics";
import { SITE_URL } from "@/lib/site";

// Bundled rather than fetched from Google at build time: a build that got a different answer from Google for the
// server and client passes shipped a class name the CSS didn't define, and the whole site fell back to Times.
const plexSans = localFont({
  variable: "--font-plex-sans",
  src: [
    { path: "./fonts/ibm-plex-sans-latin-400-normal.woff2", weight: "400" },
    { path: "./fonts/ibm-plex-sans-latin-500-normal.woff2", weight: "500" },
    { path: "./fonts/ibm-plex-sans-latin-600-normal.woff2", weight: "600" },
  ],
});

const plexMono = localFont({
  variable: "--font-plex-mono",
  src: [
    { path: "./fonts/ibm-plex-mono-latin-400-normal.woff2", weight: "400" },
    { path: "./fonts/ibm-plex-mono-latin-500-normal.woff2", weight: "500" },
  ],
});

export const metadata: Metadata = {
  metadataBase: new URL(SITE_URL),
  title: { default: "Tendril — Build mobile apps with AI", template: "%s — Tendril" },
  description:
    "Describe your idea and turn it into a real, working mobile app.",
};

// viewport-fit=cover lets the layout use the notch area; surfaces pad themselves with env(safe-area-inset-*).
export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
  themeColor: "#1c1c1c",
}

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html
      lang="en"
      // Browser extensions (e.g. Guidde screen recorder) inject attributes onto <html> before hydration.
      suppressHydrationWarning
      data-radius="soft"
      data-buttons="solid"
      className={`dark ${plexSans.variable} ${plexMono.variable}`}
    >
      <body className="antialiased">
        <QueryProvider>
          <AuthProvider>{children}</AuthProvider>
        </QueryProvider>
        <SiteAnalytics />
      </body>
    </html>
  );
}
