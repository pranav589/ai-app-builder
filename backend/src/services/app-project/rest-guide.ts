// How the conversion step is told to use the REST client (rest-client.ts).

const REST_ROUTES = `  GET    /collections/:name       -> the collection's records (an array)
  POST   /collections/:name       -> create one; body is its fields, answers the created record
  GET    /collections/:name/:id   -> one record
  PATCH  /collections/:name/:id   -> update it; body is the patch, answers the updated record
  DELETE /collections/:name/:id   -> remove it
  POST   /collections/:name/query -> body { where?, sort?, limit?, cursor?, expand? } -> { items, nextCursor? }
      where: { field: value | { eq, ne, gt, gte, lt, lte, in, contains, isNull } }, every entry must match (at most 6); "$me" is allowed for ownerId only (the signed-in user's own records); list, json and location fields take only isNull
      sort: [{ field, dir: "asc"|"desc" }] by createdAt, updatedAt or a number/date field (default newest first); limit 1-100 (default 30); cursor: the previous page's nextCursor
      expand: relation field names (at most 3) whose parent record comes embedded on each item as "<field>_"
      Computed fields (marked "Computed" in the data model) arrive on every record, read-only.
  GET    /settings                -> the settings object
  PUT    /settings/:key           -> body { value: ... }
  POST   /auth/sign-up            -> body { name?, email, password } -> { token, user }
  POST   /auth/sign-in            -> body { email, password } -> { token, user } (the session is stored for you automatically)
  POST   /auth/sign-out           -> no body
  POST   /auth/reset-password     -> body { email }
  GET    /auth/me                 -> the signed-in user, or null
  DELETE /auth/me                 -> deletes the signed-in user's account and everything they own
  POST   /uploads                 -> body { dataUrl } -> { url }`

export const REST_GUIDE = `- Replace the store read with a React Query "useQuery" call against the matching REST route (see below), using "api" from "@/lib/api": const { data, isPending } = useQuery({ queryKey: [...], queryFn: () => api.get("/collections/<name>").then((r) => r.data) }).
- Replace an insert/update/remove with a "useMutation" (also from "@tanstack/react-query"), calling the matching api.post/patch/delete, and invalidate the query it affects in onSuccess with useQueryClient().
- Import "api" (and "getApiErrorMessage" if a file already shows errors) from "@/lib/api"; it already exists and is configured, don't rewrite it.

REST routes (the axios instance "api" already has the right base URL and app key):
${REST_ROUTES}`
