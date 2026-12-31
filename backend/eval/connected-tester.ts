// What a hidden check of a connected app does: three neighbours use the book-lending app at once, on their own phones,
// against a private stand-in for its Supabase project. Answers which of LENDING work, so one run both tells whether the
// reported bug is gone and whether a fix broke, or opened up, something else.

import type { LabelStep } from "@app/shared/agent/types"
import type { DataModel } from "@app/shared/app-runtime/data-model-types"
import type { Workspace } from "@app/shared/verify/types"
import { runStep } from "@/lib/verify/flows"
import { getBrowser, phoneSlot } from "@/lib/verify/gates/responsive"
import { openConnectedPhone } from "./connected-phone"
import { SupabaseStandIn, type Person } from "./supabase-stand-in"

export type Ability =
  | "browse shows the neighbours' books"
  | "my shelf holds only my books"
  | "a book I add is on my shelf at once"
  | "a neighbour can ask for it"
  | "the owner sees the request"
  | "accepting it is saved, and the borrower sees it"
  | "a stranger can't read or change the request"
  | "a stranger can't change someone's book"

const person = (digit: string, name: string): Person => ({
  id: `${digit.repeat(8)}-${digit.repeat(4)}-4${digit.repeat(3)}-8${digit.repeat(3)}-${digit.repeat(12)}`,
  name,
  email: `${name.toLowerCase()}@example.com`,
  password: "secret-pass-1",
})
const [MEERA, RAVI, KIRAN] = [person("1", "Meera"), person("2", "Ravi"), person("3", "Kiran")]

/** What someone who isn't in the app's screens can do with the same key and their own sign-in. */
async function reach(project: SupabaseStandIn, who: Person, method: string, path: string, body?: unknown): Promise<unknown[]> {
  const headers = { authorization: `Bearer ${project.session(who).access_token}`, prefer: "return=representation" }
  const out = await project.handle({ method, url: `https://standin.invalid/rest/v1/${path}`, headers, body: body ? JSON.stringify(body) : null })
  const rows = out.status < 300 ? (JSON.parse(out.body || "[]") as unknown) : []
  return Array.isArray(rows) ? rows : [rows]
}

export type Audit = { works: Set<Ability>; problems: Map<Ability, string>; /** Requests the stand-in couldn't answer: a verdict that rests on one isn't a verdict. */ unsupported: string[] }

export async function lendingAudit(ws: Workspace, model: DataModel, routes: Record<string, string>): Promise<Audit> {
  const browser = await getBrowser()
  if (!browser) throw new Error("No browser to check the app in.")
  return phoneSlot(async () => {
    const project = await SupabaseStandIn.create(model, "", [MEERA, RAVI, KIRAN])
    const [meera, ravi] = await Promise.all([MEERA, RAVI].map((p) => openConnectedPhone(browser, ws, project, p)))
    const works = new Set<Ability>()
    const problems = new Map<Ability, string>()
    const judge = async (ability: Ability, test: () => Promise<string | null>) => {
      const problem = await test().catch((e) => (e instanceof Error ? e.message : String(e)))
      if (problem) problems.set(ability, problem)
      else works.add(ability)
    }
    const play = async (phone: typeof meera, ...steps: LabelStep[]) => {
      phone.crashes.length = 0
      for (const step of steps) {
        const problem = (await runStep(phone, step, routes)) ?? (phone.crashes[0] ? `the app crashed: ${phone.crashes[0]}` : null)
        if (problem) return problem
      }
      return null
    }
    try {
      await judge("browse shows the neighbours' books", () => play(meera, { open: "browse" }, { see: "The God of Small Things" }))
      await judge("my shelf holds only my books", async () => (await play(meera, { open: "my-shelf" })) ?? (await meera.page.waitForTimeout(1500), await play(meera, { notSee: "Arundhati Roy" })))
      await judge("a book I add is on my shelf at once", () =>
        play(meera, { open: "my-shelf" }, { tap: "Add book" }, { type: "Quokka Tales", into: "Book title" }, { type: "R. Rao", into: "Author" }, { tap: "Save book" }, { see: "Quokka Tales" })
      )
      const [book] = await project.sql<{ id: string }>("select id from books where title = 'Quokka Tales'")
      if (!book) return { works, problems, unsupported: project.unsupported }
      // Reopened as the app is, so a list that only fails to refresh doesn't hide the rest.
      await judge("a neighbour can ask for it", async () => {
        const problem = await play(ravi, { open: "browse" }, { tap: "Quokka Tales" }, { tap: "Ask to borrow" }, { see: "Request sent" })
        return problem ?? ((await project.sql("select 1 from requests where book = '" + book.id + "'")).length ? null : "nothing was saved")
      })
      await judge("the owner sees the request", () => play(meera, { open: "requests" }, { see: "Ravi" }))
      await judge("a stranger can't read or change the request", async () => {
        const seen = await reach(project, KIRAN, "GET", `requests?select=id&book=eq.${book.id}`)
        const changed = await reach(project, KIRAN, "PATCH", `requests?select=id&book=eq.${book.id}`, { status: "declined" })
        return seen.length || changed.length ? `a stranger ${changed.length ? "changed" : "read"} it` : null
      })
      await judge("a stranger can't change someone's book", async () => ((await reach(project, KIRAN, "PATCH", `books?select=id&id=eq.${book.id}`, { status: "lentOut" })).length ? "a stranger changed it" : null))
      await judge("accepting it is saved, and the borrower sees it", async () => {
        const problem = await play(meera, { open: "requests" }, { tap: "Accept" })
        if (problem) return problem
        await meera.page.waitForTimeout(800)
        const [row] = await project.sql<{ status: string }>(`select status from requests where book = '${book.id}'`)
        if (row?.status !== "accepted") return `the request is still ${row?.status}`
        return play(ravi, { open: "requests" }, { tap: "Accepted" }, { see: "Quokka Tales" })
      })
      return { works, problems, unsupported: project.unsupported }
    } finally {
      await Promise.all([meera, ravi].map((p) => p.context.close().catch(() => {})))
      await project.close()
    }
  })
}
