INSERT INTO "provider_connections" ("user_id", "provider", "access_token_enc", "meta", "status", "connected_at", "created_at", "updated_at")
SELECT "user_id", 'cloudhike', "access_token_enc", jsonb_build_object('mcpUrl', "mcp_url", 'apiUrl', "api_url"), "status", "connected_at", "created_at", "updated_at"
FROM "cloudhike_connections"
ON CONFLICT ("user_id", "provider") DO NOTHING;--> statement-breakpoint
DROP TABLE "cloudhike_connections" CASCADE;
