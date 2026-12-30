const APP_VERSION = '31';
// إذا خلط المتصفح ملفات قديمة مع جديدة (بعد تحديث) نعيد التحميل مرة واحدة
(() => {
  const page = document.querySelector('meta[name="app-version"]')?.content;
  const css = getComputedStyle(document.documentElement).getPropertyValue('--v').replace(/["'\s]/g, '');
  if (page === APP_VERSION && STRINGS_VERSION === APP_VERSION && css === APP_VERSION) return;
  const key = 'reload-' + APP_VERSION + '-' + page;
  if (!sessionStorage.getItem(key)) {
    sessionStorage.setItem(key, '1');
    location.replace(location.pathname + '?r=' + Date.now() + location.hash);
  } else document.getElementById('msg').textContent = 'يجري تحديث التطبيق. أعد فتح الصفحة بعد دقائق. / Updating. Please reopen in a few minutes.';
  throw new Error('version mismatch');
})();

// لازم نقرأ الرابط قبل أن تمسح مكتبة Supabase محتواه
const startHash = location.hash, appUrl = location.origin + location.pathname;
let recovering = startHash.includes('type=recovery');
const db = supabase.createClient('https://niuakmzrqlnacwntjljd.supabase.co', 'sb_publishable_ze0AS0f4H37TJIlyk9Ri0Q_IlnNL36M');

/* ===== الصلاحيات: مكان واحد. الحماية الحقيقية في قاعدة البيانات (RLS)، وهذا لترتيب الشاشة فقط ===== */
const ROLE_PERMISSIONS = {
  owner: ['createOrder', 'viewOrders', 'editOrder', 'deletePhotos', 'eraseCustomer', 'viewEdits', 'cancelOrder', 'editPrices', 'viewFinance', 'recordMoney', 'manageStaff', 'inviteStaff', 'shopSettings'],
  staff: ['createOrder', 'viewOrders', 'editOrder']
};
const BLOCKED_WHEN_EXPIRED = ['createOrder', 'editPrices', 'inviteStaff', 'recordMoney'];
const can = action => !!shop && ROLE_PERMISSIONS[shop.role].includes(action) && !(shop.expired && BLOCKED_WHEN_EXPIRED.includes(action));
const VIEWS = { new: 'createOrder', orders: 'viewOrders', prices: 'editPrices', finance: 'viewFinance', staff: 'manageStaff', settings: 'shopSettings' };

/* ===== الاشتراك: للعرض فقط. حد الموظفين ومدة التجربة في قاعدة البيانات ===== */
const PLAN_PRICES = { basic: 5, plus: 10 }; // دينار في الشهر
const CONTACT_EMAIL = 'mahallipro@gmail.com';
// رقم واتساب واسم كليك من قاعدة البيانات (يكتبهما المدير من شاشته)، وليسا في الشيفرة
let contact = { whatsapp: '', cliq: '' };
async function loadContact() {
  const { data } = await db.from('app_contact').select('whatsapp, cliq').maybeSingle();
  if (data) contact = data;
}
const priceOf = plan => PLAN_PRICES[plan] + ' ' + currency();
const contactLink = write => { const text = inArabic(write); return contact.whatsapp ? wa(contact.whatsapp, text) : `mailto:${CONTACT_EMAIL}?body=${encodeURIComponent(text)}`; };
let subPlan = null; // null: النافذة مغلقة
function openSubscribe() { subPlan = subPlan ? null : shop.shops.plan === 'plus' ? 'plus' : 'basic'; drawSubscribe(); }
function pickPlan(plan) { subPlan = plan; drawSubscribe(); }
function drawSubscribe() {
  $('subscribe').hidden = !subPlan;
  if (!subPlan) return;
  const price = priceOf(subPlan);
  $('subscribe').innerHTML = `<b>${t('subscribe')}</b>
    <div class="tabs" style="grid-template-columns:repeat(2,1fr)">${Object.keys(PLAN_PRICES).map(p => `<button class="${p === subPlan ? 'on' : ''}" onclick="pickPlan('${p}')">${t('plan_' + p)}<br>${priceOf(p)}</button>`).join('')}</div>
    <small>${t('plan_desc_' + subPlan)}</small>
    ${contact.cliq ? `<span>${t('pay_to', { price })}</span><div class="sum"><b id="cliqname" dir="ltr">${esc(contact.cliq)}</b><button class="alt" onclick="copyCliq()">${t('copy')}</button></div>` : ''}
    <a class="wa" target="_blank" rel="noopener" href="${esc(contactLink(() => t('subscribe_message', { shop: shop.shops.name, plan: t('plan_' + subPlan), price: priceOf(subPlan) })))}">${t(contact.whatsapp ? 'send_whatsapp' : 'send_email')}</a>
    <small>${t('subscribe_note')}</small>`;
}
async function copyCliq() {
  try { await navigator.clipboard.writeText(contact.cliq); say(t('copied')); }
  catch (e) { getSelection().selectAllChildren($('cliqname')); } // نحدد الاسم لينسخه المستخدم بنفسه
}

/* ===== البيانات الافتراضية ===== */
// معرّفات الأقسام محفوظة في قاعدة البيانات، فلا تتغير. التسمية المعروضة من ملف النصوص
const CARPETS = 'سجاد';
const CATEGORIES = { 'ملابس': 'cat_clothes', [CARPETS]: 'cat_carpets', 'كنب': 'cat_sofas', 'سيارات': 'cat_cars' };
const catName = id => t(CATEGORIES[id]);
// رسوم صغيرة للأصناف: حسب الاسم، وإلا حسب القسم. لا يوجد رمز جاهز للسجاد فرسمناه
const CARPET_ICON = '<svg viewBox="0 0 32 24" aria-hidden="true"><path d="M3 1v22M29 1v22" stroke="#f59e0b" stroke-width="3" stroke-dasharray="1.5 1.5"/><rect x="5" y="2" width="22" height="20" rx="1" fill="#be123c"/><rect x="8" y="5" width="16" height="14" fill="none" stroke="#fde68a" stroke-width="1.5"/><path d="M16 7l5 5-5 5-5-5z" fill="#fde68a"/></svg>';
const CAT_ICONS = { 'ملابس': '👔', [CARPETS]: CARPET_ICON, 'كنب': '🛋️', 'سيارات': '🚗' };
const ITEM_ICONS = [[/بنطلون|بنطال|جينز/, '👖'], [/بدلة|جاكيت|معطف/, '🧥'], [/فستان|عباءة|عباية|ثوب/, '👗'], [/بلوزة|تيشيرت/, '👕'], [/حذاء|بوط/, '👟'],
  [/حرام|بطانية|لحاف|شرشف|مخدة|فرشة/, '🛏️'], [/ستارة|برداية|ستائر/, '🪟'], [/دفع رباعي|جيب|باص/, '🚙'], [/VIP/i, '✨']];
const itemIcon = (name, cat) => (ITEM_ICONS.find(([p]) => p.test(name)) || [])[1] || CAT_ICONS[cat] || '';
// أسعار تجريبية للمحل الذي لم يحفظ أسعاره بعد
const DEFAULTS = {
  items: [['قميص',0.75,'ملابس'],['بنطلون',1,'ملابس'],['بدلة',3,'ملابس'],['عباءة',2,'ملابس'],
    ['مقعد كنب',4,'كنب'],['كنبة ثلاثة مقاعد',11,'كنب'],['كنب زاوية',18,'كنب'],
    ['غسيل سيارة صغيرة',3,'سيارات'],['غسيل سيارة دفع رباعي',4,'سيارات'],['غسيل VIP',8,'سيارات']].map(([name, price, cat]) => ({ name, price, cat })),
  rate: 1.25, // سعر متر السجاد
  sizes: [[2,3],[3,4],[4,4],[4,5]]
};

/* ===== إعدادات البلد: كل ما يخص الأردن هنا. لاحقاً تصبح إعدادات لكل محل ===== */
const REGION = {
  countryCode: '962',   // مفتاح الدولة
  trunkPrefix: '0',     // الصفر الذي يُكتب محلياً قبل الرقم
  mobileStart: '7',     // أول رقم في الموبايل بعد الصفر
  mobileLength: 9,      // طول الموبايل دون الصفر (07XXXXXXXX = 10 خانات)
  currency: { ar: 'د.أ', en: 'JOD' },
  decimals: 2,          // قاعدة البيانات تحفظ خانتين. عملة بثلاث خانات تحتاج تعديل SQL
  timeZone: 'Asia/Amman', // دوال SQL تستعمل التوقيت نفسه
  utcOffset: '+03:00'
};
const localMobile = REGION.trunkPrefix + REGION.mobileStart;
Object.assign(TEXT_VARS, {
  mobilePrefix: localMobile,
  mobileDigits: REGION.trunkPrefix.length + REGION.mobileLength,
  phoneExample: localMobile.padEnd(REGION.trunkPrefix.length + REGION.mobileLength, 'X')
});

/* ===== اللغة: لكل جهاز على حدة. رسائل الزبائن بالعربية دائماً ===== */
const currency = () => REGION.currency[LANG];
function setLang(lang) { LANG = lang; TEXT_VARS.currency = currency(); }
try { setLang(localStorage.getItem('lang') === 'en' ? 'en' : 'ar'); } catch (e) { setLang('ar'); }
function inArabic(write) { const old = LANG; setLang('ar'); try { return write(); } finally { setLang(old); } }
// أسماء الأصناف تُحفظ بالعربية. بالإنجليزية نعرض الاسم الذي كتبه المالك، أو ترجمة الأصناف الشائعة
const ITEM_EN = { 'قميص': 'Shirt', 'بنطلون': 'Trousers', 'بنطال': 'Trousers', 'جينز': 'Jeans', 'بدلة': 'Suit', 'عباءة': 'Abaya', 'عباية': 'Abaya', 'فستان': 'Dress', 'ثوب': 'Thobe', 'دشداشة': 'Thobe', 'جاكيت': 'Jacket', 'معطف': 'Coat', 'بلوزة': 'Blouse', 'تيشيرت': 'T-shirt', 'تنورة': 'Skirt', 'حذاء': 'Shoes', 'بوط': 'Shoes', 'شماغ': 'Shemagh',
  'حرام': 'Blanket', 'بطانية': 'Blanket', 'لحاف': 'Duvet', 'شرشف': 'Bed sheet', 'مخدة': 'Pillow', 'فرشة': 'Mattress', 'ستارة': 'Curtain', 'برداية': 'Curtain',
  'مقعد كنب': 'Sofa seat', 'كنبة ثلاثة مقاعد': '3-seat sofa', 'كنب زاوية': 'Corner sofa', 'غسيل سيارة صغيرة': 'Small car wash', 'غسيل سيارة دفع رباعي': 'SUV wash', 'غسيل VIP': 'VIP wash' };
const itemName = name => LANG === 'ar' ? name : catalog.items.find(x => x.name === name)?.en || ITEM_EN[name] || name;
const lineName = x => LANG === 'ar' ? x.name : x.l && x.w ? carpetName(x.l, x.w) : itemName(x.name);
const customerName = name => name === STRINGS.ar.erased_name ? t('erased_name') : name;

/* ===== أدوات ===== */
const $ = id => document.getElementById(id);
const say = text => $('msg').textContent = text;
$('msg').onclick = () => say('');
const fail = (key, error) => say(t(key, { reason: errText(error) }));
const show = id => (document.body.classList.toggle('wide', id === 'home' || id === 'admin'), ['auth','recover','newshop','pending','home','admin']).forEach(s => $(s).hidden = s !== id);
const round = v => Math.round(v * 100) / 100;
const money = v => v.toFixed(REGION.decimals) + ' ' + currency();
const esc = v => String(v).replace(/[&<>"']/g, c => '&#' + c.charCodeAt(0) + ';');
// التاريخ بتوقيت الجهاز بصيغة YYYY-MM-DD
const day = (plus = 0) => { const d = new Date(); d.setDate(d.getDate() + plus); return d.toLocaleDateString('en-CA'); };
const shopToday = () => new Date().toLocaleDateString('en-CA', { timeZone: REGION.timeZone });
const dmy = d => d.split('-').reverse().join('/');
// أرقام فقط (حتى لو كُتبت بالعربية)
const digits = v => v.replace(/[٠-٩]/g, c => c.charCodeAt(0) - 1632).replace(/\D/g, '');
// الصيغة الدولية لواتساب والاتصال، مهما كانت طريقة كتابة الرقم
function intl(phone) {
  const { countryCode: code, trunkPrefix: trunk, mobileStart, mobileLength } = REGION;
  let n = digits(phone).replace(/^00/, '');
  if (trunk && n.startsWith(trunk)) n = code + n.slice(trunk.length);
  if (n.startsWith(code + trunk)) n = code + n.slice(code.length + trunk.length);
  if (n.length === mobileLength && n.startsWith(mobileStart)) n = code + n;
  return n;
}
// رقم موبايل محلي: الطول مضبوط تماماً. غير ذلك (أرضي أو أجنبي): طول معقول
function validPhone(phone) {
  const n = intl(phone), { countryCode: code, mobileStart, mobileLength } = REGION;
  return n.startsWith(code + mobileStart) ? n.length === code.length + mobileLength : n.length >= 9 && n.length <= 15;
}
const waCustomer = (phone, write) => wa(phone, inArabic(write)); // رسالة تصل إلى شخص خارج التطبيق
const wa = (phone, text) => 'https://wa.me/' + intl(phone) + '?text=' + encodeURIComponent(text);
// رسالة عادية (SMS) لمن لا يستعمل واتساب. الصيغة ?& تعمل على آيفون وأندرويد
const sms = (phone, text) => `sms:+${intl(phone)}?&body=${encodeURIComponent(text)}`;
const contactRow = (phone, text) => `<div class="contacts"><a href="tel:+${intl(phone)}">📞 ${t('call')}</a><a class="notify" target="_blank" rel="noopener" href="${esc(wa(phone, text))}">💬 ${t('whatsapp')}</a><a class="sms" href="${esc(sms(phone, text))}">✉️ ${t('sms')}</a></div>`;
const itemLine = x => t('item_line', { name: lineName(x), qty: x.qty });
// القطع التي تدخل المحل وتخرج منه (ملابس وسجاد). الطلبات القديمة لا تحفظ القسم، فنعرفه من اسم الصنف
const PIECE_CATS = ['ملابس', CARPETS];
const pieces = items => round(items.reduce((a, x) => {
  const c = x.cat || (x.l ? CARPETS : (catalog.items.find(i => i.name === x.name) || DEFAULTS.items.find(i => i.name === x.name))?.cat);
  return PIECE_CATS.includes(c) ? a + +x.qty : a;
}, 0));
// ما يُكتب على قطعة القماش التي تُكبس على السجادة: الاسم ورقم الطلب
const carpetCount = items => round(items.reduce((a, x) => x.cat === CARPETS || x.l ? a + +x.qty : a, 0));
const clothLabel = o => carpetCount(o.items) > 0
  ? `<small>${t('cloth_hint', { n: carpetCount(o.items) })}</small><b><bdi>${esc(o.customer_name)}</bdi> <bdi>${o.number}</bdi></b>` : '';
const piecesLine = items => pieces(items) > 0 ? t('pieces', { n: pieces(items) }) : '';
// رسائل المحل: النص الذي كتبه المالك في الإعدادات، وإلا النص الأصلي
const message = (key, vars) => fillText(shop.shops.messages?.[key === 'ready_message' ? 'ready' : key] || STRINGS.ar[key], vars);
const receiptLink = o => waCustomer(o.customer_phone, () => message('receipt', { shop: shop.shops.name, id: o.number, name: o.customer_name,
  items: [...o.items.map(itemLine), piecesLine(o.items)].filter(Boolean).join('\n'), total: money(+o.total), paid: money(+o.paid),
  rest: money(round(o.total - o.paid)), due: o.due_date ? dmy(o.due_date) : '-' }));
// إيصال مختصر للرسالة العادية: الرسالة العربية الطويلة تُحسب عدة رسائل
const receiptSms = o => sms(o.customer_phone, inArabic(() => t('receipt_sms', { shop: shop.shops.name, id: o.number, total: money(+o.total), rest: money(round(o.total - o.paid)), due: o.due_date ? dmy(o.due_date) : '-' })));
function translatePage() {
  document.querySelectorAll('[data-t]').forEach(el => el.textContent = t(el.dataset.t));
  document.querySelectorAll('[data-ph]').forEach(el => el.placeholder = t(el.dataset.ph));
  document.title = t('app_title');
  document.documentElement.lang = LANG; document.documentElement.dir = LANG === 'ar' ? 'rtl' : 'ltr';
  $('version').textContent = t('version', { v: APP_VERSION });
  $('lang').textContent = t('switch_short'); $('lang').setAttribute('aria-label', t('switch_lang'));
}

/* ===== الحساب والمحل ===== */
let shop, cat = 'ملابس', qty = {}, carpets = {}, catalog, draft;

async function refresh() {
  const { data: { session } } = await db.auth.getSession();
  if (!session) return show('auth');
  if (recovering) return show('recover');
  // الزر للترتيب فقط. الحماية الحقيقية داخل دوال قاعدة البيانات
  const admin = (await db.rpc('is_admin')).data === true;
  document.querySelectorAll('.adm').forEach(b => b.hidden = !admin);
  const { data, error } = await db.from('members').select('role, shop_id, shops(name, active_until, plan, owner_name, phone, messages)').maybeSingle();
  if (error) return fail('fail_shop', error);
  if (!data) return show('newshop');
  const until = data.shops.active_until;
  if (data.role === 'owner') await loadContact();
  if (!until) {
    $('pendingname').textContent = data.shops.name;
    $('pendingcontact').hidden = data.role !== 'owner';
    $('pendingcontact').href = contactLink(() => t('activate_message', { shop: data.shops.name }));
    return show('pending');
  }
  const prices = await db.from('catalogs').select('data').eq('shop_id', data.shop_id).maybeSingle();
  // إذا تعذرت قراءة الأسعار نتوقف، حتى لا يُحسب طلب بأسعار خاطئة
  if (prices.error) return fail('fail_prices', prices.error);
  const days = Math.round((Date.parse(until) - Date.parse(shopToday())) / 86400000);
  shop = { ...data, days, expired: days < 0 };
  useCatalog(prices.data ? prices.data.data : DEFAULTS);
  $('title').textContent = shop.shops.name;
  show('home');
  applyPermissions();
  cleanPhotos();
}

function applyPermissions() {
  for (const [name, action] of Object.entries(VIEWS)) $('nav' + name).hidden = !can(action);
  $('newcode').hidden = !can('inviteStaff');
  const owner = shop.role === 'owner', trial = shop.shops.plan === 'trial';
  $('banner').hidden = !(shop.expired || (owner && (trial || shop.days <= 7)));
  // الأسعار وطريقة التواصل للمالك فقط، عند قرب الانتهاء أو بعده
  $('banner').innerHTML = (shop.expired ? t(trial ? 'banner_trial_over' : 'banner_expired')
    : shop.days === 0 ? t(trial ? 'banner_trial_last' : 'banner_last_day') : t(trial ? 'banner_trial' : 'banner_days', { days: shop.days }))
    + (owner ? `<br><button onclick="openSubscribe()">${t('subscribe')}</button>` : '');
  subPlan = null; drawSubscribe();
  $('planinfo').textContent = t('plan_info', { plan: t('plan_' + shop.shops.plan) }) + (shop.shops.plan === 'basic' ? ' ' + t('plan_basic_limit') : '');
  if (!can('createOrder')) view('orders');
}

async function run(btn, action) {
  btn.disabled = true; say('');
  try {
    const { error } = await action();
    if (error) fail('error', error);
    else await refresh();
  } catch (e) { say(t('offline')); }
  btn.disabled = false;
}

let currentView = 'new';
function view(name) {
  currentView = name;
  say('');
  for (const v of Object.keys(VIEWS)) {
    $(v + 'view').hidden = v !== name;
    $('nav' + v).className = v === name ? '' : 'off';
  }
  if (name === 'new' && !dueChanged) resetDue();
  if (name === 'orders') load();
  if (name === 'finance') { finWindow = finForm = paying = null; finance(); }
  if (name === 'staff') { $('codebox').hidden = true; staffList(); }
  if (name === 'settings') settings();
  if (name === 'prices') { draft = structuredClone(catalog); editor(); }
}

$('lang').onclick = () => {
  setLang(LANG === 'ar' ? 'en' : 'ar');
  try { localStorage.setItem('lang', LANG); } catch (e) { /* تبقى لهذه الجلسة */ }
  say(''); translatePage(); drawTags(); drawNewPhotos(); draw();
  if (shop) { applyPermissions(); if (!$('home').hidden) view(currentView); }
  if (!$('admin').hidden) { adminList(); drawIncome(); }
};
const creds = () => ({ email: $('email').value.trim(), password: $('pass').value });
$('login').onclick = e => run(e.target, () => db.auth.signInWithPassword(creds()));
$('signup').onclick = e => {
  if (creds().password.length < 8) return say(t('password_short'));
  run(e.target, async () => {
    const res = await db.auth.signUp({ ...creds(), options: { emailRedirectTo: appUrl } });
    if (!res.error && !res.data.session) say(t('check_email_confirm'));
    return res;
  });
};
$('forgot').onclick = e => {
  const { email } = creds();
  if (!email) return say(t('reset_needs_email'));
  run(e.target, async () => {
    const res = await db.auth.resetPasswordForEmail(email, { redirectTo: appUrl });
    if (!res.error) say(t('reset_sent'));
    return res;
  });
};
$('setpass').onclick = e => {
  const password = $('newpass').value;
  if (password.length < 8) return say(t('password_short'));
  if (password !== $('newpass2').value) return say(t('password_mismatch'));
  run(e.target, async () => {
    const res = await db.auth.updateUser({ password });
    if (!res.error) { recovering = false; $('newpass').value = $('newpass2').value = ''; say(t('password_changed')); }
    return res;
  });
};
$('create').onclick = e => {
  const name = $('shopname').value.trim();
  const owner = $('ownername').value.trim(), phone = digits($('ownerphone').value);
  if (!name) return say(t('need_shop_name'));
  if (!owner) return say(t('need_owner'));
  if (!phone || !validPhone(phone)) return say(t('need_phone'));
  run(e.target, () => db.rpc('create_shop', { shop_name: name, owner_name: owner, owner_phone: intl(phone) }));
};
$('join').onclick = e => {
  const code = $('invite').value.trim();
  if (!code) return say(t('need_code'));
  run(e.target, () => db.rpc('join_shop', { invite_code: code }));
};
$('recheck').onclick = e => run(e.target, async () => ({}));

/* ===== الطلب الجديد ===== */
function useCatalog(c) {
  catalog = {
    items: c.items.map(x => ({ name: String(x.name), price: +x.price, cat: String(x.cat), ...(x.en && { en: String(x.en) }) })),
    rate: +c.rate,
    sizes: c.sizes.map(([l, w]) => [+l, +w])
  };
  qty = {}; carpets = {};
  draw();
}
const carpetName = (l, w) => t('carpet_name', { l, w });
const savedCarpet = (l, w) => inArabic(() => carpetName(l, w)); // الاسم المحفوظ في الطلب عربي دائماً
function addCarpet(l, w, n = 1) {
  const key = l + 'x' + w, count = (carpets[key]?.qty || 0) + n;
  if (count > 0) carpets[key] = { l, w, qty: count }; else delete carpets[key];
  draw();
}
function addCustom() {
  const l = round(+$('len').value), w = round(+$('wid').value);
  if (!(l > 0 && w > 0)) return say(t('need_carpet_size'));
  say(''); addCarpet(l, w);
}
function bill() {
  const items = catalog.items.map(({ name, price, cat }, i) => ({ name, price, cat, qty: qty[i] || 0 })).filter(x => x.qty > 0)
    .concat(Object.values(carpets).map(c => ({ name: savedCarpet(c.l, c.w), cat: CARPETS, price: round(c.l * c.w * catalog.rate), qty: c.qty, l: c.l, w: c.w })));
  const sub = round(items.reduce((a, x) => a + round(x.price * x.qty), 0));
  const discount = Math.min(sub, Math.max(0, round(+$('disc').value || 0)));
  const total = round(sub - discount);
  const paid = Math.min(total, Math.max(0, round(+$('paid').value || 0)));
  return { items, discount, total, paid };
}
function totals() {
  const b = bill();
  $('lines').innerHTML = b.items.map(x => `<div class="sum"><span>${esc(itemLine(x))} ${x.l ? `<button class="alt" style="padding:0 10px" aria-label="${t('decrease')}" onclick="addCarpet(${x.l},${x.w},-1)">−</button>` : ''}</span><span>${money(round(x.price * x.qty))}</span></div>`).join('')
    + (b.discount ? `<div class="sum"><span>${t('discount')}</span><span>${money(b.discount)}</span></div>` : '')
    + (b.paid ? `<div class="sum"><span>${t('remaining')}</span><span>${money(round(b.total - b.paid))}</span></div>` : '');
  if (piecesLine(b.items)) $('lines').innerHTML += `<div class="sum"><b>${piecesLine(b.items)}</b></div>`;
  $('total').textContent = money(b.total);
  $('bill').hidden = !b.items.length;
}
function setQty(i, v) { qty[i] = Math.max(0, round(+v || 0)); draw(); }
function draw() {
  $('tabs').innerHTML = Object.keys(CATEGORIES).map(c => `<button class="${c === cat ? 'on' : ''}" onclick="cat='${c}';draw()"><i>${CAT_ICONS[c]}</i>${catName(c)}</button>`).join('');
  $('items').innerHTML = catalog.items.map(({ name, price, cat: c }, i) => c !== cat ? '' : `<div class="item"><span><i aria-hidden="true">${itemIcon(name, c)}</i>${esc(itemName(name))}<small>${money(price)}</small></span><span class="qty"><button onclick="setQty(${i},(qty[${i}]||0)+1)">+</button><input type="number" min="0" step="any" aria-label="${t('quantity')}" value="${qty[i] || 0}" onchange="setQty(${i},this.value)"><button class="alt" onclick="setQty(${i},(qty[${i}]||0)-1)">−</button></span></div>`).join('');
  if (cat === CARPETS) $('items').innerHTML = catalog.sizes.map(([l, w]) => `<div class="item"><span><i aria-hidden="true">${CARPET_ICON}</i>${carpetName(l, w)}<small>${money(round(l * w * catalog.rate))}</small></span><span class="qty"><button onclick="addCarpet(${l},${w})">${t('add')}</button></span></div>`).join('')
    + `<b>${t('custom_size')}</b><div class="item custom"><input id="len" type="number" min="0" step="any" placeholder="${t('length')}"><input id="wid" type="number" min="0" step="any" placeholder="${t('width')}"><button onclick="addCustom()">${t('add_plain')}</button></div>`;
  totals();
}
$('disc').oninput = $('paid').oninput = totals;
let dueChanged = false;
function resetDue() { dueChanged = false; $('due').min = day(); $('due').value = day(2); }
$('due').onchange = () => dueChanged = true;
$('save').onclick = async () => {
  const name = $('cname').value.trim(), phone = digits($('cphone').value), b = bill(), due = $('due').value;
  say('');
  if (!name || !phone) return say(t('need_customer'));
  if (!validPhone(phone)) return say(t('need_phone'));
  if (!b.items.length) return say(t('need_items'));
  if (!due || due < day()) return say(t('need_due'));
  $('save').disabled = true;
  try {
    const { data, error } = await db.from('orders').insert({ shop_id: shop.shop_id, customer_name: name, customer_phone: phone, due_date: due, pay_method: $('method').value, tags: [...newTags], note: $('note').value.trim(), ...b }).select('id, number').single();
    if (error) fail('fail_save_order', error);
    else {
      $('wa').href = receiptLink({ number: data.number, customer_name: name, customer_phone: phone, due_date: due, ...b });
      $('sms').href = receiptSms({ number: data.number, customer_phone: phone, due_date: due, ...b });
      $('sent').hidden = false;
      $('label').innerHTML = clothLabel({ number: data.number, customer_name: name, ...b });
      $('label').hidden = !$('label').innerHTML;
      qty = {}; carpets = {}; newTags.clear(); drawTags(); ['cname', 'cphone', 'disc', 'paid', 'note'].forEach(id => $(id).value = '');
      $('method').value = 'cash'; clearCustomer(); resetDue(); draw();
      const queue = newPhotos; newPhotos = []; drawNewPhotos();
      if (queue.length) say(t('uploading'));
      const failed = await uploadPhotos(data.id, queue.map(p => p.blob));
      queue.forEach(p => URL.revokeObjectURL(p.url));
      say(t(failed ? 'order_saved_no_photos' : 'order_saved', { id: data.number }));
    }
  } catch (e) { say(t('offline')); }
  $('save').disabled = false;
};

/* ===== زبون سابق: يظهر أثناء كتابة الاسم أو الهاتف، ولمسة واحدة تعبئ الخانتين ===== */
let custLatest = 0, custTimer, custFound = [];
function clearCustomer() { clearTimeout(custTimer); custLatest++; custFound = []; $('cust').innerHTML = ''; $('cust').hidden = true; }
async function customerOrders(filterBy) {
  const { data, error } = await filterBy(db.from('orders').select('customer_name, customer_phone, total, paid, status').eq('shop_id', shop.shop_id).neq('status', 'cancelled').neq('customer_phone', ''))
    .order('id', { ascending: false }).limit(200);
  return error ? [] : data;
}
function customerTyping(event) {
  clearCustomer();
  $('label').hidden = true; // بدأ طلب جديد
  const byPhone = event.target.id === 'cphone', num = digits($('cphone').value), name = $('cname').value.trim();
  if (byPhone ? num.length < 4 : name.length < 2) return;
  custTimer = setTimeout(async () => {
    const mine = ++custLatest;
    try {
      const rows = await customerOrders(q => byPhone ? q.like('customer_phone', `%${phoneCore(num)}%`) : q.filter('customer_name', 'imatch', loose(name)));
      if (mine !== custLatest) return;
      // الأحدث أولاً، ورقم واحد لكل زبون
      const seen = new Set();
      custFound = rows.filter(o => !seen.has(intl(o.customer_phone)) && seen.add(intl(o.customer_phone))).slice(0, 4);
      $('cust').hidden = !custFound.length;
      $('cust').innerHTML = custFound.map((o, i) => `<button type="button" class="chip" onclick="pickCustomer(${i})">${esc(o.customer_name)} · <bdi>${esc(o.customer_phone)}</bdi></button>`).join('');
    } catch (e) { /* مجرد مساعدة: لا نوقف الطلب بسببها */ }
  }, 300);
}
async function pickCustomer(i) {
  const { customer_name, customer_phone } = custFound[i];
  clearCustomer();
  $('cname').value = customer_name; $('cphone').value = customer_phone;
  const mine = ++custLatest;
  try {
    const rows = (await customerOrders(q => q.like('customer_phone', `%${phoneCore(digits(customer_phone))}`))).filter(o => intl(o.customer_phone) === intl(customer_phone));
    if (mine !== custLatest || !rows.length) return;
    const debt = sum(rows.filter(o => o.status === 'delivered').map(o => o.total - o.paid));
    $('cust').hidden = false;
    $('cust').innerHTML = `<span>${t('known_customer', { count: rows.length })}</span>${debt > 0 ? ` <b class="bad">${t('customer_debt', { amount: money(debt) })}</b>` : ''}`;
  } catch (e) { /* كما سبق */ }
}
$('cname').oninput = $('cphone').oninput = customerTyping;

/* ===== ملاحظات الطلب ===== */
// تُحفظ الرموز في قاعدة البيانات، والتسمية من ملف النصوص
const TAGS = ['urgent', 'delivery', 'packing', 'stain'];
const tagButtons = (chosen, action) => TAGS.map(k => `<button type="button" class="chip${chosen.has(k) ? ' on' : ''}" aria-pressed="${chosen.has(k)}" onclick="${action}('${k}')">${t('tag_' + k)}</button>`).join('');
const flip = (set, k) => set.has(k) ? set.delete(k) : set.add(k);
let newTags = new Set(), editing = null; // editing: الطلب المفتوح لتعديل ملاحظاته
function drawTags() { $('tags').innerHTML = tagButtons(newTags, 'toggleNewTag'); }
function toggleNewTag(k) { flip(newTags, k); drawTags(); }
function editNotes(id) {
  const o = orders.find(x => x.id === id);
  editing = editing?.id === id ? null : { id, tags: new Set(o.tags || []), note: o.note || '' };
  list();
}
function toggleEditTag(k) { flip(editing.tags, k); list(); }
async function saveNotes() {
  if (await change(editing.id, { tags: [...editing.tags], note: editing.note.trim() })) editing = null;
}
const notesView = o => (o.tags?.length ? `<div class="chips">${o.tags.map(k => `<span class="tag ${k}">${t('tag_' + k)}</span>`).join('')}</div>` : '')
  + (o.note ? `<p class="note">${esc(o.note)}</p>` : '');
const notesEditor = o => editing?.id !== o.id ? '' : `<div class="chips">${tagButtons(editing.tags, 'toggleEditTag')}</div>
    <input maxlength="300" aria-label="${t('note_input')}" placeholder="${t('note_input')}" value="${esc(editing.note)}" oninput="editing.note=this.value">
    <button onclick="saveNotes()">${t('save_notes')}</button>`;

/* ===== صور الطلب ===== */
const BUCKET = 'order-photos', MAX_PHOTOS = 5, KEEP_PHOTO_DAYS = 60, URL_SECONDS = 3600;
let newPhotos = []; // صور الطلب الجديد قبل حفظه: { blob, url }
// تصغير الصورة قبل الرفع. imageOrientation يحافظ على اتجاه صورة الهاتف
async function shrink(file) {
  const image = await createImageBitmap(file, { imageOrientation: 'from-image' });
  const scale = Math.min(1, 1280 / Math.max(image.width, image.height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(image.width * scale); canvas.height = Math.round(image.height * scale);
  canvas.getContext('2d').drawImage(image, 0, 0, canvas.width, canvas.height);
  image.close();
  const blob = await new Promise(done => canvas.toBlob(done, 'image/jpeg', 0.7));
  if (!blob) throw new Error('image');
  return blob;
}
const photoInput = action => `<label class="photo-add">📷 ${t('add_photo')}<input type="file" accept="image/*" capture="environment" onchange="${action}"></label>`;
function drawNewPhotos() {
  $('newphotos').innerHTML = newPhotos.map((p, i) => `<span class="photo"><img src="${p.url}" alt="${t('photo')}"><button type="button" aria-label="${t('delete')}" onclick="dropNewPhoto(${i})">✕</button></span>`).join('')
    + (newPhotos.length < MAX_PHOTOS ? photoInput('addNewPhoto(this)') : '');
}
function dropNewPhoto(i) { URL.revokeObjectURL(newPhotos.splice(i, 1)[0].url); drawNewPhotos(); }
async function addNewPhoto(input) {
  const file = input.files[0];
  if (!file) return;
  say('');
  try { const blob = await shrink(file); newPhotos.push({ blob, url: URL.createObjectURL(blob) }); }
  catch (e) { say(t('bad_photo')); }
  drawNewPhotos();
}
// ترجع عدد الصور التي لم تُرفع. الطلب محفوظ قبلها، فلا يضيع بسبب صورة
async function uploadPhotos(orderId, blobs) {
  let failed = 0;
  for (const blob of blobs) {
    try {
      const path = `${shop.shop_id}/${orderId}/${crypto.randomUUID()}.jpg`;
      const up = await db.storage.from(BUCKET).upload(path, blob, { contentType: 'image/jpeg' });
      const row = up.error ? up : await db.from('order_photos').insert({ shop_id: shop.shop_id, order_id: orderId, path });
      if (row.error) failed++;
    } catch (e) { failed++; }
  }
  return failed;
}
async function addPhoto(input, id) {
  const file = input.files[0];
  if (!file) return;
  let blob;
  try { blob = await shrink(file); } catch (e) { return say(t('bad_photo')); }
  say(t('uploading')); input.disabled = true;
  const failed = await uploadPhotos(id, [blob]);
  await load();
  say(failed ? t('photo_failed') : '');
}
async function deletePhoto(id, photoId) {
  if (!confirm(t('confirm_photo_delete'))) return;
  say('');
  const { path } = orders.find(o => o.id === id).order_photos.find(p => p.id === photoId);
  const file = await db.storage.from(BUCKET).remove([path]);
  const { error } = file.error ? file : await db.from('order_photos').delete().eq('id', photoId);
  if (error) return fail('fail_save_change', error);
  load();
}
// روابط مؤقتة: المخزن خاص، والرابط ينتهي بعد ساعة
const photoUrls = {};
const freshUrl = path => photoUrls[path]?.until > Date.now() ? photoUrls[path].url : '';
async function loadPhotos(o) {
  const paths = (o.order_photos || []).map(p => p.path).filter(path => !freshUrl(path));
  if (!paths.length) return;
  try {
    const { data, error } = await db.storage.from(BUCKET).createSignedUrls(paths, URL_SECONDS);
    if (error) return;
    data.forEach(d => { if (d.signedUrl) photoUrls[d.path] = { url: d.signedUrl, until: Date.now() + (URL_SECONDS - 300) * 1000 }; });
    if ($('photos' + o.id)) $('photos' + o.id).innerHTML = photosView(o);
  } catch (e) { /* تبقى علامة الصورة، وتُعاد المحاولة عند فتح البطاقة */ }
}
function photosView(o) {
  const list = o.order_photos || [];
  return list.map(p => {
    const url = esc(freshUrl(p.path));
    return `<span class="photo">${url ? `<a href="${url}" target="_blank" rel="noopener"><img src="${url}" alt="${t('photo')}" loading="lazy"></a>` : '<span class="wait">📷</span>'}${can('deletePhotos') ? `<button type="button" aria-label="${t('delete')}" onclick="deletePhoto(${o.id},${p.id})">✕</button>` : ''}</span>`;
  }).join('') + (isOpen(o) && list.length < MAX_PHOTOS ? photoInput(`addPhoto(this,${o.id})`) : '');
}
// جهاز المالك يحذف مرة في اليوم صور الطلبات التي أُغلقت منذ 60 يوماً
async function cleanPhotos() {
  if (!can('deletePhotos')) return;
  const key = 'photos-cleaned-' + shop.shop_id;
  try {
    if (localStorage.getItem(key) === day()) return;
    const { data, error } = await db.from('order_photos').select('id, path, orders!inner(closed_at)')
      .lt('orders.closed_at', new Date(Date.now() - KEEP_PHOTO_DAYS * 86400000).toISOString()).limit(100);
    if (error) return;
    if (data.length) {
      const file = await db.storage.from(BUCKET).remove(data.map(p => p.path));
      if (file.error) return;
      await db.from('order_photos').delete().in('id', data.map(p => p.id));
    }
    if (data.length < 100) localStorage.setItem(key, day());
  } catch (e) { /* نعيد المحاولة في الفتح القادم */ }
}

/* ===== الطلبات ===== */
// الملغاة تظهر لمن يملك صلاحية الإلغاء
const filters = () => ['active', 'delivered', ...(can('cancelOrder') ? ['cancelled'] : [])];
const isOpen = o => o.status === 'received' || o.status === 'ready';
const inFilter = o => filter === 'active' ? isOpen(o) : o.status === filter;
// الرقم دون مفتاح الدولة ولا الصفر، فيطابق كل طرق كتابته
function phoneCore(num) {
  let phone = num.replace(/^00/, '');
  if (phone.startsWith(REGION.countryCode)) phone = phone.slice(REGION.countryCode.length);
  if (phone.startsWith(REGION.trunkPrefix)) phone = phone.slice(REGION.trunkPrefix.length);
  return phone || num;
}
let filter = 'active', orders = [], searching = '', latest = 0, timer;
// نمط بحث للأسماء: لا يفرّق بين ا أ إ آ، ولا ة ه، ولا ى ي
const loose = v => v.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/[اأإآ]/g, '[اأإآ]').replace(/[ةه]/g, '[ةه]').replace(/[ىي]/g, '[ىي]');
async function load() {
  const mine = ++latest, term = $('search').value.trim();
  $('list').textContent = t('loading');
  const base = () => db.from('orders').select('*, order_photos(id, path)').eq('shop_id', shop.shop_id);
  // النشطة: الأقرب موعداً (والمتأخر) أولاً. غيرها: الأحدث أولاً
  const top = q => (!term && filter === 'active' ? q.order('due_date', { ascending: true, nullsFirst: false }) : q)
    .order('id', { ascending: false }).limit(!term && filter === 'active' ? 200 : 100);
  const num = digits(term);
  let query = base(), exact = null; // exact: الطلب المطابق رقمه، يظهر أولاً
  if (!term) query = filter === 'active' ? query.in('status', ['received', 'ready']) : query.eq('status', filter);
  else if (/^#?[0-9٠-٩\s+-]+$/.test(term) && num) {
    // # أو خانة واحدة: رقم طلب فقط. خانتان أو 3: رقم طلب أو آخر الهاتف. أكثر: رقم طلب أو أي جزء من الهاتف
    if (term.startsWith('#') || num.length < 2) query = query.eq('number', num);
    else {
      const phone = phoneCore(num);
      query = query.like('customer_phone', num.length < 4 ? `%${num}` : `%${phone}%`);
      if (num.length < 16) exact = base().eq('number', num);
    }
  } else query = query.filter('customer_name', 'imatch', loose(term));
  const [main, first] = await Promise.all([top(query), exact && top(exact)]);
  const error = main.error || first?.error;
  const data = error ? [] : [...(first?.data || []), ...main.data.filter(o => !first?.data.some(f => f.id === o.id))];
  if (mine !== latest) return; // وصلت نتيجة أقدم من آخر بحث
  if (error) { $('list').textContent = ''; return fail('fail_orders', error); }
  searching = term; orders = data; list();
}
$('search').oninput = () => { clearTimeout(timer); timer = setTimeout(load, 300); };
function list() {
  $('filters').style.gridTemplateColumns = `repeat(${filters().length},1fr)`;
  $('filters').innerHTML = filters().map(k => `<button class="${k === filter ? 'on' : ''}" onclick="filter='${k}';list();load()">${t('filter_' + k)}</button>`).join('');
  $('filters').hidden = !!searching;
  $('list').innerHTML = orders.filter(o => searching || inFilter(o)).map(card).join('')
    || t(searching ? 'no_results' : 'no_orders');
  orders.filter(o => opened.has(o.id)).forEach(loadPhotos);
}
// البطاقة مختصرة، والتفاصيل تظهر باللمس. لا نعيد رسم القائمة حتى لا تضيع اختيارات البطاقة
const opened = new Set();
function toggleCard(id) {
  opened.has(id) ? opened.delete(id) : opened.add(id);
  const el = $('order' + id), isOpen = el.classList.toggle('open', opened.has(id));
  el.querySelector('.who').setAttribute('aria-expanded', isOpen);
  if (isOpen) loadPhotos(orders.find(o => o.id === id));
}
// زر الاسم لا يحتاج onclick خاصاً به: ضغطته تصل إلى البطاقة، ووجود الاثنين يفتحها ويغلقها معاً
function cardTap(event, id) {
  if (!event.target.closest('a, button:not(.who), input, select, label, .details')) toggleCard(id);
}
// "تسليم وقبض" يبدّل صف الأزرار باختيار طريقة الدفع، دون نافذة تأكيد
let paying = null;
function askPay(id) { paying = id; list(); }
function payRest(id, method) {
  const o = orders.find(x => x.id === id);
  paying = null; list();
  change(id, { ...(o.status !== 'delivered' && { status: 'delivered' }), paid: +o.total, pay_method: method }, true);
}
/* إلغاء الطلب: للمالك، بسبب إجباري. لا يُمسح شيء */
let cancelling = null;
function askCancel(id) { cancelling = id && { id, reason: '', refund: '' }; list(); }
function cancelBox(o) {
  if (!can('cancelOrder') || o.status === 'cancelled') return '';
  if (cancelling?.id !== o.id) return `<button class="alt danger" onclick="askCancel(${o.id})">${t('cancel_order')}</button>`;
  const option = (value, key) => `<option value="${value}"${cancelling.refund === value ? ' selected' : ''}>${t(key)}</option>`;
  return `<div class="cancel-box">
    <input maxlength="300" aria-label="${t('cancel_reason')}" placeholder="${t('cancel_reason')}" value="${esc(cancelling.reason)}" oninput="cancelling.reason=this.value">
    ${+o.paid > 0 ? `<label>${t('refund_question', { amount: money(+o.paid) })}<select onchange="cancelling.refund=this.value">${option('', 'refund_choose')}${option('cash', 'refund_cash')}${option('cliq', 'refund_cliq')}${option('no', 'refund_no')}</select></label>` : ''}
    <div class="pay"><button class="danger" onclick="cancelOrder()">${t('confirm_cancel')}</button><button class="alt" onclick="askCancel(null)">${t('keep_order')}</button></div></div>`;
}
async function cancelOrder() {
  const { id, reason, refund } = cancelling, o = orders.find(x => x.id === id);
  say('');
  if (!reason.trim()) return say(t('need_reason'));
  if (+o.paid > 0 && !refund) return say(t('need_refund'));
  const { error } = await db.rpc('cancel_order', { order_id: id, reason: reason.trim(), refund: refund === 'cash' || refund === 'cliq' ? refund : null });
  if (error) return fail('fail_cancel', error);
  cancelling = null; say(t('cancelled_done', { id: o.number })); load();
}
/* تعديل الطلب النشط: الاسم والهاتف والأصناف والخصم. القاعدة تحسب المجموع وتحفظ نسخة قبل وبعد */
let fixing = null;
function askEdit(id) {
  const o = id && orders.find(x => x.id === id);
  fixing = o ? { id, name: o.customer_name, phone: o.customer_phone, discount: +o.discount, refund: '', add: '',
    lines: o.items.map(x => ({ ...x, price: +x.price, qty: +x.qty })) } : null;
  if (o) { editing = cancelling = paying = null; }
  list();
}
function fixTotal() {
  const sub = round(fixing.lines.reduce((a, x) => a + round(x.price * x.qty), 0));
  return round(sub - Math.min(sub, Math.max(0, round(fixing.discount))));
}
// نحدّث المجموع وحده أثناء الكتابة، حتى لا يضيع التركيز من الخانة
function fixSum() {
  const o = orders.find(x => x.id === fixing.id), total = fixTotal(), back = round(o.paid - total);
  const option = (value, key) => `<option value="${value}"${fixing.refund === value ? ' selected' : ''}>${t(key)}</option>`;
  return `<div class="sum"><span>${t('new_total')}</span><b>${money(total)}</b></div>`
    + (+o.paid > 0 && back <= 0 ? `<div class="sum"><span>${t('remaining')}</span><b>${money(-back || 0)}</b></div>` : '')
    + (back <= 0 ? '' : can('cancelOrder')
      ? `<label class="bad">${t('refund_diff', { amount: money(back) })}<select onchange="fixing.refund=this.value">${option('', 'refund_choose')}${option('cash', 'cash')}${option('cliq', 'cliq')}</select></label>`
      : `<p class="bad">${t('err_below_paid')}</p>`);
}
function fixInput(key, value) { fixing[key] = key === 'discount' ? +value || 0 : value; $('fixsum').innerHTML = fixSum(); }
function fixQty(i, value) { fixing.lines[i].qty = Math.max(0, round(+value || 0)); $('fixsum').innerHTML = fixSum(); }
function fixStep(i, by) {
  const x = fixing.lines[i];
  x.qty = round(x.qty + by);
  if (!(x.qty > 0)) fixing.lines.splice(i, 1);
  list();
}
function fixAdd(value) {
  fixing.add = value === 'custom' ? 'custom' : '';
  let x;
  if (value.startsWith('i')) x = { ...catalog.items[+value.slice(1)] };
  if (value.startsWith('s')) x = carpetLine(...catalog.sizes[+value.slice(1)]);
  if (x) fixPush(x);
  list();
}
const carpetLine = (l, w) => ({ name: savedCarpet(l, w), cat: CARPETS, price: round(l * w * catalog.rate), l, w });
function fixPush(x) {
  const same = fixing.lines.find(y => y.name === x.name && y.price === x.price);
  if (same) same.qty = round(same.qty + 1); else fixing.lines.push({ ...x, qty: 1 });
}
function fixCarpet() {
  const l = round(+$('fixlen').value), w = round(+$('fixwid').value);
  if (!(l > 0 && w > 0)) return say(t('need_carpet_size'));
  say(''); fixing.add = ''; fixPush(carpetLine(l, w)); list();
}
function editBox(o) {
  if (!can('editOrder') || !isOpen(o)) return '';
  if (fixing?.id !== o.id) return `<button class="alt" onclick="askEdit(${o.id})">${t('edit_order')}</button>`;
  const group = (label, options) => options && `<optgroup label="${label}">${options}</optgroup>`;
  const options = Object.keys(CATEGORIES).map(c => group(catName(c), c === CARPETS
    ? catalog.sizes.map(([l, w], i) => `<option value="s${i}">${carpetName(l, w)} (${money(round(l * w * catalog.rate))})</option>`).join('') + `<option value="custom"${fixing.add ? ' selected' : ''}>${t('custom_size')}</option>`
    : catalog.items.map((x, i) => x.cat === c ? `<option value="i${i}">${esc(itemName(x.name))} (${money(x.price)})</option>` : '').join(''))).join('');
  return `<div class="fix-box"><b>${t('edit_order')}</b>
    <input maxlength="200" aria-label="${t('customer_name')}" placeholder="${t('customer_name')}" value="${esc(fixing.name)}" oninput="fixing.name=this.value">
    <input type="tel" dir="ltr" aria-label="${t('phone_label')}" placeholder="${t('phone_short')}" value="${esc(fixing.phone)}" oninput="fixing.phone=this.value">
    ${fixing.lines.map((x, i) => `<div class="fix-line"><span>${esc(lineName(x))}<small>${money(x.price)}</small></span><span class="qty"><button aria-label="${t('increase')}" onclick="fixStep(${i},1)">+</button><input type="number" min="0" step="any" aria-label="${t('quantity')}" value="${x.qty}" oninput="fixQty(${i},this.value)"><button class="alt" aria-label="${t('decrease')}" onclick="fixStep(${i},-1)">−</button></span></div>`).join('')}
    <select aria-label="${t('add_line')}" onchange="fixAdd(this.value)"><option value="">${t('add_line')}</option>${options}</select>
    ${fixing.add ? `<div class="pay"><input id="fixlen" type="number" min="0" step="any" placeholder="${t('length')}"><input id="fixwid" type="number" min="0" step="any" placeholder="${t('width')}"><button onclick="fixCarpet()">${t('add_plain')}</button></div>` : ''}
    <label>${t('discount_input')}<input type="number" min="0" step="0.25" value="${fixing.discount || ''}" oninput="fixInput('discount',this.value)"></label>
    <div id="fixsum">${fixSum()}</div>
    <div class="pay"><button onclick="saveEdit(this)">${t('save_edit')}</button><button class="alt" onclick="askEdit(null)">${t('keep_order')}</button></div></div>`;
}
async function saveEdit(btn) {
  const f = fixing, o = orders.find(x => x.id === f.id), name = f.name.trim(), phone = digits(f.phone);
  const lines = f.lines.filter(x => x.qty > 0);
  say('');
  if (!name || !phone) return say(t('need_customer'));
  // رقم قديم لم يتغير لا يمنع حفظ باقي التعديل
  if (phone !== o.customer_phone && !validPhone(phone)) return say(t('need_phone'));
  if (!lines.length) return say(t('need_items'));
  const below = fixTotal() < +o.paid;
  if (below && !can('cancelOrder')) return say(t('err_below_paid'));
  if (below && !f.refund) return say(t('need_refund_method'));
  btn.disabled = true;
  try {
    const { data, error } = await db.rpc('edit_order', { order_id: f.id, new_name: name, new_phone: phone, new_items: lines, new_discount: round(f.discount), refund: below ? f.refund : null });
    if (!error) { fixing = null; delete histories[f.id]; await load(); return say(t('edit_done', { id: o.number, total: money(+data) })); }
    fail('fail_save_change', error);
  } catch (e) { say(t('offline')); }
  btn.disabled = false;
}
/* سجل التعديلات: للمالك */
const histories = {};
async function toggleHistory(id) {
  if (histories[id]) { delete histories[id]; return list(); }
  say('');
  const { data, error } = await db.rpc('order_history', { order_id: id });
  if (error) return fail('error', error);
  histories[id] = data; list();
}
function historyView(o) {
  if (!o.edited_at || !can('viewEdits')) return '';
  const button = `<button class="alt" onclick="toggleHistory(${o.id})">${t(histories[o.id] ? 'hide_history' : 'show_history')}</button>`;
  const lines = d => d.items.map(x => t('item_line_price', { name: lineName(x), qty: x.qty, price: money(+x.price) })).join(LANG === 'ar' ? '، ' : ', ');
  return button + (histories[o.id] || []).map(({ edited_at, email, before: a, after: b }) => {
    const rows = [['customer_name', a.name, b.name], ['phone_label', a.phone, b.phone], ['items_label', lines(a), lines(b)],
      ['discount', money(+a.discount), money(+b.discount)], ['total', money(+a.total), money(+b.total)], ['paid_label', money(+a.paid), money(+b.paid)]]
      .filter(([, x, y]) => x !== y);
    return `<div class="history"><b><bdi>${esc(email || t('unknown_person'))}</bdi> · <bdi>${new Date(edited_at).toLocaleString('en-GB', { dateStyle: 'short', timeStyle: 'short', timeZone: REGION.timeZone })}</bdi></b>${rows.map(([key, x, y]) => `<span>${t(key)}: <s><bdi>${esc(x)}</bdi></s> ${LANG === 'ar' ? '←' : '→'} <bdi>${esc(y)}</bdi></span>`).join('')}</div>`;
  }).join('');
}
function card(o) {
  const cancelled = o.status === 'cancelled';
  const rest = cancelled ? 0 : round(o.total - o.paid);
  const open = isOpen(o), late = open && o.due_date && o.due_date < day();
  const messageKey = { received: 'progress_message', ready: 'ready_message' }[o.status] || 'delivered_message';
  const text = inArabic(() => message(messageKey, { shop: shop.shops.name, id: o.number }) + (rest > 0 ? t('ready_rest', { amount: money(rest) }) : ''));
  const main = rest > 0 ? `<button class="main" onclick="askPay(${o.id})">${t(open ? 'deliver_collect' : 'collect')}</button>`
    : open ? `<button class="main" onclick="change(${o.id},{status:'delivered'})">${t('deliver')}</button>` : '';
  const actions = cancelled ? '' : paying === o.id
    ? `<b>${t('how_paid', { amount: rest.toFixed(REGION.decimals) })}</b><button class="main" onclick="payRest(${o.id},'cash')">${t('cash')}</button><button class="main cliq" onclick="payRest(${o.id},'cliq')">${t('cliq')}</button><button class="alt icon" aria-label="${t('cancel')}" onclick="askPay(null)">✕</button>`
    : main + (o.status === 'received' ? `<button class="ready" onclick="change(${o.id},{status:'ready'})">${t('ready_short')}</button>` : '');
  return `<div id="order${o.id}" class="order${late ? ' late' : ''}${opened.has(o.id) ? ' open' : ''}" onclick="cardTap(event,${o.id})">
    <div class="sum"><span class="head"><button class="who" aria-expanded="${opened.has(o.id)}">#${o.number} <bdi>${esc(customerName(o.customer_name))}</bdi></button> <span class="tag state-${o.status}">${t('status_' + o.status)}</span>${o.edited_at ? ` <span class="tag edited">${t('edited_tag')}</span>` : ''}${o.order_photos?.length ? ` <span aria-label="${t('photo')}">📷</span>` : ''}</span><b class="money">${cancelled ? `<s>${money(+o.total)}</s>` : rest > 0 ? money(rest) : t('paid_full')}</b></div>
    ${o.due_date ? `<span class="due">${late ? t('late') + ' ' : ''}${t('due_short', { date: dmy(o.due_date).slice(0, 5) })}</span>` : ''}
    ${cancelled ? `<p class="cancel-info">${esc(t('cancelled_info', { date: new Date(o.cancelled_at).toLocaleDateString('en-GB'), reason: o.cancel_reason }))}${+o.paid > 0 ? ' · ' + t('cancelled_kept', { amount: money(+o.paid) }) : ''}</p>` : ''}
    ${notesView(o)}
    ${actions ? `<div class="actions">${actions}</div>` : ''}
    ${cancelled || !o.customer_phone ? '' : contactRow(o.customer_phone, text)}
    <div class="details">
      <div class="sum"><span dir="ltr">${esc(o.customer_phone)}</span><span>${new Date(o.created_at).toLocaleDateString('en-GB')}</span></div>
      <span>${o.items.map(x => esc(itemLine(x))).join('<br>')}</span>
      ${open && clothLabel(o) ? `<div class="cloth">${clothLabel(o)}</div>` : ''}
      <div id="photos${o.id}" class="photos">${photosView(o)}</div>
      ${piecesLine(o.items) ? `<b>${piecesLine(o.items)}</b>` : ''}
      <div class="sum"><span>${t('total')}</span><b>${money(+o.total)}</b></div>
      ${open ? `<label>${t('due_date')}: <input type="date" value="${o.due_date || ''}" onchange="if (this.value > '2000') change(${o.id},{due_date:this.value})"></label>` : ''}
      ${open && rest > 0 ? `<div class="pay"><select id="m${o.id}" aria-label="${t('pay_method')}"><option value="cash">${t('cash')}</option><option value="cliq">${t('cliq')}</option></select><button class="alt" onclick="change(${o.id},{paid:${+o.total},pay_method:$('m${o.id}').value})">${t('receive_rest')}</button></div>
      <button class="alt" onclick="change(${o.id},{status:'delivered'})">${t('deliver_debt')}</button>` : ''}
      ${open ? `<button class="alt" onclick="editNotes(${o.id})">${t('edit_notes')}</button>` : ''}${notesEditor(o)}
      ${editBox(o)}
      ${!open && o.customer_phone && can('eraseCustomer') ? `<button class="alt danger" onclick="eraseCustomer(${o.id},this)">${t('erase_customer')}</button>` : ''}
      ${o.edited_at && !cancelled ? `<a target="_blank" rel="noopener" href="${esc(receiptLink(o))}">${t('send_new_receipt')}</a><a href="${esc(receiptSms(o))}">${t('send_new_sms')}</a>` : ''}
      ${historyView(o)}
      ${cancelBox(o)}
    </div></div>`;
}
// حذف بيانات الزبون عند طلبه: كل طلباته في المحل، والمبالغ تبقى للحسابات
async function eraseCustomer(id, btn) {
  const o = orders.find(x => x.id === id);
  if (!confirm(t('confirm_erase', { name: o.customer_name, phone: o.customer_phone }))) return;
  say(''); btn.disabled = true;
  try {
    let res = await db.rpc('erase_customer', { order_id: id });
    // القاعدة تفحص الديون والطلبات المفتوحة أولاً، ثم تطلب حذف الصور
    if (res.error && /photos_remain/.test(res.error.message)) {
      const tail = p => digits(p).slice(-9);
      const found = await db.from('orders').select('id, customer_phone, order_photos(path)').eq('shop_id', shop.shop_id).like('customer_phone', `%${tail(o.customer_phone)}`);
      if (found.error) throw found.error;
      const mine = found.data.filter(x => tail(x.customer_phone) === tail(o.customer_phone));
      const files = await db.storage.from(BUCKET).remove(mine.flatMap(x => x.order_photos.map(p => p.path)));
      if (files.error) throw files.error;
      const rows = await db.from('order_photos').delete().in('order_id', mine.map(x => x.id));
      if (rows.error) throw rows.error;
      res = await db.rpc('erase_customer', { order_id: id });
    }
    if (res.error) throw res.error;
    await load(); say(t('erased', { count: res.data }));
  } catch (e) { fail('fail_erase', e); btn.disabled = false; }
}
function confirmText(id, patch) {
  const o = orders.find(x => x.id === id), rest = o ? round(o.total - o.paid) : 0;
  const delivering = patch.status === 'delivered';
  const vars = { id: o?.number, amount: money(rest), method: patch.pay_method ? t(patch.pay_method) : '' };
  if ('paid' in patch) return t('confirm_rest', vars);
  if (delivering) return t(rest > 0 ? 'confirm_deliver_debt' : 'confirm_deliver', vars);
  return '';
}
async function change(id, patch, confirmed = false) {
  const question = !confirmed && confirmText(id, patch);
  if (question && !confirm(question)) return;
  say('');
  const { data, error } = await db.from('orders').update(patch).eq('id', id).select('number').single();
  if (error) return fail('fail_save_change', error);
  if (patch.status === 'delivered') say(t('delivered_done', { id: data.number }));
  load();
  return true;
}

/* ===== الأسعار ===== */
let showEnglish = false; // أسماء إنجليزية اختيارية، مخفية حتى لا تزدحم الشاشة
function editor() {
  const num = (value, label, set) => `<input type="number" min="0" step="any" aria-label="${label}" placeholder="${label}" value="${value}" oninput="${set}=+this.value">`;
  const del = (name, i) => `<button class="alt" aria-label="${t('delete')}" onclick="${name}.splice(${i},1);editor()">✕</button>`;
  $('editor').innerHTML = `<button class="alt" aria-pressed="${showEnglish}" onclick="showEnglish=!showEnglish;editor()">🌐 ${t('en_names')}</button>` + Object.keys(CATEGORIES).filter(c => c !== CARPETS).map(c => `<b>${catName(c)}</b>`
    + draft.items.map((x, i) => x.cat !== c ? '' : `<div class="edit"><input aria-label="${t('edit_item_name')}" placeholder="${t('edit_item_name')}" maxlength="40" value="${esc(x.name)}" oninput="draft.items[${i}].name=this.value">${num(x.price || '', t('edit_price'), `draft.items[${i}].price`)}${del('draft.items', i)}${showEnglish ? `<input class="en" dir="ltr" maxlength="40" aria-label="${t('en_name')}" placeholder="${esc(ITEM_EN[x.name] || t('en_name'))}" value="${esc(x.en || '')}" oninput="draft.items[${i}].en=this.value">` : ''}</div>`).join('')
    + `<button class="alt" onclick="draft.items.push({name:'',price:0,cat:'${c}'});editor()">${t('new_item', { cat: catName(c) })}</button>`).join('')
    + `<b>${t('rate_label')}</b>${num(draft.rate || '', t('rate'), 'draft.rate')}<b>${t('sizes_label')}</b>`
    + draft.sizes.map(([l, w], i) => `<div class="edit size">${num(l || '', t('length'), `draft.sizes[${i}][0]`)}${num(w || '', t('width'), `draft.sizes[${i}][1]`)}${del('draft.sizes', i)}</div>`).join('')
    + `<button class="alt" onclick="draft.sizes.push([0,0]);editor()">${t('new_size')}</button>`;
}
$('saveprices').onclick = async () => {
  say('');
  draft.items.forEach(x => { x.name = x.name.trim(); x.price = round(x.price); x.en = (x.en || '').trim(); if (!x.en) delete x.en; });
  if (draft.items.some(x => !x.name || !(x.price > 0))) return say(t('need_item_data'));
  if (!(draft.rate > 0)) return say(t('need_rate'));
  if (draft.sizes.some(([l, w]) => !(l > 0 && w > 0))) return say(t('need_size_data'));
  $('saveprices').disabled = true;
  try {
    const { error } = await db.from('catalogs').upsert({ shop_id: shop.shop_id, data: draft, updated_at: new Date().toISOString() }).select('shop_id').single();
    if (error) fail('fail_save_prices', error);
    else { useCatalog(draft); draft = structuredClone(catalog); editor(); say(t('prices_saved')); }
  } catch (e) { say(t('offline')); }
  $('saveprices').disabled = false;
};

/* ===== المالية: للمالك فقط. بطاقات مختصرة، وكل واحدة تفتح نافذتها ===== */
const PERIODS = ['today', 'month', 'all'];
const EXPENSE_CATS = ['rent', 'salaries', 'supplies', 'utilities', 'maintenance', 'transport', 'other'];
let period = 'today', finWindow = null, finForm = null, fin, finExpenses = [], finMoves = [], finPeople = [], finLatest = 0;
const periodStart = () => period === 'today' ? shopToday() : period === 'month' ? shopToday().slice(0, 8) + '01' : '2000-01-01';
const sum = values => round(values.reduce((a, v) => a + +v, 0));
async function finance() {
  const mine = ++finLatest;
  if (!fin) $('financeview').textContent = t('loading');
  const from = periodStart();
  const results = await Promise.all([
    db.rpc('finance', { period }),
    db.from('expenses').select('*').eq('shop_id', shop.shop_id).gte('spent_on', from).order('spent_on', { ascending: false }).order('id', { ascending: false }).limit(200),
    db.from('drawer_moves').select('*').eq('shop_id', shop.shop_id).gte('created_at', new Date(from + 'T00:00:00' + REGION.utcOffset).toISOString()).order('id', { ascending: false }).limit(100),
    db.rpc('collections', { period })
  ]);
  if (mine !== finLatest) return;
  const error = results.find(r => r.error)?.error;
  if (error) { fin = null; $('financeview').textContent = ''; return fail('fail_finance', error); }
  [fin, finExpenses, finMoves, finPeople] = results.map(r => r.data);
  drawFinance();
}
function setPeriod(p) { period = p; finForm = null; finance(); }
function openWindow(name) { finWindow = name; finForm = paying = null; say(''); drawFinance(); scrollTo(0, 0); }
const finRow = (label, value, cls = '') => `<div class="sum row ${cls}${value.startsWith('-') ? ' bad' : ''}"><span>${label}</span><b dir="auto">${value}</b></div>`;
const periodTabs = () => `<div class="tabs periods">${PERIODS.map(p => `<button class="${p === period ? 'on' : 'alt'}" onclick="setPeriod('${p}')">${t('period_' + p)}</button>`).join('')}</div>`;
const revenueTotal = () => sum(Object.values(fin.revenue));
const expensesTotal = () => round(+fin.cash_expenses + +fin.cliq_expenses);
const debtsTotal = () => sum(fin.debts.map(d => d.rest));
function drawFinance() {
  if (!fin) return;
  const tile = (name, icon, value) => `<button class="tile" onclick="openWindow('${name}')"><span>${icon} ${t('win_' + name)}</span><b>${value}</b></button>`;
  $('financeview').innerHTML = !finWindow
    ? periodTabs()
      + `<div class="stats"><span>${t('fin_today_orders')}: <b>${fin.today_orders}</b></span><span class="${fin.late ? 'bad' : ''}">${t('fin_late')}: <b>${fin.late}</b></span></div>`
      + `<div class="tiles">${tile('box', '💵', fin.box === null ? t('box_unset') : money(+fin.box))}${tile('revenue', '📈', money(revenueTotal()))}${tile('expenses', '🧾', money(expensesTotal()))}${tile('debts', '⏳', money(debtsTotal()))}</div>`
    : `<div class="win-head"><button class="alt" onclick="openWindow(null)">→ ${t('back')}</button><b>${t('win_' + finWindow)}</b></div>`
      + (finWindow === 'debts' ? '' : periodTabs())
      + { box: boxWindow, revenue: revenueWindow, expenses: expensesWindow, debts: debtsWindow }[finWindow]();
}
function boxWindow() {
  const name = t('period_' + period);
  const cash = round(+fin.cash_in + +fin.deposits - +fin.withdrawals - +fin.cash_expenses);
  const unset = fin.box === null;
  return `<div class="panel big"><span>${t('box_now')}</span><b>${unset ? '—' : money(+fin.box)}</b></div>`
    + (unset ? `<p class="hint">${t('box_unset_hint')}</p>` : '')
    + (!can('recordMoney') ? '' : finForm ? moneyForm()
      : unset ? `<button onclick="openForm('opening')">${t('box_unset')}</button>`
        : `<div class="pay"><button onclick="openForm('deposit')">${t('move_deposit')}</button><button class="alt" onclick="openForm('withdraw')">${t('move_withdraw')}</button></div>`)
    + `<div class="panel"><small>${t('box_movement', { period: name })}</small>${finRow(t('from_orders'), money(+fin.cash_in))}${finRow(t('deposits'), money(+fin.deposits))}${finRow(t('withdrawals'), money(-fin.withdrawals))}${finRow(t('expenses_row'), money(-fin.cash_expenses))}${finRow(t('net'), money(cash), 'total')}</div>`
    + `<div class="panel"><small>${t('box_cliq', { period: name })}</small>${finRow(t('from_orders'), money(+fin.cliq_in))}${finRow(t('expenses_row'), money(-fin.cliq_expenses))}${finRow(t('net'), money(round(fin.cliq_in - fin.cliq_expenses)), 'total')}</div>`
    + peoplePanel()
    + (finMoves.length ? `<div class="panel"><small>${t('moves_log')}</small>${finMoves.map(m => finRow(`${t('kind_' + m.kind)} · ${new Date(m.created_at).toLocaleDateString('en-GB')}${m.note ? ' · ' + esc(m.note) : ''}`, money(+m.amount))).join('')}</div>` : '')
    + (unset || finForm || !can('recordMoney') ? '' : `<button class="link" onclick="openForm('opening')">${t('move_opening')}</button>`);
}
// سطر لكل شخص: النقد وكليك (الترجيعات مطروحة)
function peoplePanel() {
  if (!finPeople.length) return '';
  const name = p => {
    if (p.me) return t('you');
    const short = p.email ? esc(p.email.split('@')[0]) : t('unknown_person');
    return p.member || !p.email ? short : t('former_staff', { name: short });
  };
  const num = v => `<b dir="ltr" class="${v < 0 ? 'bad' : ''}">${(+v).toFixed(REGION.decimals)}</b>`;
  return `<div class="panel people"><small>${t('by_person', { period: t('period_' + period) })}</small>
    <div class="person head"><span></span><span>${t('cash')}</span><span>${t('cliq')}</span></div>
    ${finPeople.map(p => `<div class="person"><span dir="auto">${name(p)}</span>${num(p.cash)}${num(p.cliq)}</div>`).join('')}</div>`;
}
function revenueWindow() {
  const cats = [...Object.keys(CATEGORIES), 'other'].filter(c => +fin.revenue[c]);
  return `<div class="panel big"><span>${t('win_revenue')}</span><b>${money(revenueTotal())}</b><small>${t('revenue_orders', { count: fin.order_count })}</small></div>`
    + (cats.length ? `<div class="panel">${cats.map(c => finRow(c === 'other' ? t('cat_other') : catName(c), money(+fin.revenue[c]))).join('')}</div>` : `<p class="hint">${t('no_records')}</p>`)
    + (+fin.cancelled_kept ? `<div class="panel">${finRow(t('cancelled_kept_row'), money(+fin.cancelled_kept))}</div>` : '')
    + `<p class="hint">${t('revenue_note')}</p>`;
}
function expensesWindow() {
  const rows = finExpenses.map(x => `<div class="entry${x.voided_at ? ' voided' : ''}"><div class="sum"><b>${t('exp_' + x.category)}</b><b>${money(+x.amount)}</b></div>
    <div class="sum"><small>${dmy(x.spent_on)} · ${t(x.method)}${x.note ? ' · ' + esc(x.note) : ''}</small>${x.voided_at || finForm || !can('cancelOrder') ? '' : `<button class="link" onclick="openForm('void',${x.id})">${t('void_expense')}</button>`}</div>
    ${x.voided_at ? `<small class="bad">${esc(t('voided', { reason: x.void_reason }))}</small>` : ''}${finForm?.type === 'void' && finForm.id === x.id ? voidForm() : ''}</div>`).join('');
  return `<div class="panel big"><span>${t('win_expenses')}</span><b>${money(expensesTotal())}</b></div>`
    + (!can('recordMoney') ? '' : finForm?.type === 'expense' ? moneyForm() : `<button onclick="openForm('expense')">${t('new_expense')}</button>`)
    + (rows || `<p class="hint">${t('no_records')}</p>`);
}
function debtsWindow() {
  const rows = fin.debts.map(d => `<div class="entry"><div class="sum"><b>#${d.number} ${esc(d.name)}</b><b>${money(+d.rest)}</b></div>
    <small>${dmy(d.date)}</small>
    <div class="actions">${paying === d.id
      ? `<b>${t('how_paid', { amount: (+d.rest).toFixed(REGION.decimals) })}</b><button class="main" onclick="payDebt(${d.id},'cash')">${t('cash')}</button><button class="main cliq" onclick="payDebt(${d.id},'cliq')">${t('cliq')}</button><button class="alt icon" aria-label="${t('cancel')}" onclick="paying=null;drawFinance()">✕</button>`
      : `<button class="main" onclick="paying=${d.id};drawFinance()">${t('collect')}</button>`}</div>${contactRow(d.phone, inArabic(() => t('delivered_message', { shop: shop.shops.name, id: d.number }) + t('ready_rest', { amount: money(+d.rest) })))}</div>`).join('');
  return `<div class="panel big"><span>${t('debts_delivered')}</span><b>${money(debtsTotal())}</b></div>`
    + (rows || `<p class="hint">${t('no_debts')}</p>`)
    + `<div class="panel">${finRow(t('debts_active'), money(+fin.active_owed))}<button class="alt" onclick="filter='active';view('orders')">${t('show_active')}</button></div>`;
}
async function payDebt(id, method) {
  const d = fin.debts.find(x => x.id === id);
  paying = null; say('');
  const { error } = await db.from('orders').update({ paid: +d.total, pay_method: method }).eq('id', id).select('id').single();
  if (error) { drawFinance(); return fail('fail_save_change', error); }
  finance();
}
// نموذج واحد مفتوح في كل مرة، وتُحفظ قيمه حتى لا تضيع عند إعادة الرسم
function openForm(type, id) { finForm = { type, id, amount: '', note: '', category: 'supplies', method: 'cash', date: shopToday() }; say(''); drawFinance(); }
function closeForm() { finForm = null; drawFinance(); }
const formInput = (key, attrs) => `<input ${attrs} value="${esc(finForm[key])}" oninput="finForm.${key}=this.value">`;
const formSelect = (key, label, options) => `<label>${label}<select onchange="finForm.${key}=this.value">${options.map(([v, text]) => `<option value="${v}"${finForm[key] === v ? ' selected' : ''}>${text}</option>`).join('')}</select></label>`;
function moneyForm() {
  const expense = finForm.type === 'expense';
  return `<div class="panel form">${expense ? '' : `<b>${t('kind_' + finForm.type)}</b>`}
    <label>${t('amount_input')}${formInput('amount', 'type="number" min="0" step="0.25" inputmode="decimal"')}</label>
    ${expense ? `<div class="row2">${formSelect('category', t('expense_category'), EXPENSE_CATS.map(c => [c, t('exp_' + c)]))}${formSelect('method', t('pay_method'), [['cash', t('cash')], ['cliq', t('cliq')]])}</div>
    <label>${t('expense_date')}${formInput('date', `type="date" max="${shopToday()}"`)}</label>` : ''}
    ${formInput('note', `maxlength="300" aria-label="${t('short_note')}" placeholder="${t('short_note')}"`)}
    <div class="pay"><button id="finsave" onclick="saveMoney()">${t('save')}</button><button class="alt" onclick="closeForm()">${t('cancel')}</button></div></div>`;
}
const voidForm = () => `<div class="cancel-box">${formInput('note', `maxlength="300" aria-label="${t('cancel_reason')}" placeholder="${t('cancel_reason')}"`)}
  <div class="pay"><button class="danger" onclick="voidExpense()">${t('confirm_cancel')}</button><button class="alt" onclick="closeForm()">${t('keep_order')}</button></div></div>`;
async function saveMoney() {
  const f = finForm, amount = round(+f.amount), note = f.note.trim();
  say('');
  if (f.amount === '' || !(amount > 0 || (f.type === 'opening' && amount === 0))) return say(t('need_amount'));
  if (f.type === 'expense' && (!f.date || f.date > shopToday())) return say(t('need_amount'));
  $('finsave').disabled = true; // حتى لا تُسجَّل مرتين
  const { error } = f.type === 'expense'
    ? await db.from('expenses').insert({ shop_id: shop.shop_id, amount, category: f.category, method: f.method, note, spent_on: f.date })
    : await db.from('drawer_moves').insert({ shop_id: shop.shop_id, kind: f.type, amount, note });
  if (error) { $('finsave').disabled = false; return fail('fail_save_change', error); }
  finForm = null; finance();
}
async function voidExpense() {
  const { id, note } = finForm;
  say('');
  if (!note.trim()) return say(t('need_reason'));
  const { error } = await db.rpc('void_expense', { expense_id: id, reason: note.trim() });
  if (error) return fail('fail_save_change', error);
  finForm = null; finance();
}

/* ===== إعدادات المحل: للمالك ===== */
// في الخانة تظهر الرموز بالعربية [اسم الزبون]، وفي قاعدة البيانات تُحفظ {name}
const MESSAGE_VARS = { receipt: ['shop', 'id', 'name', 'items', 'total', 'paid', 'rest', 'due'], ready: ['shop', 'id'] };
const SAMPLE = () => inArabic(() => ({ shop: shop.shops.name, id: 12, name: t('sample_name'), items: t('sample_items'), total: money(5), paid: money(2), rest: money(3), due: dmy(day(2)) }));
const toLabels = text => text.replace(/\{(\w+)\}/g, (m, k) => MESSAGE_VARS.receipt.includes(k) ? `[${t('var_' + k)}]` : m);
const fromLabels = text => MESSAGE_VARS.receipt.reduce((s, k) => s.replaceAll(`[${t('var_' + k)}]`, `{${k}}`), text);
const originalText = kind => STRINGS.ar[kind === 'ready' ? 'ready_message' : kind];
function settings() {
  const s = shop.shops;
  const box = kind => `<div class="panel form"><b>${t('msg_' + kind)}</b><small>${t('msg_hint')}</small>
    <div class="chips">${MESSAGE_VARS[kind].map(k => `<button type="button" class="chip" onclick="addVar('${kind}','${k}')">+ ${t('var_' + k)}</button>`).join('')}</div>
    <textarea id="msg-${kind}" rows="${kind === 'receipt' ? 9 : 3}" maxlength="900" aria-label="${t('msg_' + kind)}" oninput="previewMessage('${kind}')">${esc(toLabels(s.messages?.[kind] || originalText(kind)))}</textarea>
    <small>${t('msg_preview')}</small><p id="pre-${kind}" class="bubble"></p>
    <button type="button" class="alt" onclick="resetMessage('${kind}')">${t('msg_reset')}</button></div>`;
  $('settingsview').innerHTML = `<div class="panel form"><b>${t('shop_info')}</b>
      <label>${t('shop_name')}<input id="setname" maxlength="60" value="${esc(s.name)}"></label>
      <label>${t('owner_name')}<input id="setowner" maxlength="60" value="${esc(s.owner_name)}"></label>
      <label>${t('owner_phone')}<input id="setphone" type="tel" dir="ltr" value="${esc(s.phone)}"></label></div>
    ${box('receipt')}${box('ready')}
    <button id="savesettings" onclick="saveSettings(this)">${t('save_settings')}</button>`;
  previewMessage('receipt'); previewMessage('ready');
}
function previewMessage(kind) {
  $('pre-' + kind).textContent = fillText(fromLabels($('msg-' + kind).value), SAMPLE()) + (kind === 'ready' ? inArabic(() => t('ready_rest', { amount: money(3) })) : '');
}
function addVar(kind, k) {
  const box = $('msg-' + kind);
  box.setRangeText(`[${t('var_' + k)}]`, box.selectionStart, box.selectionEnd, 'end');
  box.focus(); previewMessage(kind);
}
function resetMessage(kind) { $('msg-' + kind).value = toLabels(originalText(kind)); previewMessage(kind); }
async function saveSettings(btn) {
  const name = $('setname').value.trim(), phone = digits($('setphone').value);
  // النص الأصلي لا يُحفظ، حتى تصل المحل أي تحسينات عليه لاحقاً
  const text = kind => { const v = fromLabels($('msg-' + kind).value).trim(); return v === originalText(kind).trim() ? null : v || null; };
  say('');
  if (!name) return say(t('need_shop_name'));
  if (phone && !validPhone(phone)) return say(t('need_phone'));
  const messages = { receipt: text('receipt'), ready: text('ready') }, saved = { name, owner_name: $('setowner').value.trim(), phone: phone ? intl(phone) : '' };
  btn.disabled = true;
  try {
    const { error } = await db.rpc('save_shop', { new_name: name, new_owner: saved.owner_name, new_phone: saved.phone, new_receipt: messages.receipt, new_ready: messages.ready });
    if (error) fail('fail_save_change', error);
    else { Object.assign(shop.shops, saved, { messages }); $('title').textContent = name; settings(); say(t('settings_saved')); }
  } catch (e) { say(t('offline')); }
  btn.disabled = false;
}

/* ===== الموظفون ===== */
let staff = [];
async function staffList() {
  $('staff').textContent = t('loading');
  const { data, error } = await db.rpc('list_staff');
  if (error) { $('staff').textContent = ''; return fail('fail_staff', error); }
  staff = data;
  $('staff').innerHTML = staff.map((m, i) => `<div class="item"><span dir="ltr">${esc(m.email)}</span><button class="alt" onclick="removeStaff(${i})">${t('remove')}</button></div>`).join('') || t('no_staff');
}
async function removeStaff(i) {
  say('');
  if (!confirm(t('confirm_remove', { email: staff[i].email }))) return;
  const { error } = await db.rpc('remove_staff', { staff_id: staff[i].user_id });
  if (error) return fail('fail_remove', error);
  staffList();
}
$('newcode').onclick = async () => {
  say('');
  $('newcode').disabled = true;
  try {
    const { data, error } = await db.rpc('create_invite');
    if (error) fail('error', error);
    else { $('code').textContent = data; $('codebox').hidden = false; }
  } catch (e) { say(t('offline')); }
  $('newcode').disabled = false;
};

/* ===== إدارة المحلات ===== */
let shopList = [];
async function adminList() {
  $('shops').textContent = t('loading');
  const { data, error } = await db.rpc('admin_list');
  if (error) { $('shops').textContent = ''; return fail('fail_shops', error); }
  shopList = data;
  const today = shopToday();
  const count = test => data.filter(test).length, live = x => x.active_until >= today;
  $('shops').innerHTML = `<div class="panel stats">${[['admin_all', data.length], ['admin_trials', count(x => live(x) && x.plan === 'trial')], ['admin_paid', count(x => live(x) && x.plan !== 'trial')], ['admin_ended', count(x => !live(x))]].map(([k, n]) => `<span>${t(k)}: <b>${n}</b></span>`).join('')}</div>` + (data.map((x, i) => {
    const u = x.active_until, forever = u >= '2099';
    const status = !u ? t('shop_pending') : forever ? t('shop_forever') : t(u < today ? 'shop_expired' : 'shop_active', { date: dmy(u) });
    const add = forever ? '' : [1, 3, 12].map(m => `<button onclick="adminChange(${i},${m})">${t('month_' + m)}</button>`).join('');
    // محل في التجربة: نقترح الباقة حسب عدد موظفيه
    const plan = x.plan === 'trial' ? (x.staff_count > 1 ? 'plus' : 'basic') : x.plan;
    const planRow = `<label>${t('plan_label')}<select id="plan${i}">${['basic', 'plus'].map(p => `<option value="${p}"${p === plan ? ' selected' : ''}>${t('plan_' + p)} (${priceOf(p)})</option>`).join('')}</select></label>`
      + (u && x.plan !== 'trial' ? `<button class="alt" onclick="adminPlan(${i})">${t('change_plan')}</button>` : '');
    // رسالة جاهزة للمشترك، وأنت تضغط إرسال
    const left = u ? Math.round((Date.parse(u) - Date.parse(today)) / 86400000) : null;
    const note = left !== null && left < 0 ? 'admin_msg_over' : left !== null && left <= 5 ? 'admin_msg_soon' : 'admin_msg_hello';
    const who = `<span>👤 ${esc(x.owner_name || t('no_name'))}</span>` + (x.phone ? `<div class="pay"><a class="chip" href="tel:+${esc(x.phone)}">📞 <bdi>+${esc(x.phone)}</bdi></a><a class="chip" target="_blank" rel="noopener" href="${esc(waCustomer(x.phone, () => t(note, { name: x.owner_name, shop: x.name, days: left, date: u ? dmy(u) : '' })))}">💬 ${t('whatsapp')}</a></div>` : '');
    const use = `<small>${t('admin_use', { date: dmy(x.created), count: x.order_count })}${x.last_order ? ' · ' + t('admin_last', { date: dmy(x.last_order) }) : ''}</small>`;
    return `<div class="order"><b>${esc(x.name)}</b>${who}<span dir="ltr">${esc(x.owner_email || '')}</span><span>${status}</span>${use}<span>${t('admin_plan', { plan: t('plan_' + x.plan), staff: x.staff_count })}</span>${planRow}<div class="four">${add}${u ? `<button class="alt" onclick="adminChange(${i},0)">${t('stop')}</button>` : ''}</div><div id="pay${i}" class="fix-box" hidden></div></div>`;
  }).join('') || t('no_shops'));
}
// التمديد: نسأل عن المبلغ المقبوض، ثم يُحفظ التمديد والمبلغ معاً في قاعدة البيانات
function adminChange(i, months) {
  say('');
  if (!months) return adminStop(i);
  const plan = $('plan' + i).value;
  $('pay' + i).hidden = false;
  $('pay' + i).innerHTML = `<b>${t('extend_title', { period: t('period_' + months), plan: t('plan_' + plan) })}</b>
    <label>${t('income_amount')}<input id="amount${i}" type="number" min="0" step="0.5" value="${PLAN_PRICES[plan] * months}"></label>
    <small>${t('income_hint')}</small>
    <div class="pay"><button onclick="adminExtend(${i},${months},'${plan}',this)">${t('income_confirm')}</button><button class="alt" onclick="$('pay${i}').hidden=true">${t('keep_order')}</button></div>`;
}
async function adminExtend(i, months, plan, btn) {
  const raw = $('amount' + i).value, amount = round(+raw);
  say('');
  if (raw === '' || !(amount >= 0)) return say(t('need_amount'));
  btn.disabled = true; // حتى لا تضيف ضغطتان متتاليتان المدة مرتين
  try {
    const { data, error } = await db.rpc('admin_extend', { sid: shopList[i].shop_id, months, new_plan: plan, amount });
    if (error) { btn.disabled = false; return fail('fail_save_change', error); }
    await Promise.all([adminList(), adminIncome()]);
    say(t('extend_done', { date: dmy(data) }));
  } catch (e) { btn.disabled = false; say(t('offline')); }
}
async function adminStop(i) {
  const x = shopList[i];
  if (!confirm(t('confirm_stop', { shop: x.name, email: x.owner_email }))) return;
  const { error } = await db.rpc('admin_stop', { sid: x.shop_id });
  await adminList();
  if (error) fail('fail_save_change', error);
}
let income = null, incomeOpen = false;
async function adminIncome() {
  const { data, error } = await db.rpc('admin_income');
  if (error) { $('income').textContent = ''; return fail('fail_income', error); }
  income = data; drawIncome();
}
function drawIncome() {
  if (!income) return;
  $('income').innerHTML = `<b>${t('income_title')}</b>${finRow(t('income_month'), money(+income.month))}${finRow(t('income_total'), money(+income.total))}
    <button class="alt" aria-expanded="${incomeOpen}" onclick="incomeOpen=!incomeOpen;drawIncome()">${t(incomeOpen ? 'income_hide' : 'income_show', { count: income.rows.length })}</button>`
    + (!incomeOpen ? '' : income.rows.map(r => `<div class="entry${r.voided ? ' voided' : ''}"><div class="sum"><b>${esc(r.shop_name)}</b><b>${money(+r.amount)}</b></div>
      <div class="sum"><small>${dmy(r.day)} · ${t('plan_' + r.plan)} · ${t('period_' + r.months)}</small>${r.voided ? `<small class="bad">${t('income_voided')}</small>` : `<button class="link" onclick="voidIncome(${r.id})">${t('income_void')}</button>`}</div></div>`).join('') || `<p class="hint">${t('income_none')}</p>`);
}
async function voidIncome(id) {
  if (!confirm(t('confirm_void_income'))) return;
  const { error } = await db.rpc('admin_void_income', { row_id: id });
  await adminIncome();
  if (error) fail('fail_save_change', error);
}

async function adminContact() {
  await loadContact();
  $('setwa').value = contact.whatsapp; $('setcliq').value = contact.cliq;
}
$('savecontact').onclick = async () => {
  const phone = digits($('setwa').value);
  say('');
  if (phone && !validPhone(phone)) return say(t('need_phone'));
  $('savecontact').disabled = true;
  try {
    const { error } = await db.rpc('admin_set_contact', { new_whatsapp: phone ? intl(phone) : '', new_cliq: $('setcliq').value.trim() });
    if (error) fail('fail_save_change', error); else { await adminContact(); say(t('contact_saved')); }
  } catch (e) { say(t('offline')); }
  $('savecontact').disabled = false;
};
async function adminPlan(i) {
  say('');
  const x = shopList[i], plan = $('plan' + i).value;
  if (plan === x.plan) return say(t('same_plan'));
  if (!confirm(t('confirm_plan', { shop: x.name, plan: t('plan_' + plan) }))) return;
  const { error } = await db.rpc('admin_extend', { sid: x.shop_id, months: 0, new_plan: plan });
  await adminList();
  if (error) fail('fail_save_change', error);
}

/* ===== زر Enter و"التالي" في كيبورد الهاتف: ينتقل للخانة التالية ولا يحفظ ===== */
const fields = () => [...document.querySelectorAll('section:not([hidden]) :is(input, select)')].filter(el => el.offsetParent && !el.disabled);
function nextOnEnter(event) {
  const el = event.target;
  if (event.key !== 'Enter' || event.isComposing || !el.matches('input, select')) return;
  event.preventDefault();
  if (el.id === 'pass') return $('login').click(); // الاستثناء الوحيد: الدخول
  if (el.id === 'search') { clearTimeout(timer); el.blur(); return load(); }
  const index = fields().indexOf(el);
  el.blur(); // قد يعيد رسم الأصناف بعد تغيير الكمية، لذلك نبحث عن الخانة من جديد
  const next = fields()[index + 1];
  if (next) { next.focus(); if (next.type === 'number') next.select(); }
}
document.addEventListener('keydown', nextOnEnter);
// يحدد شكل زر الإدخال في كيبورد الهاتف
document.addEventListener('focusin', ({ target: el }) => {
  if (el.matches('input')) el.enterKeyHint = el.id === 'pass' ? 'go' : el.id === 'search' ? 'search' : fields().at(-1) === el ? 'done' : 'next';
});

/* ===== التحديث: التطبيق المثبّت قد يبقى مفتوحاً أياماً على نسخة قديمة ===== */
let updateChecked = Date.now();
const reloadApp = () => location.replace(appUrl + '?r=' + Date.now());
// لا نعيد التحميل وحدنا إلا إذا لم يكن المستخدم في منتصف عمل
const idle = () => !$('auth').hidden ? !$('email').value && !$('pass').value
  : !$('home').hidden && currentView === 'new' && !bill().items.length && !newPhotos.length && $('sent').hidden && !['cname', 'cphone', 'note', 'disc', 'paid'].some(id => $(id).value);
async function checkUpdate() {
  if (document.hidden || Date.now() - updateChecked < 60000) return;
  updateChecked = Date.now();
  try {
    const page = await (await fetch(appUrl + '?check=' + Date.now(), { cache: 'no-store' })).text();
    const latest = page.match(/name="app-version" content="(\d+)"/)?.[1];
    if (!latest || +latest <= +APP_VERSION) return;
    if (idle()) reloadApp(); else $('update').hidden = false;
  } catch (e) { /* بلا إنترنت: نحاول لاحقاً */ }
}
$('update').onclick = reloadApp;
document.addEventListener('visibilitychange', checkUpdate);
setInterval(checkUpdate, 5 * 60000);

/* ===== التشغيل ===== */
for (const name of Object.keys(VIEWS)) $('nav' + name).onclick = () => view(name);
document.querySelectorAll('.adm').forEach(b => b.onclick = () => { say(''); show('admin'); adminList(); adminContact(); adminIncome(); });
$('back').onclick = () => { say(''); refresh(); };
document.querySelectorAll('.out').forEach(b => b.onclick = () => run(b, () => db.auth.signOut()));
translatePage();
resetDue();
drawTags();
drawNewPhotos();
useCatalog(DEFAULTS);
// عند الخروج (حتى من تبويب آخر) نعيد تحميل الصفحة حتى لا تبقى بيانات الحساب السابق
db.auth.onAuthStateChange(event => {
  if (event === 'SIGNED_OUT') location.reload();
  if (event === 'PASSWORD_RECOVERY') { recovering = true; show('recover'); }
});
if (startHash.includes('error_code=')) say(t('link_expired'));
refresh();
