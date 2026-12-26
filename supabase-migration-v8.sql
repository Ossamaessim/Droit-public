-- =====================================================================
-- Droit-public : migration v8 (لوحة التحكم الكاملة)
--
-- ماذا يفعل هذا الملف (بالترتيب):
--  1. يضيف للمواد: الفصل الدراسي (S1 إلى S6) والوصف.
--  2. يضيف للدروس: body_html (محتوى الدرس من المحرر النصي).
--  3. يربط أسئلة الاختبار بالمادة والدرس (اختياري).
--  4. يربط الملفات PDF بالدرس (اختياري) ويضيف القسم "lesson".
--  5. ينشئ جدول quiz_results لنتائج الاختبارات لكل مستخدم.
--     - المستخدم يضيف إجاباته فقط، والمدير يقرأ الكل.
--     - الصحة (is_correct) تُحسب في قاعدة البيانات، ولا تُقبل من المتصفح.
--  6. ينشئ bucket خاصاً باسم lesson-images لصور الدروس (غير عام).
--
-- ما لا يفعله:
--  - لا يحذف جدولاً ولا عموداً ولا بيانات.
--  - لا يغيّر حساب المدير ولا كلمة مروره ولا role الخاص به.
--  - لا يغيّر الـ bucket pdfs ولا الملفات المرفوعة فيه.
--
-- آمن لإعادة التنفيذ (كل أمر له if not exists أو drop ... if exists).
-- ترتيب التنفيذ: supabase-setup.sql ثم supabase-admin.sql ثم supabase-content.sql ثم هذا الملف.
-- لا تنفّذه على المشروع الحقيقي قبل مراجعته.
-- =====================================================================

-- 1. المواد: الفصل الدراسي والوصف
alter table public.subjects add column if not exists semester text;
alter table public.subjects add column if not exists description text not null default '';
alter table public.subjects drop constraint if exists subjects_semester_check;
alter table public.subjects add constraint subjects_semester_check
  check (semester is null or semester in ('S1', 'S2', 'S3', 'S4', 'S5', 'S6'));

-- 2. الدروس: محتوى من المحرر النصي (فارغ = يُعرض المحتوى القديم كما هو)
alter table public.lessons add column if not exists body_html text not null default '';

-- 3. أسئلة الاختبار: ربط اختياري بالمادة والدرس
alter table public.quiz_questions add column if not exists subject_key text
  references public.subjects(key) on update cascade on delete set null;
alter table public.quiz_questions add column if not exists lesson_id text
  references public.lessons(id) on update cascade on delete set null;
create index if not exists quiz_questions_lesson_idx on public.quiz_questions (lesson_id);

-- 4. الملفات: ربط اختياري بدرس، والقسم الجديد "lesson"
alter table public.documents add column if not exists lesson_id text
  references public.lessons(id) on update cascade on delete set null;
alter table public.documents drop constraint if exists documents_group_key_check;
alter table public.documents add constraint documents_group_key_check
  check (group_key in ('legal', 'guide', 'lesson'));
create index if not exists documents_lesson_idx on public.documents (lesson_id);

-- 5. نتائج الاختبارات
create table if not exists public.quiz_results (
  id bigint generated always as identity primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  quiz_id bigint not null references public.quiz_questions(id) on delete cascade,
  session_id uuid not null,
  chosen int not null check (chosen between 0 and 3),
  is_correct boolean not null default false,
  answered_at timestamptz not null default now()
);
create index if not exists quiz_results_user_idx on public.quiz_results (user_id, answered_at desc);

-- الدالة تحسب الصحة من جدول الأسئلة (لا تثق بما يرسله المتصفح)
create or replace function public.set_quiz_result_correct()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  right_answer int;
  option_count int;
begin
  select correct, jsonb_array_length(options) into right_answer, option_count
  from public.quiz_questions where id = new.quiz_id;
  if right_answer is null then
    raise exception 'quiz question not found';
  end if;
  if new.chosen >= option_count then
    raise exception 'chosen option out of range';
  end if;
  new.is_correct := (new.chosen = right_answer);
  return new;
end;
$$;

drop trigger if exists quiz_results_set_correct on public.quiz_results;
create trigger quiz_results_set_correct
  before insert on public.quiz_results
  for each row execute function public.set_quiz_result_correct();

alter table public.quiz_results enable row level security;

drop policy if exists "quiz_results: insertion propre" on public.quiz_results;
create policy "quiz_results: insertion propre" on public.quiz_results for insert to authenticated
  with check (user_id = auth.uid() and public.can_read_content());

drop policy if exists "quiz_results: lecture propre ou admin" on public.quiz_results;
create policy "quiz_results: lecture propre ou admin" on public.quiz_results for select to authenticated
  using (user_id = auth.uid() or public.is_admin());

drop policy if exists "quiz_results: suppression admin" on public.quiz_results;
create policy "quiz_results: suppression admin" on public.quiz_results for delete to authenticated
  using (public.is_admin());

-- 6. Bucket الصور (خاص، وتُعرض عبر روابط موقّعة فقط)
insert into storage.buckets (id, name, public)
values ('lesson-images', 'lesson-images', false)
on conflict (id) do nothing;

update storage.buckets set public = false where id = 'lesson-images';

drop policy if exists "lesson-images: lecture approuvee" on storage.objects;
create policy "lesson-images: lecture approuvee" on storage.objects for select to authenticated
  using (bucket_id = 'lesson-images' and public.can_read_content());

drop policy if exists "lesson-images: admin" on storage.objects;
create policy "lesson-images: admin" on storage.objects for all to authenticated
  using (bucket_id = 'lesson-images' and public.is_admin())
  with check (bucket_id = 'lesson-images' and public.is_admin());

-- 7. Resserrer l'accès aux fichiers (remplace les politiques des sections précédentes de cette migration
--    ومن supabase-admin.sql). Le membre ne voit un ملف que s'il est منشور، وإن كان مرتبطاً بدرس، فالدرس منشور أيضاً.
--    المدير يرى كل شيء.
drop policy if exists "documents: lecture" on public.documents;
create policy "documents: lecture" on public.documents for select to authenticated
  using (
    public.is_admin()
    or (
      public.can_read_content() and published
      and (lesson_id is null or exists (select 1 from public.lessons l where l.id = documents.lesson_id and l.published))
    )
  );

drop policy if exists "pdfs: lecture approuvee" on storage.objects;
create policy "pdfs: lecture approuvee" on storage.objects for select to authenticated
  using (
    bucket_id = 'pdfs' and public.can_read_content()
    and exists (
      select 1 from public.documents d
      where d.storage_path = storage.objects.name
        and d.published
        and (d.lesson_id is null or exists (select 1 from public.lessons l where l.id = d.lesson_id and l.published))
    )
  );
