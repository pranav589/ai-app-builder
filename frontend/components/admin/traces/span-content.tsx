"use client"

/** What a span sent and received, laid out to be read. */

type Part = { type?: string; text?: string; image_url?: { url?: string } }
type Message = { role?: string; content?: string | Part[] | null; tool_calls?: { function?: { name?: string; arguments?: string } }[] }
type ToolCall = { name: string; arguments: string }

function parse(text: string): unknown {
  try {
    return JSON.parse(text)
  } catch {
    return text
  }
}

const pretty = (value: unknown) => (typeof value === "string" ? value : JSON.stringify(value, null, 2))

export function Block({ title, text }: { title?: string; text: string }) {
  return (
    <section className="rounded-md border">
      {title && (
        <h4 className="flex justify-between border-b px-3 py-1.5 text-xs font-medium text-muted-foreground">
          <span>{title}</span>
          <span className="tabular-nums">{text.length.toLocaleString()} characters</span>
        </h4>
      )}
      <pre className="max-h-96 overflow-auto px-3 py-2 font-mono text-xs break-words whitespace-pre-wrap">{text}</pre>
    </section>
  )
}

/** A tool call's arguments, with any text in them (a written file) shown as text rather than as escaped JSON. */
function ToolCallBlock({ call }: { call: ToolCall }) {
  const args = parse(call.arguments)
  if (!args || typeof args !== "object") return <Block title={`Tool call: ${call.name}`} text={call.arguments} />
  return (
    <div className="space-y-2">
      {Object.entries(args).map(([key, value]) => (
        <Block key={key} title={`Tool call: ${call.name} · ${key}`} text={pretty(value)} />
      ))}
    </div>
  )
}

export function InputContent({ input }: { input: string[] }) {
  if (!input.length) return <p className="text-muted-foreground">Nothing recorded.</p>
  return (
    <div className="space-y-2">
      {input.map((raw, i) => {
        const message = parse(raw) as Message | string
        if (typeof message !== "object" || !message || !("role" in message)) return <Block key={i} title="Input" text={pretty(message)} />
        const content = Array.isArray(message.content) ? message.content.map((p) => p.text ?? p.image_url?.url ?? pretty(p)).join("\n\n") : (message.content ?? "")
        const calls = (message.tool_calls ?? []).map((c) => `[tool call ${c.function?.name}] ${c.function?.arguments}`)
        return <Block key={i} title={message.role} text={[content, ...calls].filter(Boolean).join("\n\n")} />
      })}
    </div>
  )
}

export function OutputContent({ output, model }: { output: string | null; model: boolean }) {
  if (output === null) return <p className="text-muted-foreground">Nothing recorded.</p>
  const value = parse(output)
  if (!model) return <Block title="Result" text={pretty(value)} />
  const { text, toolCalls } = value as { text?: string; toolCalls?: ToolCall[] }
  return (
    <div className="space-y-2">
      {text && <Block title="Reply" text={text} />}
      {toolCalls?.map((call, i) => <ToolCallBlock key={i} call={call} />)}
      {!text && !toolCalls?.length && <p className="text-muted-foreground">The reply was empty.</p>}
    </div>
  )
}
