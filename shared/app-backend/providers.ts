// The backend providers a creator can connect a generated app to. Frontend
// (Connect dialog) and backend (adapter registry) both read this list, so
// offering a new provider starts with one entry here plus a server adapter in
// backend/src/services/app-backend/<id>/.

/**
 * The module compiled code reaches the app's server side through (push registration, APIs that need a key), so the
 * compiler never knows which provider an app uses. Every provider with server features writes its own version of it
 * (AppClient.calls on the server) exporting:
 *   callFunction(name: string, body: unknown): Promise<{ data?: unknown; error?: { code?: string; message: string } }>
 *   streamFunction(name: string, body: Record<string, unknown>, onText: (piece: string) => void): the same promise; the
 *     answer's text goes to onText as it is written, or comes back as data from a function that answers in one go
 *   watchCollections(names: string[], onChange: (name: string) => void, onReady: () => void): () => void
 *     (tells of changes to records the person may read; onReady each time it starts listening, also after a lost connection)
 *   joinRoom(collection: string, id: string, me: Person, room: { presence: boolean; onPeople: (list: Person[]) => void;
 *     onEvent: (event: string, data: unknown, from: Person) => void }): { send(event, data): void; leave(): void }
 *     (Person is { id, name }; lets in only people who may read that record, and joins again by itself after a lost connection)
 *   callProcedure(name: string, args: Record<string, unknown>): Promise<unknown>  (throws a message fit to show)
 */
export const BACKEND_CALLS_PATH = "lib/backend-calls.ts"
export const BACKEND_CALLS_MODULE = "@/lib/backend-calls"

/** Every service a provider may offer; each provider picks its own subset. */
export const BACKEND_SERVICE_INFO = {
  postgres: {
    label: "Database",
    body: "Postgres for the app's records, synced live.",
  },
  auth: {
    label: "Authentication",
    body: "Sign up, sign in and password reset for your users.",
  },
  storage: {
    label: "File storage",
    body: "Photos and files your users upload.",
  },
} as const;

export type BackendService = keyof typeof BACKEND_SERVICE_INFO;

/** What an app's own backend does beyond data, auth and files. The compiler, checks and panels ask this, never a provider's name. */
export type BackendFeatures = {
  /** Sends the manifest's "notify" pushes from the app's database. */
  push: boolean
  /** Runs the app's server side for APIs that need a key, and keeps those keys. */
  serverApis: boolean
  /** Runs the app's AI tasks and chats (server.ai) with the creator's AI: their own OpenAI-compatible key, or Tendril's. */
  ai: boolean
  /** Tells an open app when records of a "live" collection change. */
  live: boolean
  /** Passes on what people looking at the same record tell each other ("room"): who is there, typing, a game's moves. */
  rooms: boolean
  /** Keeps who has which role ("roles"), and applies rules and pushes that name them. */
  roles: boolean
}

export const NO_BACKEND_FEATURES: BackendFeatures = { push: false, serverApis: false, ai: false, live: false, rooms: false, roles: false }

type ProviderInfo = {
  label: string;
  /** One line for the Connect dialog. */
  tagline: string;
  dashboardUrl: string;
  /** Who pays for what, shown before setup. */
  billing: string;
  /** Offered services, in display order. */
  services: readonly BackendService[];
  /** What the app runtime can't work without; always deployed. */
  required: readonly BackendService[];
  features: BackendFeatures;
  /** Key names the provider keeps for itself, so an app's own key can't take one. */
  reservedKeyPrefixes: readonly string[];
  /** The app files its client is made of (platform-owned: screens never write them). */
  clientPaths: readonly string[];
};

export const BACKEND_PROVIDERS = {
  supabase: {
    label: "Supabase",
    tagline:
      "A new Supabase project with Postgres, Auth and Storage, in your own Supabase organization.",
    dashboardUrl: "https://supabase.com/dashboard",
    billing:
      "Usage is billed to your Supabase organization. A free organization can only keep two active projects.",
    services: ["postgres", "auth", "storage"],
    required: ["postgres", "auth", "storage"],
    features: { push: true, serverApis: true, ai: true, live: true, rooms: true, roles: true },
    reservedKeyPrefixes: ["SUPABASE_"],
    clientPaths: ["lib/supabase.ts", "lib/supabase-config.ts"],
  },
} as const satisfies Record<string, ProviderInfo>;

export type BackendProviderId = keyof typeof BACKEND_PROVIDERS;

export const BACKEND_PROVIDER_IDS = Object.keys(
  BACKEND_PROVIDERS,
) as BackendProviderId[];

/** Preselected in the Connect dialog, and used when a new request doesn't name a provider. */
export const DEFAULT_BACKEND_PROVIDER: BackendProviderId = "supabase";

export function isBackendProviderId(v: unknown): v is BackendProviderId {
  return typeof v === "string" && Object.hasOwn(BACKEND_PROVIDERS, v);
}

export function providerInfo(id: BackendProviderId): ProviderInfo {
  return BACKEND_PROVIDERS[id];
}

/** The provider's services picked in `raw` (array or comma list), always including the required ones, in display order. */
export function parseServices(
  provider: BackendProviderId,
  raw: unknown,
): BackendService[] {
  const { services, required } = providerInfo(provider);
  const list = Array.isArray(raw)
    ? raw
    : typeof raw === "string"
      ? raw.split(",")
      : [];
  const picked = new Set<string>(required);
  for (const s of list) picked.add(String(s).trim());
  return services.filter((s) => picked.has(s));
}

/** Connection state of one provider for the signed-in creator. */
export type BackendProviderStatus = {
  id: BackendProviderId;
  configured: boolean;
  accountConnected: boolean;
};

/** The features of the backend an app is connected to. Only an app that talks to its provider directly has any: one connected through this server (or none) has no server side of its own. */
export function backendFeatures(backend: { provider: string; direct?: boolean }): BackendFeatures {
  return backend.direct && isBackendProviderId(backend.provider) ? providerInfo(backend.provider).features : NO_BACKEND_FEATURES
}

/** Key names no provider lets an app use, whichever it is connected to now: it may move to another. */
export const RESERVED_KEY_PREFIXES: readonly string[] = BACKEND_PROVIDER_IDS.flatMap((id) => BACKEND_PROVIDERS[id].reservedKeyPrefixes)

/** Every provider's client files. */
export const PROVIDER_CLIENT_PATHS: readonly string[] = BACKEND_PROVIDER_IDS.flatMap((id) => BACKEND_PROVIDERS[id].clientPaths)
