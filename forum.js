/* فضاء النقاش الأكاديمي: أسئلة الطلبة وأجوبتهم والإبلاغ عن المحتوى.
   الصلاحيات والتحقق الفعلي يتمان في قاعدة البيانات (RLS وtriggers)، وليس هنا. */
(function () {
  'use strict';

  const $ = (sel) => document.querySelector(sel);
  const esc = (v) => String(v == null ? '' : v).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const fmtDate = (v) => (v ? new Date(v).toLocaleDateString('ar-MA', { year: 'numeric', month: 'short', day: 'numeric' }) : '');

  let authed = false;
  let subjects = [];
  let reported = new Set();
  let current = null; // السؤال المفتوح حالياً

  const reportKey = (type, id) => type + ':' + id;
  const subjectLabel = (key) => (subjects.find((s) => s.key === key) || {}).label || 'مادة عامة';

  function errText(e) {
    const m = String((e && (e.message || e.code)) || '');
    if (/not_authenticated/.test(m)) return 'انتهت الجلسة. أعد تسجيل الدخول.';
    if (e && e.code === '23514') return 'تحقق من طول النص: العنوان بين 5 و200 حرف، والسؤال أو الجواب ضمن الحد المسموح.';
    if (/Failed to fetch|network/i.test(m)) return 'تعذر الاتصال بالخادم.';
    return window.DPErr ? window.DPErr.text(e) : 'تعذر تنفيذ العملية.';
  }

  function sync() { return window.DPSync; }
  function isMine(userId) { return userId && userId === sync().currentUserId(); }

  function setCardVisible(on) {
    const card = $('#student-forum');
    if (card) card.classList.toggle('hidden', !on);
  }

  async function loadReported() {
    const r = await sync().forumMyReports();
    reported = new Set((r.data || []).map((x) => reportKey(x.target_type, x.target_id)));
  }

  function fillSubjects() {
    subjects = (window.DPApp && window.DPApp.getSubjects) ? window.DPApp.getSubjects() : [];
    const filter = $('#forum-filter');
    const previous = filter.value || 'all';
    filter.innerHTML = '<option value="all">كل المواد</option>' +
      subjects.map((s) => `<option value="${esc(s.key)}">${esc(s.label)}</option>`).join('');
    filter.value = subjects.some((s) => s.key === previous) ? previous : 'all';
    const ask = $('#forum-ask-hint');
    if (ask) ask.textContent = subjects.length ? '' : 'لا توجد مواد متاحة للنشر حالياً.';
  }

  async function loadList() {
    const status = $('#forum-list-status'), list = $('#forum-list');
    status.textContent = 'جارٍ تحميل الأسئلة…';
    list.innerHTML = '';
    await loadReported();
    const filter = $('#forum-filter').value;
    const r = await sync().forumListQuestions(filter === 'all' ? null : filter);
    if (r.error) { status.textContent = errText(r.error); return; }
    const items = r.data || [];
    if (!items.length) { status.textContent = 'لا توجد أسئلة في هذه المادة بعد. كن أول من يطرح سؤالاً.'; return; }
    status.textContent = items.length + ' سؤال';
    list.innerHTML = items.map((q) => `
      <li>
        <button type="button" class="notebook-item" data-question="${esc(q.id)}">
          <strong>${esc(q.title)}</strong>
          <span>${esc(subjectLabel(q.subject_key))} · ${esc(fmtDate(q.created_at))}${isMine(q.user_id) ? ' · سؤالك' : ''}${q.status === 'hidden' ? ' · مخفي بعد مراجعة الإشراف' : ''}</span>
        </button>
      </li>`).join('');
    list.querySelectorAll('[data-question]').forEach((b) => {
      b.onclick = () => {
        const q = items.find((x) => x.id === b.dataset.question);
        if (q) openQuestion(q);
      };
    });
  }

  function showView(name) {
    $('#forum-list-view').classList.toggle('hidden', name !== 'list');
    $('#forum-detail-view').classList.toggle('hidden', name !== 'detail');
  }

  function reportButton(type, id, mine) {
    if (mine) return '';
    const done = reported.has(reportKey(type, id));
    return `<button type="button" class="link-button" data-report-type="${type}" data-report-id="${esc(id)}" ${done ? 'disabled' : ''}>${done ? 'تم الإبلاغ' : 'إبلاغ'}</button>`;
  }

  async function openQuestion(q) {
    current = q;
    showView('detail');
    const mine = isMine(q.user_id);
    $('#forum-detail-subject').textContent = subjectLabel(q.subject_key);
    $('#forum-detail-title').textContent = q.title;
    $('#forum-detail-meta').textContent = (mine ? 'سؤالك · ' : '') + fmtDate(q.created_at) + (q.status === 'hidden' ? ' · مخفي بعد مراجعة الإشراف' : '');
    $('#forum-detail-body').textContent = q.body;
    $('#forum-detail-report').innerHTML = reportButton('question', q.id, mine);
    $('#forum-detail-status').textContent = '';
    $('#forum-answers').innerHTML = '';
    $('#forum-answers-status').textContent = 'جارٍ تحميل الأجوبة…';
    await renderAnswers();
  }

  async function renderAnswers() {
    if (!current) return;
    const id = current.id;
    const r = await sync().forumListAnswers(id);
    if (!current || current.id !== id) return;
    const list = $('#forum-answers'), status = $('#forum-answers-status');
    if (r.error) { status.textContent = errText(r.error); list.innerHTML = ''; return; }
    const items = r.data || [];
    status.textContent = items.length ? items.length + ' جواب' : 'لا توجد أجوبة بعد.';
    list.innerHTML = items.map((a) => {
      const mine = isMine(a.user_id);
      return `<li class="forum-answer">
        <p class="forum-text">${esc(a.body)}</p>
        <p class="muted">${mine ? 'جوابك · ' : ''}${esc(fmtDate(a.created_at))}${a.status === 'hidden' ? ' · مخفي بعد مراجعة الإشراف' : ''}</p>
        ${reportButton('answer', a.id, mine)}
      </li>`;
    }).join('');
  }

  async function report(type, id) {
    const reason = window.prompt('سبب الإبلاغ (اختياري):', '');
    if (reason === null) return;
    const r = await sync().forumReport(type, id, reason.trim().slice(0, 500));
    if (r.error) { $('#forum-detail-status').textContent = errText(r.error); return; }
    reported.add(reportKey(type, id));
    $('#forum-detail-status').textContent = 'تم إرسال البلاغ إلى الإشراف. شكراً لمساهمتك.';
    if (current) {
      $('#forum-detail-report').innerHTML = reportButton('question', current.id, isMine(current.user_id));
      await renderAnswers();
    }
  }

  function bind() {
    $('#open-forum').onclick = () => {
      fillSubjects();
      showView('list');
      $('#forum-dialog').showModal();
      loadList();
    };
    $('#close-forum').onclick = () => $('#forum-dialog').close();
    $('#forum-back').onclick = () => { current = null; showView('list'); loadList(); };
    $('#forum-filter').onchange = loadList;

    $('#forum-ask').onsubmit = async (e) => {
      e.preventDefault();
      const title = $('#forum-ask-title').value.trim();
      const body = $('#forum-ask-body').value.trim();
      const subject = $('#forum-filter').value;
      const status = $('#forum-ask-status'), btn = $('#forum-ask-submit');
      if (subject === 'all' || !subject) { status.textContent = 'اختر مادة من القائمة أعلاه قبل نشر السؤال.'; return; }
      if (title.length < 5 || body.length < 10) { status.textContent = 'العنوان 5 أحرف على الأقل، والسؤال 10 أحرف على الأقل.'; return; }
      btn.disabled = true;
      status.textContent = 'جارٍ النشر…';
      const r = await sync().forumCreateQuestion(subject, title, body);
      btn.disabled = false;
      if (r.error) { status.textContent = errText(r.error); return; }
      $('#forum-ask-title').value = '';
      $('#forum-ask-body').value = '';
      status.textContent = 'تم نشر سؤالك ✓';
      loadList();
    };

    $('#forum-answer-form').onsubmit = async (e) => {
      e.preventDefault();
      if (!current) return;
      const body = $('#forum-answer-body').value.trim();
      const status = $('#forum-answer-status'), btn = $('#forum-answer-submit');
      if (body.length < 2) { status.textContent = 'اكتب جواباً من حرفين على الأقل.'; return; }
      btn.disabled = true;
      status.textContent = 'جارٍ النشر…';
      const r = await sync().forumCreateAnswer(current.id, body);
      btn.disabled = false;
      if (r.error) { status.textContent = errText(r.error); return; }
      $('#forum-answer-body').value = '';
      status.textContent = 'تم نشر جوابك ✓';
      await renderAnswers();
    };

    // تفويض الأحداث لأزرار الإبلاغ داخل التفاصيل
    $('#forum-dialog').addEventListener('click', (e) => {
      const b = e.target.closest('[data-report-type]');
      if (b && !b.disabled) report(b.dataset.reportType, b.dataset.reportId);
    });
  }

  window.DPForum = {
    setAuthed(on) {
      authed = !!on;
      setCardVisible(authed);
      if (!authed) { current = null; reported = new Set(); }
    }
  };

  bind();
  setCardVisible(false);
})();
