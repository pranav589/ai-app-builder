-- The creator's own design.md for a project; null means the built-in default design applies.
-- Safe to run more than once.
alter table projects add column if not exists design_doc text;
