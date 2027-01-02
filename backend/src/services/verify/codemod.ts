// Canvas inline edits (Phase 8, item 3): turns a tap-to-select text/style
// edit into a source change, by rewriting the JSX element's source text
// directly (not re-emitting from the AST, so everything else in the file
// stays byte-for-byte the same). No model call: the result still goes
// through the full change gateway (lib/verify/pipeline.ts) before it's kept.

import ts from "typescript"

import { THEME_COLOR_KEYS } from "@app/shared/app-runtime/theme"
import { takesStyle } from "@app/shared/preview/kit-props"
import type { ElementEdit } from "@app/shared/preview/protocol"
import { isPlatformOwned } from "@app/shared/verify/ownership"

/** Style properties the inline editor may write into source (the key is written as code, so it's a closed list). */
export const EDITABLE_STYLE_KEYS: ReadonlySet<string> = new Set([
  "color", "backgroundColor", "fontSize", "fontWeight", "fontStyle", "textAlign", "lineHeight", "letterSpacing", "textDecorationLine", "position", "left", "top", "right", "bottom", "marginInlineStart", "marginBlockStart", "zIndex",
  "borderRadius", "borderWidth", "borderColor", "borderStyle", "opacity", "width", "height", "minHeight", "gap",
  "padding", "paddingTop", "paddingRight", "paddingBottom", "paddingLeft",
  "margin", "marginTop", "marginRight", "marginBottom", "marginLeft",
  "flexDirection", "justifyContent", "alignItems", "flexWrap", "alignSelf", "flexGrow", "flexShrink", "flexBasis", "overflow",
  "borderTopLeftRadius", "borderTopRightRadius", "borderBottomLeftRadius", "borderBottomRightRadius",
  "shadowColor", "shadowOffset", "shadowOpacity", "shadowRadius", "elevation",
])

/** What moving and resizing on the canvas writes: a kit component takes these on a View around it (placementWrapper). */
const PLACEMENT_KEYS: ReadonlySet<string> = new Set(["position", "left", "top", "right", "bottom", "marginInlineStart", "marginBlockStart", "zIndex", "alignSelf", "width", "flexGrow", "flexShrink", "flexBasis"])

/** Properties whose value may be a theme color: written as `theme.colors.<token>`. */
const COLOR_KEYS: ReadonlySet<string> = new Set(["color", "backgroundColor", "borderColor", "shadowColor"])
const TOKENS: ReadonlySet<string> = new Set(THEME_COLOR_KEYS)

/** Written as bare numbers: React Native takes no units. */
const RN_NUMERIC_KEYS: ReadonlySet<string> = new Set([
  "fontSize", "borderRadius", "borderWidth", "lineHeight", "letterSpacing", "opacity", "gap", "left", "top", "right", "bottom", "marginInlineStart", "marginBlockStart", "zIndex", "minHeight",
  "flexGrow", "flexShrink", "shadowOpacity", "shadowRadius", "elevation",
  "borderTopLeftRadius", "borderTopRightRadius", "borderBottomLeftRadius", "borderBottomRightRadius",
  "padding", "paddingTop", "paddingRight", "paddingBottom", "paddingLeft",
  "margin", "marginTop", "marginRight", "marginBottom", "marginLeft",
])

export type EidTarget = { file: string; line: number; tag: string }

/** "app/(tabs)/home.tsx:42:Text" -> { file, line: 42, tag: "Text" } (preview-runtime/modules.ts makeJsx). */
export function parseEid(eid: string): EidTarget | null {
  const m = /^(.*):(\d+):([^:]+)$/.exec(eid)
  if (!m) return null
  return { file: m[1], line: Number(m[2]), tag: m[3] }
}

type Span = { start: number; end: number; text: string }
type JsxNode = ts.JsxElement | ts.JsxSelfClosingElement

/** JSX text as React renders it: lines trimmed, blank lines dropped, joined with a space. */
function jsxTextValue(raw: string): string {
  if (!raw.includes("\n")) return raw
  return raw
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean)
    .join(" ")
}

/** `text` as JSX child text: written bare when that's safe, else as a {"..."} expression. */
function jsxChild(text: string): string {
  return /[{}<>\n]/.test(text) || text !== text.trim() ? `{${JSON.stringify(text)}}` : text
}

/** `text` as a JSX attribute value. */
function jsxAttr(text: string): string {
  return /["\\\n]/.test(text) ? `{${JSON.stringify(text)}}` : `"${text}"`
}

const stringOf = (e: ts.Expression | undefined): string | null =>
  e && (ts.isStringLiteral(e) || ts.isNoSubstitutionTemplateLiteral(e)) ? e.text : null

/**
 * Where an element's visible text lives in the source, and how to replace
 * it: its one literal child, or (a kit component like <Button label="Save" />)
 * the string prop whose value is the text shown. Null when the text is
 * dynamic or can't be told apart.
 */
function textSpan(sf: ts.SourceFile, node: JsxNode, from: string | undefined, text: string): { span: Span; current: string } | null {
  if (ts.isJsxElement(node)) {
    const kids = node.children.filter((c) => !(ts.isJsxText(c) && c.containsOnlyTriviaWhiteSpaces))
    if (kids.length === 1 && ts.isJsxText(kids[0])) {
      // Keep the surrounding whitespace/newlines: the line count must not change.
      const raw = kids[0].text
      const lead = raw.length - raw.trimStart().length
      const trail = raw.length - raw.trimEnd().length
      const start = kids[0].pos + lead
      return { span: { start, end: start + raw.trim().length, text: jsxChild(text) }, current: jsxTextValue(raw) }
    }
    if (kids.length === 1 && ts.isJsxExpression(kids[0])) {
      const value = stringOf(kids[0].expression)
      if (value !== null) return { span: { start: kids[0].getStart(sf), end: kids[0].getEnd(), text: `{${JSON.stringify(text)}}` }, current: value }
    }
    if (!kids.length && !from) {
      const at = node.openingElement.getEnd()
      return { span: { start: at, end: at, text: jsxChild(text) }, current: "" }
    }
    if (kids.length) return null
  }
  if (from === undefined) return null
  const opening = openingOf(node)
  const matches: Span[] = []
  for (const p of opening.attributes.properties) {
    if (!ts.isJsxAttribute(p) || !p.initializer) continue
    const init = p.initializer
    const value = ts.isStringLiteral(init) ? init.text : ts.isJsxExpression(init) ? stringOf(init.expression) : null
    if (value !== null && value.trim() === from.trim()) matches.push({ start: init.getStart(sf), end: init.getEnd(), text: jsxAttr(text) })
  }
  return matches.length === 1 ? { span: matches[0], current: from } : null
}

/**
 * How to reach the theme from this element's code: the variable a component
 * already holds `useTheme()` in, or one added on the same line as the
 * component's opening brace (line numbers must not move: every element id is
 * a line number). Null when there's no safe way (no useTheme import, a class
 * component...), and the caller writes the color's hex instead.
 */
function themeAccess(sf: ts.SourceFile, node: ts.Node, code: string): { name: string; insert?: Span } | null {
  let fn: ts.FunctionDeclaration | ts.FunctionExpression | ts.ArrowFunction | ts.MethodDeclaration | undefined
  for (let n: ts.Node | undefined = node; n; n = n.parent) if (ts.isFunctionDeclaration(n) || ts.isFunctionExpression(n) || ts.isArrowFunction(n) || ts.isMethodDeclaration(n)) fn = n as typeof fn
  // A class component's method can't hold a hook.
  if (!fn || ts.isMethodDeclaration(fn) || !fn.body || !ts.isBlock(fn.body)) return null
  for (const st of fn.body.statements) {
    if (!ts.isVariableStatement(st)) continue
    for (const d of st.declarationList.declarations) {
      const call = d.initializer
      if (ts.isIdentifier(d.name) && call && ts.isCallExpression(call) && ts.isIdentifier(call.expression) && call.expression.text === "useTheme") return { name: d.name.text }
    }
  }
  let local: string | null = null
  for (const st of sf.statements) {
    if (!ts.isImportDeclaration(st) || !ts.isStringLiteral(st.moduleSpecifier) || st.moduleSpecifier.text !== "@/theme") continue
    const named = st.importClause?.namedBindings
    if (named && ts.isNamedImports(named)) for (const e of named.elements) if ((e.propertyName ?? e.name).text === "useTheme") local = e.name.text
  }
  if (!local) return null
  const body = code.replace(/^import .*$/gm, "")
  const name = !/\btheme\b/.test(body) ? "theme" : !/\bappTheme\b/.test(body) ? "appTheme" : null
  if (!name) return null
  const at = fn.body.getStart(sf) + 1
  return { name, insert: { start: at, end: at, text: ` const ${name} = ${local}();` } }
}

/** The name `local` has where it's imported from, when the import renames it. */
function importedAs(sf: ts.SourceFile, local: string): string | undefined {
  for (const s of sf.statements) {
    const named = ts.isImportDeclaration(s) ? s.importClause?.namedBindings : undefined
    const found = named && ts.isNamedImports(named) ? named.elements.find((e) => e.name.text === local) : undefined
    if (found) return found.propertyName?.text
  }
}

/** The module `name` is imported from. */
function importedFrom(sf: ts.SourceFile, name: string): string | null {
  for (const st of sf.statements) {
    if (!ts.isImportDeclaration(st) || !ts.isStringLiteral(st.moduleSpecifier) || st.importClause?.isTypeOnly) continue
    const named = st.importClause?.namedBindings
    if (named && ts.isNamedImports(named) && named.elements.some((e) => e.name.text === name)) return st.moduleSpecifier.text
  }
  return null
}

const openingOf = (node: JsxNode) => (ts.isJsxElement(node) ? node.openingElement : node)

/** Whether an element is one of the platform's own components (<Button>, <Text> from "@/kit"...). */
function isKit(sf: ts.SourceFile, node: JsxNode): boolean {
  const source = importedFrom(sf, openingOf(node).tagName.getText(sf))
  return !!source?.startsWith("@/") && isPlatformOwned(`${source.slice(2)}/`)
}

/**
 * Placing a kit component: where it goes is written on a <View> around it, on
 * the same line (element ids are line numbers), so its own look isn't part of
 * it. Gives the View an earlier move already added, or the spans that add one.
 */
function placementWrapper(sf: ts.SourceFile, node: JsxNode, props: string): { existing: ts.JsxElement } | { spans: Span[] } {
  const opening = openingOf(node)
  const lineOf = (n: ts.Node) => sf.getLineAndCharacterOfPosition(n.getStart(sf)).line
  const parent = node.parent
  if (ts.isJsxElement(parent) && parent.openingElement.tagName.getText(sf) === "View" && lineOf(parent) === lineOf(node)) {
    if (parent.children.filter((c) => !(ts.isJsxText(c) && c.containsOnlyTriviaWhiteSpaces)).length === 1) return { existing: parent }
  }

  // In a list, React needs the key on the outermost element.
  const key = opening.attributes.properties.find((p) => ts.isJsxAttribute(p) && p.name.getText(sf) === "key")
  const spans: Span[] = [
    { start: node.getStart(sf), end: node.getStart(sf), text: `<View${key ? ` ${key.getText(sf)}` : ""} style={{ ${props} }}>` },
    { start: node.getEnd(), end: node.getEnd(), text: "</View>" },
  ]
  if (!importedFrom(sf, "View")) {
    const first = sf.statements.find(ts.isImportDeclaration)!.getStart(sf)
    spans.push({ start: first, end: first, text: `import { View } from "react-native"; ` })
  }
  return { spans }
}

function applySpans(code: string, spans: Span[]): string {
  let out = code
  for (const s of [...spans].sort((a, b) => b.start - a.start)) out = out.slice(0, s.start) + s.text + out.slice(s.end)
  return out
}

export type CodemodResult = { code: string } | { error: string }

/**
 * Rewrites the JSX element at `target.line` (1-indexed, the line its opening
 * tag starts on) whose tag name is `target.tag`. Returns the new file
 * content, or why the edit can't be applied there safely (e.g. a text edit
 * on an element whose text is dynamic, or several matching elements on that
 * line that can't be told apart). Never edits a different element than the
 * one meant: when in doubt, it refuses.
 */
export function applyElementEdit(
  code: string,
  target: Omit<EidTarget, "file">,
  edit: Pick<ElementEdit, "text" | "style" | "from" | "imageSrc" | "props">
): CodemodResult {
  const sf = ts.createSourceFile("file.tsx", code, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX)

  const onLine: JsxNode[] = []
  const visit = (node: ts.Node) => {
    if (ts.isJsxElement(node) || ts.isJsxSelfClosingElement(node)) {
      const opening = openingOf(node)
      if (sf.getLineAndCharacterOfPosition(opening.getStart(sf)).line + 1 === target.line) onLine.push(node)
    }
    ts.forEachChild(node, visit)
  }
  visit(sf)
  const tagOf = (n: JsxNode) => openingOf(n).tagName.getText(sf)
  // The runtime name can differ from the source tag (an import alias, a
  // forwardRef's displayName), so a lone element on the line still counts,
  // but only for a text-only edit, which the `from` check below verifies.
  let candidates = onLine.filter((n) => tagOf(n) === target.tag || tagOf(n).split(".").pop() === target.tag)
  if (!candidates.length) candidates = onLine.filter((n) => importedAs(sf, tagOf(n)) === target.tag)
  if (!candidates.length && onLine.length === 1 && (edit.from !== undefined || edit.imageSrc !== undefined) && !edit.style) candidates = onLine
  if (!candidates.length && edit.imageSrc !== undefined) candidates = onLine.filter((n) => /image/i.test(tagOf(n)))
  if (!candidates.length) return { error: "That element has moved in the code. Tap it again." }

  if (candidates.length > 1 && edit.imageSrc !== undefined) {
    const imgs = candidates.filter((n) => /image/i.test(tagOf(n)))
    if (imgs.length === 1) candidates = imgs
  }

  const wantsText = edit.text !== undefined
  if (candidates.length > 1 && wantsText && edit.from !== undefined) {
    const from = edit.from.trim()
    candidates = candidates.filter((n) => textSpan(sf, n, edit.from, edit.text!)?.current.trim() === from)
  }
  if (candidates.length !== 1) return { error: "Several elements share that line in the code, so this one can't be edited here. Ask in chat instead." }
  const found = candidates[0]

  const opening = openingOf(found)
  const spans: Span[] = []

  if (wantsText) {
    const t = textSpan(sf, found, edit.from, edit.text!)
    if (!t || (edit.from !== undefined && t.current.trim() !== edit.from.trim())) {
      return { error: "That text comes from data or code, not a fixed string, so it can't be edited here. Ask in chat instead." }
    }
    spans.push(t.span)
  }

  if (edit.imageSrc !== undefined) {
    const srcLiteral = JSON.stringify(edit.imageSrc)
    const sourceAttr = opening.attributes.properties.find(
      (p): p is ts.JsxAttribute =>
        ts.isJsxAttribute(p) && (p.name.getText(sf) === "source" || p.name.getText(sf) === "src")
    )

    if (sourceAttr) {
      if (sourceAttr.name.getText(sf) === "src") {
        if (sourceAttr.initializer) {
          spans.push({ start: sourceAttr.initializer.getStart(sf), end: sourceAttr.initializer.getEnd(), text: srcLiteral })
        } else {
          spans.push({ start: sourceAttr.getStart(sf), end: sourceAttr.getEnd(), text: `src=${srcLiteral}` })
        }
      } else {
        const init = sourceAttr.initializer
        if (init && ts.isJsxExpression(init) && init.expression && ts.isObjectLiteralExpression(init.expression)) {
          const uriProp = init.expression.properties.find(
            (pr): pr is ts.PropertyAssignment =>
              ts.isPropertyAssignment(pr) && (pr.name.getText(sf) === "uri" || (ts.isIdentifier(pr.name) && pr.name.text === "uri"))
          )
          if (uriProp) {
            spans.push({ start: uriProp.initializer.getStart(sf), end: uriProp.initializer.getEnd(), text: srcLiteral })
          } else {
            spans.push({ start: init.getStart(sf), end: init.getEnd(), text: `{{ uri: ${srcLiteral} }}` })
          }
        } else if (init) {
          spans.push({ start: init.getStart(sf), end: init.getEnd(), text: `{{ uri: ${srcLiteral} }}` })
        } else {
          spans.push({ start: sourceAttr.getStart(sf), end: sourceAttr.getEnd(), text: `source={{ uri: ${srcLiteral} }}` })
        }
      }
    } else {
      spans.push({ start: opening.tagName.getEnd(), end: opening.tagName.getEnd(), text: ` source={{ uri: ${srcLiteral} }}` })
    }
  }

  for (const [name, value] of Object.entries(edit.props ?? {})) {
    const text = typeof value === "string" ? `${name}=${JSON.stringify(value)}` : `${name}={${value}}`
    const attr = opening.attributes.properties.find((p) => ts.isJsxAttribute(p) && p.name.getText(sf) === name)
    if (attr) spans.push({ start: attr.getStart(sf), end: attr.getEnd(), text })
    else spans.push({ start: opening.tagName.getEnd(), end: opening.tagName.getEnd(), text: ` ${text}` })
  }

  if (edit.style && Object.keys(edit.style).length) {
    const bad = Object.keys(edit.style).find((k) => !EDITABLE_STYLE_KEYS.has(k))
    if (bad) return { error: `"${bad}" can't be edited here.` }
    // React Native expects a bare number (no unit) for these; everything
    // else (colors, fontWeight, textAlign...) is a string, same as the DOM
    // CSS value the inspector read it from.
    let theme: ReturnType<typeof themeAccess> | undefined
    const literal = (k: string, v: string): string => {
      // "theme:<token>:<hex>": follows the app's theme when it can be reached, else the hex as of now.
      const tok = /^theme:([A-Za-z]+):(#[0-9a-fA-F]{3,8})$/.exec(v)
      if (tok && COLOR_KEYS.has(k) && TOKENS.has(tok[1])) {
        theme ??= themeAccess(sf, found, code)
        if (!theme) return JSON.stringify(tok[2])
        if (theme.insert && !spans.includes(theme.insert)) spans.push(theme.insert)
        return `${theme.name}.colors.${tok[1]}`
      }
      if (k === "shadowOffset") {
        const m = /^(-?\d+(?:\.\d+)?),\s*(-?\d+(?:\.\d+)?)$/.exec(v.trim())
        return m ? `{ width: ${Number(m[1])}, height: ${Number(m[2])} }` : "{ width: 0, height: 0 }"
      }
      if (RN_NUMERIC_KEYS.has(k) || ((k === "width" || k === "height") && /^-?\d+(\.\d+)?px$/.test(v.trim()))) {
        if (/^-?\d+(\.\d+)?(px)?$/.test(v.trim())) return String(parseFloat(v))
      }
      return JSON.stringify(v)
    }
    /** Writes style properties on an opening tag; "" takes one out. Why not, when that can't be done. */
    const write = (opening: ts.JsxOpeningLikeElement, style: [string, string][]): string | null => {
      const values = style.filter(([, v]) => v !== "")
      const props = values.map(([k, v]) => `${k}: ${literal(k, v)}`).join(", ")
      const attr = opening.attributes.properties.find((p): p is ts.JsxAttribute => ts.isJsxAttribute(p) && p.name.getText(sf) === "style")
      if (!attr) {
        if (props) spans.push({ start: opening.tagName.getEnd(), end: opening.tagName.getEnd(), text: ` style={{ ${props} }}` })
        return null
      }
      const init = attr.initializer
      if (!init || !ts.isJsxExpression(init) || !init.expression) return "Couldn't change that element's style."
      const expr = init.expression
      const last = ts.isArrayLiteralExpression(expr) ? expr.elements.at(-1) : expr
      if (last && ts.isObjectLiteralExpression(last)) {
        const existing = new Map(last.properties.filter(ts.isPropertyAssignment).map((p) => [p.name.getText(sf), p]))
        const added: string[] = []
        for (const [k, v] of style) {
          const prop = existing.get(k)
          if (prop && v === "") {
            const comma = /^\s*,[ \t]*/.exec(code.slice(prop.getEnd()))?.[0].length ?? 0
            spans.push({ start: prop.getStart(sf), end: prop.getEnd() + comma, text: "" })
          } else if (prop) spans.push({ start: prop.initializer.getStart(sf), end: prop.initializer.getEnd(), text: literal(k, v) })
          else if (v !== "") added.push(`${k}: ${literal(k, v)}`)
        }
        if (added.length) {
          // Right after the last property (so a trailing comma stays valid), or inside an empty {}.
          const end = last.properties.at(-1)
          // One that's being taken out takes its comma along.
          const gone = end && ts.isPropertyAssignment(end) && style.some(([k, v]) => v === "" && k === end.name.getText(sf))
          if (gone) spans.push({ start: last.getStart(sf) + 1, end: last.getStart(sf) + 1, text: ` ${added.join(", ")},` })
          else if (end) spans.push({ start: end.getEnd(), end: end.getEnd(), text: `, ${added.join(", ")}` })
          else spans.push({ start: last.getEnd() - 1, end: last.getEnd() - 1, text: ` ${added.join(", ")} ` })
        }
      } else if (!props) {
        return null
      } else if (ts.isArrowFunction(expr) || ts.isFunctionExpression(expr)) {
        // A Pressable's style({ pressed }): the change goes on top of what it returns. An array can't hold a function.
        if (ts.isBlock(expr.body)) return "That element's style is worked out by code, so it can't be changed here. Ask in chat instead."
        spans.push({ start: expr.body.getStart(sf), end: expr.body.getEnd(), text: `[${expr.body.getText(sf)}, { ${props} }]` })
      } else {
        // style={styles.foo} (or any other expression): wrap it in an array
        // so the override always wins without needing to understand what it
        // referenced. React Native accepts an array of styles.
        spans.push({ start: expr.getStart(sf), end: expr.getEnd(), text: `[${expr.getText(sf)}, { ${props} }]` })
      }
      return null
    }

    let look = Object.entries(edit.style)
    if (isKit(sf, found)) {
      const place = look.filter(([k]) => PLACEMENT_KEYS.has(k))
      look = look.filter(([k]) => !PLACEMENT_KEYS.has(k))
      const name = tagOf(found)
      if (look.length && !takesStyle(importedAs(sf, name) ?? name)) return { error: "That part draws itself, so its style can't be changed here. Ask in chat instead." }
      if (place.length) {
        const wrapper = placementWrapper(sf, found, place.filter(([, v]) => v !== "").map(([k, v]) => `${k}: ${literal(k, v)}`).join(", "))
        if ("existing" in wrapper) {
          const problem = write(wrapper.existing.openingElement, place)
          if (problem) return { error: problem }
        } else if (place.some(([, v]) => v !== "")) spans.push(...wrapper.spans)
      }
    }
    const problem = look.length ? write(opening, look) : null
    if (problem) return { error: problem }
    // Taking out what was never there, such as a move that was put back before it was saved.
    if (!spans.length && Object.values(edit.style).includes("")) return { code }
  }

  if (!spans.length) return { error: "Nothing to change." }
  return { code: applySpans(code, spans) }
}
