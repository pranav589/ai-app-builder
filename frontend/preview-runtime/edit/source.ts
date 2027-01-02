// What the compiled code says about where elements are written. In it an
// element is a __jsx(...) call that ends its props with its line number.

const CALL = "__jsx("
const LINE = /lineNumber: (\d+)\}/y

/**
 * By line, the outermost element each element on it is written inside, as a
 * number of its own. Elements with the same one come from the same piece of
 * JSX, loops and render functions in it included; a component's own inside doesn't.
 */
export function outermostByLine(code: string): Map<number, number> {
  const found = new Map<number, number>()
  // Every open bracket; "`" is the text of a template, which its `${` leaves for a while.
  const open: { bracket: string; call: boolean }[] = []
  let outermost = 0
  let depth = 0
  for (let i = 0; i < code.length; i++) {
    const c = code[i]
    if (open.at(-1)?.bracket === "`") {
      if (c === "\\") i++
      else if (c === "`") open.pop()
      else if (c === "$" && code[i + 1] === "{") {
        open.push({ bracket: "{", call: false })
        i++
      }
      continue
    }
    if (c === '"' || c === "'") {
      while (++i < code.length && code[i] !== c) if (code[i] === "\\") i++
    } else if (c === "/" && code[i + 1] === "/") i = (code.indexOf("\n", i) + 1 || code.length + 1) - 1
    else if (c === "/" && code[i + 1] === "*") i = (code.indexOf("*/", i) + 1 || code.length)
    else if (c === "`") open.push({ bracket: c, call: false })
    else if (c === "(" || c === "{" || c === "[") {
      const call = c === "(" && code.startsWith(CALL, i + 1 - CALL.length)
      if (call && !depth++) outermost++
      open.push({ bracket: c, call })
    } else if (c === ")" || c === "}" || c === "]") {
      if (open.pop()?.call) depth--
    } else if (c === "l" && depth) {
      LINE.lastIndex = i
      const line = LINE.exec(code)?.[1]
      if (line && !found.has(Number(line))) found.set(Number(line), outermost)
    }
  }
  return found
}
