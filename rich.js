/* Outils المحتوى الغني: تنظيف HTML قبل الحفظ والعرض، وروابط الصور الموقّعة.
   يُستعمل في الموقع العام وفي لوحة التحكم. */
(function () {
  'use strict';

  // Tags allowed in lesson content, with the attributes kept on each.
  const ALLOWED = {
    P: [], BR: [], H2: [], H3: [], H4: [], STRONG: [], B: [], EM: [], I: [], U: [],
    UL: [], OL: [], LI: [], BLOCKQUOTE: [], DIV: [], SPAN: [],
    A: ['href', 'title'],
    TABLE: [], THEAD: [], TBODY: [], TR: [],
    TH: ['colspan', 'rowspan'], TD: ['colspan', 'rowspan'],
    IMG: ['alt', 'src', 'data-path']
  };
  // Removed together with their content.
  const DROP = ['SCRIPT', 'STYLE', 'IFRAME', 'OBJECT', 'EMBED', 'SVG', 'MATH', 'TEMPLATE', 'NOSCRIPT',
    'FORM', 'INPUT', 'BUTTON', 'TEXTAREA', 'SELECT', 'LINK', 'META', 'VIDEO', 'AUDIO'];
  const PATH_RE = /^[A-Za-z0-9_\-/.]+$/;
  // A storage path: no traversal, no leading slash.
  const validPath = (p) => PATH_RE.test(p) && !p.includes('..') && !p.startsWith('/');

  function walk(parent) {
    Array.from(parent.childNodes).forEach((n) => {
      if (n.nodeType === 3) return;               // text
      if (n.nodeType !== 1) { n.remove(); return; } // comments and others
      const tag = n.tagName;

      if (DROP.includes(tag)) { n.remove(); return; }

      if (!(tag in ALLOWED)) {
        // Unknown tag: keep its text and children, drop the tag itself.
        walk(n);
        const frag = document.createDocumentFragment();
        while (n.firstChild) frag.appendChild(n.firstChild);
        n.replaceWith(frag);
        return;
      }

      Array.from(n.attributes).forEach((a) => {
        if (!ALLOWED[tag].includes(a.name)) n.removeAttribute(a.name);
      });

      if (tag === 'A') {
        const href = n.getAttribute('href') || '';
        if (!/^(https?:|mailto:)/i.test(href)) n.removeAttribute('href');
        n.setAttribute('target', '_blank');
        n.setAttribute('rel', 'noopener noreferrer');
      }

      if (tag === 'IMG') {
        if (n.hasAttribute('data-path')) {
          // Stored images: the link is created at display time, never stored.
          if (!validPath(n.getAttribute('data-path'))) { n.remove(); return; }
          n.removeAttribute('src');
        } else if (!/^https:\/\//i.test(n.getAttribute('src') || '')) {
          n.remove();
          return;
        }
      }

      if (tag === 'TH' || tag === 'TD') {
        ['colspan', 'rowspan'].forEach((k) => {
          if (n.hasAttribute(k) && !/^\d{1,2}$/.test(n.getAttribute(k))) n.removeAttribute(k);
        });
      }

      walk(n);
    });
  }

  // Returns safe HTML. The template element is inert: nothing loads or runs while cleaning.
  function sanitize(html) {
    const tpl = document.createElement('template');
    tpl.innerHTML = String(html || '');
    walk(tpl.content);
    return tpl.innerHTML;
  }

  // Storage paths used by the images in a piece of content.
  function imagePaths(html) {
    const tpl = document.createElement('template');
    tpl.innerHTML = String(html || '');
    return Array.from(tpl.content.querySelectorAll('img[data-path]'))
      .map((img) => img.getAttribute('data-path'))
      .filter((p) => validPath(p));
  }

  // Sets src on stored images from a { path: signedUrl } map.
  function resolveImages(root, urlMap) {
    root.querySelectorAll('img[data-path]').forEach((img) => {
      const url = urlMap[img.getAttribute('data-path')];
      if (url) img.setAttribute('src', url);
      else img.setAttribute('alt', img.getAttribute('alt') || 'تعذر تحميل الصورة');
    });
  }

  const esc = (v) => String(v == null ? '' : v).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  // Builds editable HTML from the older structured lesson fields (non-destructive: used only to pre-fill the editor).
  function legacyToHtml(l) {
    const parts = [];
    if (l.intro) parts.push(`<p>${esc(l.intro)}</p>`);
    (l.sections || []).forEach((s) => {
      parts.push(`<h3>${esc(s[0])}</h3><ul>${(s[1] || []).map((x) => `<li>${esc(x)}</li>`).join('')}</ul>`);
    });
    if (l.problem) parts.push(`<h4>الإشكالية المقترحة</h4><p>${esc(l.problem)}</p>`);
    if ((l.questions || []).length) parts.push(`<h4>أسئلة للمراجعة</h4><ul>${l.questions.map((q) => `<li>${esc(q)}</li>`).join('')}</ul>`);
    if (l.takeaway) parts.push(`<h4>خلاصة المحور</h4><p>${esc(l.takeaway)}</p>`);
    return parts.join('\n');
  }

  // Random UUID v4 for quiz sessions (crypto.randomUUID needs a secure context, with a fallback).
  function uuid() {
    if (window.crypto && crypto.randomUUID) return crypto.randomUUID();
    const b = new Uint8Array(16);
    if (window.crypto && crypto.getRandomValues) crypto.getRandomValues(b);
    else for (let i = 0; i < 16; i++) b[i] = Math.floor(Math.random() * 256);
    b[6] = (b[6] & 0x0f) | 0x40; b[8] = (b[8] & 0x3f) | 0x80;
    const h = Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');
    return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
  }

  window.DPRich = { sanitize, imagePaths, resolveImages, legacyToHtml, uuid, esc };
})();
