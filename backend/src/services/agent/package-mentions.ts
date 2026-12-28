// Packages a person named outright: an npmjs.com link or an "npm install ..." line. Found in the message itself, so
// they are added whichever way the message is handled (the fast router, the planner, an edit on a picked screen) and
// don't depend on the model remembering to list them.

const NAME = "(?:@[a-z0-9][a-z0-9._-]*\\/)?[a-z0-9][a-z0-9._-]*"
const LINK = new RegExp(`npmjs\\.com\\/package\\/(${NAME})`, "gi")
const COMMAND = new RegExp(`\\b(?:npm|yarn|pnpm|bun|npx expo)\\s+(?:i|install|add)\\s+((?:(?:-[\\w-]+|${NAME}(?:@[\\w.^~-]+)?)\\s*)+)`, "gi")

// The command's names end at the first ordinary word: "npm install dayjs and use it" must not install "and" or "use"
// (both are real packages on npm). Punctuation ends them too.
const STOP = new Set(["and", "then", "also", "to", "for", "so", "with", "in", "on", "it", "use", "using", "plus", "or", "but", "make", "add", "show", "the", "a", "an", "please", "into", "from", "my", "this", "that"])

function commandNames(list: string): string[] {
  const names: string[] = []
  for (const raw of list.trim().split(/\s+/)) {
    const word = raw.toLowerCase()
    if (word.startsWith("-")) continue
    if (STOP.has(word)) break
    names.push(word)
  }
  return names
}

// "using date-fns", "with dayjs library": a name after a using-word. A hyphenated, scoped or dotted name is clearly a
// package; a plain word ("using state") only counts next to "library"/"package", so ordinary English isn't installed.
// The installer checks the registry and reports unknown names in the chat.
const USING = new RegExp(`\\b(?:using|use|with|via)\\s+(?:the\\s+)?(${NAME})(?:\\s+(?:library|package|lib|module|npm))?`, "gi")
const CLEAR = /[-./@]/
const KIND = /\s(?:library|package|lib|module|npm)$/i

function namedInWords(text: string): string[] {
  const names: string[] = []
  for (const m of text.matchAll(USING)) {
    // A sentence's full stop is not part of the name: "pay with payments." would otherwise look dotted, like a package.
    const name = m[1].toLowerCase().replace(/[._-]+$/, "")
    if (name.length >= 3 && (CLEAR.test(name) || KIND.test(m[0]))) names.push(name)
  }
  return names
}

export function packagesInMessage(text: string): string[] {
  const found = new Set<string>()
  for (const m of text.matchAll(LINK)) found.add(m[1].toLowerCase())
  for (const m of text.matchAll(COMMAND)) for (const word of commandNames(m[1])) found.add(word)
  const names = new Set([...found].map((f) => f.replace(/(?!^)@.*$/, "")))
  for (const word of namedInWords(text)) if (!names.has(word)) found.add(word)
  return [...found].slice(0, 5)
}
