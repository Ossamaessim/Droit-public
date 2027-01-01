-- v16: إصلاحات أمنية. نفّذه بعد v15. آمن لإعادة التنفيذ، ولا يحذف بيانات.
begin;
-- 1) سياسات RESTRICTIVE: تبقى مفروضة حتى لو أعيد تنفيذ admin.sql أو v12
drop policy if exists "documents: guard unpublished" on public.documents;
create policy "documents: guard unpublished" on public.documents as restrictive for select to authenticated
using (public.is_admin() or (published and (lesson_id is null or exists
  (select 1 from public.lessons l where l.id = documents.lesson_id and l.published))));
drop policy if exists "pdfs: guard unpublished" on storage.objects;
create policy "pdfs: guard unpublished" on storage.objects as restrictive for select to authenticated
using (bucket_id <> 'pdfs' or public.is_admin() or exists
  (select 1 from public.documents d where d.storage_path = objects.name and d.published
    and (d.lesson_id is null or exists (select 1 from public.lessons l where l.id = d.lesson_id and l.published))));

-- 2) الحماية تخص مستخدمي API؛ SQL Editor و service_role بلا auth.uid()
create or replace function public.protect_profile_sensitive_fields()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is not null and not public.is_admin() and
     (new.role, new.access, new.email, new.id, new.created_at) is distinct from
     (old.role, old.access, old.email, old.id, old.created_at) then
    raise exception 'profile_sensitive_fields_forbidden' using errcode = '42501';
  end if;
  new.updated_at := now();
  return new;
end $$;

-- 3) الطالب يحصل على الأسئلة عبر start_exam فقط
drop policy if exists "exam_questions: guard direct read" on public.exam_questions;
create policy "exam_questions: guard direct read" on public.exam_questions as restrictive
for select to authenticated using (public.is_admin());

-- 4) حد المحاولات (الافتراضي 1، ويغيّر لكل امتحان)
alter table public.exams add column if not exists max_attempts int not null default 1 check (max_attempts >= 1);
create or replace function public.enforce_exam_attempts()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  perform pg_advisory_xact_lock(hashtextextended(new.user_id::text || new.exam_id::text, 0));
  if not public.is_admin() and
     (select count(*) from public.exam_attempts where user_id = new.user_id and exam_id = new.exam_id)
     >= (select max_attempts from public.exams where id = new.exam_id) then
    raise exception 'attempts_exhausted';
  end if;
  return new;
end $$;
drop trigger if exists exam_attempts_limit on public.exam_attempts;
create trigger exam_attempts_limit before insert on public.exam_attempts
  for each row execute function public.enforce_exam_attempts();

-- الوقت المتبقي بساعة الخادم
create or replace function public.exam_seconds_left(p_attempt_id uuid)
returns int language sql security definer set search_path = public as $$
  select greatest(0, floor(extract(epoch from started_at + make_interval(mins => duration_minutes) - now())))::int
  from public.exam_attempts where id = p_attempt_id and user_id = auth.uid() and status = 'in_progress'
$$;
revoke all on function public.exam_seconds_left(uuid) from public, anon;
grant execute on function public.exam_seconds_left(uuid) to authenticated;

-- 5) حذف الحساب: لا تستبدل دالة موجودة في قاعدتك
do $do$ begin
  if to_regprocedure('public.delete_my_account()') is null then
    create function public.delete_my_account() returns void
    language plpgsql security definer set search_path = public as $f$
    begin
      if auth.uid() is null then raise exception 'not_authenticated' using errcode = '42501'; end if;
      if public.is_admin() then raise exception 'admin_delete_forbidden' using errcode = '42501'; end if;
      delete from auth.users where id = auth.uid();
    end $f$;
    revoke all on function public.delete_my_account() from public, anon;
    grant execute on function public.delete_my_account() to authenticated;
  end if;
end $do$;
commit;
