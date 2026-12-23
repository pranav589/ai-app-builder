import "dotenv/config"
const { db, nativePackageRequests } = await import("@/db")
const { eq } = await import("drizzle-orm")
const [mode, since] = process.argv.slice(2)
const name = process.argv[4] ?? "toastify-react-native"
await db.delete(nativePackageRequests).where(eq(nativePackageRequests.name, name))
if (mode === "add") await db.insert(nativePackageRequests).values({ name, version: process.argv[5] ?? "7.2.3", status: "released", since: Number(since), releasedAt: new Date() })
console.log(mode, name, since ?? "")
process.exit(0)
