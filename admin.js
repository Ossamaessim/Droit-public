/* لوحة التحكم. الحماية الفعلية تتم في Supabase (RLS وسياسات Storage)، وليس في هذا الملف. */
(function () {
  'use strict';

  const cfg = window.SUPABASE_CONFIG || {};
  const $ = (sel) => document.querySelector(sel);
  const $$ = (sel) => Array.from(document.querySelectorAll(sel));
  const esc = (v) => String(v == null ? '' : v).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const fmtDate = (v) => (v ? new Date(v).toLocaleDateString('ar-MA', { year: 'numeric', month: 'short', day: 'numeric' }) : '—');
  const ACCESS = { pending: 'بانتظار الموافقة', approved: 'مفعّل', blocked: 'معطّل' };
  const GROUP = { legal: 'النصوص القانونية', guide: 'دليل تبسيط المساطر' };
  const RESERVED = ['home', 'saved', 'guide', 'legal', 'developer'];
  const BUCKET = 'pdfs';

  const editor = $('#editor');
  const state = { me: null, profiles: [], progress: {}, subjects: [], lessons: [], quiz: [], docs: [], files: new Set(), filesOk: true };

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
    if (/foreign key/i.test(t)) return 'لا يمكن الحذف لأن عناصر أخرى مرتبطة به (مثلاً دروس داخل هذه المادة).';
    if (/check constraint|violates check/i.test(t)) return 'بعض القيم غير صالحة. تحقق من الحقول.';
    if (/row-level security/i.test(t)) return 'ليست لديك صلاحية لهذه العملية.';
    return t;
  }

  function uuid() {
    return (crypto.randomUUID ? crypto.randomUUID() : Date.now().toString(36) + Math.random().toString(36).slice(2));
  }

  // ---- Data ----------------------------------------------------------------

  async function loadAll() {
    const [p, pr, s, l, q, d, f] = await Promise.all([
      sb.from('profiles').select('id, email, role, access, created_at').order('created_at', { ascending: false }),
      sb.from('user_progress').select('user_id, done, saved, updated_at'),
      sb.from('subjects').select('*').order('sort_order'),
      sb.from('lessons').select('*').order('sort_order'),
      sb.from('quiz_questions').select('*').order('sort_order'),
      sb.from('documents').select('*').order('sort_order'),
      sb.storage.from(BUCKET).list('', { limit: 1000 })
    ]);
    const failed = [p, pr, s, l, q, d].find((r) => r.error);
    if (failed) throw failed.error;
    state.profiles = p.data;
    state.progress = {};
    pr.data.forEach((x) => { state.progress[x.user_id] = x; });
    state.subjects = s.data;
    state.lessons = l.data;
    state.quiz = q.data;
    state.docs = d.data;
    state.filesOk = !f.error;
    state.files = new Set(f.data ? f.data.map((x) => x.name) : []);
  }

  async function refresh() {
    await loadAll();
    renderAll();
  }

  // ---- Rendering -----------------------------------------------------------

  function renderAll() {
    renderStats();
    renderUsers();
    renderSubjects();
    renderLessons();
    renderQuiz();
    renderFiles();
  }

  function doneCount(uid) {
    const pr = state.progress[uid];
    if (!pr) return 0;
    const ids = new Set(state.lessons.map((l) => l.id));
    return pr.done.filter((x) => ids.has(x)).length;
  }

  function renderStats() {
    const total = state.lessons.length;
    const published = state.lessons.filter((l) => l.published).length;
    const active = state.profiles.filter((p) => p.access === 'approved' || p.role === 'admin');
    const pending = state.profiles.filter((p) => p.access === 'pending').length;
    const rate = active.length && total
      ? Math.round(active.reduce((sum, p) => sum + doneCount(p.id), 0) / (active.length * total) * 100)
      : 0;
    $('#admin-stats').innerHTML = [
      ['عدد المستخدمين', state.profiles.length],
      ['حسابات مفعّلة', active.length],
      ['بانتظار الموافقة', pending],
      ['الدروس المنشورة', `${published} / ${total}`],
      ['نسبة إنجاز الدروس', rate + '%']
    ].map(([label, value]) => `<div class="stat-card"><strong>${esc(value)}</strong><span>${esc(label)}</span></div>`).join('');
  }

  const emptyRow = (n, text) => `<tr><td colspan="${n}" class="empty-cell">${text || 'لا توجد عناصر.'}</td></tr>`;
  const head = (cols) => `<thead><tr>${cols.map((c) => `<th>${esc(c)}</th>`).join('')}</tr></thead>`;

  function renderUsers() {
    const q = $('#search-users').value.trim().toLowerCase();
    const total = state.lessons.length;
    const rows = state.profiles
      .filter((p) => !q || (p.email || '').toLowerCase().includes(q))
      .map((p) => {
        const pr = state.progress[p.id] || { done: [], saved: [], updated_at: null };
        const done = doneCount(p.id);
        const isMe = state.me && p.id === state.me.id;
        return `<tr>
          <td dir="ltr">${esc(p.email)}</td>
          <td>${fmtDate(p.created_at)}</td>
          <td><select data-access="${esc(p.id)}" ${isMe ? 'disabled title="لا يمكنك تعديل حسابك"' : ''}>${Object.keys(ACCESS).map((k) => `<option value="${k}" ${p.access === k ? 'selected' : ''}>${ACCESS[k]}</option>`).join('')}</select></td>
          <td>${p.role === 'admin' ? '<span class="badge">مدير</span>' : 'مستخدم'}</td>
          <td><div class="progress-mini"><span style="width:${total ? Math.round(done / total * 100) : 0}%"></span></div>${done} / ${total}</td>
          <td>${pr.saved.length}</td>
          <td>${fmtDate(pr.updated_at)}</td>
          <td class="actions"><button class="secondary small" data-act="details" data-id="${esc(p.id)}">التفاصيل</button></td>
        </tr>`;
      }).join('');
    $('#table-users').innerHTML = head(['البريد الإلكتروني', 'تاريخ التسجيل', 'الحالة', 'الدور', 'الدروس المنجزة', 'المحفوظة', 'آخر تحديث', '']) +
      `<tbody>${rows || emptyRow(8)}</tbody>`;
  }

  function renderSubjects() {
    const rows = state.subjects.map((s) => `<tr>
      <td dir="ltr">${esc(s.key)}</td>
      <td>${esc(s.icon)} ${esc(s.label)}</td>
      <td>${s.sort_order}</td>
      <td>${s.published ? 'منشورة' : 'مخفية'}</td>
      <td class="actions">
        <button class="secondary small" data-act="edit-subject" data-id="${esc(s.key)}">تعديل</button>
        <button class="danger small" data-act="del-subject" data-id="${esc(s.key)}">حذف</button>
      </td></tr>`).join('');
    $('#table-subjects').innerHTML = head(['المعرّف', 'المادة', 'الترتيب', 'الحالة', '']) + `<tbody>${rows || emptyRow(5)}</tbody>`;
  }

  function renderLessons() {
    const sel = $('#filter-lessons');
    const current = sel.value;
    sel.innerHTML = '<option value="">كل المواد</option>' + state.subjects.map((s) => `<option value="${esc(s.key)}">${esc(s.label)}</option>`).join('');
    sel.value = current;
    const subjectLabel = (key) => (state.subjects.find((s) => s.key === key) || { label: key }).label;
    const list = state.lessons.filter((l) => !sel.value || l.subject_key === sel.value);
    const rows = list.map((l) => `<tr>
      <td>${esc(l.icon)} ${esc(l.title)}</td>
      <td>${esc(subjectLabel(l.subject_key))}</td>
      <td dir="ltr">${esc(l.id)}</td>
      <td>${l.sort_order}</td>
      <td>${l.published ? 'منشور' : 'مخفي'}</td>
      <td class="actions">
        <button class="secondary small" data-act="edit-lesson" data-id="${esc(l.id)}">تعديل</button>
        <button class="danger small" data-act="del-lesson" data-id="${esc(l.id)}">حذف</button>
      </td></tr>`).join('');
    $('#table-lessons').innerHTML = head(['الدرس', 'المادة', 'المعرّف', 'الترتيب', 'الحالة', '']) + `<tbody>${rows || emptyRow(6)}</tbody>`;
  }

  function renderQuiz() {
    const rows = state.quiz.map((q) => `<tr>
      <td>${esc(q.question)}</td>
      <td>${q.options.length}</td>
      <td>${q.correct + 1}</td>
      <td>${q.published ? 'منشور' : 'مخفي'}</td>
      <td class="actions">
        <button class="secondary small" data-act="edit-quiz" data-id="${q.id}">تعديل</button>
        <button class="danger small" data-act="del-quiz" data-id="${q.id}">حذف</button>
      </td></tr>`).join('');
    $('#table-quiz').innerHTML = head(['السؤال', 'عدد الخيارات', 'الإجابة الصحيحة', 'الحالة', '']) + `<tbody>${rows || emptyRow(5)}</tbody>`;
  }

  function renderFiles() {
    const rows = state.docs.map((d) => {
      const status = !state.filesOk ? '—' : (state.files.has(d.storage_path) ? 'مرفوع ✓' : 'لم يُرفع بعد');
      return `<tr>
        <td>${esc(d.title)}</td>
        <td>${esc(GROUP[d.group_key] || d.group_key)}</td>
        <td dir="ltr">${esc(d.storage_path)}</td>
        <td>${status}</td>
        <td>${d.published ? 'منشور' : 'مخفي'}</td>
        <td class="actions">
          <button class="secondary small" data-act="open-doc" data-id="${d.id}">فتح</button>
          <button class="secondary small" data-act="edit-doc" data-id="${d.id}">تعديل / استبدال</button>
          <button class="danger small" data-act="del-doc" data-id="${d.id}">حذف</button>
        </td></tr>`;
    }).join('');
    $('#table-files').innerHTML = head(['العنوان', 'القسم', 'المسار في Storage', 'الملف', 'الحالة', '']) + `<tbody>${rows || emptyRow(6)}</tbody>`;
  }

  // ---- Generic form dialog -------------------------------------------------

  function openForm({ title, fields = [], values = {}, html = '', readOnly = false, onSave }) {
    $('#editor-title').textContent = title;
    const form = $('#editor-form');
    const body = fields.map((f) => {
      const v = values[f.name];
      const attrs = `name="${f.name}" ${f.required ? 'required' : ''} ${f.readonly ? 'readonly' : ''} ${f.dir ? `dir="${f.dir}"` : ''}`;
      if (f.type === 'checkbox') return `<label class="check"><input type="checkbox" name="${f.name}" ${v ? 'checked' : ''}> ${esc(f.label)}</label>`;
      let input;
      if (f.type === 'textarea') input = `<textarea ${attrs} rows="${f.rows || 3}">${esc(v == null ? '' : v)}</textarea>`;
      else if (f.type === 'select') input = `<select ${attrs}>${f.options.map((o) => `<option value="${esc(o.value)}" ${String(v) === String(o.value) ? 'selected' : ''}>${esc(o.label)}</option>`).join('')}</select>`;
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
    const titleOf = (id) => (state.lessons.find((l) => l.id === id) || { title: id }).title;
    const list = (ids) => ids.map((x) => `<li>${esc(titleOf(x))}</li>`).join('') || '<li>لا شيء بعد</li>';
    openForm({
      title: 'تفاصيل: ' + (p ? p.email : ''),
      readOnly: true,
      html: `<h4>المحاور المنجزة (${pr.done.length})</h4><ul>${list(pr.done)}</ul><h4>المحاور المحفوظة (${pr.saved.length})</h4><ul>${list(pr.saved)}</ul>`
    });
  }

  async function setAccess(uid, access) {
    const { error } = await sb.from('profiles').update({ access }).eq('id', uid);
    if (error) throw error;
    await refresh();
    toast('تم تحديث حالة الحساب ✓');
  }

  // ---- Subjects ------------------------------------------------------------

  const subjectFields = (s) => [
    { name: 'key', label: 'المعرّف (بالإنجليزية بدون مسافات)', required: true, readonly: !!s, dir: 'ltr', hint: s ? '' : 'مثال: civil-law' },
    { name: 'label', label: 'اسم المادة', required: true },
    { name: 'icon', label: 'الأيقونة (emoji)' },
    { name: 'sort_order', label: 'الترتيب', type: 'number' },
    { name: 'published', label: 'منشورة للمستخدمين', type: 'checkbox' }
  ];

  async function saveSubject(data, existing) {
    if (!existing) {
      if (!/^[a-z0-9-]+$/i.test(data.key)) throw new Error('المعرّف يجب أن يحتوي على حروف إنجليزية وأرقام و - فقط.');
      if (RESERVED.includes(data.key)) throw new Error('هذا المعرّف محجوز للواجهة.');
    }
    const row = { label: data.label, icon: data.icon || '📖', sort_order: data.sort_order ?? 0, published: data.published };
    const res = existing
      ? await sb.from('subjects').update(row).eq('key', existing.key)
      : await sb.from('subjects').insert({ key: data.key, ...row });
    if (res.error) throw res.error;
  }

  // ---- Lessons -------------------------------------------------------------

  const lessonFields = (l) => [
    { name: 'id', label: 'معرّف الدرس', required: true, readonly: !!l, dir: 'ltr', hint: l ? '' : 'مثال: c7 أو p7 (لا يتغير بعد الإنشاء)' },
    { name: 'subject_key', label: 'المادة', type: 'select', required: true, options: state.subjects.map((s) => ({ value: s.key, label: s.label })) },
    { name: 'title', label: 'عنوان الدرس', required: true },
    { name: 'icon', label: 'الأيقونة (emoji)' },
    { name: 'description', label: 'وصف مختصر (يظهر في البطاقة)', type: 'textarea', rows: 2 },
    { name: 'intro', label: 'مقدمة', type: 'textarea', rows: 4 },
    { name: 'sections', label: 'المحاور (JSON)', type: 'textarea', rows: 10, dir: 'ltr', hint: 'مثال: [["عنوان المحور", ["نقطة 1", "نقطة 2"]]]' },
    { name: 'problem', label: 'الإشكالية', type: 'textarea', rows: 2 },
    { name: 'questions', label: 'أسئلة للمراجعة (سؤال في كل سطر)', type: 'textarea', rows: 4 },
    { name: 'takeaway', label: 'خلاصة المحور', type: 'textarea', rows: 2 },
    { name: 'sort_order', label: 'الترتيب داخل المادة', type: 'number' },
    { name: 'published', label: 'منشور للمستخدمين', type: 'checkbox' }
  ];

  function parseSections(text) {
    let v;
    try { v = JSON.parse(text || '[]'); } catch (e) { throw new Error('صيغة JSON للمحاور غير صحيحة: ' + e.message); }
    const ok = Array.isArray(v) && v.every((x) => Array.isArray(x) && typeof x[0] === 'string' && Array.isArray(x[1]) && x[1].every((i) => typeof i === 'string'));
    if (!ok) throw new Error('المحاور يجب أن تكون بالشكل: [["عنوان", ["نقطة", ...]], ...]');
    return v;
  }

  async function saveLesson(data, existing) {
    if (!existing && !/^[a-z0-9-]+$/i.test(data.id)) throw new Error('معرّف الدرس يجب أن يحتوي على حروف إنجليزية وأرقام و - فقط.');
    const row = {
      subject_key: data.subject_key,
      icon: data.icon || '📖',
      title: data.title,
      description: data.description || '',
      intro: data.intro || '',
      sections: parseSections(data.sections),
      problem: data.problem || '',
      questions: (data.questions || '').split('\n').map((x) => x.trim()).filter(Boolean),
      takeaway: data.takeaway || '',
      sort_order: data.sort_order ?? 0,
      published: data.published,
      updated_at: new Date().toISOString()
    };
    const res = existing
      ? await sb.from('lessons').update(row).eq('id', existing.id)
      : await sb.from('lessons').insert({ id: data.id, ...row });
    if (res.error) throw res.error;
  }

  // ---- Quiz ----------------------------------------------------------------

  const quizFields = () => [
    { name: 'question', label: 'نص السؤال', type: 'textarea', rows: 2, required: true },
    { name: 'options', label: 'الخيارات (خيار في كل سطر، من 2 إلى 4)', type: 'textarea', rows: 4, required: true },
    { name: 'correct', label: 'رقم الإجابة الصحيحة (0 = الخيار الأول)', type: 'number', required: true },
    { name: 'explanation', label: 'التوضيح بعد الإجابة', type: 'textarea', rows: 2 },
    { name: 'sort_order', label: 'الترتيب', type: 'number' },
    { name: 'published', label: 'منشور', type: 'checkbox' }
  ];

  async function saveQuiz(data, existing) {
    const options = (data.options || '').split('\n').map((x) => x.trim()).filter(Boolean);
    if (options.length < 2 || options.length > 4) throw new Error('أدخل من خيارين إلى أربعة خيارات.');
    if (!Number.isInteger(data.correct) || data.correct < 0 || data.correct >= options.length) {
      throw new Error('رقم الإجابة الصحيحة يجب أن يشير إلى أحد الخيارات.');
    }
    const row = { question: data.question, options, correct: data.correct, explanation: data.explanation || '', sort_order: data.sort_order ?? 0, published: data.published };
    const res = existing
      ? await sb.from('quiz_questions').update(row).eq('id', existing.id)
      : await sb.from('quiz_questions').insert(row);
    if (res.error) throw res.error;
  }

  // ---- Documents (PDF in the private bucket) -------------------------------

  const docFields = (d) => [
    { name: 'title', label: 'عنوان الملف', required: true },
    { name: 'description', label: 'وصف', type: 'textarea', rows: 2 },
    { name: 'group_key', label: 'القسم', type: 'select', options: [{ value: 'legal', label: 'النصوص القانونية' }, { value: 'guide', label: 'دليل تبسيط المساطر' }] },
    { name: 'sort_order', label: 'الترتيب', type: 'number' },
    { name: 'published', label: 'منشور للمستخدمين المفعّلين', type: 'checkbox' },
    { name: 'file', label: d ? 'استبدال الملف (اختياري)' : 'ملف PDF', type: 'file', required: !d }
  ];

  async function saveDoc(data, existing) {
    const path = existing ? existing.storage_path : `${uuid()}.pdf`;
    if (data.file) {
      if (data.file.type !== 'application/pdf' && !/\.pdf$/i.test(data.file.name)) throw new Error('الملف يجب أن يكون بصيغة PDF.');
      const up = await sb.storage.from(BUCKET).upload(path, data.file, { upsert: true, contentType: 'application/pdf' });
      if (up.error) throw up.error;
    } else if (!existing) {
      throw new Error('اختر ملف PDF.');
    }
    const row = { title: data.title, description: data.description || '', group_key: data.group_key, sort_order: data.sort_order ?? 0, published: data.published, storage_path: path };
    const res = existing
      ? await sb.from('documents').update(row).eq('id', existing.id)
      : await sb.from('documents').insert(row);
    if (res.error) throw res.error;
  }

  // ---- Actions (event delegation) ------------------------------------------

  document.addEventListener('click', async (event) => {
    const btn = event.target.closest('[data-act]');
    if (!btn) return;
    const act = btn.dataset.act;
    const id = btn.dataset.id;
    try {
      if (act === 'details') return showDetails(id);

      if (act === 'new-subject') {
        return openForm({ title: 'مادة جديدة', fields: subjectFields(null), values: { published: true, sort_order: state.subjects.length + 1 }, onSave: (d) => saveSubject(d, null) });
      }
      if (act === 'edit-subject') {
        const s = state.subjects.find((x) => x.key === id);
        return openForm({ title: 'تعديل المادة', fields: subjectFields(s), values: s, onSave: (d) => saveSubject(d, s) });
      }
      if (act === 'del-subject') {
        if (!confirm('هل تريد حذف هذه المادة نهائياً؟ لا يمكن ذلك إذا كانت تحتوي على دروس.')) return;
        const r = await sb.from('subjects').delete().eq('key', id);
        if (r.error) throw r.error;
        await refresh();
        return toast('تم حذف المادة.');
      }

      if (act === 'new-lesson') {
        return openForm({ title: 'درس جديد', fields: lessonFields(null), values: { subject_key: $('#filter-lessons').value || (state.subjects[0] || {}).key, published: true, sort_order: state.lessons.length + 1, sections: '[]' }, onSave: (d) => saveLesson(d, null) });
      }
      if (act === 'edit-lesson') {
        const l = state.lessons.find((x) => x.id === id);
        const values = { ...l, sections: JSON.stringify(l.sections || [], null, 2), questions: (l.questions || []).join('\n') };
        return openForm({ title: 'تعديل الدرس', fields: lessonFields(l), values, onSave: (d) => saveLesson(d, l) });
      }
      if (act === 'del-lesson') {
        if (!confirm('هل تريد حذف هذا الدرس نهائياً؟')) return;
        const r = await sb.from('lessons').delete().eq('id', id);
        if (r.error) throw r.error;
        await refresh();
        return toast('تم حذف الدرس.');
      }

      if (act === 'new-quiz') {
        return openForm({ title: 'سؤال جديد', fields: quizFields(), values: { correct: 0, published: true, sort_order: state.quiz.length + 1 }, onSave: (d) => saveQuiz(d, null) });
      }
      if (act === 'edit-quiz') {
        const q = state.quiz.find((x) => String(x.id) === id);
        return openForm({ title: 'تعديل السؤال', fields: quizFields(), values: { ...q, options: q.options.join('\n') }, onSave: (d) => saveQuiz(d, q) });
      }
      if (act === 'del-quiz') {
        if (!confirm('هل تريد حذف هذا السؤال نهائياً؟')) return;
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
        return openForm({ title: 'تعديل الملف', fields: docFields(d), values: d, onSave: (data) => saveDoc(data, d) });
      }
      if (act === 'open-doc') {
        const d = state.docs.find((x) => String(x.id) === id);
        const { data, error } = await sb.storage.from(BUCKET).createSignedUrl(d.storage_path, 300);
        if (error || !data) throw error || new Error('تعذر إنشاء الرابط.');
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

  // ---- Boot ----------------------------------------------------------------

  $$('.admin-tab').forEach((tab) => {
    tab.addEventListener('click', () => {
      $$('.admin-tab').forEach((t) => t.classList.toggle('active', t === tab));
      $$('.admin-panel').forEach((p) => p.classList.add('hidden'));
      $('#panel-' + tab.dataset.tab).classList.remove('hidden');
    });
  });
  $('#search-users').addEventListener('input', renderUsers);
  $('#filter-lessons').addEventListener('change', renderLessons);
  $('#admin-logout').addEventListener('click', async () => {
    await sb.auth.signOut();
    location.href = './';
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
    if (error) {
      console.error('[Droit-public] admin check failed:', error);
      gate.textContent = 'تعذر التحقق من الصلاحيات. ' + friendly(error);
      return;
    }
    if (!profile || profile.role !== 'admin') {
      gate.textContent = 'هذه الصفحة مخصصة للمدير فقط.';
      return;
    }
    try {
      await loadAll();
    } catch (err) {
      console.error('[Droit-public] admin data load failed:', err);
      gate.textContent = friendly(err);
      return;
    }
    gate.classList.add('hidden');
    $('#admin-app').classList.remove('hidden');
    renderAll();
  }

  init();
})();
