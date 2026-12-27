-- =====================================================================
-- Droit Public — migration v11: تطوير المكتبة القانونية
-- آمن لإعادة التنفيذ. لا يحذف جداول أو بيانات ولا يغيّر الحسابات أو الأدوار.
-- يضيف أعمدة إلى public.documents الموجود (دون تغيير بياناته الحالية)،
-- ويضيف جدول المفضلة. يعتمد على public.documents و public.can_read_content().
-- =====================================================================

-- 1) حقول تصنيف وبحث وتواريخ للوثائق الموجودة (القيم الافتراضية تحافظ على الوثائق كما هي)
alter table public.documents add column if not exists doc_type text not null default 'autre';
alter table public.documents add column if not exists category text not null default '';
alter table public.documents add column if not exists reference_number text not null default '';
alter table public.documents add column if not exists issued_on date;
alter table public.documents add column if not exists updated_on date;
alter table public.documents add column if not exists source_url text not null default '';
alter table public.documents add column if not exists allow_download boolean not null default true;

-- 2) فهرس بحث نصي مُولَّد تلقائياً من العنوان والرقم والمجال والوصف
alter table public.documents add column if not exists search_tsv tsvector
  generated always as (
    to_tsvector('simple',
      coalesce(title, '') || ' ' || coalesce(reference_number, '') || ' ' ||
      coalesce(category, '') || ' ' || coalesce(description, ''))
  ) stored;

create index if not exists documents_search_idx on public.documents using gin (search_tsv);
create index if not exists documents_category_idx on public.documents (category);

-- 3) مفضلة الطالب للنصوص القانونية: كل طالب يرى ويعدّل مفضلته هو فقط
create table if not exists public.user_document_favorites (
  user_id uuid not null references auth.users(id) on delete cascade,
  document_id uuid not null references public.documents(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (user_id, document_id)
);

alter table public.user_document_favorites enable row level security;

drop policy if exists "doc_favorites: own read" on public.user_document_favorites;
create policy "doc_favorites: own read"
  on public.user_document_favorites for select to authenticated
  using (user_id = auth.uid() and public.can_read_content());

drop policy if exists "doc_favorites: own insert" on public.user_document_favorites;
create policy "doc_favorites: own insert"
  on public.user_document_favorites for insert to authenticated
  with check (user_id = auth.uid() and public.can_read_content());

drop policy if exists "doc_favorites: own delete" on public.user_document_favorites;
create policy "doc_favorites: own delete"
  on public.user_document_favorites for delete to authenticated
  using (user_id = auth.uid());

grant select, insert, delete on public.user_document_favorites to authenticated;
