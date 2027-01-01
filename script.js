let authed=false;
let documents=[];
const esc2=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
let lessons=[],quiz=[];
const $=s=>document.querySelector(s);const grid=$('#lesson-grid');let filter='constitution',activeLesson=null,lastLessonId=null,flashcardIndex=0,flashcardRevealed=false,quizIndex=0,quizScore=0,quizAnswered=false,quizOrder=[];
const getSet=k=>{try{const value=JSON.parse(localStorage.getItem(k)||'[]');return new Set(Array.isArray(value)?value.filter(x=>typeof x==='string'):[])}catch(e){return new Set()}};const saveSet=()=>{if(window.DPSync)window.DPSync.schedule()};let completed=new Set(),saved=new Set();
let subjectNames={};function categoryLabel(cat){return String(subjectNames[cat]||'').trim()||({constitution:'القانون الدستوري',politics:'علم السياسة',tax:'القانون الضريبي',administrative:'تبسيط المساطر الإدارية',publicgovernance:'حكامة المؤسسات والمقاولات العمومية','droit-admin-approfondi':'القانون الإداري المعمق'})[cat]||'مواد المراجعة'}
function render(){if(!authed)return;const term=$('#search').value.trim().toLowerCase();const shown=lessons.filter(l=>(filter==='saved'?saved.has(l.id):l.cat===filter)&&(`${l.title} ${l.desc} ${l.intro} ${l.sections.flat(2).join(' ')}`.toLowerCase().includes(term)));grid.innerHTML=shown.map(l=>`<article class="lesson-card"><div class="card-top"><span class="tag">${esc2(categoryLabel(l.cat))}</span><span class="icon">${esc2(l.icon)}</span></div><h3>${esc2(l.title)}</h3><p>${esc2(l.desc)}</p><div class="card-actions"><button class="primary" data-open="${esc2(l.id)}">افتح الملخص</button><button class="secondary ${saved.has(l.id)?'saved':''}" data-save="${esc2(l.id)}" aria-label="حفظ الدرس">${saved.has(l.id)?'★ محفوظ':'☆ حفظ'}</button>${completed.has(l.id)?'<span class="done-mark">✓ تمت المراجعة</span>':''}</div></article>`).join('');$('#empty-state').classList.toggle('hidden',shown.length>0);document.querySelectorAll('[data-filter]').forEach(b=>{const key=b.dataset.filter;if(!b.dataset.label)b.dataset.label=b.textContent;const count=key==='saved'?saved.size:lessons.filter(l=>l.cat===key).length;b.textContent=`${b.dataset.label} (${count})`});document.querySelectorAll('[data-open]').forEach(b=>b.onclick=()=>openLesson(b.dataset.open));document.querySelectorAll('[data-save]').forEach(b=>b.onclick=()=>toggleSaved(b.dataset.save));updateProgress()}
function updateProgress(){const n=completed.size,p=lessons.length?Math.round(n/lessons.length*100):0;$('#total-count').textContent=lessons.length;$('#done-count').textContent=n;$('#progress-percent').textContent=p+'%';$('#progress-bar').style.width=p+'%';$('#progress-label').textContent=`أنجزت ${n} من ${lessons.length} محوراً`}
function updateResumeCard(){const lesson=lessons.find(x=>x.id===lastLessonId);const label=$('#last-lesson-label'),button=$('#resume-last-lesson');if(!label||!button)return;label.textContent=lesson?lesson.title:'لم تبدأ درساً بعد.';button.classList.toggle('hidden',!lesson)}
function renderFlashcard(){const front=$('#flashcard-front'),back=$('#flashcard-back'),reveal=$('#flashcard-reveal');if(!front||!back||!reveal)return;const cards=lessons.filter(x=>x.takeaway);if(!cards.length){front.textContent='ستظهر بطاقات المراجعة عند توفر الدروس.';back.classList.add('hidden');reveal.disabled=true;return}flashcardIndex%=cards.length;const lesson=cards[flashcardIndex];front.textContent='ما الخلاصة الأساسية لدرس: '+lesson.title+'؟';back.textContent=lesson.takeaway;back.classList.toggle('hidden',!flashcardRevealed);reveal.textContent=flashcardRevealed?'إخفاء الإجابة':'إظهار الإجابة';reveal.disabled=false}

function toggleSaved(id){saved.has(id)?saved.delete(id):saved.add(id);saveSet('dp_saved',saved);render();renderSubjects();if(activeLesson===id)$('#save-lesson').textContent=saved.has(id)?'★ محفوظ للمراجعة':'☆ حفظ للمراجعة'}
function openLesson(id){const l=lessons.find(x=>x.id===id);if(!l)return;activeLesson=id;lastLessonId=id;updateResumeCard();if(window.DPSync&&window.DPSync.saveLastLesson)window.DPSync.saveLastLesson(id);$('#dialog-category').textContent=categoryLabel(l.cat);$('#dialog-title').textContent=l.title;$('#dialog-desc').textContent=l.intro;const lessonHtml=l.bodyHtml&&window.DPRich?window.DPRich.sanitize(l.bodyHtml):(window.DPRich?window.DPRich.legacyToHtml(l):'');const lessonContent=$('#dialog-content');lessonContent.innerHTML=lessonHtml;if(l.bodyHtml&&window.DPRich&&window.DPSync){const imagePaths=window.DPRich.imagePaths(lessonHtml);if(imagePaths.length)window.DPSync.getSignedUrls(imagePaths,'lesson-images').then(async urls=>{const missing=imagePaths.filter(p=>!urls[p]);if(missing.length&&window.DPOffline){const uid=window.DPSync.currentUserId();if(uid)Object.assign(urls,await window.DPOffline.objectUrls(uid,'img',missing).catch(()=>({})))}if(activeLesson===id)window.DPRich.resolveImages(lessonContent,urls)});}$('#mark-done').textContent=completed.has(id)?'إلغاء علامة تمت المراجعة':'تمت مراجعة هذا المحور ✓';$('#save-lesson').textContent=saved.has(id)?'★ محفوظ للمراجعة':'☆ حفظ للمراجعة';const note=$('#lesson-note'),noteStatus=$('#lesson-note-status');if(note){note.value='';note.disabled=true;$('#save-lesson-note').disabled=true;noteStatus.textContent='جارٍ تحميل الملاحظات…';}const editBtn=$('#edit-lesson');if(editBtn){editBtn.classList.toggle('hidden',!window.DPIsAdmin);editBtn.onclick=()=>{location.href='admin.html?lesson='+encodeURIComponent(id)}}$('#lesson-dialog').showModal();if(note&&window.DPSync&&window.DPSync.loadNote){window.DPSync.loadNote(id).then(value=>{if(activeLesson===id){note.value=value||'';note.disabled=value===null;$('#save-lesson-note').disabled=value===null;noteStatus.textContent=value===null?'تعذر تحميل الملاحظات؛ تحقق من تحديث قاعدة البيانات والاتصال.':'ملاحظاتك محفوظة في حسابك.'}}).catch(()=>{if(activeLesson!==id)return;noteStatus.textContent='تعذر تحميل الملاحظات.'})}else if(note){note.disabled=false;noteStatus.textContent='تحتاج هذه الميزة إلى تحديث قاعدة البيانات.'}}$('#close-dialog').onclick=()=>$('#lesson-dialog').close();
$('#resume-last-lesson').onclick=()=>{if(lastLessonId)openLesson(lastLessonId)};
$('#flashcard-reveal').onclick=()=>{flashcardRevealed=!flashcardRevealed;renderFlashcard()};
$('#flashcard-next').onclick=()=>{flashcardIndex++;flashcardRevealed=false;renderFlashcard()};
$('#save-lesson-note').onclick=async()=>{const note=$('#lesson-note'),status=$('#lesson-note-status'),button=$('#save-lesson-note');if(!activeLesson||!window.DPSync||!window.DPSync.saveNote){status.textContent='ميزة الملاحظات غير مفعّلة بعد؛ حدّث قاعدة البيانات أولاً.';return}button.disabled=true;status.textContent='جارٍ الحفظ…';const ok=await window.DPSync.saveNote(activeLesson,note.value);button.disabled=false;if(ok)refreshNotebook();status.textContent=ok?'تم حفظ ملاحظاتك في حسابك ✓':(window.DPSync.getLastNoteError&&window.DPSync.getLastNoteError()?((window.DPErr?window.DPErr.text(window.DPSync.getLastNoteError()):'تعذر الحفظ.')):'تعذر الحفظ. تحقق من الجلسة والاتصال وتحديث قاعدة البيانات.')};
$('#mark-done').onclick=()=>{completed.has(activeLesson)?completed.delete(activeLesson):completed.add(activeLesson);saveSet('dp_done',completed);renderSubjects();$('#mark-done').textContent=completed.has(activeLesson)?'إلغاء علامة تمت المراجعة':'تمت مراجعة هذا المحور ✓';render()};$('#save-lesson').onclick=()=>toggleSaved(activeLesson);$('#search').addEventListener('input',render);document.querySelectorAll('[data-filter]').forEach(b=>b.onclick=()=>{filter=b.dataset.filter;document.querySelectorAll('[data-filter]').forEach(x=>x.classList.toggle('active',x===b));render()});$('#reset-progress').onclick=()=>{if(confirm('هل تريد فعلاً إعادة ضبط المحاور التي تمت مراجعتها؟')){completed.clear();saveSet('dp_done',completed);render();renderSubjects()}};
function startQuiz(){if(!quiz.length){const a=$('#quiz-area');a.classList.remove('hidden');a.innerHTML='<h3>لا توجد أسئلة متاحة حالياً</h3><p class="quiz-feedback">لم تُنشر أسئلة الاختبار بعد. أعد المحاولة لاحقاً أو تواصل مع المدير.</p>';a.scrollIntoView({behavior:'smooth',block:'start'});return}quizSession=window.DPRich?window.DPRich.uuid():null;quizIndex=0;quizScore=0;quizAnswered=false;quizOrder=quiz.map((_,i)=>i).sort(()=>Math.random()-0.5);$('#quiz-area').classList.remove('hidden');showQuestion();$('#quiz-area').scrollIntoView({behavior:'smooth',block:'start'})}
function showQuestion(){const area=$('#quiz-area');if(quizIndex>=Math.min(20,quizOrder.length)&&quizOrder.length){area.innerHTML=`<h3>انتهى الاختبار!</h3><p>نتيجتك: <strong>${quizScore} من ${Math.min(20,quizOrder.length)}</strong></p><p>${quizScore>=0.8*Math.min(20,quizOrder.length)?'ممتاز! راجع المحاور التي تحتاج إلى تثبيت.':quizScore>=0.6*Math.min(20,quizOrder.length)?'نتيجة جيدة؛ أعد قراءة الملخصات المرتبطة بالأسئلة.':'أنصحك بقراءة الدروس ثم إعادة الاختبار.'}</p><button id="retry-quiz" class="primary">إعادة الاختبار</button>`;$('#retry-quiz').onclick=startQuiz;return}const item=quiz[quizOrder[quizIndex]];area.innerHTML=`<p class="eyebrow">السؤال ${quizIndex+1} من ${Math.min(20,quizOrder.length)}</p><h3>${esc2(item.q)}</h3><div>${item.a.map((a,i)=>`<button class="answer" data-answer="${i}">${['أ','ب','ج','د'][i]}. ${esc2(a)}</button>`).join('')}</div><p id="quiz-feedback" class="quiz-feedback"></p><button id="next-question" class="primary hidden">${quizIndex===Math.min(20,quizOrder.length)-1?'عرض النتيجة':'السؤال التالي ←'}</button>`;document.querySelectorAll('[data-answer]').forEach(b=>b.onclick=async()=>{if(quizAnswered)return;quizAnswered=true;const r=window.DPSync?await window.DPSync.answerQuiz(item.id,Number(b.dataset.answer),quizSession):null;if(!b.isConnected)return;if(!r){quizAnswered=false;$('#quiz-feedback').textContent='تعذر تصحيح الإجابة. تحقق من الاتصال وحاول مجدداً.';return}const correct=Number(b.dataset.answer)===r.correct;if(correct)quizScore++;document.querySelectorAll('[data-answer]').forEach(x=>{x.disabled=true;if(Number(x.dataset.answer)===r.correct)x.classList.add('correct')});if(!correct)b.classList.add('wrong');$('#quiz-feedback').textContent=(correct?'إجابة صحيحة. ':'ليست الإجابة الصحيحة. ')+r.why;$('#next-question').classList.remove('hidden')});$('#next-question').onclick=()=>{quizIndex++;quizAnswered=false;showQuestion()}}
const subjectIcons={home:'⌂',constitution:'🏛️',politics:'🗳️',tax:'🧾',administrative:'🗂️',publicgovernance:'🏢',saved:'⭐',legal:'📚',developer:'👨‍💻'};
function subjectCount(key){if(key==='saved')return saved.size;return lessons.filter(l=>l.cat===key).length}
function renderSubjects(){const cats=['home',...[...new Set([...Object.keys(subjectNames),...lessons.map(l=>l.cat)].filter(k=>k!=='all')),'saved','legal','developer']];$('#subjects-grid').innerHTML=cats.map(key=>{const label=key==='home'?'الصفحة الرئيسية':key==='saved'?'المحفوظات':key==='legal'?'النصوص القانونية':key==='developer'?'المطور':categoryLabel(key);let detail='';if(key==='saved')detail=saved.size+' محفوظ';else if(!['developer','home','legal'].includes(key)){const total=lessons.filter(l=>l.cat===key).length,done=lessons.filter(l=>l.cat===key&&completed.has(l.id)).length;detail=`${done} / ${total} محور مكتمل`}return `<button class="subject-card" data-subject="${esc2(key)}" type="button"><span class="subject-icon">${subjectIcons[key]||'📖'}</span><span class="subject-title">${esc2(label)}</span><span class="subject-count">${detail}</span></button>`}).join('');document.querySelectorAll('[data-subject]').forEach(b=>b.onclick=()=>{const key=b.dataset.subject;if(key==='home'){ $('#subjects-dialog').close();showHome()}else if(key==='developer'){$('#subjects-dialog').close();$('#developer-dialog').showModal()}else if(key==='legal'){$('#subjects-dialog').close();openLegal()}else selectSubject(key)})}
function selectSubject(key){filter=key;document.querySelectorAll('[data-filter]').forEach(x=>x.classList.toggle('active',x.dataset.filter===key));$('#subjects-dialog').close();$('#home-dashboard').classList.add('hidden');$('#quiz-panel').classList.add('hidden');$('#quiz-area').classList.add('hidden');$('#go-home').classList.remove('hidden');$('#materials-toolbar').classList.remove('hidden');$('#materials-layout').classList.remove('hidden');render();document.querySelector('.layout').scrollIntoView({behavior:'smooth',block:'start'})}
function showHome(){ $('#materials-toolbar').classList.add('hidden');$('#materials-layout').classList.add('hidden');$('#home-dashboard').classList.remove('hidden');$('#quiz-panel').classList.remove('hidden');$('#quiz-area').classList.add('hidden');$('#go-home').classList.add('hidden');window.scrollTo({top:0,behavior:'smooth'}); }
$('#go-home').onclick=showHome;
$('#open-subjects').onclick=()=>{renderSubjects();$('#subjects-dialog').showModal()};
$('#close-subjects').onclick=()=>$('#subjects-dialog').close();
$('#close-developer').onclick=()=>$('#developer-dialog').close();
$('#close-legal').onclick=()=>$('#legal-dialog').close();
$('#start-quiz').onclick=startQuiz;render();
const DOC_TYPES={constitution:'دستور',organique:'قانون تنظيمي',loi:'قانون',decret:'مرسوم أو قرار',texte:'نص تنظيمي',jurisprudence:'اجتهاد قضائي',decision:'حكم أو قرار قضائي',convention:'اتفاقية دولية',reference:'مرجع أو كتاب',article:'مقال أو دراسة',autre:'أخرى'};
let docFavorites=new Set();
let legalFilter={q:'',category:'',type:'',onlyFav:false};
let legalUrls=null;
let offlineDocs=new Set();
async function openLegal(){
  const list=$('#legal-list');
  const docs=documents.filter(d=>d.group_key==='legal'&&d.published!==false);
  legalUrls=null;
  list.innerHTML='<p class="lead">جارٍ تحضير الملفات…</p>';
  $('#legal-dialog').showModal();
  if(window.DPSync&&window.DPSync.loadFavoriteDocIds){docFavorites=new Set(await window.DPSync.loadFavoriteDocIds());}
  try{legalUrls=docs.length&&window.DPSync?await window.DPSync.getSignedUrls(docs.map(d=>d.storage_path),'pdfs'):{};}catch(e){legalUrls={};}
  // بدون إنترنت الروابط الموقّعة لا تعمل: نستعمل النسخة المحفوظة على الجهاز إن وُجدت (الروابط الموقّعة تبقى الأولوية).
  const uid=window.DPSync&&window.DPSync.currentUserId?window.DPSync.currentUserId():null;
  offlineDocs=new Set();
  if(uid&&window.DPOffline){try{const local=await window.DPOffline.objectUrls(uid,'doc',docs.map(d=>d.storage_path));legalUrls={...local,...legalUrls};offlineDocs=new Set(await window.DPOffline.savedDocPaths(uid));}catch(e){}}
  const cats=[...new Set(docs.map(d=>d.category).filter(Boolean))].sort();
  list.innerHTML=`<div class="legal-tools"><input id="legal-search" type="search" placeholder="ابحث بالعنوان أو رقم النص أو الموضوع" value="${esc2(legalFilter.q)}"><div class="legal-filters"><select id="legal-category" aria-label="المجال"><option value="">كل المجالات</option>${cats.map(c=>`<option value="${esc2(c)}" ${legalFilter.category===c?'selected':''}>${esc2(c)}</option>`).join('')}</select><select id="legal-type" aria-label="نوع النص"><option value="">كل الأنواع</option>${Object.entries(DOC_TYPES).map(([k,v])=>`<option value="${k}" ${legalFilter.type===k?'selected':''}>${v}</option>`).join('')}</select><label class="check"><input type="checkbox" id="legal-only-fav" ${legalFilter.onlyFav?'checked':''}> المفضلة فقط</label></div></div><div id="legal-results"></div>`;
  const readFilters=()=>{legalFilter={q:$('#legal-search').value.trim(),category:$('#legal-category').value,type:$('#legal-type').value,onlyFav:$('#legal-only-fav').checked};renderLegalResults()};
  $('#legal-search').addEventListener('input',readFilters);
  ['#legal-category','#legal-type','#legal-only-fav'].forEach(sel=>$(sel).addEventListener('change',readFilters));
  renderLegalResults();
}
function renderLegalResults(){
  const box=$('#legal-results');
  if(!box)return;
  const docs=documents.filter(d=>d.group_key==='legal'&&d.published!==false);
  const q=legalFilter.q.toLowerCase();
  const items=docs.filter(d=>
    (!legalFilter.category||d.category===legalFilter.category)&&
    (!legalFilter.type||(d.doc_type||'autre')===legalFilter.type)&&
    (!legalFilter.onlyFav||docFavorites.has(d.id))&&
    (!q||[d.title,d.reference_number,d.category,d.description].some(v=>String(v||'').toLowerCase().includes(q))));
  if(!items.length){box.innerHTML='<p class="lead">لا توجد وثائق تطابق البحث.</p>';return}
  box.innerHTML=items.map(d=>{
    const url=legalUrls&&legalUrls[d.storage_path];
    const fav=docFavorites.has(d.id);
    const meta=[DOC_TYPES[d.doc_type]||'',d.category,d.reference_number?'رقم: '+d.reference_number:'',d.issued_on?'صدر: '+d.issued_on:'',d.updated_on?'محيّن: '+d.updated_on:''].filter(Boolean).join(' · ');
    const actions=[
      `<a class="primary" href="${esc2(url)}" target="_blank" rel="noopener">فتح</a>`,
      d.allow_download!==false&&url?`<a class="secondary" href="${esc2(url)}" download>تحميل PDF</a>`:'',
      d.allow_download!==false&&window.DPOffline?`<button type="button" class="secondary save-offline" data-path="${esc2(d.storage_path)}" data-doc-id="${esc2(d.id)}">${offlineDocs.has(d.storage_path)?'✓ محفوظة للقراءة بدون إنترنت':'حفظ للقراءة بدون إنترنت'}</button>`:'',
      /^https?:\/\//i.test(d.source_url||'')?`<a class="secondary" href="${esc2(d.source_url)}" target="_blank" rel="noopener">المصدر الرسمي</a>`:''
    ].join('');
    return `<section class="legal-document"><div class="card-top"><h3>${esc2(d.title)}</h3><button type="button" class="text-button fav-doc" data-doc="${esc2(d.id)}" aria-pressed="${fav}">${fav?'★ محفوظة':'☆ حفظ في المفضلة'}</button></div>${meta?`<p class="muted">${esc2(meta)}</p>`:''}<p>${esc2(d.description)}</p>${url?`<div class="legal-actions">${actions}</div><iframe title="${esc2(d.title)}" src="${esc2(url)}#toolbar=1&navpanes=0"></iframe>`:'<p>تعذر تحميل هذا الملف حالياً.</p>'}</section>`;
  }).join('');
  box.querySelectorAll('.fav-doc').forEach(b=>b.onclick=()=>toggleDocFavorite(b.dataset.doc));
  box.querySelectorAll('.save-offline').forEach(b=>b.onclick=()=>saveDocOffline(b.dataset.path,b.dataset.docId));
}
// يحفظ وثيقة على الجهاز للقراءة بدون إنترنت (حد أقصى 10 وثائق لكل طالب).
async function saveDocOffline(path,docId){
  const uid=window.DPSync&&window.DPSync.currentUserId?window.DPSync.currentUserId():null;
  const doc=documents.find(d=>d.id===docId);
  if(!uid||!doc||!window.DPOffline){alert('تعذر الحفظ المحلي على هذا المتصفح.');return}
  const url=legalUrls&&legalUrls[path];
  try{
    await window.DPOffline.saveDoc(uid,doc,url);
    offlineDocs.add(path);
    renderLegalResults();
  }catch(e){alert(e.message||'تعذر حفظ الوثيقة.')}
}
async function toggleDocFavorite(id){
  if(!window.DPSync||!window.DPSync.setDocFavorite)return;
  const on=!docFavorites.has(id);
  const ok=await window.DPSync.setDocFavorite(id,on);
  if(!ok){alert('تعذر تحديث المفضلة. تحقق من الاتصال.');return}
  if(on)docFavorites.add(id);else docFavorites.delete(id);
  renderLegalResults();
}
window.DPApp={
  setAuthed(on){authed=!!on;if(authed){render();renderSubjects();updateResumeCard();renderFlashcard();refreshNotebook();refreshExamsList()}else{completed=new Set();saved=new Set();lastLessonId=null;updateResumeCard();grid.innerHTML='';refreshNotebook();refreshExamsList()}if(window.DPForum)window.DPForum.setAuthed(authed);if(window.DPAssistant)window.DPAssistant.setAuthed(authed)},
  setContent(c){subjectNames=Object.fromEntries((c.subjects||[]).map(s=>[s.key,s.label]));lessons=c.lessons||[];quiz=c.quiz||[];documents=c.documents||[];render();updateResumeCard();renderFlashcard()},
  setLastLesson(id){lastLessonId=id||null;updateResumeCard()},
  loadProgress(done,savedIds){completed=new Set(done);saved=new Set(savedIds);render()},
  getProgress(){return{done:[...completed],saved:[...saved]}},
  getSubjects(){const seen=new Map();lessons.forEach(l=>{if(l.cat&&l.cat!=='all'&&!seen.has(l.cat))seen.set(l.cat,categoryLabel(l.cat))});return[...seen].map(([key,label])=>({key,label}))}
};
async function refreshNotebook(){
  const box=$('#student-notebook'),list=$('#notebook-list'),status=$('#notebook-status');
  if(!box||!list||!status)return;
  if(!authed||!window.DPSync||!window.DPSync.loadAllNotes){box.classList.add('hidden');list.innerHTML='';return}
  box.classList.remove('hidden');
  status.textContent='جارٍ تحميل الملاحظات…';
  const rows=await window.DPSync.loadAllNotes();
  if(rows===null){status.textContent='تعذر تحميل الملاحظات. تحقق من الاتصال.';list.innerHTML='';return}
  const items=rows.filter(r=>r.note&&r.note.trim());
  if(!items.length){status.textContent='لا توجد ملاحظات بعد. اكتب ملاحظة في أي محور.';list.innerHTML='';return}
  status.textContent=items.length+' ملاحظة';
  list.innerHTML=items.map(r=>{
    const l=lessons.find(x=>x.id===r.lesson_id);
    const text=r.note.trim();
    return `<li><button type="button" class="notebook-item" data-lesson="${esc2(r.lesson_id)}"><strong>${esc2(l?l.title:'محور غير متوفر')}</strong><span>${esc2(text.slice(0,90))}${text.length>90?'…':''}</span></button></li>`;
  }).join('');
  list.querySelectorAll('.notebook-item').forEach(b=>b.onclick=()=>{if(l_exists(b.dataset.lesson))openLesson(b.dataset.lesson)});
}
function l_exists(id){return lessons.some(x=>x.id===id)}

// ---- Exams (QCM, timed) ----
let examState=null,examTimer=null;
function examErrorText(e){
  const m=String((e&&(e.message||e.code))||'');
  if(/not_approved/.test(m))return 'حسابك بانتظار التفعيل أو لا يملك صلاحية الوصول.';
  if(/attempts_exhausted/.test(m))return 'استنفدت عدد المحاولات المسموح لهذا الامتحان.';
  if(/exam_not_found/.test(m))return 'هذا الامتحان غير متاح.';
  if(/not_authenticated/.test(m))return 'انتهت الجلسة. أعد تسجيل الدخول.';
  if(/attempt_not_open/.test(m))return 'هذه المحاولة مغلقة. افتح الامتحان من جديد.';
  if(/Failed to fetch|network/i.test(m))return 'تعذر الاتصال بالخادم.';
  return window.DPErr?window.DPErr.text(e):'تعذر تنفيذ العملية.';
}
async function refreshExamsList(){
  const box=$('#student-exams'),list=$('#exams-list'),status=$('#exams-status');
  if(!box||!list||!status)return;
  if(!authed||!window.DPSync||!window.DPSync.loadExams){box.classList.add('hidden');list.innerHTML='';return}
  box.classList.remove('hidden');
  const exams=await window.DPSync.loadExams();
  if(exams===null){status.textContent='تعذر تحميل الامتحانات.';list.innerHTML='';return}
  if(!exams.length){status.textContent='لا توجد امتحانات منشورة بعد.';list.innerHTML='';return}
  status.textContent=exams.length+' امتحان';
  list.innerHTML=exams.map(x=>`<li><button type="button" class="notebook-item" data-exam="${esc2(x.id)}"><strong>${esc2(x.title)}</strong><span>${x.duration_minutes} دقيقة${x.description?' · '+esc2(x.description):''}</span></button></li>`).join('');
  list.querySelectorAll('[data-exam]').forEach(b=>b.onclick=()=>openExam(b.dataset.exam));
}
async function openExam(id){
  const dlg=$('#exam-dialog'),form=$('#exam-form'),status=$('#exam-status'),result=$('#exam-result'),submitBtn=$('#exam-submit');
  stopExamTimer();
  examState=null;
  result.innerHTML='';form.innerHTML='';status.textContent='جارٍ تحضير الامتحان…';
  $('#exam-timer').textContent='';submitBtn.disabled=true;submitBtn.classList.remove('hidden');
  dlg.showModal();
  const r=await window.DPSync.startExam(id);
  if(r.error){status.textContent=examErrorText(r.error);return}
  const d=r.data||{};
  const questions=d.questions||[];
  const left=await window.DPSync.examSecondsLeft(d.attempt_id);
  if(left===null){status.textContent='تعذر قراءة وقت الامتحان من الخادم. أعد فتح الامتحان.';return}
  examState={attemptId:d.attempt_id,questions,deadline:performance.now()+left*1000,submitting:false};
  $('#exam-title').textContent=d.title||'الامتحان';
  form.innerHTML=questions.length?questions.map((q,i)=>`<fieldset class="exam-q"><legend>${i+1}. ${esc2(q.question)}</legend>${q.options.map((o,j)=>`<label class="exam-option"><input type="radio" name="q_${esc2(q.id)}" value="${j}"> ${esc2(o)}</label>`).join('')}</fieldset>`).join(''):'<p class="muted">لا توجد أسئلة في هذا الامتحان.</p>';
  status.textContent='';
  submitBtn.disabled=false;
  tickExamTimer();
  examTimer=setInterval(tickExamTimer,1000);
}
function stopExamTimer(){if(examTimer){clearInterval(examTimer);examTimer=null}}
function tickExamTimer(){
  if(!examState)return;
  const left=Math.max(0,Math.floor((examState.deadline-performance.now())/1000));
  $('#exam-timer').textContent='الوقت المتبقي: '+String(Math.floor(left/60)).padStart(2,'0')+':'+String(left%60).padStart(2,'0');
  if(left<=0){stopExamTimer();submitExam(true)}
}
async function submitExam(auto){
  if(!examState||examState.submitting)return;
  examState.submitting=true;
  const status=$('#exam-status'),submitBtn=$('#exam-submit'),form=$('#exam-form'),result=$('#exam-result');
  submitBtn.disabled=true;
  status.textContent=auto?'انتهى الوقت، جارٍ تسليم إجاباتك…':'جارٍ التسليم…';
  const answers=examState.questions.map(q=>{const c=form.querySelector('input[name="q_'+q.id+'"]:checked');return {question_id:q.id,chosen:c?Number(c.value):null}});
  const r=await window.DPSync.submitExam(examState.attemptId,answers);
  if(r.error){status.textContent=examErrorText(r.error);examState.submitting=false;submitBtn.disabled=false;return}
  const d=r.data||{};
  stopExamTimer();
  $('#exam-timer').textContent='';
  submitBtn.classList.add('hidden');
  form.querySelectorAll('input').forEach(i=>i.disabled=true);
  if(d.error==='time_expired'){
    status.textContent='انتهى وقت الامتحان قبل التسليم، ولم تُحسب هذه المحاولة.';
    examState=null;
    refreshExamsList();
    return;
  }
  status.textContent='';
  const byId=new Map((d.results||[]).map(x=>[x.question_id,x]));
  const qs=examState.questions;
  result.innerHTML='<h3>نتيجتك: '+Number(d.score||0)+' من '+Number(d.total||0)+'</h3>'+qs.map((q,i)=>{
    const x=byId.get(q.id);
    if(!x)return '';
    const ok=x.chosen!==null&&x.chosen===x.correct;
    const mine=x.chosen===null?'لم تُجب':(ok?'✓ إجابتك صحيحة':'✗ إجابتك: '+esc2(q.options[x.chosen]));
    return `<section class="legal-document"><p><strong>${i+1}. ${esc2(q.question)}</strong></p><p>${mine}</p><p class="muted">الإجابة الصحيحة: ${esc2(q.options[x.correct])}</p>${x.explanation?`<p>${esc2(x.explanation)}</p>`:''}</section>`;
  }).join('');
  examState=null;
  refreshExamsList();
}
$('#exam-submit').onclick=()=>submitExam(false);
$('#close-exam').onclick=()=>{stopExamTimer();examState=null;$('#exam-dialog').close()};

