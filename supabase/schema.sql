-- Supabase schema for the Exam-Cell workspace (PRODUCTION).
-- Run this in the Supabase SQL Editor (project owner / postgres role).
--
-- PRODUCTION SECURITY MODEL
-- -------------------------
-- This app stores workspace records as client-side AES-GCM encrypted payloads
-- (`app_records.payload`/`iv`) and stores file blobs encrypted before upload.
-- The database never receives plaintext workspace records.
--
-- IMPORTANT: The current app client uses a browser anon key + custom app auth
-- (not Supabase Auth sessions). Therefore Postgres cannot identify an end user
-- from anon requests, and safe per-user RLS is NOT possible for direct anon
-- table access.
--
-- Real production deployment must use ONE of these modes:
--
--   MODE A (recommended now): Trusted backend only
--     - Keep RLS enabled with NO client policies (deny-by-default).
--     - Do NOT expose table access to anon/authenticated clients.
--     - Access Supabase from a trusted backend using the service_role key
--       (server-side only), after your app/backend verifies the user.
--     - Keep the service_role key out of the browser/.env VITE_* vars.
--
--   MODE B (recommended target): Supabase Auth + RLS
--     - Migrate app login to Supabase Auth (real Supabase sessions).
--     - Add owner/workspace columns and RLS policies bound to auth.uid().
--     - Then allow authenticated client access via policies (see templates below).
--
-- Do NOT add permissive "using (true)" policies for anon in production.

begin;

-- ---------------------------------------------------------------------------
-- Extensions / helpers
-- ---------------------------------------------------------------------------
create extension if not exists pgcrypto;

create or replace function public.set_updated_at()
returns trigger
language plpgsql
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

-- ---------------------------------------------------------------------------
-- 1) Users / accounts (used by src/services/supabaseUsers.ts)
--    Contains password hashes and wrapped workspace key material. Sensitive.
-- ---------------------------------------------------------------------------
create table if not exists public.app_users (
  id text primary key,
  username text not null,
  email text,
  mobile text,
  display_name text,
  role text not null default 'admin',
  password_salt text,
  password_hash text,
  password_iterations integer check (password_iterations is null or password_iterations > 0),
  password_kdf text,
  key_salt text,
  wrapped_key text,
  logo_data_url text,
  totp_enabled boolean not null default false,
  totp_secret_enc text,
  totp_verified_at timestamptz,
  backup_codes jsonb not null default '[]'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  is_active boolean not null default true,
  last_login_at timestamptz,
  settings jsonb,
  constraint app_users_username_unique unique (username),
  constraint app_users_email_unique unique (email),
  constraint app_users_role_check check (role in ('admin', 'staff'))
);

create index if not exists app_users_username_idx on public.app_users (lower(username));
create index if not exists app_users_email_idx on public.app_users (lower(email));
create index if not exists app_users_active_idx on public.app_users (is_active);

drop trigger if exists trg_app_users_updated_at on public.app_users;
create trigger trg_app_users_updated_at
before update on public.app_users
for each row execute function public.set_updated_at();

-- ---------------------------------------------------------------------------
-- 2) Encrypted workspace records (used by src/services/db/index.ts)
--    payload/iv are ciphertext; plaintext is decrypted only in client memory.
-- ---------------------------------------------------------------------------
create table if not exists public.app_records (
  store text not null,
  id text not null,
  payload text not null,
  iv text not null,
  updated_at timestamptz not null default now(),
  primary key (store, id),
  constraint app_records_store_check check (length(trim(store)) > 0),
  constraint app_records_id_check check (length(trim(id)) > 0),
  constraint app_records_payload_check check (length(payload) > 0),
  constraint app_records_iv_check check (length(iv) > 0)
);

create index if not exists app_records_store_idx on public.app_records (store);
create index if not exists app_records_updated_at_idx on public.app_records (updated_at desc);

drop trigger if exists trg_app_records_updated_at on public.app_records;
create trigger trg_app_records_updated_at
before update on public.app_records
for each row execute function public.set_updated_at();

-- ---------------------------------------------------------------------------
-- 3) Storage bucket for encrypted generated documents/templates
-- ---------------------------------------------------------------------------
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'workspace-files',
  'workspace-files',
  false,
  52428800, -- 50 MB
  null      -- app uploads encrypted blobs (octet-stream); keep null unless you enforce MIME types
)
on conflict (id) do update
set public = excluded.public,
    file_size_limit = excluded.file_size_limit;

-- ---------------------------------------------------------------------------
-- 4) Row Level Security (PRODUCTION DEFAULT: DENY DIRECT CLIENT ACCESS)
-- ---------------------------------------------------------------------------
alter table public.app_users enable row level security;
alter table public.app_records enable row level security;
alter table public.app_users force row level security;
alter table public.app_records force row level security;

-- No policies are created for anon/authenticated.
-- Result: anon/authenticated clients cannot read/write these tables.
-- service_role bypasses RLS (use only in trusted backend/server environment).

-- Optional hardening: revoke direct table privileges from client roles.
-- (RLS already blocks access; this is defense-in-depth.)
revoke all on table public.app_users from anon, authenticated;
revoke all on table public.app_records from anon, authenticated;

-- ---------------------------------------------------------------------------
-- 5) Storage RLS (PRODUCTION DEFAULT: DENY DIRECT CLIENT ACCESS)
-- ---------------------------------------------------------------------------
-- storage.objects RLS is managed by Supabase; keep bucket private.
-- Do not create permissive public/anon policies for workspace-files.
-- Access files via trusted backend (service role) or signed URLs created server-side.

-- MODE B TEMPLATE (only after migrating to Supabase Auth + owner/workspace columns)
-- -------------------------------------------------------------------------------
-- Example schema changes:
--   alter table public.app_records add column owner_id uuid references auth.users(id);
--   alter table public.app_records add column workspace_id uuid;
--   create index on public.app_records (owner_id, workspace_id, store);
--
-- Example policies:
--   create policy "app_records_select_own"
--     on public.app_records for select
--     to authenticated
--     using (owner_id = auth.uid());
--
--   create policy "app_records_insert_own"
--     on public.app_records for insert
--     to authenticated
--     with check (owner_id = auth.uid());
--
--   create policy "app_records_update_own"
--     on public.app_records for update
--     to authenticated
--     using (owner_id = auth.uid())
--     with check (owner_id = auth.uid());
--
--   create policy "app_records_delete_own"
--     on public.app_records for delete
--     to authenticated
--     using (owner_id = auth.uid());
--
-- Storage policy template (authenticated, path-scoped by user/workspace):
--   create policy "workspace_files_read_own"
--     on storage.objects for select to authenticated
--     using (bucket_id = 'workspace-files' and (storage.foldername(name))[1] = auth.uid()::text);
--   create policy "workspace_files_write_own"
--     on storage.objects for insert to authenticated
--     with check (bucket_id = 'workspace-files' and (storage.foldername(name))[1] = auth.uid()::text);

commit;
