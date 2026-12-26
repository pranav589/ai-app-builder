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

export type AppPrompt = { id: string; family: string; prompt: string; expects: AppExpectations }

export const APP_PROMPTS: AppPrompt[] = [
  {
    id: "recipe-tabs",
    family: "navigation",
    prompt: "A small recipe app with exactly three screens: a Browse tab of recipes with photos, a Saved tab with the recipes I saved, and a recipe screen I open from Browse that shows the ingredients and steps and lets me save it. Keep the tab bar visible on the recipe screen.",
    expects: { minCollections: 1, minScreens: 3, tabStack: true },
  },
  {
    id: "social-feed",
    family: "social",
    prompt: "A photo-sharing social app: a feed of posts from people I follow, likes and comments, a profile page with my posts, and a screen to create a new post with a photo and caption.",
    expects: { minCollections: 3, minScreens: 4, relations: true, sharedData: true },
  },
  {
    id: "marketplace",
    family: "marketplace",
    prompt: "A marketplace for secondhand furniture: browse listings with photos and prices, filter by category, open a listing to see the seller and message them, and post my own listing.",
    expects: { minCollections: 3, minScreens: 4, relations: true, sharedData: true },
  },
  {
    id: "group-chat",
    family: "chat",
    prompt: "A chat app for small friend groups, with sign-in: a list of my groups with the latest message, a conversation screen with message bubbles and a text box, a screen to start a new group, and a way to join a friend's group with an invite code. Only a group's members can see its messages.",
    expects: { minCollections: 3, minScreens: 4, relations: true, membersOnly: true },
  },
  {
    id: "salon-booking",
    family: "booking",
    prompt: "A booking app for a hair salon: pick a service, choose a stylist and an available time slot, confirm the appointment, and see and cancel my upcoming appointments.",
    expects: { minCollections: 3, minScreens: 4, relations: true },
  },
  {
    id: "fitness-tracker",
    family: "fitness",
    prompt: "A workout tracker: log workouts with exercises, sets and reps, see a weekly summary with totals and a streak, and browse a library of exercises.",
    expects: { minCollections: 2, minScreens: 4, relations: true },
  },
  {
    id: "recipe-book",
    family: "content",
    prompt: "A recipe app: browse recipes by category with photos, open one to see ingredients and steps, save favorites, and add my own recipe.",
    expects: { minCollections: 2, minScreens: 4 },
  },
  {
    id: "habit-tracker",
    family: "utility",
    prompt: "A habit tracker: a list of daily habits to check off, a streak for each, a calendar view of my history, and a screen to add or edit a habit.",
    expects: { minCollections: 2, minScreens: 3, relations: true },
  },
  {
    id: "expense-splitter",
    family: "finance",
    prompt: "An app for splitting expenses with roommates: add shared expenses with who paid and who owes, see each person's balance, and mark a debt as settled.",
    expects: { minCollections: 3, minScreens: 3, relations: true },
  },
  {
    id: "event-discovery",
    family: "events",
    prompt: "An event discovery app: browse upcoming local events with photos, filter by date and category, open an event for details, RSVP, and see the events I am going to.",
    // No sharedData: the prompt has people RSVP to events, not create them, so an open events catalog is correct.
    expects: { minCollections: 2, minScreens: 4, relations: true },
  },
  {
    id: "travel-journal",
    family: "lifestyle",
    prompt: "A travel journal: create trips, add dated entries with photos and notes to each trip, and browse my trips as a gallery of cards.",
    expects: { minCollections: 2, minScreens: 3, relations: true },
  },
  {
    id: "threaded-comments",
    family: "community",
    prompt: "A discussion forum for a book club: browse discussion threads, open one to read its comments with replies nested under the comment they answer, reply to any comment, and start a new thread.",
    expects: { minCollections: 2, minScreens: 3, relations: true, selfRelation: true, sharedData: true },
  },
]
