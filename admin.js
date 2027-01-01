/* لوحة التحكم. الحماية الفعلية تتم في Supabase (RLS وسياسات Storage)، وليس في هذا الملف. */
(function () {
  'use strict';

  const cfg = window.SUPABASE_CONFIG || {};
  const $ = (sel) => document.querySelector(sel);
  const $$ = (sel) => Array.from(document.querySelectorAll(sel));
  const esc = (v) => (window.DPRich ? window.DPRich.esc(v) : String(v == null ? '' : v).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])));
  const fmtDate = (v) => (v ? new Date(v).toLocaleDateString('ar-MA', { year: 'numeric', month: 'short', day: 'numeric' }) : '—');
  const ACCESS = { pending: 'بانتظار الموافقة', approved: 'مفعّل', blocked: 'معطّل' };
  const GROUP = { legal: 'النصوص القانونية', guide: 'دليل تبسيط المساطر', lesson: 'مرتبط بدرس' };
  const SEMESTERS = [
    { value: 'S1', label: 'الفصل الأول (S1)' }, { value: 'S2', label: 'الفصل الثاني (S2)' },
    { value: 'S3', label: 'الفصل الثالث (S3)' }, { value: 'S4', label: 'الفصل الرابع (S4)' },
    { value: 'S5', label: 'الفصل الخامس (S5)' }, { value: 'S6', label: 'الفصل السادس (S6)' }
  ];
  const SEMESTER_LABEL = Object.fromEntries(SEMESTERS.map((s) => [s.value, s.label]));
  const RESERVED = ['home', 'saved', 'guide', 'legal', 'developer'];
  const BUCKET = 'pdfs';
  const IMG_BUCKET = 'lesson-images';
  const IMG_TYPES = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'image/gif': 'gif' };
  const IMG_MAX = 5 * 1024 * 1024;
  const LETTERS = ['أ', 'ب', 'ج', 'د'];

  const editor = $('#editor');
  // State of the rich lesson editor (set when its dialog opens).
  const rte = { area: null, source: null, range: null, lessonId: null };
  // The rich editor's references are cleared when its dialog closes.
  editor.addEventListener('close', () => { rte.area = null; rte.source = null; rte.range = null; });
  const state = {
    me: null, profiles: [], progress: {}, subjects: [], lessons: [], quiz: [], docs: [], results: [],
    files: new Set(), filesOk: true, migrated: true
  };

  if (!window.supabase || !cfg.url || !cfg.publishableKey) {
    $('#admin-gate').textContent = 'تعذر تحميل الإعدادات.';
    return;
  }
  const sb = window.supabase.createClient(cfg.url, cfg.publishableKey, {
    auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true }
  });

  function toast(text, isError) {
    const t = $('#admin-toast');
    t.textContent = text;
    t.classList.toggle('is-error', !!isError);
    t.classList.remove('hidden');
    clearTimeout(toast.timer);
    toast.timer = setTimeout(() => t.classList.add('hidden'), 3500);
  }

  function friendly(err) {
    const t = (err && err.message) || 'حدث خطأ غير متوقع.';
    if (/duplicate key/i.test(t)) return 'هذا المعرّف مستعمل مسبقاً.';
    if (/lessons_subject_key_fkey/i.test(t)) return 'لا يمكن حذف المادة لأنها تحتوي على دروس. احذف الدروس أو انقلها إلى مادة أخرى أولاً.';
    if (/foreign key/i.test(t)) return 'لا يمكن الحذف لأن عناصر أخرى مرتبطة به.';
    if (/subjects_semester_check/i.test(t)) return 'الفصل الدراسي غير صالح.';
    if (/check constraint|violates check/i.test(t)) return 'بعض القيم غير صالحة. تحقق من الحقول.';
    if (/permission denied for table/i.test(t)) return 'حساب الأدمن لا يملك صلاحية على هذا الجدول. نفّذ أوامر GRANT المتفق عليها في Supabase ثم أعد المحاولة.';
    if (/failed to fetch|networkerror|load failed|err_name_not_resolved/i.test(t)) return 'تعذر الاتصال بالخادم. تحقق من الإنترنت أو جرّب شبكة أخرى، ثم أعد المحاولة.';
    if (/row-level security/i.test(t)) return 'ليست لديك صلاحية لهذه العملية.';
    if (/does not exist/i.test(t) && /semester|body_html|lesson_id|description|quiz_results/i.test(t)) {
      return 'قاعدة البيانات لم تُحدَّث بعد. نفّذ ملف supabase-migration-v8.sql ثم أعد تحميل الصفحة.';
    }
    return t;
  }

  function uuid() {
    return window.DPRich ? window.DPRich.uuid() : Date.now().toString(36) + Math.random().toString(36).slice(2);
  }

  // ---- Data ----------------------------------------------------------------

  async function loadAll() {
    const [p, pr, s, l, q, d, f, ex, eq, ek] = await Promise.all([
      sb.from('profiles').select('id, email, role, access, created_at, full_name, phone, academic_year, specialty').order('created_at', { ascending: false }),
      sb.from('user_progress').select('user_id, done, saved, updated_at'),
      sb.from('subjects').select('*').order('sort_order'),
      sb.from('lessons').select('*').order('sort_order'),
      sb.rpc('admin_quiz_list').order('sort_order'),
      sb.from('documents').select('*').order('sort_order'),
      sb.storage.from(BUCKET).list('', { limit: 1000 }),
      sb.from('exams').select('*').order('sort_order'),
      sb.from('exam_questions').select('*').order('sort_order'),
      sb.from('exam_answer_keys').select('*')
    ]);
    const failed = [p, pr, s, l, q, d].find((r) => r.error);
    if (failed) throw failed.error;

    // Quiz results exist only after supabase-migration-v8.sql. Without it, the rest of the panel still works.
    const res = await sb.from('quiz_results').select('user_id, quiz_id, session_id, chosen, is_correct, answered_at')
      .order('answered_at', { ascending: false }).limit(5000);
    state.migrated = !res.error;
    state.results = res.error ? [] : res.data;

    state.profiles = p.data;
    state.progress = {};
    pr.data.forEach((x) => { state.progress[x.user_id] = x; });
    state.subjects = s.data;
    state.lessons = l.data;
    state.quiz = q.data;
    state.docs = d.data;
    state.filesOk = !f.error;

    // Exams come from supabase-migration-v12-exams.sql. Without it, the rest of the panel still works.
    state.exams = ex.error ? [] : ex.data;
    state.examQuestions = eq.error ? [] : eq.data;
    state.examKeys = {};
    if (!ek.error) ek.data.forEach((k) => { state.examKeys[k.exam_question_id] = k; });
    state.examsOk = !(ex.error || eq.error || ek.error);
    state.files = new Set(f.data ? f.data.map((x) => x.name) : []);
  }

  async function refresh() {
    await loadAll();
    renderAll();
  }

  // ---- Rendering -----------------------------------------------------------

  function renderAll() {
    renderWarning();
    renderStats();
    renderUsers();
    renderSubjects();
    renderLessons();
    renderQuiz();
    renderExams();
    renderFiles();
  }

  function renderWarning() {
    const el = $('#admin-warning');
    el.classList.toggle('hidden', state.migrated);
    el.textContent = 'تنبيه: لم يتم تنفيذ ملف supabase-migration-v8.sql بعد. نتائج الاختبارات والفصول والمحرر الجديد لن تعمل قبل تنفيذه.';
  }

  const subjectLabel = (key) => (state.subjects.find((s) => s.key === key) || { label: key || '—' }).label;
  const lessonTitle = (id) => (state.lessons.find((l) => l.id === id) || { title: id || '—' }).title;

  function doneCount(uid) {
    const pr = state.progress[uid];
    if (!pr) return 0;
    const ids = new Set(state.lessons.map((l) => l.id));
    return pr.done.filter((x) => ids.has(x)).length;
  }

  // Answers per user: { total, correct }
  function quizStats(uid) {
    let total = 0, correct = 0;
    state.results.forEach((r) => { if (r.user_id === uid) { total++; if (r.is_correct) correct++; } });
    return { total, correct };
  }

  // Subjects a user works on: done lessons grouped by subject, most-studied first
  function subjectFocus(uid) {
    const pr = state.progress[uid];
    if (!pr) return [];
    const bySubject = new Map();
    const lessonById = new Map(state.lessons.map((l) => [l.id, l]));
    pr.done.forEach((id) => {
      const lesson = lessonById.get(id);
      if (!lesson) return;
      bySubject.set(lesson.subject_key, (bySubject.get(lesson.subject_key) || 0) + 1);
    });
    return [...bySubject.entries()]
      .map(([key, count]) => ({ label: subjectLabel(key), count }))
      .sort((a, b) => b.count - a.count);
  }

  function renderStats() {
    const total = state.lessons.length;
    const published = state.lessons.filter((l) => l.published).length;
    const active = state.profiles.filter((p) => p.access === 'approved' || p.role === 'admin');
    const pending = state.profiles.filter((p) => p.access === 'pending').length;
    const rate = active.length && total
      ? Math.round(active.reduce((sum, p) => sum + doneCount(p.id), 0) / (active.length * total) * 100)
      : 0;
    const answers = state.results.length;
    const correct = state.results.filter((r) => r.is_correct).length;
    $('#admin-stats').innerHTML = [
      ['عدد المستخدمين', state.profiles.length],
      ['حسابات مفعّلة', active.length],
      ['بانتظار الموافقة', pending],
      ['الدروس المنشورة', `${published} / ${total}`],
      ['نسبة إنجاز الدروس', rate + '%'],
      ['متوسط الاختبارات', answers ? Math.round(correct / answers * 100) + '%' : '—']
    ].map(([label, value]) => `<div class="stat-card"><strong>${esc(value)}</strong><span>${esc(label)}</span></div>`).join('');
  }

  const emptyRow = (n, text) => `<tr><td colspan="${n}" class="empty-cell">${text || 'لا توجد عناصر.'}</td></tr>`;
  const head = (cols) => `<thead><tr>${cols.map((c) => `<th>${esc(c)}</th>`).join('')}</tr></thead>`;
  const arrows = (act, id) => `<button class="secondary small" data-act="${act}" data-id="${esc(id)}" data-dir="-1" type="button" aria-label="أعلى">↑</button>
    <button class="secondary small" data-act="${act}" data-id="${esc(id)}" data-dir="1" type="button" aria-label="أسفل">↓</button>`;

  function renderUsers() {
    const q = $('#search-users').value.trim().toLowerCase();
    const total = state.lessons.length;
    const rows = state.profiles
      .filter((p) => !q || [p.email,p.full_name,p.phone,p.academic_year,p.specialty].some(v => String(v || '').toLowerCase().includes(q)))
      .map((p) => {
        const pr = state.progress[p.id] || { done: [], saved: [], updated_at: null };
        const done = doneCount(p.id);
        const isMe = state.me && p.id === state.me.id;
        const qs = quizStats(p.id);
        return `<tr>
          <td dir="ltr">${esc(p.email)}</td>
          <td>${esc(p.full_name || '—')}<small class="muted" style="display:block">${esc(p.phone || '—')} · ${esc(p.academic_year || '—')} · ${esc(p.specialty || '—')}</small></td>
          <td>${fmtDate(p.created_at)}</td>
          <td><select data-access="${esc(p.id)}" ${isMe ? 'disabled title="لا يمكنك تعديل حسابك"' : ''}>${Object.keys(ACCESS).map((k) => `<option value="${k}" ${p.access === k ? 'selected' : ''}>${ACCESS[k]}</option>`).join('')}</select></td>
          <td>${p.role === 'admin' ? '<span class="badge">مدير</span>' : 'مستخدم'}</td>
          <td><div class="progress-mini"><span style="width:${total ? Math.round(done / total * 100) : 0}%"></span></div>${done} / ${total}</td>
          <td>${qs.total ? `${qs.correct} / ${qs.total}` : '—'}</td>
          <td>${subjectFocus(p.id).map((f) => `${esc(f.label)} (${f.count})`).join('، ') || '—'}</td>
          <td>${fmtDate(pr.updated_at)}</td>
          <td class="actions"><button class="secondary small" data-act="details" data-id="${esc(p.id)}" type="button">التفاصيل</button>${isMe || p.role === 'admin' ? '' : `<button class="secondary small danger" data-act="delete-user" data-id="${esc(p.id)}" type="button">حذف</button>`}</td>
        </tr>`;
      }).join('');
    $('#table-users').innerHTML = head(['البريد الإلكتروني', 'معلومات الطالب', 'تاريخ التسجيل', 'الحالة', 'الدور', 'الدروس المنجزة', 'نتائج الاختبارات', 'المواد المفضلة', 'آخر تحديث', '']) +
      `<tbody>${rows || emptyRow(10)}</tbody>`;
  }

  function renderSubjects() {
    const q = $('#search-subjects').value.trim().toLowerCase();
    const list = state.subjects.filter((s) => !q || `${s.key} ${s.label}`.toLowerCase().includes(q));
    const rows = list.map((s) => `<tr>
      <td dir="ltr">${esc(s.key)}</td>
      <td>${esc(s.icon)} ${esc(s.label)}</td>
      <td>${esc(SEMESTER_LABEL[s.semester] || '—')}</td>
      <td>${s.sort_order} <span class="move">${arrows('move-subject', s.key)}</span></td>
      <td>${s.published ? 'منشورة' : 'مخفية'}</td>
      <td class="actions">
        <button class="secondary small" data-act="edit-subject" data-id="${esc(s.key)}" type="button">تعديل</button>
        <button class="danger small" data-act="del-subject" data-id="${esc(s.key)}" type="button">حذف</button>
      </td></tr>`).join('');
    $('#table-subjects').innerHTML = head(['المعرّف', 'المادة', 'الفصل', 'الترتيب', 'الحالة', '']) + `<tbody>${rows || emptyRow(6)}</tbody>`;
  }

  function renderLessons() {
    const sel = $('#filter-lessons');
    const current = sel.value;
    sel.innerHTML = '<option value="">كل المواد</option>' + state.subjects.map((s) => `<option value="${esc(s.key)}">${esc(s.label)}</option>`).join('');
    sel.value = current;
    const q = $('#search-lessons').value.trim().toLowerCase();
    const list = state.lessons.filter((l) => (!sel.value || l.subject_key === sel.value) && (!q || l.title.toLowerCase().includes(q)));
    const rows = list.map((l) => `<tr>
      <td>${esc(l.icon)} ${esc(l.title)}</td>
      <td>${esc(subjectLabel(l.subject_key))}</td>
      <td dir="ltr">${esc(l.id)}</td>
      <td>${l.sort_order} <span class="move">${arrows('move-lesson', l.id)}</span></td>
      <td>${l.published ? 'منشور' : 'مسودة'}</td>
      <td class="actions">
        <button class="secondary small" data-act="edit-lesson" data-id="${esc(l.id)}" type="button">تعديل</button>
        <button class="danger small" data-act="del-lesson" data-id="${esc(l.id)}" type="button">حذف</button>
      </td></tr>`).join('');
    $('#table-lessons').innerHTML = head(['الدرس', 'المادة', 'المعرّف', 'الترتيب', 'الحالة', '']) + `<tbody>${rows || emptyRow(6)}</tbody>`;
  }

  function renderQuiz() {
    const sel = $('#filter-quiz');
    const current = sel.value;
    sel.innerHTML = '<option value="">كل المواد</option>' + state.subjects.map((s) => `<option value="${esc(s.key)}">${esc(s.label)}</option>`).join('');
    sel.value = current;
    const q = $('#search-quiz').value.trim().toLowerCase();
    const answers = {};
    state.results.forEach((r) => { answers[r.quiz_id] = (answers[r.quiz_id] || 0) + 1; });
    const list = state.quiz.filter((x) => (!sel.value || x.subject_key === sel.value) && (!q || x.question.toLowerCase().includes(q)));
    const rows = list.map((x) => {
      const where = x.lesson_id ? lessonTitle(x.lesson_id) : (x.subject_key ? subjectLabel(x.subject_key) : 'عام');
      return `<tr>
        <td>${esc(x.question)}</td>
        <td>${esc(where)}</td>
        <td>${x.options.length}</td>
        <td>${LETTERS[x.correct] || '—'}</td>
        <td>${answers[x.id] || 0}</td>
        <td>${x.published ? 'منشور' : 'مخفي'}</td>
        <td class="actions">
          <button class="secondary small" data-act="edit-quiz" data-id="${x.id}" type="button">تعديل</button>
          <button class="danger small" data-act="del-quiz" data-id="${x.id}" type="button">حذف</button>
        </td></tr>`;
    }).join('');
    $('#table-quiz').innerHTML = head(['السؤال', 'المادة / الدرس', 'عدد الخيارات', 'الإجابة الصحيحة', 'الإجابات', 'الحالة', '']) + `<tbody>${rows || emptyRow(7)}</tbody>`;
  }

  function renderExams() {
    const rows = state.exams.map((x) => {
      const count = state.examQuestions.filter((q) => q.exam_id === x.id).length;
      return `<tr>
        <td>${esc(x.title)}</td>
        <td>${esc(subjectLabel(x.subject_key) || '—')}</td>
        <td>${x.duration_minutes} دقيقة</td>
        <td>${count}</td>
        <td>${x.published ? 'منشور' : 'مخفي'}</td>
        <td class="actions">
          <button class="secondary small" data-act="select-exam" data-id="${x.id}" type="button">الأسئلة</button>
          <button class="secondary small" data-act="edit-exam" data-id="${x.id}" type="button">تعديل</button>
          <button class="danger small" data-act="del-exam" data-id="${x.id}" type="button">حذف</button>
        </td></tr>`;
    }).join('');
    $('#table-exams').innerHTML = head(['الامتحان', 'المادة', 'المدة', 'عدد الأسئلة', 'الحالة', '']) + `<tbody>${rows || emptyRow(6)}</tbody>`;
    renderExamQuestions();
  }

  function renderExamQuestions() {
    const exam = state.exams.find((x) => x.id === state.selectedExam);
    $('#exam-questions-title').textContent = exam ? 'أسئلة: ' + exam.title : 'اختر امتحاناً لعرض أسئلته';
    $('#new-exam-q').disabled = !exam;
    const list = exam ? state.examQuestions.filter((q) => q.exam_id === exam.id) : [];
    const rows = list.map((q, i) => {
      const k = state.examKeys[q.id];
      return `<tr>
        <td>${i + 1}</td>
        <td>${esc(q.question)}</td>
        <td>${q.options.length}</td>
        <td>${k ? (LETTERS[k.correct] || '—') : 'بلا مفتاح ⚠️'}</td>
        <td class="actions">
          <button class="secondary small" data-act="edit-exam-q" data-id="${q.id}" type="button">تعديل</button>
          <button class="danger small" data-act="del-exam-q" data-id="${q.id}" type="button">حذف</button>
        </td></tr>`;
    }).join('');
    $('#table-exam-questions').innerHTML = head(['#', 'السؤال', 'الخيارات', 'الصحيحة', '']) + `<tbody>${rows || emptyRow(5, 'لا توجد أسئلة في هذا الامتحان.')}</tbody>`;
  }

  const examFields = () => [
    { name: 'title', label: 'عنوان الامتحان', required: true },
    { name: 'subject_key', label: 'المادة', type: 'select', options: [{ value: '', label: '— بدون مادة —' }, ...state.subjects.map((s) => ({ value: s.key, label: s.label }))] },
    { name: 'description', label: 'وصف مختصر', type: 'textarea', rows: 2 },
    { name: 'duration_minutes', label: 'المدة بالدقائق (من 5 إلى 300)', type: 'number', required: true },
    { name: 'sort_order', label: 'الترتيب', type: 'number' },
    { name: 'published', label: 'منشور للطلبة', type: 'checkbox' }
  ];

  const examQFields = () => [
    { name: 'question', label: 'نص السؤال', type: 'textarea', rows: 3, required: true },
    { name: 'options', label: 'الخيارات (سطر لكل خيار، من 2 إلى 4)', type: 'textarea', rows: 4, required: true },
    { name: 'correct', label: 'الإجابة الصحيحة', type: 'select', options: [{ value: 0, label: 'الخيار 1' }, { value: 1, label: 'الخيار 2' }, { value: 2, label: 'الخيار 3' }, { value: 3, label: 'الخيار 4' }] },
    { name: 'explanation', label: 'شرح الإجابة (يظهر للطالب بعد التسليم)', type: 'textarea', rows: 2 },
    { name: 'sort_order', label: 'الترتيب', type: 'number' }
  ];

  async function saveExam(data, existing) {
    const duration = Number(data.duration_minutes);
    if (!Number.isInteger(duration) || duration < 5 || duration > 300) throw new Error('المدة يجب أن تكون بين 5 و300 دقيقة.');
    const title = String(data.title || '').trim();
    if (!title) throw new Error('أدخل عنوان الامتحان.');
    const row = {
      title, subject_key: data.subject_key || '', description: String(data.description || '').trim(),
      duration_minutes: duration, published: !!data.published, sort_order: Number(data.sort_order) || 0
    };
    const res = existing
      ? await sb.from('exams').update(row).eq('id', existing.id)
      : await sb.from('exams').insert(row);
    if (res.error) throw res.error;
  }

  async function saveExamQuestion(data, existing) {
    const question = String(data.question || '').trim();
    if (!question) throw new Error('أدخل نص السؤال.');
    const options = String(data.options || '').split('\n').map((x) => x.trim()).filter(Boolean);
    if (options.length < 2 || options.length > 4) throw new Error('أدخل من خيارين إلى أربعة خيارات.');
    const correct = Number(data.correct);
    if (!Number.isInteger(correct) || correct < 0 || correct >= options.length) throw new Error('الإجابة الصحيحة يجب أن تشير إلى أحد الخيارات.');
    const row = { exam_id: state.selectedExam, question, options, sort_order: Number(data.sort_order) || 0 };
    let qid = existing ? existing.id : null;
    if (existing) {
      const r = await sb.from('exam_questions').update(row).eq('id', existing.id);
      if (r.error) throw r.error;
    } else {
      const r = await sb.from('exam_questions').insert(row).select('id').single();
      if (r.error) throw r.error;
      qid = r.data.id;
    }
    const k = await sb.from('exam_answer_keys').upsert({ exam_question_id: qid, correct, explanation: String(data.explanation || '') });
    if (k.error) throw k.error;
  }

  function renderFiles() {
    const rows = state.docs.map((d) => {
      const status = !state.filesOk ? '—' : (state.files.has(d.storage_path) ? 'مرفوع ✓' : 'لم يُرفع بعد');
      const linked = d.lesson_id ? lessonTitle(d.lesson_id) : '—';
      return `<tr>
        <td>${esc(d.title)}</td>
        <td>${esc(GROUP[d.group_key] || d.group_key)}</td>
        <td>${esc(linked)}</td>
        <td dir="ltr">${esc(d.storage_path)}</td>
        <td>${status}</td>
        <td>${d.published ? 'منشور' : 'مخفي'}</td>
        <td class="actions">
          <button class="secondary small" data-act="open-doc" data-id="${d.id}" type="button">فتح</button>
          <button class="secondary small" data-act="download-doc" data-id="${d.id}" type="button">تحميل</button>
          <button class="secondary small" data-act="edit-doc" data-id="${d.id}" type="button">تعديل / استبدال</button>
          <button class="danger small" data-act="del-doc" data-id="${d.id}" type="button">حذف</button>
        </td></tr>`;
    }).join('');
    $('#table-files').innerHTML = head(['العنوان', 'القسم', 'الدرس المرتبط', 'المسار في Storage', 'الملف', 'الحالة', '']) + `<tbody>${rows || emptyRow(7)}</tbody>`;
  }

  // ---- Generic form dialog -------------------------------------------------

  function openForm({ title, fields = [], values = {}, html = '', readOnly = false, onSave }) {
    editor.classList.remove('wide');
    $('#editor-title').textContent = title;
    const form = $('#editor-form');
    const body = fields.map((f) => {
      const v = values[f.name];
      const attrs = `name="${f.name}" ${f.required ? 'required' : ''} ${f.readonly ? 'readonly' : ''} ${f.dir ? `dir="${f.dir}"` : ''}`;
      if (f.type === 'checkbox') return `<label class="check"><input type="checkbox" name="${f.name}" ${v ? 'checked' : ''}> ${esc(f.label)}</label>`;
      let input;
      if (f.type === 'textarea') input = `<textarea ${attrs} rows="${f.rows || 3}">${esc(v == null ? '' : v)}</textarea>`;
      else if (f.type === 'select') input = `<select ${attrs}>${f.options.map((o) => `<option value="${esc(o.value)}" ${String(v == null ? '' : v) === String(o.value) ? 'selected' : ''}>${esc(o.label)}</option>`).join('')}</select>`;
      else if (f.type === 'file') input = `<input type="file" name="${f.name}" accept="application/pdf" ${f.required ? 'required' : ''}>`;
      else input = `<input type="${f.type || 'text'}" ${attrs} value="${esc(v == null ? '' : v)}">`;
      return `<label class="field">${esc(f.label)}${input}${f.hint ? `<small>${esc(f.hint)}</small>` : ''}</label>`;
    }).join('');

    form.innerHTML = html + body +
      `<p class="form-error" id="form-error"></p>
       <div class="dialog-actions">${readOnly ? '' : '<button class="primary" type="submit">حفظ</button>'}<button class="secondary" type="button" id="form-cancel">${readOnly ? 'إغلاق' : 'إلغاء'}</button></div>`;

    $('#form-cancel').onclick = () => editor.close();
    form.onsubmit = async (event) => {
      event.preventDefault();
      if (readOnly) return;
      const btn = form.querySelector('[type=submit]');
      const errEl = $('#form-error');
      btn.disabled = true;
      errEl.textContent = '';
      try {
        const data = {};
        fields.forEach((f) => {
          const el = form.elements[f.name];
          if (f.type === 'checkbox') data[f.name] = el.checked;
          else if (f.type === 'file') data[f.name] = el.files[0] || null;
          else if (f.type === 'number') data[f.name] = el.value === '' ? null : Number(el.value);
          else if (f.type === 'select') data[f.name] = el.value || null;
          else data[f.name] = el.value.trim();
        });
        await onSave(data);
        editor.close();
        await refresh();
        toast('تم الحفظ ✓');
      } catch (err) {
        errEl.textContent = friendly(err);
      } finally {
        btn.disabled = false;
      }
    };
    editor.showModal();
  }

  // ---- Users ---------------------------------------------------------------

  function showDetails(uid) {
    const p = state.profiles.find((x) => x.id === uid);
    const pr = state.progress[uid] || { done: [], saved: [] };
    const list = (ids) => ids.map((x) => `<li>${esc(lessonTitle(x))}</li>`).join('') || '<li>لا شيء بعد</li>';

    // Quiz sessions: one per quiz run (or lesson self-test session)
    const sessions = new Map();
    state.results.filter((r) => r.user_id === uid).forEach((r) => {
      const s = sessions.get(r.session_id) || { date: r.answered_at, total: 0, correct: 0 };
      s.total++;
      if (r.is_correct) s.correct++;
      if (r.answered_at < s.date) s.date = r.answered_at;
      sessions.set(r.session_id, s);
    });
    const sessionRows = [...sessions.values()].sort((a, b) => String(b.date).localeCompare(String(a.date))).slice(0, 30)
      .map((s) => `<tr><td>${fmtDate(s.date)}</td><td>${s.total}</td><td>${s.correct}</td><td>${Math.round(s.correct / s.total * 100)}%</td></tr>`).join('');
    const recent = state.results.filter((r) => r.user_id === uid).slice(0, 30).map((r) => {
      const item = state.quiz.find((x) => x.id === r.quiz_id);
      return `<tr><td>${esc(item ? item.question : '(سؤال محذوف)')}</td><td>${r.is_correct ? '✓' : '✗'}</td></tr>`;
    }).join('');

    openForm({
      title: 'تفاصيل: ' + (p ? p.email : ''),
      readOnly: true,
      html: `<h4>المواد التي يركز عليها</h4><ul>${subjectFocus(uid).map((f) => `<li>${esc(f.label)}: ${f.count} محور</li>`).join('') || '<li>لا شيء بعد</li>'}</ul>
        <h4>المحاور المنجزة (${pr.done.length})</h4><ul>${list(pr.done)}</ul>
        <h4>المحاور المحفوظة (${pr.saved.length})</h4><ul>${list(pr.saved)}</ul>
        <h4>نتائج الاختبارات</h4>
        ${sessions.size ? `<div class="admin-table-wrap"><table class="admin-table"><thead><tr><th>التاريخ</th><th>عدد الأسئلة</th><th>الصحيحة</th><th>النسبة</th></tr></thead><tbody>${sessionRows}</tbody></table></div>
          <h4>آخر الإجابات</h4><div class="admin-table-wrap"><table class="admin-table"><thead><tr><th>السؤال</th><th>النتيجة</th></tr></thead><tbody>${recent}</tbody></table></div>`
          : '<p>لا توجد نتائج اختبارات بعد.</p>'}`
    });
  }

  // Permanent deletion goes through the server (Edge Function delete-user), never from the browser.
  async function deleteUser(uid) {
    const p = state.profiles.find((x) => x.id === uid);
    if (!p) return;
    if (state.me && p.id === state.me.id) return toast('لا يمكنك حذف حسابك.', true);
    if (p.role === 'admin') return toast('لا يمكن حذف حساب مدير من هذه اللوحة.', true);
    const typed = prompt(`حذف نهائي للحساب ${p.email} مع تقدمه ونتائج اختباراته.\nاكتب البريد الإلكتروني للتأكيد:`);
    if (typed === null) return;
    if (typed.trim().toLowerCase() !== (p.email || '').toLowerCase()) return toast('البريد المكتوب لا يطابق الحساب. لم يُحذف شيء.', true);
    const { data, error } = await sb.functions.invoke('Delete-user', { body: { user_id: uid } });
    if (error || (data && data.error)) throw new Error((data && data.error) || error.message || 'تعذر الحذف');
    await refresh();
    toast('تم حذف الحساب نهائياً.');
  }

  async function setAccess(uid, access) {
    const { error } = await sb.from('profiles').update({ access }).eq('id', uid);
    if (error) throw error;
    await refresh();
    toast('تم تحديث حالة الحساب ✓');
  }

  // ---- Ordering ------------------------------------------------------------

  // Moves one item up or down among its siblings and renumbers them 10, 20, 30…
  async function moveItem(table, keyCol, items, id, dir) {
    const sorted = [...items].sort((a, b) => (a.sort_order - b.sort_order) || String(a[keyCol]).localeCompare(String(b[keyCol])));
    const i = sorted.findIndex((x) => x[keyCol] === id);
    const j = i + dir;
    if (i < 0 || j < 0 || j >= sorted.length) return;
    [sorted[i], sorted[j]] = [sorted[j], sorted[i]];
    for (let k = 0; k < sorted.length; k++) {
      const order = (k + 1) * 10;
      if (sorted[k].sort_order !== order) {
        const { error } = await sb.from(table).update({ sort_order: order }).eq(keyCol, sorted[k][keyCol]);
        if (error) throw error;
      }
    }
    await refresh();
    toast('تم تغيير الترتيب ✓');
  }

  // ---- Subjects ------------------------------------------------------------

  const subjectFields = (s) => [
    { name: 'key', label: 'المعرّف (بالإنجليزية بدون مسافات)', required: true, readonly: !!s, dir: 'ltr', hint: s ? 'لا يتغير بعد الإنشاء.' : 'مثال: civil-law' },
    { name: 'label', label: 'اسم المادة', required: true },
    { name: 'icon', label: 'الأيقونة (emoji)' },
    { name: 'semester', label: 'الفصل الدراسي', type: 'select', options: [{ value: '', label: '— بدون فصل —' }, ...SEMESTERS] },
    { name: 'description', label: 'وصف المادة', type: 'textarea', rows: 3 },
    { name: 'sort_order', label: 'الترتيب', type: 'number' },
    { name: 'published', label: 'منشورة للمستخدمين', type: 'checkbox' }
  ];

  async function saveSubject(data, existing) {
    if (!existing) {
      if (!/^[a-z0-9-]+$/i.test(data.key)) throw new Error('المعرّف يجب أن يحتوي على حروف إنجليزية وأرقام و - فقط.');
      if (RESERVED.includes(data.key)) throw new Error('هذا المعرّف محجوز للواجهة.');
    }
    const row = {
      label: data.label,
      icon: data.icon || '📖',
      semester: data.semester || null,
      description: data.description || '',
      sort_order: data.sort_order ?? 0,
      published: data.published
    };
    const res = existing
      ? await sb.from('subjects').update(row).eq('key', existing.key)
      : await sb.from('subjects').insert({ key: data.key, ...row });
    if (res.error) throw res.error;
  }

  // ---- Lessons (rich editor) -----------------------------------------------


  function rteSaveRange() {
    const sel = window.getSelection();
    if (sel && sel.rangeCount && rte.area && rte.area.contains(sel.anchorNode)) rte.range = sel.getRangeAt(0).cloneRange();
  }

  function rteRestore() {
    rte.area.focus();
    if (rte.range) {
      const sel = window.getSelection();
      sel.removeAllRanges();
      sel.addRange(rte.range);
    }
  }

  function rteExec(cmd, value) {
    rteRestore();
    document.execCommand(cmd, false, value == null ? null : value);
    rteSaveRange();
  }

  function rteInsert(html) {
    rteRestore();
    document.execCommand('insertHTML', false, html);
    rteSaveRange();
  }

  // Shows content in the editor: stored images get a signed link for display only.
  async function rteLoad(html) {
    if (!window.DPRich) return;
    rte.area.innerHTML = window.DPRich.sanitize(html);
    const paths = window.DPRich.imagePaths(rte.area.innerHTML);
    if (paths.length) {
      const { data } = await sb.storage.from(IMG_BUCKET).createSignedUrls(paths, 3600);
      const map = {};
      (data || []).forEach((r) => { if (r.signedUrl) map[r.path] = r.signedUrl; });
      window.DPRich.resolveImages(rte.area, map);
    }
  }

  function rteBodyHtml() {
    if (rte.source && !rte.source.classList.contains('hidden')) return window.DPRich.sanitize(rte.source.value);
    return window.DPRich.sanitize(rte.area.innerHTML);
  }

  function rteHasContent(html) {
    const t = document.createElement('template');
    t.innerHTML = html;
    return (t.content.textContent || '').trim().length > 0 || /<img/i.test(html);
  }

  function rteToolbarHtml() {
    return `<div class="rte-toolbar" role="toolbar" aria-label="أدوات التنسيق">
      <button type="button" data-rte="formatBlock" data-val="H2">عنوان</button>
      <button type="button" data-rte="formatBlock" data-val="H3">عنوان فرعي</button>
      <button type="button" data-rte="formatBlock" data-val="P">فقرة</button>
      <button type="button" data-rte="bold"><b>غامق</b></button>
      <button type="button" data-rte="italic"><i>مائل</i></button>
      <button type="button" data-rte="underline"><u>تسطير</u></button>
      <button type="button" data-rte="insertUnorderedList">• قائمة</button>
      <button type="button" data-rte="insertOrderedList">1. مرقّمة</button>
      <button type="button" data-rte="formatBlock" data-val="BLOCKQUOTE">اقتباس</button>
      <button type="button" data-rte="link">رابط</button>
      <button type="button" data-rte="table">جدول</button>
      <button type="button" data-rte="image">صورة</button>
      <button type="button" data-rte="removeFormat">إزالة التنسيق</button>
      <button type="button" data-rte="source">عرض HTML</button>
    </div>`;
  }

  async function openLessonEditor(existing) {
    const isNew = !existing;
    const subjectOptions = state.subjects.map((s) => `<option value="${esc(s.key)}" ${existing && existing.subject_key === s.key ? 'selected' : ''}>${esc(s.label)}</option>`).join('');
    const defaultSubject = $('#filter-lessons').value || (state.subjects[0] || {}).key || '';
    const val = (k, d = '') => (existing && existing[k] != null ? existing[k] : d);

    editor.classList.add('wide');
    $('#editor-title').textContent = isNew ? 'درس جديد' : 'تعديل الدرس';
    const form = $('#editor-form');
    form.innerHTML = `
      <label class="field">معرّف الدرس<input name="id" dir="ltr" ${isNew ? 'required' : 'readonly'} value="${esc(val('id'))}"><small>${isNew ? 'مثال: c7 أو p7 (لا يتغير بعد الإنشاء)' : 'لا يتغير بعد الإنشاء.'}</small></label>
      <label class="field">المادة<select name="subject_key" required>${subjectOptions || '<option value="">أضف مادة أولاً</option>'}</select></label>
      <label class="field">عنوان الدرس<input name="title" required value="${esc(val('title'))}"></label>
      <div class="field-row">
        <label class="field">الأيقونة (emoji)<input name="icon" value="${esc(val('icon', '📖'))}"></label>
        <label class="field">الترتيب<input name="sort_order" type="number" value="${esc(val('sort_order', state.lessons.length + 1))}"></label>
      </div>
      <label class="field">وصف مختصر (يظهر في البطاقة)<textarea name="description" rows="2">${esc(val('description'))}</textarea></label>
      <label class="field">مقدمة قصيرة (تحت العنوان داخل الدرس)<textarea name="intro" rows="2">${esc(val('intro'))}</textarea></label>
      <div class="field">
        <span>محتوى الدرس</span>
        <div class="rte">
          ${rteToolbarHtml()}
          <div class="rte-area" contenteditable="true" dir="rtl" aria-label="محتوى الدرس"></div>
          <textarea class="rte-source hidden" dir="ltr" spellcheck="false" aria-label="HTML"></textarea>
        </div>
        <small>الصور تُرفع إلى مخزن خاص (حدّ 5 MB، صيغ JPG وPNG وWebP وGIF). الجداول والروابط تُضاف من الأزرار.</small>
      </div>
      <label class="check"><input type="checkbox" name="published" ${isNew ? 'checked' : (existing.published ? 'checked' : '')}> منشور للمستخدمين (إلغاؤه يحوّل الدرس إلى مسودة)</label>
      <p class="form-error" id="form-error"></p>
      <div class="dialog-actions"><button class="primary" type="submit">حفظ</button><button class="secondary" type="button" id="form-cancel">إلغاء</button></div>`;

    rte.area = form.querySelector('.rte-area');
    rte.source = form.querySelector('.rte-source');
    rte.range = null;
    rte.lessonId = existing ? existing.id : null;

    // Pre-fill: stored body, or the older structured fields converted (the old fields are not deleted).
    const initial = existing && existing.body_html ? existing.body_html : (existing && window.DPRich ? window.DPRich.legacyToHtml(existing) : '');
    await rteLoad(initial);

    form.querySelector('#form-cancel').onclick = () => editor.close();
    if (isNew && defaultSubject) form.querySelector('[name=subject_key]').value = defaultSubject;

    // Toolbar
    form.querySelector('.rte-toolbar').addEventListener('click', async (event) => {
      const btn = event.target.closest('[data-rte]');
      if (!btn) return;
      const cmd = btn.dataset.rte;
      try {
        if (cmd === 'formatBlock') rteExec('formatBlock', btn.dataset.val);
        else if (['bold', 'italic', 'underline', 'insertUnorderedList', 'insertOrderedList', 'removeFormat'].includes(cmd)) rteExec(cmd);
        else if (cmd === 'link') {
          const url = (window.prompt('أدخل الرابط (يبدأ بـ https:// أو mailto:)', 'https://') || '').trim();
          if (!url) return;
          if (!/^(https?:\/\/|mailto:)/i.test(url)) throw new Error('الرابط يجب أن يبدأ بـ https:// أو mailto:');
          rteExec('createLink', url);
        } else if (cmd === 'table') {
          const cols = Number(window.prompt('عدد الأعمدة (1 إلى 8)', '3'));
          const rows = Number(window.prompt('عدد الصفوف بعد الترويسة (1 إلى 15)', '2'));
          if (!Number.isInteger(cols) || cols < 1 || cols > 8 || !Number.isInteger(rows) || rows < 1 || rows > 15) throw new Error('عدد الأعمدة والصفوف غير صالح.');
          const th = `<tr>${'<th>&nbsp;</th>'.repeat(cols)}</tr>`;
          const td = `<tr>${'<td>&nbsp;</td>'.repeat(cols)}</tr>`;
          rteInsert(`<table><thead>${th}</thead><tbody>${td.repeat(rows)}</tbody></table><p><br></p>`);
        } else if (cmd === 'image') {
          rteSaveRange();
          $('#rte-file').click();
        } else if (cmd === 'source') {
          if (rte.source.classList.contains('hidden')) {
            rte.source.value = rte.area.innerHTML;
            rte.source.classList.remove('hidden');
            rte.area.classList.add('hidden');
            btn.textContent = 'عرض التحرير';
          } else {
            rte.area.classList.remove('hidden');
            rte.source.classList.add('hidden');
            btn.textContent = 'عرض HTML';
            await rteLoad(rte.source.value);
          }
        }
      } catch (err) {
        toast(friendly(err), true);
      }
    });
    form.querySelector('.rte-area').addEventListener('keyup', rteSaveRange);
    form.querySelector('.rte-area').addEventListener('mouseup', rteSaveRange);
    rte.area.addEventListener('blur', rteSaveRange);

    form.onsubmit = async (event) => {
      event.preventDefault();
      const btn = form.querySelector('[type=submit]');
      const errEl = form.querySelector('#form-error');
      btn.disabled = true;
      errEl.textContent = '';
      try {
        const fd = new FormData(form);
        const data = {
          id: String(fd.get('id') || '').trim(),
          subject_key: String(fd.get('subject_key') || ''),
          title: String(fd.get('title') || '').trim(),
          icon: String(fd.get('icon') || '').trim(),
          sort_order: fd.get('sort_order') === '' ? 0 : Number(fd.get('sort_order')),
          description: String(fd.get('description') || '').trim(),
          intro: String(fd.get('intro') || '').trim(),
          published: fd.get('published') === 'on'
        };
        const body = rteBodyHtml();
        if (!rteHasContent(body)) throw new Error('اكتب محتوى الدرس قبل الحفظ.');
        await saveLesson(data, existing, body);
        editor.close();
        await refresh();
        toast('تم الحفظ ✓');
      } catch (err) {
        errEl.textContent = friendly(err);
      } finally {
        btn.disabled = false;
      }
    };
    editor.showModal();
  }

  async function saveLesson(data, existing, body) {
    if (!data.title) throw new Error('أدخل عنوان الدرس.');
    if (!data.subject_key) throw new Error('اختر المادة.');
    if (!existing && !/^[a-z0-9-]+$/i.test(data.id)) throw new Error('معرّف الدرس يجب أن يحتوي على حروف إنجليزية وأرقام و - فقط.');
    const row = {
      subject_key: data.subject_key,
      icon: data.icon || '📖',
      title: data.title,
      description: data.description,
      intro: data.intro,
      body_html: body,
      sort_order: data.sort_order ?? 0,
      published: data.published,
      updated_at: new Date().toISOString()
    };
    // New lessons start with empty structured fields; existing ones keep theirs untouched.
    const res = existing
      ? await sb.from('lessons').update(row).eq('id', existing.id)
      : await sb.from('lessons').insert({ id: data.id, sections: [], problem: '', questions: [], takeaway: '', ...row });
    if (res.error) throw res.error;
  }

  // ---- Quiz ----------------------------------------------------------------

  const quizFields = () => [
    { name: 'question', label: 'نص السؤال', type: 'textarea', rows: 2, required: true },
    { name: 'options', label: 'الخيارات (خيار في كل سطر، من 2 إلى 4)', type: 'textarea', rows: 4, required: true },
    { name: 'correct', label: 'رقم الإجابة الصحيحة (0 = الخيار الأول)', type: 'number', required: true },
    { name: 'explanation', label: 'التوضيح بعد الإجابة', type: 'textarea', rows: 2 },
    { name: 'lesson_id', label: 'الدرس المرتبط (اختياري)', type: 'select', options: [{ value: '', label: '— بدون درس —' }, ...state.lessons.map((l) => ({ value: l.id, label: `${l.title} (${subjectLabel(l.subject_key)})` }))] },
    { name: 'subject_key', label: 'المادة (إذا لم يُختر درس)', type: 'select', options: [{ value: '', label: '— عام —' }, ...state.subjects.map((s) => ({ value: s.key, label: s.label }))] },
    { name: 'sort_order', label: 'الترتيب', type: 'number' },
    { name: 'published', label: 'منشور', type: 'checkbox' }
  ];

  async function saveQuiz(data, existing) {
    const options = (data.options || '').split('\n').map((x) => x.trim()).filter(Boolean);
    if (options.length < 2 || options.length > 4) throw new Error('أدخل من خيارين إلى أربعة خيارات.');
    if (!Number.isInteger(data.correct) || data.correct < 0 || data.correct >= options.length) {
      throw new Error('رقم الإجابة الصحيحة يجب أن يشير إلى أحد الخيارات.');
    }
    const lesson = data.lesson_id ? state.lessons.find((l) => l.id === data.lesson_id) : null;
    const row = {
      question: data.question,
      options,
      correct: data.correct,
      explanation: data.explanation || '',
      lesson_id: data.lesson_id || null,
      subject_key: lesson ? lesson.subject_key : (data.subject_key || null),
      sort_order: data.sort_order ?? 0,
      published: data.published
    };
    const res = existing
      ? await sb.from('quiz_questions').update(row).eq('id', existing.id)
      : await sb.from('quiz_questions').insert(row);
    if (res.error) throw res.error;
  }

  // ---- Documents (PDF in the private bucket) -------------------------------

  const DOC_TYPE_OPTIONS = [
    { value: 'constitution', label: 'دستور' }, { value: 'organique', label: 'قانون تنظيمي' }, { value: 'loi', label: 'قانون' },
    { value: 'decret', label: 'مرسوم أو قرار' }, { value: 'texte', label: 'نص تنظيمي' }, { value: 'jurisprudence', label: 'اجتهاد قضائي' },
    { value: 'decision', label: 'حكم أو قرار قضائي' }, { value: 'convention', label: 'اتفاقية دولية' }, { value: 'reference', label: 'مرجع أو كتاب' },
    { value: 'article', label: 'مقال أو دراسة' }, { value: 'autre', label: 'أخرى' }
  ];
  const docFields = (d) => [
    { name: 'title', label: 'عنوان الملف', required: true },
    { name: 'description', label: 'وصف', type: 'textarea', rows: 2 },
    { name: 'doc_type', label: 'نوع النص', type: 'select', options: DOC_TYPE_OPTIONS },
    { name: 'category', label: 'المجال القانوني (مثال: القانون الدستوري)' },
    { name: 'reference_number', label: 'رقم النص (مثال: 03.01)' },
    { name: 'issued_on', label: 'تاريخ الإصدار (YYYY-MM-DD، اختياري)' },
    { name: 'updated_on', label: 'تاريخ آخر تحيين (YYYY-MM-DD، اختياري)' },
    { name: 'source_url', label: 'رابط المصدر الرسمي (اختياري)' },
    { name: 'allow_download', label: 'السماح للطالب بتحميل الملف', type: 'checkbox' },
    { name: 'group_key', label: 'القسم (يُعرض في الواجهة)', type: 'select', options: [{ value: 'legal', label: 'النصوص القانونية' }, { value: 'guide', label: 'دليل تبسيط المساطر' }, { value: 'lesson', label: 'مرتبط بدرس (اختر الدرس أدناه)' }] },
    { name: 'lesson_id', label: 'الدرس المرتبط (يظهر داخل الدرس)', type: 'select', options: [{ value: '', label: '— بدون درس —' }, ...state.lessons.map((l) => ({ value: l.id, label: `${l.title} (${subjectLabel(l.subject_key)})` }))] },
    { name: 'sort_order', label: 'الترتيب', type: 'number' },
    { name: 'published', label: 'منشور للمستخدمين المفعّلين', type: 'checkbox' },
    { name: 'file', label: d ? 'استبدال الملف (اختياري)' : 'ملف PDF', type: 'file', required: !d }
  ];

  async function saveDoc(data, existing) {
    const lessonId = data.lesson_id || null;
    if (data.group_key === 'lesson' && !lessonId) throw new Error('اختر الدرس المرتبط بالملف.');
    const groupKey = lessonId ? 'lesson' : data.group_key;

    const path = existing ? existing.storage_path : `${uuid()}.pdf`;
    if (data.file) {
      if (data.file.type !== 'application/pdf' && !/\.pdf$/i.test(data.file.name)) throw new Error('الملف يجب أن يكون بصيغة PDF.');
      const up = await sb.storage.from(BUCKET).upload(path, data.file, { upsert: true, contentType: 'application/pdf' });
      if (up.error) throw up.error;
    } else if (!existing) {
      throw new Error('اختر ملف PDF.');
    }
    const isoDate = (v) => {
      const t = String(v || '').trim();
      if (!t) return null;
      if (!/^\d{4}-\d{2}-\d{2}$/.test(t)) throw new Error('التاريخ يجب أن يكون بالصيغة YYYY-MM-DD.');
      return t;
    };
    const row = {
      title: data.title, description: data.description || '', group_key: groupKey, lesson_id: lessonId, sort_order: data.sort_order ?? 0, published: data.published, storage_path: path,
      doc_type: data.doc_type || 'autre', category: String(data.category || '').trim(), reference_number: String(data.reference_number || '').trim(),
      issued_on: isoDate(data.issued_on), updated_on: isoDate(data.updated_on), source_url: String(data.source_url || '').trim(),
      allow_download: data.allow_download !== false
    };
    const res = existing
      ? await sb.from('documents').update(row).eq('id', existing.id)
      : await sb.from('documents').insert(row);
    if (res.error) throw res.error;
    // ملف جديد لنص موجود: نحذف فهرسه القديم حتى يعاد بناؤه من الملف الجديد
    if (existing && data.file) {
      const cleared = await sb.from('legal_chunks').delete().eq('document_id', existing.id);
      if (cleared.error) throw cleared.error;
    }
  }

  // Images for the lesson editor
  async function uploadLessonImage(file) {
    if (!IMG_TYPES[file.type]) throw new Error('صيغة الصورة غير مدعومة (JPG أو PNG أو WebP أو GIF).');
    if (file.size > IMG_MAX) throw new Error('حجم الصورة يتجاوز 5 MB.');
    const path = `uploads/${uuid()}.${IMG_TYPES[file.type]}`;
    const up = await sb.storage.from(IMG_BUCKET).upload(path, file, { contentType: file.type, upsert: false });
    if (up.error) throw up.error;
    const { data, error } = await sb.storage.from(IMG_BUCKET).createSignedUrl(path, 3600);
    if (error || !data) throw error || new Error('تعذر عرض الصورة بعد رفعها.');
    rteInsert(`<img data-path="${esc(path)}" src="${esc(data.signedUrl)}" alt="">`);
  }

  // ---- Actions (event delegation) ------------------------------------------

  document.addEventListener('click', async (event) => {
    const btn = event.target.closest('[data-act]');
    if (!btn) return;
    const act = btn.dataset.act;
    const id = btn.dataset.id;
    try {
      if (act === 'details') return showDetails(id);
      if (act === 'delete-user') return deleteUser(id);

      if (act === 'new-subject') {
        return openForm({ title: 'مادة جديدة', fields: subjectFields(null), values: { published: true, sort_order: state.subjects.length + 1 }, onSave: (d) => saveSubject(d, null) });
      }
      if (act === 'edit-subject') {
        const s = state.subjects.find((x) => x.key === id);
        return openForm({ title: 'تعديل المادة', fields: subjectFields(s), values: s, onSave: (d) => saveSubject(d, s) });
      }
      if (act === 'move-subject') {
        return await moveItem('subjects', 'key', state.subjects, id, Number(btn.dataset.dir));
      }
      if (act === 'del-subject') {
        if (!confirm('هل تريد حذف هذه المادة نهائياً؟ لا يمكن ذلك إذا كانت تحتوي على دروس.')) return;
        const r = await sb.from('subjects').delete().eq('key', id);
        if (r.error) throw r.error;
        await refresh();
        return toast('تم حذف المادة.');
      }

      if (act === 'new-lesson') return openLessonEditor(null);
      if (act === 'edit-lesson') {
        const l = state.lessons.find((x) => x.id === id);
        return openLessonEditor(l);
      }
      if (act === 'move-lesson') {
        const l = state.lessons.find((x) => x.id === id);
        const siblings = state.lessons.filter((x) => x.subject_key === l.subject_key);
        return await moveItem('lessons', 'id', siblings, id, Number(btn.dataset.dir));
      }
      if (act === 'del-lesson') {
        if (!confirm('هل تريد حذف هذا الدرس نهائياً؟ الملفات والأسئلة المرتبطة به تبقى دون ربط.')) return;
        const r = await sb.from('lessons').delete().eq('id', id);
        if (r.error) throw r.error;
        await refresh();
        return toast('تم حذف الدرس.');
      }

      if (act === 'new-exam') {
        return openForm({ title: 'امتحان جديد', fields: examFields(), values: { duration_minutes: 60, published: false, sort_order: state.exams.length + 1, subject_key: '' }, onSave: (d) => saveExam(d, null) });
      }
      if (act === 'edit-exam') {
        const x = state.exams.find((e) => e.id === id);
        return openForm({ title: 'تعديل الامتحان', fields: examFields(), values: { ...x }, onSave: (d) => saveExam(d, x) });
      }
      if (act === 'del-exam') {
        if (!confirm('هل تريد حذف هذا الامتحان نهائياً مع أسئلته ومحاولات الطلبة؟')) return;
        const r = await sb.from('exams').delete().eq('id', id);
        if (r.error) throw r.error;
        if (state.selectedExam === id) state.selectedExam = null;
        await refresh();
        return toast('تم حذف الامتحان.');
      }
      if (act === 'select-exam') {
        state.selectedExam = id;
        return renderExamQuestions();
      }
      if (act === 'new-exam-q') {
        const count = state.examQuestions.filter((x) => x.exam_id === state.selectedExam).length;
        return openForm({ title: 'سؤال جديد', fields: examQFields(), values: { correct: 0, sort_order: count + 1, explanation: '' }, onSave: (d) => saveExamQuestion(d, null) });
      }
      if (act === 'edit-exam-q') {
        const x = state.examQuestions.find((e) => String(e.id) === id);
        const k = state.examKeys[id] || { correct: 0, explanation: '' };
        return openForm({ title: 'تعديل السؤال', fields: examQFields(), values: { question: x.question, options: x.options.join('\n'), sort_order: x.sort_order, correct: k.correct, explanation: k.explanation }, onSave: (d) => saveExamQuestion(d, x) });
      }
      if (act === 'del-exam-q') {
        if (!confirm('هل تريد حذف هذا السؤال؟')) return;
        const r = await sb.from('exam_questions').delete().eq('id', id);
        if (r.error) throw r.error;
        await refresh();
        return toast('تم حذف السؤال.');
      }

      if (act === 'new-quiz') {
        return openForm({ title: 'سؤال جديد', fields: quizFields(), values: { correct: 0, published: true, sort_order: state.quiz.length + 1, lesson_id: '' }, onSave: (d) => saveQuiz(d, null) });
      }
      if (act === 'edit-quiz') {
        const q = state.quiz.find((x) => String(x.id) === id);
        return openForm({ title: 'تعديل السؤال', fields: quizFields(), values: { ...q, options: q.options.join('\n'), lesson_id: q.lesson_id || '', subject_key: q.subject_key || '' }, onSave: (d) => saveQuiz(d, q) });
      }
      if (act === 'del-quiz') {
        if (!confirm('هل تريد حذف هذا السؤال نهائياً؟ نتائجه السابقة تُحذف معه.')) return;
        const r = await sb.from('quiz_questions').delete().eq('id', id);
        if (r.error) throw r.error;
        await refresh();
        return toast('تم حذف السؤال.');
      }

      if (act === 'new-doc') {
        return openForm({ title: 'رفع ملف PDF', fields: docFields(null), values: { group_key: 'legal', published: true, sort_order: state.docs.length + 1 }, onSave: (d) => saveDoc(d, null) });
      }
      if (act === 'edit-doc') {
        const d = state.docs.find((x) => String(x.id) === id);
        return openForm({ title: 'تعديل الملف', fields: docFields(d), values: { ...d, lesson_id: d.lesson_id || '' }, onSave: (data) => saveDoc(data, d) });
      }
      if (act === 'open-doc') {
        const d = state.docs.find((x) => String(x.id) === id);
        const { data, error } = await sb.storage.from(BUCKET).createSignedUrl(d.storage_path, 300);
        if (error || !data) throw error || new Error('تعذر إنشاء الرابط.');
        return window.open(data.signedUrl, '_blank', 'noopener');
      }
      if (act === 'download-doc') {
        const d = state.docs.find((x) => String(x.id) === id);
        const { data, error } = await sb.storage.from(BUCKET).createSignedUrl(d.storage_path, 300, { download: d.title + '.pdf' });
        if (error || !data) throw error || new Error('تعذر إنشاء رابط التحميل.');
        return window.open(data.signedUrl, '_blank', 'noopener');
      }
      if (act === 'del-doc') {
        const d = state.docs.find((x) => String(x.id) === id);
        if (!confirm('هل تريد حذف هذا الملف نهائياً من التخزين؟')) return;
        const r = await sb.from('documents').delete().eq('id', id);
        if (r.error) throw r.error;
        await sb.storage.from(BUCKET).remove([d.storage_path]);
        await refresh();
        return toast('تم حذف الملف.');
      }
    } catch (err) {
      toast(friendly(err), true);
    }
  });

  // Access changes from the users table
  document.addEventListener('change', async (event) => {
    const sel = event.target.closest('[data-access]');
    if (!sel) return;
    try {
      await setAccess(sel.dataset.access, sel.value);
    } catch (err) {
      toast(friendly(err), true);
      await refresh();
    }
  });

  // Image picked in the lesson editor
  $('#rte-file').addEventListener('change', async () => {
    const file = $('#rte-file').files[0];
    $('#rte-file').value = '';
    if (!file || !rte.area) return;
    try {
      await uploadLessonImage(file);
      toast('تمت إضافة الصورة ✓');
    } catch (err) {
      toast(friendly(err), true);
    }
  });

  // ---- Forum moderation (reports, questions, answers, log) -----------------
  // الحماية الفعلية في قاعدة البيانات: المدير فقط يغيّر الحالة ويقرأ السجل.

  const forum = { reports: [], questions: [], answers: [], log: [], adminId: null };
  const FORUM_STATUS = { published: 'منشور', hidden: 'مخفي', open: 'مفتوح', resolved: 'تمت المعالجة', dismissed: 'مرفوض' };
  const FORUM_ACTION = { hide: 'إخفاء', restore: 'استعادة', delete: 'حذف', resolve: 'معالجة البلاغ', dismiss: 'رفض البلاغ' };
  const emailOf = (id) => ((state.profiles || []).find((p) => p.id === id) || {}).email || '—';
  const excerpt = (text, n) => { const t = String(text || '').trim(); return esc(t.slice(0, n)) + (t.length > n ? '…' : ''); };
  const findContent = (type, id) => (type === 'question' ? forum.questions : forum.answers).find((x) => x.id === id);
  const forumBtn = (act, label, type, id, reportId, danger) =>
    `<button type="button" data-forum-action="${act}" data-type="${type}" data-id="${id}" data-report="${reportId || ''}"${danger ? ' class="danger"' : ''}>${label}</button>`;

  async function loadForum() {
    const status = $('#forum-admin-status');
    status.textContent = 'جارٍ التحميل…';
    const { data: { session } } = await sb.auth.getSession();
    forum.adminId = session && session.user ? session.user.id : null;
    const [r, q, a, l] = await Promise.all([
      sb.from('content_reports').select('id, reporter_id, target_type, target_id, reason, status, created_at').order('created_at', { ascending: false }).limit(300),
      sb.from('academic_questions').select('id, user_id, subject_key, title, body, status, created_at').order('created_at', { ascending: false }).limit(300),
      sb.from('academic_answers').select('id, question_id, user_id, body, status, created_at').order('created_at', { ascending: false }).limit(300),
      sb.from('moderation_log').select('id, admin_id, action, target_type, target_id, created_at').order('created_at', { ascending: false }).limit(100)
    ]);
    const failed = [r, q, a, l].find((x) => x.error);
    if (failed) { status.textContent = friendly(failed.error); return; }
    forum.reports = r.data || [];
    forum.questions = q.data || [];
    forum.answers = a.data || [];
    forum.log = l.data || [];
    status.textContent = forum.reports.filter((x) => x.status === 'open').length + ' بلاغ مفتوح';
    renderForum();
  }

  function renderForum() {
    const empty = (cols, text) => `<tbody><tr><td colspan="${cols}" class="muted">${text}</td></tr></tbody>`;

    const reportRows = forum.reports.map((rep) => {
      const c = findContent(rep.target_type, rep.target_id);
      const text = c ? (rep.target_type === 'question' ? excerpt(c.title, 80) : excerpt(c.body, 80)) : '<span class="muted">محتوى محذوف</span>';
      const isOpen = rep.status === 'open';
      const acts = [
        c ? (c.status === 'hidden' ? forumBtn('restore', 'استعادة المحتوى', rep.target_type, rep.target_id) : forumBtn('hide', 'إخفاء المحتوى', rep.target_type, rep.target_id)) : '',
        isOpen ? forumBtn('resolve', 'معالجة البلاغ', rep.target_type, rep.target_id, rep.id) + forumBtn('dismiss', 'رفض البلاغ', rep.target_type, rep.target_id, rep.id) : '',
        c ? forumBtn('delete', 'حذف', rep.target_type, rep.target_id, rep.id, true) : ''
      ].filter(Boolean).join(' ');
      return `<tr>
        <td>${fmtDate(rep.created_at)}</td>
        <td>${rep.target_type === 'question' ? 'سؤال' : 'جواب'}</td>
        <td>${text}</td>
        <td>${excerpt(rep.reason, 120) || '—'}</td>
        <td>${esc(emailOf(rep.reporter_id))}</td>
        <td>${FORUM_STATUS[rep.status] || rep.status}</td>
        <td class="row-actions">${acts}</td>
      </tr>`;
    }).join('');
    $('#table-reports').innerHTML = `<thead><tr><th>التاريخ</th><th>النوع</th><th>المحتوى</th><th>السبب</th><th>المُبلِّغ</th><th>الحالة</th><th>إجراءات</th></tr></thead>` +
      (reportRows ? `<tbody>${reportRows}</tbody>` : empty(7, 'لا توجد بلاغات'));

    const qRows = forum.questions.map((q) => `<tr>
        <td>${fmtDate(q.created_at)}</td>
        <td>${esc(subjectLabel(q.subject_key) || '—')}</td>
        <td>${excerpt(q.title, 80)}</td>
        <td>${esc(emailOf(q.user_id))}</td>
        <td>${FORUM_STATUS[q.status] || q.status}</td>
        <td class="row-actions">${q.status === 'hidden' ? forumBtn('restore', 'استعادة', 'question', q.id) : forumBtn('hide', 'إخفاء', 'question', q.id)} ${forumBtn('delete', 'حذف', 'question', q.id, '', true)}</td>
      </tr>`).join('');
    $('#table-forum-questions').innerHTML = `<thead><tr><th>التاريخ</th><th>المادة</th><th>العنوان</th><th>المؤلف</th><th>الحالة</th><th>إجراءات</th></tr></thead>` +
      (qRows ? `<tbody>${qRows}</tbody>` : empty(6, 'لا توجد أسئلة'));

    const aRows = forum.answers.map((a) => {
      const parent = forum.questions.find((q) => q.id === a.question_id);
      return `<tr>
        <td>${fmtDate(a.created_at)}</td>
        <td>${parent ? excerpt(parent.title, 60) : '<span class="muted">سؤال محذوف</span>'}</td>
        <td>${excerpt(a.body, 100)}</td>
        <td>${esc(emailOf(a.user_id))}</td>
        <td>${FORUM_STATUS[a.status] || a.status}</td>
        <td class="row-actions">${a.status === 'hidden' ? forumBtn('restore', 'استعادة', 'answer', a.id) : forumBtn('hide', 'إخفاء', 'answer', a.id)} ${forumBtn('delete', 'حذف', 'answer', a.id, '', true)}</td>
      </tr>`;
    }).join('');
    $('#table-forum-answers').innerHTML = `<thead><tr><th>التاريخ</th><th>السؤال</th><th>الجواب</th><th>المؤلف</th><th>الحالة</th><th>إجراءات</th></tr></thead>` +
      (aRows ? `<tbody>${aRows}</tbody>` : empty(6, 'لا توجد أجوبة'));

    const lRows = forum.log.map((x) => `<tr>
        <td>${fmtDate(x.created_at)}</td>
        <td>${FORUM_ACTION[x.action] || esc(x.action)}</td>
        <td>${x.target_type === 'question' ? 'سؤال' : 'جواب'}</td>
        <td>${esc(String(x.target_id || '').slice(0, 8))}</td>
        <td>${esc(emailOf(x.admin_id))}</td>
      </tr>`).join('');
    $('#table-moderation-log').innerHTML = `<thead><tr><th>التاريخ</th><th>الإجراء</th><th>النوع</th><th>المعرّف</th><th>المدير</th></tr></thead>` +
      (lRows ? `<tbody>${lRows}</tbody>` : empty(5, 'السجل فارغ'));
  }

  async function forumAction(action, type, id, reportId) {
    if (!forum.adminId) { toast('تعذر التحقق من حساب المدير. أعد تسجيل الدخول.', true); return; }
    if (action === 'delete' && !window.confirm('حذف هذا المحتوى نهائياً؟ لا يمكن التراجع عن ذلك.')) return;
    const table = type === 'question' ? 'academic_questions' : 'academic_answers';
    let res;
    if (action === 'hide' || action === 'restore') {
      res = await sb.from(table).update({ status: action === 'hide' ? 'hidden' : 'published' }).eq('id', id);
    } else if (action === 'delete') {
      res = await sb.from(table).delete().eq('id', id);
    } else {
      res = await sb.from('content_reports').update({ status: action === 'resolve' ? 'resolved' : 'dismissed' }).eq('id', reportId);
    }
    if (res.error) { toast(friendly(res.error), true); return; }

    // عند حذف سؤال تُغلق البلاغات المفتوحة عنه وعن أجوبته
    if (action === 'delete') {
      const ids = [id, ...(type === 'question' ? forum.answers.filter((a) => a.question_id === id).map((a) => a.id) : [])];
      await sb.from('content_reports').update({ status: 'resolved' }).in('target_id', ids).eq('status', 'open');
    }

    const log = await sb.from('moderation_log').insert({ admin_id: forum.adminId, action, target_type: type, target_id: id, note: '' });
    if (log.error) toast('تم التنفيذ، لكن تعذر تسجيله في السجل: ' + friendly(log.error), true);
    else toast('تم: ' + FORUM_ACTION[action]);
    await loadForum();
  }

  // ---- Boot ----------------------------------------------------------------

  $$('.admin-tab').forEach((tab) => {
    tab.addEventListener('click', () => {
      $$('.admin-tab').forEach((t) => t.classList.toggle('active', t === tab));
      $$('.admin-panel').forEach((p) => p.classList.add('hidden'));
      $('#panel-' + tab.dataset.tab).classList.remove('hidden');
      if (tab.dataset.tab === 'forum') loadForum();
    });
  });
  $('#forum-refresh').addEventListener('click', loadForum);
  $('#panel-forum').addEventListener('click', (e) => {
    const b = e.target.closest('[data-forum-action]');
    if (b) forumAction(b.dataset.forumAction, b.dataset.type, b.dataset.id, b.dataset.report);
  });
  $('#search-users').addEventListener('input', renderUsers);
  $('#search-subjects').addEventListener('input', renderSubjects);
  $('#filter-lessons').addEventListener('change', renderLessons);
  $('#search-lessons').addEventListener('input', renderLessons);
  $('#filter-quiz').addEventListener('change', renderQuiz);
  $('#search-quiz').addEventListener('input', renderQuiz);
  $('#admin-logout').addEventListener('click', async () => {
    await sb.auth.signOut();
    location.href = './';
  });

  // ---- Legal assistant (trial, admin only) ----------------------------------

  const PDFJS_URL = 'https://cdn.jsdelivr.net/npm/pdfjs-dist@4/build/pdf.min.mjs';
  let pdfjsLib = null;

  async function loadPdfJs() {
    if (!pdfjsLib) {
      pdfjsLib = await import(PDFJS_URL);
      pdfjsLib.GlobalWorkerOptions.workerSrc = PDFJS_URL.replace('pdf.min.mjs', 'pdf.worker.min.mjs');
    }
    return pdfjsLib;
  }

  // Split a page's text into pieces of about 1200 characters, cutting at a space when possible.
  function chunkText(text, size = 1200) {
    const clean = text.replace(/\s+/g, ' ').trim();
    const out = [];
    let start = 0;
    while (start < clean.length) {
      let end = Math.min(start + size, clean.length);
      if (end < clean.length) {
        const space = clean.lastIndexOf(' ', end);
        if (space > start + size / 2) end = space;
      }
      out.push(clean.slice(start, end).trim());
      start = end;
    }
    return out.filter(Boolean);
  }

  // نص مشوه: خط داخل الملف لا يقبل الاستخراج، فتظهر رموز مكان الحروف.
  function isGarbled(rows) {
    const bad = rows.filter((r) => /[\x01-\x08\x0E-\x1F]|Ø’ËÖ/.test(r.content)).length;
    return bad > rows.length * 0.1;
  }

  // يفهرس فقط النصوص التي ليس لها فهرس بعد، فلا يمسح نصوصاً سبق فهرستها أو تصحيحها.
  async function indexLegalTexts() {
    const btn = $('#legal-index');
    const status = $('#legal-index-status');
    const docs = state.docs.filter((d) => d.group_key === 'legal');
    if (!docs.length) {
      status.textContent = 'لا توجد نصوص قانونية مسجلة في جدول المستندات.';
      return;
    }
    btn.disabled = true;
    try {
      const pdfjs = await loadPdfJs();
      const done = [];
      const problems = [];
      for (const [i, d] of docs.entries()) {
        status.textContent = `جارٍ فحص ${i + 1} من ${docs.length}: ${d.title}…`;
        try {
          const { count, error: countError } = await sb.from('legal_chunks')
            .select('id', { count: 'exact', head: true }).eq('document_id', d.id);
          if (countError) throw countError;
          if (count) continue;
          const { data: signed, error: signError } = await sb.storage.from(BUCKET).createSignedUrl(d.storage_path, 600);
          if (signError) throw signError;
          const pdf = await pdfjs.getDocument(signed.signedUrl).promise;
          const rows = [];
          for (let p = 1; p <= pdf.numPages; p++) {
            status.textContent = `جارٍ فهرسة ${d.title}: صفحة ${p} من ${pdf.numPages}…`;
            const page = await pdf.getPage(p);
            const content = await page.getTextContent();
            // الرمز الصفري ترفضه قاعدة البيانات
            chunkText(content.items.map((item) => item.str).join(' ').replace(/\u0000/g, '')).forEach((piece) => {
              rows.push({ document_id: d.id, page: p, content: piece });
            });
          }
          if (!rows.length) { problems.push(`${d.title} (لا نص فيه، ربما مصور)`); continue; }
          if (isGarbled(rows)) { problems.push(`${d.title} (نصه مشوه، يحتاج نسخة أخرى أو OCR)`); continue; }
          for (let k = 0; k < rows.length; k += 100) {
            const { error: insError } = await sb.from('legal_chunks').insert(rows.slice(k, k + 100));
            if (insError) {
              // لا نترك فهرساً ناقصاً، حتى يعاد المحاولة لاحقاً
              await sb.from('legal_chunks').delete().eq('document_id', d.id);
              throw insError;
            }
          }
          done.push(d.title);
        } catch (err) {
          problems.push(`${d.title} (${friendly(err)})`);
        }
      }
      status.textContent = (done.length ? `تمت فهرسة: ${done.join('، ')} ✓` : 'لا توجد نصوص جديدة تمت فهرستها.') +
        (problems.length ? ` — تعذرت فهرسة: ${problems.join('، ')}` : '');
    } catch (err) {
      status.textContent = friendly(err);
    } finally {
      btn.disabled = false;
    }
  }

  async function askAssistant(event) {
    event.preventDefault();
    const question = $('#ask-q').value.trim();
    const out = $('#ask-answer');
    if (!question) return;
    out.textContent = 'جارٍ البحث في النصوص…';
    const { data, error } = await sb.functions.invoke('legal-assistant', { body: { question } });
    if (error) {
      // نعرض سبب الخطأ الحقيقي من الدالة إن وُجد.
      let detail = '';
      try {
        const body = await error.context.json();
        detail = body.detail || body.error || '';
      } catch (e) {
        detail = '';
      }
      out.textContent = 'تعذر الحصول على إجابة' + (detail ? ': ' + detail : '. تحقق من تفعيل الخدمة وأعد المحاولة.');
      return;
    }
    const p = document.createElement('p');
    p.textContent = data.answer;
    out.replaceChildren(p);
    if (data.sources && data.sources.length) {
      const list = document.createElement('ul');
      data.sources.forEach((s) => {
        const li = document.createElement('li');
        li.textContent = `${s.title} — ص ${s.page}`;
        list.appendChild(li);
      });
      out.appendChild(list);
    }
  }

  $('#legal-index').addEventListener('click', indexLegalTexts);
  $('#ask-form').addEventListener('submit', askAssistant);

  // ---- Developer info (table site_settings, key developer_info) ----------

  const DEV_DEFAULT = 'أسامة السيمي طالب باحث مسلك القانون العام، مكناس';

  async function loadDeveloper() {
    const { data, error } = await sb.from('site_settings').select('value').eq('key', 'developer_info').maybeSingle();
    if (error) {
      toast(friendly(error), true);
      return;
    }
    $('#dev-info').value = data ? data.value : DEV_DEFAULT;
  }

  $('#dev-form').addEventListener('submit', async (event) => {
    event.preventDefault();
    const value = $('#dev-info').value.trim();
    if (!value) return toast('لا يمكن حفظ محتوى فارغ.', true);
    const { error } = await sb.from('site_settings').upsert({ key: 'developer_info', value, updated_at: new Date().toISOString() });
    if (error) return toast(friendly(error), true);
    toast('تم الحفظ ✓');
  });

  async function init() {
    const gate = $('#admin-gate');
    const { data: { session } } = await sb.auth.getSession();
    if (!session) {
      gate.innerHTML = 'سجّل الدخول أولاً من <a href="./">الصفحة الرئيسية</a>، ثم ارجع إلى هذه الصفحة.';
      return;
    }
    state.me = session.user;
    const { data: profile, error } = await sb.from('profiles').select('role').eq('id', session.user.id).maybeSingle();
    if (error || !profile || profile.role !== 'admin') {
      gate.textContent = 'هذه الصفحة مخصصة للمدير فقط.';
      return;
    }
    try {
      await loadAll();
    } catch (err) {
      gate.textContent = friendly(err);
      return;
    }
    gate.classList.add('hidden');
    $('#admin-app').classList.remove('hidden');
    renderAll();
    await loadDeveloper();
    openRequestedLesson();
  }

  // رابط «تعديل الملخص» من صفحة الدرس: admin.html?lesson=<id>
  function openRequestedLesson() {
    const id = new URLSearchParams(location.search).get('lesson');
    const lesson = id && state.lessons.find((l) => l.id === id);
    if (!lesson) return;
    history.replaceState(null, '', location.pathname);
    const tab = document.querySelector('.admin-tab[data-tab="lessons"]');
    if (tab) tab.click();
    openLessonEditor(lesson);
  }

  init();
})();
