-- v17: إخفاء إجابات الاختبار السريع. نفّذه مع رفع ملفات الواجهة الجديدة في الوقت نفسه.
begin;
revoke select on public.quiz_questions from anon, authenticated;
grant select (id, question, options, sort_order, published, subject_key, lesson_id) on public.quiz_questions to authenticated;

-- الإجابة تُكشف فقط بعد تسجيل اختيار الطالب
create or replace function public.answer_quiz(p_quiz_id bigint, p_chosen int, p_session uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare q public.quiz_questions%rowtype;
begin
  if not public.can_read_content() then raise exception 'not_approved' using errcode = '42501'; end if;
  select * into q from public.quiz_questions where id = p_quiz_id and (published or public.is_admin());
  if not found then raise exception 'quiz question not found'; end if;
  insert into public.quiz_results (user_id, quiz_id, chosen, session_id) values (auth.uid(), p_quiz_id, p_chosen, p_session);
  return jsonb_build_object('correct', q.correct, 'why', q.explanation);
end $$;

create or replace function public.admin_quiz_list()
returns setof public.quiz_questions language sql stable security definer set search_path = public as $$
  select * from public.quiz_questions where public.is_admin()
$$;
revoke all on function public.answer_quiz(bigint,int,uuid), public.admin_quiz_list() from public, anon;
grant execute on function public.answer_quiz(bigint,int,uuid), public.admin_quiz_list() to authenticated;
commit;
