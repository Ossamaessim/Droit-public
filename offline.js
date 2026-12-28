/* التخزين المحلي للقراءة بدون إنترنت (المرحلة 1).
   - الدروس والصور والوثائق المختارة تُحفظ في IndexedDB وليس في localStorage.
   - كل السجلات مرتبطة بمعرّف المستخدم، فلا يختلط محتوى حسابين على نفس المتصفح.
   - لا يُحفظ أي توكن هنا، ولا ردود API خاصة بالمستخدم (الملاحظات والنتائج لا تُحفظ محلياً في هذه المرحلة). */
(function () {
  const DB_NAME = 'droit-public-offline';
  const DB_VERSION = 1;
  const MAX_DOCS = 10;
  const SEP = '|';
  let dbPromise = null;

  function openDb() {
    if (!dbPromise) {
      dbPromise = new Promise((resolve, reject) => {
        if (!('indexedDB' in window)) { reject(new Error('IndexedDB غير متاح في هذا المتصفح.')); return; }
        const req = indexedDB.open(DB_NAME, DB_VERSION);
        req.onupgradeneeded = () => {
          const db = req.result;
          // content: المفتاح = معرّف المستخدم. files: المفتاح = معرّف المستخدم|النوع|المسار.
          if (!db.objectStoreNames.contains('content')) db.createObjectStore('content');
          if (!db.objectStoreNames.contains('files')) db.createObjectStore('files');
        };
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => { dbPromise = null; reject(req.error); };
        req.onblocked = () => { dbPromise = null; reject(new Error('قاعدة التخزين المحلية مغلقة في نافذة أخرى.')); };
      });
    }
    return dbPromise;
  }

  const fileKey = (uid, kind, path) => uid + SEP + kind + SEP + path;
  const docPrefix = (uid) => uid + SEP + 'doc' + SEP;

  // يقرأ سجلاً واحداً أو يكتبه في معاملة قصيرة.
  async function single(store, mode, makeRequest) {
    const db = await openDb();
    return new Promise((resolve, reject) => {
      const t = db.transaction(store, mode);
      const req = makeRequest(t.objectStore(store));
      let result;
      req.onsuccess = () => { result = req.result; };
      t.oncomplete = () => resolve(result);
      t.onerror = () => reject(t.error);
      t.onabort = () => reject(t.error || new Error('تم إلغاء عملية التخزين المحلي.'));
    });
  }

  // يحذف كل السجلات التي يطابق مفتاحها الشرط (يُستعمل للمسح).
  async function deleteWhere(predicate) {
    const db = await openDb();
    return new Promise((resolve, reject) => {
      const t = db.transaction(['content', 'files'], 'readwrite');
      ['content', 'files'].forEach((name) => {
        const req = t.objectStore(name).openCursor();
        req.onsuccess = () => {
          const cursor = req.result;
          if (!cursor) return;
          if (predicate(String(cursor.key))) cursor.delete();
          cursor.continue();
        };
      });
      t.oncomplete = () => resolve();
      t.onerror = () => reject(t.error);
      t.onabort = () => reject(t.error || new Error('تم إلغاء المسح.'));
    });
  }

  const isOwnedBy = (uid) => (k) => k === uid || k.startsWith(uid + SEP);

  // ---- المحتوى (الدروس والاختبارات والوثائق المعروضة) ----
  async function saveContent(uid, content) {
    await single('content', 'readwrite', (s) => s.put({ savedAt: Date.now(), content }, uid));
  }

  async function loadContent(uid) {
    const record = await single('content', 'readonly', (s) => s.get(uid));
    return record ? record.content : null;
  }

  async function hasContent(uid) {
    return (await loadContent(uid)) !== null;
  }

  // ---- الملفات (وثائق PDF وصور الدروس) ----
  async function getRecord(uid, kind, path) {
    return single('files', 'readonly', (s) => s.get(fileKey(uid, kind, path)));
  }

  async function putFile(uid, kind, path, blob, meta) {
    await single('files', 'readwrite', (s) => s.put({ blob, savedAt: Date.now(), ...meta }, fileKey(uid, kind, path)));
  }

  async function docCount(uid) {
    const keys = await single('files', 'readonly', (s) => s.getAllKeys(IDBKeyRange.bound(docPrefix(uid), docPrefix(uid) + '\uffff')));
    return (keys || []).length;
  }

  // قائمة مسارات الوثائق المحفوظة لهذا المستخدم (لعرض حالة الزر).
  async function savedDocPaths(uid) {
    const db = await openDb();
    return new Promise((resolve, reject) => {
      const out = [];
      const prefix = docPrefix(uid);
      const t = db.transaction('files', 'readonly');
      const req = t.objectStore('files').openCursor(IDBKeyRange.bound(prefix, prefix + '\uffff'));
      req.onsuccess = () => {
        const cursor = req.result;
        if (!cursor) return;
        out.push(String(cursor.key).slice(prefix.length));
        cursor.continue();
      };
      t.oncomplete = () => resolve(out);
      t.onerror = () => reject(t.error);
    });
  }

  // يحفظ وثيقة PDF محلياً. يحترم allow_download ويطبّق الحد الأقصى للوثائق.
  async function saveDoc(uid, doc, url) {
    if (!uid) throw new Error('يجب تسجيل الدخول أولاً.');
    if (doc.allow_download === false) throw new Error('هذه الوثيقة غير متاحة للتحميل.');
    if (!url) throw new Error('تعذر الوصول إلى الملف الآن. تحقق من الاتصال ثم حاول مجدداً.');
    const existing = await getRecord(uid, 'doc', doc.storage_path);
    if (!existing && (await docCount(uid)) >= MAX_DOCS) {
      throw new Error('وصلت إلى الحد الأقصى: ' + MAX_DOCS + ' وثائق للقراءة بدون إنترنت. احذف وثيقة لتحفظ أخرى.');
    }
    const res = await fetch(url);
    if (!res.ok) throw new Error('تعذر تحميل الملف من الخادم.');
    const blob = await res.blob();
    await putFile(uid, 'doc', doc.storage_path, blob, { title: doc.title || '' });
    if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});
  }

  async function deleteDoc(uid, path) {
    await single('files', 'readwrite', (s) => s.delete(fileKey(uid, 'doc', path)));
  }

  // يحفظ صور الدروس التي لم تُحفظ بعد. urls = { مسار: رابط موقّع }.
  async function saveImages(uid, urls) {
    for (const path of Object.keys(urls || {})) {
      const existing = await getRecord(uid, 'img', path);
      if (existing) continue;
      try {
        const res = await fetch(urls[path]);
        if (!res.ok) continue;
        await putFile(uid, 'img', path, await res.blob(), {});
      } catch (e) {
        // صورة واحدة لا توقف الباقي.
      }
    }
  }

  // يعيد روابط محلية (blob:) للملفات المحفوظة، ليمكن عرضها بدون إنترنت.
  async function objectUrls(uid, kind, paths) {
    const out = {};
    for (const path of paths || []) {
      const rec = await getRecord(uid, kind, path);
      if (rec && rec.blob) out[path] = URL.createObjectURL(rec.blob);
    }
    return out;
  }

  // ---- المسح ----
  // تسجيل الخروج: نمسح كل شيء على هذا المتصفح.
  async function wipeAll() {
    const db = await openDb();
    await new Promise((resolve, reject) => {
      const t = db.transaction(['content', 'files'], 'readwrite');
      t.objectStore('content').clear();
      t.objectStore('files').clear();
      t.oncomplete = () => resolve();
      t.onerror = () => reject(t.error);
    });
  }

  // تبديل الحساب: نمسح بيانات أي مستخدم آخر ونُبقي على بيانات المستخدم الحالي.
  async function keepOnly(uid) {
    const keep = isOwnedBy(uid);
    await deleteWhere((k) => !keep(k));
  }

  window.DPOffline = {
    MAX_DOCS,
    saveContent, loadContent, hasContent,
    saveDoc, deleteDoc, savedDocPaths, docCount,
    saveImages, objectUrls,
    wipeAll, keepOnly
  };
})();
