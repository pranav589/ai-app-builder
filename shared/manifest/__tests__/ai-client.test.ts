import { describe, expect, it } from "vitest"
import { BACKEND_CALLS_MODULE, NO_BACKEND_FEATURES, type BackendFeatures } from "@app/shared/app-backend/providers"
import { aiClientSource, serverAiDoc, AI_FUNCTION } from "@app/shared/manifest/ai-client"
import { serverSchema } from "@app/shared/manifest/server"
import { typeErrors } from "./type-check"

const server = serverSchema.parse({
  ai: {
    tasks: {
      planMeals: { label: "Plan meals", instructions: "Plan three meals from what is in the fridge.", input: { fridge: "text", people: "number", vegetarian: "boolean", photo: "image" }, sample: { meals: [{ name: "Dal", minutes: 30 }, { name: "Poha", minutes: 15, tip: "Add peanuts" }], note: null } },
      mood: { label: "Mood", instructions: "Name the mood of this journal entry.", input: { entry: "text" }, sample: { mood: "calm", score: 7 } },
    },
    chats: { chef: { label: "Chef", instructions: "You are a friendly home cook.", images: true, sample: "Try a quick dal." } },
  },
})

const USAGE = `
import { runAITask, useAITask, useAIChat, AIError, type PlanMealsResult, type ChatMessage } from "./lib/ai"
export async function run() {
  const plan = await runAITask("planMeals", { fridge: "rice, dal", people: 2, vegetarian: true })
  const first: string = plan.meals[0].name
  const tip: string | undefined = plan.meals[1].tip
  const withPhoto: PlanMealsResult = await runAITask("planMeals", { fridge: "", people: 1, vegetarian: false, photo: "file:///p.jpg" })
  const score: number = (await runAITask("mood", { entry: "A slow Sunday" })).score
  return [first, tip, withPhoto.note, score]
}
export function useScreen() {
  const { run, data, isRunning, error, reset } = useAITask("mood")
  const chat = useAIChat("chef")
  const last: ChatMessage | undefined = chat.messages[chat.messages.length - 1]
  void chat.send("What can I cook?", "file:///fridge.jpg")
  return [run({ entry: "ok" }), data?.mood, isRunning, error instanceof AIError, reset, last?.text, chat.isSending]
}
`

const RUNS_AI: BackendFeatures = { push: false, serverApis: false, ai: true, live: false, rooms: false, roles: false }

describe("lib/ai.ts", () => {
  it.each([
    ["with a backend that runs the AI function", RUNS_AI],
    ["with a backend that doesn't", NO_BACKEND_FEATURES],
    ["without one", undefined],
  ])("type-checks %s, with typed inputs and results", (_name, features) => {
    const source = aiClientSource(server, features)
    expect(typeErrors({ name: "ai", source }, USAGE)).toEqual([])
    expect(source.includes(BACKEND_CALLS_MODULE)).toBe(!!features?.ai)
    expect(source.includes(JSON.stringify(AI_FUNCTION))).toBe(!!features?.ai)
  }, 30_000)

  it("refuses an unknown task or chat, a missing input and a wrong input type", () => {
    const source = aiClientSource(server, RUNS_AI)
    const bad = (call: string) => typeErrors({ name: "ai", source }, `import { runAITask, useAIChat } from "./lib/ai"\nexport const x = ${call}`).length
    expect(bad(`runAITask("nope", {})`)).toBeGreaterThan(0)
    expect(bad(`runAITask("mood", {})`)).toBeGreaterThan(0)
    expect(bad(`runAITask("mood", { entry: 3 })`)).toBeGreaterThan(0)
    expect(bad(`useAIChat("waiter")`)).toBeGreaterThan(0)
  }, 30_000)

  it("tells the coder each task's input and result shape, and nothing when there is no AI", () => {
    const doc = serverAiDoc(server)
    expect(doc).toContain(`- task "planMeals" (Plan meals): run({ fridge: string, people: number, vegetarian: boolean, photo?: string | null }) -> PlanMealsResult`)
    expect(doc).toContain(`- chat "chef" (Chef), photos allowed`)
    expect(serverAiDoc(serverSchema.parse({}))).toBe("")
  })
})
