// A person's phone running a connected app against the stand-in project (supabase-stand-in.ts) instead of the
// creator's real one: their session is already on the phone, and every request the app makes to Supabase is answered
// here. Several people can share one project, which is what "Meera accepts Ravi's request" needs.

import type { Browser, BrowserContext } from "playwright-core"

import { DEVICES } from "@app/shared/preview/devices"
import type { Workspace } from "@app/shared/verify/types"
import { configSource, SUPABASE_CONFIG_PATH } from "@/lib/app-backend/supabase/client/files"
import { openPhone, type Phone } from "@/lib/verify/gates/responsive"
import type { Person, SupabaseStandIn } from "./supabase-stand-in"

const PROFILE = DEVICES.find((d) => d.id === "iphone-16") ?? DEVICES[0]
// ".invalid" never resolves, so a request that isn't answered here goes nowhere.
const PROJECT_URL = "https://standin.invalid"
const SESSION_KEY = "asyncStorage:sb-standin-auth-token"

function onStandIn(ws: Workspace, session: unknown): Workspace {
  const seed = JSON.parse(ws.files["data/seed.json"] ?? "{}") as { settings?: Record<string, unknown> }
  return {
    ...ws,
    files: {
      ...ws.files,
      [SUPABASE_CONFIG_PATH]: configSource(PROJECT_URL, "stand-in"),
      "data/seed.json": JSON.stringify({ ...seed, settings: { ...seed.settings, ...(session ? { [SESSION_KEY]: JSON.stringify(session) } : {}) } }),
    },
  }
}

export async function openConnectedPhone(browser: Browser, ws: Workspace, project: SupabaseStandIn, person: Person | null): Promise<Phone & { crashes: string[]; consoleErrors: string[] }> {
  const crashes: string[] = []
  const consoleErrors: string[] = []
  const answering = {
    newContext: async (options: Parameters<Browser["newContext"]>[0]) => {
      const context = await browser.newContext(options)
      context.on("page", (page) => {
        page.on("pageerror", (e) => crashes.push(e.message))
        page.on("console", (m) => m.type() === "error" && consoleErrors.push(m.text().slice(0, 300)))
      })
      const route = context.route.bind(context)
      // openPhone blocks every request; the last route added is asked first, so ours goes on right after its own.
      context.route = (async (...args: Parameters<BrowserContext["route"]>) => {
        const added = await route(...args)
        await route(`${PROJECT_URL}/**`, async (r) => {
          const req = r.request()
          await r.fulfill(await project.handle({ method: req.method(), url: req.url(), headers: await req.allHeaders(), body: req.postData() }))
        })
        return added
      }) as BrowserContext["route"]
      return context
    },
  } as unknown as Browser
  const phone = await openPhone(answering, onStandIn(ws, person && project.session(person)), PROFILE, false)
  return Object.assign(phone, { crashes, consoleErrors })
}
