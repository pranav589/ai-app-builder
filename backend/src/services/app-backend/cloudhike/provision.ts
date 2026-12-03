import { Agent, assistant, run as runAgent, system, user, type AgentInputItem } from "@openai/agents"

import { getFastModel, reasoningEffort, reasoningProviderData } from "@/lib/agent/config"
import type { LiveRun } from "@/lib/agent/registry"
import { BACKEND_SERVICE_INFO, type BackendService } from "@app/shared/app-backend/providers"
import type { AppEnv } from "../contract"
import { rawUsageOf, recordModelCall } from "@/lib/usage/record"
import { syncSchema } from "../postgres-data/data"
import { ProvisionError, runProvisionSession } from "../provision-session"
import { getAccess, markRevoked, type CloudHikeAccess } from "./connect"
import { assertPublicEnvTargets } from "./env-targets"
import { CloudHikeRateLimitError, CloudHikeRevokedError, parseEnv, withMcp, type McpSession, type McpTool } from "./mcp"

// The backend agent: sets up CloudHike for a generated app through CloudHike's
// MCP server. The AI gateway doesn't pass tool calls through, so the agent
// works in tagged text (like the planner): it answers with one
// <call tool="...">{args}</call> at a time, this code runs the call and hands
// back the result, until it answers <done>. It only gets tools that can't
// leak secrets or delete anything. The project's keys are then fetched by
// this code (never shown to the AI), stored encrypted, and used to create the
// app's tables.

/** Tools the agent may call. get_environment and SQL tools stay out of the AI's reach. */
const AGENT_TOOLS = ["list_projects", "create_project", "get_project", "deploy_services", "wait_for_services", "get_docs"]
const MAX_STEPS = 16
const RESULT_LIMIT = 6000

/** What each service must put in the project's environment before the app can use it. */
const REQUIRED_ENV: Record<BackendService, string[]> = {
  postgres: ["DATABASE_URL"],
  auth: ["AUTH_URL", "AUTH_PUBLISHABLE_KEY"],
  storage: ["S3_ENDPOINT", "S3_BUCKET", "S3_ACCESS_KEY_ID", "S3_SECRET_ACCESS_KEY"],
  email: [],
  jobs: [],
}

const INSTRUCTIONS = `You are the backend engineer at "Tendril", a platform that builds mobile apps. You set up the CloudHike (cloudhike.dev) backend for one app by calling CloudHike's MCP tools. You act ONLY by calling tools, one per reply; this system runs each call and sends you its result.

Every reply is one short line for the app's creator (under 12 words, present tense, e.g. "Creating the CloudHike project"), followed by EXACTLY ONE of:
<call tool="TOOL_NAME">{ JSON arguments that match the tool's input schema }</call>
<done>{"projectId": "...", "projectName": "...", "services": {"postgres": "ready", ...}, "envArgs": { JSON arguments for get_environment for this project }}</done>
<fail>One plain sentence for the creator saying what blocked the setup and what they can do.</fail>

How to work:
1. If an existing CloudHike project id is given, check it with get_project and reuse it. Otherwise create a project with create_project, named as given (2-40 characters).
2. Deploy exactly the requested services with deploy_services. A service that is already deployed answers "exists": that is fine.
3. Call wait_for_services until every requested service is ready. Each call waits up to 50 seconds; call it again while services are still deploying (at most 6 times in total).
4. Reply <done>. "envArgs" are the arguments get_environment needs for this project (read its input schema below); you never call get_environment yourself.

Rules:
- Copy ids exactly from tool results; never invent them.
- Use only the tools listed below, with arguments that match their schemas.
- If a result says credits are insufficient, a plan limit is reached, or a service failed, reply <fail> with that reason in plain words (for example: "Your CloudHike workspace needs credits to deploy these services. Add credits at cloudhike.dev, then try again.").
- Never ask the creator questions. Never write code.`

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

let engineer: Agent | null = null
function backendAgent() {
  engineer ??= new Agent({
    name: "Backend engineer",
    instructions: INSTRUCTIONS,
    model: getFastModel(),
    modelSettings: { maxTokens: 2000, reasoning: { effort: reasoningEffort() }, providerData: reasoningProviderData() },
  })
  return engineer
}

async function complete(input: AgentInputItem[]) {
  for (let attempt = 1; ; attempt++) {
    const started = Date.now()
    try {
      const result = await runAgent(backendAgent(), input, { maxTurns: 1 })
      recordModelCall(backendAgent(), rawUsageOf(result), Date.now() - started)
      return typeof result.finalOutput === "string" ? result.finalOutput : ""
    } catch (e) {
      if (attempt >= 3) throw e
      await sleep(1500 * attempt)
    }
  }
}

type Step =
  | { kind: "call"; tool: string; args: Record<string, unknown>; note: string }
  | { kind: "done"; result: DoneResult; note: string }
  | { kind: "fail"; reason: string; note: string }
  | { kind: "invalid"; note: string }

type DoneResult = { projectId: string; projectName?: string; services?: Record<string, string>; envArgs?: Record<string, unknown> }

function parseJson(raw: string): Record<string, unknown> | null {
  const text = raw.trim().replace(/^```(?:json)?\s*|\s*```$/g, "")
  try {
    const v = JSON.parse(text || "{}")
    return v && typeof v === "object" && !Array.isArray(v) ? v : null
  } catch {
    return null
  }
}

export function parseStep(raw: string): Step {
  const note = raw.replace(/<(call|done|fail)\b[\s\S]*$/i, "").trim().split("\n")[0]?.slice(0, 120) ?? ""
  const call = /<call\s+tool=["']([\w.-]+)["']\s*>([\s\S]*?)<\/call>/i.exec(raw)
  if (call) {
    const args = parseJson(call[2])
    return args ? { kind: "call", tool: call[1], args, note } : { kind: "invalid", note }
  }
  const done = /<done>([\s\S]*?)<\/done>/i.exec(raw)
  if (done) {
    const result = parseJson(done[1])
    return result && typeof result.projectId === "string" && result.projectId
      ? { kind: "done", result: result as unknown as DoneResult, note }
      : { kind: "invalid", note }
  }
  const fail = /<fail>([\s\S]*?)<\/fail>/i.exec(raw)
  if (fail) return { kind: "fail", reason: fail[1].trim().slice(0, 400), note }
  return { kind: "invalid", note }
}

const describeTools = (tools: McpTool[]) =>
  tools
    .map((t) => `### ${t.name}\n${t.description ?? ""}\nInput schema: ${JSON.stringify(t.inputSchema ?? {})}`)
    .join("\n\n")

class SetupFailed extends Error {}

/** CloudHike project names are 2-40 characters. */
function projectName(appName: string) {
  const name = appName.replace(/[^\p{L}\p{N} ._-]+/gu, " ").replace(/\s+/g, " ").trim().slice(0, 40).trim()
  return name.length >= 2 ? name : "My app"
}

/** The AI's tool loop. Returns the project it set up. */
async function agentLoop(
  session: McpSession,
  goal: { appName: string; existingId: string | null; services: BackendService[] },
  say: (line: string) => void
): Promise<DoneResult> {
  const tools = session.tools.filter((t) => AGENT_TOOLS.includes(t.name))
  const missing = ["create_project", "deploy_services"].filter((n) => !tools.some((t) => t.name === n))
  if (missing.length) throw new Error(`CloudHike MCP is missing tools: ${missing.join(", ")}`)
  const envTool = session.tools.find((t) => t.name === "get_environment")

  const input: AgentInputItem[] = [
    system(`Tools you can call:\n\n${describeTools(tools)}${envTool ? `\n\n### get_environment (you never call it; give its arguments as envArgs)\nInput schema: ${JSON.stringify(envTool.inputSchema ?? {})}` : ""}`),
    user(
      `Set up the backend for the app "${goal.appName}".
Project name to use: "${projectName(goal.appName)}".
Existing CloudHike project id: ${goal.existingId ?? "none, create a new project"}.
Services to deploy: ${goal.services.join(", ")}.`
    ),
  ]

  let invalid = 0
  for (let step = 0; step < MAX_STEPS; step++) {
    const raw = await complete(input)
    input.push(assistant(raw))
    const s = parseStep(raw)
    if (s.note) say(s.note)

    if (s.kind === "done") return s.result
    if (s.kind === "fail") throw new SetupFailed(s.reason)
    if (s.kind === "invalid") {
      if (++invalid >= 3) throw new Error("The backend agent didn't follow the protocol.")
      input.push(user('That reply had no valid tag. Reply with one short line and exactly one <call tool="...">{json}</call>, <done>{json}</done> or <fail>...</fail>.'))
      continue
    }
    if (!AGENT_TOOLS.includes(s.tool) || !tools.some((t) => t.name === s.tool)) {
      input.push(user(`The tool "${s.tool}" isn't available. Use one of: ${tools.map((t) => t.name).join(", ")}.`))
      continue
    }
    const res = await session.call(s.tool, s.args)
    const text = res.text.length > RESULT_LIMIT ? `${res.text.slice(0, RESULT_LIMIT)}\n…(truncated)` : res.text
    input.push(user(`Result of ${s.tool}${res.isError ? " (error)" : ""}:\n<result>\n${text || "(empty)"}\n</result>`))
  }
  throw new Error("The backend agent ran out of steps.")
}

/** Reads the project's environment: get_environment over MCP, then the REST API. */
async function fetchEnv(access: CloudHikeAccess, session: McpSession, done: DoneResult): Promise<AppEnv> {
  if (session.tools.some((t) => t.name === "get_environment")) {
    const res = await session.call("get_environment", done.envArgs ?? { projectId: done.projectId })
    if (!res.isError) {
      const env = parseEnv(res.text)
      if (Object.keys(env).length) return env
    }
  }
  const res = await fetch(`${access.apiUrl}/projects/${encodeURIComponent(done.projectId)}/env`, {
    headers: { authorization: `Bearer ${access.token}` },
    cache: "no-store",
    signal: AbortSignal.timeout(20_000),
  })
  if (res.status === 401) throw new CloudHikeRevokedError()
  if (!res.ok) return {}
  return parseEnv(await res.text())
}

function missingEnv(env: AppEnv, services: BackendService[]) {
  return services.flatMap((s) => REQUIRED_ENV[s].filter((k) => !env[k]).map((k) => `${BACKEND_SERVICE_INFO[s].label} (${k})`))
}

/**
 * Sets up (or repairs) the CloudHike backend of an app: project, services,
 * credentials. Safe to run again: everything it does is idempotent.
 */
export async function runBackendSetup(run: LiveRun, projectId: string, userId: string, services: BackendService[]) {
  await runProvisionSession({
    providerId: "cloudhike",
    label: "CloudHike",
    run,
    projectId,
    services,
    syncSchema,
    setup: async ({ appName, previous, say, remember }) => {
      const access = await getAccess(userId)
      if (!access) throw new ProvisionError("I couldn't reach your CloudHike account. Connect it again from **Connect Backend**, then I'll finish the setup.", true)
      try {
        return await withMcp(access, async (session) => {
          const done = await agentLoop(session, { appName, existingId: previous?.externalProjectId ?? null, services }, say)
          await remember(done.projectId, done.projectName ?? appName)

          // Variables appear once each service is ready; give slow ones a little longer.
          say("Collecting the project's connection settings")
          let env: AppEnv = {}
          for (let i = 0; i < 4; i++) {
            env = await fetchEnv(access, session, done)
            if (!missingEnv(env, services).length) break
            await sleep(8000)
          }
          const missing = missingEnv(env, services)
          if (missing.length) throw new SetupFailed(`These services aren't ready on CloudHike yet: ${missing.join(", ")}. Try again in a minute.`)
          // The setup connects to these next (to create the tables), so refuse before it does.
          await assertPublicEnvTargets(env).catch((e) => {
            throw new SetupFailed(e instanceof Error ? e.message : "CloudHike returned connection settings I can't use.")
          })
          return { externalProjectId: done.projectId, externalProjectName: done.projectName ?? appName, env }
        })
      } catch (e) {
        if (e instanceof CloudHikeRevokedError) {
          await markRevoked(userId)
          throw new ProvisionError("CloudHike no longer accepts this connection (it may have been disconnected in your CloudHike settings). Connect your account again to finish the setup.", true)
        }
        if (e instanceof SetupFailed || e instanceof CloudHikeRateLimitError) throw new ProvisionError(e.message)
        throw e
      }
    },
  })
}
