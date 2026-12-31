// A switch, choice or field whose value nothing uses: it moves when tapped and changes nothing. Generated settings
// screens had them (°C/°F, km/miles, "Alert me"), and nothing about them looks wrong to the type checker or the renderer.
//
// It judges only the plain case: local state read by nothing but the control that sets it. State that is saved, passed on
// or read anywhere else is left alone. Only an *added* one blocks a file, so an app built before it keeps editing normally.

import ts from "typescript"
import type { Diagnostic } from "@app/shared/verify/types"
import { isUiFile } from "./data-boundary"

const CONTROLS = new Set(["Toggle", "Switch", "SegmentedTabs", "Chip", "TimeField", "TextField", "TextInput", "SearchField", "Slider"])
const SHOWS_VALUE = new Set(["value", "selected", "checked", "accessibilityState"])

/** The JSX attribute an expression belongs to, when it is on one of the controls. */
function controlAttribute(n: ts.Node): ts.JsxAttribute | undefined {
  for (let p = n.parent; p; p = p.parent)
    if (ts.isJsxAttribute(p)) return CONTROLS.has(p.parent.parent.tagName.getText()) ? p : undefined
  return undefined
}

/** Whether a handler does nothing but set this state (a tap of haptics aside). */
function onlySets(handler: ts.Node, setter: string): boolean {
  let only = true
  const walk = (n: ts.Node) => {
    if (ts.isCallExpression(n) && n.expression.getText() !== setter && !n.expression.getText().startsWith("Haptics.")) only = false
    ts.forEachChild(n, walk)
  }
  walk(handler)
  return only
}

/** The state variables of this file that only their own control reads. Exported for its own test coverage. */
export function deadControls(code: string): { name: string; line: number }[] {
  const sf = ts.createSourceFile("screen.tsx", code, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX)
  const states: { name: string; setter: string; line: number }[] = []
  const uses = new Map<string, ts.Identifier[]>()
  const visit = (n: ts.Node) => {
    if (ts.isVariableDeclaration(n) && ts.isArrayBindingPattern(n.name) && n.initializer && ts.isCallExpression(n.initializer) && /^(React\.)?useState$/.test(n.initializer.expression.getText())) {
      const [value, setter] = n.name.elements
      if (value && setter && ts.isBindingElement(value) && ts.isBindingElement(setter))
        states.push({ name: value.name.getText(), setter: setter.name.getText(), line: sf.getLineAndCharacterOfPosition(n.getStart(sf)).line + 1 })
    }
    if (ts.isIdentifier(n)) {
      const p = n.parent
      const isName = (ts.isPropertyAccessExpression(p) && p.name === n) || (ts.isPropertyAssignment(p) && p.name === n) || ts.isJsxAttribute(p) || ts.isBindingElement(p)
      if (!isName) uses.set(n.text, [...(uses.get(n.text) ?? []), n])
    }
    ts.forEachChild(n, visit)
  }
  visit(sf)

  return states
    .filter(({ name, setter }) => {
      const reads = uses.get(name) ?? []
      const sets = uses.get(setter) ?? []
      return (
        reads.length > 0 &&
        sets.length > 0 &&
        // `setOn(!on)` reads the value only to flip it.
        reads.every((r) => {
          const a = controlAttribute(r)
          return !!a && (SHOWS_VALUE.has(a.name.getText()) || onlySets(a, setter))
        }) &&
        sets.every((s) => {
          const a = controlAttribute(s)
          return !!a && onlySets(a, setter)
        })
      )
    })
    .map(({ name, line }) => ({ name, line }))
}

export function deadControlDiagnostics(file: string, code: string, before?: string): Diagnostic[] {
  if (!isUiFile(file)) return []
  const already = new Set(before === undefined ? [] : deadControls(before).map((d) => d.name))
  return deadControls(code)
    .filter((d) => !already.has(d.name))
    .map(({ name, line }) => ({
      gate: "policy",
      code: "dead_control",
      severity: "error",
      file,
      line,
      message: `Nothing uses "${name}" but the control that sets it, so using that control changes nothing. Make it work: keep a setting in the app's stored settings and have the screens it is about read it (a unit converts every number shown in it; an alert switch schedules with useReminders from "@/notifications"), a search or filter must narrow what is listed, a field must be saved. If this screen can't make it work, remove the control.`,
    }))
}
