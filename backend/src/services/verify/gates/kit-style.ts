// A kit component's `style` is for the values a person sets by hand in the
// canvas. The AI uses the component's variants instead, so screens keep
// following the theme. What's already there stays: the AI may edit around it.

import ts from "typescript"
import { takesStyle } from "@app/shared/preview/kit-props"
import type { Diagnostic } from "@app/shared/verify/types"

// Written with a style of its own from the start (see its props).
const ALLOWED = new Set(["Photo"])

function styledLines(code: string): { name: string; line: number }[] {
  const sf = ts.createSourceFile("file.tsx", code, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX)
  const kit = new Map<string, string>()
  for (const s of sf.statements) {
    const named = ts.isImportDeclaration(s) && ts.isStringLiteral(s.moduleSpecifier) && s.moduleSpecifier.text === "@/kit" ? s.importClause?.namedBindings : undefined
    if (named && ts.isNamedImports(named)) for (const e of named.elements) kit.set(e.name.text, (e.propertyName ?? e.name).text)
  }
  const out: { name: string; line: number }[] = []
  const visit = (n: ts.Node) => {
    if (ts.isJsxOpeningElement(n) || ts.isJsxSelfClosingElement(n)) {
      const name = kit.get(n.tagName.getText(sf))
      if (name && takesStyle(name) && !ALLOWED.has(name) && n.attributes.properties.some((p) => ts.isJsxAttribute(p) && p.name.getText(sf) === "style"))
        out.push({ name, line: sf.getLineAndCharacterOfPosition(n.getStart(sf)).line + 1 })
    }
    ts.forEachChild(n, visit)
  }
  if (kit.size) visit(sf)
  return out
}

export function kitStyleDiagnostics(file: string, code: string, before?: string): Diagnostic[] {
  const styled = styledLines(code)
  const had = before === undefined ? 0 : styledLines(before).length
  if (styled.length <= had) return []
  const { name, line } = styled.at(-1)!
  return [{ gate: "policy", code: "kit_style", severity: "error", file, line, message: `Don't add a style to <${name}>: use its props (variant, tone, gap, padding, align), or a <View> with createStyles for something the kit has no component for. Leave the styles kit components already have as they are: the person set those by hand.` }]
}
