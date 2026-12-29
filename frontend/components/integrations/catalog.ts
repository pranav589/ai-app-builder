import { BellRing, CreditCard, Database, GitBranch, IndianRupee, type LucideIcon, Play, Smartphone, Store } from "lucide-react"

import type { LiveIntegrationId } from "@app/shared/api-types"
import { BACKEND_PROVIDER_IDS } from "@app/shared/app-backend/providers"

export const CATEGORIES = ["All", "Code", "Data", "Publishing", "Payments"] as const
export type Category = Exclude<(typeof CATEGORIES)[number], "All">

type Common = {
  id: string
  name: string
  category: Category
  Icon: LucideIcon
  /** One line on the card. */
  summary: string
  /** The details panel's paragraph. */
  about: string
  unlocks: string[]
}

/** Connects today: `can` is what the link lets Tendril do, `disconnect` what forgetting it leaves behind. */
export type LiveEntry = Common & { live: LiveIntegrationId; can: string[]; disconnect: string; perProject: string }
export type SoonEntry = Common & { live?: undefined }
export type CatalogEntry = LiveEntry | SoonEntry

export const CATALOG: CatalogEntry[] = [
  {
    id: "github",
    live: "github",
    name: "GitHub",
    category: "Code",
    Icon: GitBranch,
    summary: "Keep each app's code in your own repository, and import code back.",
    about: "Tendril pushes each version of an app to a repository you pick, so you can open the code in any editor. It can also start a new project from one of those repositories.",
    unlocks: ["A repository for each app", "Push a version as a commit", "Import a repository as a new project"],
    can: ["Create repositories and push to them", "Run the build workflows in them"],
    disconnect: "Repositories stay as they are. Pushing an app asks you to connect again.",
    perProject: "Pick a repository from a project's GitHub menu.",
  },
  {
    id: "expo",
    live: "expo",
    name: "Expo",
    category: "Publishing",
    Icon: Smartphone,
    summary: "Build installable Android and iPhone apps, and send updates over the air.",
    about: "Builds run under your own Expo account, so the apps and their updates belong to you. Connect with an access token from your Expo account settings.",
    unlocks: ["Android and iPhone builds", "Updates without a new store release", "Apps under your own Expo account"],
    can: ["Start builds and publish updates with your access token"],
    disconnect: "Builds already made keep working. A new build or update asks you to connect again.",
    perProject: "Build an app from a project's Publish menu.",
  },
  {
    id: "supabase",
    live: "supabase",
    name: "Supabase",
    category: "Data",
    Icon: Database,
    summary: "Give an app its own database, sign-in and file storage.",
    about: "Each app you connect gets a new Supabase project in your organisation, so you own the data, the users and the bill.",
    unlocks: ["A database with row-level security", "Sign-in for the app's users", "Photo and file storage"],
    can: ["Create projects in your Supabase organisation", "Set up their tables, access rules and storage"],
    disconnect: "Your apps keep their Supabase projects. Tendril asks you to connect again when it next needs your Supabase account.",
    perProject: "Add a backend from a project's Backend menu.",
  },
  {
    id: "firebase",
    name: "Firebase",
    category: "Data",
    Icon: BellRing,
    summary: "Push notifications on Android, set up once for all your apps.",
    about: "For now each app that sends notifications needs its own google-services.json for Android, added from that app's Integrations panel. Connecting Firebase once will do it for you.",
    unlocks: [],
  },
  {
    id: "google-play",
    name: "Google Play",
    category: "Publishing",
    Icon: Play,
    summary: "Send your Android app to Google Play in a few taps.",
    about: "Upload your Play Console service account once, then submit any app's build from its Publish menu.",
    unlocks: [],
  },
  {
    id: "app-store",
    name: "App Store",
    category: "Publishing",
    Icon: Store,
    summary: "Send your iPhone app to App Store Connect.",
    about: "Add your App Store Connect API key once, then submit any app's build from its Publish menu.",
    unlocks: [],
  },
  {
    id: "stripe",
    name: "Stripe",
    category: "Payments",
    Icon: CreditCard,
    summary: "Take payments and run subscriptions inside your app.",
    about: "Connect your Stripe account once, then switch payments on for the apps that need them.",
    unlocks: [],
  },
  {
    id: "razorpay",
    name: "Razorpay",
    category: "Payments",
    Icon: IndianRupee,
    summary: "UPI, cards and netbanking for apps in India.",
    about: "Connect your Razorpay account once, then switch payments on for the apps that need them.",
    unlocks: [],
  },
]

export const LIVE_COUNT = CATALOG.filter((e) => e.live).length

/** Where the Connect button goes for an OAuth link; Expo takes a pasted token instead. */
export const CONNECT_URL: Partial<Record<LiveIntegrationId, string>> = {
  github: "/api/github/connect?from=integrations",
  ...Object.fromEntries(BACKEND_PROVIDER_IDS.map((id) => [id, `/api/backend-providers/${id}/connect?from=integrations`])),
}
