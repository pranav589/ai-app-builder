import type { Request, Response, NextFunction } from "express"
import { parseServices } from "@app/shared/app-backend/providers"
import { beginConnectState, readConnectState, STATE_COOKIE } from "../services/app-backend/connect-state"
import { disconnectBackend, getBackendStatus, handlePreviewDataOp } from "../services/app-backend/backend.service"
import { getProvider } from "../services/app-backend/registry"
import { ConnectError } from "../services/app-backend/types"
import { connectOriginOf, connectReturnUrl, FRONTEND_URL } from "../services/frontend-url"
import { COOKIE_DOMAIN } from "../services/session"

const COOKIE_PATH = "/api/backend-providers"

export async function connect(req: Request, res: Response, next: NextFunction) {
  try {
    const provider = getProvider(req.params.provider)
    const projectId = String(req.query.projectId || "")
    const origin = connectOriginOf(req.query.from)
    const services = parseServices(provider.id, req.query.services)
    // Back to the workspace (which then sets the app's backend up) or to Integrations, with the outcome in the query.
    const back = (q: Record<string, string>) => connectReturnUrl(projectId, origin, { provider: provider.id, ...q })

    if (!provider.connect.isConfigured()) {
      res.redirect(303, back({ backend: "error", reason: "not_configured" }))
      return
    }

    if (req.query.reconnect !== "1" && (await provider.connect.hasConnection(req.user!.id))) {
      res.redirect(303, back({ backend: "connected", services: services.join(",") }))
      return
    }

    const { nonce, cookie, maxAge } = beginConnectState(req.user!.id, projectId, provider.id, services, origin)
    res.cookie(STATE_COOKIE, cookie, { httpOnly: true, secure: req.secure, sameSite: "lax", path: COOKIE_PATH, domain: COOKIE_DOMAIN, maxAge: maxAge * 1000 })
    res.redirect(303, provider.connect.authorizeUrl(nonce))
  } catch (err) {
    next(err)
  }
}

export async function callback(req: Request, res: Response, next: NextFunction) {
  try {
    const provider = getProvider(req.params.provider)
    const raw = req.cookies?.[STATE_COOKIE]
    res.clearCookie(STATE_COOKIE, { path: COOKIE_PATH, domain: COOKIE_DOMAIN })

    if (!req.user) {
      res.redirect(303, `${FRONTEND_URL}/`)
      return
    }

    const state = readConnectState(raw, String(req.query.state || ""), req.user.id, provider.id)
    if (!state) {
      res.redirect(303, `${FRONTEND_URL}/?backend=expired`)
      return
    }
    const back = (q: Record<string, string>) => connectReturnUrl(state.p, state.o, { provider: provider.id, ...q })

    if (req.query.error) {
      res.redirect(303, back({ backend: "error", reason: req.query.error === "access_denied" ? "denied" : "failed" }))
      return
    }

    const code = String(req.query.code || "")
    if (!code) {
      res.redirect(303, back({ backend: "error", reason: "failed" }))
      return
    }

    try {
      await provider.connect.complete(req.user.id, code, String(req.query.state))
    } catch (e) {
      console.error(`${provider.id} connect failed`, e instanceof ConnectError ? e.code : e)
      const code = e instanceof ConnectError ? e.code : ""
      const reason = code === "invalid_grant" ? "expired" : code === "invalid_client" ? "not_configured" : "failed"
      res.redirect(303, back({ backend: "error", reason }))
      return
    }

    res.redirect(303, back({ backend: "connected", services: state.s.join(",") }))
  } catch (err) {
    next(err)
  }
}

export async function getBackend(req: Request, res: Response, next: NextFunction) {
  try {
    res.json(await getBackendStatus(req.user!.id, String(req.params.projectId || "")))
  } catch (err) {
    next(err)
  }
}

export async function deleteBackend(req: Request, res: Response, next: NextFunction) {
  try {
    const converted = await disconnectBackend(req.user!.id, String(req.params.projectId || ""), req.body?.forgetAccount === true)
    res.json({ ok: true, ...converted })
  } catch (err) {
    next(err)
  }
}

export async function postBackendData(req: Request, res: Response, next: NextFunction) {
  try {
    const projectId = String(req.params.projectId || "")
    const session = String(req.headers["x-app-session"] || "")
    res.json(await handlePreviewDataOp(projectId, req.body, session, FRONTEND_URL))
  } catch (err) {
    next(err)
  }
}
