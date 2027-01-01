// Bundles the preview runtime (preview-runtime/) with React, react-native-web
// and the Expo stand-ins into one static script, plus the icon font, under
// public/preview/. Preview frames load these from our origin.
//
//   node scripts/build-preview.mjs          one build
//   node scripts/build-preview.mjs --watch  rebuild on change

import { build, context } from "esbuild"
import { copyFileSync, mkdirSync, existsSync, readdirSync } from "node:fs"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"

const root = join(dirname(fileURLToPath(import.meta.url)), "..")
const out = join(root, "public", "preview")
mkdirSync(out, { recursive: true })

const iconFont = existsSync(join(root, "node_modules/react-native-vector-icons/Fonts/Ionicons.ttf"))
  ? join(root, "node_modules/react-native-vector-icons/Fonts/Ionicons.ttf")
  : join(root, "..", "node_modules/react-native-vector-icons/Fonts/Ionicons.ttf")

const destIcon = join(out, "Ionicons.ttf")
if (!existsSync(destIcon)) {
  try {
    copyFileSync(iconFont, destIcon)
  } catch (e) {
    if (e && e.code !== "EBUSY") throw e
  }
}

// The app font faces (shared/app-project/fonts.ts previewFontCss): every upright 400-700 .ttf
// of the installed @expo-google-fonts packages, served as /preview/fonts/<Face>.ttf.
const fontPkgs = [join(root, "node_modules/@expo-google-fonts"), join(root, "..", "node_modules/@expo-google-fonts")].find(existsSync)
if (fontPkgs) {
  const fontOut = join(out, "fonts")
  mkdirSync(fontOut, { recursive: true })
  for (const pkg of readdirSync(fontPkgs)) {
    for (const dir of readdirSync(join(fontPkgs, pkg)).filter((d) => /^[4-7]00[A-Za-z]+$/.test(d) && !d.includes("Italic"))) {
      for (const file of readdirSync(join(fontPkgs, pkg, dir)).filter((f) => f.endsWith(".ttf"))) {
        const dest = join(fontOut, file)
        if (!existsSync(dest)) copyFileSync(join(fontPkgs, pkg, dir, file), dest)
      }
    }
  }
}

const tsconfig = existsSync(join(root, "tsconfig.json"))
  ? join(root, "tsconfig.json")
  : join(root, "..", "tsconfig.json")

// The preview frame is a sandboxed srcdoc page: writing browser history throws there, and the
// frame has no Back button of its own. expo-router keeps its navigation state either way.
const memoryHistory = {
  name: "memory-history",
  setup(b) {
    b.onLoad({ filter: /expo-router[\\/]build[\\/]global-state[\\/]browserHistoryAdapter\.js$/ }, () => ({
      contents: "exports.createBrowserHistoryAdapter = () => ({ apply() {}, listen() { return () => {} } })",
      loader: "js",
    }))
  },
}

const options = {
  entryPoints: [join(root, "preview-runtime/index.tsx")],
  outfile: join(out, "runtime.js"),
  bundle: true,
  format: "iife",
  platform: "browser",
  target: ["es2020"],
  jsx: "automatic",
  minify: true,
  sourcemap: false,
  legalComments: "none",
  tsconfig,
  // `global` is Node's, not a browser's; some bundled packages (react-native-web's
  // Animated among them) still reference it bare. esbuild doesn't shim this for
  // platform: "browser" on its own, so without this define any screen that uses
  // Animated throws "global is not defined" the moment it actually runs -- in the
  // real preview iframe and in the render gate's jsdom alike, since both load this
  // same built file.
  // expo-router reads other process.env flags too: they're all unset. No global process is defined, as the render
  // gate's isolation tests check that page code finds none.
  define: { "process.env.NODE_ENV": '"production"', "process.env": '{"NODE_ENV":"production","EXPO_OS":"web"}', __DEV__: "false", global: "globalThis" },
  // Reanimated and gesture-handler import "react-native" and ship *.web.js
  // variants (gesture-handler's DOM event handling lives only there); without
  // these they'd resolve to native code that can't run in a browser.
  // expo-router's headers, tab bars and sheets read the safe area: in the preview it's the drawn phone's (shims/ui.tsx).
  alias: { "react-native": "react-native-web", "react-native-safe-area-context": join(root, "preview-runtime/shims/ui.tsx") },
  resolveExtensions: [".web.tsx", ".web.ts", ".web.js", ".tsx", ".ts", ".jsx", ".js", ".json"],
  // expo-router's build ships JSX in .js files, and a few images (its sitemap and error screens).
  loader: { ".json": "json", ".js": "jsx", ".png": "dataurl", ".ttf": "dataurl" },
  plugins: [memoryHistory],
  logLevel: "info",
}

// Not lowered to an older target: MapLibre starts its worker from its own source text, which must stay as it was published.
const mapOptions = {
  entryPoints: [join(root, "preview-runtime/maps.ts")],
  outfile: join(out, "maps.js"),
  bundle: true,
  format: "iife",
  platform: "browser",
  target: ["esnext"],
  minify: true,
  legalComments: "none",
  loader: { ".css": "text" },
  logLevel: "info",
}

if (process.argv.includes("--watch")) {
  for (const o of [options, mapOptions]) await (await context(o)).watch()
} else {
  await Promise.all([options, mapOptions].map((o) => build(o)))
}
