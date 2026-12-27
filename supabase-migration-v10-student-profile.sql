-- =====================================================================
-- Droit Public — migration v10: ملف الطالب وإصلاح صلاحيات حفظ الملاحظات
-- آمن لإعادة التنفيذ. لا يحذف بيانات ولا يغيّر الحسابات أو الأدوار.
-- يتطلب تنفيذ migrations الأساسية السابقة (profiles / lessons / is_admin / can_read_content).
-- =====================================================================

-- 1) معلومات الطالب. لا تُستخدم هذه البيانات وحدها لتسجيل الدخول أو تجاوز المصادقة.
alter table public.profiles add column if not exists full_name text not null default '';
alter table public.profiles add column if not exists phone text not null default '';
alter table public.profiles add column if not exists academic_year text not null default '';
alter table public.profiles add column if not exists specialty text not null default '';
alter table public.profiles add column if not exists updated_at timestamptz not null default now();

-- 2) السماح للطالب بتحديث ملفه الشخصي فقط، مع حارس يمنع تغيير الدور أو حالة الوصول.
create or replace function public.protect_profile_sensitive_fields()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if not public.is_admin() then
    if new.role is distinct from old.role
       or new.access is distinct from old.access
       or new.email is distinct from old.email
       or new.id is distinct from old.id
       or new.created_at is distinct from old.created_at then
      raise exception 'profile_sensitive_fields_forbidden' using errcode = '42501';
    end if;
  end if;
  new.updated_at := now();
  return new;
end;
$$;

drop trigger if exists protect_profile_sensitive_fields on public.profiles;
create trigger protect_profile_sensitive_fields
before update on public.profiles
for each row execute function public.protect_profile_sensitive_fields();

drop policy if exists "profiles: own student details update" on public.profiles;
create policy "profiles: own student details update"
on public.profiles for update to authenticated
using (id = auth.uid())
with check (id = auth.uid());

grant select, update on public.profiles to authenticated;

-- 3) تأكيد وجود جداول الملاحظات والتقدم، دون إنشاء نسخ مكررة.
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

create index if not exists student_notes_lesson_idx on public.student_notes(lesson_id);
alter table public.student_learning_state enable row level security;
alter table public.student_notes enable row level security;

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

-- 4) لا يضيف هذا الملف تسجيل دخول بالهاتف. لتفعيل الاستعادة الذاتية عبر SMS،
-- يجب تفعيل Phone Auth ومزود SMS في Supabase وربط رقم موثّق بحساب Auth.
-- إلى حين ذلك، تُستخدم معلومات الملف للتحقق اليدوي من الهوية بواسطة الإدارة.
