-- v15: المساعد القانوني للطلبة (10 أسئلة في اليوم). آمن لإعادة التنفيذ.
-- يعتمد على supabase-legal-assistant.sql (جدول legal_chunks). لا يحذف أي بيانات.

-- 1) توحيد النص العربي: أشكال الحروف القادمة من PDF، الحركات، الهمزات، و«ال» التعريف
create or replace function public.ar_norm(t text)
returns text language sql immutable parallel safe as $$
  select regexp_replace(
    translate(
      regexp_replace(lower(normalize(coalesce(t, ''), NFKC)), '[ـً-ٰٟ]', '', 'g'),
      'أإآٱىة', 'ااااية'),
    '(^|[^ء-ي])(وال|بال|كال|فال|لل|ال)(?=[ء-ي]{2})', '\1', 'g')
$$;

create index if not exists legal_chunks_norm_idx
  on public.legal_chunks using gin (to_tsvector('simple', public.ar_norm(content)));

-- 2) البحث: أي كلمة مفتاحية (مع مطابقة بداية الكلمة)، والأكثر صلة أولاً
create or replace function public.search_legal_chunks(p_terms text[], p_limit int default 5)
returns table (title text, page int, content text)
language plpgsql stable security definer set search_path = public as $$
declare q tsquery;
begin
  select to_tsquery('simple', string_agg(distinct w || ':*', ' | ')) into q
  from unnest(p_terms) term,
       regexp_split_to_table(public.ar_norm(term), '[^0-9a-zà-ÿء-ي]+') w
  where length(w) >= 3;
  if q is null then return; end if;
  return query
    select d.title, c.page, c.content
    from public.legal_chunks c
    join public.documents d on d.id = c.document_id
    where d.published and d.group_key = 'legal'
      and to_tsvector('simple', public.ar_norm(c.content)) @@ q
    order by ts_rank_cd(to_tsvector('simple', public.ar_norm(c.content)), q, 1) desc
    limit least(p_limit, 8);
end $$;

-- 3) العدّاد اليومي (بتوقيت المغرب)
create table if not exists public.assistant_usage (
  user_id uuid not null references auth.users(id) on delete cascade,
  day date not null,
  used int not null default 0,
  primary key (user_id, day)
);
alter table public.assistant_usage enable row level security;

-- يحجز سؤالاً ويرجع عدد المتبقي، أو -1 إذا انتهت الحصة
create or replace function public.consume_question(p_user uuid, p_max int default 10)
returns int language plpgsql security definer set search_path = public as $$
declare n int;
begin
  insert into public.assistant_usage as u (user_id, day, used)
  values (p_user, (now() at time zone 'Africa/Casablanca')::date, 1)
  on conflict (user_id, day) do update set used = u.used + 1 where u.used < p_max
  returning used into n;
  return coalesce(p_max - n, -1);
end $$;

-- يعيد السؤال إلى الحصة إذا فشلت الخدمة
create or replace function public.refund_question(p_user uuid)
returns void language sql security definer set search_path = public as $$
  update public.assistant_usage set used = greatest(used - 1, 0)
  where user_id = p_user and day = (now() at time zone 'Africa/Casablanca')::date
$$;

-- 4) ذاكرة الأجوبة المتكررة (توفير التكلفة)، تُفرغ عند إعادة الفهرسة أو تغيير الوثائق
create table if not exists public.assistant_cache (
  key text primary key,
  answer text not null,
  sources jsonb not null default '[]'::jsonb,
  created_at timestamptz not null default now()
);
alter table public.assistant_cache enable row level security;

create or replace function public.clear_assistant_cache()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  delete from public.assistant_cache where true;
  return null;
end $$;
drop trigger if exists legal_chunks_clear_cache on public.legal_chunks;
create trigger legal_chunks_clear_cache after insert or update or delete on public.legal_chunks
  for each statement execute function public.clear_assistant_cache();
drop trigger if exists documents_clear_cache on public.documents;
create trigger documents_clear_cache after update or delete on public.documents
  for each statement execute function public.clear_assistant_cache();

-- 5) هذه الدوال والجداول للخادم فقط (service_role)، وليست للمتصفح
revoke all on function public.search_legal_chunks(text[], int) from public, anon, authenticated;
revoke all on function public.consume_question(uuid, int) from public, anon, authenticated;
revoke all on function public.refund_question(uuid) from public, anon, authenticated;
grant execute on function public.search_legal_chunks(text[], int) to service_role;
grant execute on function public.consume_question(uuid, int) to service_role;
grant execute on function public.refund_question(uuid) to service_role;
revoke all on public.assistant_usage, public.assistant_cache from anon, authenticated;
grant select, insert, update, delete on public.assistant_usage, public.assistant_cache to service_role;
