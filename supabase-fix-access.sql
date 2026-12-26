-- =====================================================================
-- Droit-public : إضافة العمود الناقص access إلى جدول profiles
-- آمن لإعادة التنفيذ. لا يحذف أي جدول ولا يعيد إنشاءه،
-- ولا يغيّر role (الإدارة) ولا كلمات المرور ولا حسابات المستخدمين.
-- نفّذه في Supabase > SQL Editor، ثم نفّذ supabase-admin.sql لباقي الإعداد.
-- =====================================================================

-- 0. تحقق من وجود الجدول قبل أي تعديل
do $$
begin
  if to_regclass('public.profiles') is null then
    raise exception 'جدول profiles غير موجود. نفّذ supabase-setup.sql أولاً.';
  end if;
end $$;

-- 1. العمود access: pending (بانتظار الموافقة) / approved (مفعّل) / blocked (معطّل)
--    الحسابات الموجودة قبل الإضافة تأخذ approved حتى لا تفقد وصولها،
--    والحسابات الجديدة تبدأ pending.
alter table public.profiles
  add column if not exists access text not null default 'approved'
  check (access in ('pending', 'approved', 'blocked'));
alter table public.profiles alter column access set default 'pending';

-- 2. دالة is_admin (تستعملها سياسات RLS؛ security definer يمنع تكرار الاستعلام الدائري)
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

-- 3. RLS: كل مستخدم يقرأ ملفه الشخصي، والمدير يقرأ الجميع
alter table public.profiles enable row level security;

drop policy if exists "profiles: lecture propre ou admin" on public.profiles;
create policy "profiles: lecture propre ou admin"
  on public.profiles for select to authenticated
  using (id = auth.uid() or public.is_admin());

-- 4. التحقق: يجب أن يظهر حساب المدير مع role = admin وaccess موجود
select id, email, role, access
from public.profiles
where email = 'ossamaessimi@gmail.com';
