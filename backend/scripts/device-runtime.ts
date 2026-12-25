// Builds the phone runtime every project's QR preview runs in (services/device/runtime/build.ts).
// Usage: npm run device:runtime   (after npm run device:deps, and again whenever that changes)
import { buildPhoneRuntime, readyRuntime, RUNTIME_DIR } from "@/lib/device/runtime/build"

async function main() {
  if (readyRuntime() && !process.argv.includes("--force")) return console.log(`The phone runtime is already built (${RUNTIME_DIR}).`)
  const t0 = Date.now()
  console.log("Building the phone runtime for Android and iOS ...")
  const version = await buildPhoneRuntime()
  console.log(`Done: runtime ${version} in ${Math.round((Date.now() - t0) / 1000)} s.`)
}

main().catch((e) => {
  console.error(e)
  process.exit(1)
})
