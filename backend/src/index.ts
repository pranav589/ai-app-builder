// .env is loaded by server.ts, the real entry point, before this file (and everything
// it imports, including the DB pool) is ever evaluated -- see server.ts for why that
// has to happen in a separate file rather than here.

import express from "express"
import cors from "cors"
import cookieParser from "cookie-parser"
import compression from "compression"
import { authRouter } from "./routes/auth.routes"
import { projectsRouter } from "./routes/projects.routes"
import { backendProvidersRouter } from "./routes/backend-providers.routes"
import { githubRouter } from "./routes/github.routes"
import { expoRouter } from "./routes/expo.routes"
import { integrationsRouter } from "./routes/integrations.routes"
import { publishRouter } from "./routes/publish.routes"
import { appRuntimeRouter } from "./routes/app-runtime.routes"
import { appFilesRouter } from "./routes/app-files.routes"
import { deviceReportRouter, deviceRouter } from "./routes/device.routes"
import { attachLiveSockets } from "./services/device/live-socket"
import { imagekitRouter } from "./routes/imagekit.routes"
import { publicRouter } from "./routes/public.routes"
import { packagesRouter } from "./routes/packages.routes"
import { nativeReleasesRouter } from "./routes/native-releases.routes"
import { refreshReleased } from "./services/native-releases/releases"
import { startReleaseScheduler } from "./services/native-releases/dispatch"
import { creditsRouter } from "./routes/credits.routes"
import { appAiRouter } from "./routes/app-ai.routes"
import { paymentsWebhookRouter } from "./routes/payments.routes"
import { storeCredentialsRouter } from "./routes/store-credentials.routes"
import { warmPool } from "@/db"
import { startReportSweeper } from "./services/publish/report-sweeper"
import { startSpendAlert } from "./services/ops/spend-alert"
import { startMemoryWatch } from "./services/ops/memory-watch"
import { startImageWorker } from "./services/image-jobs"
import { adminTracesRouter } from "./routes/admin-traces.routes"
import { startTracing, stopTracing } from "./services/tracing"
import { warmRenderGate } from "./services/verify/gates/render"
import { failHeldRuns } from "@/lib/agent/run-store"
import { startRunDispatcher } from "@/lib/agent/dispatcher"
import { errorHandler } from "./middleware/errorHandler"
import { isAllowedOrigin } from "./middleware/origin"

export const app = express()

// Trust reverse proxy (for secure cookies, correct IP headers, etc.)
app.set("trust proxy", 1)

// A project's files or the gallery are hundreds of KB of JSON that shrink about 4x. Only JSON: event streams must go out
// as they're written, and the device proxy gzips its own responses.
app.use(compression({ filter: (_req, res) => String(res.getHeader("content-type") ?? "").includes("application/json") }))

// Mounted ahead of the cors()/cookie-parser/body-parser chain below: this route is
// deliberately called cross-origin by built apps (APK, Expo preview, web/ZIP/GitHub
// exports) with no cookies involved, so it answers its own wildcard CORS (see its
// routes file) rather than going through the cookie-based origin allowlist every other
// route uses. Mounting it first means its OPTIONS preflight is never intercepted by the
// global cors() middleware below.
app.use("/api/app-runtime", appRuntimeRouter)

app.use(
  cors({
    origin: (origin, callback) => {
      if (!origin) return callback(null, true)
      return callback(null, isAllowedOrigin(origin))
    },
    credentials: true,
  })
)

app.use(cookieParser())

// Mount raw-body webhook routes before global json parsers
app.use("/api/publish", publishRouter)
app.use("/api/payments", paymentsWebhookRouter)
app.use("/api/device", deviceReportRouter)

// Global body parsers
app.use(
  express.json({
    limit: "15mb",
    verify: (req, _res, buf) => {
      ;(req as unknown as Record<string, unknown>).rawBody = buf
    },
  })
)
app.use(express.urlencoded({ extended: true, limit: "15mb" }))

// Health check
app.get("/health", (_req, res) => {
  res.json({ ok: true })
})

// Application routes
app.use("/api/auth", authRouter)
app.use("/api/projects", projectsRouter)
app.use("/api/backend-providers", backendProvidersRouter)
app.use("/api/github", githubRouter)
app.use("/api/expo", expoRouter)
app.use("/api/integrations", integrationsRouter)
app.use("/api/app-files", appFilesRouter)
app.use("/api/device", deviceRouter)
app.use("/api/imagekit", imagekitRouter)
app.use("/api/public", publicRouter)
app.use("/api/packages", packagesRouter)
app.use("/api/native-releases", nativeReleasesRouter)
app.use("/api/admin/traces", adminTracesRouter)
app.use("/api/credits", creditsRouter)
app.use("/api/app-ai", appAiRouter)
app.use("/api/store-credentials", storeCredentialsRouter)

// Error handling
app.use(errorHandler)

const PORT = Number(process.env.PORT || 4000)

if (process.env.NODE_ENV !== "test") {
  const server = app.listen(PORT, "0.0.0.0", () => {
    console.log(`Backend server listening on port ${PORT}`)
    warmPool().catch((e) => console.error("warming the database pool failed", e))
    void warmRenderGate()
    // Picks up publish results whose webhook never arrived (services/publish/report-sweeper.ts).
    startReportSweeper()
    startSpendAlert()
    // Records what the builder agent does, for the admin's traces (services/tracing).
    startTracing()
    startMemoryWatch()
    // Generates the seed photos builds queued (services/image-jobs); resumes whatever a restart interrupted.
    startImageWorker()
    // The native packages added to the Tendril app since the built-in catalog, and the daily build for newly approved ones.
    refreshReleased().catch((e) => console.error("loading released native packages failed", e))
    startReleaseScheduler()
    // Starts queued agent runs, a few at a time; runs still waiting from before a restart are picked up here.
    startRunDispatcher()
  })
  attachLiveSockets(server)

  // A deploy or restart: end the runs in flight now so their projects offer Retry straight away.
  for (const signal of ["SIGTERM", "SIGINT"] as const) {
    process.once(signal, () => {
      failHeldRuns()
        .then((n) => n && console.warn(`ended ${n} running agent run(s) for the shutdown; their owners can retry`))
        .catch((e) => console.error("ending agent runs for the shutdown failed", e))
        .then(stopTracing)
        .finally(() => process.exit(0))
    })
  }
}
