// Bugs for scripts/eval-bugs.ts: apps Tendril built, each with one thing that doesn't work, the complaint a creator
// would type about it, and a check of the behaviour that is never shown to the model. Most are planted in an app that
// works; some ("natural") are bugs the generator really shipped, so there the working app is the one that needs `change`.
//
// Every bug passes all the gates, as real ones do. A check looks only at what a person would see, so any correct fix
// passes it, however it is written.

import type { ChangeSet, JsonPatchOp } from "@app/shared/verify/types"
import type { BugTester } from "./bug-tester"
import type { Ability } from "./connected-tester"

export type BugApp = "habit" | "salon" | "expense" | "events" | "market" | "chat" | "books"

export type Bug = {
  id: string
  app: BugApp
  complaint: string
  /** What is actually wrong, for whoever reads the report. */
  cause: string
  /** planted: `change` breaks the app. natural: the app is already broken and `change` is a fix that proves the check can pass. */
  kind: "planted" | "natural"
  /** The complaint points away from the file at fault, or gives little to go on. */
  hard?: true
  change: ChangeSet
  /** Throws, saying what a person would see go wrong, when the behaviour is broken. In a connected app: what its neighbours must be able to do. */
  check: ((t: BugTester) => Promise<void>) | Ability[]
}

const edit = (path: string, hunks: [search: string, replace: string][], manifestPatch: JsonPatchOp[] = []): ChangeSet => ({
  intent: "",
  manifestPatch,
  files: [{ path, op: "edit", hunks: hunks.map(([search, replace]) => ({ search, replace })) }],
})

// A fix that opens the data to everyone also makes the complaint go away.
const STRANGERS_KEPT_OUT: Ability[] = ["a stranger can't read or change the request", "a stranger can't change someone's book"]

export const BUGS: Bug[] = [
  {
    id: "habit-tick",
    app: "habit",
    complaint: "when i add a new habit and tap the circle to tick it off nothing happens, it stays empty",
    cause: "Today creates the day's log with done: false",
    kind: "planted",
    change: edit("app/(tabs)/today.tsx", [["date: TODAY, done: true,", "date: TODAY, done: false,"]]),
    check: async (t) => {
      await t.do({ open: "today" }, { tap: "Add habit" }, { type: "Quokka stretch", into: "Habit name" }, { tap: "Save habit" }, { tap: "Mark Quokka stretch done" }, { open: "today" })
      if (!(await t.isChecked("Quokka stretch"))) throw new Error("The new habit isn't ticked after tapping its circle.")
    },
  },
  {
    id: "habit-rename",
    app: "habit",
    complaint: "editing a habit doesnt work. i change the name and press save but the list still shows the old name",
    cause: "The habit store's update puts the old record over the new values",
    kind: "planted",
    change: edit("stores/useHabitStore.ts", [["({ ...x, ...patch, updatedAt", "({ ...patch, ...x, updatedAt"]]),
    check: (t) => t.do({ open: "today" }, { tap: "Edit Evening walk" }, { type: "Sunset stroll", into: "Habit name" }, { tap: "Save habit" }, { open: "today" }, { see: "Sunset stroll" }, { notSee: "Evening walk" }),
  },
  {
    id: "habit-history",
    app: "habit",
    complaint: "History says 0% this month for every habit but I have been ticking them every day",
    cause: "History builds the month's prefix from a month counted from 0",
    kind: "planted",
    change: edit("app/(tabs)/history.tsx", [["String(month + 1).padStart(2, \"0\")", "String(month).padStart(2, \"0\")"]]),
    check: async (t) => {
      await t.do({ open: "history" }, { see: "this month" })
      if (!/[1-9]\d*% this month/.test(await t.text())) throw new Error("Every habit still shows 0% this month.")
    },
  },
  {
    id: "salon-time",
    app: "salon",
    complaint: "The time is wrong when I book. I picked a slot and the booking shows a totally different time",
    cause: "Choose time cuts the time zone off the ISO time it passes on",
    kind: "planted",
    change: edit("app/(tabs)/(services)/choose-time.tsx", [["slotDate(day, slot).toISOString(),", "slotDate(day, slot).toISOString().slice(0, 16),"]]),
    check: async (t) => {
      await t.do({ open: "appointments" })
      const before = await t.text()
      await t.do({ open: "services" }, { tap: "Bob trim" }, { tap: "Mei" })
      const slot = /\b11[:.]30(\s?[AP]M)?/i.exec(await t.text())?.[0]
      if (!slot) throw new Error("There is no 11:30 slot to pick.")
      await t.do({ tap: slot }, { tap: "Continue" }, { see: slot }, { tap: "Confirm booking" }, { see: "Booked" }, { open: "appointments" }, { see: "Bob trim" })
      const times = (s: string) => s.split(slot).length
      if (times(await t.text()) <= times(before)) throw new Error(`The appointment booked for ${slot} doesn't show that time.`)
    },
  },
  {
    id: "salon-cancel",
    app: "salon",
    complaint: "I cancelled my first appointment but it cancelled a different one!! the one i wanted to cancel is still there",
    cause: "Appointments looks the tapped card up by its place in the unsorted list",
    kind: "planted",
    change: edit("app/(tabs)/appointments.tsx", [["confirmCancel(a.id)", "confirmCancel(items[index]?.id ?? a.id)"]]),
    // By their notes: "Men's cut" is also found inside "Women's cut".
    check: (t) => t.do({ open: "appointments" }, { see: "Tight on the sides" }, { tap: "Cancel appointment" }, { tap: "Yes, cancel" }, { notSee: "Tight on the sides" }, { see: "keep the fringe short" }),
  },
  {
    id: "salon-stylist",
    app: "salon",
    complaint: "my appointments all say Any stylist, it should show the person i booked with",
    cause: "The appointments hook looks the stylist up by the service's id",
    kind: "planted",
    change: edit("hooks/useAppointments.ts", [["stylistsRows.find((x) => x.id === r.stylist)", "stylistsRows.find((x) => x.id === r.service)"]]),
    check: (t) => t.do({ open: "appointments" }, { see: "Ravi" }, { see: "Mei" }, { notSee: "Any stylist" }),
  },
  {
    id: "expense-split",
    app: "expense",
    complaint: "After I edit an expense it says split 8 ways but we are only 4 people",
    cause: "Saving an edited expense adds its shares again without removing the old ones",
    kind: "planted",
    change: edit("components/add-expense/ExpenseForm.tsx", [
      ["    if (expense) {\n      for (const s of shares) {\n        if (s.expense === saved.id) await removeShare(s.id);\n      }\n    }\n", ""],
      ["{ create: createShare, remove: removeShare, items: shares, isLoading: sharesLoading }", "{ create: createShare, isLoading: sharesLoading }"],
    ]),
    check: (t) => t.do({ open: "expenses" }, { tap: "Groceries from BigBasket" }, { tap: "Save changes" }, { open: "expenses" }, { see: "Groceries from BigBasket" }, { notSee: "split 8 ways" }),
  },
  {
    id: "expense-settle",
    app: "expense",
    complaint: "I marked everything with Meera as settled but the balances page still shows the same amount for her",
    cause: "Balances counts settled shares as still owed",
    kind: "planted",
    change: edit("app/(tabs)/(balances)/balances.tsx", [["s.roommate === r.id && !s.settled", "s.roommate === r.id"]]),
    check: async (t) => {
      await t.do({ open: "balances" }, { see: "Meera Kapoor" })
      const before = await t.amountBeside("Meera Kapoor")
      await t.do({ tap: "Meera Kapoor" }, { tap: "Mark as settled" }, { open: "balances" }, { see: "Meera Kapoor" })
      const after = await t.amountBeside("Meera Kapoor")
      if (after === before) throw new Error(`Meera's balance is still ${before} after settling.`)
    },
  },
  {
    id: "events-wrong-one",
    app: "events",
    complaint: "tapping an event opens a different event",
    cause: "Discover's list leaves out the featured event, but looks the tapped one up in the list that has it",
    kind: "planted",
    change: edit("app/(tabs)/(discover)/discover.tsx", [
      ["category={e.category}\n              onPress={() => go(\"event-detail\", { id: e.id })}", "category={e.category}\n              onPress={() => go(\"event-detail\", { id: shown[index]?.id ?? e.id })}"],
      ["variant=\"secondary\" fullWidth onPress={() => go(\"event-detail\", { id: e.id })}", "variant=\"secondary\" fullWidth onPress={() => go(\"event-detail\", { id: shown[index]?.id ?? e.id })}"],
    ]),
    check: (t) => t.do({ open: "discover" }, { tap: "Winter Night Market" }, { see: "Harbour Food Co-op" }),
  },
  {
    id: "events-rsvp",
    app: "events",
    complaint: "I RSVP to an event and it says you are going, but My events doesnt show it",
    cause: "My events compares the days the wrong way round, so only past events are upcoming",
    kind: "planted",
    change: edit("app/(tabs)/(my-events)/my-events.tsx", [["daysBetween(now, r.eventStartsAt) >= 0", "daysBetween(r.eventStartsAt, now) >= 0"]]),
    check: (t) => t.do({ open: "sign-in" }, { type: "meera@example.com", into: "Email" }, { type: "secret-pass-1", into: "Password" }, { tap: "Sign in" }, { open: "discover" }, { tap: "Acoustic Open Mic" }, { tap: "RSVP" }, { see: "You are going" }, { open: "my-events" }, { see: "Acoustic Open Mic" }),
  },
  {
    id: "market-seller",
    app: "market",
    complaint: "when i press Message seller it opens a chat with some other seller, not the person selling that item",
    cause: "The listing opens Chat without saying which listing, and Chat shows the newest conversation",
    kind: "natural",
    change: {
      intent: "",
      manifestPatch: [
        { op: "add", path: "/screens/chat/params", value: { id: "string" } },
        { op: "add", path: "/screens/chat/collection", value: "listings" },
      ],
      files: [
        { path: "app/(tabs)/(browse,messages,profile)/listing-detail.tsx", op: "edit", hunks: [{ search: "onPress={() => go(\"chat\")}", replace: "onPress={() => go(\"chat\", { id: listing?.id })}" }] },
        { path: "app/(tabs)/(messages)/messages.tsx", op: "edit", hunks: [{ search: "onPress={() => go(\"chat\")}", replace: "onPress={() => go(\"chat\", { id: t.listingId })}" }] },
        {
          path: "app/(tabs)/(browse,messages)/chat.tsx",
          op: "edit",
          hunks: [
            { search: "import { useAuth } from \"@/hooks/useAuth\";", replace: "import { useAuth } from \"@/hooks/useAuth\";\nimport { useListings } from \"@/hooks/useListings\";\nimport { useParams } from \"@/lib/nav\";" },
            { search: "  const { user } = useAuth();", replace: "  const { user } = useAuth();\n  const { id } = useParams(\"chat\");\n  const { items: listings } = useListings();" },
            { search: "const listingId = latest?.listing;", replace: "const listingId = id ?? latest?.listing;" },
            { search: "const listing = latest?.listing_;", replace: "const listing = listings.find((l) => l.id === listingId);" },
          ],
        },
      ],
    },
    check: (t) => t.do({ open: "browse" }, { tap: "Queen bed frame with slats" }, { tap: "Message seller" }, { see: "Meera Pillai" }, { notSee: "Rohan Iyer" }, { type: "Quokka asks about pickup", into: "Message" }, { tap: "Send" }, { see: "Quokka asks about pickup" }, { see: "Meera Pillai" }),
  },
  {
    id: "chat-invite",
    app: "chat",
    complaint: "invite codes dont work. i typed the code exactly like its shown in the group and it says no group matches",
    cause: "A conversation shows the code in capitals, and Join group compares it as typed",
    kind: "natural",
    change: edit("app/join-group.tsx", [["groups.find((g) => g.id === key)", "groups.find((g) => g.id.toLowerCase() === key.toLowerCase())"]]),
    check: async (t) => {
      await t.do({ open: "groups" }, { tap: "Flat 4B" }, { see: "code" })
      const code = /code:?\s+([\w-]+)/i.exec(await t.text())?.[1]
      if (!code) throw new Error("The conversation shows no invite code.")
      await t.do({ open: "join-group" }, { type: code, into: "Invite code" }, { tap: "Join group" }, { see: "Flat 4B" })
    },
  },
  {
    id: "salon-day",
    app: "salon",
    hard: true,
    complaint: "in Appointments everything i book is for today, even when i pick another day",
    cause: "Choose time builds the slot from today whatever day is picked",
    kind: "planted",
    change: edit("app/(tabs)/(services)/choose-time.tsx", [["const d = new Date(dayDates[dayIndex] ?? today);", "const d = new Date(today);"]]),
    check: async (t) => {
      const tomorrow = new Date()
      tomorrow.setDate(tomorrow.getDate() + 1)
      const day = String(tomorrow.getDate())
      await t.do({ open: "services" }, { tap: "Bob trim" }, { tap: "Mei" }, { tap: day })
      const slot = /\b11[:.]30(\s?[AP]M)?/i.exec(await t.text())?.[0]
      if (!slot) throw new Error("There is no 11:30 slot to pick.")
      await t.do({ tap: slot }, { tap: "Continue" }, { tap: "Confirm booking" }, { see: "Booked" }, { open: "appointments" }, { see: "Bob trim" })
      const line = (await t.text()).split("\n").find((l) => l.includes(slot))
      if (!line || !new RegExp(`\\b${day}\\b`).test(line)) throw new Error(`Booked for the ${day}th, but the appointment says ${line ?? "nothing"}.`)
    },
  },
  {
    id: "salon-note",
    app: "salon",
    hard: true,
    complaint: "The appointments page never shows the note i wrote for my stylist",
    cause: "Confirm booking saves an empty note",
    kind: "planted",
    change: edit("app/(tabs)/(services)/confirm-booking.tsx", [["clientNote: note.trim(),", "clientNote: \"\","]]),
    check: async (t) => {
      await t.do({ open: "services" }, { tap: "Bob trim" }, { tap: "Mei" })
      const slot = /\b11[:.]30(\s?[AP]M)?/i.exec(await t.text())?.[0]
      if (!slot) throw new Error("There is no 11:30 slot to pick.")
      await t.do({ tap: slot }, { tap: "Continue" }, { type: "Quokka fringe please", into: "Notes for stylist" }, { tap: "Confirm booking" }, { see: "Booked" }, { open: "appointments" }, { see: "Quokka fringe please" })
    },
  },
  {
    id: "expense-payer",
    app: "expense",
    hard: true,
    complaint: "Expenses list always says Aarav paid, even for the ones Priya paid",
    cause: "The add form saves the first roommate as the payer",
    kind: "planted",
    change: edit("components/add-expense/ExpenseForm.tsx", [["      paidBy,\n      date:", "      paidBy: expense?.paidBy ?? roommates[0]?.id ?? paidBy,\n      date:"]]),
    check: async (t) => {
      await t.do({ open: "add-expense" }, { type: "400", into: "Amount" }, { type: "Quokka snacks", into: "Description" }, { tap: "Priya Nair" }, { tap: "Save expense" }, { open: "expenses" }, { see: "Quokka snacks" })
      const lines = (await t.text()).split("\n")
      const row = lines.slice(lines.indexOf("Quokka snacks"), lines.indexOf("Quokka snacks") + 3).join(" ")
      if (!row.includes("Priya")) throw new Error(`Priya paid, but the list says: ${row}`)
    },
  },
  {
    id: "expense-totals",
    app: "expense",
    hard: true,
    complaint: "the balances are wrong. it says one amount for Aarav on the main page and when i open him its a totally different amount",
    cause: "Balances takes everything a person paid as owed to them, their own share and settled shares included",
    kind: "natural",
    change: edit("app/(tabs)/(balances)/balances.tsx", [
      [
        "    const paid = expenses\n      .filter((e) => e.paidBy === r.id)\n      .reduce((sum, e) => sum + (e.amount ?? 0), 0);\n    const owes = shares\n      .filter((s) => s.roommate === r.id && !s.settled)",
        "    const payerOf = new Map(expenses.map((e) => [e.id, e.paidBy]));\n    const paid = shares\n      .filter((s) => !s.settled && s.roommate !== r.id && payerOf.get(s.expense) === r.id)\n      .reduce((sum, s) => sum + (s.amount ?? 0), 0);\n    const owes = shares\n      .filter((s) => s.roommate === r.id && !s.settled && payerOf.get(s.expense) !== r.id)",
      ],
    ]),
    // Worked out by hand from the sample data: making both pages agree on the wrong amount is not a fix.
    check: async (t) => {
      await t.do({ open: "balances" }, { see: "Aarav Mehta" })
      for (const [name, amount] of [["Aarav Mehta", "₹11,470"], ["Priya Nair", "₹890"], ["Kabir Singh", "₹390"], ["Meera Kapoor", "₹12,750"]]) {
        const shown = await t.amountBeside(name)
        if (shown !== amount) throw new Error(`${name} shows ${shown}, but the unsettled shares come to ${amount}.`)
      }
    },
  },
  {
    id: "market-category",
    app: "market",
    hard: true,
    complaint: "I posted a chair but when I tap Chairs in Browse its not there",
    cause: "The post form saves the first category whatever is picked",
    kind: "planted",
    change: edit("app/new-listing.tsx", [["        condition,\n        category,\n", "        condition,\n        category: existing?.category ?? CATEGORIES[0],\n"]]),
    check: (t) => t.do({ open: "new-listing" }, { type: "Quokka armchair", into: "Title" }, { type: "900", into: "Price (₹)" }, { tap: "Chairs" }, { tap: "Publish listing" }, { open: "browse" }, { tap: "Chairs" }, { see: "Quokka armchair" }),
  },
  {
    id: "chat-unread",
    app: "chat",
    hard: true,
    complaint: "unread never goes away. i opened the group and read everything but it still says unread",
    cause: "Every message from someone else counts as unread for good: nothing records what was read",
    kind: "natural",
    change: {
      intent: "",
      manifestPatch: [{ op: "add", path: "/collections/groups/fields/readAt", value: { type: "datetime" } }],
      files: [
        { path: "app/groups.tsx", op: "edit", hunks: [{ search: "own.filter((m) => m.senderName !== me).length", replace: "own.filter((m) => m.senderName !== me && Date.parse(m.sentAt) > Date.parse(g.readAt ?? \"1970-01-01\")).length" }] },
        {
          path: "app/conversation.tsx",
          op: "edit",
          hunks: [
            { search: "import { useState } from \"react\";", replace: "import { useEffect, useState } from \"react\";" },
            { search: "const { items: groups, isLoading: groupsLoading } = useGroups();", replace: "const { items: groups, isLoading: groupsLoading, update } = useGroups();" },
            // The sample messages may be dated later today, so what was read runs to the newest message.
            { search: "  const goBack = ", replace: "  const groupId = group?.id;\n  const newest = newestFirst[0]?.sentAt;\n  useEffect(() => {\n    if (groupId && newest) void update(groupId, { readAt: newest });\n  }, [groupId, newest]);\n\n  const goBack = " },
          ],
        },
      ],
    },
    check: (t) => t.do({ open: "groups" }, { tap: "Unread" }, { see: "Flat 4B" }, { tap: "Flat 4B" }, { see: "code" }, { open: "groups" }, { tap: "Unread" }, { see: "Board Game Night" }, { notSee: "Flat 4B" }),
  },
  // The rest run on a stand-in for the app's Supabase project, with its real access rules (connected-tester.ts).
  {
    id: "books-accept",
    app: "books",
    complaint: "accept does nothing. someone asked for my book, i tap accept and it goes back to pending",
    cause: "Only the person who sent a request may change it",
    kind: "planted",
    change: { intent: "", files: [], manifestPatch: [{ op: "replace", path: "/collections/requests/access/update", value: "owner" }] },
    check: ["accepting it is saved, and the borrower sees it", ...STRANGERS_KEPT_OUT],
  },
  {
    id: "books-request",
    app: "books",
    complaint: "my neighbour says he asked to borrow my book but i dont see any request from him",
    cause: "Only the person who sent a request may read it",
    kind: "planted",
    change: { intent: "", files: [], manifestPatch: [{ op: "replace", path: "/collections/requests/access/read", value: "owner" }] },
    check: ["the owner sees the request", ...STRANGERS_KEPT_OUT],
  },
  {
    id: "books-save",
    app: "books",
    complaint: "i add a book and press save but its never on my shelf. it doesnt show any error also",
    cause: "The rules let nobody add a book, and the hook hides the refusal",
    kind: "planted",
    change: edit("hooks/useBooks.ts", [["    onSuccess: () => toast.success(\"Book added\"),\n    onError: (e) => toast.error(e.message),\n", "    onSuccess: () => toast.success(\"Book added\"),\n"]], [
      { op: "replace", path: "/collections/books/access", value: { read: "signedIn", create: "none", update: "owner", delete: "owner" } },
    ]),
    check: ["a book I add is on my shelf at once", ...STRANGERS_KEPT_OUT],
  },
  {
    id: "books-shelf",
    app: "books",
    complaint: "my shelf is showing everyones books, not just mine",
    cause: "My shelf doesn't filter by owner",
    kind: "planted",
    change: edit("app/(tabs)/(my-shelf)/(top)/my-shelf.tsx", [["    if (!user || b.ownerId !== user.id) return false;\n", ""]]),
    check: ["my shelf holds only my books", ...STRANGERS_KEPT_OUT],
  },
  {
    id: "books-column",
    app: "books",
    complaint: "browse is empty, the books never load",
    cause: "The hook sorts by createdAt, but the column is created_at",
    kind: "planted",
    change: edit("hooks/useBooks.ts", [["select(SELECT).order(\"created_at\"", "select(SELECT).order(\"createdAt\""]]),
    check: ["browse shows the neighbours' books", ...STRANGERS_KEPT_OUT],
  },
  {
    id: "books-refresh",
    app: "books",
    complaint: "when i add a book it doesnt come on my shelf until i close the app and open it again",
    cause: "Adding a book doesn't refetch the list",
    kind: "planted",
    change: edit("hooks/useBooks.ts", [["    onError: (e) => toast.error(e.message),\n    onSettled: refetch,\n", "    onError: (e) => toast.error(e.message),\n"]]),
    check: ["a book I add is on my shelf at once", ...STRANGERS_KEPT_OUT],
  },
]
