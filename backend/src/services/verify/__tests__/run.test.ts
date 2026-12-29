import { describe, expect, it } from "vitest"
import { runChange, type ModelAdapter } from "@/lib/verify/run"
import type { ToolCallLog } from "@/lib/verify/tools"
import type { Workspace } from "@app/shared/verify/types"

const base: Workspace = { files: { "kit/index.tsx": 'export { View as Screen } from "react-native"', "app/home.tsx": 'import { Screen } from "@/kit"\nimport { Text } from "react-native"\nexport default function Home() {\n  return <Screen><Text>Hi</Text></Screen>\n}\n' } }

const okReply = `<intent>Fix the header</intent>\n<file path="app/home.tsx">\nimport { Screen } from "@/kit"\nimport { Text } from "react-native"\nexport default function Home() {\n  return <Screen><Text>Hi</Text></Screen>\n}\n</file>`
const badReply = `<intent>Fix the header</intent>\n<file path="app/home.tsx">\nimport { pad } from "left-pad"\nexport default function Home() {\n  return null\n}\n</file>`

const adapter = (replies: string[]): ModelAdapter => {
  let n = 0
  return async () => ({ text: replies[Math.min(n++, replies.length - 1)], modelMs: 1 })
}

const toolCallAdapter = (replies: ToolCallLog[]): ModelAdapter => {
  let n = 0
  return async () => ({ text: "", toolCalls: replies[Math.min(n++, replies.length - 1)], modelMs: 1 })
}

describe("runChange", () => {
  it("commits on the first attempt when the change passes", async () => {
    const result = await runChange(base, "make it nicer", adapter([okReply]))
    expect(result.state).toBe("committed")
    expect(result.attempts).toHaveLength(1)
    expect(result.attempts[0].ok).toBe(true)
  })

  it("sends a change back when it leaves out a required file, keeping what it did write", async () => {
    const part = `<intent>Add a row</intent>\n<file path="components/Row.tsx">\nimport { Text } from "react-native"\nexport function Row() {\n  return <Text>Row</Text>\n}\n</file>`
    const screen = `<intent>Add the screen</intent>\n<file path="app/search.tsx">\nimport { Row } from "@/components/Row"\nexport default function Search() {\n  return <Row />\n}\n</file>`
    const result = await runChange(base, "add search", adapter([part, screen]), { requiredFiles: ["app/search.tsx"] })
    expect(result.attempts.map((a) => a.failedAt)).toEqual(["parse", undefined])
    expect(result.attempts[0].diagnostics).toContain("doesn't write app/search.tsx")
    expect(result.state).toBe("committed")
    if (result.state === "committed") expect(Object.keys(result.ws.files)).toEqual(expect.arrayContaining(["app/search.tsx", "components/Row.tsx"]))
  }, 30_000)

  it("repairs and commits after two failed attempts", async () => {
    const result = await runChange(base, "make it nicer", adapter([badReply, badReply, okReply]))
    expect(result.state).toBe("committed")
    expect(result.attempts).toHaveLength(3)
    expect(result.attempts[0].ok).toBe(false)
    expect(result.attempts[1].ok).toBe(false)
    expect(result.attempts[2].ok).toBe(true)
  })

  it("gives up after the repair budget and leaves the app unchanged", async () => {
    const result = await runChange(base, "make it nicer", adapter([badReply]), { maxRepairs: 3 })
    expect(result.state).toBe("needs_user")
    if (result.state === "needs_user") expect(result.reason).toBe("exhausted")
    expect(result.attempts).toHaveLength(4)
    expect(result.attempts.every((a) => !a.ok)).toBe(true)
  })

  it("turns to the stronger model once two attempts have failed, or from the start when told to", async () => {
    const asked = async (strong?: boolean) => {
      const seen: (boolean | undefined)[] = []
      const reply = adapter([badReply])
      await runChange(base, "make it nicer", (turns, signal, opts) => (seen.push(opts?.strong), reply(turns, signal, opts)), { maxRepairs: 3, strong })
      return seen.map(Boolean)
    }
    expect(await asked()).toEqual([false, false, true, true])
    expect(await asked(true)).toEqual([true, true, true, true])
  }, 30_000)

  it("reports a broken rule and a type error in the same round", async () => {
    const both = `<intent>Fix the header</intent>\n<file path="app/home.tsx">\nimport { pad } from "left-pad"\nimport { Text } from "react-native"\nexport default function Home() {\n  const n: number = "x"\n  return <Text>{n}</Text>\n}\n</file>`
    const { attempts } = await runChange(base, "make it nicer", adapter([both]), { maxRepairs: 0 })
    expect(attempts[0].diagnostics).toContain("left-pad")
    expect(attempts[0].diagnostics).toContain("not assignable to type 'number'")
  }, 30_000)

  it("asks the user when the model replies with only a question", async () => {
    const question = `<question>Maps aren't supported yet. Want a list of places instead?</question>`
    const result = await runChange(base, "add a map", adapter([question]))
    expect(result.state).toBe("needs_user")
    if (result.state === "needs_user") {
      expect(result.reason).toBe("question")
      expect(result.message).toBe("Maps aren't supported yet. Want a list of places instead?")
    }
    expect(result.attempts).toHaveLength(1)
  })

  it("treats a malformed reply as a parse problem and retries, not a crash", async () => {
    const result = await runChange(base, "make it nicer", adapter(["no tags at all", okReply]))
    expect(result.state).toBe("committed")
    expect(result.attempts[0].failedAt).toBe("parse")
  })

  it("respects VERIFY_DEBUG_FAIL by failing the named gate synthetically", async () => {
    const result = await runChange(base, "make it nicer", adapter([okReply, okReply, okReply]), { debugFail: { gate: "policy", n: 2 } })
    expect(result.state).toBe("committed")
    expect(result.attempts).toHaveLength(3)
    expect(result.attempts[0].failedAt).toBe("policy")
    expect(result.attempts[1].failedAt).toBe("policy")
    expect(result.attempts[2].ok).toBe(true)
  })

  it("commits a tool-calling reply (write_file) the same way as an equivalent tagged reply", async () => {
    const toolCalls: ToolCallLog = [{ name: "write_file", args: { path: "app/home.tsx", content: base.files["app/home.tsx"] } }]
    const result = await runChange(base, "make it nicer", toolCallAdapter([toolCalls]))
    expect(result.state).toBe("committed")
    expect(result.attempts).toHaveLength(1)
    expect(result.attempts[0].ok).toBe(true)
  })

  it("repairs a tool-calling reply after a failed attempt, same as the tagged path", async () => {
    const bad: ToolCallLog = [{ name: "write_file", args: { path: "app/home.tsx", content: 'import { pad } from "left-pad"\nexport default function Home() { return null }\n' } }]
    const good: ToolCallLog = [{ name: "write_file", args: { path: "app/home.tsx", content: base.files["app/home.tsx"] } }]
    const result = await runChange(base, "make it nicer", toolCallAdapter([bad, good]))
    expect(result.state).toBe("committed")
    expect(result.attempts).toHaveLength(2)
    expect(result.attempts[0].ok).toBe(false)
    expect(result.attempts[1].ok).toBe(true)
  })

  it("applies a repair on top of the previous attempt, so a small edit_file patch can fix a new file", async () => {
    const draft = 'import { pad } from "left-pad"\nimport { Screen } from "@/kit"\nimport { Text } from "react-native"\nexport default function Stats() {\n  return <Screen><Text>Stats</Text></Screen>\n}\n'
    const bad: ToolCallLog = [{ name: "write_file", args: { path: "app/stats.tsx", content: draft } }]
    const patch: ToolCallLog = [{ name: "edit_file", args: { path: "app/stats.tsx", hunks: [{ search: 'import { pad } from "left-pad"\n', replace: "" }] } }]
    const result = await runChange(base, "add stats", toolCallAdapter([bad, patch]))
    expect(result.state).toBe("committed")
    if (result.state === "committed") {
      expect(result.ws.files["app/stats.tsx"]).not.toContain("left-pad")
      expect(result.ws.files["app/stats.tsx"]).toContain("export default function Stats()")
      expect(result.changed).toContain("app/stats.tsx")
    }
  })

  it("treats an ask_question tool call the same as a <question> tag", async () => {
    const toolCalls: ToolCallLog = [{ name: "ask_question", args: { question: "Which screen?" } }]
    const result = await runChange(base, "add something", toolCallAdapter([toolCalls]))
    expect(result.state).toBe("needs_user")
    if (result.state === "needs_user") {
      expect(result.reason).toBe("question")
      expect(result.message).toBe("Which screen?")
    }
  })

  it("falls back to tagged-text parsing when the adapter returns no tool calls", async () => {
    const result = await runChange(base, "make it nicer", adapter([okReply]))
    expect(result.state).toBe("committed")
  })
})
