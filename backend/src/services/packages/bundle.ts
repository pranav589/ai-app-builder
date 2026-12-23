// Pre-bundles one import of an installed pure-JS package into a single CommonJS file the preview (and a phone's Metro)
// can load without installing anything. React and the platform's own packages stay outside the bundle: they must come
// from the app, because a second copy of React is a white screen.

import { build, type PluginBuild } from "esbuild"

import { EXPO_GO_PACKAGES } from "@app/shared/app-project/native-catalog"
import { ALLOWED_PACKAGES, packageRoot } from "@app/shared/app-project/project"
import { releasedPackages } from "@/lib/native-releases/catalog"

// The catalog stays outside too: its native code is the app's own, so a package built on react-native-svg gets the app's copy.
// So do the packages added to the Tendril app since (vector-icons, under toastify-react-native).
const provided = () => ({ ...EXPO_GO_PACKAGES, ...releasedPackages() })

// react-native-svg's web build asks for React Native's asset registry, which only serves image assets the browser build never uses.
const assetRegistryStub = {
  name: "asset-registry-stub",
  setup(b: PluginBuild) {
    b.onResolve({ filter: /^@react-native\/assets-registry/ }, (a) => ({ path: a.path, namespace: "stub" }))
    b.onLoad({ filter: /.*/, namespace: "stub" }, () => ({ contents: "module.exports = { getAssetByID: function () { return null } }", loader: "js" }))
  },
}

/**
 * `spec` ("date-fns", "date-fns/format") resolved from `root` (a folder with the package in its node_modules). Rejects when the code needs Node.
 * `requires` are the catalog packages the bundle leaves for the app to supply. `web` builds the package's react-native-web
 * variant (its .web files) for the browser; the phone's bundle must not have them.
 */
export async function bundleSpecifier(spec: string, root: string, web = false): Promise<{ code: string; requires: string[] }> {
  const result = await build({
    stdin: { contents: `module.exports = require(${JSON.stringify(spec)})`, resolveDir: root, loader: "js" },
    bundle: true,
    write: false,
    format: "cjs",
    platform: "browser",
    target: "es2019",
    // React Native libraries commonly write JSX in plain .js files.
    loader: { ".js": "jsx" },
    ...(web && { resolveExtensions: [".web.tsx", ".web.ts", ".web.js", ".tsx", ".ts", ".js", ".jsx", ".json"], plugins: [assetRegistryStub] }),
    mainFields: ["react-native", "browser", "module", "main"],
    conditions: ["react-native", "browser", "import", "default"],
    external: [...ALLOWED_PACKAGES, ...Object.keys(provided())].filter((p) => packageRoot(p) !== packageRoot(spec)),
    metafile: true,
    logLevel: "silent",
  })
  const left = Object.values(result.metafile.outputs).flatMap((o) => o.imports.filter((i) => i.external).map((i) => packageRoot(i.path)))
  return { code: result.outputFiles[0].text, requires: [...new Set(left.filter((n) => n in provided()))] }
}
