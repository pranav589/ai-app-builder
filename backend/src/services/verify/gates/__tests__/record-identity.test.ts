import { describe, expect, it } from "vitest"
import { recordIdentityDiagnostics } from "../record-identity"

const FILE = "app/chat.tsx"
const screen = (setup: string, jsx: string) => `export default function S() {\n  const { user } = useAuth()\n  ${setup}\n  return <Screen>${jsx}</Screen>\n}\n`
const codes = (code: string, before?: string, file = FILE) => recordIdentityDiagnostics(file, code, before).map((d) => d.code)

describe("whose record it is", () => {
  it("is never decided by name", () => {
    expect(codes(screen("", `{messages.map((m) => <Bubble mine={m.senderName === user?.name} />)}`))).toEqual(["identity_by_name"])
    expect(codes(screen("const me = user?.name", `{messages.map((m) => <Bubble mine={me === m.senderName} />)}`))).toEqual(["identity_by_name"])
    expect(codes(screen("const last = msgs[0]\n  const unread = last.senderName !== user!.name", ""))).toEqual(["identity_by_name"])
    expect(codes(`export function Row({ message }) {\n  const auth = useAuth()\n  return message.by === auth.user?.name ? <A /> : <B />\n}`, undefined, "components/Row.tsx")).toEqual(["identity_by_name"])
  })

  it("may be decided by owner, and the name used for anything else", () => {
    expect(codes(screen("", `{messages.map((m) => <Bubble mine={m.ownerId === user?.id} />)}`))).toEqual([])
    expect(codes(screen("const [form, setForm] = useState({ name: '' })", `<Button disabled={form.name === user?.name} />`))).toEqual([])
    expect(codes(screen("const [name, setName] = useState('')", `<Button disabled={name === user?.name} />`))).toEqual([])
    expect(codes(screen("const send = () => create({ senderName: user?.name ?? 'Me' })", ""))).toEqual([])
  })
})

describe("a record's id", () => {
  it("keeps its case", () => {
    expect(codes(screen("", `<Chip label={group.id.toUpperCase()} />`))).toEqual(["record_id_case"])
    expect(codes(screen("", `<Text>{order.id.slice(-6).toUpperCase()} {name.toUpperCase()}</Text>`))).toEqual([])
  })
})

it("leaves an app built before the rule alone, but not what is added to it", () => {
  const old = screen("", `<Chip label={group.id.toUpperCase()} />`)
  expect(codes(old, old)).toEqual([])
  expect(codes(old.replace("<Chip", "<Chip label={task.id.toLowerCase()} /><Chip"), old)).toHaveLength(1)
  expect(codes(old, undefined, "hooks/useGroups.ts")).toEqual([])
})
