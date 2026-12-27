-- ملف SQL: إعدادات الموقع القابلة للتعديل من لوحة التحكم (معلومات المطور).
-- لا يحذف أي جدول أو بيانات ولا يغيّر حسابات المستخدمين أو صلاحيات الأدمن.
-- لا تشغّله قبل موافقة المالك.

-- 1) جدول بسيط لحفظ النصوص القابلة للتعديل (مفتاح ← قيمة)
create table if not exists public.site_settings (
  key text primary key,
  value text not null default '',
  updated_at timestamptz not null default now()
);

-- 2) تفعيل RLS
alter table public.site_settings enable row level security;

-- 3) قراءة: كل المستخدمين المسجلين يستطيعون قراءة الإعدادات
drop policy if exists "site_settings read" on public.site_settings;
create policy "site_settings read" on public.site_settings
  for select to authenticated using (true);

-- 4) كتابة: الأدمن فقط (is_admin() موجودة في supabase-setup.sql)
drop policy if exists "site_settings admin write" on public.site_settings;
create policy "site_settings admin write" on public.site_settings
  for all to authenticated using (public.is_admin()) with check (public.is_admin());

-- 5) الصلاحيات على مستوى الجدول (بدونها تظهر "permission denied for table")
grant select on public.site_settings to authenticated;
grant insert, update, delete on public.site_settings to authenticated;

-- 6) القيمة الابتدائية: نفس النص الحالي. لا تستبدل قيمة موجودة.
insert into public.site_settings (key, value)
values ('developer_info', 'أسامة السيمي طالب باحث مسلك القانون العام، مكناس')
on conflict (key) do nothing;
