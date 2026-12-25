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

  window.DPSync = { schedule };

  // ---- Session handling ----------------------------------------------------

  function showSignedIn(user) {
    currentUser = user;
    document.body.classList.add('is-authed');
    logoutBtn.classList.remove('hidden');
    logoutBtn.title = user.email || '';
  }

  function showSignedOut() {
    currentUser = null;
    loaded = false;
    clearTimeout(saveTimer);
    document.body.classList.remove('is-authed');
    logoutBtn.classList.add('hidden');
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

    showSignedIn(session.user);
    await loadProgress();
    window.DPApp.setAuthed(true);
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
})();
