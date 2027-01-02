// Types only, with no imports: the exported self-host server copies this file as-is
// (lib/app-project/self-host.ts), so it must not pull in the rest of the data model.

/**
 * "date" is a day (a due date, a birthday) and "datetime" a moment (an appointment at 14:30); both hold an ISO string.
 * "list" is a list of short texts (tags, weekdays, ingredients), "json" any JSON value, "location" { lat, lng }.
 */
export type FieldType = "string" | "text" | "number" | "boolean" | "date" | "datetime" | "image" | "enum" | "relation" | "list" | "json" | "location"

/** What happens to a record when the record a relation field points at is deleted. */
export type OnDelete = "cascade" | "setNull" | "restrict"

export type DataField = {
  name: string
  type: FieldType
  label?: string
  options?: string[]
  /** "relation" fields only: the collection whose record id this field holds. */
  to?: string
  /** "relation" fields only; defaults to "setNull". */
  onDelete?: OnDelete
}

/**
 * A read-only value computed from other records, returned with every read of its collection:
 * `count`: how many records in `"<collection>.<relation field>"` point at this one;
 * `exists`: whether the calling user created such a record (`by: "owner"`).
 */
export type DerivedField = { count: string } | { exists: string; by: "owner" }

/**
 * When the phone reminds the person about a record. Every value but `title`, `body` and `opens` names a field.
 * Either `time` (a string field, "HH:mm" or several separated by commas: repeats daily, or on `days`, a string or list field of
 * weekday numbers such as "1,3,5" with 0 = Sunday) or `date` (a date or datetime field: fires once, `minutesBefore` it).
 */
export type ReminderRule = {
  time?: string
  days?: string
  date?: string
  /** A number of minutes, or the number field that holds it. */
  minutesBefore?: number | string
  /** Boolean field: only while it is true. */
  on?: string
  /** Boolean field: not once it is true (done, cancelled). */
  skip?: string
  /** Text with the record's fields in braces, e.g. "Time for {name}". Defaults to the record's name. */
  title?: string
  body?: string
  /** Screen opened with the record's id when the notification is tapped. */
  opens?: string
}

/**
 * A push notification the app's database sends when someone else creates or updates a record. The person who did it is
 * never notified.
 */
export type NotifyRule = {
  on: "create" | "update"
  /** Who: "ownerId" (the record's creator), a path over one or two relations that ends in it ("photo.ownerId"), "members": everyone in the group, when the collection is read by a group's members, or "role:<name>": everyone with that role. */
  to: string[]
  /**
   * Only when `field` changes (to `becomes`, if given; on create, has that value), and only when it is `mutual`: the
   * person notified already has such a record about the one acting (both liked each other).
   */
  when?: { field?: string; becomes?: string | number | boolean; mutual?: true }
  /** Text with {actor} (the name of who did it) and the record's own fields in braces. */
  title: string
  body?: string
  /** Screen opened by a tap, with the id in `openId`: "id" (this record, the default) or one of its relation fields. */
  opens?: string
  openId?: string
}

/**
 * Something the app's database does by itself once a record's moment comes: tells people (a listing about to expire,
 * an event starting soon), changes fields (marks a task overdue) or deletes the record (a story after a day). It looks
 * every few minutes, so it is never to the minute.
 */
export type ScheduleRule = {
  /** The moment: a date or datetime field, or "createdAt", moved by `minutes` (negative: before it). */
  at: { field: string; minutes?: number }
  /** Only records whose fields hold these values. */
  match?: Record<string, string | number | boolean>
  /** Exactly one of these. `notify` is told once per record and moment, and only while that moment is under a day old. */
  notify?: { to: string[]; title: string; body?: string; opens?: string; openId?: string }
  set?: Record<string, string | number | boolean>
  delete?: true
}

/**
 * What people pay for with this collection's records (a booking, an order, a ticket): a checkout with the app's payment
 * provider, run by the app's own server, which reads the amount from the database when payment starts, so the phone
 * can't change what is charged.
 * Exactly one of `price` and `items`.
 */
export type PaymentRule = {
  /** What the payment page says it is for, e.g. "Class booking". */
  label: string
  /** "<relation>.<number field>": the price in the provider's currency, on the record this one points at (the class booked, the product bought). */
  price?: string
  /** A number field of this record that multiplies the price (tickets, nights). */
  quantity?: string
  /** Instead of `price`: the sum over another collection's records that point at this one (an order's lines), each priced like `price`. */
  items?: { collection: string; price: string; quantity?: string }
  /** A datetime field the server sets when the payment goes through. Nothing else can set or change it. */
  paid: string
}

/**
 * Members only: "<memberships collection>.<its relation to the group>", e.g. "memberships.group". The caller must have
 * created a membership record pointing at the group this record is (on the group collection itself) or belongs to
 * (through its one relation to the group). A membership belongs to whoever created it, so people only ever add
 * themselves to a group, by joining it. Reading, changing and deleting are also open to the record's creator, so a
 * group's creator sees it before joining and keeps their own messages; creating always takes membership.
 */
export type MemberRule = { member: string }

/**
 * The two people a record is between: "<relation field>", e.g. "book" on a borrow request. Its creator, or whoever
 * created the record that field points at (the book's owner), so both sides of a request, booking or order see and
 * answer it. Not for "create": who may start one is a plain rule.
 */
export type PartyRule = { party: string }

/** Only people with (one of) these roles, whoever's record it is; with `owner`, its creator too (a customer follows the order the kitchen changes). */
export type RoleRule = { role: string | string[]; owner?: true }

/** Who may do something with a record: anyone, any signed-in end user, only the record's creator, a group's members, both parties, people with a role, or nobody. */
export type AccessRule = "public" | "signedIn" | "owner" | "none" | MemberRule | PartyRule | RoleRule

export type CollectionAccess = { read: AccessRule; create: AccessRule; update: AccessRule; delete: AccessRule }

/** A preset name, or the four rules spelled out. A collection without one is "open" (everyone may do everything), which is how every app behaved before access rules existed. */
export type AccessSetting = "open" | "shared" | "private" | CollectionAccess

export type RoomValue = "text" | "number" | "boolean"

export type RoomRule = {
  /** Shows who else is looking at the record. */
  presence?: true
  /** Shows who is writing. */
  typing?: true
  /** What a screen tells the others, each with its fields: { "move": { "x": "number", "y": "number" } }. */
  events?: Record<string, Record<string, RoomValue>>
}

export type DataCollection = {
  /** camelCase or kebab identifier used in data-list="..." etc. */
  name: string
  label: string
  fields: DataField[]
  seed: Record<string, unknown>[]
  access?: AccessSetting
  /** Field-name sets that must be unique together (a field may also be "ownerId"), e.g. [["post", "ownerId"]] so a user can like a post once. */
  unique?: string[][]
  derived?: Record<string, DerivedField>
  reminder?: ReminderRule
  notify?: NotifyRule[]
  schedule?: ScheduleRule[]
  payment?: PaymentRule
  /** Other people's changes show by themselves while someone is looking (a chat, an order's status), once the app has a backend. */
  live?: true
  /** What people looking at the same record tell each other without saving it (who is there, typing, a game's moves), once the app has a backend. */
  room?: RoomRule
  /** Closest match from IMAGE_LIBRARY_CATEGORIES, when this collection has an "image" field; hard-filters its seed image lookup. Omitted when nothing fits. */
  category?: string
}

/** A kind of person in the app who sees or may do what others can't: a cook, a teacher, a guard. Someone can have several. */
export type AppRole = {
  /** What one such person is called, e.g. "Cook". */
  label: string
  /** "self": anyone may take it, in the app. "given": only the app's creator hands it out, and people with a role in `grantedBy`. */
  join: "self" | "given"
  grantedBy?: string[]
}

export type DataModel = {
  collections: DataCollection[]
  /** By name ("cook"), as access rules, pushes and screens refer to them. */
  roles?: Record<string, AppRole>
  /** Initial values for data-setting="..." toggles and inputs. */
  settings: Record<string, unknown>
  /** The signed-in person shown on profile screens before real auth exists. */
  user: { name: string; email: string; avatar?: string }
  /** Hash of the plan parts the model was made from. A change reseeds local data. */
  hash: string
}
