// Screen anatomy, checked on the AST: a screen is a fixed header, ONE scrolling body, a fixed footer and floating
// controls, built with the kit's Screen / ListScreen. The mistakes that break that (a list nested in a page that
// already scrolls, a title that scrolls away with the rows, a hand-positioned bottom bar) all look fine to the type
// checker and to the jsdom render gate, which does no layout, so they are caught here, by structure.
//
// Only an *added* violation blocks a file, like the other policy rules, so an app built before this keeps editing.

import ts from "typescript"
import type { Diagnostic } from "@app/shared/verify/types"
import { isUiFile } from "./data-boundary"

type Violation = { code: string; line: number; message: string }

const LISTS = new Set(["FlatList", "SectionList", "VirtualizedList", "FlashList"])
const SCROLLERS = new Set(["ScrollView", "Animated.ScrollView"])
const KIT_ROOTS = new Set(["Screen", "ListScreen"])
// Methods that keep a collection a collection; slice/find/reduce/... end it (a bounded preview, a single record).
const WHOLE_COLLECTION = new Set(["filter", "sort", "toSorted", "toReversed", "reverse", "concat"])

// A width above this, written as a number, overflows the narrowest phones (320pt).
const MAX_FIXED_WIDTH = 300
// What the notch, status bar, home indicator and 44pt tap size look like when copied from one phone as an inset.
const INSET_NUMBERS = new Set([54, 47, 44, 34])
const INSET_KEYS = new Set(["paddingTop", "marginTop", "top", "paddingBottom", "marginBottom", "bottom"])
// Containers that lay their children out one after another: a gradient placed directly in one is a block on its own.
const FLOW = new Set(["Screen", "Stack", "Row", "Section", "Card"])
// How apps name what they draw behind a screen (AuroraBackdrop, GlowBackground).
const BACKDROP = /(Backdrop|Background|Glow|Blooms?)$/
const numeric = (e: ts.Expression | undefined) => (e && ts.isNumericLiteral(e) ? Number(e.text) : undefined)
const isPercent = (e: ts.Expression | undefined) => !!e && ts.isStringLiteralLike(e) && e.text.endsWith("%")

const opening = (n: ts.Node): ts.JsxOpeningLikeElement | undefined => (ts.isJsxElement(n) ? n.openingElement : ts.isJsxSelfClosingElement(n) ? n : undefined)
const tag = (o: ts.JsxOpeningLikeElement) => o.tagName.getText()
const attr = (o: ts.JsxOpeningLikeElement, name: string) => o.attributes.properties.find((a): a is ts.JsxAttribute => ts.isJsxAttribute(a) && a.name.getText() === name)
const tagOf = (n: ts.Node) => {
  const o = opening(n)
  return o ? tag(o) : ""
}
const isFalse = (a: ts.JsxAttribute | undefined) => !!a?.initializer && ts.isJsxExpression(a.initializer) && a.initializer.expression?.kind === ts.SyntaxKind.FalseKeyword
const isVertical = (o: ts.JsxOpeningLikeElement) => !attr(o, "horizontal") || isFalse(attr(o, "horizontal"))

function* ancestors(n: ts.Node) {
  for (let p = n.parent; p; p = p.parent) yield p
}
const enclosing = (n: ts.Node) => [...ancestors(n)].map(opening).filter((o): o is ts.JsxOpeningLikeElement => !!o)

/** The identifier at the bottom of `items.filter(...).sort(...)`, or undefined when the chain ends the collection or isn't one. */
function collectionRoot(e: ts.Expression): ts.Identifier | undefined {
  let cur: ts.Expression = e
  for (;;) {
    if (ts.isParenthesizedExpression(cur)) cur = cur.expression
    else if (ts.isCallExpression(cur) && ts.isPropertyAccessExpression(cur.expression) && WHOLE_COLLECTION.has(cur.expression.name.text)) cur = cur.expression.expression
    else return ts.isIdentifier(cur) ? cur : undefined
  }
}

/** Names that hold a data hook's whole `items`, directly (`const { items } = useTasks()`) or derived by filtering/sorting them. */
function collectionNames(sf: ts.SourceFile): Set<string> {
  const names = new Set<string>()
  const decls: ts.VariableDeclaration[] = []
  const walk = (n: ts.Node) => {
    if (ts.isVariableDeclaration(n)) decls.push(n)
    ts.forEachChild(n, walk)
  }
  walk(sf)
  for (const d of decls) {
    const init = d.initializer
    if (!ts.isObjectBindingPattern(d.name) || !init || !ts.isCallExpression(init) || !ts.isIdentifier(init.expression)) continue
    if (!/^use[A-Z]/.test(init.expression.text) || init.expression.text === "useAuth") continue
    for (const el of d.name.elements) if ((el.propertyName ?? el.name).getText() === "items" && ts.isIdentifier(el.name)) names.add(el.name.text)
  }
  for (let pass = 0; pass < 3; pass++) {
    for (const d of decls) {
      if (!ts.isIdentifier(d.name) || !d.initializer) continue
      let e: ts.Expression = d.initializer
      // useMemo(() => items.filter(...), [...]) is the same value.
      if (ts.isCallExpression(e) && ts.isIdentifier(e.expression) && e.expression.text === "useMemo" && ts.isArrowFunction(e.arguments[0]) && !ts.isBlock(e.arguments[0].body)) e = e.arguments[0].body
      const root = collectionRoot(e)
      if (root && names.has(root.text)) names.add(d.name.text)
    }
  }
  return names
}

const importedComponents = (sf: ts.SourceFile) => {
  const out = new Set<string>()
  for (const s of sf.statements) {
    if (!ts.isImportDeclaration(s) || !ts.isStringLiteral(s.moduleSpecifier) || !s.moduleSpecifier.text.startsWith("@/components/")) continue
    const c = s.importClause
    if (c?.name) out.add(c.name.text)
    if (c?.namedBindings && ts.isNamedImports(c.namedBindings)) for (const e of c.namedBindings.elements) out.add(e.name.text)
  }
  return out
}

/** The file's top-level functions by name, and the default export among them. */
function fileFunctions(sf: ts.SourceFile): { main?: ts.FunctionLikeDeclaration; fns: Map<string, ts.FunctionLikeDeclaration> } {
  const fns = new Map<string, ts.FunctionLikeDeclaration>()
  let main: ts.FunctionLikeDeclaration | undefined
  let exportedName: string | undefined
  for (const s of sf.statements) {
    if (ts.isFunctionDeclaration(s) && s.name) {
      fns.set(s.name.text, s)
      if (s.modifiers?.some((m) => m.kind === ts.SyntaxKind.DefaultKeyword)) main = s
    } else if (ts.isFunctionDeclaration(s) && s.modifiers?.some((m) => m.kind === ts.SyntaxKind.DefaultKeyword)) main = s
    else if (ts.isVariableStatement(s))
      for (const d of s.declarationList.declarations)
        if (ts.isIdentifier(d.name) && d.initializer && (ts.isArrowFunction(d.initializer) || ts.isFunctionExpression(d.initializer))) fns.set(d.name.text, d.initializer)
    if (ts.isExportAssignment(s) && !s.isExportEquals) {
      if (ts.isIdentifier(s.expression)) exportedName = s.expression.text
      else if (ts.isArrowFunction(s.expression) || ts.isFunctionExpression(s.expression)) main = s.expression
    }
  }
  return { main: main ?? (exportedName ? fns.get(exportedName) : undefined), fns }
}

/** What a function returns, one entry per return statement (nested functions excluded). */
function returnsOf(fn: ts.FunctionLikeDeclaration | undefined): ts.Node[] {
  if (!fn?.body) return []
  if (!ts.isBlock(fn.body)) return [unparen(fn.body)]
  const out: ts.Node[] = []
  const walk = (n: ts.Node) => {
    if (ts.isFunctionLike(n)) return
    if (ts.isReturnStatement(n) && n.expression) out.push(unparen(n.expression))
    ts.forEachChild(n, walk)
  }
  walk(fn.body)
  return out
}

/** The element an inline style object belongs to (`<LinearGradient style={{ ... }}>`, also inside a style array), if any. */
function styleOwner(n: ts.ObjectLiteralExpression): string | undefined {
  let p: ts.Node = n.parent
  if (ts.isArrayLiteralExpression(p)) p = p.parent
  if (!ts.isJsxExpression(p) || !ts.isJsxAttribute(p.parent) || p.parent.name.getText() !== "style") return undefined
  return tag(p.parent.parent.parent as ts.JsxOpeningLikeElement)
}

const unparen = (n: ts.Node): ts.Node => (ts.isParenthesizedExpression(n) ? unparen(n.expression) : n)

export function layoutViolations(file: string, code: string): Violation[] {
  const sf = ts.createSourceFile(file, code, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX)
  const out: Violation[] = []
  const isScreenFile = file.startsWith("app/") && !/(^|\/)_layout\.tsx$/.test(file)
  const add = (n: ts.Node, code: string, message: string) => out.push({ code, message, line: sf.getLineAndCharacterOfPosition(n.getStart(sf)).line + 1 })
  const collections = collectionNames(sf)

  const drawsBackdrop = BACKDROP.test(file.replace(/\.tsx?$/, ""))

  const visit = (n: ts.Node) => {
    const o = opening(n)
    if (o) {
      const name = tag(o)
      const above = enclosing(n)
      if (LISTS.has(name) && isVertical(o))
        add(n, "layout_list", `<${name}> must not be written by hand: a screen's list of records is <ListScreen data={...} renderItem={...} keyExtractor={...} header={...}> from "@/kit". It is the one scrolling body, fills the height, and keeps the title, search and filters fixed in header.`)
      if (SCROLLERS.has(name) && isVertical(o) && above.some((a) => (KIT_ROOTS.has(tag(a)) && !(tag(a) === "Screen" && isFalse(attr(a, "scroll")))) || LISTS.has(tag(a)) || (SCROLLERS.has(tag(a)) && isVertical(a))))
        add(n, "layout_scroll", `A vertical <${name}> inside a screen that already scrolls makes two nested scrolls. Put the content directly in <Screen> (it scrolls), or use <Screen scroll={false}> when this is the only scroller.`)
      if (isScreenFile && name === "StickyCTA" && ![...ancestors(n)].some((p) => ts.isJsxAttribute(p) && p.name.getText() === "footer" && KIT_ROOTS.has(tag(p.parent.parent as ts.JsxOpeningLikeElement))))
        add(n, "layout_footer", `<StickyCTA> is the screen's pinned bottom bar: pass it as the footer of the Screen or ListScreen (<Screen footer={<StickyCTA ... />}>), not as a sibling after it.`)
      if (isScreenFile && KIT_ROOTS.has(name) && isFalse(attr(o, "padded")) && (name === "ListScreen" || !isFalse(attr(o, "scroll"))))
        add(n, "layout_padded", `<${name} padded={false}> leaves every section without a screen margin, so the content sits on different edges. Remove it: <Hero rounded={false}> and <HScroll> already reach the screen edges inside the padded screen. (padded={false} is only for a <Screen scroll={false}> that is one full-bleed visual.)`)
      if (name === "LinearGradient" && ts.isJsxSelfClosingElement(n) && ts.isJsxElement(n.parent) && isEmptyBlock(n, n.parent))
        add(n, "layout_empty_gradient", `A gradient with nothing on it reads as an image that failed to load, not as decoration. Remove it, or put it behind the content it belongs to (text or a photo on top of it, or a Hero / StatHero). A welcome or sign-in screen opens with the Wordmark and a big headline, not a colored box.`)
      if (isScreenFile && BACKDROP.test(name) && inScreenFlow(n))
        add(n, "layout_backdrop", `<${name}> is laid out as part of the page, so it takes up empty space and stops at the side margins. Remove it from there, with any box made only to hold it, and pass it to the screen: <Screen backdrop={<${name} />}>, or backdrop="glow" for the kit's own soft light. It then fills the phone edge to edge behind everything.`)
      if (isScreenFile && (name === "KeyboardAvoidingView" || name === "SafeAreaView") && !above.some((a) => tag(a) === "Modal"))
        add(n, "layout_keyboard", `<${name}> isn't needed: Screen and ListScreen already handle the safe areas and keep the footer above the keyboard. Remove it and put the content in <Screen>.`)
    }
    if (ts.isCallExpression(n) && ts.isPropertyAccessExpression(n.expression) && n.expression.name.text === "map" && collections.size) {
      const root = collectionRoot(n.expression.expression)
      const cb = n.arguments[0]
      if (root && collections.has(root.text) && cb && (ts.isArrowFunction(cb) || ts.isFunctionExpression(cb)) && containsJsx(cb.body) && !picks(cb.body) && !enclosing(n).some((a) => tag(a) === "HScroll" || (SCROLLERS.has(tag(a)) && !isVertical(a))))
        add(n, "layout_map", `${root.text}.map draws every record of a collection inside a screen that scrolls as one page, so the header scrolls away with the rows. Draw the collection with <ListScreen data={${root.text}} renderItem={...} keyExtractor={...}>; use .slice(0, n) only for a short preview. Anything above the rows that is more than a title, search and filters (form fields, a summary) goes in its ListHeaderComponent, where it scrolls: in header it stays fixed, and the keyboard hides what does not fit.`)
    }
    if (isScreenFile && ts.isCallExpression(n) && n.expression.getText() === "Dimensions.get")
      add(n, "layout_dimensions", `Dimensions.get reads the window once and never updates. Use useLayout() from "@/kit" (width, size, contentWidth, columns(minTile)).`)
    if (ts.isObjectLiteralExpression(n)) {
      const props = new Map(n.properties.filter(ts.isPropertyAssignment).map((p) => [p.name.getText().replace(/["']/g, ""), p.initializer] as const))
      const pos = props.get("position")
      // A scrim anchored to a photo's bottom edge is how the rules say to put text on a photo, not a hand-made bar.
      if (isScreenFile && pos && ts.isStringLiteralLike(pos) && pos.text === "absolute" && props.has("bottom") && styleOwner(n) !== "LinearGradient")
        add(n, "layout_absolute", `Nothing in a screen is positioned at the bottom by hand: a floating add button is the Screen's fab prop, a persistent bar its dock prop, a pinned action or composer its footer prop.`)
      if (drawsBackdrop && pos && ts.isStringLiteralLike(pos) && pos.text === "absolute" && props.has("borderRadius") && props.has("width"))
        add(n, "layout_hard_glow", `A circle cut out of a gradient has a hard edge, so it reads as a shape in front of the page, not as light behind it. For a glow behind a screen use the kit's own: <Screen backdrop="glow">, with no component of yours. Otherwise fill the parent with LinearGradients that fade to the same color at zero opacity, with no borderRadius.`)
      for (const key of ["width", "minWidth"]) {
        const w = numeric(props.get(key))
        if (w !== undefined && w > MAX_FIXED_WIDTH)
          add(n, "layout_fixed_width", `${key}: ${w} is wider than a 320pt phone. Size from useLayout() (contentWidth, columns), use a percentage or flex, or cap it with maxWidth.`)
      }
      if (numeric(props.get("fontSize")) !== undefined)
        add(n, "layout_font_literal", `A fontSize written by hand does not follow the type scale. Use <Text variant="..."> (largeTitle, title, heading, body, callout, caption, label) or spread t.type.<variant> from useTokens().`)
      if (isScreenFile) {
        for (const [key, value] of props) {
          const inset = numeric(value)
          if (INSET_KEYS.has(key) && inset !== undefined && INSET_NUMBERS.has(inset))
            add(n, "layout_inset_literal", `${key}: ${inset} looks like a safe-area inset copied from one phone. Screen and ListScreen already clear the status bar and home indicator; for a custom component read useSafeAreaInsets().`)
        }
      }
      if (isPercent(props.get("top")) && isPercent(props.get("height")) && [...ancestors(n)].some((p) => ts.isJsxAttribute(p) && tag(p.parent.parent) === "LinearGradient"))
        add(n, "layout_scrim_top", `A gradient with both top and height as percentages only paints a band in the middle of its parent. Pin a scrim to the edge it fades from: { position: "absolute", left: 0, right: 0, bottom: 0, height: "60%" }.`)
    }
    ts.forEachChild(n, visit)
  }
  visit(sf)

  if (isScreenFile) {
    const imported = importedComponents(sf)
    const { main, fns } = fileFunctions(sf)
    // A screen may hand its whole body to a component of the same file (<NoteEditor note={note} />); that one's root counts.
    const rootsOk = (name: string, seen: Set<string>): boolean => {
      if (seen.has(name)) return false
      const returns = returnsOf(fns.get(name)).filter((r) => opening(r) || ts.isJsxFragment(r))
      return returns.length > 0 && returns.every((r) => isRoot(r, new Set([...seen, name])))
    }
    const isRootTag = (name: string, seen: Set<string>) => KIT_ROOTS.has(name) || imported.has(name) || (fns.has(name) && rootsOk(name, seen))
    const isRoot = (node: ts.Node, seen: Set<string>): boolean => {
      const o = opening(node)
      if (o) return isRootTag(tag(o), seen)
      return ts.isJsxFragment(node) && node.children.some((c) => { const co = opening(c); return !!co && isRootTag(tag(co), seen) })
    }
    for (const node of returnsOf(main)) {
      const o = opening(node)
      const ok = isRoot(node, new Set())
      if (!o && !ts.isJsxFragment(node)) continue
      if (!ok) {
        add(node, "layout_root", `The screen's root must be <Screen> or <ListScreen> from "@/kit", not ${o ? `<${tag(o)}>` : "a fragment"}: it owns the safe areas, the scrolling body, the header, the footer and the floating button. Move a fixed top into header, a pinned bottom bar into footer, and drop the wrapper.`)
        break
      }
    }
  }
  return out
}

/** Whether an element is one of the blocks of a page: directly in the Screen (or beside it), or alone in a box that is. */
function inScreenFlow(n: ts.Node): boolean {
  const parent = n.parent
  if (ts.isJsxFragment(parent)) return parent.children.some((c) => KIT_ROOTS.has(tagOf(c)))
  if (!ts.isJsxElement(parent)) return false
  if (KIT_ROOTS.has(tagOf(parent))) return true
  const alone = parent.children.filter((c) => !ts.isJsxText(c) || c.text.trim()).length === 1
  return alone && tagOf(parent) === "View" && inScreenFlow(parent)
}

/** A gradient drawn as a block of its own: the only child of its box, or set straight into a layout container. A progress fill (a style with a width) or a thin rule is not one. */
function isEmptyBlock(g: ts.JsxSelfClosingElement, parent: ts.JsxElement): boolean {
  const style = attr(g, "style")?.initializer
  let fillOrRule = false
  const scan = (n: ts.Node) => {
    if (ts.isObjectLiteralExpression(n))
      for (const p of n.properties)
        if (ts.isPropertyAssignment(p)) {
          const key = p.name.getText().replace(/["']/g, "")
          const h = numeric(p.initializer)
          if (key === "width" || (key === "height" && h !== undefined && h <= 16)) fillOrRule = true
        }
    ts.forEachChild(n, scan)
  }
  if (style) scan(style)
  if (fillOrRule) return false
  const content = parent.children.filter((c) => !(ts.isJsxText(c) && !c.text.trim()))
  return content.length === 1 || FLOW.has(tag(parent.openingElement))
}

function containsJsx(n: ts.Node): boolean {
  if (ts.isJsxElement(n) || ts.isJsxSelfClosingElement(n) || ts.isJsxFragment(n)) return true
  return !!ts.forEachChild(n, (c) => (containsJsx(c) ? true : undefined))
}

/** Rows to choose from in a form ("Paid by"), which scroll with its fields. Sent to a ListScreen, the form went into the fixed header, where the keyboard covered its Save button. */
function picks(n: ts.Node): boolean {
  const o = opening(n)
  if (o && (attr(o, "selected") || attr(o, "checked"))) return true
  return !!ts.forEachChild(n, (c) => (picks(c) ? true : undefined))
}

export function layoutDiagnostics(file: string, code: string, before?: string): Diagnostic[] {
  if (!isUiFile(file)) return []
  const already = before === undefined ? [] : layoutViolations(file, before).map((v) => v.code)
  const out: Diagnostic[] = []
  for (const v of layoutViolations(file, code)) {
    const i = already.indexOf(v.code)
    if (i >= 0) {
      already.splice(i, 1)
      continue
    }
    out.push({ gate: "policy", code: v.code, severity: "error", file, line: v.line, message: v.message })
  }
  return out
}
