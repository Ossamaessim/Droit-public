-- ملف SQL: المساعد القانوني (تجربة أولية للأدمن فقط).
-- يضيف جدول مقاطع النصوص القانونية وفهرس البحث النصي. لا يحذف أي جدول أو بيانات،
-- ولا يغيّر حسابات المستخدمين أو صلاحيات الأدمن. لا تشغّله قبل موافقة المالك.

-- 1) جدول مقاطع النصوص: كل مقطع مرتبط بنص قانوني (documents) ورقم صفحته
create table if not exists public.legal_chunks (
  id bigint generated always as identity primary key,
  document_id uuid not null references public.documents(id) on delete cascade,
  page int not null,
  content text not null,
  fts tsvector generated always as (to_tsvector('simple', content)) stored,
  created_at timestamptz not null default now()
);

-- 2) فهارس البحث
create index if not exists legal_chunks_fts_idx on public.legal_chunks using gin (fts);
create index if not exists legal_chunks_doc_idx on public.legal_chunks (document_id);

-- 3) RLS: الأدمن فقط (التجربة الأولية)
alter table public.legal_chunks enable row level security;

drop policy if exists "legal_chunks admin" on public.legal_chunks;
create policy "legal_chunks admin" on public.legal_chunks
  for all to authenticated using (public.is_admin()) with check (public.is_admin());

-- 4) الصلاحيات على مستوى الجدول والتسلسل (بدونها تظهر "permission denied")
grant select, insert, update, delete on public.legal_chunks to authenticated;
grant usage, select on sequence public.legal_chunks_id_seq to authenticated;
