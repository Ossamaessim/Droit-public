/* المساعد القانوني للطلبة. الحد اليومي والصلاحيات يُفرضان في الخادم، وليس هنا. */
(function () {
  'use strict';
  const $ = (s) => document.querySelector(s);
  let history = [];
  let topic = '';   // آخر سؤال واضح الموضوع، لفهم أسئلة المتابعة مثل «وما اختصاصاتها؟»

  // سؤال قصير أو يحيل على ما سبق: نرسل معه موضوع المحادثة حتى يبحث في المكان الصحيح
  function withTopic(question) {
    const words = question.split(/\s+/).length;
    const followUp = words <= 3 || /^(و|ف)(ما|هل|كيف|لماذا|متى|من)/.test(question) || /(اختصاصاتها|اختصاصاته|صلاحياتها|صلاحياته|دورها|دوره|شروطها|شروطه|أنواعها|أنواعه)/.test(question);
    if (followUp && topic) return `${question} (بخصوص: ${topic})`.slice(0, 400);
    topic = question;
    return question;
  }

  function bubble(kind, text) {
    const div = document.createElement('div');
    div.className = 'chat-msg chat-' + kind;
    div.textContent = text;
    $('#chat-log').appendChild(div);
    div.scrollIntoView({ block: 'nearest' });
    return div;
  }

  async function send(event) {
    event.preventDefault();
    const input = $('#chat-input'), btn = $('#chat-send');
    const question = input.value.trim();
    if (question.length < 3 || btn.disabled) return;
    btn.disabled = true;
    bubble('user', question);
    const reply = bubble('bot', 'جارٍ البحث في النصوص…');
    const r = await window.DPSync.askAssistant(withTopic(question), history);
    btn.disabled = false;
    if (r.error) { reply.textContent = r.error; return; }
    input.value = '';
    reply.textContent = r.data.answer;
    if (r.data.sources && r.data.sources.length) {
      const list = document.createElement('small');
      list.textContent = 'المصادر:\n' + r.data.sources.map((s, i) => `[${i + 1}] ${s.title}` + (s.page ? ` — ص ${s.page}` : "")).join('\n');
      reply.appendChild(list);
    }
    if (typeof r.data.remaining === 'number') $('#chat-remaining').textContent = `بقي لك ${r.data.remaining} من 10 أسئلة اليوم.`;
    history = history.concat({ role: 'user', content: question }, { role: 'assistant', content: r.data.answer }).slice(-4);
  }

  function reset() {
    history = [];
    topic = '';
    $('#chat-log').replaceChildren();
  }

  window.DPAssistant = {
    setAuthed(on) {
      $('#student-assistant').classList.toggle('hidden', !on);
      if (!on) { reset(); $('#chat-remaining').textContent = ''; $('#assistant-dialog').close(); }
    }
  };

  $('#open-assistant').onclick = () => $('#assistant-dialog').showModal();
  $('#close-assistant').onclick = () => $('#assistant-dialog').close();
  $('#chat-new').onclick = reset;
  $('#chat-form').addEventListener('submit', send);
})();
