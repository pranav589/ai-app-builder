import { describe, expect, it } from "vitest"
import { deadControlDiagnostics, deadControls } from "../dead-control"

const names = (state: string, jsx: string, more = "") => deadControls(`export default function S() {\n  ${state}\n  ${more}\n  return <Screen>${jsx}</Screen>\n}\n`).map((d) => d.name)

describe("dead controls", () => {
  it("finds a control whose value nothing reads", () => {
    expect(names(`const [temp, setTemp] = useState("°C")`, `<SegmentedTabs options={["°C", "°F"]} value={temp} onChange={setTemp} />`)).toEqual(["temp"])
    expect(names(`const [on, setOn] = useState(false)`, `<Toggle label="Alert me" value={on} onValueChange={(v) => { Haptics.selectionAsync(); setOn(v) }} />`)).toEqual(["on"])
    expect(names(`const [unit, setUnit] = useState("km")`, `{UNITS.map((u) => <Chip key={u} label={u} selected={u === unit} onPress={() => setUnit(u)} />)}`)).toEqual(["unit"])
    expect(names(`const [on, setOn] = React.useState(false)`, `<Chip label="Dark" selected={on} onPress={() => setOn(!on)} />`)).toEqual(["on"])
  })

  it("leaves alone a value that is shown, used, saved or handed on", () => {
    const tabs = `<SegmentedTabs options={O} value={x} onChange={setX} />`
    expect(names(`const [x, setX] = useState("km")`, `${tabs}<Text>{x === "km" ? km : mi}</Text>`)).toEqual([])
    expect(names(`const [x, setX] = useState("km")`, tabs, `const rows = items.filter((i) => i.kind === x)`)).toEqual([])
    expect(names(`const [x, setX] = useState("km")`, `${tabs}<TripList unit={x} />`)).toEqual([])
    expect(names(`const [on, setOn] = useState(false)`, `<Toggle label="Pro" value={on} onValueChange={(v) => { setOn(v); update({ pro: v }) }} />`)).toEqual([])
    expect(names(`const [x, setX] = useState("")`, `<TextField label="Name" value={x} onChangeText={setX} /><Button label="Save" onPress={() => create({ name: x })} />`)).toEqual([])
    expect(names(`const [x, setX] = useState("")`, `<TextField label="Name" value={x} onChangeText={setX} />`, `const save = () => create({ x })`)).toEqual([])
    // A component of the app's own may do anything with its value.
    expect(names(`const [x, setX] = useState(1)`, `<KpChart value={x} onChange={setX} />`)).toEqual([])
  })

  it("blocks only one the change adds", () => {
    const code = `function S() { const [t, setT] = useState("C"); return <SegmentedTabs options={O} value={t} onChange={setT} /> }`
    expect(deadControlDiagnostics("app/settings.tsx", code).map((d) => d.code)).toEqual(["dead_control"])
    expect(deadControlDiagnostics("app/settings.tsx", code, code)).toEqual([])
    expect(deadControlDiagnostics("hooks/useX.ts", code)).toEqual([])
  })
})
