/* Comptes (Supabase Auth) et مزامنة التقدم لكل مستخدم. */
(function () {
  'use strict';

  const cfg = window.SUPABASE_CONFIG || {};
  const $ = (sel) => document.querySelector(sel);
  const form = $('#auth-form');
  const emailInput = $('#auth-email');
  const passwordInput = $('#auth-password');
  // Eye button: a tap shows the password, a second tap hides it.
  // On a computer, moving the pointer away from the button also hides it.
  const peekBtn = $('#auth-peek');
  if (peekBtn) {
    const setVisible = (visible) => {
      passwordInput.type = visible ? 'text' : 'password';
      peekBtn.setAttribute('aria-pressed', String(visible));
    };
    peekBtn.addEventListener('click', (e) => {
      e.preventDefault();
      setVisible(passwordInput.type === 'password');
    });
    peekBtn.addEventListener('pointerleave', (e) => {
      if (e.pointerType === 'mouse') setVisible(false);
    });
  }
  const submitBtn = $('#auth-submit');
  const resendBtn = $('#auth-resend');
  const msgEl = $('#auth-message');
  const tabLogin = $('#tab-login');
  const tabSignup = $('#tab-signup');
  const logoutBtn = $('#logout-button');
  const statusEl = $('#sync-status');
  const authCard = $('#auth-card');
  const adminLink = $('#admin-link');
  const signoutBtn = $('#auth-signout');
  const retryBtn = $('#auth-retry');

  let sb = null;

  // يجب أن يطابق تاريخ سياسة الخصوصية في privacy.html. غيّره عند تعديلها لتُطلب الموافقة من جديد.
  const CONSENT_VERSION = '2026-12-31-ai';
  const consentBox = $('#auth-consent');

  // Shows the exact reason on screen, so the cause can be fixed without guessing.
  function setBootError(text) {
    if (msgEl) {
      msgEl.textContent = text;
      msgEl.classList.add('is-error');
    }
    if (submitBtn) submitBtn.disabled = true;
    console.error('[Droit-public] ' + text);
  }

  function loadScript(src) {
    return new Promise((resolve, reject) => {
      const s = document.createElement('script');
      s.src = src;
      s.async = true;
      s.onload = resolve;
      s.onerror = () => reject(new Error('failed to load ' + src));
      document.head.appendChild(s);
    });
  }

  // The first CDN is in index.html. These are tried only if it did not provide window.supabase.
  const SUPABASE_FALLBACKS = [
    'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2/dist/umd/supabase.js',
    'https://unpkg.com/@supabase/supabase-js@2/dist/umd/supabase.js'
  ];

  async function ensureSupabaseLib() {
    if (window.supabase) return true;
    for (const src of SUPABASE_FALLBACKS) {
      try { await loadScript(src); } catch (e) { console.warn('[Droit-public]', e.message); }
      if (window.supabase) return true;
    }
    return false;
  }

  // Each rule is matched against the message AND the error code that Supabase returns.
  const ERRORS = [
    [/invalid login credentials|invalid_credentials/i, 'البريد الإلكتروني أو كلمة المرور غير صحيحة.'],
    [/email not confirmed|email_not_confirmed/i, 'لم يتم تأكيد بريدك الإلكتروني بعد. افتح الرسالة المرسلة إليك ثم أعد المحاولة.'],
    [/user is banned|user_banned|banned/i, 'هذا الحساب موقوف مؤقتاً. تواصل مع المدير.'],
    [/already registered|already been registered|user_already_exists/i, 'هذا البريد الإلكتروني مسجل بالفعل. جرّب تسجيل الدخول.'],
    [/password should be at least|weak password|weak_password/i, 'كلمة المرور يجب أن تتكون من 8 أحرف على الأقل.'],
    [/rate limit|rate_limit|too many|over_email_send_rate_limit/i, 'محاولات كثيرة في وقت قصير. انتظر بضع دقائق ثم أعد المحاولة.'],
    [/failed to fetch|networkerror|load failed|err_name_not_resolved|err_internet_disconnected/i, 'تعذر الاتصال بالخادم. تحقق من الإنترنت أو جرّب شبكة أخرى، ثم أعد المحاولة.'],
    [/invalid email|email address .* is invalid/i, 'صيغة البريد الإلكتروني غير صحيحة.']
  ];

  let mode = 'login';
  let pendingEmail = '';
  let currentUser = null;
  let loaded = false;      // true only after the cloud progress was read successfully
  let saveTimer = null;
  let pushing = false;
  let pushAgain = false;
  let sessionRefreshPromise = null;
  let authEventQueue = Promise.resolve();
  let lastNoteError = null;

  function arabicError(err) {
    const text = (err && err.message) || '';
    const code = (err && err.code) || '';
    const hit = ERRORS.find(([re]) => re.test(text) || (code && re.test(code)));
    if (hit) return hit[1];
    // Unknown error: show the code so the cause can be found, instead of a vague message.
    const detail = (code || text).toString().slice(0, 80);
    return 'تعذر إكمال العملية. حاول مرة أخرى.' + (detail ? ' (رمز الخطأ: ' + detail + ')' : '');
  }

  function say(text, isError) {
    msgEl.textContent = text;
    msgEl.classList.toggle('is-error', !!isError);
  }

  function setStatus(text, isError) {
    if (!statusEl) return;
    statusEl.textContent = text;
    statusEl.classList.toggle('is-error', !!isError);
  }

  function redirectUrl() {
    return window.location.origin + window.location.pathname;
  }

  function setMode(next) {
    mode = next;
    const isLogin = mode === 'login';
    tabLogin.classList.toggle('active', isLogin);
    tabSignup.classList.toggle('active', !isLogin);
    tabLogin.setAttribute('aria-selected', String(isLogin));
    tabSignup.setAttribute('aria-selected', String(!isLogin));
    submitBtn.textContent = isLogin ? 'تسجيل الدخول' : 'إنشاء الحساب';
    passwordInput.autocomplete = isLogin ? 'current-password' : 'new-password';
    resendBtn.classList.add('hidden');
    $('#consent-row').classList.toggle('hidden', isLogin);
    consentBox.checked = false;
    $('#auth-news').checked = false;
    say('');
  }

  // ---- Progress sync -------------------------------------------------------

  // Keys used by the pre-account version of the app (localStorage on this device).
  function readLegacy() {
    const read = (k) => {
      try {
        const v = JSON.parse(localStorage.getItem(k) || '[]');
        return Array.isArray(v) ? v.filter((x) => typeof x === 'string') : [];
      } catch (e) {
        return [];
      }
    };
    return { done: read('dp_done'), saved: read('dp_saved') };
  }

  async function loadProgress() {
    setStatus('جارٍ تحميل تقدمك…');
    const { data, error } = await sb
      .from('user_progress')
      .select('done, saved')
      .eq('user_id', currentUser.id)
      .maybeSingle();

    if (error) {
      // Do not mark as loaded: saving now could overwrite the cloud copy with an empty one.
      loaded = false;
      setStatus('تعذر تحميل تقدمك. أعد تحميل الصفحة عند توفر الاتصال.', true);
      return;
    }

    const legacy = readLegacy();
    const done = new Set([...((data && data.done) || []), ...legacy.done]);
    const savedIds = new Set([...((data && data.saved) || []), ...legacy.saved]);
    window.DPApp.loadProgress([...done], [...savedIds]);
    loaded = true;

    if (legacy.done.length || legacy.saved.length) {
      localStorage.removeItem('dp_done');
      localStorage.removeItem('dp_saved');
      await push();
    } else {
      setStatus('تقدمك محفوظ في حسابك ✓');
    }
  }

  function schedule() {
    if (!currentUser || !loaded) return;
    clearTimeout(saveTimer);
    saveTimer = setTimeout(push, 500);
  }

  async function push() {
    if (!currentUser || !loaded) return;
    if (pushing) {
      pushAgain = true;
      return;
    }
    pushing = true;
    const { done, saved } = window.DPApp.getProgress();
    const { error } = await sb.from('user_progress').upsert({
      user_id: currentUser.id,
      done,
      saved,
      updated_at: new Date().toISOString()
    });
    pushing = false;

    if (error) {
      setStatus('تعذر حفظ التقدم الأخير. سيُعاد المحاولة عند التغيير التالي.', true);
    } else {
      setStatus('تم حفظ تقدمك ✓');
    }
    if (pushAgain) {
      pushAgain = false;
      push();
    }
  }

  // Signed links to files in a private bucket (valid 1 hour, only for approved accounts).
  async function getSignedUrls(paths, bucket) {
    if (!paths.length) return {};
    const { data, error } = await sb.storage.from(bucket || 'pdfs').createSignedUrls(paths, 3600);
    if (error || !data) return {};
    const out = {};
    data.forEach((r) => { if (r.signedUrl) out[r.path] = r.signedUrl; });
    return out;
  }

  // Records one quiz answer. The server computes whether it is correct.
  async function recordAnswer(quizId, chosen, sessionId) {
    if (!currentUser || !loaded) return false;
    const { error } = await sb.from('quiz_results').insert({
      user_id: currentUser.id,
      quiz_id: quizId,
      chosen,
      session_id: sessionId
    });
    if (error) console.warn('[Droit-public] quiz_results:', error.message);
    return !error;
  }

  // Learning data is stored per authenticated user in dedicated RLS-protected tables.
  async function loadLearningState() {
    if (!currentUser) return null;
    const { data, error } = await sb.from('student_learning_state')
      .select('last_lesson_id, last_opened_at')
      .eq('user_id', currentUser.id).maybeSingle();
    if (error) {
      console.warn('[Droit-public] student_learning_state:', error.code || error.message);
      return null; // The app remains compatible until migration v9 is applied.
    }
    return data || null;
  }

  async function saveLastLesson(lessonId) {
    if (!currentUser || !loaded || !lessonId) return false;
    const { error } = await sb.from('student_learning_state').upsert({
      user_id: currentUser.id,
      last_lesson_id: lessonId,
      last_opened_at: new Date().toISOString()
    }, { onConflict: 'user_id' });
    if (error) console.warn('[Droit-public] save last lesson:', error.message);
    return !error;
  }

  async function loadNote(lessonId) {
    if (!currentUser || !lessonId) return '';
    const { data, error } = await sb.from('student_notes').select('note')
      .eq('user_id', currentUser.id).eq('lesson_id', lessonId).maybeSingle();
    if (error) {
      lastNoteError = error;
      console.warn('[Droit-public] load note:', error.code || error.message);
      return null;
    }
    lastNoteError = null;
    return data ? (data.note || '') : '';
  }

  async function saveNote(lessonId, note) {
    if (!currentUser || !lessonId) return false;
    const { error } = await sb.from('student_notes').upsert({
      user_id: currentUser.id, lesson_id: lessonId, note: String(note || ''),
      updated_at: new Date().toISOString()
    }, { onConflict: 'user_id,lesson_id' });
    lastNoteError = error || null;
    if (error) console.warn('[Droit-public] save note:', error.code || error.message);
    return !error;
  }

  async function loadAllNotes() {
    if (!currentUser) return [];
    const { data, error } = await sb.from('student_notes').select('lesson_id, note, updated_at')
      .eq('user_id', currentUser.id).order('updated_at', { ascending: false });
    if (error) {
      console.warn('[Droit-public] load notebook:', error.code || error.message);
      return null;
    }
    return data || [];
  }

  async function loadFavoriteDocIds() {
    if (!currentUser) return [];
    const { data, error } = await sb.from('user_document_favorites').select('document_id')
      .eq('user_id', currentUser.id);
    if (error) {
      console.warn('[Droit-public] load doc favorites:', error.code || error.message);
      return [];
    }
    return (data || []).map((r) => r.document_id);
  }

  async function setDocFavorite(docId, on) {
    if (!currentUser || !docId) return false;
    const req = on
      ? sb.from('user_document_favorites').upsert({ user_id: currentUser.id, document_id: docId }, { onConflict: 'user_id,document_id' })
      : sb.from('user_document_favorites').delete().eq('user_id', currentUser.id).eq('document_id', docId);
    const { error } = await req;
    if (error) console.warn('[Droit-public] doc favorite:', error.code || error.message);
    return !error;
  }

  async function loadExams() {
    const { data, error } = await sb.from('exams')
      .select('id, title, subject_key, description, duration_minutes')
      .eq('published', true).order('sort_order');
    if (error) {
      console.warn('[Droit-public] exams:', error.code || error.message);
      return null;
    }
    return data || [];
  }

  async function startExam(examId) {
    return sb.rpc('start_exam', { p_exam_id: examId });
  }

  async function examSecondsLeft(attemptId) {
    const { data, error } = await sb.rpc('exam_seconds_left', { p_attempt_id: attemptId });
    return error || typeof data !== 'number' ? null : data;
  }

  async function submitExam(attemptId, answers) {
    return sb.rpc('submit_exam', { p_attempt_id: attemptId, p_answers: answers });
  }

  async function loadStudentProfile() {
    if (!currentUser) throw new Error('لا توجد جلسة دخول صالحة.');
    const { data, error } = await sb.from('profiles')
      .select('full_name, phone, academic_year, specialty')
      .eq('id', currentUser.id).maybeSingle();
    if (error) throw error;
    return data || {};
  }

  async function saveStudentProfile(profile) {
    if (!currentUser) throw new Error('انتهت الجلسة. أعد تسجيل الدخول.');
    const payload = {
      full_name: String(profile.full_name || '').trim(),
      phone: String(profile.phone || '').trim(),
      academic_year: String(profile.academic_year || '').trim(),
      specialty: String(profile.specialty || '').trim(),
      updated_at: new Date().toISOString()
    };
    if (!payload.full_name || !payload.phone || !payload.academic_year || !payload.specialty) {
      throw new Error('يرجى ملء جميع الحقول.');
    }
    const { error } = await sb.from('profiles').update(payload).eq('id', currentUser.id);
    if (error) throw error;
    return true;
  }

  // رسالة مفهومة بالعربية بدل الرموز التقنية (تُستعمل في الملف الدراسي والملاحظات والامتحانات)
  function friendlyDbError(e) {
    const code = String((e && e.code) || '');
    const text = String((e && (e.message || e.details)) || '');
    if (code === '42501' || /permission denied|row-level security|profile_sensitive_fields_forbidden|privileged/i.test(text)) {
      return 'ليست لديك صلاحية لحفظ هذه البيانات. أعد تسجيل الدخول، وإن استمرت المشكلة تواصل مع المدير.';
    }
    if (code === 'PGRST205' || code === '42P01' || /could not find the table|does not exist/i.test(text)) {
      return 'هذه الميزة تحتاج تحديثاً في قاعدة البيانات. تواصل مع المدير.';
    }
    if (code === '42703' || /column .* does not exist/i.test(text)) {
      return 'قاعدة البيانات لا تحتوي على الحقل المطلوب بعد. تواصل مع المدير.';
    }
    if (/failed to fetch|networkerror|load failed/i.test(text)) {
      return 'تعذر الاتصال بالخادم. تحقق من الإنترنت ثم أعد المحاولة.';
    }
    return 'تعذر تنفيذ العملية. أعد المحاولة، وإن استمرت المشكلة تواصل مع المدير.';
  }
  window.DPErr = { text: friendlyDbError };

  // ---- Academic forum (questions, answers, reports). RLS يفرض كل القيود. ----
  const FORUM_NEED_LOGIN = { message: 'not_authenticated' };
  async function forumListQuestions(subjectKey) {
    if (!currentUser) return { error: FORUM_NEED_LOGIN };
    let query = sb.from('academic_questions')
      .select('id, user_id, subject_key, title, body, status, created_at')
      .order('created_at', { ascending: false }).limit(60);
    if (subjectKey) query = query.eq('subject_key', subjectKey);
    const { data, error } = await query;
    if (error) console.warn('[Droit-public] forum questions:', error.code || error.message);
    return { data: data || null, error: error || null };
  }
  async function forumListAnswers(questionId) {
    if (!currentUser) return { error: FORUM_NEED_LOGIN };
    const { data, error } = await sb.from('academic_answers')
      .select('id, user_id, body, status, created_at')
      .eq('question_id', questionId).order('created_at', { ascending: true });
    if (error) console.warn('[Droit-public] forum answers:', error.code || error.message);
    return { data: data || null, error: error || null };
  }
  async function forumCreateQuestion(subjectKey, title, body) {
    if (!currentUser) return { error: FORUM_NEED_LOGIN };
    const { error } = await sb.from('academic_questions').insert({
      user_id: currentUser.id, subject_key: subjectKey || '', title, body
    });
    return { error: error || null };
  }
  async function forumCreateAnswer(questionId, body) {
    if (!currentUser) return { error: FORUM_NEED_LOGIN };
    const { error } = await sb.from('academic_answers').insert({
      question_id: questionId, user_id: currentUser.id, body
    });
    return { error: error || null };
  }
  async function forumReport(targetType, targetId, reason) {
    if (!currentUser) return { error: FORUM_NEED_LOGIN };
    const { error } = await sb.from('content_reports').insert({
      reporter_id: currentUser.id, target_type: targetType, target_id: targetId, reason: reason || ''
    });
    // 23505 = سبق أن أبلغ هذا الطالب عن هذا المحتوى؛ ليس خطأ للمستخدم.
    if (error && error.code === '23505') return { error: null, duplicate: true };
    return { error: error || null };
  }
  async function forumMyReports() {
    if (!currentUser) return { data: [] };
    const { data, error } = await sb.from('content_reports')
      .select('target_type, target_id').eq('reporter_id', currentUser.id);
    return { data: data || [], error: error || null };
  }

  async function askAssistant(question, history) {
    if (!currentUser) return { error: 'انتهت الجلسة. أعد تسجيل الدخول.' };
    const { data, error } = await sb.functions.invoke('legal-assistant', { body: { question, history } });
    if (!error) return { data };
    let detail = '';
    try { detail = (await error.context.json()).detail || ''; } catch (e) { detail = ''; }
    return { error: detail || 'تعذر الاتصال بالمساعد. حاول مرة أخرى.' };
  }

  window.DPSync = { askAssistant, schedule, getSignedUrls, recordAnswer, loadLearningState, saveLastLesson, loadNote, saveNote, loadAllNotes, loadFavoriteDocIds, setDocFavorite, loadExams, startExam, submitExam, examSecondsLeft, loadStudentProfile, saveStudentProfile, getLastNoteError: () => lastNoteError, forumListQuestions, forumListAnswers, forumCreateQuestion, forumCreateAnswer, forumReport, forumMyReports, currentUserId: () => (currentUser ? currentUser.id : null) };

  // ---- Session handling ----------------------------------------------------

  // ---- Content (lessons, quiz, subjects, documents) from the database -----

  // Columns added by supabase-migration-v8.sql. If the migration has not run yet, the site
  // falls back to the older columns so that content still loads.
  const COLUMNS_V8 = {
    subjects: 'key, label, icon, sort_order',
    lessons: 'id, subject_key, icon, title, description, intro, sections, problem, questions, takeaway, body_html, sort_order',
    quiz: 'id, question, options, correct, explanation, lesson_id, sort_order',
    docs: 'id, storage_path, title, description, group_key, lesson_id, sort_order, doc_type, category, reference_number, issued_on, updated_on, source_url, allow_download'
  };
  const COLUMNS_V7 = {
    subjects: 'key, label, icon, sort_order',
    lessons: 'id, subject_key, icon, title, description, intro, sections, problem, questions, takeaway, sort_order',
    quiz: 'question, options, correct, explanation, sort_order',
    docs: 'storage_path, title, description, group_key, sort_order'
  };

  async function fetchContent(cols) {
    return Promise.all([
      sb.from('subjects').select(cols.subjects).order('sort_order'),
      sb.from('lessons').select(cols.lessons).order('sort_order'),
      sb.from('quiz_questions').select(cols.quiz).order('sort_order'),
      sb.from('documents').select(cols.docs).order('sort_order')
    ]);
  }


  async function loadContent() {
    let [subjects, lessons, quiz, docs] = await fetchContent(COLUMNS_V8);
    if ([subjects, lessons, quiz, docs].some((r) => r.error)) {
      console.warn('[Droit-public] content: migration v8 not applied yet, using older columns.');
      [subjects, lessons, quiz, docs] = await fetchContent(COLUMNS_V7);
    }
    const failed = [subjects, lessons, quiz, docs].find((r) => r.error);
    if (failed) throw failed.error;

    applyDeveloperInfo();
    const content = {
      subjects: subjects.data,
      lessons: lessons.data.map((r) => ({
        id: r.id, cat: r.subject_key, icon: r.icon, title: r.title, desc: r.description,
        intro: r.intro, sections: r.sections || [], problem: r.problem,
        questions: r.questions || [], takeaway: r.takeaway, bodyHtml: r.body_html || ''
      })),
      quiz: quiz.data.map((r) => ({ id: r.id == null ? null : r.id, q: r.question, a: r.options, correct: r.correct, why: r.explanation, lesson: r.lesson_id || null })),
      documents: docs.data.map((d) => ({ ...d, lesson_id: d.lesson_id || null }))
    };
    window.DPApp.setContent(content);
    cacheForOffline(content);
  }

  // Keeps a copy of the content on this device for reading without internet (only for the signed-in student).
  // Lesson images are saved too. Failures here never block the online experience.
  async function cacheForOffline(content) {
    if (!currentUser || !window.DPOffline) return;
    const uid = currentUser.id;
    try {
      await window.DPOffline.saveContent(uid, content);
      const paths = [];
      if (window.DPRich) {
        content.lessons.forEach((l) => { if (l.bodyHtml) paths.push(...window.DPRich.imagePaths(l.bodyHtml)); });
      }
      const unique = [...new Set(paths)];
      if (unique.length) {
        const urls = await getSignedUrls(unique, 'lesson-images');
        await window.DPOffline.saveImages(uid, urls);
      }
    } catch (e) {
      console.warn('[Droit-public] offline cache:', e);
    }
  }

  // Developer info is edited by the admin in the site_settings table. The text in index.html stays as the fallback.
  async function applyDeveloperInfo() {
    try {
      const { data, error } = await sb.from('site_settings').select('value').eq('key', 'developer_info').maybeSingle();
      if (error || !data || !data.value) return;
      const box = document.querySelector('#developer-info');
      if (!box) return;
      box.replaceChildren(...data.value.split(/\n+/).map((s) => s.trim()).filter(Boolean).map((line) => {
        const p = document.createElement('p');
        p.textContent = line;
        return p;
      }));
    } catch (e) {
      // Keep the fallback text if the setting cannot be read.
    }
  }

  async function fetchProfile(uid) {
    const { data, error } = await sb.from('profiles').select('role, access').eq('id', uid).maybeSingle();
    if (error) {
      console.error('[Droit-public] profiles:', error.code || '', error.message);
      const err = new Error('PROFILE_READ');
      err.code = error.code || '';
      err.raw = error.message || '';
      throw err;
    }
    if (!data) {
      console.error('[Droit-public] profiles: no row for this account');
      const err = new Error('NO_PROFILE');
      err.code = 'PROFILE_MISSING';
      throw err;
    }
    return data;
  }

  // Explains which fix applies (SQL file to run), so the cause is visible on screen.
  function profileErrorText(err) {
    const base = 'تعذر التحقق من حسابك.';
    const code = (err && err.code) || '';
    const text = (err && err.raw) || (err && err.message) || '';
    if (code === 'PROFILE_MISSING') {
      return base + ' لا يوجد ملف شخصي لهذا الحساب في قاعدة البيانات. نفّذ supabase-setup.sql في Supabase.';
    }
    if (code === '42703' || /column .* does not exist/i.test(text)) {
      return base + ' بنية قاعدة البيانات ناقصة (عمود غير موجود). نفّذ supabase-fix-access.sql ثم supabase-admin.sql في Supabase.';
    }
    if (code === '42501' || /permission denied|row-level security/i.test(text)) {
      return base + ' سياسات الوصول تمنع قراءة الحساب. تحقق من تنفيذ supabase-setup.sql و supabase-admin.sql.';
    }
    if (/jwt|invalid api key|apikey|401/i.test(text) || code === 'PGRST301') {
      return base + ' الجلسة أو مفتاح الاتصال غير صالح. اضغط «تسجيل الخروج» ثم سجّل الدخول من جديد.';
    }
    if (/failed to fetch|networkerror|network request failed/i.test(text)) {
      return base + ' تعذر الوصول إلى الخادم. تحقق من الاتصال ثم أعد تحميل الصفحة.';
    }
    return base + ' أعد تحميل الصفحة عند توفر الاتصال.' + (code ? ' (رمز الخطأ: ' + code + ')' : '');
  }

  // ---- Session handling ----------------------------------------------------

  function showBlocked(text) {
    authCard.classList.add('is-blocked');
    document.body.classList.remove('is-authed', 'is-checking');
    retryBtn.classList.add('hidden');
    logoutBtn.classList.add('hidden');
    adminLink.classList.add('hidden');
    const profileButton = $('#student-profile-open'); if (profileButton) profileButton.classList.add('hidden');
    window.DPApp.setAuthed(false);
    say(text, false);
    setStatus('');
  }

  function showSignedOut() {
    currentUser = null;
    loaded = false;
    clearTimeout(saveTimer);
    document.body.classList.remove('is-authed', 'is-checking');
    authCard.classList.remove('is-blocked');
    retryBtn.classList.add('hidden');
    logoutBtn.classList.add('hidden');
    adminLink.classList.add('hidden');
    const profileButton = $('#student-profile-open'); if (profileButton) profileButton.classList.add('hidden');
    window.DPApp.setAuthed(false);
    passwordInput.value = '';
    setStatus('');
    setMode('login');
  }

  // A network hiccup is not a sign-out: keep what is on screen and offer a retry.
  function isTransientError(e) {
    const text = (e && (e.raw || e.message)) || '';
    if (/failed to fetch|networkerror|network request failed|timeout/i.test(text)) return true;
    return e && e.message === 'PROFILE_READ' && !e.code;
  }

  function showRetry(text) {
    currentUser = null; // the next session event or the retry button checks again
    if (document.body.classList.contains('is-authed')) {
      // The app is already on screen but its content did not load: say so plainly.
      setStatus(text, true);
      return;
    }
    authCard.classList.add('is-blocked');
    document.body.classList.remove('is-checking');
    logoutBtn.classList.add('hidden');
    adminLink.classList.add('hidden');
    const profileButton = $('#student-profile-open'); if (profileButton) profileButton.classList.add('hidden');
    window.DPApp.setAuthed(false);
    say(text, true);
    setStatus('');
    retryBtn.classList.remove('hidden');
  }

  // A reset link can arrive as a normal session before PASSWORD_RECOVERY fires, so check first.
  const RESET_KEY = 'dp_reset_requested';
  // Shared by handleSession (outside startAuth) and the reset block (inside it).
  let recoveryPending = false;
  // showRecovery lives inside startAuth (it needs its form elements), so it is registered here when startAuth runs.
  let showRecoveryView = null;
  function isRecoveryFlow() {
    if (/type=recovery/.test(location.hash + location.search)) return true;
    const at = Number(localStorage.getItem(RESET_KEY) || 0);
    return at > 0 && Date.now() - at < 60 * 60 * 1000;
  }

  // Offline mode: the student sees the copy saved on this device (no network needed).
  // Profile checks and progress need the server, so they are skipped until the connection returns.
  async function enterOffline(user) {
    const content = await window.DPOffline.loadContent(user.id);
    if (!content) return false;
    adminLink.classList.add('hidden');
    authCard.classList.remove('is-blocked');
    retryBtn.classList.add('hidden');
    logoutBtn.classList.remove('hidden');
    logoutBtn.title = user.email || '';
    window.DPApp.setContent(content);
    window.DPApp.setAuthed(true);
    say('أنت دون اتصال: تعرض الواجهة المحتوى المحفوظ على هذا الجهاز فقط.');
    document.body.classList.remove('is-checking');
    document.body.classList.add('is-authed');
    return true;
  }

  // الحسابات القديمة: نطلب الموافقة مرة واحدة. إذا لم يُنفذ ملف v14 بعد، لا نمنع الدخول.
  async function askConsentIfNeeded(uid) {
    const { data, error } = await sb.from('user_consents').select('version')
      .eq('user_id', uid).eq('version', CONSENT_VERSION).maybeSingle();
    if (error) {
      console.warn('[Droit-public] user_consents:', error.code || error.message);
      return;
    }
    const dialog = $('#consent-dialog');
    if (data) { if (dialog.open) dialog.close(); return; }
    const check = $('#consent-check');
    const accept = $('#consent-accept');
    const status = $('#consent-status');
    const news = $('#consent-news');
    check.checked = false;
    news.checked = false;
    $('#consent-email').textContent = (currentUser && currentUser.email) || '';
    accept.disabled = true;
    status.textContent = '';
    check.onchange = () => { accept.disabled = !check.checked; };
    accept.onclick = async () => {
      accept.disabled = true;
      const row = { user_id: uid, version: CONSENT_VERSION };
      if (news.checked) row.news_opt_in = true;
      const { error: saveError } = await sb.from('user_consents').insert(row);
      if (saveError && saveError.code !== '23505') {
        status.textContent = 'تعذر حفظ موافقتك. تحقق من الاتصال وأعد المحاولة.';
        accept.disabled = false;
        return;
      }
      dialog.close();
    };
    $('#consent-decline').onclick = async () => { dialog.close(); signoutBtn.click(); };
    dialog.oncancel = (e) => e.preventDefault();
    if (!dialog.open) dialog.showModal();
  }

  async function handleSession(session) {
    if (!session) {
      showSignedOut(); // reached only for INITIAL_SESSION or SIGNED_OUT
      return;
    }
    if (recoveryPending || isRecoveryFlow()) {
      recoveryPending = true;
      if (showRecoveryView) showRecoveryView();
      else showSignedOut();
      return;
    }
    if (currentUser && currentUser.id === session.user.id) return; // token refresh, nothing to do

    currentUser = session.user;
    // A different student on this browser: remove the previous student's offline copy.
    if (window.DPOffline) window.DPOffline.keepOnly(currentUser.id).catch(() => {});
    let profile;
    try {
      profile = await fetchProfile(currentUser.id);
    } catch (e) {
      if (isTransientError(e)) {
        if (window.DPOffline && await window.DPOffline.hasContent(currentUser.id).catch(() => false)) {
          if (await enterOffline(currentUser).catch(() => false)) return;
        }
        showRetry(profileErrorText(e));
        return;
      }
      showBlocked(profileErrorText(e));
      return;
    }

    const isAdmin = profile.role === 'admin';
    adminLink.classList.toggle('hidden', !isAdmin);
    if (!isAdmin && profile.access !== 'approved') {
      showBlocked(profile.access === 'blocked'
        ? 'تم إيقاف وصولك إلى المحتوى. تواصل مع المدير.'
        : 'حسابك بانتظار موافقة المدير. ستتمكن من الوصول إلى المحتوى بعد الموافقة.');
      return;
    }

    authCard.classList.remove('is-blocked');
    retryBtn.classList.add('hidden');
    logoutBtn.classList.remove('hidden');
    const profileBtn = $('#student-profile-open'); if (profileBtn) profileBtn.classList.remove('hidden');
    logoutBtn.title = currentUser.email || '';
    try {
      await loadContent();
    } catch (e) {
      setStatus('تعذر تحميل المحتوى. أعد تحميل الصفحة عند توفر الاتصال.', true);
    }
    await loadProgress();
    const learningState = await loadLearningState();
    if (learningState && learningState.last_lesson_id && window.DPApp.setLastLesson) {
      window.DPApp.setLastLesson(learningState.last_lesson_id);
    }
    window.DPApp.setAuthed(true);
    say('');
    document.body.classList.remove('is-checking');
    document.body.classList.add('is-authed');
    await askConsentIfNeeded(currentUser.id);
  }

  function queueSessionHandling(session) {
    authEventQueue = authEventQueue
      .then(() => handleSession(session))
      .catch((err) => console.error('[Droit-public] auth event:', err));
    return authEventQueue;
  }

  function startAuth() {
  // No saved Supabase session in this browser: show the login form at once instead of waiting for the network.
  const hasStoredSession = Object.keys(localStorage).some((k) => /^sb-.+-auth-token$/.test(k));
  if (!hasStoredSession) {
    showSignedOut();
  } else {
    // A saved session exists: show the app at once and let the session check below confirm it or fall back to the login form.
    say('جارٍ التحقق من الجلسة…');
    document.body.classList.remove('is-checking');
    document.body.classList.add('is-authed');
    window.DPApp.setAuthed(true);
  }
  sb = window.supabase.createClient(cfg.url, cfg.publishableKey, {
    auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true }
  });

  // Supabase warns against awaiting Supabase calls inside this callback, so defer the work.
  // Only a definite sign-out or the first check may clear the view. Other events with no session are ignored.
  // ---- Password reset ------------------------------------------------------
  // Recovery is a temporary session: keep the account locked until a new password is saved.
  const forgotBtn = $('#auth-forgot');
  const resetForm = $('#reset-form');
  const resetPassword = $('#reset-password');
  const resetSubmit = $('#reset-submit');

  function showRecovery() {
    document.body.classList.remove('is-checking');
    form.classList.add('hidden');
    document.querySelector('.auth-tabs').classList.add('hidden');
    forgotBtn.classList.add('hidden');
    resetForm.classList.remove('hidden');
    $('#auth-title').textContent = 'أدخل كلمة المرور الجديدة';
    say('');
  }

  showRecoveryView = showRecovery;

  forgotBtn.addEventListener('click', async () => {
    const email = emailInput.value.trim();
    if (!email) {
      say('اكتب بريدك الإلكتروني أولاً، ثم اضغط على نسيت كلمة المرور.', true);
      return;
    }
    forgotBtn.disabled = true;
    localStorage.setItem(RESET_KEY, String(Date.now()));
    const { error } = await sb.auth.resetPasswordForEmail(email, { redirectTo: redirectUrl() });
    forgotBtn.disabled = false;
    say(error ? arabicError(error) : 'إذا كان البريد مسجلاً، ستصلك رسالة لإعادة تعيين كلمة المرور.', !!error);
  });

  resetForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    const password = resetPassword.value;
    if (password.length < 8) {
      say('كلمة المرور يجب أن تتكون من 8 أحرف على الأقل.', true);
      return;
    }
    resetSubmit.disabled = true;
    say('جارٍ حفظ كلمة المرور الجديدة…');
    const { error } = await sb.auth.updateUser({ password });
    resetSubmit.disabled = false;
    if (error) {
      say(arabicError(error), true);
      return;
    }
    recoveryPending = false;
    localStorage.removeItem(RESET_KEY);
    history.replaceState(null, '', location.pathname); // the reset link in the address bar is used up
    resetPassword.value = '';
    resetForm.classList.add('hidden');
    form.classList.remove('hidden');
    document.querySelector('.auth-tabs').classList.remove('hidden');
    forgotBtn.classList.remove('hidden');
    $('#auth-title').textContent = 'سجّل الدخول للوصول إلى المحتوى';
    say('تم تغيير كلمة المرور بنجاح.');
    const { data: { session } } = await sb.auth.getSession();
    await queueSessionHandling(session);
  });

  // Back: leave the reset screen without a new password. Drop the reset link from the address bar,
  // the reset flag and the temporary session, then show the login form again.
  $('#reset-back').addEventListener('click', async () => {
    recoveryPending = false;
    localStorage.removeItem(RESET_KEY);
    history.replaceState(null, '', location.pathname);
    await sb.auth.signOut({ scope: 'local' }).catch(() => {});
    resetPassword.value = '';
    resetForm.classList.add('hidden');
    form.classList.remove('hidden');
    document.querySelector('.auth-tabs').classList.remove('hidden');
    forgotBtn.classList.remove('hidden');
    $('#auth-title').textContent = 'سجّل الدخول للوصول إلى المحتوى';
    showSignedOut();
  });

  // Watchdog: if Supabase never answers the first session check, stop waiting
  // forever and offer a retry instead of leaving the card on "جارٍ التحقق من الجلسة".
  // On a slow connection the first answer can take longer than 8 seconds. So the watchdog asks again
  // a few times (and loads the content itself) before it shows an error.
  let sessionSeen = false;
  let watchdogTries = 0;
  let watchdog = null;
  function armWatchdog() {
    return setTimeout(async () => {
      if (sessionSeen || recoveryPending) return;
      watchdogTries += 1;
      if (watchdogTries < 3) {
        try {
          const { data: { session } } = await sb.auth.getSession();
          if (!sessionSeen && !recoveryPending) {
            sessionSeen = true;
            await queueSessionHandling(session);
          }
        } catch (e) {
          // The next attempt will try again.
        }
        if (!sessionSeen) watchdog = armWatchdog();
        return;
      }
      showRetry('تعذر الاتصال بالخادم لتحميل المحتوى. تحقق من الإنترنت ثم أعد تحميل الصفحة.');
    }, 8000);
  }
  watchdog = armWatchdog();

  // Queue auth events: rapid INITIAL_SESSION / SIGNED_IN / SIGNED_OUT events must not
  // race while profile permissions and content are being loaded.
  sb.auth.onAuthStateChange((event, session) => {
    sessionSeen = true;
    // A definite sign-out (button or expired session) removes the offline copy from this browser.
    if (event === 'SIGNED_OUT' && window.DPOffline) window.DPOffline.wipeAll().catch(() => {});
    clearTimeout(watchdog);
    if (event === 'PASSWORD_RECOVERY') {
      recoveryPending = true;
      setTimeout(showRecovery, 0);
      return;
    }
    if (recoveryPending) return;
    if (!session && event !== 'SIGNED_OUT' && event !== 'INITIAL_SESSION') return;
    queueSessionHandling(session);
  });

  retryBtn.addEventListener('click', async () => {
    retryBtn.disabled = true;
    say('جارٍ إعادة التحقق من حسابك…');
    const { data: { session } } = await sb.auth.getSession();
    retryBtn.disabled = false;
    currentUser = null;
    await queueSessionHandling(session);
  });

  // Single-flight refresh: a timer, foreground event and online event may fire together.
  // A transient network error never clears a locally valid session.
  async function keepSessionFresh() {
    if (!currentUser || recoveryPending || document.visibilityState === 'hidden') return;
    if (sessionRefreshPromise) return sessionRefreshPromise;
    sessionRefreshPromise = (async () => {
      try {
        const { data, error } = await sb.auth.getSession();
        if (error) throw error;
        const session = data && data.session;
        if (!session) return;
        const expiresAt = Number(session.expires_at || 0);
        const now = Math.floor(Date.now() / 1000);
        if (expiresAt && expiresAt <= now + 180) {
          const refreshed = await sb.auth.refreshSession();
          if (refreshed.error) throw refreshed.error;
        }
      } catch (e) {
        // Supabase's auth state listener handles a definitive SIGNED_OUT.
        // Offline/temporary errors are retried on the next timer/foreground/online event.
        console.warn('[Droit-public] session refresh deferred:', e && (e.code || e.message || e));
      } finally {
        sessionRefreshPromise = null;
      }
    })();
    return sessionRefreshPromise;
  }
  setInterval(keepSessionFresh, 5 * 60 * 1000);
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') keepSessionFresh();
  });
  window.addEventListener('online', keepSessionFresh);

  // ---- UI ------------------------------------------------------------------

  tabLogin.addEventListener('click', () => setMode('login'));
  tabSignup.addEventListener('click', () => setMode('signup'));

  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    const email = emailInput.value.trim();
    const password = passwordInput.value;

    if (!email) {
      say('أدخل بريدك الإلكتروني.', true);
      return;
    }
    if (mode === 'signup' && password.length < 8) {
      say('كلمة المرور يجب أن تتكون من 8 أحرف على الأقل.', true);
      return;
    }

    if (mode === 'signup' && !consentBox.checked) {
      say('يجب الموافقة على شروط الاستعمال وسياسة الخصوصية لإنشاء الحساب.', true);
      return;
    }

    submitBtn.disabled = true;
    resendBtn.classList.add('hidden');
    say(mode === 'login' ? 'جارٍ تسجيل الدخول…' : 'جارٍ إنشاء الحساب…');

    try {
      if (mode === 'login') {
        const { error } = await sb.auth.signInWithPassword({ email, password });
        if (error) throw error;
        say('');
      } else {
        const { data, error } = await sb.auth.signUp({
          email,
          password,
          options: { emailRedirectTo: redirectUrl(), data: { consent_version: CONSENT_VERSION, news_opt_in: $('#auth-news').checked } }
        });
        if (error) throw error;

        // With email confirmation on, Supabase hides "already registered" behind an empty identities list.
        if (data.user && Array.isArray(data.user.identities) && data.user.identities.length === 0) {
          say('هذا البريد الإلكتروني مسجل بالفعل. جرّب تسجيل الدخول.', true);
          setMode('login');
          emailInput.value = email;
        } else if (data.session) {
          say('');
        } else {
          pendingEmail = email;
          say('أرسلنا رسالة تأكيد إلى ' + email + '. افتح الرسالة وانقر على رابط التأكيد، ثم سجّل الدخول.');
          resendBtn.classList.remove('hidden');
        }
      }
    } catch (err) {
      say(arabicError(err), true);
      if (/email not confirmed/i.test((err && err.message) || '')) {
        pendingEmail = email;
        resendBtn.classList.remove('hidden');
      }
    } finally {
      submitBtn.disabled = false;
    }
  });

  resendBtn.addEventListener('click', async () => {
    if (!pendingEmail) return;
    resendBtn.disabled = true;
    const { error } = await sb.auth.resend({
      type: 'signup',
      email: pendingEmail,
      options: { emailRedirectTo: redirectUrl() }
    });
    resendBtn.disabled = false;
    say(error ? arabicError(error) : 'تم إرسال رسالة تأكيد جديدة.', !!error);
  });

  // Sign out even when the server cannot be reached: fall back to clearing this browser only.
  async function signOutEverywhere() {
    try {
      // supabase-js returns { error } instead of throwing when the server cannot be reached.
      const { error } = await sb.auth.signOut();
      if (error) await sb.auth.signOut({ scope: 'local' }).catch(() => {});
    } catch (e) {
      await sb.auth.signOut({ scope: 'local' }).catch(() => {});
    }
    if (window.DPOffline) await window.DPOffline.wipeAll().catch(() => {});
    showSignedOut();
  }


  const profileDialog = $('#student-profile-dialog');
  const profileForm = $('#student-profile-form');
  const profileStatus = $('#student-profile-status');
  $('#student-profile-open')?.addEventListener('click', async () => {
    if (!profileDialog || !window.DPSync) return;
    profileDialog.showModal();
    profileStatus.textContent = 'جارٍ تحميل معلوماتك…';
    try {
      const p = await loadStudentProfile();
      $('#student-full-name').value = p.full_name || '';
      $('#student-phone').value = p.phone || '';
      $('#student-year').value = p.academic_year || '';
      $('#student-specialty').value = p.specialty || '';
      profileStatus.textContent = 'يمكنك تحديث معلوماتك في أي وقت.';
    } catch (e) {
      profileStatus.textContent = friendlyDbError(e);
    }
  });
  $('#student-profile-close')?.addEventListener('click', () => profileDialog?.close());
  profileForm?.addEventListener('submit', async (event) => {
    event.preventDefault();
    const button = $('#student-profile-save');
    button.disabled = true;
    profileStatus.textContent = 'جارٍ حفظ معلوماتك…';
    try {
      await saveStudentProfile({
        full_name: $('#student-full-name').value,
        phone: $('#student-phone').value,
        academic_year: $('#student-year').value,
        specialty: $('#student-specialty').value
      });
      profileStatus.textContent = 'تم حفظ معلوماتك بنجاح في حسابك ✓';
    } catch (e) {
      console.error('[Droit-public] student profile save:', e);
      profileStatus.textContent = friendlyDbError(e);
    } finally {
      button.disabled = false;
    }
  });

  logoutBtn.addEventListener('click', signOutEverywhere);

  signoutBtn.addEventListener('click', signOutEverywhere);

  // تغيير كلمة المرور: نتحقق أولاً من كلمة المرور الحالية.
  const passwordForm = $('#password-form');
  passwordForm?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const status = $('#password-status');
    const button = $('#password-save');
    const current = $('#password-current').value;
    const next = $('#password-new').value;
    const show = (text, isError) => { status.textContent = text; status.style.color = isError ? '#a23b25' : ''; };
    if (!current) return show('اكتب كلمة المرور الحالية.', true);
    if (next.length < 8) return show('كلمة المرور الجديدة يجب أن تتكون من 8 أحرف على الأقل.', true);
    if (next !== $('#password-confirm').value) return show('كلمتا المرور الجديدتان غير متطابقتين.', true);
    if (next === current) return show('اختر كلمة مرور مختلفة عن الحالية.', true);
    if (!currentUser) return show('انتهت الجلسة. أعد تسجيل الدخول.', true);
    button.disabled = true;
    show('جارٍ التغيير…');
    try {
      const check = await sb.auth.signInWithPassword({ email: currentUser.email, password: current });
      if (check.error) {
        if (/invalid login credentials|invalid_credentials/i.test(check.error.message + ' ' + (check.error.code || ''))) {
          return show('كلمة المرور الحالية غير صحيحة.', true);
        }
        return show(arabicError(check.error), true);
      }
      const { error } = await sb.auth.updateUser({ password: next, current_password: current });
      if (error) return show(arabicError(error), true);
      passwordForm.reset();
      show('تم تغيير كلمة المرور بنجاح ✓');
    } catch (err) {
      show(arabicError(err), true);
    } finally {
      button.disabled = false;
    }
  });
  // لا تبقى كلمات المرور في الحقول بعد إغلاق النافذة.
  $('#student-profile-dialog')?.addEventListener('close', () => {
    passwordForm?.reset();
    const status = $('#password-status'); if (status) status.textContent = '';
  });

  // حذف الحساب: تأكيدان، ثم استدعاء الدالة delete_my_account، ثم تسجيل الخروج ومسح البيانات المحلية.
  $('#delete-account-button')?.addEventListener('click', async () => {
    const btn = $('#delete-account-button');
    if (!window.confirm('سيُحذف حسابك نهائياً مع كل بياناته، ولا يمكن التراجع. هل تريد المتابعة؟')) return;
    if (!window.confirm('تأكيد أخير: هل أنت متأكد من حذف حسابك؟')) return;
    btn.disabled = true;
    profileStatus.textContent = 'جارٍ حذف حسابك…';
    try {
      const { error } = await sb.rpc('delete_my_account');
      if (error) throw error;
    } catch (e) {
      console.error('[Droit-public] delete account:', e);
      profileStatus.textContent = friendlyDbError(e);
      btn.disabled = false;
      return;
    }
    await sb.auth.signOut({ scope: 'local' }).catch(() => {});
    if (window.DPOffline) await window.DPOffline.wipeAll().catch(() => {});
    profileDialog?.close();
    showSignedOut();
    say('تم حذف حسابك نهائياً.', false);
  });
  }

  // Boot: check each piece in order and report the first one that is missing.
  (async function boot() {
    if (!cfg.url || !cfg.publishableKey) {
      setBootError('إعدادات الاتصال بقاعدة البيانات غير موجودة. تحقق من ملف supabase-config.js.');
      return;
    }
    if (!window.DPApp) {
      setBootError('تعذر تشغيل الواجهة: ملف script.js المرفوع لا يعرّف DPApp. ارفع النسخة الحالية من script.js ثم أعد تحميل الصفحة (Ctrl+F5).');
      return;
    }
    if (!(await ensureSupabaseLib())) {
      setBootError('تعذر تحميل مكتبة Supabase من الإنترنت. تحقق من الاتصال أو من حجب الشبكة للمكتبة، ثم أعد تحميل الصفحة.');
      return;
    }
    startAuth();
  })();
})();
