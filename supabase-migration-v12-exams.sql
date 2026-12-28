-- =====================================================================
-- Droit Public — migration v12: بنك الامتحانات (QCM، موقوت، تصحيح من قاعدة البيانات)
-- آمن لإعادة التنفيذ. يضيف جداول جديدة ودوال فقط.
-- لا يغيّر quiz_questions ولا quiz_results ولا الحسابات ولا الأدوار، ولا يحذف أي بيانات.
-- =====================================================================

-- 1) الامتحانات
create table if not exists public.exams (
  id uuid primary key default gen_random_uuid(),
  title text not null,
  subject_key text not null default '',
  description text not null default '',
  duration_minutes int not null check (duration_minutes between 5 and 300),
  published boolean not null default false,
  sort_order int not null default 0,
  created_at timestamptz not null default now()
);

-- 2) أسئلة الامتحان (بدون الإجابة الصحيحة)
create table if not exists public.exam_questions (
  id uuid primary key default gen_random_uuid(),
  exam_id uuid not null references public.exams(id) on delete cascade,
  question text not null,
  options jsonb not null check (jsonb_array_length(options) between 2 and 4),
  sort_order int not null default 0
);
create index if not exists exam_questions_exam_idx on public.exam_questions (exam_id, sort_order);

-- 3) مفاتيح الإجابة: لا يقرأها إلا المدير
create table if not exists public.exam_answer_keys (
  exam_question_id uuid primary key references public.exam_questions(id) on delete cascade,
  correct int not null check (correct between 0 and 3),
  explanation text not null default ''
);

-- 4) محاولات الطالب
create table if not exists public.exam_attempts (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  exam_id uuid not null references public.exams(id) on delete cascade,
  started_at timestamptz not null default now(),
  duration_minutes int not null default 0,
  submitted_at timestamptz,
  status text not null default 'in_progress' check (status in ('in_progress', 'submitted', 'expired')),
  score int,
  total int
);
create unique index if not exists exam_attempts_one_open
  on public.exam_attempts (user_id, exam_id) where status = 'in_progress';
create index if not exists exam_attempts_user_idx on public.exam_attempts (user_id, started_at desc);

-- 5) إجابات الطالب في كل محاولة
create table if not exists public.exam_answers (
  attempt_id uuid not null references public.exam_attempts(id) on delete cascade,
  exam_question_id uuid not null references public.exam_questions(id) on delete cascade,
  chosen int check (chosen is null or chosen between 0 and 3),
  is_correct boolean not null default false,
  primary key (attempt_id, exam_question_id)
);

-- ---------------------------------------------------------------------
-- RLS
-- ---------------------------------------------------------------------
alter table public.exams enable row level security;
alter table public.exam_questions enable row level security;
alter table public.exam_answer_keys enable row level security;
alter table public.exam_attempts enable row level security;
alter table public.exam_answers enable row level security;

drop policy if exists "exams: admin all" on public.exams;
create policy "exams: admin all" on public.exams for all to authenticated
  using (public.is_admin()) with check (public.is_admin());
drop policy if exists "exams: read published" on public.exams;
create policy "exams: read published" on public.exams for select to authenticated
  using (public.can_read_content() and (published or public.is_admin()));

drop policy if exists "exam_questions: admin all" on public.exam_questions;
create policy "exam_questions: admin all" on public.exam_questions for all to authenticated
  using (public.is_admin()) with check (public.is_admin());
drop policy if exists "exam_questions: read published" on public.exam_questions;
create policy "exam_questions: read published" on public.exam_questions for select to authenticated
  using (public.can_read_content() and exists (
    select 1 from public.exams e where e.id = exam_id and (e.published or public.is_admin())));

drop policy if exists "exam_answer_keys: admin all" on public.exam_answer_keys;
create policy "exam_answer_keys: admin all" on public.exam_answer_keys for all to authenticated
  using (public.is_admin()) with check (public.is_admin());

drop policy if exists "exam_attempts: own or admin read" on public.exam_attempts;
create policy "exam_attempts: own or admin read" on public.exam_attempts for select to authenticated
  using (user_id = auth.uid() or public.is_admin());

drop policy if exists "exam_answers: own or admin read" on public.exam_answers;
create policy "exam_answers: own or admin read" on public.exam_answers for select to authenticated
  using (exists (
    select 1 from public.exam_attempts a
     where a.id = attempt_id and (a.user_id = auth.uid() or public.is_admin())));

-- الكتابة على المحاولات والإجابات تتم عبر الدوال فقط (لا توجد سياسات كتابة للطالب)
grant select, insert, update, delete on public.exams to authenticated;
grant select, insert, update, delete on public.exam_questions to authenticated;
grant select, insert, update, delete on public.exam_answer_keys to authenticated;
grant select on public.exam_attempts to authenticated;
grant select on public.exam_answers to authenticated;

-- ---------------------------------------------------------------------
-- 6) بدء الامتحان: يرجع الأسئلة بلا إجابات، ويستأنف محاولة مفتوحة إن كانت ما زالت في وقتها
-- ---------------------------------------------------------------------
create or replace function public.start_exam(p_exam_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_exam public.exams%rowtype;
  v_attempt public.exam_attempts%rowtype;
begin
  if auth.uid() is null then raise exception 'not_authenticated' using errcode = '42501'; end if;
  if not public.can_read_content() then raise exception 'not_approved' using errcode = '42501'; end if;

  select * into v_exam from public.exams
   where id = p_exam_id and (published or public.is_admin());
  if not found then raise exception 'exam_not_found'; end if;

  -- إغلاق المحاولات المفتوحة التي تجاوزت وقتها
  update public.exam_attempts set status = 'expired'
   where user_id = auth.uid() and exam_id = p_exam_id and status = 'in_progress'
     and now() > started_at + make_interval(mins => duration_minutes) + interval '30 seconds';

  select * into v_attempt from public.exam_attempts
   where user_id = auth.uid() and exam_id = p_exam_id and status = 'in_progress';
  if not found then
    insert into public.exam_attempts (user_id, exam_id, duration_minutes)
    values (auth.uid(), p_exam_id, v_exam.duration_minutes)
    returning * into v_attempt;
  end if;

  return jsonb_build_object(
    'attempt_id', v_attempt.id,
    'title', v_exam.title,
    'started_at', v_attempt.started_at,
    'duration_minutes', v_attempt.duration_minutes,
    'questions', (
      select coalesce(jsonb_agg(jsonb_build_object('id', q.id, 'question', q.question, 'options', q.options)
                                order by q.sort_order, q.id), '[]'::jsonb)
        from public.exam_questions q where q.exam_id = p_exam_id)
  );
end;
$$;

-- ---------------------------------------------------------------------
-- 7) تسليم الامتحان: يصحح من مفاتيح الإجابة داخل قاعدة البيانات، ويرفض التسليم المتأخر
-- ---------------------------------------------------------------------
create or replace function public.submit_exam(p_attempt_id uuid, p_answers jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_attempt public.exam_attempts%rowtype;
  v_score int := 0;
  v_total int := 0;
  v_results jsonb := '[]'::jsonb;
  v_chosen int;
  r record;
begin
  if auth.uid() is null then raise exception 'not_authenticated' using errcode = '42501'; end if;

  select * into v_attempt from public.exam_attempts
   where id = p_attempt_id and user_id = auth.uid()
   for update;
  if not found or v_attempt.status <> 'in_progress' then raise exception 'attempt_not_open'; end if;

  -- التسليم المتأخر: نغلق المحاولة ونرجع رسالة دون تصحيح
  if now() > v_attempt.started_at + make_interval(mins => v_attempt.duration_minutes) + interval '30 seconds' then
    update public.exam_attempts set status = 'expired', submitted_at = now() where id = v_attempt.id;
    return jsonb_build_object('error', 'time_expired');
  end if;

  for r in
    select q.id as question_id, q.options, k.correct, k.explanation
      from public.exam_questions q
      join public.exam_answer_keys k on k.exam_question_id = q.id
     where q.exam_id = v_attempt.exam_id
     order by q.sort_order, q.id
  loop
    v_total := v_total + 1;
    select (a->>'chosen')::int into v_chosen
      from jsonb_array_elements(coalesce(p_answers, '[]'::jsonb)) a
     where (a->>'question_id')::uuid = r.question_id
     limit 1;
    if v_chosen is not null and (v_chosen < 0 or v_chosen >= jsonb_array_length(r.options)) then
      v_chosen := null;
    end if;

    insert into public.exam_answers (attempt_id, exam_question_id, chosen, is_correct)
    values (v_attempt.id, r.question_id, v_chosen, v_chosen is not null and v_chosen = r.correct);

    if v_chosen is not null and v_chosen = r.correct then v_score := v_score + 1; end if;

    v_results := v_results || jsonb_build_array(jsonb_build_object(
      'question_id', r.question_id, 'chosen', v_chosen, 'correct', r.correct, 'explanation', r.explanation));
  end loop;

  update public.exam_attempts
     set status = 'submitted', submitted_at = now(), score = v_score, total = v_total
   where id = v_attempt.id;

  return jsonb_build_object('score', v_score, 'total', v_total, 'results', v_results);
end;
$$;

revoke all on function public.start_exam(uuid) from public;
revoke all on function public.submit_exam(uuid, jsonb) from public;
grant execute on function public.start_exam(uuid) to authenticated;
grant execute on function public.submit_exam(uuid, jsonb) to authenticated;
