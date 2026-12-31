-- v14: تسجيل موافقة المستخدمين على سياسة الخصوصية (بتاريخ الخادم).
create table if not exists public.user_consents (
  user_id uuid not null references auth.users(id) on delete cascade,
  version text not null,
  accepted_at timestamptz not null default now(),
  primary key (user_id, version)
);

-- الموافقة الاختيارية على الرسائل (يمكن إعادة تنفيذ هذا الملف دون مشكل).
alter table public.user_consents add column if not exists news_opt_in boolean not null default false;

alter table public.user_consents enable row level security;

drop policy if exists "consents: read own or admin" on public.user_consents;
create policy "consents: read own or admin" on public.user_consents
  for select to authenticated using (user_id = auth.uid() or public.is_admin());

drop policy if exists "consents: insert own" on public.user_consents;
create policy "consents: insert own" on public.user_consents
  for insert to authenticated with check (user_id = auth.uid());

-- المستخدم لا يستطيع تعديل التاريخ: يُدخل فقط المعرف ورقم النسخة.
revoke all on public.user_consents from anon, authenticated;
grant select on public.user_consents to authenticated;
grant insert (user_id, version, news_opt_in) on public.user_consents to authenticated;

-- الحسابات الجديدة: تسجيل الموافقة المرسلة عند إنشاء الحساب.
create or replace function public.record_signup_consent()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if coalesce(new.raw_user_meta_data->>'consent_version', '') <> '' then
    insert into public.user_consents (user_id, version, news_opt_in)
    values (new.id, new.raw_user_meta_data->>'consent_version',
            coalesce(new.raw_user_meta_data->>'news_opt_in', '') = 'true')
    on conflict do nothing;
  end if;
  return new;
end;
$$;

drop trigger if exists on_auth_user_consent on auth.users;
create trigger on_auth_user_consent
  after insert on auth.users
  for each row execute function public.record_signup_consent();
