-- =====================================================================
-- Droit Public — migration v9: متابعة الدراسة وملاحظات الطالب
-- آمن لإعادة التنفيذ. لا يحذف جداول أو بيانات ولا يغيّر الحسابات أو الأدوار.
-- يعتمد على وجود: auth.users, public.profiles, public.lessons,
-- public.is_admin() و public.can_read_content().
-- نفّذه بعد migrations السابقة، بعد مراجعة البنية الحالية.
-- =====================================================================

create table if not exists public.student_learning_state (
  user_id uuid primary key references auth.users(id) on delete cascade,
  last_lesson_id text references public.lessons(id) on delete set null,
  last_opened_at timestamptz,
  updated_at timestamptz not null default now()
);

create table if not exists public.student_notes (
  user_id uuid not null references auth.users(id) on delete cascade,
  lesson_id text not null references public.lessons(id) on delete cascade,
  note text not null default '' check (char_length(note) <= 12000),
  updated_at timestamptz not null default now(),
  primary key (user_id, lesson_id)
);

create index if not exists student_notes_lesson_idx
  on public.student_notes (lesson_id);

alter table public.student_learning_state enable row level security;
alter table public.student_notes enable row level security;

-- تقدم الدراسة: الطالب يرى ويعدّل سجله فقط، والمدير يستطيع الاطلاع لأغراض الإحصاء.
drop policy if exists "learning_state: own or admin read" on public.student_learning_state;
create policy "learning_state: own or admin read"
  on public.student_learning_state for select to authenticated
  using (user_id = auth.uid() or public.is_admin());

drop policy if exists "learning_state: own insert" on public.student_learning_state;
create policy "learning_state: own insert"
  on public.student_learning_state for insert to authenticated
  with check (user_id = auth.uid() and public.can_read_content());

drop policy if exists "learning_state: own update" on public.student_learning_state;
create policy "learning_state: own update"
  on public.student_learning_state for update to authenticated
  using (user_id = auth.uid() and public.can_read_content())
  with check (user_id = auth.uid() and public.can_read_content());

drop policy if exists "learning_state: own delete" on public.student_learning_state;
create policy "learning_state: own delete"
  on public.student_learning_state for delete to authenticated
  using (user_id = auth.uid());

-- الملاحظات شخصية بالكامل: لا يقرأها المدير ولا أي طالب آخر.
drop policy if exists "student_notes: own read" on public.student_notes;
create policy "student_notes: own read"
  on public.student_notes for select to authenticated
  using (user_id = auth.uid() and public.can_read_content());

drop policy if exists "student_notes: own insert" on public.student_notes;
create policy "student_notes: own insert"
  on public.student_notes for insert to authenticated
  with check (user_id = auth.uid() and public.can_read_content());

drop policy if exists "student_notes: own update" on public.student_notes;
create policy "student_notes: own update"
  on public.student_notes for update to authenticated
  using (user_id = auth.uid() and public.can_read_content())
  with check (user_id = auth.uid() and public.can_read_content());

drop policy if exists "student_notes: own delete" on public.student_notes;
create policy "student_notes: own delete"
  on public.student_notes for delete to authenticated
  using (user_id = auth.uid());

grant select, insert, update, delete on public.student_learning_state to authenticated;
grant select, insert, update, delete on public.student_notes to authenticated;
