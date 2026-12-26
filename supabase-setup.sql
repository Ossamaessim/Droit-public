-- =====================================================================
-- Droit-public : comptes, rôle administrateur et progression par utilisateur
-- À exécuter une seule fois dans Supabase > SQL Editor (projet hsfhrmcwohijqxrpwpwg).
-- =====================================================================

-- 1. Profils (un par compte, créé automatiquement à l'inscription)
create table if not exists public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  email text,
  role text not null default 'user' check (role in ('user', 'admin')),
  created_at timestamptz not null default now()
);

-- 2. Progression de chaque utilisateur
create table if not exists public.user_progress (
  user_id uuid primary key references auth.users(id) on delete cascade,
  done text[] not null default '{}',
  saved text[] not null default '{}',
  updated_at timestamptz not null default now()
);

-- 3. Création automatique du profil à chaque nouveau compte
create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  insert into public.profiles (id, email)
  values (new.id, new.email)
  on conflict (id) do nothing;
  return new;
end;
$$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

-- Rattraper les comptes déjà existants (dont le vôtre)
insert into public.profiles (id, email)
select id, email from auth.users
on conflict (id) do nothing;

-- 4. Fonction utilitaire : l'utilisateur courant est-il administrateur ?
--    (security definer évite la récursion des politiques RLS)
create or replace function public.is_admin()
returns boolean
language sql
security definer
stable
set search_path = public
as $$
  select exists (
    select 1 from public.profiles
    where id = auth.uid() and role = 'admin'
  );
$$;

-- 5. Row Level Security : chacun ne voit et ne modifie que ses données
alter table public.profiles enable row level security;
alter table public.user_progress enable row level security;

drop policy if exists "profiles: lecture propre ou admin" on public.profiles;
create policy "profiles: lecture propre ou admin"
  on public.profiles for select to authenticated
  using (id = auth.uid() or public.is_admin());

drop policy if exists "progress: lecture propre ou admin" on public.user_progress;
create policy "progress: lecture propre ou admin"
  on public.user_progress for select to authenticated
  using (user_id = auth.uid() or public.is_admin());

drop policy if exists "progress: insertion propre" on public.user_progress;
create policy "progress: insertion propre"
  on public.user_progress for insert to authenticated
  with check (user_id = auth.uid());

drop policy if exists "progress: mise à jour propre" on public.user_progress;
create policy "progress: mise à jour propre"
  on public.user_progress for update to authenticated
  using (user_id = auth.uid())
  with check (user_id = auth.uid());

-- Aucune politique d'écriture sur profiles : le rôle ne peut être changé que depuis le SQL Editor.
-- Aucune politique de suppression sur user_progress : la progression n'est pas effaçable depuis le site.

-- 6. Compte administrateur (à exécuter APRÈS avoir créé le compte sur le site)
update public.profiles
set role = 'admin'
where email = 'ossamaessimi@gmail.com';
