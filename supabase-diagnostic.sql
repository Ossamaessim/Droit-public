-- =====================================================================
-- Droit-public : تشخيص فقط. هذا الملف لا يعدّل أي جدول أو سياسة أو حساب.
-- نفّذه في Supabase > SQL Editor، ثم أرسل نتائج الجداول عند الحاجة.
-- =====================================================================

-- 1. هل عمود access موجود في profiles؟
--    يجب أن تظهر الأعمدة: id, email, role, access, created_at.
--    إذا لم يظهر access فلم يُنفَّذ supabase-admin.sql بعد.
select column_name, data_type, column_default
from information_schema.columns
where table_schema = 'public' and table_name = 'profiles'
order by ordinal_position;

-- 2. حساب المدير في Authentication: مؤكد؟ غير موقوف؟
select id, email, email_confirmed_at, banned_until, last_sign_in_at
from auth.users
where email = 'ossamaessimi@gmail.com';

-- 3. الملف الشخصي للمدير: يجب أن يظهر صف واحد بالدور admin.
select id, email, role, access
from public.profiles
where email = 'ossamaessimi@gmail.com';

-- 4. الدوال المطلوبة للسياسات: يجب أن تظهر الدوال الثلاث.
select p.proname
from pg_proc p
join pg_namespace n on n.oid = p.pronamespace
where n.nspname = 'public'
  and p.proname in ('is_admin', 'can_read_content', 'handle_new_user');

-- 5. السياسات الموجودة على الجداول وعلى Storage.
select schemaname, tablename, policyname, cmd, roles
from pg_policies
where (schemaname = 'public' and tablename in ('profiles', 'user_progress', 'subjects', 'lessons', 'quiz_questions', 'documents'))
   or (schemaname = 'storage' and tablename = 'objects')
order by schemaname, tablename, policyname;

-- 6. Bucket الملفات: يجب أن يكون public = false.
select id, public from storage.buckets where id = 'pdfs';


-- 7. ميزات متابعة الدراسة (بعد تنفيذ supabase-migration-v9-learning.sql)
select table_name
from information_schema.tables
where table_schema = 'public'
  and table_name in ('student_learning_state', 'student_notes')
order by table_name;

-- 8. سياسات خصوصية تقدم الدراسة وملاحظات الطالب
select tablename, policyname, cmd, roles
from pg_policies
where schemaname = 'public'
  and tablename in ('student_learning_state', 'student_notes')
order by tablename, policyname;
