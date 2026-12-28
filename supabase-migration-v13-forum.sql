-- =====================================================================
-- Droit Public — migration v13: فضاء التفاعل (أسئلة الطلبة + الإبلاغ + سجل الإشراف)
-- آمن لإعادة التنفيذ. يضيف جداول ودوال وسياسات فقط، ولا يحذف أي بيانات.
-- =====================================================================

-- 1) أسئلة الطلبة
create table if not exists public.academic_questions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  subject_key text not null default '',
  lesson_id text references public.lessons(id) on delete set null,
  title text not null check (char_length(title) between 5 and 200),
  body text not null check (char_length(body) between 10 and 4000),
  status text not null default 'published' check (status in ('published', 'hidden')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists academic_questions_subject_idx on public.academic_questions (subject_key, created_at desc);

-- 2) أجوبة الطلبة
create table if not exists public.academic_answers (
  id uuid primary key default gen_random_uuid(),
  question_id uuid not null references public.academic_questions(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  body text not null check (char_length(body) between 2 and 4000),
  status text not null default 'published' check (status in ('published', 'hidden')),
  created_at timestamptz not null default now()
);
create index if not exists academic_answers_question_idx on public.academic_answers (question_id, created_at);

-- 3) البلاغات (مرة واحدة لكل طالب ولكل محتوى)
create table if not exists public.content_reports (
  id bigint generated always as identity primary key,
  reporter_id uuid not null references auth.users(id) on delete cascade,
  target_type text not null check (target_type in ('question', 'answer')),
  target_id uuid not null,
  reason text not null default '' check (char_length(reason) <= 500),
  status text not null default 'open' check (status in ('open', 'resolved', 'dismissed')),
  created_at timestamptz not null default now(),
  unique (reporter_id, target_type, target_id)
);
create index if not exists content_reports_status_idx on public.content_reports (status, created_at desc);

-- 4) سجل إجراءات الإشراف
create table if not exists public.moderation_log (
  id bigint generated always as identity primary key,
  admin_id uuid references auth.users(id) on delete set null,
  action text not null,
  target_type text not null,
  target_id uuid,
  note text not null default '',
  created_at timestamptz not null default now()
);

-- ---------------------------------------------------------------------
-- حارس: الطالب لا يغيّر حالة الإشراف ولا صاحب المحتوى
-- ---------------------------------------------------------------------
create or replace function public.guard_content_moderation()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if new.user_id is distinct from old.user_id then
    raise exception 'owner_change_forbidden' using errcode = '42501';
  end if;
  if not public.is_admin() and new.status is distinct from old.status then
    raise exception 'moderation_forbidden' using errcode = '42501';
  end if;
  return new;
end;
$$;

drop trigger if exists academic_questions_guard on public.academic_questions;
create trigger academic_questions_guard before update on public.academic_questions
  for each row execute function public.guard_content_moderation();

drop trigger if exists academic_answers_guard on public.academic_answers;
create trigger academic_answers_guard before update on public.academic_answers
  for each row execute function public.guard_content_moderation();

-- ---------------------------------------------------------------------
-- RLS
-- ---------------------------------------------------------------------
alter table public.academic_questions enable row level security;
alter table public.academic_answers enable row level security;
alter table public.content_reports enable row level security;
alter table public.moderation_log enable row level security;

-- الأسئلة: يراها الحسابات المفعّلة إذا كانت منشورة، ويرى صاحبها ومدير المنصة كل شيء
drop policy if exists "questions: read" on public.academic_questions;
create policy "questions: read" on public.academic_questions for select to authenticated
  using (public.can_read_content() and (status = 'published' or user_id = auth.uid() or public.is_admin()));
drop policy if exists "questions: insert own" on public.academic_questions;
create policy "questions: insert own" on public.academic_questions for insert to authenticated
  with check (user_id = auth.uid() and public.can_read_content());
drop policy if exists "questions: update own or admin" on public.academic_questions;
create policy "questions: update own or admin" on public.academic_questions for update to authenticated
  using (user_id = auth.uid() or public.is_admin())
  with check (user_id = auth.uid() or public.is_admin());
drop policy if exists "questions: delete own or admin" on public.academic_questions;
create policy "questions: delete own or admin" on public.academic_questions for delete to authenticated
  using (user_id = auth.uid() or public.is_admin());

-- الأجوبة: نفس المنطق
drop policy if exists "answers: read" on public.academic_answers;
create policy "answers: read" on public.academic_answers for select to authenticated
  using (public.can_read_content() and (status = 'published' or user_id = auth.uid() or public.is_admin()));
drop policy if exists "answers: insert own" on public.academic_answers;
create policy "answers: insert own" on public.academic_answers for insert to authenticated
  with check (user_id = auth.uid() and public.can_read_content());
drop policy if exists "answers: update own or admin" on public.academic_answers;
create policy "answers: update own or admin" on public.academic_answers for update to authenticated
  using (user_id = auth.uid() or public.is_admin())
  with check (user_id = auth.uid() or public.is_admin());
drop policy if exists "answers: delete own or admin" on public.academic_answers;
create policy "answers: delete own or admin" on public.academic_answers for delete to authenticated
  using (user_id = auth.uid() or public.is_admin());

-- البلاغات: الطالب يرسل بلاغه ويرى بلاغاته، والمدير يرى ويعالج الكل
drop policy if exists "reports: insert own" on public.content_reports;
create policy "reports: insert own" on public.content_reports for insert to authenticated
  with check (reporter_id = auth.uid() and public.can_read_content());
drop policy if exists "reports: read own or admin" on public.content_reports;
create policy "reports: read own or admin" on public.content_reports for select to authenticated
  using (reporter_id = auth.uid() or public.is_admin());
drop policy if exists "reports: admin update" on public.content_reports;
create policy "reports: admin update" on public.content_reports for update to authenticated
  using (public.is_admin()) with check (public.is_admin());
drop policy if exists "reports: admin delete" on public.content_reports;
create policy "reports: admin delete" on public.content_reports for delete to authenticated
  using (public.is_admin());

-- سجل الإشراف: المدير فقط
drop policy if exists "moderation_log: admin read" on public.moderation_log;
create policy "moderation_log: admin read" on public.moderation_log for select to authenticated
  using (public.is_admin());
drop policy if exists "moderation_log: admin insert" on public.moderation_log;
create policy "moderation_log: admin insert" on public.moderation_log for insert to authenticated
  with check (public.is_admin() and admin_id = auth.uid());

grant select, insert, update, delete on public.academic_questions to authenticated;
grant select, insert, update, delete on public.academic_answers to authenticated;
grant select, insert, update, delete on public.content_reports to authenticated;
grant select, insert on public.moderation_log to authenticated;
