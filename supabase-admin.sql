-- =====================================================================
-- Droit-public : لوحة التحكم، حالة الحساب، حماية المحتوى والملفات
-- نفّذ هذا الملف بعد supabase-setup.sql، ثم supabase-content.sql.
-- آمن لإعادة التنفيذ.
-- =====================================================================

-- 1. حالة الوصول لكل حساب: pending (بانتظار الموافقة) / approved / blocked
--    الحسابات الموجودة قبل هذا الملف تبقى approved، والحسابات الجديدة تبدأ pending.
alter table public.profiles
  add column if not exists access text not null default 'approved'
  check (access in ('pending', 'approved', 'blocked'));
alter table public.profiles alter column access set default 'pending';

-- 2. هل يحق للمستخدم الحالي قراءة المحتوى؟ (مدير أو حساب موافق عليه)
create or replace function public.can_read_content()
returns boolean
language sql
security definer
stable
set search_path = public
as $$
  select exists (
    select 1 from public.profiles
    where id = auth.uid() and (role = 'admin' or access = 'approved')
  );
$$;

-- 3. المدير يستطيع تعديل الحسابات (الحالة والدور)
drop policy if exists "profiles: admin modifie" on public.profiles;
create policy "profiles: admin modifie"
  on public.profiles for update to authenticated
  using (public.is_admin()) with check (public.is_admin());

-- 4. الجداول: المواد والدروس والاختبار والملفات
create table if not exists public.subjects (
  key text primary key,
  label text not null,
  icon text not null default '📖',
  sort_order int not null default 0,
  published boolean not null default true
);

create table if not exists public.lessons (
  id text primary key,
  subject_key text not null references public.subjects(key) on update cascade on delete restrict,
  icon text not null default '📖',
  title text not null,
  description text not null default '',
  intro text not null default '',
  sections jsonb not null default '[]'::jsonb,
  problem text not null default '',
  questions jsonb not null default '[]'::jsonb,
  takeaway text not null default '',
  sort_order int not null default 0,
  published boolean not null default true,
  updated_at timestamptz not null default now()
);

create table if not exists public.quiz_questions (
  id bigint generated always as identity primary key,
  question text not null,
  options jsonb not null check (jsonb_array_length(options) between 2 and 4),
  correct int not null check (correct between 0 and 3),
  explanation text not null default '',
  sort_order int not null default 0,
  published boolean not null default true
);

create table if not exists public.documents (
  id uuid primary key default gen_random_uuid(),
  title text not null,
  description text not null default '',
  storage_path text not null unique,
  group_key text not null check (group_key in ('legal', 'guide')),
  sort_order int not null default 0,
  published boolean not null default true,
  created_at timestamptz not null default now()
);

-- 5. RLS: القراءة للحسابات الموافق عليها فقط (والمنشور فقط، إلا للمدير)، والكتابة للمدير فقط
alter table public.subjects enable row level security;
alter table public.lessons enable row level security;
alter table public.quiz_questions enable row level security;
alter table public.documents enable row level security;

drop policy if exists "subjects: lecture" on public.subjects;
create policy "subjects: lecture" on public.subjects for select to authenticated
  using (public.can_read_content() and (published or public.is_admin()));
drop policy if exists "subjects: admin" on public.subjects;
create policy "subjects: admin" on public.subjects for all to authenticated
  using (public.is_admin()) with check (public.is_admin());

drop policy if exists "lessons: lecture" on public.lessons;
create policy "lessons: lecture" on public.lessons for select to authenticated
  using (public.can_read_content() and (published or public.is_admin()));
drop policy if exists "lessons: admin" on public.lessons;
create policy "lessons: admin" on public.lessons for all to authenticated
  using (public.is_admin()) with check (public.is_admin());

drop policy if exists "quiz: lecture" on public.quiz_questions;
create policy "quiz: lecture" on public.quiz_questions for select to authenticated
  using (public.can_read_content() and (published or public.is_admin()));
drop policy if exists "quiz: admin" on public.quiz_questions;
create policy "quiz: admin" on public.quiz_questions for all to authenticated
  using (public.is_admin()) with check (public.is_admin());

drop policy if exists "documents: lecture" on public.documents;
create policy "documents: lecture" on public.documents for select to authenticated
  using (public.can_read_content() and (published or public.is_admin()));
drop policy if exists "documents: admin" on public.documents;
create policy "documents: admin" on public.documents for all to authenticated
  using (public.is_admin()) with check (public.is_admin());

-- 6. Bucket خاص للملفات PDF (غير عام: لا رابط مباشر بدون توقيع)
insert into storage.buckets (id, name, public)
values ('pdfs', 'pdfs', false)
on conflict (id) do nothing;

drop policy if exists "pdfs: lecture approuvee" on storage.objects;
create policy "pdfs: lecture approuvee" on storage.objects for select to authenticated
  using (bucket_id = 'pdfs' and public.can_read_content());

drop policy if exists "pdfs: admin" on storage.objects;
create policy "pdfs: admin" on storage.objects for all to authenticated
  using (bucket_id = 'pdfs' and public.is_admin())
  with check (bucket_id = 'pdfs' and public.is_admin());

-- 7. الحسابات غير الموافق عليها لا تكتب تقدماً (ولا تقرأ المحتوى)
drop policy if exists "progress: insertion propre" on public.user_progress;
create policy "progress: insertion propre" on public.user_progress for insert to authenticated
  with check (user_id = auth.uid() and public.can_read_content());
drop policy if exists "progress: mise à jour propre" on public.user_progress;
create policy "progress: mise à jour propre" on public.user_progress for update to authenticated
  using (user_id = auth.uid() and public.can_read_content())
  with check (user_id = auth.uid() and public.can_read_content());

-- 8. فحص فقط: لا يغيّر أي حساب أو صلاحية. ينبّه إذا لم يكن حساب المدير role = admin.
do $$
begin
  if not exists (select 1 from public.profiles where email = 'ossamaessimi@gmail.com' and role = 'admin') then
    raise notice 'تنبيه: حساب المدير ossamaessimi@gmail.com ليس role = admin. لم يتم تغييره تلقائياً.';
  end if;
end $$;

-- 9. فحص فقط: bucket pdfs يجب أن يكون خاصاً. لا يتم تغييره تلقائياً.
do $$
begin
  if exists (select 1 from storage.buckets where id = 'pdfs' and public) then
    raise notice 'تنبيه: bucket pdfs عام. غيّره يدوياً إلى خاص من لوحة Storage بعد مراجعة الأمر.';
  end if;
end $$;
