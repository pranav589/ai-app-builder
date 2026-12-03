// Builds the official starter templates with the real planner and generator, then publishes them to the gallery.
// A template is an ordinary public project with no owner (user_id null): visitors preview it and remix a copy.
// LIVE: every template spends model credits. Existing templates are skipped unless --force, which keeps the old one live until the new build succeeds.
//
// Usage: node --env-file=.env --import tsx scripts/seed-templates.ts [--only reel,stride] [--force] [--concurrency 2]
import { eq } from "drizzle-orm"

import { db, projects } from "@/db"
import { getDesignPreset } from "@app/shared/agent/design-presets"
import { buildFromPrompt } from "./build-from-prompt"

type Template = { slug: string; name: string; tagline: string; category: string; preset: string; prompt: string }

// Each pairs an app family with the design preset that suits it, so the gallery shows range, not ten look-alikes.
// Prompts stay inside what a generated app can do today: sample data, on-device or relational storage, no payments or live APIs.
const TEMPLATES: Template[] = [
  {
    slug: "reel",
    name: "Reel",
    tagline: "A cinematic watchlist for the classics",
    category: "Entertainment",
    preset: "cinema-noir",
    prompt:
      "A movie watchlist app called Reel: a home feed with a large featured film and rows by genre, a film detail screen with synopsis, cast and a button to add it to my watchlist, a watchlist screen where I can mark films watched and give a star rating, and a profile with my watched count and favorite genre. Seed it with exactly these 12 classic films, each with a poster image: Metropolis, The Kid, Safety Last!, The Cabinet of Dr. Caligari, The General, The Gold Rush, Sherlock Jr., The Phantom of the Opera, Night of the Living Dead, Carnival of Souls, His Girl Friday, Detour.",
  },
  {
    slug: "stride",
    name: "Stride",
    tagline: "Log workouts, track streaks, see weekly progress",
    category: "Fitness",
    preset: "volt-track",
    prompt:
      "A workout tracker called Stride: log a workout with exercises, sets, reps and weight; a weekly summary with total volume, sessions and a streak; an exercise library grouped by muscle group; and a progress screen with a chart of my best lift over time. Seed it with a few weeks of realistic workout history.",
  },
  {
    slug: "ledger",
    name: "Ledger",
    tagline: "Budgets, spending and a clear monthly picture",
    category: "Finance",
    preset: "cobalt-ledger",
    prompt:
      "A personal finance app called Ledger: an overview with this month's balance and spending by category, a transactions list I can filter by category, a screen to add an expense or income, and budgets per category with progress bars that warn when I am close to the limit. Seed it with two months of realistic transactions.",
  },
  {
    slug: "bloom",
    name: "Bloom",
    tagline: "Your beauty routine and shelf, in one place",
    category: "Beauty",
    preset: "violet-orbit",
    prompt:
      "A beauty routine app called Bloom: a home screen with today's morning and evening routine as checklists with a progress ring, a shelf of my products with photos where I track what I own and how much is left, a product screen with what it is, when I use it and my notes, a daily glow log where I record how I feel each day with a weekly trend, and a routine builder to order the steps. Seed it with exactly these 12 products, using these exact names, each with a photo: Essence Mascara Lash Princess, Eyeshadow Palette with Mirror, Powder Canister, Red Lipstick, Red Nail Polish, Gucci Bloom Eau de, Dior J'adore, Chanel Coco Noir Eau De, Dolce Shine Eau de, Attitude Super Leaves Hand Soap, Olay Ultra Moisture Shea Butter Body Wash, Calvin Klein CK One.",
  },
  {
    slug: "larder",
    name: "Larder",
    tagline: "Recipes you will actually cook, with a grocery list",
    category: "Food",
    preset: "terracotta-table",
    prompt:
      "A recipe app called Larder: browse recipes with large photos and cooking time, a recipe screen with ingredients, numbered steps and a button to add the ingredients to my grocery list, a grocery list screen where I tick items off, and a saved recipes screen. Include 10 recipes with real ingredients and steps.",
  },
  {
    slug: "roast",
    name: "Roast",
    tagline: "Order ahead from your corner coffee shop",
    category: "Food & Drink",
    preset: "skyline-mist",
    prompt:
      "A coffee shop ordering app called Roast: a menu with photos grouped into espresso drinks, filter coffee, pastries and beans, a drink screen with size, milk and extras options, an order basket with pickup time and a confirmation screen (no real payment), a loyalty screen with a stamp card that fills as I order, and an order history. Seed it with exactly these 12 menu items, using these exact names, each with a photo and a price: Espresso, Cappuccino, Flat White, Latte, Iced Latte, Cold Brew, Iced Americano, Matcha Latte, Butter Croissant, Pour-Over, Turkish Coffee, Coffee Beans.",
  },
  {
    slug: "maison",
    name: "Maison",
    tagline: "A furniture and home boutique with a wishlist and bag",
    category: "Shopping",
    preset: "sandstone-atelier",
    prompt:
      "A boutique shopping app called Maison selling furniture and home living: a home screen with a hero collection and category tiles, a product listing with filters, a product screen with photo gallery, description and size or color options, a wishlist, and a shopping bag with quantities and a total with a checkout confirmation screen (no real payment). Seed it with exactly these 12 products, using these exact names, each with a photo and a price: Annibale Colombo Sofa, Annibale Colombo Bed, Bedside Table African Cherry, Table Lamp, Plant Pot, House Showpiece Plant, Family Tree Photo Frame, Mug Tree Stand, Tray, Decoration Swing, Plate, Glass.",
  },
  {
    slug: "daybreak",
    name: "Daybreak",
    tagline: "Small daily habits that add up",
    category: "Lifestyle",
    preset: "sunrise-coral",
    prompt:
      "A habit tracker called Daybreak: today's habits as a checklist with a progress ring, a screen to create a habit with an icon, a schedule of days and a daily reminder time, a streaks screen with a calendar heat map, and a weekly review with completion rate per habit. Seed it with five habits and a few weeks of history.",
  },
]

const args = process.argv.slice(2)
const arg = (name: string) => {
  const i = args.indexOf(name)
  return i >= 0 ? args[i + 1] : undefined
}

async function seed(t: Template) {
  const publicSlug = `template-${t.slug}`
  const [existing] = await db.select({ id: projects.id }).from(projects).where(eq(projects.publicSlug, publicSlug)).limit(1)
  if (existing && !args.includes("--force")) return console.log(`skip ${t.slug} (exists; --force to rebuild)`)

  // A fresh id per build: the old template stays live until the new one has built, so a failed rebuild loses nothing.
  const id = `tpl-${t.slug}-${Date.now().toString(36)}`
  await db.insert(projects).values({
    id,
    userId: null,
    name: t.name,
    tagline: t.tagline,
    description: t.prompt.slice(0, 280),
    category: t.category,
    prompt: t.prompt,
    designDoc: getDesignPreset(t.preset)!.md,
    status: "draft",
    engine: "verified",
  })

  try {
    const { doc } = await buildFromPrompt(id, t.prompt)
    if (doc.screens.length === 0) throw new Error("no screens were built")
    // Deleting cascades to the old template's messages and snapshots; the fixed slug keeps shared links working.
    if (existing) await db.delete(projects).where(eq(projects.id, existing.id))
    await db.update(projects).set({ name: t.name, tagline: t.tagline, isPublic: true, publicSlug, updatedAt: new Date() }).where(eq(projects.id, id))
    console.log(`done ${t.slug}: ${doc.screens.length} screens`)
  } catch (e) {
    await db.delete(projects).where(eq(projects.id, id))
    console.error(`${t.slug} failed (${existing ? "old version kept" : "not published"}):`, e instanceof Error ? e.message : e)
  }
}

async function main() {
  const only = arg("--only")?.split(",")
  const queue = TEMPLATES.filter((t) => !only || only.includes(t.slug))
  if (!queue.length) throw new Error(`No template matches --only ${only?.join(",")}`)
  const concurrency = Math.max(1, Number(arg("--concurrency") ?? 2))
  console.log(`${queue.length} template(s) · concurrency ${concurrency}`)
  const worker = async () => {
    for (let t = queue.shift(); t; t = queue.shift()) await seed(t)
  }
  await Promise.all(Array.from({ length: Math.min(concurrency, queue.length) }, worker))
}

void main()
  .then(() => process.exit(0))
  .catch((e) => {
    console.error(e)
    process.exit(1)
  })
