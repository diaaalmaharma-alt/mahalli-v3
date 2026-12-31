// يستقبل الإشعارات والتطبيق مغلق. لا يخزّن ملفات التطبيق، فلا يؤخر التحديثات.
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', event => event.waitUntil(self.clients.claim()));
self.addEventListener('push', event => {
  let note = {};
  try { note = event.data.json(); } catch (e) { /* رسالة فارغة: نعرض الاسم فقط */ }
  event.waitUntil(self.registration.showNotification(note.title || 'محلّي برو', {
    body: note.body || '', icon: 'icons/foam-192.png', badge: 'icons/foam-192.png', dir: 'rtl', lang: 'ar',
    tag: note.number ? 'order-' + note.number : undefined, data: { number: note.number || null }
  }));
});
self.addEventListener('notificationclick', event => {
  event.notification.close();
  const number = event.notification.data?.number;
  event.waitUntil((async () => {
    const open = (await self.clients.matchAll({ type: 'window', includeUncontrolled: true }))[0];
    if (open) { await open.focus(); return open.postMessage({ note: true, number }); }
    return self.clients.openWindow('./#note' + (number ? '-' + number : ''));
  })());
});
