// The curated Lottie animations generated apps can show through "@/animation".
// One list drives everything that must agree on a name: the platform module
// (its AnimationName type, so the typecheck gate rejects an invented name), the
// planner and coder prompts (name + when to pick it), and the upload script
// (which file goes to which CDN path). Adding an animation is one entry here
// plus uploading its file; nothing else needs to change.

/** Where the files are served from (backend/scripts/upload-animations.ts uploads them). Bump "v1" when a file's content changes: CDNs cache by URL. */
export const ANIMATION_BASE_URL = "https://ik.imagekit.io/8m8uhdbrf/appforge/animations/v1/"

/** The platform module's file in a project, and how screens import it. */
export const ANIMATION_PATH = "animation/index.tsx"
export const ANIMATION_MODULE = "@/animation"

/** Added to a project's package.json when its code imports "@/animation", and dropped again when nothing does (prune.ts). */
export const ANIMATION_PACKAGES = { "lottie-react-native": "~7.5.0", "@lottiefiles/dotlottie-react": "^0.13.5" } as const

export type AnimationCategory = "weather" | "celebration" | "state" | "mood" | "fitness" | "health" | "food" | "travel" | "shopping" | "finance" | "media" | "lifestyle"

export type AnimationEntry = {
  name: string
  /** When to pick it, in a few words: the coder chooses from this text. */
  use: string
  category: AnimationCategory
  /** Path under ANIMATION_BASE_URL. */
  file: string
  /** Where the file was taken from, so its licence can be re-checked. */
  origin: string
  /** Ionicons name shown while the animation loads, and kept if it can't (offline). */
  icon: string
  /** Plays on repeat when true, once otherwise. */
  loop: boolean
  source: string
  license: string
}

const meteocon = <N extends string>(name: N, file: string, icon: string, use: string) =>
  ({ name, use, category: "weather", file: `meteocons/${file}.json`, origin: `npm:@meteocons/lottie@0.1.0/fill/${file}.json`, icon, loop: true, source: "Meteocons by Bas Milius", license: "MIT" }) as const

/** Google's animated Noto emoji, by Unicode code point. Their artwork is CC BY 4.0, so apps showing one must credit it (AnimationCredits). Plays once when `once`. */
const noto = <N extends string>(name: N, codePoint: string, category: AnimationCategory, icon: string, use: string, once = false) =>
  ({ name, use, category, file: `noto/${name}.json`, origin: `https://fonts.gstatic.com/s/e/notoemoji/latest/${codePoint}/lottie.json`, icon, loop: !once, source: "Google Noto Emoji animations", license: "CC BY 4.0" }) as const

export const ANIMATIONS = [
  meteocon("sunny", "clear-day", "sunny", "clear daytime sky, sunshine, hot sunny weather"),
  meteocon("clear-night", "clear-night", "moon", "clear night sky, moon, sleep and night themes"),
  meteocon("partly-cloudy", "partly-cloudy-day", "partly-sunny", "sun with some clouds, mostly clear or partly cloudy daytime"),
  meteocon("partly-cloudy-night", "partly-cloudy-night", "cloudy-night", "moon with some clouds at night"),
  meteocon("cloudy", "cloudy", "cloud", "cloudy sky, mostly cloudy"),
  meteocon("overcast", "overcast", "cloud", "heavy grey overcast sky, gloomy"),
  meteocon("drizzle", "drizzle", "rainy", "light drizzle, light rain"),
  meteocon("rain", "rain", "rainy", "steady rain, wet weather"),
  meteocon("rain-showers", "partly-cloudy-day-rain", "rainy", "showers with sun breaks, scattered rain in the daytime"),
  meteocon("rain-showers-night", "partly-cloudy-night-rain", "rainy", "showers at night"),
  meteocon("thunderstorm", "thunderstorms-rain", "thunderstorm", "thunder and lightning storm with rain"),
  meteocon("snow", "snow", "snow", "snowfall, snowy weather, winter"),
  meteocon("sleet", "sleet", "snow", "sleet, freezing rain, icy mix"),
  meteocon("hail", "hail", "snow", "hail, ice falling from the sky, a hailstorm"),
  meteocon("fog", "fog", "cloud", "fog, mist, low visibility"),
  meteocon("haze", "haze", "cloud", "haze, smoke, dust, poor air quality"),
  meteocon("wind", "wind", "flag", "windy weather, breeze, gusts"),
  meteocon("tornado", "tornado", "alert-circle", "tornado, severe weather warning"),
  meteocon("rainbow", "rainbow-clear", "sunny", "rainbow, after the rain, a happy surprise"),
  meteocon("hot", "thermometer-sun", "thermometer", "high temperature, heat, heatwave"),
  meteocon("cold", "thermometer-colder", "thermometer", "low temperature, freezing, cold"),
  meteocon("humidity", "humidity", "water", "humidity, moisture level"),
  meteocon("sunrise", "sunrise", "sunny", "sunrise, morning, start of day"),
  meteocon("sunset", "sunset", "sunny", "sunset, evening, end of day"),
  meteocon("umbrella", "umbrella", "umbrella", "rain gear, chance of rain reminder"),

  noto("party", "1f389", "celebration", "sparkles", "celebrations, birthdays, achievement unlocked, welcome", true),
  noto("confetti", "1f38a", "celebration", "sparkles", "a big celebration, finishing a challenge, congratulations", true),
  noto("trophy", "1f3c6", "celebration", "trophy", "wins, awards, a goal reached, leaderboards", true),
  noto("gold-medal", "1f947", "celebration", "medal", "first place, winner, best result, top rank", true),
  noto("birthday-cake", "1f382", "celebration", "gift", "birthdays, anniversaries, bakery, desserts", true),
  noto("gift", "1f381", "celebration", "gift", "gifts, rewards, offers, surprises", true),
  noto("sparkles", "2728", "celebration", "sparkles", "something new, magic, freshly cleaned, premium"),

  noto("success", "2705", "state", "checkmark-circle", "a task or action completed successfully", true),
  noto("error", "274c", "state", "close-circle", "something failed, rejected, wrong answer", true),
  noto("warning", "26a0_fe0f", "state", "warning", "caution, a warning before a risky action"),
  noto("stop", "1f6d1", "state", "stop-circle", "blocked, not allowed, stop"),
  noto("question", "2753", "state", "help-circle", "help, FAQ, an unknown or a quiz question"),
  noto("important", "2757", "state", "alert-circle", "an important notice that needs attention"),
  noto("thinking", "1f914", "state", "help-circle", "searching, no results found, thinking it over"),
  noto("alarm", "23f0", "state", "alarm", "alarms, reminders, schedules, deadlines"),
  noto("hourglass", "23f3", "state", "hourglass", "waiting, time left, processing"),
  noto("bell", "1f514", "state", "notifications", "notifications, alerts, turning reminders on"),
  noto("lock", "1f512", "state", "lock-closed", "privacy, security, locked content"),
  noto("idea", "1f4a1", "state", "bulb", "tips, ideas, insights, suggestions"),
  noto("rocket", "1f680", "state", "rocket", "getting started, launching, boosts, fast progress"),
  noto("star", "2b50", "state", "star", "favorites, ratings, highlights"),
  noto("glowing-star", "1f31f", "state", "star", "something special, featured, premium"),
  noto("target", "1f3af", "state", "locate", "goals, focus, a bullseye, targets hit"),
  noto("thumbs-up", "1f44d", "state", "thumbs-up", "approval, well done, confirmation, likes"),
  noto("ok", "1f44c", "state", "checkmark", "all good, perfect, okay confirmation"),
  noto("hello", "1f44b", "state", "hand-left", "welcome, hello, goodbye, onboarding greeting"),
  noto("thanks", "1f64f", "state", "heart", "thank you, please, gratitude, meditation"),
  noto("chat", "1f4ac", "state", "chatbubble", "messages, comments, conversations, an empty inbox"),
  noto("brain", "1f9e0", "state", "bulb", "learning, memory, mind, smart suggestions"),
  noto("lightning", "26a1", "state", "flash", "energy, power, speed, electricity"),

  noto("happy", "1f60a", "mood", "happy", "a good mood, positive feedback, welcome"),
  noto("grin", "1f600", "mood", "happy", "a very happy mood, great day"),
  noto("love-eyes", "1f60d", "mood", "heart", "loved it, delighted, adoring"),
  noto("hearts-face", "1f970", "mood", "heart", "feeling loved, affection, caring"),
  noto("cool", "1f60e", "mood", "happy", "feeling cool, confident, relaxed"),
  noto("star-struck", "1f929", "mood", "star", "amazed, excited, impressed"),
  noto("hug", "1f917", "mood", "happy", "support, comfort, friendly care"),
  noto("sad", "1f622", "mood", "sad", "a sad mood, sorry, nothing here yet"),
  noto("crying", "1f62d", "mood", "sad", "a very sad mood, heartbreak, big disappointment"),
  noto("scared", "1f631", "mood", "sad", "shocked, scared, a nasty surprise"),
  noto("angry", "1f620", "mood", "sad", "an angry or frustrated mood"),

  noto("fire", "1f525", "fitness", "flame", "streaks, calories burned, trending, hot"),
  noto("strength", "1f4aa", "fitness", "barbell", "strength training, the gym, workouts, muscle"),
  noto("bicycle", "1f6b2", "fitness", "bicycle", "cycling, bike rides, commuting by bike"),
  noto("soccer", "26bd", "fitness", "football", "football (soccer), matches, team sports"),
  noto("basketball", "1f3c0", "fitness", "basketball", "basketball, courts, team sports"),
  noto("tennis", "1f3be", "fitness", "tennisball", "tennis, racket sports"),

  noto("water-drop", "1f4a7", "health", "water", "water intake, hydration, droplets"),
  noto("sleep", "1f634", "health", "bed", "sleep tracking, rest, bedtime"),
  noto("health", "1fa7a", "health", "medkit", "doctors, medical check-ups, health records"),
  noto("heart", "2764_fe0f", "health", "heart", "likes, love, favorites, heart health"),

  noto("apple", "1f34e", "food", "nutrition", "healthy eating, fruit, nutrition"),
  noto("vegetables", "1f966", "food", "leaf", "greens, healthy cooking, vegan food"),
  noto("coffee", "2615", "food", "cafe", "cafes, coffee, a morning break"),
  noto("wine", "1f377", "food", "wine", "wine, restaurants, evening drinks"),
  noto("cooking", "1f373", "food", "restaurant", "recipes, cooking, breakfast, a frying pan"),
  noto("pizza", "1f355", "food", "pizza", "pizza, fast food, takeaway"),

  noto("plane-takeoff", "1f6eb", "travel", "airplane", "flights, trips, departures"),
  noto("airplane", "2708_fe0f", "travel", "airplane", "air travel, bookings"),
  noto("car", "1f697", "travel", "car", "driving, rides, car rental"),
  noto("bus", "1f68c", "travel", "bus", "buses, public transport, commuting"),
  noto("fuel", "26fd", "travel", "car", "fuel, gas stations, refuelling"),
  noto("camping", "1f3d5_fe0f", "travel", "trail-sign", "camping, outdoors, hiking trips"),

  noto("cart", "1f6d2", "shopping", "cart", "shopping carts, checkout, groceries"),
  noto("package", "1f4e6", "shopping", "cube", "deliveries, orders, parcels"),
  noto("money-wings", "1f4b8", "shopping", "cash", "spending, expenses, money flying away"),
  noto("gem", "1f48e", "shopping", "diamond", "premium, luxury, valuable, jewelry"),

  noto("growth", "1f4c8", "finance", "trending-up", "growth, savings, gains, progress charts"),
  noto("decline", "1f4c9", "finance", "trending-down", "falling numbers, losses, a downward trend"),
  noto("chart", "1f4ca", "finance", "bar-chart", "statistics, reports, analytics"),

  noto("camera", "1f4f7", "media", "camera", "photos, camera, galleries"),
  noto("clapper", "1f3ac", "media", "film", "movies, video, film production"),
  noto("tv", "1f4fa", "media", "tv", "television, shows, streaming"),
  noto("guitar", "1f3b8", "media", "musical-notes", "guitars, bands, music lessons"),
  noto("music-notes", "1f3b6", "media", "musical-notes", "music, songs, playlists"),
  noto("drums", "1f941", "media", "musical-notes", "drums, rhythm, beats"),

  noto("house", "1f3e0", "lifestyle", "home", "home, real estate, rentals"),
  noto("broom", "1f9f9", "lifestyle", "sparkles", "cleaning, chores, tidying up"),
  noto("plant", "1f331", "lifestyle", "leaf", "gardening, plants, growth, eco"),
  noto("blossom", "1f338", "lifestyle", "flower", "spring, flowers, beauty, florists"),
  noto("ocean-wave", "1f30a", "lifestyle", "water", "the sea, beaches, surfing"),
  noto("cat", "1f431", "lifestyle", "paw", "cats, pets, animal care"),
  noto("dog", "1f415", "lifestyle", "paw", "dogs, pets, walks, animal care"),
  noto("love-letter", "1f48c", "lifestyle", "mail", "love notes, dating, messages of affection"),
  noto("books", "1f4da", "lifestyle", "book", "books, reading, studying, libraries"),
  noto("laptop", "1f4bb", "lifestyle", "laptop", "work, coding, computers"),
  noto("tools", "1f6e0_fe0f", "lifestyle", "construct", "repairs, maintenance, settings"),
] as const satisfies readonly AnimationEntry[]

export type AnimationName = (typeof ANIMATIONS)[number]["name"]

/** The credit line every app showing an animation needs (Noto's CC BY 4.0 requires attribution, Meteocons' MIT keeps its notice). */
export const ANIMATION_CREDITS = [...new Set(ANIMATIONS.map((a) => `${a.source} (${a.license})`))].join(", ")

/** The catalog as the prompts show it, one line per animation, grouped by category. */
export function animationCatalogDoc(): string {
  const categories = [...new Set(ANIMATIONS.map((a) => a.category))]
  return categories
    .map((c) => `${c}:\n${ANIMATIONS.filter((a) => a.category === c).map((a) => `  ${a.name}: ${a.use}`).join("\n")}`)
    .join("\n")
}
