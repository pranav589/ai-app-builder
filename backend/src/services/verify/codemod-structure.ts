// Canvas reordering and duplicating: rewrites which children JSX containers
// hold, and in what order, by moving and repeating their source text. All of a file's reordering is done in
// one pass over the original source, because element ids are line numbers and
// a move changes them.

import ts from "typescript"

import { sourceEid, splitEid } from "@app/shared/preview/eid"
import type { ElementEdit } from "@app/shared/preview/protocol"
import { parseEid } from "./codemod"

export type StructureEdit = { eid: string; children: NonNullable<ElementEdit["children"]> }

/**
 * `moved` maps the id of every element whose id changed (each one in a copy, too) to its new id.
 * `where` gives an element's id in the new source: none once deleted, and several when elements that shared a line no longer do.
 */
export type StructureResult = { code: string; moved: Record<string, string>; where: (eid: string) => string[] } | { error: string }

/** One child as React counts them, with the span to move: a comment right above an element goes with it. */
type Slot = { start: number; end: number; node: ts.JsxChild }
/** A child as one copy has it ("" for the source's own). */
type Child = { slot: Slot; copy: string }
type Container = { node: ts.JsxElement; copy: string; slots: Slot[]; order: Child[] }

const MOVED_ON = "That part of the screen has changed in the code. Select it again."

function slotsOf(sf: ts.SourceFile, node: ts.JsxElement): Slot[] {
  const slots: Slot[] = []
  let comment: number | null = null
  for (const child of node.children) {
    if (ts.isJsxText(child) && child.containsOnlyTriviaWhiteSpaces) continue
    const start = child.getStart(sf)
    if (ts.isJsxExpression(child) && !child.expression) {
      comment ??= start
      continue
    }
    slots.push({ start: comment ?? start, end: child.getEnd(), node: child })
    comment = null
  }
  return slots
}

function enclosingFunction(node: ts.Node): ts.Node | undefined {
  let n: ts.Node | undefined = node.parent
  while (n && !ts.isFunctionLike(n)) n = n.parent
  return n
}

const inside = (node: ts.Node, slot: Slot) => node.pos >= slot.start && node.end <= slot.end

const indentAt = (code: string, pos: number) => /^[ \t]*/.exec(code.slice(code.lastIndexOf("\n", pos - 1) + 1))![0]

/** Moves `text`'s later lines from one indentation to another. A multi-line template literal's spaces are content, so it's left alone. */
function reindent(text: string, from: string, to: string): string {
  if (from === to || /`[^`]*\n[^`]*`/.test(text)) return text
  return text
    .split("\n")
    .map((line, i) => (i > 0 && line.startsWith(from) ? to + line.slice(from.length) : line))
    .join("\n")
}

/**
 * Gives each edited container the children its edit lists. A child listed by
 * another container moves there; one listed by nobody is deleted; one listed
 * as a copy (see shared/preview/eid.ts) is written again. Refuses rather than
 * guess: when the source no longer has the children the preview showed, or a
 * move would take code away from the variables it uses.
 */
export function applyStructureEdits(code: string, edits: StructureEdit[]): StructureResult {
  const sf = ts.createSourceFile("file.tsx", code, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX)
  const elements: (ts.JsxElement | ts.JsxSelfClosingElement)[] = []
  const visit = (n: ts.Node) => {
    if (ts.isJsxElement(n) || ts.isJsxSelfClosingElement(n)) elements.push(n)
    ts.forEachChild(n, visit)
  }
  visit(sf)
  const lineOf = (n: ts.Node) => sf.getLineAndCharacterOfPosition(n.getStart(sf)).line + 1
  const openingOf = (n: ts.JsxElement | ts.JsxSelfClosingElement) => (ts.isJsxElement(n) ? n.openingElement : n)
  const tagOf = (n: ts.JsxElement | ts.JsxSelfClosingElement) => openingOf(n).tagName.getText(sf)

  const slots = new Map<ts.Node, Slot[]>()
  const found = new Map<string, Container>()
  const containerAt = (eid: string): Container | null => {
    const known = found.get(eid)
    if (known) return known
    const { source, copy } = splitEid(eid)
    const target = parseEid(source)
    const matches = elements.filter((n): n is ts.JsxElement => ts.isJsxElement(n) && lineOf(n) === target?.line && (tagOf(n) === target.tag || tagOf(n).split(".").pop() === target.tag))
    if (matches.length !== 1) return null
    const [node] = matches
    if (!slots.has(node)) slots.set(node, slotsOf(sf, node))
    const c = { node, copy, slots: slots.get(node)!, order: [] }
    found.set(eid, c)
    return c
  }

  const placed: (Child & { into: Container })[] = []
  const isPlaced = (slot: Slot, copy: string) => placed.some((p) => p.slot === slot && p.copy === copy)
  const edited = new Set<Container>()
  for (const edit of edits) {
    const into = containerAt(edit.eid)
    if (!into || into.slots.length !== edit.children.count) return { error: MOVED_ON }
    for (const ref of edit.children.order) {
      const from = containerAt(ref.eid)
      const slot = from?.slots[ref.index]
      if (!from || !slot || isPlaced(slot, from.copy)) return { error: MOVED_ON }
      if (from.node !== into.node && enclosingFunction(from.node) !== enclosingFunction(into.node)) return { error: "That can't move there: it uses data only its own part of the screen has. Ask in chat instead." }
      placed.push({ slot, copy: from.copy, into })
      into.order.push({ slot, copy: from.copy })
    }
    edited.add(into)
  }
  /** The closest placed child around a container: where that goes, the container goes. */
  const around = (c: Container) => placed.filter((p) => p.copy === c.copy && inside(c.node, p.slot)).sort((a, b) => a.slot.end - a.slot.start - (b.slot.end - b.slot.start))[0]
  for (const { into } of placed) {
    const seen = new Set<Container>()
    for (let c: Container | undefined = into; c; c = around(c)?.into) {
      if (seen.has(c)) return { error: "An element can't be moved into itself." }
      seen.add(c)
    }
  }
  // A child taken from a container that wasn't told it's gone would end up in both. A copy's
  // container is only really there when it was copied along; otherwise it just names the child.
  for (const c of found.values()) if (!edited.has(c) && (!c.copy || around(c)) && c.slots.some((s) => isPlaced(s, c.copy))) return { error: MOVED_ON }

  // Each element's start is marked as the text is put together, to read its new line off the result.
  const copies: string[] = []
  const copy = (from: number, to: number, name: string) => {
    if (!copies.includes(name)) copies.push(name)
    let out = ""
    let at = from
    elements.forEach((n, i) => {
      const s = n.getStart(sf)
      if (s < at || s >= to) return
      out += `${code.slice(at, s)}\uE000${i}.${copies.indexOf(name)}\uE001`
      at = s
    })
    return out + code.slice(at, to)
  }

  const open = new Set<Container>()
  const render = (from: number, to: number, name: string): string => {
    const inner = [...edited].filter((c) => c.copy === name && c.node.openingElement.end >= from && c.node.closingElement.getStart(sf) <= to && !open.has(c))
    const outermost = inner.filter((c) => !inner.some((o) => o !== c && o.node.pos <= c.node.pos && o.node.end >= c.node.end)).sort((a, b) => a.node.pos - b.node.pos)
    let out = ""
    let at = from
    for (const c of outermost) {
      // Its props can hold edited elements too, such as a screen's header.
      open.add(c)
      out += render(at, c.node.openingElement.end, name) + children(c)
      at = c.node.closingElement.getStart(sf)
    }
    return out + copy(at, to, name)
  }
  const child = ({ slot, copy: name }: Child): string => {
    const { node } = slot
    // Two siblings can't have the same key; React numbers the ones without.
    const key = name && (ts.isJsxElement(node) || ts.isJsxSelfClosingElement(node)) && openingOf(node).attributes.properties.find((p) => ts.isJsxAttribute(p) && p.name.getText(sf) === "key")
    return key ? render(slot.start, key.pos, name) + render(key.end, slot.end, name) : render(slot.start, slot.end, name)
  }
  const children = (c: Container): string => {
    const body = [c.node.openingElement.end, c.node.closingElement.getStart(sf)] as const
    let out = ""
    if (c.order.length === c.slots.length && c.order.every((o) => o.copy === c.copy && c.slots.includes(o.slot))) {
      // The same children in another order: each goes into another's place, so blank lines stay where they are.
      let at: number = body[0]
      c.slots.forEach((slot, i) => {
        out += copy(at, slot.start, c.copy) + child({ slot: c.order[i].slot, copy: c.copy })
        at = slot.end
      })
      out += copy(at, body[1], c.copy)
    } else {
      // A copy gets a line of its own: next to its original, nothing could tell them apart.
      const multiline = code.slice(...body).includes("\n") || c.order.some((o) => o.copy !== c.copy || code.slice(o.slot.start, o.slot.end).includes("\n"))
      const closing = indentAt(code, c.node.getStart(sf))
      const first = c.slots[0]
      const indent = first && code.slice(body[0], first.start).includes("\n") ? indentAt(code, first.start) : `${closing}  `
      const parts = c.order.map((o) => {
        if (ts.isJsxText(o.slot.node)) return `{${JSON.stringify(o.slot.node.text)}}`
        return reindent(child(o), indentAt(code, o.slot.start), indent)
      })
      const eol = code.includes("\r\n") ? "\r\n" : "\n"
      out = !parts.length ? "" : multiline ? `${parts.map((p) => eol + indent + p).join("")}${eol}${closing}` : parts.join("")
    }
    open.delete(c)
    return out
  }

  const file = parseEid(sourceEid(edits[0].eid))?.file ?? ""
  const moved: Record<string, string> = {}
  /** What each line's elements became, by the line and the copy they're in. */
  const places = new Map<string, { tag: string; line: number }[]>()
  let line = 1
  const out = render(0, code.length, "").replace(/\n|\uE000(\d+)\.(\d+)\uE001/g, (m, i: string | undefined, c: string) => {
    if (i === undefined) {
      line++
      return m
    }
    const n = elements[Number(i)]
    const name = copies[Number(c)]
    const tag = tagOf(n).split(".").pop()!
    const was = `${lineOf(n)}~${name}`
    places.set(was, [...(places.get(was) ?? []), { tag, line }])
    if (name || lineOf(n) !== line) moved[`${file}:${lineOf(n)}:${tag}${name && `~${name}`}`] = `${file}:${line}:${tag}`
    return ""
  })
  const where = (eid: string) => {
    const { source, copy: name } = splitEid(eid)
    const target = parseEid(source)
    const all = places.get(`${target?.line}~${name}`) ?? []
    // The name on screen can differ from the one in the source (an import alias): then only the line says.
    const same = all.filter((p) => p.tag === target?.tag)
    const lines = new Set((same.length ? same : all).map((p) => p.line))
    return [...lines].map((l) => `${target!.file}:${l}:${target!.tag}`)
  }
  return { code: out, moved, where }
}
