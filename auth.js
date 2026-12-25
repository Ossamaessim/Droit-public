/* Comptes (Supabase Auth) et مزامنة التقدم لكل مستخدم. */
(function () {
  'use strict';

  const cfg = window.SUPABASE_CONFIG || {};
  const $ = (sel) => document.querySelector(sel);
  const form = $('#auth-form');
  const emailInput = $('#auth-email');
  const passwordInput = $('#auth-password');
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

  if (!window.DPApp || !window.supabase || !cfg.url || !cfg.publishableKey) {
    if (msgEl) {
      msgEl.textContent = 'تعذر تحميل خدمة الحسابات. تحقق من الاتصال بالإنترنت ثم أعد تحميل الصفحة.';
      msgEl.classList.add('is-error');
    }
    if (submitBtn) submitBtn.disabled = true;
    return;
  }

  const sb = window.supabase.createClient(cfg.url, cfg.publishableKey, {
    auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true }
  });

  const ERRORS = [
    [/invalid login credentials/i, 'البريد الإلكتروني أو كلمة المرور غير صحيحة.'],
    [/email not confirmed/i, 'لم يتم تأكيد بريدك الإلكتروني بعد. افتح الرسالة المرسلة إليك ثم أعد المحاولة.'],
    [/already registered|already been registered/i, 'هذا البريد الإلكتروني مسجل بالفعل. جرّب تسجيل الدخول.'],
    [/password should be at least|weak password/i, 'كلمة المرور يجب أن تتكون من 8 أحرف على الأقل.'],
    [/rate limit|too many|over_email_send_rate_limit/i, 'محاولات كثيرة في وقت قصير. انتظر بضع دقائق ثم أعد المحاولة.'],
    [/invalid email|email address .* is invalid/i, 'صيغة البريد الإلكتروني غير صحيحة.']
  ];

  let mode = 'login';
  let pendingEmail = '';
  let currentUser = null;
  let loaded = false;      // true only after the cloud progress was read successfully
  let saveTimer = null;
  let pushing = false;
  let pushAgain = false;

  function arabicError(err) {
    const text = (err && err.message) || '';
    const hit = ERRORS.find(([re]) => re.test(text));
    return hit ? hit[1] : 'تعذر إكمال العملية. حاول مرة أخرى.';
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

  // Signed links to PDFs in the private bucket (valid 1 hour, only for approved accounts).
  async function getSignedUrls(paths) {
    if (!paths.length) return {};
    const { data, error } = await sb.storage.from('pdfs').createSignedUrls(paths, 3600);
    if (error || !data) return {};
    const out = {};
    data.forEach((r) => { if (r.signedUrl) out[r.path] = r.signedUrl; });
    return out;
  }

  window.DPSync = { schedule, getSignedUrls };

  // ---- Session handling ----------------------------------------------------

  // ---- Content (lessons, quiz, subjects, documents) from the database -----

  async function loadContent() {
    const [subjects, lessons, quiz, docs] = await Promise.all([
      sb.from('subjects').select('key, label, icon, sort_order').order('sort_order'),
      sb.from('lessons').select('id, subject_key, icon, title, description, intro, sections, problem, questions, takeaway, sort_order').order('sort_order'),
      sb.from('quiz_questions').select('question, options, correct, explanation, sort_order').order('sort_order'),
      sb.from('documents').select('storage_path, title, description, group_key, sort_order').order('sort_order')
    ]);
    const failed = [subjects, lessons, quiz, docs].find((r) => r.error);
    if (failed) throw failed.error;

    window.DPApp.setContent({
      subjects: subjects.data,
      lessons: lessons.data.map((r) => ({
        id: r.id, cat: r.subject_key, icon: r.icon, title: r.title, desc: r.description,
        intro: r.intro, sections: r.sections || [], problem: r.problem,
        questions: r.questions || [], takeaway: r.takeaway
      })),
      quiz: quiz.data.map((r) => ({ q: r.question, a: r.options, correct: r.correct, why: r.explanation })),
      documents: docs.data
    });
  }

  async function fetchProfile(uid) {
    const { data, error } = await sb.from('profiles').select('role, access').eq('id', uid).maybeSingle();
    if (error) throw error;
    // No row means RLS hid it or the trigger never ran. Report that instead of silently treating the account as "pending".
    if (!data) {
      const missing = new Error('profile-missing');
      missing.code = 'PROFILE_MISSING';
      throw missing;
    }
    return data;
  }

  // Explains which fix applies, so the cause is visible on screen and in the console.
  function profileErrorText(err) {
    const base = 'تعذر التحقق من حسابك.';
    const code = (err && err.code) || '';
    const text = (err && err.message) || '';
    if (code === 'PROFILE_MISSING') {
      return base + ' لا يوجد ملف شخصي لهذا الحساب في قاعدة البيانات. نفّذ supabase-setup.sql في Supabase.';
    }
    if (code === '42703' || /column .* does not exist/i.test(text)) {
      return base + ' بنية قاعدة البيانات ناقصة (عمود غير موجود). نفّذ supabase-admin.sql في Supabase.';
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
    document.body.classList.remove('is-authed');
    logoutBtn.classList.add('hidden');
    adminLink.classList.add('hidden');
    window.DPApp.setAuthed(false);
    say(text, false);
    setStatus('');
  }

  function showSignedOut() {
    currentUser = null;
    loaded = false;
    clearTimeout(saveTimer);
    document.body.classList.remove('is-authed');
    authCard.classList.remove('is-blocked');
    logoutBtn.classList.add('hidden');
    adminLink.classList.add('hidden');
    window.DPApp.setAuthed(false);
    passwordInput.value = '';
    setStatus('');
    setMode('login');
  }

  async function handleSession(session) {
    if (!session) {
      if (currentUser) showSignedOut();
      return;
    }
    if (currentUser && currentUser.id === session.user.id) return; // token refresh, nothing to do

    currentUser = session.user;
    let profile;
    try {
      profile = await fetchProfile(currentUser.id);
    } catch (e) {
      console.error('[Droit-public] profiles lookup failed:', e);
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
    logoutBtn.classList.remove('hidden');
    logoutBtn.title = currentUser.email || '';
    try {
      await loadContent();
    } catch (e) {
      setStatus('تعذر تحميل المحتوى. أعد تحميل الصفحة عند توفر الاتصال.', true);
    }
    await loadProgress();
    window.DPApp.setAuthed(true);
    document.body.classList.add('is-authed');
  }

  // Supabase warns against awaiting Supabase calls inside this callback, so defer the work.
  sb.auth.onAuthStateChange((_event, session) => {
    setTimeout(() => handleSession(session), 0);
  });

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
          options: { emailRedirectTo: redirectUrl() }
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

  logoutBtn.addEventListener('click', async () => {
    await sb.auth.signOut();
    showSignedOut();
  });

  signoutBtn.addEventListener('click', async () => {
    await sb.auth.signOut();
    showSignedOut();
  });
})();
