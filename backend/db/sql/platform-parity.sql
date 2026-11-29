-- Constraints and indexes the drizzle migrations don't create (users, projects and messages are only
-- mirrored in db/schema.ts). Safe to run more than once, and a no-op where they already exist.
create unique index if not exists users_email_unique on users (email);
create index if not exists idx_projects_user_id on projects (user_id);
create index if not exists idx_messages_project_id on messages (project_id);
