/* الواجهة الرئيسية: المواد والدروس والاختبار وتقدم المستخدم.
   المحتوى يأتي من Supabase عبر DPApp.setContent (انظر auth.js). */
const $ = (s) => document.querySelector(s);
const esc = (v) => String(v == null ? '' : v).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const grid = $('#lesson-grid');

let lessons = [], quiz = [], subjectList = [], docsList = [];
let filter = 'constitution', activeLesson = null;
let quizIndex = 0, quizScore = 0, quizAnswered = false, quizOrder = [], quizSession = null;
let completed = new Set(), saved = new Set(), authed = false;
let lessonSession = null;

const saveSet = () => { if (window.DPSync) window.DPSync.schedule(); };
const LETTERS = ['أ', 'ب', 'ج', 'د'];

function categoryLabel(cat) {
  const s = subjectList.find((x) => x.key === cat);
  return s ? s.label : 'مواد المراجعة';
}

function render() {
  if (!authed) return;
  const term = $('#search').value.trim().toLowerCase();
  const shown = lessons.filter((l) => {
    const inFilter = filter === 'saved' ? saved.has(l.id) : l.cat === filter;
    const haystack = `${l.title} ${l.desc} ${l.intro} ${l.sections.flat(2).join(' ')}`.toLowerCase();
    return inFilter && haystack.includes(term);
  });

  grid.innerHTML = shown.map((l) => `<article class="lesson-card">
      <div class="card-top"><span class="tag">${esc(categoryLabel(l.cat))}</span><span class="icon">${esc(l.icon)}</span></div>
      <h3>${esc(l.title)}</h3>
      <p>${esc(l.desc)}</p>
      <div class="card-actions">
        <button class="primary" data-open="${esc(l.id)}">افتح الملخص</button>
        <button class="secondary ${saved.has(l.id) ? 'saved' : ''}" data-save="${esc(l.id)}" aria-label="حفظ الدرس">${saved.has(l.id) ? '★ محفوظ' : '☆ حفظ'}</button>
        ${completed.has(l.id) ? '<span class="done-mark">✓ تمت المراجعة</span>' : ''}
      </div>
    </article>`).join('');

  $('#empty-state').classList.toggle('hidden', shown.length > 0);

  document.querySelectorAll('[data-filter]').forEach((b) => {
    const key = b.dataset.filter;
    if (!b.dataset.label) b.dataset.label = b.textContent;
    const count = key === 'saved' ? saved.size : lessons.filter((l) => l.cat === key).length;
    b.textContent = `${b.dataset.label} (${count})`;
  });

  document.querySelectorAll('[data-open]').forEach((b) => { b.onclick = () => openLesson(b.dataset.open); });
  document.querySelectorAll('[data-save]').forEach((b) => { b.onclick = () => toggleSaved(b.dataset.save); });
  updateProgress();
}

function updateProgress() {
  const n = completed.size;
  const p = lessons.length ? Math.round(n / lessons.length * 100) : 0;
  $('#total-count').textContent = lessons.length;
  $('#done-count').textContent = n;
  $('#progress-percent').textContent = p + '%';
  $('#progress-bar').style.width = p + '%';
  $('#progress-label').textContent = `أنجزت ${n} من ${lessons.length} محوراً`;
}

function toggleSaved(id) {
  saved.has(id) ? saved.delete(id) : saved.add(id);
  saveSet();
  render();
  if (activeLesson === id) $('#save-lesson').textContent = saved.has(id) ? '★ محفوظ للمراجعة' : '☆ حفظ للمراجعة';
}

// ---- Lesson dialog --------------------------------------------------------

// Lessons written in the editor use body_html. Older lessons keep their structured fields.
function lessonBody(l) {
  if (l.bodyHtml && window.DPRich) return window.DPRich.sanitize(l.bodyHtml);
  return l.sections.map((s) => `<h3>${esc(s[0])}</h3><ul>${s[1].map((x) => `<li>${esc(x)}</li>`).join('')}</ul>`).join('') +
    `<div class="question"><strong>الإشكالية المقترحة:</strong><p>${esc(l.problem)}</p>` +
    `<strong>أسئلة للمراجعة:</strong><ul>${l.questions.map((q) => `<li>${esc(q)}</li>`).join('')}</ul>` +
    `<strong>خلاصة المحور:</strong><p>${esc(l.takeaway)}</p></div>`;
}

function openLesson(id) {
  if (!authed) return;
  const l = lessons.find((x) => x.id === id);
  if (!l) return;
  activeLesson = id;
  lessonSession = window.DPRich ? window.DPRich.uuid() : null;
  $('#dialog-category').textContent = categoryLabel(l.cat);
  $('#dialog-title').textContent = l.title;
  $('#dialog-desc').textContent = l.intro;
  $('#dialog-content').innerHTML = lessonBody(l) + '<div id="lesson-extras"></div>';
  $('#mark-done').textContent = completed.has(id) ? 'إلغاء علامة تمت المراجعة' : 'تمت مراجعة هذا المحور ✓';
  $('#save-lesson').textContent = saved.has(id) ? '★ محفوظ للمراجعة' : '☆ حفظ للمراجعة';
  $('#lesson-dialog').showModal();
  renderLessonExtras(l);
}

// Images, attached PDFs and self-test questions linked to this lesson (loaded after the dialog opens).
async function renderLessonExtras(l) {
  const content = $('#dialog-content');
  const extras = content.querySelector('#lesson-extras');
  if (!extras || !window.DPSync || !window.DPRich) return;
  const isStillOpen = () => activeLesson === l.id && $('#lesson-dialog').open;

  const imagePaths = window.DPRich.imagePaths(l.bodyHtml);
  if (imagePaths.length) {
    const urls = await window.DPSync.getSignedUrls(imagePaths, 'lesson-images');
    if (isStillOpen()) window.DPRich.resolveImages(content, urls);
  }

  const files = docsList.filter((d) => d.group_key === 'lesson' && d.lesson_id === l.id);
  if (files.length) {
    const urls = await window.DPSync.getSignedUrls(files.map((f) => f.storage_path), 'pdfs');
    if (isStillOpen()) {
      extras.insertAdjacentHTML('beforeend', `<div class="question"><strong>ملفات مرتبطة بهذا الدرس:</strong><ul class="lesson-files">${files.map((f) => {
        const url = urls[f.storage_path];
        return url
          ? `<li><a href="${esc(url)}" target="_blank" rel="noopener">${esc(f.title)}</a>${f.description ? ` · ${esc(f.description)}` : ''}</li>`
          : `<li>${esc(f.title)} (تعذر تحميل الملف)</li>`;
      }).join('')}</ul></div>`);
    }
  }

  const linked = quiz.filter((q) => q.lesson === l.id);
  if (linked.length && isStillOpen()) {
    const box = document.createElement('div');
    box.className = 'question';
    box.innerHTML = '<strong>أسئلة تطبيقية على هذا الدرس:</strong>';
    linked.forEach((item, i) => {
      const row = document.createElement('div');
      row.className = 'lesson-quiz-item';
      row.innerHTML = `<p><strong>${i + 1}. ${esc(item.q)}</strong></p>
        <div>${item.a.map((a, k) => `<button class="answer" type="button" data-answer="${k}">${LETTERS[k]}. ${esc(a)}</button>`).join('')}</div>
        <p class="quiz-feedback"></p>`;
      row.querySelectorAll('[data-answer]').forEach((btn) => {
        btn.onclick = () => {
          if (row.dataset.answered) return;
          row.dataset.answered = '1';
          const chosen = Number(btn.dataset.answer);
          row.querySelectorAll('[data-answer]').forEach((x) => {
            x.disabled = true;
            if (Number(x.dataset.answer) === item.correct) x.classList.add('correct');
          });
          if (chosen !== item.correct) btn.classList.add('wrong');
          row.querySelector('.quiz-feedback').textContent = (chosen === item.correct ? 'إجابة صحيحة. ' : 'ليست الإجابة الصحيحة. ') + item.why;
          if (item.id != null && lessonSession) window.DPSync.recordAnswer(item.id, chosen, lessonSession);
        };
      });
      box.appendChild(row);
    });
    extras.appendChild(box);
  }
}

$('#close-dialog').onclick = () => $('#lesson-dialog').close();
$('#mark-done').onclick = () => {
  completed.has(activeLesson) ? completed.delete(activeLesson) : completed.add(activeLesson);
  saveSet();
  $('#mark-done').textContent = completed.has(activeLesson) ? 'إلغاء علامة تمت المراجعة' : 'تمت مراجعة هذا المحور ✓';
  render();
};
$('#save-lesson').onclick = () => toggleSaved(activeLesson);
$('#search').addEventListener('input', render);
document.querySelectorAll('[data-filter]').forEach((b) => {
  b.onclick = () => {
    filter = b.dataset.filter;
    document.querySelectorAll('[data-filter]').forEach((x) => x.classList.toggle('active', x === b));
    render();
  };
});
$('#reset-progress').onclick = () => {
  if (confirm('هل تريد فعلاً إعادة ضبط المحاور التي تمت مراجعتها؟')) {
    completed.clear();
    saveSet();
    render();
  }
};

// ---- Quiz -----------------------------------------------------------------

function startQuiz() {
  if (!authed) return;
  quizIndex = 0;
  quizScore = 0;
  quizAnswered = false;
  quizSession = window.DPRich ? window.DPRich.uuid() : null;
  quizOrder = quiz.map((_, i) => i).sort(() => Math.random() - 0.5).slice(0, 20);
  $('#quiz-area').classList.remove('hidden');
  showQuestion();
  $('#quiz-area').scrollIntoView({ behavior: 'smooth', block: 'start' });
}

function showQuestion() {
  const area = $('#quiz-area');
  if (quizIndex >= quizOrder.length) {
    area.innerHTML = `<h3>انتهى الاختبار!</h3><p>نتيجتك: <strong>${quizScore} من ${quizOrder.length}</strong></p>
      <p>${quizScore >= 16 ? 'ممتاز! راجع المحاور التي تحتاج إلى تثبيت.' : quizScore >= 12 ? 'نتيجة جيدة؛ أعد قراءة الملخصات المرتبطة بالأسئلة.' : 'أنصحك بقراءة الدروس ثم إعادة الاختبار.'}</p>
      <button id="retry-quiz" class="primary">إعادة الاختبار</button>`;
    $('#retry-quiz').onclick = startQuiz;
    return;
  }

  const item = quiz[quizOrder[quizIndex]];
  area.innerHTML = `<p class="eyebrow">السؤال ${quizIndex + 1} من ${quizOrder.length}</p>
    <h3>${esc(item.q)}</h3>
    <div>${item.a.map((a, i) => `<button class="answer" data-answer="${i}">${LETTERS[i]}. ${esc(a)}</button>`).join('')}</div>
    <p id="quiz-feedback" class="quiz-feedback"></p>
    <button id="next-question" class="primary hidden">${quizIndex === quizOrder.length - 1 ? 'عرض النتيجة' : 'السؤال التالي ←'}</button>`;

  document.querySelectorAll('[data-answer]').forEach((b) => {
    b.onclick = () => {
      if (quizAnswered) return;
      quizAnswered = true;
      const chosen = Number(b.dataset.answer);
      const correct = chosen === item.correct;
      if (correct) quizScore++;
      document.querySelectorAll('[data-answer]').forEach((x) => {
        x.disabled = true;
        if (Number(x.dataset.answer) === item.correct) x.classList.add('correct');
      });
      if (!correct) b.classList.add('wrong');
      $('#quiz-feedback').textContent = (correct ? 'إجابة صحيحة. ' : 'ليست الإجابة الصحيحة. ') + item.why;
      $('#next-question').classList.remove('hidden');
      if (item.id != null && quizSession && window.DPSync) window.DPSync.recordAnswer(item.id, chosen, quizSession);
    };
  });
  $('#next-question').onclick = () => {
    quizIndex++;
    quizAnswered = false;
    showQuestion();
  };
}

// ---- Subjects, legal texts and guide ---------------------------------------


function renderSubjects() {
  const items = [
    { key: 'home', label: 'الصفحة الرئيسية', icon: '⌂' },
    ...subjectList.filter((x) => lessons.some((l) => l.cat === x.key)).map((x) => ({
      key: x.key, label: x.label, icon: x.icon || '📖',
      count: lessons.filter((l) => l.cat === x.key).length, unit: 'محور'
    })),
    { key: 'saved', label: 'المحفوظات', icon: '⭐', count: saved.size, unit: 'محفوظ' },
    { key: 'guide', label: 'دليل تبسيط المساطر', icon: '🗂️' },
    { key: 'legal', label: 'النصوص القانونية', icon: '📚' },
    { key: 'developer', label: 'المطور', icon: '👨‍💻' }
  ];
  $('#subjects-grid').innerHTML = items.map((i) => `<button class="subject-card" data-subject="${esc(i.key)}" type="button">
      <span class="subject-icon">${esc(i.icon)}</span>
      <span class="subject-title">${esc(i.label)}</span>
      <span class="subject-count">${i.unit ? i.count + ' ' + i.unit : ''}</span></button>`).join('');

  document.querySelectorAll('[data-subject]').forEach((b) => {
    b.onclick = () => {
      const key = b.dataset.subject;
      $('#subjects-dialog').close();
      if (key === 'home') showHome();
      else if (key === 'developer') $('#developer-dialog').showModal();
      else if (key === 'guide' || key === 'legal') openDocs(key);
      else selectSubject(key);
    };
  });
}

function selectSubject(key) {
  filter = key;
  document.querySelectorAll('[data-filter]').forEach((x) => x.classList.toggle('active', x.dataset.filter === key));
  $('#subjects-dialog').close();
  $('#home-dashboard').classList.add('hidden');
  $('#quiz-panel').classList.add('hidden');
  $('#quiz-area').classList.add('hidden');
  $('#go-home').classList.remove('hidden');
  $('#materials-toolbar').classList.remove('hidden');
  $('#materials-layout').classList.remove('hidden');
  render();
  document.querySelector('.layout').scrollIntoView({ behavior: 'smooth', block: 'start' });
}

function showHome() {
  $('#materials-toolbar').classList.add('hidden');
  $('#materials-layout').classList.add('hidden');
  $('#home-dashboard').classList.remove('hidden');
  $('#quiz-panel').classList.remove('hidden');
  $('#quiz-area').classList.add('hidden');
  $('#go-home').classList.add('hidden');
  window.scrollTo({ top: 0, behavior: 'smooth' });
}

$('#go-home').onclick = showHome;
$('#open-subjects').onclick = () => { renderSubjects(); $('#subjects-dialog').showModal(); };
$('#close-subjects').onclick = () => $('#subjects-dialog').close();
$('#close-developer').onclick = () => $('#developer-dialog').close();
$('#close-legal').onclick = () => $('#legal-dialog').close();
$('#close-guide').onclick = () => $('#guide-dialog').close();
$('#start-quiz').onclick = startQuiz;

async function openDocs(group) {
  const isGuide = group === 'guide';
  const dialog = $(isGuide ? '#guide-dialog' : '#legal-dialog');
  const list = $(isGuide ? '#guide-list' : '#legal-list');
  const docs = docsList.filter((d) => d.group_key === group);
  list.innerHTML = docs.length ? '<p class="lead">جارٍ تحضير الملفات…</p>' : '<p class="lead">لا توجد ملفات منشورة حالياً.</p>';
  dialog.showModal();

  const urls = docs.length && window.DPSync ? await window.DPSync.getSignedUrls(docs.map((d) => d.storage_path), 'pdfs') : {};
  list.innerHTML = docs.map((d) => {
    const url = urls[d.storage_path];
    if (!url) return `<section class="legal-document"><h3>${esc(d.title)}</h3><p>تعذر تحميل هذا الملف حالياً.</p></section>`;
    return `<section class="legal-document"><h3>${esc(d.title)}</h3><p>${esc(d.description)}</p>
      <div class="legal-actions"><a class="primary" href="${esc(url)}" target="_blank" rel="noopener">فتح</a><a class="secondary" href="${esc(url)}" download>تحميل PDF</a></div>
      <iframe title="${esc(d.title)}" src="${esc(url)}#toolbar=1&navpanes=0"></iframe></section>`;
  }).join('');
}

// Called by auth.js
window.DPApp = {
  setAuthed(on) {
    authed = !!on;
    if (authed) render();
    else { completed = new Set(); saved = new Set(); grid.innerHTML = ''; }
  },
  setContent(c) {
    subjectList = c.subjects || [];
    lessons = c.lessons || [];
    quiz = c.quiz || [];
    docsList = c.documents || [];
    render();
  },
  loadProgress(done, savedIds) {
    completed = new Set(done);
    saved = new Set(savedIds);
    render();
  },
  getProgress() {
    return { done: [...completed], saved: [...saved] };
  }
};

render();
