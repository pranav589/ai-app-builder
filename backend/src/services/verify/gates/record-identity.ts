// Two ways of telling records apart that look right in the preview and break with real people: taking a record as the
// signed-in person's own because the names match (two people can be called the same), and changing the case of a
// record's id (ids are short and lowercase in the preview; a backend's are 36 characters, compared exactly).

import ts from "typescript"
import type { Diagnostic } from "@app/shared/verify/types"
import { isUiFile } from "./data-boundary"

const EQUALITY = new Set([ts.SyntaxKind.EqualsEqualsToken, ts.SyntaxKind.EqualsEqualsEqualsToken, ts.SyntaxKind.ExclamationEqualsToken, ts.SyntaxKind.ExclamationEqualsEqualsToken])

type Finding = { code: "identity_by_name" | "record_id_case"; line: number; message: string }

const root = (n: ts.Expression): ts.Expression => (ts.isPropertyAccessExpression(n) || ts.isNonNullExpression(n) || ts.isParenthesizedExpression(n) ? root(n.expression) : n)

/** Names that hold a record: a function's parameters (a list's row in renderItem or filter, a component's props), and one picked out of a list. */
function recordNames(sf: ts.SourceFile): Set<string> {
  const names = new Set<string>()
  const bind = (n: ts.BindingName) => (ts.isIdentifier(n) ? void names.add(n.text) : n.elements.forEach((e) => ts.isBindingElement(e) && bind(e.name)))
  const visit = (n: ts.Node) => {
    if (ts.isParameter(n)) bind(n.name)
    if (ts.isVariableDeclaration(n) && n.initializer && /(\[[^\]]*\]|\.(find|findLast|at)\(.*\))$/s.test(n.initializer.getText(sf)) && !ts.isArrayLiteralExpression(n.initializer)) bind(n.name)
    ts.forEachChild(n, visit)
  }
  visit(sf)
  return names
}

/** What this file calls the signed-in person's name: "user.name", and any variable that is only that. */
function ownNames(sf: ts.SourceFile): (n: ts.Expression) => boolean {
  const users = new Set<string>()
  const aliases = new Set<string>()
  const text = (n: ts.Node) => n.getText(sf).replace(/[?!()\s]/g, "")
  const isName = (n: ts.Expression) => (ts.isIdentifier(n) ? aliases.has(n.text) : [...users].some((u) => text(n) === `${u}.name`))
  const visit = (n: ts.Node) => {
    if (ts.isVariableDeclaration(n) && n.initializer) {
      if (/^useAuth\(\)/.test(n.initializer.getText(sf))) {
        if (ts.isIdentifier(n.name)) users.add(/\.user$/.test(n.initializer.getText(sf)) ? n.name.text : `${n.name.text}.user`)
        else if (ts.isObjectBindingPattern(n.name))
          for (const e of n.name.elements) if ((e.propertyName ?? e.name).getText(sf) === "user") users.add(e.name.getText(sf))
      } else if (ts.isIdentifier(n.name) && isName(n.initializer)) aliases.add(n.name.text)
    }
    ts.forEachChild(n, visit)
  }
  visit(sf)
  return isName
}

function findings(code: string): Finding[] {
  const sf = ts.createSourceFile("screen.tsx", code, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX)
  const records = recordNames(sf)
  const isOwnName = ownNames(sf)
  // Only a record's field: a form's own value is compared with the name to tell whether it changed.
  const isRecordField = (n: ts.Expression) => {
    const from = root(n)
    return ts.isPropertyAccessExpression(n) && ts.isIdentifier(from) && records.has(from.text)
  }
  const out: Finding[] = []
  const lineOf = (n: ts.Node) => sf.getLineAndCharacterOfPosition(n.getStart(sf)).line + 1
  const visit = (n: ts.Node) => {
    if (ts.isBinaryExpression(n) && EQUALITY.has(n.operatorToken.kind) && ((isOwnName(n.left) && isRecordField(n.right)) || (isOwnName(n.right) && isRecordField(n.left))))
      out.push({ code: "identity_by_name", line: lineOf(n), message: `"${n.getText(sf)}" decides whose record this is by name, and two people can have the same one. A record is the signed-in person's own when record.ownerId === user?.id; pass that on (or ownerId) if this data was reshaped on the way.` })
    if (ts.isCallExpression(n) && ts.isPropertyAccessExpression(n.expression) && /^to(Locale)?(Upper|Lower)Case$/.test(n.expression.name.text)) {
      const on = n.expression.expression
      if (ts.isPropertyAccessExpression(on) && on.name.text === "id")
        out.push({ code: "record_id_case", line: lineOf(n), message: `"${n.getText(sf)}" changes a record's id, which must stay exactly as it is: with a backend it is 36 characters, compared exactly, and too long to print. Copy or pass the id unchanged, and show the record's name instead.` })
    }
    ts.forEachChild(n, visit)
  }
  visit(sf)
  return out
}

/** Only what this change added: an app built before the rule keeps editing normally. */
export function recordIdentityDiagnostics(file: string, code: string, before?: string): Diagnostic[] {
  if (!isUiFile(file)) return []
  const had = before === undefined ? [] : findings(before)
  return findings(code)
    .filter((f, i, all) => all.slice(0, i + 1).filter((x) => x.code === f.code).length > had.filter((x) => x.code === f.code).length)
    .map((f) => ({ gate: "policy", severity: "error", file, ...f }))
}
