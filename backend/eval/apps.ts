// Whole-app prompts for scripts/eval-apps.ts: what a real creator types, one per product family, so pass rate
// reflects the apps people actually ask for (tasks.ts only covers edits to an already-built app).
// `expects` is checked mechanically against the generated data model and plan (eval/score-app.ts); keep it to
// things a correct app for that prompt must have, not style preferences.

export type AppExpectations = {
  /** At least this many collections in the data model. */
  minCollections: number
  /** At least this many planned screens. */
  minScreens: number
  /** Some collection links to another through a relation field (posts -> comments, listings -> sellers). */
  relations?: boolean
  /** Some collection links to its own kind (a reply to a comment, a sub-task). */
  selfRelation?: boolean
  /** Some collection is shared between users: publicly readable but only its owner may change it. */
  sharedData?: boolean
  /** Some collection is readable only by the members of a group (a members-only access rule). */
  membersOnly?: boolean
  /** A detail screen opens inside the tab it belongs to, so the tab bar stays under it (manifest "within"). */
  tabStack?: boolean
}

/**
 * Something the prompt asked for, as a goal a tester is given (eval/feature-tester.ts). Written from the prompt alone, so
 * it names no button of any one build. `proof` is text the goal makes up and must leave on the screen at the end.
 */
export type Feature = { name: string; goal: string; proof?: string }

export type AppPrompt = { id: string; family: string; prompt: string; expects: AppExpectations; features: Feature[] }

/** The apps a change is compared on (--set core): one of each hard kind of feature, few enough to build several times. */
export const CORE_APPS = ["marketplace", "group-chat", "salon-booking", "habit-tracker", "expense-splitter", "event-discovery"]

export const APP_PROMPTS: AppPrompt[] = [
  {
    id: "recipe-tabs",
    family: "navigation",
    prompt: "A small recipe app with exactly three screens: a Browse tab of recipes with photos, a Saved tab with the recipes I saved, and a recipe screen I open from Browse that shows the ingredients and steps and lets me save it. Keep the tab bar visible on the recipe screen.",
    expects: { minCollections: 1, minScreens: 3, tabStack: true },
    features: [
      { name: "save a recipe", goal: "Open any recipe from Browse, note its name, save it, then open the Saved tab and see that recipe there." },
      { name: "read a recipe", goal: "Open any recipe and see both its ingredients and its steps." },
    ],
  },
  {
    id: "social-feed",
    family: "social",
    prompt: "A photo-sharing social app: a feed of posts from people I follow, likes and comments, a profile page with my posts, and a screen to create a new post with a photo and caption.",
    expects: { minCollections: 3, minScreens: 4, relations: true, sharedData: true },
    features: [
      { name: "create a post", goal: "Create a new post with the caption \"Quokka at sunrise\" (skip the photo if it lets you), then find it in the feed or on your profile.", proof: "Quokka at sunrise" },
      { name: "comment on a post", goal: "Open a post or its comments, write the comment \"Lovely zebra light\", send it, and see it among the comments.", proof: "Lovely zebra light" },
      { name: "like a post", goal: "Like a post in the feed that you haven't liked, and see its like count go up by one or its like button change state." },
    ],
  },
  {
    id: "marketplace",
    family: "marketplace",
    prompt: "A marketplace for secondhand furniture: browse listings with photos and prices, filter by category, open a listing to see the seller and message them, and post my own listing.",
    expects: { minCollections: 3, minScreens: 4, relations: true, sharedData: true },
    features: [
      { name: "post a listing", goal: "Post a new listing titled \"Quokka armchair\" with any price, category and description, then find it among the listings or your own listings.", proof: "Quokka armchair" },
      { name: "message the seller", goal: "Open any listing, message its seller with the words \"Quokka asks if it is free\", and see that message in the conversation.", proof: "Quokka asks if it is free" },
      { name: "filter by category", goal: "Pick a category filter and see that only listings of that category are shown (the list changes)." },
    ],
  },
  {
    id: "group-chat",
    family: "chat",
    prompt: "A chat app for small friend groups, with sign-in: a list of my groups with the latest message, a conversation screen with message bubbles and a text box, a screen to start a new group, and a way to join a friend's group with an invite code. Only a group's members can see its messages.",
    expects: { minCollections: 3, minScreens: 4, relations: true, membersOnly: true },
    features: [
      { name: "send a message", goal: "Open one of your groups, send the message \"Quokka says hi\", and see it in the conversation.", proof: "Quokka says hi" },
      { name: "start a group", goal: "Start a new group called \"Zebra hikers\", then see it in your list of groups.", proof: "Zebra hikers" },
      { name: "find the invite code", goal: "Open a group and find the invite code to share with friends." },
    ],
  },
  {
    id: "salon-booking",
    family: "booking",
    prompt: "A booking app for a hair salon: pick a service, choose a stylist and an available time slot, confirm the appointment, and see and cancel my upcoming appointments.",
    expects: { minCollections: 3, minScreens: 4, relations: true },
    features: [
      { name: "book an appointment", goal: "Book an appointment: pick a service, a stylist and a free time slot, confirm it, then see that appointment in your upcoming appointments." },
      { name: "cancel an appointment", goal: "Cancel one of your upcoming appointments (book one first if there is none) and see it gone from the upcoming ones or marked cancelled." },
    ],
  },
  {
    id: "fitness-tracker",
    family: "fitness",
    prompt: "A workout tracker: log workouts with exercises, sets and reps, see a weekly summary with totals and a streak, and browse a library of exercises.",
    expects: { minCollections: 2, minScreens: 4, relations: true },
    features: [
      { name: "log a workout", goal: "Log a new workout with at least one exercise with sets and reps (name it or note it \"Quokka session\" if a field allows), save it, then see it in the list or history of workouts." },
      { name: "weekly summary", goal: "Find the weekly summary showing totals and a streak." },
    ],
  },
  {
    id: "recipe-book",
    family: "content",
    prompt: "A recipe app: browse recipes by category with photos, open one to see ingredients and steps, save favorites, and add my own recipe.",
    expects: { minCollections: 2, minScreens: 4 },
    features: [
      { name: "add a recipe", goal: "Add your own recipe called \"Quokka curry\" with an ingredient and a step, then find it among the recipes.", proof: "Quokka curry" },
      { name: "save a favorite", goal: "Mark a recipe as a favorite, then see it in the favorites." },
    ],
  },
  {
    id: "habit-tracker",
    family: "utility",
    prompt: "A habit tracker: a list of daily habits to check off, a streak for each, a calendar view of my history, and a screen to add or edit a habit.",
    expects: { minCollections: 2, minScreens: 3, relations: true },
    features: [
      { name: "add a habit", goal: "Add a new habit called \"Quokka stretch\", then see it in the list of habits.", proof: "Quokka stretch" },
      { name: "check off a habit", goal: "Check off a habit that isn't done today and see it shown as done." },
      { name: "edit a habit", goal: "Edit an existing habit: change its name to \"Zebra walk\", save, and see the new name in the list.", proof: "Zebra walk" },
    ],
  },
  {
    id: "expense-splitter",
    family: "finance",
    prompt: "An app for splitting expenses with roommates: add shared expenses with who paid and who owes, see each person's balance, and mark a debt as settled.",
    expects: { minCollections: 3, minScreens: 3, relations: true },
    features: [
      { name: "add an expense", goal: "Add a shared expense called \"Quokka groceries\" for 300 with who paid and who shares it, then see it in the list of expenses.", proof: "Quokka groceries" },
      { name: "settle a debt", goal: "Mark a debt as settled and see it shown as settled or gone from what is owed." },
      { name: "see balances", goal: "See each roommate's balance." },
    ],
  },
  {
    id: "event-discovery",
    family: "events",
    prompt: "An event discovery app: browse upcoming local events with photos, filter by date and category, open an event for details, RSVP, and see the events I am going to.",
    // No sharedData: the prompt has people RSVP to events, not create them, so an open events catalog is correct.
    expects: { minCollections: 2, minScreens: 4, relations: true },
    features: [
      { name: "rsvp to an event", goal: "Open an event you haven't RSVPed to, note its name, RSVP, then see that event in the list of events you are going to." },
      { name: "filter events", goal: "Filter the events by a category and see that only matching events are shown (the list changes)." },
    ],
  },
  {
    id: "travel-journal",
    family: "lifestyle",
    prompt: "A travel journal: create trips, add dated entries with photos and notes to each trip, and browse my trips as a gallery of cards.",
    expects: { minCollections: 2, minScreens: 3, relations: true },
    features: [
      { name: "create a trip", goal: "Create a trip called \"Quokka island\", then see it among your trips.", proof: "Quokka island" },
      { name: "add an entry", goal: "Open a trip, add an entry with the title or note \"Zebra crossing at dawn\", and see it in that trip.", proof: "Zebra crossing at dawn" },
    ],
  },
  {
    id: "threaded-comments",
    family: "community",
    prompt: "A discussion forum for a book club: browse discussion threads, open one to read its comments with replies nested under the comment they answer, reply to any comment, and start a new thread.",
    expects: { minCollections: 2, minScreens: 3, relations: true, selfRelation: true, sharedData: true },
    features: [
      { name: "start a thread", goal: "Start a new thread titled \"Quokka chapter\", then see it in the list of threads.", proof: "Quokka chapter" },
      { name: "reply to a comment", goal: "Open a thread, reply to one of its comments (not to the thread) with \"Zebra agrees\", and see the reply under it.", proof: "Zebra agrees" },
    ],
  },
]
