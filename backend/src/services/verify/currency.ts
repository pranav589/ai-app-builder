// The app's one currency. Every screen is written by its own call, and the menu's prices by another, so a cafe priced
// in rupees showed "$180". The plan names the currency once (manifest app.currency) and the code is made to follow it.

import ts from "typescript"

const ISO = /^[A-Z]{3}$/
const COMMON = ["USD", "INR", "EUR", "GBP", "JPY", "CNY", "KRW", "AUD", "CAD", "SGD", "AED", "BRL", "NGN", "PHP", "IDR", "VND", "TRY", "THB", "CHF", "ZAR"]

/** "₹" for INR: what a PriceTag's prefix shows. */
export const currencySymbol = (currency: string) =>
  new Intl.NumberFormat("en", { style: "currency", currency, currencyDisplay: "narrowSymbol" }).formatToParts(0).find((p) => p.type === "currency")!.value.trim()

const SYMBOLS = new Set([...COMMON.map(currencySymbol), "Rs", "Rs."])

/**
 * `code` with its amounts in `to`: the code given to formatMoney, as text or through a constant of this file, and a
 * PriceTag's symbol. With `from`, only what is in that currency changes (an app switching currencies keeps an amount it
 * shows in another one on purpose). A currency worked out while the app runs is left alone.
 */
export function withCurrency(code: string, to: string, from?: string): string {
  if (!/\bformatMoney\b|\bPriceTag\b|currency/i.test(code)) return code
  const file = ts.createSourceFile("file.tsx", code, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX)
  const isCode = (s: string) => (from ? s === from : ISO.test(s))
  const isSymbol = (s: string) => (from ? s.trim() === currencySymbol(from) : SYMBOLS.has(s.trim()))
  const edits = new Map<number, { end: number; text: string }>()
  const replace = (node: ts.Node, text: string) => {
    if (code.slice(node.getStart(file), node.end) !== text) edits.set(node.getStart(file), { end: node.end, text })
  }
  const constants = new Map<string, ts.StringLiteral>()
  const passed: ts.Node[] = []
  const visit = (node: ts.Node) => {
    if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.initializer) {
      const value = ts.isAsExpression(node.initializer) ? node.initializer.expression : node.initializer
      if (ts.isStringLiteral(value)) {
        constants.set(node.name.text, value)
        // A constant the other files import: they only show its name.
        if (/currency/i.test(node.name.text)) passed.push(value)
      }
    }
    if (ts.isCallExpression(node) && ts.isIdentifier(node.expression) && node.expression.text === "formatMoney" && node.arguments[1]) passed.push(node.arguments[1])
    if (ts.isJsxAttribute(node) && ts.isIdentifier(node.name) && node.name.text === "prefix" && node.initializer) {
      const value = ts.isJsxExpression(node.initializer) ? node.initializer.expression : node.initializer
      if (value && ts.isStringLiteral(value) && isSymbol(value.text) && node.parent.parent.tagName.getText(file) === "PriceTag") replace(value, JSON.stringify(currencySymbol(to)))
    }
    ts.forEachChild(node, visit)
  }
  visit(file)
  for (const node of passed) {
    const value = ts.isIdentifier(node) ? constants.get(node.text) : node
    if (value && ts.isStringLiteral(value) && isCode(value.text)) replace(value, JSON.stringify(to))
  }
  let out = code
  for (const [start, { end, text }] of [...edits].sort(([a], [b]) => b - a)) out = out.slice(0, start) + text + out.slice(end)
  return out
}
