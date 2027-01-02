const APP_VERSION = '67';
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
const refCode = {
  // رمز المحل الذي دعاه: يبقى على الهاتف حتى يكتمل التسجيل
  get: () => { try { return localStorage.getItem('ref') || ''; } catch (e) { return ''; } },
  set: v => { try { v ? localStorage.setItem('ref', v) : localStorage.removeItem('ref'); } catch (e) { /* اختياري */ } }
};
const startHash = location.hash, appUrl = location.origin + location.pathname;
let recovering = startHash.includes('type=recovery');
const db = supabase.createClient('https://niuakmzrqlnacwntjljd.supabase.co', 'sb_publishable_ze0AS0f4H37TJIlyk9Ri0Q_IlnNL36M');

/* ===== الصلاحيات: مكان واحد. الحماية الحقيقية في قاعدة البيانات (RLS)، وهذا لترتيب الشاشة فقط ===== */
const ROLE_PERMISSIONS = {
  owner: ['createOrder', 'viewOrders', 'editOrder', 'deletePhotos', 'eraseCustomer', 'viewEdits', 'cancelOrder', 'editPrices', 'viewFinance', 'recordMoney', 'manageStaff', 'inviteStaff', 'shopSettings', 'ownSettings', 'readNotes', 'useMembers', 'manageMembers', 'voidExpense'],
  staff: ['createOrder', 'viewOrders', 'editOrder', 'ownSettings', 'readNotes', 'useMembers']
};
const BLOCKED_WHEN_EXPIRED = ['createOrder', 'editPrices', 'inviteStaff', 'recordMoney'];
// ما يسمح به المالك لموظف بعينه من شاشة الموظفين
const STAFF_PERMS = { prices: ['editPrices'], finance: ['viewFinance', 'recordMoney'], cancel: ['cancelOrder'] };
const allowed = action => ROLE_PERMISSIONS[shop.role].includes(action) || (shop.perms || []).some(p => STAFF_PERMS[p]?.includes(action));
const can = action => !!shop && allowed(action) && !(shop.expired && BLOCKED_WHEN_EXPIRED.includes(action));
const VIEWS = { dash: 'viewOrders', new: 'createOrder', orders: 'viewOrders', prices: 'editPrices', finance: 'viewFinance', staff: 'manageStaff', settings: 'ownSettings', notes: 'readNotes', members: 'useMembers' };

/* ===== الاشتراك: سعر واحد بكل المزايا. مدة الاشتراك في قاعدة البيانات ===== */
const MONTH_PRICE = 5; // دينار
const CONTACT_EMAIL = 'mahallipro@gmail.com';
// رقم واتساب واسم كليك من قاعدة البيانات (يكتبهما المدير من شاشته)، وليسا في الشيفرة
let contact = { whatsapp: '', cliq: '' };
async function loadContact() {
  const { data } = await db.from('app_contact').select('whatsapp, cliq').maybeSingle();
  if (data) contact = data;
}
const mailLink = text => `mailto:${CONTACT_EMAIL}?body=${encodeURIComponent(text)}`;
const contactLink = write => { const text = inArabic(write); return contact.whatsapp ? wa(contact.whatsapp, text) : mailLink(text); };
const daysText = () => shop.days > 3000 ? t('days_forever')
  : shop.expired ? t(shop.shops.plan === 'trial' ? 'trial_over' : 'sub_over')
  : shop.days === 0 ? t('days_last') : t(shop.shops.plan === 'trial' ? 'trial_left' : 'sub_left', { days: shop.days });
const priceText = () => MONTH_PRICE + ' ' + currency();
function subscribePage() {
  const step = (n, html) => `<div class="step"><i>${n}</i><div>${html}</div></div>`;
  return `<div class="panel big"><span>${t('month_price')}</span><b>${priceText()}</b><small>${t('launch_price')}</small></div>
    <p class="hint">${daysText()}</p>
    ${referral?.gift ? `<p class="gift-note">${t('ref_waiting')}</p>` : ''}
    <div class="panel"><b>${t('how_subscribe')}</b>
      ${step(1, contact.cliq ? `${t('step_pay', { price: priceText() })}<div class="sum copy"><b id="cliqname" dir="ltr">${esc(contact.cliq)}</b><button class="alt" onclick="copyCliq()">${t('copy')}</button></div>` : t('step_ask'))}
      ${step(2, t('step_photo'))}
      ${step(3, `${t('step_send')}<a class="wa" target="_blank" rel="noopener" href="${esc(contactLink(() => t('subscribe_message', { shop: shop.shops.name, price: priceText() })))}">${t(contact.whatsapp ? 'send_whatsapp' : 'send_email')}</a>`)}
      ${step(4, t('step_done'))}</div>
    <p class="hint">${t('early_note')}</p>`;
}
async function copyCliq() {
  try { await navigator.clipboard.writeText(contact.cliq); say(t('copied')); }
  catch (e) { getSelection().selectAllChildren($('cliqname')); } // نحدد الاسم لينسخه المستخدم بنفسه
}

/* ===== رابط المحل: الزبون يرسل طلبه، والمحل يقبله أو يعتذر ===== */
let requests = [], fromRequest = null; // fromRequest: الطلب الذي نسجّله الآن في شاشة طلب جديد
const pageLink = () => `${appUrl}r/#${shop.shops.page_code}`;
async function loadRequests() {
  if (!shop.shops.page_code) return;
  const { data, error } = await db.from('customer_requests').select('*').eq('shop_id', shop.shop_id).eq('status', 'new').order('id', { ascending: true }).limit(100);
  if (!error) { requests = data || []; drawRequests(); }
}
function drawRequests() {
  const on = requests.length > 0 && !searching && filter === 'active';
  $('requests').hidden = !on;
  $('requests').innerHTML = !on ? '' : `<b>📥 ${t('requests_title', { n: requests.length })}</b>` + requests.map(q => `<div class="panel request"><div class="sum"><b>${esc(q.name)}</b><small>${CATEGORIES[q.section] ? catName(q.section) : ''}</small></div>
      ${q.wanted ? `<span>🗓️ ${shortDate(q.wanted)}</span>` : ''}${q.note ? `<span>${esc(q.note)}</span>` : ''}
      ${q.address ? `<div class="visit"><span>${esc(addressText(q.address))}</span><a target="_blank" rel="noopener" href="${esc(mapUrl(q.address))}">📍 ${t('open_map')}</a></div>` : ''}
      ${contactRow(q.phone, inArabic(() => t('request_reply', { shop: shop.shops.name, name: q.name })))}
      <div class="pay"><button onclick="acceptRequest(${q.id})">${t('request_accept')}</button><button class="alt" onclick="declineRequest(${q.id},this)">${t('request_decline')}</button></div></div>`).join('');
}
// القبول يفتح طلباً جديداً ببيانات الزبون. لا يُعدّ مقبولاً إلا بعد حفظ الطلب
function acceptRequest(id) {
  const q = requests.find(x => x.id === id);
  if (bill().items.length && !confirm(t('request_replace'))) return;
  hideReceipt(); dropDraft(); orderKey = newKey();
  fromRequest = q; qty = {}; carpets = {}; jobs = []; newSizes = {}; makeForm = null; newTags = new Set(q.address ? ['delivery'] : []);
  if (sectionsOf(catalog).includes(q.section)) cat = q.section;
  ['cplate', 'disc', 'paid', 'visittime'].forEach(k => $(k).value = ''); payMode = 'none';
  $('cname').value = q.name; $('cphone').value = localPhone(intl(q.phone)); $('address').value = q.address; $('note').value = q.note;
  drawTags(); view('new'); clearCustomer(); draw();
  if (q.wanted && q.wanted >= day()) { dueChanged = true; setDue(q.wanted); }
  checkPoints(); say(t('request_fill')); scrollTo(0, 0);
}
async function finishRequest(phone) {
  const q = fromRequest;
  if (!q || phoneCore(digits(phone)) !== phoneCore(q.phone)) return;
  fromRequest = null;
  await db.rpc('handle_request', { rid: q.id, accept: true }); // إن فشل يبقى الطلب ظاهراً في القائمة
}
async function declineRequest(id, btn) {
  if (!confirm(t('request_confirm'))) return;
  btn.disabled = true; say('');
  try {
    const { error } = await db.rpc('handle_request', { rid: id, accept: false });
    if (error) { btn.disabled = false; return fail('error', error); }
    await loadRequests(); say(t('request_declined'));
  } catch (e) { btn.disabled = false; say(t('offline')); }
}
// دالة قاعدة البيانات تحفظ، ثم نحدّث ما في الذاكرة
async function saveExtra(btn, fn, args, change, stay) {
  say(''); btn.disabled = true;
  try {
    const { data, error } = await db.rpc(fn, args);
    if (error) { btn.disabled = false; return fail('error', error); }
    Object.assign(shop.shops, change(data));
    if (stay) settings(); else openSettings(null);
    say(t('settings_saved'));
  } catch (e) { btn.disabled = false; say(t('offline')); }
}
function linkPage() {
  const s = shop.shops, on = s.page_open;
  return `<p class="hint">${t('page_hint')}</p>` + (on ? `<div class="panel"><b>${t('page_on')}</b><small dir="ltr" class="long">${esc(pageLink())}</small>
      <a class="wa" target="_blank" rel="noopener" href="${esc('https://wa.me/?text=' + encodeURIComponent(inArabic(() => t('page_message', { shop: s.name, link: pageLink() }))))}">${t('page_send')}</a>
      <button class="alt" onclick="copyText(pageLink())">${t('ref_copy')}</button><a class="alt link-button" target="_blank" rel="noopener" href="${esc(pageLink())}">${t('page_view')}</a></div>
      <p class="hint">${t('page_tip')}</p>` : '')
    + `<button class="${on ? 'alt danger' : ''}" onclick="saveExtra(this,'set_page',{is_open:${!on}},code=>({page_open:${!on},page_code:code}),true)">${t(on ? 'page_close' : 'page_open')}</button>`;
}
async function copyText(text) { try { await navigator.clipboard.writeText(text); say(t('copied')); } catch (e) { prompt('', text); } }
// التقييم والمتابعة طلب بلا مقابل: جوجل وفيسبوك يمنعان مكافأتهما
/* أرقام المحل: حتى ثلاثة، ولكل رقم اسم اختياري واستعماله */
let numbers = null;
const loadNumbers = () => { const list = (shop.shops.contacts || []).map(x => ({ ...x, phone: localPhone(x.phone) })); return list.length ? list : [{ phone: '', label: '', call: true, wa: true }]; };
function numbersBox() {
  numbers = numbers || loadNumbers();
  const use = (x, i, key, text) => `<label class="switch"><span>${text}</span><input type="checkbox" role="switch" id="num${key}${i}"${x[key] ? ' checked' : ''} onchange="numbers[${i}].${key}=this.checked"></label>`;
  return numbers.map((x, i) => `<div class="number-box"><input type="tel" dir="ltr" maxlength="20" aria-label="${t('number_label', { n: i + 1 })}" placeholder="${TEXT_VARS.phoneExample}" value="${esc(x.phone)}" oninput="numbers[${i}].phone=this.value" onchange="landline(${i})">
      ${numbers.length > 1 || x.label ? `<input maxlength="20" aria-label="${t('number_name')}" placeholder="${t('number_name')}" value="${esc(x.label)}" oninput="numbers[${i}].label=this.value">` : ''}
      <div class="uses">${use(x, i, 'call', '📞 ' + t('call'))}${use(x, i, 'wa', '💬 ' + t('whatsapp'))}</div>
      ${numbers.length > 1 ? `<button type="button" class="link" onclick="numbers.splice(${i},1);drawNumbers()">${t('delete')}</button>` : ''}</div>`).join('')
    + (numbers.length < 3 ? `<button type="button" class="alt" onclick="addNumber()">${t('number_add')}</button>` : '');
}
function drawNumbers() { $('numbers').innerHTML = numbersBox(); }
function addNumber() { numbers.push({ phone: '', label: '', call: true, wa: true }); drawNumbers(); document.querySelector('#numbers .number-box:last-of-type input').focus(); }
// الخط الأرضي غالباً بلا واتساب: نطفئه وحده، ويستطيع صاحب المحل تشغيله
function landline(i) {
  const typed = digits(numbers[i].phone);
  if (!typed || !validPhone(typed) || !intl(typed).startsWith(REGION.countryCode) || intl(typed).startsWith(REGION.countryCode + REGION.mobileStart)) return;
  numbers[i].wa = $('numwa' + i).checked = false; numbers[i].call = $('numcall' + i).checked = true;
}
function linksPage() {
  const s = shop.shops, box = (id, label, hint, value) => `<label>${t(label)}<input id="${id}" dir="ltr" maxlength="300" autocapitalize="off" placeholder="${hint}" value="${esc(value || '')}"></label>`;
  return `<div class="panel form"><b>${t('contact_phone')}</b><small>${t('contact_phone_hint')}</small><div id="numbers" class="stack">${numbersBox()}</div></div>
    <div class="panel form"><small>${t('links_hint')}</small>${box('reviewurl', 'review_link', 'https://g.page/r/...', s.review_url)}<small>${t('review_hint')}</small>
    ${box('fburl', 'facebook_link', 'https://facebook.com/...', s.facebook)}${box('igurl', 'instagram_link', '@myshop', s.instagram)}</div>
    <button onclick="saveLinks(this)">${t('save')}</button>`;
}
function saveLinks(btn) {
  const clean = v => v.trim().replace(/^http:/, 'https:').replace(/^(?=(www\.|m\.)?(facebook|instagram|fb)\.)/, 'https://');
  const review = clean($('reviewurl').value), facebook = clean($('fburl').value), name = $('igurl').value.trim();
  const instagram = /^@?[\w.]+$/.test(name) && !/instagram\.com/.test(name) ? 'https://instagram.com/' + name.replace('@', '') : clean(name);
  const list = numbers.filter(x => digits(x.phone));
  if (list.some(x => !validPhone(digits(x.phone)))) return say(t('need_phone'));
  if (list.some(x => !x.call && !x.wa)) return say(t('need_number_use'));
  const contacts = list.map(x => ({ phone: intl(digits(x.phone)), label: x.label.trim(), call: x.call, wa: x.wa }));
  saveExtra(btn, 'set_links', { new_review: review, new_facebook: facebook, new_instagram: instagram, new_contacts: contacts }, () => ({ review_url: review, facebook, instagram, contacts }));
}

/* ===== نقاط الزبائن: على المدفوع وعلى دعوة زبون جديد. الرصيد في قاعدة البيانات، والهدية خصم على الطلب ===== */
let pointsForm = null, pts = null, gift = null; // pts: رصيد زبون الطلب الجديد، gift: الهدية المختارة له
const sampleRewards = () => [{ name: t('reward_sample_1'), points: 50, amount: 3 }, { name: t('reward_sample_2'), points: 100, amount: 7 }];
function pointsPage() {
  const s = shop.shops, f = pointsForm ||= { rate: +s.points_rate || 1, referral: s.points_referral ?? 10, rewards: s.rewards?.length ? structuredClone(s.rewards) : sampleRewards() };
  const num = (value, change, step = 1) => `<input type="number" min="0" step="${step}" inputmode="decimal" value="${value}" oninput="${change}">`;
  return `<div class="panel form"><small>${t('points_hint')}</small>
      <div class="row2"><label>${t('points_rate')}${num(f.rate, 'pointsForm.rate=this.value', 'any')}</label><label>${t('points_referral')}${num(f.referral, 'pointsForm.referral=this.value')}</label></div></div>
    <b>🎁 ${t('rewards_title')}</b><p class="hint">${t('rewards_hint')}</p>
    ${f.rewards.map((x, i) => `<div class="panel form reward"><label>${t('reward_name')}<input maxlength="40" value="${esc(x.name)}" oninput="pointsForm.rewards[${i}].name=this.value"></label>
      <div class="row2"><label>${t('reward_points')}${num(x.points, `pointsForm.rewards[${i}].points=this.value`)}</label><label>${t('reward_amount')}${num(x.amount, `pointsForm.rewards[${i}].amount=this.value`, 'any')}</label></div>
      ${f.rewards.length > 1 ? `<button type="button" class="link" onclick="pointsForm.rewards.splice(${i},1);settings()">${t('delete')}</button>` : ''}</div>`).join('')}
    ${f.rewards.length < 10 ? `<button class="alt" onclick="pointsForm.rewards.push({name:'',points:'',amount:''});settings()">+ ${t('reward_add')}</button>` : ''}
    <button onclick="savePoints(this)">${t(s.points_on ? 'save' : 'points_start')}</button>
    ${s.points_on ? `<button class="alt danger" onclick="if(confirm(t('points_confirm_off')))saveExtra(this,'set_points',{is_on:false,rate:null,referral:null,new_rewards:null},()=>({points_on:false}))">${t('points_stop')}</button>` : ''}`;
}
function savePoints(btn) {
  const rate = round(+pointsForm.rate), referral = Math.round(+pointsForm.referral || 0);
  const rewards = pointsForm.rewards.map(x => ({ name: x.name.trim(), points: Math.round(+x.points), amount: round(+x.amount) })).sort((a, b) => a.points - b.points);
  if (!(rate >= 0.1 && rate <= 100)) return say(t('need_points_rate'));
  if (rewards.some(x => !x.name || !(x.points >= 1) || !(x.amount > 0))) return say(t('need_reward'));
  saveExtra(btn, 'set_points', { is_on: true, rate, referral, new_rewards: rewards }, () => ({ points_on: true, points_rate: rate, points_referral: referral, rewards }));
}
function clearPoints() { if (gift) { $('disc').value = Math.max(0, round((+$('disc').value || 0) - gift.amount)) || ''; gift = null; totals(); } pts = null; $('loyal').hidden = true; $('loyal').innerHTML = ''; }
async function checkPoints() {
  drawSizes();
  clearPoints();
  const phone = digits($('cphone').value);
  if (!shop?.shops.points_on || !phone || !validPhone(phone)) return;
  const mine = pts = {};
  try {
    const { data, error } = await db.rpc('points_status', { phone: intl(phone) });
    if (error || !data || mine !== pts) return;
    pts = data; drawPoints();
  } catch (e) { /* مجرد مساعدة: لا نوقف الطلب بسببها */ }
}
function drawPoints() {
  const { rewards, points_referral: bonus } = shop.shops, can = rewards.filter(x => x.points <= pts.balance), next = rewards.find(x => x.points > pts.balance);
  $('loyal').hidden = pts.new && !bonus;
  $('loyal').className = can.length ? 'gift-note' : 'points';
  $('loyal').innerHTML = gift ? `🎁 ${t('gift_used', { name: esc(gift.name), amount: money(gift.amount) })} <button type="button" class="link" onclick="clearGift()">${t('undo')}</button>`
    : pts.new ? `<label>${t('friend_label', { points: bonus })}<input id="friend" type="tel" dir="ltr" autocomplete="off" placeholder="${TEXT_VARS.phoneExample}"></label>`
    : `<span>🎟️ ${t('points_balance', { n: pts.balance })}${!can.length && next ? ' · ' + t('points_next', { n: next.points - pts.balance, name: esc(next.name) }) : ''}</span>`
      + can.map(x => `<button type="button" onclick="takeGift(${rewards.indexOf(x)})">${esc(x.name)} (${x.points})</button>`).join('');
}
function takeGift(i) { const x = shop.shops.rewards[i]; gift = { ...x, amount: +x.amount }; $('disc').value = round((+$('disc').value || 0) + gift.amount); totals(); drawPoints(); }
function clearGift() { $('disc').value = Math.max(0, round((+$('disc').value || 0) - gift.amount)) || ''; gift = null; totals(); drawPoints(); }

/* ===== ادعُ محلاً: شهر هدية للطرفين عند أول دفعة. الحساب كله في قاعدة البيانات ===== */
let referral = null;
const referralLink = () => `${appUrl}about/#ref=${referral.code}`;
async function claimReferral() {
  const code = refCode.get();
  if (!code || shop.role !== 'owner') return;
  try {
    const { error } = await db.rpc('use_referral', { code });
    if (error && !/referral_/.test(error.message)) return; // عطل مؤقت: نحاول عند الفتح القادم
    refCode.set(''); if (!error) say(t('ref_added'));
  } catch (e) { /* نحاول عند الفتح القادم */ }
}
async function loadReferral() {
  const page = settingsPage;
  try {
    const { data, error } = await db.rpc('my_referral');
    if (error) return fail('error', error);
    referral = data; if (currentView === 'settings' && settingsPage === page) settings();
  } catch (e) { say(t('offline')); }
}
function invitePage() {
  if (!referral) return `<p class="hint">${t('loading')}</p>`;
  const text = inArabic(() => t('ref_message', { link: referralLink() }));
  return `<div class="panel big"><span>${t('ref_big_top')}</span><b>🎁 ${t('ref_big')}</b><small>${t('ref_big_note')}</small></div>
    <a class="wa" target="_blank" rel="noopener" href="${esc('https://wa.me/?text=' + encodeURIComponent(text))}">${t('ref_send')}</a>
    <button class="alt" onclick="copyReferral()">${t('ref_copy')}</button>
    <div class="panel">${finRow(t('ref_code'), `<bdi dir="ltr">${referral.code}</bdi>`)}${finRow(t('ref_joined'), String(referral.joined))}${finRow(t('ref_earned'), String(referral.paid))}</div>
    <p class="hint">${t('ref_rule')}</p>
    ${referral.can_enter ? `<div class="panel form"><label>${t('ref_have_code')}<input id="refinput" dir="ltr" maxlength="6" autocomplete="off" autocapitalize="characters"></label><button class="alt" onclick="enterReferral(this)">${t('ref_add')}</button></div>` : ''}`;
}
async function copyReferral() {
  try { await navigator.clipboard.writeText(referralLink()); say(t('copied')); } catch (e) { prompt(t('ref_copy'), referralLink()); }
}
async function enterReferral(btn) {
  const code = $('refinput').value.trim();
  say('');
  if (!code) return say(t('need_code'));
  btn.disabled = true;
  try {
    const { error } = await db.rpc('use_referral', { code });
    if (error) { btn.disabled = false; return fail('error', error); }
    await loadReferral(); say(t('ref_added'));
  } catch (e) { btn.disabled = false; say(t('offline')); }
}

/* ===== البيانات الافتراضية ===== */
// معرّفات الأقسام محفوظة في قاعدة البيانات، فلا تتغير. التسمية المعروضة من ملف النصوص
const CARPETS = 'سجاد';
const CATEGORIES = { 'ملابس': 'cat_clothes', [CARPETS]: 'cat_carpets', 'كنب': 'cat_sofas', 'سيارات': 'cat_cars', 'خياطة': 'cat_sewing' };
const SEWING = 'خياطة'; // قسم اختياري: لا يظهر إلا لمن اختاره
/* التفصيل: لكل قطعة مقاساتها وخياراتها. الصنف يُعرف من أول اسمه "تفصيل" */
const isMake = x => x.cat === SEWING && /^تفصيل(\s|$)/.test(x.name);
const FABRIC = ['قماش الزبون', 'قماش المحل'];
const GARMENTS = {
  'تفصيل ثوب': { icon: '🥼', sizes: ['length', 'neck', 'shoulder', 'chest', 'waist', 'sleeve', 'wrist', 'bottom'], options: [['ياقة رسمية', 'ياقة مدورة', 'بدون ياقة'], ['كم سادة', 'كم كبك']] },
  'تفصيل بدلة': { icon: '🤵', sizes: ['shoulder', 'chest', 'waist', 'hip', 'sleeve', 'top', 'leg', 'thigh', 'hem'], options: [['قطعتان', 'ثلاث قطع'], ['زر واحد', 'زرّان', 'صفّان']] },
  'تفصيل بنطلون': { icon: '👖', sizes: ['waist', 'hip', 'thigh', 'leg', 'hem'], options: [['قصّة عادية', 'قصّة ضيقة', 'قصّة واسعة']] },
  'تفصيل قميص': { icon: '👔', sizes: ['neck', 'shoulder', 'chest', 'waist', 'sleeve', 'wrist', 'top'], options: [['كم طويل', 'كم قصير'], ['كم سادة', 'كم كبك']] },
  'تفصيل فستان': { icon: '👗', sizes: ['shoulder', 'chest', 'waist', 'hip', 'sleeve', 'length'], options: [['طويل', 'متوسط', 'قصير'], ['كم طويل', 'كم قصير', 'بدون كم']] },
  'تفصيل عباءة': { icon: '🧕', sizes: ['shoulder', 'chest', 'sleeve', 'length'], options: [['مفتوحة', 'مغلقة']] },
  'تفصيل جلباب': { icon: '🧥', sizes: ['shoulder', 'chest', 'waist', 'hip', 'sleeve', 'length'], options: [] },
  'تفصيل تنورة': { icon: '👗', sizes: ['waist', 'hip', 'skirt'], options: [['طويلة', 'متوسطة', 'قصيرة']] }
};
const catName = id => t(CATEGORIES[id]);
// أقسام المحل: يختارها المالك، وإلا كلها
const BASE_SECTIONS = Object.keys(CATEGORIES).filter(k => k !== SEWING);
const sectionsOf = c => { const chosen = Object.keys(CATEGORIES).filter(k => (c.sections || BASE_SECTIONS).includes(k)); return chosen.length ? chosen : BASE_SECTIONS; };
// رسوم صغيرة للأصناف: حسب الاسم، وإلا حسب القسم. لا يوجد رمز جاهز للسجاد فرسمناه
const CARPET_ICON = '<svg viewBox="0 0 32 24" aria-hidden="true"><path d="M3 1v22M29 1v22" stroke="#f59e0b" stroke-width="3" stroke-dasharray="1.5 1.5"/><rect x="5" y="2" width="22" height="20" rx="1" fill="#be123c"/><rect x="8" y="5" width="16" height="14" fill="none" stroke="#fde68a" stroke-width="1.5"/><path d="M16 7l5 5-5 5-5-5z" fill="#fde68a"/></svg>';
const CAT_ICONS = { 'ملابس': '👔', [CARPETS]: CARPET_ICON, 'كنب': '🛋️', 'سيارات': '🚗', [SEWING]: '🧵' };
const ITEM_ICONS = [[/زر$|أزرار/, '🔘'], [/بنطلون|بنطال|جينز/, '👖'], [/بدلة|جاكيت|معطف/, '🧥'], [/فستان|عباءة|عباية|ثوب|جلباب|دشداشة|تنورة/, '👗'], [/بلوزة|تيشيرت/, '👕'], [/حذاء|بوط/, '👟'],
  [/حرام|بطانية|لحاف|شرشف|مخدة|فرشة/, '🛏️'], [/ستارة|برداية|ستائر/, '🪟'], [/دفع رباعي|جيب|باص/, '🚙'], [/VIP/i, '✨'], [/زيت|زيوت/, '🛢️'], [/دراي كلين سيارة|تنظيف داخلي/, '🧽']];
/* خدمات الملابس: لكل خدمة سعر. السعر الأساسي price هو "غسيل وكوي"، و clean "غسيل فقط" */
const CLOTHES = 'ملابس', SERVICES = ['wash', 'clean', 'iron', 'dry'], EXTRA = ['clean', 'iron', 'dry'];
const priceFor = (x, k) => k === 'wash' ? x.price : x[k] || 0;
// الخدمات التي يقدّمها المحل: يختارها المالك من الأسعار، وإلا كلها
const offered = c => { const chosen = SERVICES.filter(k => (c.services || SERVICES).includes(k)); return chosen.length ? chosen : SERVICES; };
const qtyKey = (i, k) => k === 'wash' ? String(i) : i + ':' + k;
let service = 'wash';
// سطر الطلب: الخدمة جزء من الاسم المحفوظ (بالعربية)، ولا تُكتب إذا كان المحل يقدّم خدمة واحدة
const itemLineOf = (x, k) => ({ name: x.cat === CLOTHES && offered(catalog).length > 1 ? `${x.name} (${STRINGS.ar['svc_' + k]})` : x.name, price: priceFor(x, k), cat: x.cat });
const servicesOf = x => (x.cat === CLOTHES ? offered(catalog) : ['wash']).filter(k => priceFor(x, k) > 0);
const itemIcon = (name, cat) => (ITEM_ICONS.find(([p]) => p.test(name)) || [])[1] || CAT_ICONS[cat] || '';
// أسعار تجريبية للمحل الذي لم يحفظ أسعاره بعد
const DEFAULTS = {
items: [// الملابس: غسيل وكوي، القسم، كوي فقط، دراي كلين، غسيل فقط. قريبة من أسعار معلنة لمغاسل في عمّان (كانون الأول 2026)
    ['قميص',1,'ملابس',0.5,1.5,0.6],['بنطلون',1,'ملابس',0.5,1.5,0.6],['تيشيرت',1,'ملابس',0.5,1.5,0.6],['بدلة',0,'ملابس',2,3.5],['جاكيت',3,'ملابس',1.5,4],['دشداشة',2,'ملابس',1,3],
    ['جلباب',3,'ملابس',1.5,4],['فستان',0,'ملابس',0,4],['عباءة',0,'ملابس',0,5],['معطف',4,'ملابس',2,5],['تنورة',1.5,'ملابس',0.75],['بطانية مفرد',0,'ملابس',0,0,3],['بطانية مزدوج',0,'ملابس',0,0,4],['لحاف',0,'ملابس',0,0,5],
    ['مقعد كنب',4,'كنب'],['كنبة ثلاثة مقاعد',11,'كنب'],['كنب زاوية',18,'كنب'],
    ['غسيل سيارة صغيرة',4,'سيارات'],['غسيل سيارة دفع رباعي',5,'سيارات'],['غسيل VIP',8,'سيارات'],['دراي كلين سيارة',25,'سيارات'],['تغيير زيت',15,'سيارات'],
    // الخياطة: أسعار تقديرية، لم نجد أسعاراً معلنة
    ['تقصير بنطلون',1.5,'خياطة'],['تضييق بنطلون',2,'خياطة'],['تغيير سحّاب بنطلون',2,'خياطة'],['تغيير سحّاب جاكيت',4,'خياطة'],['تقصير فستان',3,'خياطة'],['تقصير كم',2,'خياطة'],['رتي',2,'خياطة'],['تركيب زر',0.25,'خياطة'],
    ['تفصيل ثوب',20,'خياطة'],['تفصيل بدلة',80,'خياطة'],['تفصيل بنطلون',12,'خياطة'],['تفصيل قميص',12,'خياطة'],['تفصيل فستان',30,'خياطة'],['تفصيل عباءة',20,'خياطة'],['تفصيل جلباب',25,'خياطة'],['تفصيل تنورة',12,'خياطة']].map(([name, price, cat, iron, dry, clean]) => ({ name, price, cat, ...(iron && { iron }), ...(dry && { dry }), ...(clean && { clean }) })),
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
const ITEM_EN = { 'قميص': 'Shirt', 'بنطلون': 'Trousers', 'بنطال': 'Trousers', 'جينز': 'Jeans', 'بدلة': 'Suit', 'عباءة': 'Abaya', 'عباية': 'Abaya', 'فستان': 'Dress', 'ثوب': 'Thobe', 'دشداشة': 'Thobe', 'جاكيت': 'Jacket', 'معطف': 'Coat', 'بلوزة': 'Blouse', 'تيشيرت': 'T-shirt', 'تنورة': 'Skirt', 'حذاء': 'Shoes', 'بوط': 'Shoes', 'شماغ': 'Shemagh', 'ربطة عنق': 'Tie', 'رسوم مستعجل': 'Urgent fee', 'رسوم توصيل': 'Delivery fee', 'جلباب': 'Jilbab', 'بطانية مفرد': 'Single blanket', 'بطانية مزدوج': 'Double blanket',
  'حرام': 'Blanket', 'بطانية': 'Blanket', 'لحاف': 'Duvet', 'شرشف': 'Bed sheet', 'مخدة': 'Pillow', 'فرشة': 'Mattress', 'ستارة': 'Curtain', 'برداية': 'Curtain',
  'مقعد كنب': 'Sofa seat', 'كنبة ثلاثة مقاعد': '3-seat sofa', 'كنب زاوية': 'Corner sofa', 'غسيل سيارة صغيرة': 'Small car wash', 'غسيل سيارة دفع رباعي': 'SUV wash', 'غسيل VIP': 'VIP wash', 'دراي كلين سيارة': 'Car dry clean', 'تغيير زيت': 'Oil change',
  'تقصير بنطلون': 'Shorten trousers', 'تضييق بنطلون': 'Take in trousers', 'توسيع بنطلون': 'Let out trousers', 'تغيير سحّاب بنطلون': 'Trouser zip', 'تغيير سحّاب جاكيت': 'Jacket zip', 'تقصير فستان': 'Shorten dress', 'تقصير كم': 'Shorten sleeves', 'رتي': 'Darning', 'تركيب زر': 'Sew a button', 'تقصير تنورة': 'Shorten skirt', 'تقصير عباءة': 'Shorten abaya', 'تقصير ستارة': 'Shorten curtain', 'تضييق قميص': 'Take in shirt', 'تضييق فستان': 'Take in dress', 'تغيير بطانة جاكيت': 'Jacket lining',
  'تفصيل ثوب': 'Custom thobe', 'تفصيل بدلة': 'Custom suit', 'تفصيل بنطلون': 'Custom trousers', 'تفصيل قميص': 'Custom shirt', 'تفصيل فستان': 'Custom dress', 'تفصيل عباءة': 'Custom abaya', 'تفصيل جلباب': 'Custom jilbab', 'تفصيل تنورة': 'Custom skirt',
  'قماش الزبون': "customer's fabric", 'قماش المحل': 'shop fabric', 'ياقة رسمية': 'formal collar', 'ياقة مدورة': 'round collar', 'بدون ياقة': 'no collar', 'كم سادة': 'plain cuff', 'كم كبك': 'French cuff', 'قطعتان': '2 pieces', 'ثلاث قطع': '3 pieces', 'زر واحد': 'one button', 'زرّان': 'two buttons', 'صفّان': 'double-breasted',
  'قصّة عادية': 'regular fit', 'قصّة ضيقة': 'slim fit', 'قصّة واسعة': 'wide fit', 'كم طويل': 'long sleeve', 'كم قصير': 'short sleeve', 'بدون كم': 'sleeveless', 'طويل': 'long', 'متوسط': 'midi', 'قصير': 'short', 'طويلة': 'long', 'متوسطة': 'midi', 'قصيرة': 'short', 'مفتوحة': 'open', 'مغلقة': 'closed' };
const itemName = name => {
  const k = SERVICES.find(k => name.endsWith(` (${STRINGS.ar['svc_' + k]})`)); // "قميص (كوي فقط)" بالإنجليزية
  return LANG === 'ar' || !k ? plainName(name) : `${plainName(name.slice(0, -STRINGS.ar['svc_' + k].length - 3))} (${t('svc_' + k)})`;
};
const plainName = name => {
  if (LANG === 'ar') return name;
  const made = /^(تفصيل [^(]+) \((.+)\)$/.exec(name); // "تفصيل ثوب (قماش الزبون، ياقة رسمية)"
  return made ? `${plainName(made[1])} (${made[2].split('، ').map(x => ITEM_EN[x] || x).join(', ')})` : catalog.items.find(x => x.name === name)?.en || ITEM_EN[name] || name;
};
const lineName = x => LANG === 'ar' ? x.name : x.l && x.w ? carpetName(x.l, x.w) : itemName(x.name);
const customerName = name => name === STRINGS.ar.erased_name ? t('erased_name') : name;

/* ===== أدوات ===== */
const $ = id => document.getElementById(id);
// النجاح أخضر ويختفي بعد 5 ثوانٍ. الخطأ أحمر ويبقى 10 ثوانٍ ليُقرأ. "يجري الرفع" تبقى حتى تنتهي
let sayTimer;
function say(text) {
  clearTimeout(sayTimer);
  const good = /✅/.test(text);
  $('msg').className = good ? 'good' : ''; $('msg').textContent = text;
  if (text && text !== t('uploading') && text !== t('reading_place')) sayTimer = setTimeout(() => say(''), good ? 5000 : 10000);
}
$('msg').onclick = () => say('');
const fail = (key, error) => { if (!SERVER_ERRORS.some(([pattern]) => pattern.test(error.message))) reportBug(error, key); say(t(key, { reason: errText(error) })); };
/* خلل غير متوقع: يصل نصه التقني لصاحب المشروع، دون أسماء الزبائن أو أرقامهم. انقطاع الإنترنت ليس خللاً */
const reported = new Set();
function reportBug(error, place = '') {
  try {
    const message = String(error?.message || error || '').replace(/[\u0600-\u06FF][\u0600-\u06FF\s]*/g, '… ').replace(/[0-9٠-٩][0-9٠-٩ +-]{3,}/g, '#').slice(0, 300);
    if (!message.trim() || !shop || reported.size >= 10 || reported.has(message + place) || /fetch|network|load failed|abort|timed? ?out|ResizeObserver|^Script error/i.test(message)) return;
    reported.add(message + place);
    const device = /iPhone|iPad/.test(navigator.userAgent) ? 'iPhone' : /Android/.test(navigator.userAgent) ? 'Android' : 'Computer';
    db.rpc('report_error', { new_message: message, new_place: place, new_version: +APP_VERSION, new_device: device }).then(() => {}, () => {});
  } catch (e) { /* التبليغ لا يسبب خللاً ثانياً */ }
}
const ourFile = text => String(text || '').match(/js\/(?:app|strings)\.js[^:\s)]*:\d+(?::\d+)?/)?.[0].replace(/\?[^:]*/, '') || ''; // أخطاء إضافات المتصفح لا تهمنا
addEventListener('error', e => { const place = ourFile(`${e.filename}:${e.lineno}:${e.colno}`); if (place) reportBug(e.error || e.message, place); });
addEventListener('unhandledrejection', e => { const place = ourFile(e.reason?.stack); if (place) reportBug(e.reason, place); });
const show = id => (document.body.dataset.at = id, $('logout').hidden = id === 'auth' || id === 'recover', document.body.classList.toggle('wide', id === 'home' || id === 'admin'), ['auth','recover','newshop','pending','home','admin']).forEach(s => $(s).hidden = s !== id);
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
// remind: رقم طلب جاهز ينتظر صاحبه. إرسال الرسالة يُسجَّل تذكيراً
// tail: سطر الرابط، لواتساب فقط حتى تبقى الرسالة العادية قصيرة
const contactRow = (phone, text, remind = 0, tail = '') => {
  const tap = remind ? ` onclick="markReminded(${remind})"` : '';
  return `<div class="contacts"><a href="tel:+${intl(phone)}">📞 ${t('call')}</a><a class="notify"${tap} target="_blank" rel="noopener" href="${esc(wa(phone, text + tail))}">💬 ${t(remind ? 'remind' : 'whatsapp')}</a><a class="sms"${tap} href="${esc(sms(phone, text))}">✉️ ${t('sms')}</a></div>`;
};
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
/* السيارات: رقم اللوحة هو الأساس، والاسم والهاتف اختياريان. بلا اسم: يُحفظ رقم اللوحة مكانه */
const CARS = 'سيارات';
// الرسوم (مستعجل، توصيل) سطر من قسم other، فلا تغيّر نوع الطلب
const allCars = items => { const real = items.filter(x => x.cat !== 'other'); return real.length > 0 && real.every(x => x.cat === CARS); };
function cleanPlate(v) {
  const p = v.replace(/[٠-٩]/g, c => c.charCodeAt(0) - 1632).replace(/\s*[-–—/]\s*/g, '-').replace(/\s+/g, ' ').trim();
  return /^\d{7}$/.test(p) ? p.slice(0, 2) + '-' + p.slice(2) : p;
}
const plateKey = v => cleanPlate(v).replace(/[^0-9A-Za-zء-ي]/g, '');
const realName = o => o.plate && o.customer_name === o.plate ? '' : o.customer_name;
const whoIs = o => (o.plate ? `🚗 <bdi dir="ltr">${esc(o.plate)}</bdi> ` : '') + `<bdi>${esc(customerName(realName(o)))}</bdi>`;
// صفحة عامة يرى فيها الزبون حالة طلبه، بلا اسمه ولا رقمه
const trackLink = code => `${appUrl}t/#${code}`;
const linkTail = o => inArabic(() => shop.shops.points_on ? `\n\n🎁 ${t('tail_points')}\n${trackLink(o.track)}` : isOpen(o) ? `\n\n👇 ${t('tail_track')}\n${trackLink(o.track)}` : '');
const receiptLink = o => waCustomer(o.customer_phone, () => message('receipt', { shop: shop.shops.name, id: o.number, name: o.customer_name,
  items: [o.plate && t('plate_line', { plate: o.plate }), ...o.items.map(itemLine), piecesLine(o.items)].filter(Boolean).join('\n'), total: money(+o.total), paid: money(+o.paid),
  rest: money(round(o.total - o.paid)), due: o.due_date ? dmy(o.due_date) : '-', link: trackLink(o.track) + (shop.shops.points_on ? `\n🎁 ${t('receipt_points')}` : '') }));
// إيصال مختصر للرسالة العادية: الرسالة العربية الطويلة تُحسب عدة رسائل
const receiptSms = o => sms(o.customer_phone, inArabic(() => t('receipt_sms', { shop: shop.shops.name, id: o.number, total: money(+o.total), rest: money(round(o.total - o.paid)), due: o.due_date ? dmy(o.due_date) : '-' })));
function translatePage() {
  document.querySelectorAll('[data-t]').forEach(el => el.textContent = t(el.dataset.t));
  document.querySelectorAll('[data-ph]').forEach(el => el.placeholder = t(el.dataset.ph));
  document.querySelectorAll('[data-al]').forEach(el => el.setAttribute('aria-label', t(el.dataset.al)));
  document.title = t('app_title');
  document.documentElement.lang = LANG; document.documentElement.dir = LANG === 'ar' ? 'rtl' : 'ltr';
  $('version').textContent = t('version', { v: APP_VERSION });
  $('lang').textContent = t('switch_short'); $('lang').setAttribute('aria-label', t('switch_lang'));
  drawMic();
}

/* ===== الحساب والمحل ===== */
/* الحساب المسجل بالهاتف يُحفظ بالشكل 9627XXXXXXXX@phone.invalid، ونعرضه للناس رقماً محلياً */
const PHONE_LOGIN = '@phone.invalid';
const localPhone = n => n.startsWith(REGION.countryCode) ? REGION.trunkPrefix + n.slice(REGION.countryCode.length) : '+' + n;
const isPhoneLogin = email => !!email && email.endsWith(PHONE_LOGIN);
const loginName = email => isPhoneLogin(email) ? localPhone(email.slice(0, -PHONE_LOGIN.length)) : email || '';
let staffNames = {}; // حساب الموظف ← اسمه
const personName = email => staffNames[email] || loginName(email);
// دالة الخادم ترجع الخطأ داخل الجواب
async function accounts(body) {
  const { data, error } = await db.functions.invoke('accounts', { body });
  return { data, error: error || (data?.error ? { message: data.error } : null) };
}

let shop, cat = 'ملابس', qty = {}, carpets = {}, jobs = [], catalog, draft; // jobs: خياطة بوصف وسعر خاصين بالطلب

async function refresh() {
  const { data: { session } } = await db.auth.getSession();
  if (!session) return show('auth');
  if (recovering) return show('recover');
  // الزر للترتيب فقط. الحماية الحقيقية داخل دوال قاعدة البيانات
  const admin = (await db.rpc('is_admin')).data === true;
  document.querySelectorAll('.adm').forEach(b => b.hidden = !admin);
  const { data, error } = await db.from('members').select('role, shop_id, perms, shops(name, active_until, plan, owner_name, phone, messages, attendance, lat, lng, radius, last_order_number, review_url, facebook, instagram, contacts, points_on, points_rate, points_referral, rewards, page_code, page_open)').maybeSingle();
  if (error) return fail('fail_shop', error);
  if (!data) {
    if (isPhoneLogin(session.user?.email)) $('ownerphone').value = loginName(session.user.email);
    return show('newshop');
  }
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
  samplePrices = !prices.data || !!prices.data.data.sample;
  useCatalog(prices.data ? prices.data.data : DEFAULTS);
  $('title').textContent = shop.shops.name;
  show('home');
  applyPermissions();
  // محل لم يختر أقسامه بعد يبدأ من سؤال الأقسام
  view(samplePrices && can('editPrices') && !catalog.sections ? 'new' : currentView === 'new' && !can('createOrder') ? 'dash' : currentView);
  restoreDraft();
  cleanPhotos();
  loadNotes(); checkPush(); loadClock(); loadMembers(); claimReferral();
  if (noteInLink) { const number = noteInLink[1]; noteInLink = null; history.replaceState(null, '', location.pathname); openFromNote(number); }
  if (can('manageStaff')) db.rpc('list_staff').then(res => { staffNames = Object.fromEntries((res?.data || []).filter(m => m.name).map(m => [m.email, m.name])); });
}

function applyPermissions() {
  for (const [name, action] of Object.entries(VIEWS)) if ($('nav' + name)) $('nav' + name).hidden = !can(action);
  $('newcode').hidden = !can('inviteStaff');
  // عدد الأيام في الإشعارات والإعدادات. هنا فقط عند التوقف، ليعرف المستخدم لماذا لا يضيف طلباً
  $('banner').hidden = !shop.expired;
  $('banner').innerHTML = t(shop.shops.plan === 'trial' ? 'banner_trial_over' : 'banner_expired')
    + (shop.role === 'owner' ? `<br><button onclick="openSettings('sub')">${t('subscribe')}</button>` : '');
  if (!can('createOrder') && currentView === 'new') view('dash');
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

let currentView = 'dash', beforeNew = 'dash';
const leaveNew = () => view(can(VIEWS[beforeNew]) ? beforeNew : 'dash');
function view(name) {
  if (name === 'new' && currentView !== 'new') beforeNew = ['dash', 'orders', 'members'].includes(currentView) ? currentView : 'dash';
  if (name !== currentView) scrollTo(0, 0);
  currentView = document.body.dataset.view = name;
  say('');
  for (const v of Object.keys(VIEWS)) {
    $(v + 'view').hidden = v !== name;
    if ($('nav' + v)) $('nav' + v).className = v === (name === 'prices' || name === 'staff' ? 'settings' : name) ? '' : 'off';
  }
  if (name === 'new' && !dueChanged) resetDue();
  if (name === 'dash') loadDash();
  if (name === 'orders') load();
  if (name === 'finance') { finWindow = finForm = paying = null; finance(); }
  if (name === 'staff') { $('codebox').hidden = true; closeLog(); staffList(); }
  if (name === 'settings') { settingsPage = null; settings(); }
  if (name === 'notes') openNotes();
  if (name === 'members') { memberForm = memberOpen = null; members(); }
  if (name === 'prices') { draft = structuredClone(catalog); addingItem = renaming = false; justAdded = new Set(); editor(); }
}

$('lang').onclick = () => {
  setLang(LANG === 'ar' ? 'en' : 'ar');
  try { localStorage.setItem('lang', LANG); } catch (e) { /* تبقى لهذه الجلسة */ }
  say(''); translatePage(); drawAuth(); setDue($('due').value); drawTags(); drawNewPhotos(); draw();
  if (shop) { applyPermissions(); if (!$('home').hidden) view(currentView); }
  if (!$('admin').hidden) drawAdmin();
};
/* ===== الدخول والتسجيل: شاشتان منفصلتان ===== */
let byPhone = true, newRole = 'owner';
try { byPhone = localStorage.getItem('login-by') !== 'email'; } catch (e) { /* الهاتف هو الأصل */ }
function drawAuth() {
  $('idlabel').textContent = t(byPhone ? 'phone_label' : 'email');
  $('email').type = byPhone ? 'tel' : 'email';
  $('email').placeholder = $('suphone').placeholder = byPhone ? TEXT_VARS.phoneExample : 'name@gmail.com';
  $('suphone').placeholder = TEXT_VARS.phoneExample;
  $('idmode').textContent = t(byPhone ? 'use_email' : 'use_phone');
  $('forgotmail').textContent = '✉️ ' + CONTACT_EMAIL;
  $('forgotmail').href = mailLink(inArabic(() => t('forgot_message')));
  const owner = newRole === 'owner';
  $('asowner').className = owner ? 'on' : ''; $('asstaff').className = owner ? '' : 'on';
  $('sushopbox').hidden = $('suhint').hidden = !owner; $('sucodebox').hidden = owner;
  $('signup').textContent = t(owner ? 'start_trial' : 'join_shop');
  $('refnote').hidden = !owner || !refCode.get();
}
function authView(signup) { say(''); $('loginview').hidden = signup; $('signupview').hidden = !signup; $('forgotbox').hidden = true; scrollTo(0, 0); }
$('gosignup').onclick = () => authView(true);
$('gologin').onclick = () => authView(false);
$('asowner').onclick = () => { newRole = 'owner'; drawAuth(); };
$('asstaff').onclick = () => { newRole = 'staff'; drawAuth(); };
$('idmode').onclick = () => { byPhone = !byPhone; $('email').value = ''; $('forgotbox').hidden = true; say(''); drawAuth(); };
document.querySelectorAll('.eye').forEach(b => b.onclick = () => {
  const box = b.previousElementSibling, hidden = box.type === 'password';
  box.type = hidden ? 'text' : 'password'; b.setAttribute('aria-pressed', hidden);
});
const phoneLogin = value => intl(value) + PHONE_LOGIN;
$('login').onclick = e => {
  const id = $('email').value.trim(), password = $('pass').value;
  if (!id || !password) return say(t(byPhone ? 'need_login_phone' : 'need_login_email'));
  if (byPhone && !validPhone(id)) return say(t('need_phone'));
  run(e.target, async () => {
    const res = await db.auth.signInWithPassword({ email: byPhone ? phoneLogin(id) : id, password });
    if (!res.error) { $('pass').value = ''; try { localStorage.setItem('login-by', byPhone ? 'phone' : 'email'); } catch (e) { /* اختياري */ } }
    return res;
  });
};
$('signup').onclick = e => {
  const owner = newRole === 'owner', shopName = $('sushop').value.trim(), code = $('sucode').value.trim(), name = $('suname').value.trim();
  const phone = $('suphone').value, password = $('supass').value;
  if (owner && !shopName) return say(t('need_shop_name'));
  if (!owner && !code) return say(t('need_code'));
  if (!name) return say(t('need_your_name'));
  if (!digits(phone) || !validPhone(phone)) return say(t('need_phone'));
  if (password.length < 8) return say(t('password_short'));
  run(e.target, async () => {
    let res = await accounts({ action: 'signup', phone: intl(phone), password, ...(!owner && { invite: code }) });
    if (res.error) return res;
    res = await db.auth.signInWithPassword({ email: phoneLogin(phone), password });
    if (res.error) return res;
    try { localStorage.setItem('login-by', 'phone'); } catch (e) { /* اختياري */ }
    res = owner ? await db.rpc('create_shop', { shop_name: shopName, owner_name: name, owner_phone: intl(phone) })
      : await db.rpc('join_shop', { invite_code: code, person_name: name });
    $('supass').value = '';
    if (res.error) await refresh(); // الحساب جاهز: تظهر شاشة إكمال التسجيل مع سبب الخطأ
    return res;
  });
};
$('forgot').onclick = e => {
  say('');
  if (byPhone) return $('forgotbox').hidden = !$('forgotbox').hidden;
  const email = $('email').value.trim();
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
    items: c.items.map(x => ({ name: String(x.name), price: +x.price, cat: String(x.cat), ...(x.en && { en: String(x.en) }), ...Object.fromEntries(EXTRA.filter(k => +x[k] > 0).map(k => [k, +x[k]])) })),
    ...(Array.isArray(c.services) && { services: offered(c) }),
    ...(Array.isArray(c.sections) && { sections: sectionsOf(c) }),
    ...(c.fees && { fees: { urgent: +c.fees.urgent || 0, delivery: +c.fees.delivery || 0 } }),
    ...(c.sample && { sample: true }), // اختار أقسامه ولم يكتب أسعاره بعد
    rate: +c.rate,
    sizes: c.sizes.map(([l, w]) => [+l, +w])
  };
  qty = {}; carpets = {}; jobs = []; newSizes = {}; makeForm = null;
  draw();
}
const carpetName = (l, w) => t('carpet_name', { l, w });
const savedCarpet = (l, w) => inArabic(() => carpetName(l, w)); // الاسم المحفوظ في الطلب عربي دائماً
function addCarpet(l, w, n = 1) {
  const key = l + 'x' + w, count = (carpets[key]?.qty || 0) + n;
  if (count > 0) carpets[key] = { l, w, qty: count }; else delete carpets[key];
  draw();
}
function addJob() {
  const name = $('jobname').value.trim(), price = round(+$('jobprice').value);
  if (!name || !(price > 0)) return say(t('need_job'));
  say(''); jobs.push({ name, price, cat: SEWING, qty: 1 }); draw();
}
function addCustom() {
  const l = round(+$('len').value), w = round(+$('wid').value);
  if (!(l > 0 && w > 0)) return say(t('need_carpet_size'));
  say(''); addCarpet(l, w);
}
// الدفع عند التسجيل: لم يدفع، أو دفع كامل المبلغ، أو عربون يُكتب
let payMode = 'none';
function setPayMode(mode) { payMode = mode; if (mode !== 'part') $('paid').value = ''; drawPay(); totals(); if (mode === 'part') $('paid').focus(); }
function drawPay() {
  $('paymode').innerHTML = ['none', 'full', 'part'].map(k => `<button type="button" class="${k === payMode ? 'on' : ''}" aria-pressed="${k === payMode}" onclick="setPayMode('${k}')">${t('paymode_' + k)}</button>`).join('');
  $('paidbox').hidden = payMode !== 'part'; $('methodbox').hidden = payMode === 'none';
  $('methodbox').className = payMode === 'full' ? 'full' : '';
}
function bill() {
  const items = catalog.items.flatMap((x, i) => servicesOf(x).map(k => ({ ...itemLineOf(x, k), qty: qty[qtyKey(i, k)] || 0 }))).filter(x => x.qty > 0)
    .concat(Object.values(carpets).map(c => ({ name: savedCarpet(c.l, c.w), cat: CARPETS, price: round(c.l * c.w * catalog.rate), qty: c.qty, l: c.l, w: c.w })), jobs);
  const base = round(items.reduce((a, x) => a + round(x.price * x.qty), 0)), fees = catalog.fees || {};
  if (items.length && newTags.has('urgent') && fees.urgent > 0) items.push({ name: STRINGS.ar.fee_urgent, price: round(base * fees.urgent / 100), cat: 'other', qty: 1 });
  if (items.length && newTags.has('delivery') && fees.delivery > 0) items.push({ name: STRINGS.ar.fee_delivery, price: round(fees.delivery), cat: 'other', qty: 1 });
  const sub = round(items.reduce((a, x) => a + round(x.price * x.qty), 0));
  const discount = Math.min(sub, Math.max(0, round(+$('disc').value || 0)));
  const total = round(sub - discount);
  const paid = payMode === 'full' ? total : payMode === 'part' ? Math.min(total, Math.max(0, round(+$('paid').value || 0))) : 0;
  return { items, discount, total, paid };
}
function totals() {
  const b = bill();
  $('lines').innerHTML = b.items.map(x => `<div class="sum"><span>${esc(itemLine(x))} ${x.l ? `<button class="alt" style="padding:0 10px" aria-label="${t('decrease')}" onclick="addCarpet(${x.l},${x.w},-1)">−</button>` : jobs.includes(x) ? `<button class="alt" style="padding:0 10px" aria-label="${t('decrease')}" onclick="jobs.splice(${jobs.indexOf(x)},1);draw()">−</button>` : ''}</span><span>${money(round(x.price * x.qty))}</span></div>`).join('')
    + (b.discount ? `<div class="sum"><span>${t('discount')}</span><span>${money(b.discount)}</span></div>` : '')
    + (!b.paid ? '' : b.paid >= b.total ? `<div class="sum"><span>✅ ${t('paid_all')}</span></div>` : `<div class="sum"><span>${t('remaining')}</span><span>${money(round(b.total - b.paid))}</span></div>`);
  if (piecesLine(b.items)) $('lines').innerHTML += `<div class="sum"><b>${piecesLine(b.items)}</b></div>`;
  $('total').textContent = money(b.total);
  $('bill').hidden = !b.items.length;
  drawCar();
}
// تعديل الأسعار أثناء تسجيل طلب لا يمسح ما اختير: نربط الكميات بالاسم والقسم بدل الترتيب
function keepPicked(change) {
  const picked = catalog.items.flatMap((x, i) => SERVICES.map(k => [x.cat + '|' + x.name, k, qty[qtyKey(i, k)]])).filter(([, , n]) => n > 0), rugs = carpets, sewing = jobs;
  change(); carpets = rugs; jobs = sewing;
  for (const [id, k, n] of picked) {
    const i = catalog.items.findIndex(x => x.cat + '|' + x.name === id);
    if (i >= 0 && servicesOf(catalog.items[i]).includes(k)) qty[qtyKey(i, k)] = n;
  }
  draw();
}
let samplePrices = false; // المحل لم يحفظ أسعاره بعد
/* أقسام المحل وخدماته: تظهر للمحل الجديد أول مرة، وبعدها من الإعدادات */
let picks = null;
function sectionPicker(first) {
  picks = picks || { sections: first ? [] : sectionsOf(catalog), services: offered(catalog) };
  const chips = (kind, keys, name) => `<div class="chips">${keys.map(k => `<button type="button" class="chip big${picks[kind].includes(k) ? ' on' : ''}" aria-pressed="${picks[kind].includes(k)}" onclick="togglePick('${kind}','${k}')">${name(k)}</button>`).join('')}</div>`;
  return `<b>${t('sections_question')}</b>${chips('sections', Object.keys(CATEGORIES), k => `${typeof CAT_ICONS[k] === 'string' && k !== CARPETS ? CAT_ICONS[k] + ' ' : ''}${catName(k)}`)}
    ${picks.sections.includes(CLOTHES) ? `<b>${t('offered_title')}</b>${chips('services', SERVICES, k => t('svc_' + k))}` : ''}
    <button type="button" onclick="savePicks(this)">${t(first ? 'next' : 'save')}</button>`;
}
function togglePick(kind, k) {
  const now = picks[kind], order = kind === 'sections' ? Object.keys(CATEGORIES) : SERVICES;
  if (now.includes(k) && now.length === 1 && (kind !== 'sections' || catalog.sections || !samplePrices)) return say(t('need_one_pick'));
  picks[kind] = order.filter(x => x === k ? !now.includes(k) : now.includes(x)); say('');
  if (settingsPage === 'sections' && currentView === 'settings') settings(); else drawSetup();
}
async function savePicks(btn) {
  if (!picks.sections.length) return say(t('need_one_pick'));
  btn.disabled = true; say('');
  const kept = qty, keptCarpets = carpets, keptJobs = jobs;
  const first = samplePrices && !catalog.sections;
  const seed = !samplePrices && picks.sections.includes(SEWING) && !catalog.items.some(x => x.cat === SEWING);
  const data = { ...structuredClone(catalog), ...(seed && { items: structuredClone([...catalog.items, ...DEFAULTS.items.filter(x => x.cat === SEWING)]) }), sections: picks.sections, services: picks.services, ...(samplePrices && { sample: true }) };
  try {
    const { error } = await db.from('catalogs').upsert({ shop_id: shop.shop_id, data, updated_at: new Date().toISOString() }).select('shop_id').single();
    if (error) { btn.disabled = false; return fail('fail_save_change', error); }
    picks = null; useCatalog(data); qty = kept; carpets = keptCarpets; jobs = keptJobs; draw();
    if (currentView === 'settings') openSettings(null);
    if (first) { view('prices'); scrollTo(0, 0); }
    else if (seed) { priceCat = SEWING; priceSew = 'fix'; view('prices'); scrollTo(0, 0); say(t('sewing_added')); }
    else say(t('settings_saved'));
  } catch (e) { btn.disabled = false; say(t('offline')); }
}
function feesPage() {
  const f = catalog.fees || {};
  return `<div class="panel form"><small>${t('fees_hint')}</small><label>${t('fee_urgent_input')}<input id="feeurgent" type="number" min="0" max="300" step="5" inputmode="decimal" value="${f.urgent || ''}"></label>
    <label>${t('fee_delivery_input')}<input id="feedelivery" type="number" min="0" step="0.25" inputmode="decimal" value="${f.delivery || ''}"></label></div><button onclick="saveFees(this)">${t('save')}</button>`;
}
async function saveFees(btn) {
  const urgent = round(+$('feeurgent').value || 0), delivery = round(+$('feedelivery').value || 0);
  say('');
  if (urgent < 0 || urgent > 300 || delivery < 0) return say(t('need_amount'));
  btn.disabled = true;
  const data = { ...structuredClone(catalog), fees: { urgent, delivery }, ...(samplePrices && { sample: true }) };
  try {
    const { error } = await db.from('catalogs').upsert({ shop_id: shop.shop_id, data, updated_at: new Date().toISOString() }).select('shop_id').single();
    if (error) { btn.disabled = false; return fail('fail_save_change', error); }
    keepPicked(() => useCatalog(data)); openSettings(null); say(t('settings_saved'));
  } catch (e) { btn.disabled = false; say(t('offline')); }
}
function drawSetup() {
  const on = samplePrices && shop && can('editPrices');
  $('sample').hidden = !on;
  // محل جديد: الشاشة كلها لسؤال واحد، حتى يختار أقسامه
  const welcome = !!on && !catalog.sections;
  $('newview').classList.toggle('welcome', welcome);
  drawStarter();
  if (!on) return;
  $('sample').className = catalog.sections ? 'note' : 'panel setup';
  $('sample').innerHTML = catalog.sections ? `${t('sample_prices')} <button type="button" class="link" onclick="view('prices')">${t('set_prices')}</button>` : `<div class="hello"><h2>${t('welcome_title')}</h2><p>${t('welcome_text')}</p></div>` + sectionPicker(true);
}
/* خطوات البداية: تختفي وحدها بعد إكمالها، أو بزر الإخفاء */
const starterHidden = () => { try { return localStorage.getItem('starter') === 'done'; } catch (e) { return false; } };
function hideStarter() { try { localStorage.setItem('starter', 'done'); } catch (e) { /* اختياري */ } $('starter').hidden = true; }
function drawStarter() {
  const mine = shop && shop.role === 'owner' && !shop.expired && catalog?.sections;
  const steps = !mine ? [] : [['step_prices', !samplePrices, "view('prices')"], ['step_order', +shop.shops.last_order_number > 0, "view('new')"], ['step_contact', shop.shops.contacts?.length > 0, "openSettings('links')"], ['step_push', pushOn, "view('notes')"]];
  const on = steps.some(([, done]) => !done) && !starterHidden();
  $('starter').hidden = !on;
  $('starter').innerHTML = !on ? '' : `<div class="panel starter"><div class="sum"><b>🚀 ${t('starter_title')}</b><button type="button" class="link" onclick="hideStarter()">${t('starter_hide')}</button></div>${steps.map(([key, done, go]) =>
    done ? `<span class="done">✅ ${t(key)}</span>` : `<button type="button" class="step-go" onclick="${go}">◻️ ${t(key)}</button>`).join('')}</div>`;
  if (on) $('sample').hidden = true; // البطاقة تذكّر بالأسعار، فلا داعي للتنبيه الثاني
}
// لمسة على الكرت تضيف قطعة. العدّاد يظهر للأصناف المختارة فقط
function itemCard(icon, name, price, n, plus, minus, type) {
  const top = `<i aria-hidden="true">${icon}</i>${name}<small>${money(price)}</small>`;
  return n > 0 ? `<div class="item on"><span>${top}</span><span class="qty"><button type="button" aria-label="${t('add_plain')}" onclick="${plus}">+</button>${type ? `<input type="number" min="0" step="any" aria-label="${t('quantity')}" value="${n}" onchange="${type}">` : `<b>${n}</b>`}<button type="button" class="alt" aria-label="${t('decrease')}" onclick="${minus}">−</button></span></div>`
    : `<div class="item"><button type="button" class="pick" onclick="${plus}">${top}</button></div>`;
}
/* ===== مقاسات الزبون: لقسم الخياطة. محفوظة على رقم هاتفه، وتظهر في الطلب الجديد وداخل الطلب ===== */
const SIZES = ['neck', 'shoulder', 'chest', 'waist', 'hip', 'sleeve', 'wrist', 'length', 'bottom', 'top', 'skirt', 'leg', 'thigh', 'hem'];
const sizeBook = {}; // آخر 9 خانات من الرقم ← المقاسات، أو null إن لم تُسجَّل
let sizeForm = null, sizeSig = '', sewTab = 'fix', makeForm = null, newSizes = {}; // newSizes: مقاسات كُتبت في التفصيل وتُحفظ مع الطلب
const sizeKey = phone => { const d = digits(phone || ''); return d && validPhone(d) ? intl(d).slice(-9) : ''; };
const sewing = items => items.some(x => x.cat === SEWING);
async function loadSizes(key) {
  if (key in sizeBook) return;
  sizeBook[key] = undefined;
  try {
    const { data, error } = await db.rpc('get_sizes', { mobile: key });
    if (error) throw error;
    sizeBook[key] = data || null; redrawSizes();
  } catch (e) { delete sizeBook[key]; }
}
function redrawSizes() { drawSizes(); if (currentView === 'orders') list(); }
function drawSizes() {
  const on = !!shop && !!catalog && cat === SEWING;
  $('sizebox').hidden = !on;
  if (!on) { $('sizebox').innerHTML = sizeSig = ''; return; }
  const key = sizeKey($('cphone').value), book = key ? sizeBook[key] : null;
  if (key && book === undefined) loadSizes(key);
  // لا نعيد الرسم إلا إن تغيّر ما يُعرض: ترك خانة الهاتف والضغط على زر هنا يحدثان معاً، وإعادة الرسم تضيّع الضغطة
  const sig = JSON.stringify([LANG, key, book === undefined ? 0 : book, makeForm && [makeForm.name, makeForm.picks], !makeForm && sizeForm?.key]);
  if (sig === sizeSig) return;
  sizeSig = sig;
  $('sizebox').innerHTML = makeForm ? makeBox(book) : sizesBox($('cphone').value) || `<div class="panel sizes"><b>📏 ${t('sizes_book')}</b><small>${t('sizes_need_phone')}</small><button type="button" class="alt" onclick="askSizePhone()">${t('sizes_write_phone')}</button></div>`;
}
/* تفصيل قطعة: خيارات، ثم مقاساتها هي فقط، ثم السعر. تُضاف سطراً واحداً على الطلب */
function openMake(i) {
  const x = catalog.items[i], g = GARMENTS[x.name];
  makeForm = { name: x.name, price: x.price, note: '', sizes: {}, groups: [FABRIC, ...(g?.options || [])], picks: [FABRIC[0]], keys: g?.sizes || SIZES };
  draw(); $('sizebox').scrollIntoView({ block: 'start', behavior: 'smooth' });
}
function pickOption(n, value) { makeForm.picks[n] = makeForm.picks[n] === value && n ? null : value; drawSizes(); }
function makeBox(book) {
  const f = makeForm, value = k => f.sizes[k] ?? newSizes[k] ?? book?.sizes[k] ?? '';
  return `<div class="panel sizes form"><b>${GARMENTS[f.name]?.icon || '🧵'} ${esc(itemName(f.name))}</b>
    ${f.groups.map((g, n) => `<div class="chips" role="group">${g.map(v => `<button type="button" class="chip${f.picks[n] === v ? ' on' : ''}" aria-pressed="${f.picks[n] === v}" onclick="pickOption(${n},'${v}')">${esc(LANG === 'ar' ? v : ITEM_EN[v])}</button>`).join('')}</div>`).join('')}
    <b>📏 ${t('make_sizes')}</b>${book ? `<small>${t('make_known')}</small>` : ''}
    <div class="size-grid">${f.keys.map(k => `<label>${t('size_' + k)}<input type="number" min="0" max="300" step="any" inputmode="decimal" value="${esc(String(value(k)))}" oninput="makeForm.sizes.${k}=this.value"></label>`).join('')}</div>
    <input maxlength="40" aria-label="${t('make_note')}" placeholder="${t('make_note')}" value="${esc(f.note)}" oninput="makeForm.note=this.value">
    <label>${t('make_price')}<input type="number" min="0" step="any" inputmode="decimal" value="${esc(String(f.price))}" oninput="makeForm.price=this.value"></label>
    <div class="pay"><button type="button" onclick="addMake()">${t('make_add')}</button><button type="button" class="alt" onclick="makeForm=null;draw()">${t('cancel')}</button></div></div>`;
}
function addMake() {
  const f = makeForm, price = round(+f.price), typed = {};
  if (!(price > 0)) return say(t('need_make_price'));
  for (const [k, v] of Object.entries(f.sizes)) { if (v === '') continue; if (!(+v > 0 && +v <= 300)) return say(t('need_size', { name: t('size_' + k) })); typed[k] = round(+v); }
  Object.assign(newSizes, typed);
  const details = [...f.picks.filter(Boolean), f.note.trim().replace(/[()]/g, '')].filter(Boolean).join('، ');
  jobs.push({ name: `${f.name} (${details})`.slice(0, 100), price, cat: SEWING, qty: 1 });
  makeForm = null; draw(); say(t('make_added'));
}
// بعد حفظ الطلب: ما كُتب من مقاسات يُضاف إلى دفتر الزبون، والباقي يبقى كما هو
async function keepNewSizes(phone) {
  const key = sizeKey(phone), typed = newSizes; newSizes = {};
  if (!key || !Object.keys(typed).length) return;
  try {
    const old = await db.rpc('get_sizes', { mobile: key });
    if (old.error) throw old.error;
    const sizes = { ...old.data?.sizes, ...typed }, note = old.data?.note || '';
    const { error } = await db.rpc('save_sizes', { mobile: key, new_sizes: sizes, new_note: note });
    if (error) throw error;
    sizeBook[key] = { sizes, note, day: shopToday() };
  } catch (e) { say(t('sizes_failed')); }
}
function askSizePhone() { $('cphone').scrollIntoView({ block: 'center' }); $('cphone').focus({ preventScroll: true }); }
function sizesBox(phone) {
  const key = sizeKey(phone);
  if (!key) return '';
  const now = sizeBook[key];
  if (now === undefined) { loadSizes(key); return `<div class="panel sizes"><b>📏 ${t('sizes_title')}</b><small>${t('loading')}</small></div>`; }
  if (sizeForm?.key === key) return `<div class="panel sizes form"><b>📏 ${t('sizes_title')}</b><div class="size-grid">${SIZES.map(k => `<label>${t('size_' + k)}<input type="number" min="0" max="300" step="any" inputmode="decimal" value="${esc(String(sizeForm.sizes[k] ?? ''))}" oninput="sizeForm.sizes.${k}=this.value"></label>`).join('')}</div>
    <input maxlength="300" placeholder="${t('sizes_note')}" aria-label="${t('sizes_note')}" value="${esc(sizeForm.note)}" oninput="sizeForm.note=this.value">
    <div class="pay"><button type="button" onclick="saveSizes(this)">${t('save')}</button><button type="button" class="alt" onclick="sizeForm=null;redrawSizes()">${t('cancel')}</button></div></div>`;
  const edit = can('createOrder') ? `<button type="button" class="link" onclick="openSizes('${key}')">${t(now ? 'edit' : 'sizes_add')}</button>` : '';
  return !now ? (edit && `<div class="panel sizes"><div class="sum"><b>📏 ${t('sizes_none')}</b>${edit}</div></div>`)
    : `<div class="panel sizes"><div class="sum"><b>📏 ${t('sizes_title')}</b>${edit}</div><div class="size-list">${SIZES.filter(k => now.sizes[k]).map(k => `<span>${t('size_' + k)} <b>${now.sizes[k]}</b></span>`).join('')}</div>${now.note ? `<span>${esc(now.note)}</span>` : ''}<small>${t('sizes_day', { date: dmy(now.day) })}</small></div>`;
}
function openSizes(key) { const now = sizeBook[key]; sizeForm = { key, sizes: { ...now?.sizes }, note: now?.note || '' }; redrawSizes(); }
async function saveSizes(btn) {
  const f = sizeForm, clean = {};
  for (const k of SIZES) { const v = f.sizes[k]; if (v === undefined || v === '' || v === null) continue; if (!(+v > 0 && +v <= 300)) return say(t('need_size', { name: t('size_' + k) })); clean[k] = round(+v); }
  say(''); btn.disabled = true;
  try {
    const { error } = await db.rpc('save_sizes', { mobile: f.key, new_sizes: clean, new_note: f.note.trim() });
    if (error) { btn.disabled = false; return fail('fail_save_change', error); }
    sizeBook[f.key] = Object.keys(clean).length || f.note.trim() ? { sizes: clean, note: f.note.trim(), day: shopToday() } : null;
    sizeForm = null; redrawSizes(); say(t('sizes_saved'));
  } catch (e) { btn.disabled = false; say(t('offline')); }
}
function setQty(i, v) { qty[i] = Math.max(0, round(+v || 0)); draw(); }
function draw() {
  const sections = sectionsOf(catalog);
  if (!sections.includes(cat)) cat = sections[0];
  $('tabs').hidden = sections.length < 2;
  $('tabs').style.gridTemplateColumns = `repeat(${sections.length},1fr)`;
  $('tabs').innerHTML = sections.map(c => `<button class="${c === cat ? 'on' : ''}" onclick="cat='${c}';draw()"><i>${CAT_ICONS[c]}</i>${catName(c)}</button>`).join('');
  const services = cat === CLOTHES ? offered(catalog) : ['wash'];
  if (!services.includes(service)) service = services[0];
  // كم قطعة اختيرت في كل خدمة، حتى لا تُنسى عند التنقل بينها
  const picked = k => round(catalog.items.reduce((a, x, i) => a + (x.cat === CLOTHES ? qty[qtyKey(i, k)] || 0 : 0), 0));
  const sewn = make => round(catalog.items.reduce((a, x, i) => a + (x.cat === SEWING && isMake(x) === make ? qty[i] || 0 : 0), 0) + jobs.filter(x => isMake(x) === make).length);
  if (cat !== SEWING) makeForm = null;
  const sewTabs = cat !== SEWING ? '' : `<div class="tabs service" style="grid-template-columns:repeat(2,1fr)">${['fix', 'make'].map(k => `<button type="button" class="${k === sewTab ? 'on' : ''}" onclick="sewTab='${k}';makeForm=null;draw()">${t('sew_' + k)}${sewn(k === 'make') ? `<b class="count">${sewn(k === 'make')}</b>` : ''}</button>`).join('')}</div>`;
  $('items').innerHTML = sewTabs + (services.length > 1 ? `<div class="tabs service" style="grid-template-columns:repeat(${services.length},1fr)">${services.map(k => `<button type="button" class="${k === service ? 'on' : ''}" onclick="service='${k}';draw()">${t('svc_' + k)}${picked(k) ? `<b class="count">${picked(k)}</b>` : ''}</button>`).join('')}</div>` : '')
    + catalog.items.map((x, i) => {
      const price = priceFor(x, cat === CLOTHES ? service : 'wash'), key = qtyKey(i, cat === CLOTHES ? service : 'wash');
      if (x.cat !== cat || !(price > 0) || (cat === SEWING && isMake(x) !== (sewTab === 'make'))) return '';
      if (isMake(x)) return `<div class="item${makeForm?.name === x.name ? ' on' : ''}"><button type="button" class="pick" onclick="openMake(${i})"><i aria-hidden="true">${GARMENTS[x.name]?.icon || '🧵'}</i>${esc(itemName(x.name).replace(/^تفصيل /, ''))}<small>${t('make_from', { amount: money(price) })}</small></button></div>`;
      return itemCard(itemIcon(x.name, x.cat), esc(itemName(x.name)), price, qty[key] || 0, `setQty('${key}',(qty['${key}']||0)+1)`, `setQty('${key}',(qty['${key}']||0)-1)`, `setQty('${key}',this.value)`);
    }).join('');
  if (cat !== CARPETS && shop && can('editPrices')) $('items').innerHTML += `<button type="button" class="add-card" onclick="addFromOrder()"><i>+</i>${t(cat === CLOTHES ? 'add_piece' : 'add_service')}</button>`;
  if (cat === CLOTHES && !catalog.items.some(x => x.cat === CLOTHES && priceFor(x, service) > 0)) $('items').innerHTML += `<div class="panel empty"><span>${t('no_svc_price', { service: t('svc_' + service) })}</span>${shop && can('editPrices') ? `<button type="button" onclick="openPriceList('${service}')">${t('write_prices')}</button>` : `<small>${t('ask_owner_prices')}</small>`}</div>`;
  if (cat === CARPETS) $('items').innerHTML = catalog.sizes.map(([l, w]) => itemCard(CARPET_ICON, carpetName(l, w), round(l * w * catalog.rate), carpets[l + 'x' + w]?.qty || 0, `addCarpet(${l},${w})`, `addCarpet(${l},${w},-1)`)).join('')
    + `<b>${t('custom_size')}</b><div class="item custom"><input id="len" type="number" min="0" step="any" placeholder="${t('length')}"><input id="wid" type="number" min="0" step="any" placeholder="${t('width')}"><button onclick="addCustom()">${t('add_plain')}</button></div>`;
  if (cat === SEWING && sewTab === 'make' && !catalog.items.some(isMake)) $('items').innerHTML += `<div class="panel empty"><span>${t('make_empty')}</span>${shop && can('editPrices') ? `<button type="button" onclick="openMakePrices()">✨ ${t('ready_make')}</button>` : `<small>${t('ask_owner_prices')}</small>`}</div>`;
  if (cat === SEWING && sewTab === 'fix') $('items').innerHTML += `<b>${t('job_title')}</b><div class="item custom job"><input id="jobname" maxlength="60" aria-label="${t('job_name')}" placeholder="${t('job_name')}"><input id="jobprice" type="number" min="0" step="any" inputmode="decimal" aria-label="${t('price')}" placeholder="${t('price')}"><button onclick="addJob()">${t('add_plain')}</button></div>`;
  if (!$('save').disabled && (makeForm || bill().items.length)) hideReceipt();
  drawSizes();
  drawSetup();
  totals();
}
$('disc').oninput = $('paid').oninput = totals;
// موعد التسليم: عدد أيام بدل التقويم
const DUE_DAYS = [0, 1, 2, 3, 4, 5, 6, 7, 10, 14, 21, 30];
const shortDate = d => `${new Date(d + 'T12:00').toLocaleDateString(LANG === 'ar' ? 'ar' : 'en-GB', { weekday: 'long' })} ${+d.slice(8)}/${+d.slice(5, 7)}`;
const dueLabel = n => n === 0 ? t('due_today') : n === 1 ? t('due_tomorrow') : n === 2 ? t('due_two') : t(n > 10 ? 'due_many' : 'due_days', { n });
function dueOptions(chosen) {
  const days = DUE_DAYS.map(n => [day(n), n]);
  // موعد قديم أو خارج القائمة يبقى ظاهراً كما هو
  return (days.some(([d]) => d === chosen) ? '' : `<option value="${chosen || ''}" selected>${chosen ? shortDate(chosen) : '—'}</option>`)
    + days.map(([d, n]) => `<option value="${d}"${d === chosen ? ' selected' : ''}>${dueLabel(n)} · ${shortDate(d)}</option>`).join('');
}
let dueChanged = false;
function setDue(value) { $('due').innerHTML = dueOptions(value); }
// السيارة تخلص اليوم، وغيرها بعد يومين
const carOrder = () => { const items = catalog ? bill().items : []; // عند بدء التشغيل لا توجد أسعار بعد
  return items.length ? allCars(items) : cat === CARS; };
const usualDue = () => day(carOrder() ? 0 : catalog && jobs.some(isMake) ? 7 : 2); // التفصيل أسبوع
function resetDue() { dueChanged = false; setDue(usualDue()); }
function drawCar() {
  const only = carOrder(), some = only || bill().items.some(x => x.cat === CARS);
  $('platebox').hidden = !some;
  $('memberlink').hidden = !(some && shop);
  if (some && shop) $('memberlink').innerHTML = menuButton('⭐', t('members_title'), memberList.length ? t('members_note', { n: memberList.filter(liveMember).length }) : t('members_offer'), "view('members')");
  $('cname').placeholder = t(only ? 'name_optional' : 'customer_name');
  $('cphone').placeholder = only ? t('phone_optional') : t('phone_short');
  $('cphone').dir = only && !$('cphone').value ? document.documentElement.dir : 'ltr';
  if (!dueChanged && $('due').options.length && $('due').value !== usualDue()) setDue(usualDue());
}
$('due').onchange = () => dueChanged = true;
$('save').onclick = async () => {
  const phone = digits($('cphone').value), b = bill(), due = $('due').value, only = allCars(b.items);
  const plate = $('platebox').hidden ? '' : cleanPlate($('cplate').value), name = $('cname').value.trim() || (only ? plate : '');
  say('');
  if (makeForm) { if (cat !== SEWING) { cat = SEWING; draw(); } $('sizebox').scrollIntoView({ block: 'center' }); return say(t('make_finish', { name: itemName(makeForm.name) })); }
  if (!b.items.length) return say(t('need_items'));
  if (only ? !name : !name || !phone) return say(t(only ? 'need_plate' : 'need_customer'));
  if (phone ? !validPhone(phone) : !only) return say(t('need_phone'));
  if (!due || due < day()) return say(t('need_due'));
  const friend = digits($('friend')?.value || '');
  if (friend && (!validPhone(friend) || intl(friend) === intl(phone))) return say(t('err_friend'));
  $('save').disabled = true;
  try {
    const row = { shop_id: shop.shop_id, client_key: orderKey, customer_name: name, customer_phone: phone, plate, ...(newTags.has('delivery') && { address: $('address').value.trim(), visit_time: $('visittime').value || null }), due_date: due, pay_method: $('method').value, tags: [...newTags], note: $('note').value.trim(), ...(gift && b.discount > 0 && { reward_name: gift.name, reward_points: gift.points }), ...(friend && { referred_by: intl(friend) }), ...b };
    const insert = () => db.from('orders').insert(row).select('id, number, track').single();
    let { data, error } = await insert(), earlier = null;
    // المحاولة السابقة وصلت رغم انقطاع الإنترنت: لا ننشئ طلباً ثانياً، إلا إذا غيّر الموظف الطلب بعدها
    if (error && /orders_client_key/.test(error.message)) {
      const old = await db.from('orders').select('id, number, track, customer_name, customer_phone, plate, items, total, paid').eq('shop_id', shop.shop_id).eq('client_key', orderKey).maybeSingle();
      if (old.error) error = old.error;
      else if (old.data && orderSign(old.data) === orderSign(row)) ({ data } = old), error = null;
      else { earlier = old.data?.number; row.client_key = orderKey = newKey(); ({ data, error } = await insert()); }
    }
    if (error) fail('fail_save_order', error);
    else {
      $('wa').href = receiptLink({ number: data.number, track: data.track, customer_name: name, customer_phone: phone, plate, due_date: due, ...b });
      $('sms').href = receiptSms({ number: data.number, customer_phone: phone, due_date: due, ...b });
      $('sent').hidden = !phone; // بلا رقم لا توجد رسالة
      $('label').innerHTML = clothLabel({ number: data.number, customer_name: name, ...b });
      $('label').hidden = !$('label').innerHTML;
      gift = null; clearPoints(); finishRequest(phone); keepNewSizes(phone); makeForm = null;
      shop.shops.last_order_number = data.number;
      emptyForm();
      const queue = newPhotos; newPhotos = []; drawNewPhotos();
      if (queue.length) say(t('uploading'));
      const failed = await uploadPhotos(data.id, queue.map(p => p.blob));
      queue.forEach(p => URL.revokeObjectURL(p.url));
      say(earlier ? t('order_saved_twice', { id: data.number, earlier }) : t(failed ? 'order_saved_no_photos' : 'order_saved', { id: data.number }));
    }
  } catch (e) { say(t('offline')); }
  $('save').disabled = false;
};

/* ===== احكي الطلب: الموظف يحكي أو يكتب، والتطبيق يعبّئ الشاشة، ثم يراجع ويحفظ بنفسه. الفهم في js/voice.js ===== */
const Speech = window.SpeechRecognition || window.webkitSpeechRecognition;
let listening = null, micBlocked = !Speech, voiceSet = null; // voiceSet: ما عبّأه الصوت آخر مرة
const itemsSign = () => JSON.stringify([qty, carpets, jobs]);
function drawMic() {
  $('mic').textContent = listening ? '⏹️ ' + t('voice_stop') : '🎤 ' + t('voice_start');
  $('mic').className = listening ? 'danger' : '';
}
function openVoice() { $('voicebox').hidden = false; $('mic').setAttribute('aria-expanded', 'true'); }
function voiceOff(text) { micBlocked = true; say(text); $('voicetext').focus(); }
$('mic').onclick = () => {
  if (listening) return listening.stop();
  openVoice();
  if (micBlocked) { $('voicetext').focus(); return say(t('voice_no_mic')); }
  const mic = new Speech(); let heard = '', failed = '';
  mic.lang = 'ar-JO'; mic.interimResults = true; mic.maxAlternatives = 1;
  mic.onresult = e => { heard = [...e.results].map(r => r[0].transcript).join(' ').trim(); $('voicetext').value = heard; };
  mic.onerror = e => failed = e.error;
  mic.onend = () => {
    listening = null; drawMic();
    if (/not-allowed|service-not-allowed|audio-capture|language-not-supported/.test(failed)) return voiceOff(t('voice_no_mic'));
    if (heard) fillFromVoice(); else if (failed !== 'aborted') say(t(failed === 'network' ? 'offline' : 'voice_nothing'));
  };
  try { mic.start(); listening = mic; say(''); $('voicetext').value = ''; $('voiceout').hidden = true; drawMic(); } catch (e) { voiceOff(t('voice_no_mic')); }
};
$('voicefill').onclick = () => $('voicetext').value.trim() ? fillFromVoice() : $('voicetext').focus();
function fillFromVoice() {
  const offeredHere = sectionsOf(catalog), list = catalog.items.map((x, i) => ({ x, i })).filter(({ x }) => offeredHere.includes(x.cat) && !isMake(x) && servicesOf(x).length);
  const r = readOrder($('voicetext').value, list.map(({ x }) => x.name));
  const rugs = offeredHere.includes(CARPETS) ? r.carpets : [], any = rugs.length || r.items.length;
  // إعادة الحكي تمسح ما عبّأه الصوت قبلها، حتى لا تبقى أصناف زبون أو رقمه مع زبون آخر. ما اختاره الموظف بيده لا يُمسح دون سؤال
  const old = voiceSet, untouched = old && itemsSign() === old.items;
  if (any && bill().items.length && !untouched && !confirm(t('voice_replace'))) return;
  if (old) {
    for (const id of ['cname', 'cphone', 'note']) if (old[id] && $(id).value === old[id]) $(id).value = '';
    old.tags.forEach(k => newTags.delete(k));
    if (old.due && $('due').value === old.due) resetDue();
  }
  if (any || untouched) { qty = {}; carpets = {}; jobs = []; }
  if (any) {
    for (const c of rugs) { const l = round(c.l), w = round(c.w), key = l + 'x' + w; carpets[key] = { l, w, qty: (carpets[key]?.qty || 0) + c.qty }; }
    for (const { id, qty: n } of r.items) { const { x, i } = list[id], key = qtyKey(i, servicesOf(x)[0]); qty[key] = (qty[key] || 0) + n; }
    cat = rugs.length ? CARPETS : list[r.items[0].id].x.cat;
  }
  if (r.name) $('cname').value = r.name;
  if (r.phone) $('cphone').value = r.phone;
  if (r.note) $('note').value = r.note;
  const tags = r.tags.filter(k => !newTags.has(k)); tags.forEach(k => newTags.add(k));
  if (r.due !== null) { dueChanged = true; setDue(day(r.due)); }
  voiceSet = { items: itemsSign(), cname: r.name, cphone: r.phone, note: r.note, tags, due: r.due === null ? '' : day(r.due) };
  clearCustomer(); drawTags(); draw();
  if (r.name || r.phone) customerTyping({ target: $(r.phone ? 'cphone' : 'cname') }); // زبون سابق: يظهر رقمه بلمسة
  const missing = [...(!any && !r.missing.includes('size') ? ['items'] : []), ...r.missing, ...(!r.name && !$('cname').value ? ['name'] : []), ...(r.due === null ? ['due'] : [])];
  $('voiceout').hidden = false;
  $('voiceout').innerHTML = `<b>${t('voice_check')}</b>` + missing.map(k => `<span class="bad">• ${t('voice_miss_' + k)}</span>`).join('')
    + (r.unknown.length ? `<span>${t('voice_unknown', { words: esc(r.unknown.join(' ')) })}</span>` : '');
  saveDraft();
}
function closeVoice() { if (listening) { listening.onend = null; listening.abort(); listening = null; } voiceSet = null; $('voicetext').value = ''; $('voicebox').hidden = $('voiceout').hidden = true; $('mic').setAttribute('aria-expanded', 'false'); drawMic(); }

/* ===== الطلب الذي لم يُحفظ بعد: نسخة على هذا الجهاز فقط، تعود إذا أُعيد فتح التطبيق ===== */
const newKey = () => crypto.randomUUID ? crypto.randomUUID() : '10000000-1000-4000-8000-100000000000'.replace(/[018]/g, c => (c ^ crypto.getRandomValues(new Uint8Array(1))[0] & 15 >> c / 4).toString(16));
let orderKey = newKey(); // يبقى نفسه حتى يُحفظ الطلب، فلا تتكرر المحاولة
const orderSign = o => JSON.stringify([o.customer_name, o.customer_phone, o.plate || '', round(+o.total), round(+o.paid), o.items.map(x => [x.name, +x.price, +x.qty])]);
const DRAFT_FIELDS = ['cname', 'cphone', 'cplate', 'disc', 'paid', 'note', 'address', 'visittime'];
function dropDraft() { clearTimeout(draftTimer); $('draftnote').hidden = true; try { localStorage.removeItem('draft'); } catch (e) { /* اختياري */ } }
function emptyForm() {
  qty = {}; carpets = {}; jobs = []; newSizes = {}; makeForm = null; fromRequest = null; newTags.clear(); payMode = 'none'; DRAFT_FIELDS.forEach(id => $(id).value = ''); drawTags();
  $('method').value = 'cash'; orderKey = newKey(); clearCustomer(); closeVoice(); resetDue(); draw(); dropDraft();
}
function discardDraft() { if (!confirm(t('draft_confirm'))) return; clearPoints(); emptyForm(); }
let draftTimer;
function saveDraft() {
  if (!shop || !catalog || $('save').disabled) return;
  try {
    if (!bill().items.length && !makeForm && !DRAFT_FIELDS.some(id => $(id).value)) return localStorage.removeItem('draft');
    const disc = gift ? Math.max(0, round((+$('disc').value || 0) - gift.amount)) || '' : $('disc').value; // الهدية تُختار من جديد
    localStorage.setItem('draft', JSON.stringify({ at: Date.now(), shop: shop.shop_id, prices: JSON.stringify(catalog), orderKey, cat, service, sewTab, qty, carpets, jobs, newSizes, makeForm, fromRequest, payMode, tags: [...newTags],
      method: $('method').value, due: dueChanged ? $('due').value : '', photos: newPhotos.length, fields: Object.fromEntries(DRAFT_FIELDS.map(id => [id, id === 'disc' ? disc : $(id).value])) }));
  } catch (e) { /* التخزين ممنوع أو ممتلئ: يعمل التطبيق بدونه */ }
}
function restoreDraft() {
  let d = null;
  try { d = JSON.parse(localStorage.getItem('draft')); } catch (e) { /* لا شيء */ }
  if (!d || !can('createOrder') || bill().items.length || $('cname').value || $('cphone').value) return;
  if (d.shop !== shop.shop_id || Date.now() - d.at > 12 * 3600000) return dropDraft();
  // تغيّرت الأسعار: نعيد بيانات الزبون فقط، حتى لا يُحسب الطلب بسعر قديم
  const same = d.prices === JSON.stringify(catalog);
  if (same) ({ cat, service, sewTab, qty, carpets, jobs, newSizes, makeForm } = d);
  ({ orderKey, fromRequest, payMode } = d); newTags = new Set(d.tags);
  for (const id of DRAFT_FIELDS) $(id).value = d.fields[id] || '';
  view('new'); drawTags(); $('visittime').value = d.fields.visittime || ''; $('method').value = d.method; sizeSig = ''; draw();
  if (d.due && d.due >= day()) { dueChanged = true; setDue(d.due); }
  $('draftnote').hidden = false;
  $('draftnote').innerHTML = `${t(same ? 'draft_back' : 'draft_back_prices')}${d.photos ? ' ' + t('draft_photos') : ''} <button type="button" class="link" onclick="discardDraft()">${t('draft_clear')}</button>`;
  if ($('cphone').value) checkPoints();
}
for (const type of ['input', 'click', 'change']) $('newview').addEventListener(type, () => { clearTimeout(draftTimer); draftTimer = setTimeout(saveDraft, 300); });
addEventListener('pagehide', saveDraft);
document.addEventListener('visibilitychange', () => { if (document.hidden) saveDraft(); });
// إيصال الطلب السابق يختفي عندما يبدأ طلب جديد، حتى لا يُرسل لزبون آخر
function hideReceipt() { $('sent').hidden = $('label').hidden = true; }
$('newview').addEventListener('input', hideReceipt);

/* ===== زبون سابق: يظهر أثناء كتابة الاسم أو الهاتف، ولمسة واحدة تعبئ الخانتين ===== */
let custLatest = 0, custTimer, custFound = [];
function clearCustomer() { clearTimeout(custTimer); custLatest++; custFound = []; $('cust').innerHTML = ''; $('cust').hidden = true; }
async function customerOrders(filterBy) {
  const { data, error } = await filterBy(db.from('orders').select('customer_name, customer_phone, plate, total, paid, status').eq('shop_id', shop.shop_id).neq('status', 'cancelled'))
    .order('id', { ascending: false }).limit(200);
  return error ? [] : data;
}
function customerTyping(event) {
  clearCustomer();
  const byPhone = event.target.id === 'cphone', num = digits($('cphone').value), name = $('cname').value.trim();
  if (byPhone ? num.length < 4 : name.length < 2) return;
  custTimer = setTimeout(async () => {
    const mine = ++custLatest;
    try {
      const rows = await customerOrders(q => byPhone ? q.like('customer_phone', `%${phoneCore(num)}%`) : q.neq('customer_phone', '').filter('customer_name', 'imatch', loose(name)));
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
  $('cname').value = customer_name; $('cphone').value = customer_phone; checkPoints();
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
$('cphone').onchange = checkPoints;
$('cphone').addEventListener('input', drawSizes); // تظهر المقاسات فور اكتمال الرقم
/* سيارة سابقة: يكفي جزء من رقم اللوحة */
let carsFound = [];
$('cplate').oninput = () => {
  clearCustomer();
  $('label').hidden = true;
  const key = plateKey($('cplate').value);
  if (key.length < 3) return;
  // المشترك يظهر فوراً مع زر تسجيل الغسلة، دون طلب جديد
  const subscribed = memberList.filter(m => liveMember(m) && plateKey(m.plate).includes(key)).slice(0, 3);
  const memberChips = subscribed.map(m => `<button type="button" class="chip member" onclick="washFromOrder(${m.id})">⭐ ${memberName(m)} · ${memberLeft(m)} — ${t('log_wash')}</button>`).join('');
  $('cust').hidden = !memberChips; $('cust').innerHTML = memberChips;
  custTimer = setTimeout(async () => {
    const mine = ++custLatest;
    try {
      const rows = await customerOrders(q => q.like('plate_key', `%${key}%`));
      if (mine !== custLatest) return;
      const seen = new Set();
      carsFound = rows.filter(o => !seen.has(plateKey(o.plate)) && seen.add(plateKey(o.plate))).slice(0, 4).map(o => ({ ...o, rows: rows.filter(x => plateKey(x.plate) === plateKey(o.plate)) }));
      $('cust').hidden = !carsFound.length && !memberChips;
      $('cust').innerHTML = memberChips + carsFound.map((o, i) => `<button type="button" class="chip" onclick="pickCar(${i})">${whoIs(o)}</button>`).join('');
    } catch (e) { /* مجرد مساعدة */ }
  }, 300);
};
function pickCar(i) {
  const o = carsFound[i], debt = sum(o.rows.filter(x => x.status === 'delivered').map(x => x.total - x.paid));
  // آخر اسم ورقم معروفين لهذه السيارة
  const named = o.rows.find(x => realName(x)), called = o.rows.find(x => x.customer_phone);
  clearCustomer();
  $('cplate').value = o.plate; $('cname').value = named ? realName(named) : ''; $('cphone').value = called?.customer_phone || '';
  drawCar(); checkPoints();
  $('cust').hidden = false;
  $('cust').innerHTML = `<span>${t('known_car', { count: o.rows.length })}</span>${debt > 0 ? ` <b class="bad">${t('customer_debt', { amount: money(debt) })}</b>` : ''}`;
}

/* ===== ملاحظات الطلب ===== */
// تُحفظ الرموز في قاعدة البيانات، والتسمية من ملف النصوص
const TAGS = ['urgent', 'delivery', 'packing', 'stain'];
const tagButtons = (chosen, action) => TAGS.map(k => `<button type="button" class="chip${chosen.has(k) ? ' on' : ''}" aria-pressed="${chosen.has(k)}" onclick="${action}('${k}')">${t('tag_' + k)}</button>`).join('');
const flip = (set, k) => set.has(k) ? set.delete(k) : set.add(k);
let newTags = new Set(), editing = null; // editing: الطلب المفتوح لتعديل ملاحظاته
function drawTags() {
  $('tags').innerHTML = tagButtons(newTags, 'toggleNewTag');
  drawPay();
  $('visitbox').hidden = !newTags.has('delivery');
  $('visittime').innerHTML = timeOptions($('visittime').value);
}
function toggleNewTag(k) { flip(newTags, k); drawTags(); totals(); }
/* التوصيل والعمل المتنقل: عنوان (نص أو رابط موقع من واتساب) وساعة */
const clockText = v => new Date('2000-01-01T' + v.slice(0, 5)).toLocaleTimeString(LANG === 'ar' ? 'ar-u-nu-latn' : 'en-US', { hour: 'numeric', minute: '2-digit' });
function timeOptions(chosen) {
  const now = (chosen || '').slice(0, 5), slots = Array.from({ length: 34 }, (_, i) => `${String(7 + (i >> 1)).padStart(2, '0')}:${i % 2 ? '30' : '00'}`).filter(v => v < '24:00');
  if (now && !slots.includes(now)) slots.push(now), slots.sort();
  return `<option value="">${t('any_time')}</option>` + slots.map(v => `<option value="${v}"${v === now ? ' selected' : ''}>${clockText(v)}</option>`).join('');
}
const MAP_LINK = /https:\/\/(?:maps\.app\.goo\.gl|goo\.gl\/maps|(?:www\.|maps\.)?google\.[a-z.]{2,6}\/maps|maps\.google\.com|maps\.apple\.com)[^\s"'<>]*/i;
const mapUrl = address => MAP_LINK.exec(address)?.[0] || 'https://www.google.com/maps/search/?api=1&query=' + encodeURIComponent(address);
const addressText = address => address.replace(MAP_LINK, '').trim() || t('map_place');
function visitView(o) {
  if (!o.address && !o.visit_time) return '';
  const text = inArabic(() => t('on_way', { shop: shop.shops.name }));
  return `<div class="visit">${o.visit_time ? `<b>🕐 ${clockText(o.visit_time)}</b>` : ''}${o.address ? `<span>${esc(addressText(o.address))}</span>` : ''}
    ${o.address ? `<a target="_blank" rel="noopener" href="${esc(mapUrl(o.address))}">📍 ${t('open_map')}</a>` : ''}${o.customer_phone && isOpen(o) ? `<a class="way" target="_blank" rel="noopener" href="${esc(wa(o.customer_phone, text))}">🚚 ${t('on_way_button')}</a>` : ''}</div>`;
}
function editNotes(id) {
  const o = orders.find(x => x.id === id);
  editing = editing?.id === id ? null : { id, tags: new Set(o.tags || []), note: o.note || '', address: o.address || '', time: (o.visit_time || '').slice(0, 5) };
  list();
}
function toggleEditTag(k) { flip(editing.tags, k); list(); }
async function saveNotes() {
  if (await change(editing.id, { tags: [...editing.tags], note: editing.note.trim(), address: editing.address.trim(), visit_time: editing.time || null })) editing = null;
}
const notesView = o => (o.tags?.length ? `<div class="chips">${o.tags.map(k => `<span class="tag ${k}">${t('tag_' + k)}</span>`).join('')}</div>` : '')
  + (o.note ? `<p class="note">${esc(o.note)}</p>` : '');
const notesEditor = o => editing?.id !== o.id ? '' : `<div class="chips">${tagButtons(editing.tags, 'toggleEditTag')}</div>
    <input maxlength="300" aria-label="${t('note_input')}" placeholder="${t('note_input')}" value="${esc(editing.note)}" oninput="editing.note=this.value">
    ${editing.tags.has('delivery') || editing.address || editing.time ? `<label>${t('address')}<input maxlength="500" placeholder="${t('address_hint')}" value="${esc(editing.address)}" oninput="editing.address=this.value"></label><label>${t('visit_time')}<select onchange="editing.time=this.value">${timeOptions(editing.time)}</select></label>` : ''}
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
const filters = () => ['active', 'ready', 'delivered', ...(can('cancelOrder') ? ['cancelled'] : [])];
const isOpen = o => o.status === 'received' || o.status === 'ready';
// كم يوماً مضى على جهوزية الطلب
const daysReady = o => o.status === 'ready' && o.ready_at ? Math.max(0, Math.round((Date.parse(day()) - Date.parse(new Date(o.ready_at).toLocaleDateString('en-CA'))) / 86400000)) : 0;
const daysAgo = n => n === 0 ? t('due_today') : n === 1 ? t('ago_one') : n === 2 ? t('ago_two') : t(n > 10 ? 'ago_many' : 'ago_days', { n });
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
  loadRequests();
  const mine = ++latest, term = $('search').value.trim();
  $('list').textContent = t('loading');
  const base = () => db.from('orders').select('*, order_photos(id, path)').eq('shop_id', shop.shop_id);
  // النشطة: الأقرب موعداً (والمتأخر) أولاً. غيرها: الأحدث أولاً
  const top = q => (!term && filter === 'active' ? q.order('due_date', { ascending: true, nullsFirst: false }) : !term && filter === 'ready' ? q.order('ready_at', { ascending: true, nullsFirst: true }) : q)
    .order('id', { ascending: false }).limit(!term && (filter === 'active' || filter === 'ready') ? 200 : 100);
  const num = digits(term);
  let query = base(), exact = null; // exact: الطلب المطابق رقمه، يظهر أولاً
  if (!term) query = filter === 'active' ? query.in('status', ['received', 'ready']) : query.eq('status', filter);
  else if (/^#?[0-9٠-٩\s+-]+$/.test(term) && num) {
    // # أو خانة واحدة: رقم طلب فقط. خانتان أو 3: رقم طلب أو آخر الهاتف. أكثر: رقم طلب أو أي جزء من الهاتف
    if (term.startsWith('#') || num.length < 2) query = query.eq('number', num);
    else {
      const phone = phoneCore(num);
      query = query.or(`customer_phone.like.*${num.length < 4 ? num : phone + '*'},plate_key.like.*${num}*`);
      if (num.length < 16) exact = base().eq('number', num);
    }
  } else query = query.filter('customer_name', 'imatch', loose(term));
  const [main, first] = await Promise.all([top(query), exact && top(exact)]);
  const error = main.error || first?.error;
  const data = error ? [] : [...(first?.data || []), ...main.data.filter(o => !first?.data.some(f => f.id === o.id))];
  if (mine !== latest) return; // وصلت نتيجة أقدم من آخر بحث
  if (error) { $('list').textContent = ''; return fail('fail_orders', error); }
  searching = term; orders = data;
  if (!term && filter === 'active') tabCount = { active: data.length, ready: data.filter(o => o.status === 'ready').length };
  list(); drawRequests();
}
$('search').oninput = () => { clearTimeout(timer); timer = setTimeout(load, 300); };
let onlyVisits = false, tabCount = {};
// النشطة مجمّعة: المتأخر، ثم اليوم وبكرا وما بعده، ثم الجاهز الذي ينتظر صاحبه
function byDay() {
  const groups = [['group_late', o => o.due_date && o.due_date < day()], ['due_today', o => o.due_date === day()], ['due_tomorrow', o => o.due_date === day(1)], ['group_later', () => true]];
  let left = orders.filter(o => o.status === 'received');
  const parts = groups.map(([key, test]) => { const rows = left.filter(test); left = left.filter(o => !rows.includes(o)); return [key, rows]; }).concat([['group_ready', orders.filter(o => o.status === 'ready')]]);
  return parts.filter(([, rows]) => rows.length).map(([key, rows]) => `<b class="day${key === 'group_late' ? ' bad' : ''}">${t(key)} (${rows.length})</b>` + rows.map(card).join('')).join('');
}
function list() {
  $('filters').style.gridTemplateColumns = `repeat(${filters().length},1fr)`;
  $('filters').innerHTML = filters().map(k => `<button class="${k === filter ? 'on' : ''}" onclick="filter='${k}';list();drawRequests();load()">${t('filter_' + k)}${tabCount[k] ? ` <small>${tabCount[k]}</small>` : ''}</button>`).join('');
  $('filters').hidden = !!searching;
  // المواعيد: طلبات التوصيل النشطة مرتبة باليوم ثم الساعة
  const visits = searching || filter !== 'active' ? [] : orders.filter(o => isOpen(o) && (o.address || o.visit_time || o.tags?.includes('delivery')));
  if (!visits.length) onlyVisits = false;
  const byTime = (a, b) => (a.due_date || '9').localeCompare(b.due_date || '9') || (a.visit_time || '99').localeCompare(b.visit_time || '99');
  const waiting = !searching && filter === 'ready' ? orders.filter(inFilter) : [];
  $('list').innerHTML = (waiting.length ? `<p class="hint">${t('ready_summary', { count: waiting.length, amount: money(sum(waiting.map(o => o.total - o.paid))) })}</p>` : '')
    + (visits.length ? `<button type="button" class="chip visits${onlyVisits ? ' on' : ''}" aria-pressed="${onlyVisits}" onclick="onlyVisits=!onlyVisits;list()">🚚 ${t('visits_button', { n: visits.length })}</button>` : '')
    + (onlyVisits ? visits.sort(byTime).map((o, i, all) => (i && all[i - 1].due_date === o.due_date ? '' : `<b class="day">${o.due_date === day() ? t('due_today') + ' · ' : ''}${o.due_date ? shortDate(o.due_date) : ''}</b>`) + card(o)).join('') : !searching && filter === 'active' ? byDay() : orders.filter(o => searching || inFilter(o)).map(card).join(''))
    || t(searching ? 'no_results' : filter === 'ready' ? 'no_ready' : 'no_orders');
  orders.filter(o => opened.has(o.id)).forEach(loadPhotos);
}
// البطاقة مختصرة، والتفاصيل تظهر باللمس. لا نعيد رسم القائمة حتى لا تضيع اختيارات البطاقة
const opened = new Set();
function toggleCard(id) {
  opened.has(id) ? opened.delete(id) : opened.add(id);
  const el = $('order' + id), isOpen = el.classList.toggle('open', opened.has(id));
  el.querySelector('.who').setAttribute('aria-expanded', isOpen);
  if (!isOpen) return;
  const o = orders.find(x => x.id === id);
  loadPhotos(o);
  if ($('sizes' + id)) $('sizes' + id).innerHTML = sizesBox(o.customer_phone); // نقرأ المقاسات عند فتح الطلب فقط
}
// زر الاسم لا يحتاج onclick خاصاً به: ضغطته تصل إلى البطاقة، ووجود الاثنين يفتحها ويغلقها معاً
function cardTap(event, id) {
  if (!event.target.closest('a, button:not(.who), input, select, label, .details')) toggleCard(id);
}
// "تسليم وقبض" يبدّل صف الأزرار باختيار طريقة الدفع، دون نافذة تأكيد
let paying = null;
function askPay(id) { paying = id; list(); }
// خانة المبلغ فيها الباقي كله، ويكتب الموظف أقل منه إذا دفع الزبون جزءاً
const amountBox = (id, rest) => `<input id="amt${id}" class="amount" type="number" min="0" max="${rest}" step="any" inputmode="decimal" aria-label="${t('amount_input')}" value="${rest}">`;
function readAmount(id, rest) {
  const amount = round(+$('amt' + id).value);
  if (amount > 0 && amount <= rest) return amount;
  say(t('need_part', { amount: money(rest) })); return 0;
}
function payRest(id, method) {
  const o = orders.find(x => x.id === id), rest = round(o.total - o.paid), amount = readAmount(id, rest);
  if (!amount || (amount < rest && !confirm(t('confirm_part', { amount: money(amount), rest: money(round(rest - amount)) })))) return;
  paying = null; list();
  change(id, { ...(o.status !== 'delivered' && { status: 'delivered' }), paid: round(+o.paid + amount), pay_method: method }, true);
}
function receivePart(id) {
  const o = orders.find(x => x.id === id), amount = readAmount(id, round(o.total - o.paid));
  if (amount) change(id, { paid: round(+o.paid + amount), pay_method: $('m' + id).value });
}
/* تصحيح المقبوض: للمالك فقط، وقاعدة البيانات تتأكد من ذلك. الفرق يُسجَّل في حركة المال */
let fixingPaid = null;
function fixPaidBox(o) {
  if (shop.role !== 'owner' || o.status === 'cancelled' || o.membership_id || !(+o.paid > 0)) return '';
  if (fixingPaid !== o.id) return `<button class="alt" onclick="fixingPaid=${o.id};list()">${t('fix_paid')}</button>`;
  return `<div class="fix-box"><b>${t('fix_paid')}</b><small>${t('fix_paid_hint')}</small><div class="pay"><input id="fixpaid" type="number" min="0" max="${+o.total}" step="any" inputmode="decimal" aria-label="${t('fix_paid_input')}" value="${+o.paid}"><select id="fixmethod" aria-label="${t('pay_method')}">${['cash', 'cliq'].map(k => `<option value="${k}"${k === o.pay_method ? ' selected' : ''}>${t(k)}</option>`).join('')}</select></div>
    <div class="pay"><button onclick="saveFixPaid(${o.id})">${t('save')}</button><button class="alt" onclick="fixingPaid=null;list()">${t('cancel')}</button></div></div>`;
}
async function saveFixPaid(id) {
  const o = orders.find(x => x.id === id), raw = $('fixpaid').value, paid = round(+raw);
  if (raw === '' || !(paid >= 0 && paid <= +o.total)) return say(t('need_fix_paid', { amount: money(+o.total) }));
  if (paid === +o.paid) { fixingPaid = null; return list(); }
  if (!confirm(t('confirm_fix_paid', { old: money(+o.paid), now: money(paid) }))) return;
  if (await change(id, { paid, pay_method: $('fixmethod').value }, true)) { fixingPaid = null; say(t('paid_fixed')); }
}
// ضغطة بالخطأ: يرجع الطلب خطوة واحدة، والمبلغ المقبوض يبقى كما هو
const backButton = o => o.status === 'ready' ? `<button class="alt" onclick="stepBack(${o.id},'received')">↩️ ${t('back_received')}</button>`
  : o.status === 'delivered' && !o.membership_id ? `<button class="alt" onclick="stepBack(${o.id},'ready')">↩️ ${t('back_ready')}</button>` : '';
async function stepBack(id, status) {
  const o = orders.find(x => x.id === id);
  if (!confirm(t(status === 'ready' ? 'confirm_back_ready' : 'confirm_back_received', { id: o.number }))) return;
  if (await change(id, { status }, true)) say(t('stepped_back', { id: o.number }));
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
  fixing = o ? { id, seen: o.edited_at || null, name: realName(o), phone: o.customer_phone, plate: o.plate || '', discount: +o.discount, refund: '', add: '',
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
    + (back <= 0 ? '' : shop.role === 'owner'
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
  if (value.startsWith('i')) { const [i, k] = value.slice(1).split(':'); x = itemLineOf(catalog.items[+i], k); }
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
  const options = sectionsOf(catalog).map(c => group(catName(c), c === CARPETS
    ? catalog.sizes.map(([l, w], i) => `<option value="s${i}">${carpetName(l, w)} (${money(round(l * w * catalog.rate))})</option>`).join('') + `<option value="custom"${fixing.add ? ' selected' : ''}>${t('custom_size')}</option>`
    : catalog.items.map((x, i) => x.cat === c ? servicesOf(x).map(k => { const l = itemLineOf(x, k); return `<option value="i${i}:${k}">${esc(itemName(l.name))} · ${money(l.price)}</option>`; }).join('') : '').join(''))).join('');
  return `<div class="fix-box"><b>${t('edit_order')}</b>
    ${o.plate ? `<input dir="ltr" inputmode="tel" maxlength="15" aria-label="${t('plate')}" placeholder="${t('plate')}" value="${esc(fixing.plate)}" oninput="fixing.plate=this.value">` : ''}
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
  const f = fixing, o = orders.find(x => x.id === f.id), phone = digits(f.phone);
  const lines = f.lines.filter(x => x.qty > 0), plate = o.plate ? cleanPlate(f.plate) : '', name = f.name.trim() || plate;
  say('');
  if (o.plate && !plate) return say(t('need_plate'));
  if (!name || (!phone && !o.plate)) return say(t('need_customer'));
  // رقم قديم لم يتغير لا يمنع حفظ باقي التعديل
  if (phone && phone !== o.customer_phone && !validPhone(phone)) return say(t('need_phone'));
  if (!lines.length) return say(t('need_items'));
  const below = fixTotal() < +o.paid;
  if (below && shop.role !== 'owner') return say(t('err_below_paid'));
  if (below && !f.refund) return say(t('need_refund_method'));
  btn.disabled = true;
  try {
    const { data, error } = await db.rpc('edit_order', { order_id: f.id, new_name: name, new_phone: phone, new_items: lines, new_discount: round(f.discount), refund: below ? f.refund : null, check_edit: true, seen_edit: f.seen });
    if (!error && plate !== (o.plate || '')) await db.from('orders').update({ plate }).eq('id', f.id);
    if (!error) { fixing = null; delete histories[f.id]; await load(); return say(t('edit_done', { id: o.number, total: money(+data) })); }
    if (/order_changed/.test(error.message)) { fixing = null; await load(); return say(t('err_changed')); } // عدّله جهاز آخر بعد أن فتحناه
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
    return `<div class="history"><b><bdi>${esc(personName(email) || t('unknown_person'))}</bdi> · <bdi>${new Date(edited_at).toLocaleString('en-GB', { dateStyle: 'short', timeStyle: 'short', timeZone: REGION.timeZone })}</bdi></b>${rows.map(([key, x, y]) => `<span>${t(key)}: <s><bdi>${esc(x)}</bdi></s> ${LANG === 'ar' ? '←' : '→'} <bdi>${esc(y)}</bdi></span>`).join('')}</div>`;
  }).join('');
}
function card(o) {
  const cancelled = o.status === 'cancelled';
  const rest = cancelled ? 0 : round(o.total - o.paid);
  const open = isOpen(o), late = o.status === 'received' && o.due_date && o.due_date < day(); // الجاهز ينتظر صاحبه، فليس متأخراً
  const messageKey = { received: 'progress_message', ready: 'ready_message' }[o.status] || 'delivered_message';
  // جاهز منذ يوم أو أكثر: تتحول الرسالة إلى تذكير
  const waited = daysReady(o), remind = waited > 0;
  const text = inArabic(() => (remind ? t('remind_message', { name: realName(o), shop: shop.shops.name, id: o.number, ago: daysAgo(waited) }).replace(' ،', '،')
    : o.plate && o.status === 'ready' && allCars(o.items) && !shop.shops.messages?.ready ? t('car_ready', { shop: shop.shops.name, plate: o.plate }) : message(messageKey, { shop: shop.shops.name, id: o.number })) + (rest > 0 ? t('ready_rest', { amount: money(rest) }) : ''));
  const working = o.status === 'received';
  const headed = !searching && filter === 'active' && working && (o.due_date === day() || o.due_date === day(1)); // العنوان فوقه يذكر اليوم
  // الخطوة التالية هي الزر الأخضر: قيد العمل ← جاهز، ثم جاهز ← تسليم. التسليم مباشرة يبقى بجانبه
  const kind = working ? 'ready' : 'main';
  const main = rest > 0 ? `<button class="${kind}" onclick="askPay(${o.id})">${t(working ? 'deliver' : open ? 'deliver_collect' : 'collect')}</button>`
    : open ? `<button class="${kind}" onclick="change(${o.id},{status:'delivered'})">${t('deliver')}</button>` : '';
  // نفس ترتيب الأزرار داخل البطاقة: اتصال، واتساب، رسالة عادية. وعند التذكير يتقدم زر التذكير
  const tap = remind ? ` onclick="markReminded(${o.id})"` : '', call = `<a class="quick" aria-label="${t('call')}" href="tel:+${intl(o.customer_phone)}">📞</a>`;
  const chat = `<a class="quick notify${remind ? ' long-quick' : ''}" target="_blank" rel="noopener" aria-label="${t(remind ? 'remind' : 'whatsapp')}"${tap} href="${esc(wa(o.customer_phone, text + linkTail(o)))}">💬${remind ? ' ' + t('remind') : ''}</a>`;
  const quick = cancelled || !o.customer_phone ? '' : (remind ? chat + call : call + chat) + `<a class="quick sms" aria-label="${t('sms')}"${tap} href="${esc(sms(o.customer_phone, text))}">✉️</a>`;
  const actions = cancelled ? '' : paying === o.id
    ? `<b class="how">${t('how_paid')} ${amountBox(o.id, rest)}</b><button class="main" onclick="payRest(${o.id},'cash')">${t('cash')}</button><button class="main cliq" onclick="payRest(${o.id},'cliq')">${t('cliq')}</button><button class="alt icon" aria-label="${t('cancel')}" onclick="askPay(null)">✕</button>`
    : (working ? `<button class="main" onclick="change(${o.id},{status:'ready'})">${t('ready_short')}</button>` : '') + main + quick;
  return `<div id="order${o.id}" class="order${late ? ' late' : ''}${opened.has(o.id) ? ' open' : ''}" onclick="cardTap(event,${o.id})">
    <div class="sum"><span class="head"><button class="who" aria-expanded="${opened.has(o.id)}">#${o.number} ${whoIs(o)}</button> ${working && !searching ? '' : `<span class="tag state-${o.status}">${t('status_' + o.status)}</span>`}${o.edited_at ? ` <span class="tag edited">${t('edited_tag')}</span>` : ''}${o.order_photos?.length ? ` <span aria-label="${t('photo')}">📷</span>` : ''}</span><b class="money">${cancelled ? `<s>${money(+o.total)}</s>` : rest > 0 ? `<small>${t('rest_short')}</small> ${money(rest)}` : t('paid_full')}</b></div>
    <span class="what">${esc(o.items.map(x => lineName(x) + (+x.qty === 1 ? '' : ' ×' + x.qty)).join(LANG === 'ar' ? '، ' : ', '))}</span>
    ${o.due_date && (late || !headed) ? `<span class="due">${late ? t('late') + ' ' : ''}${t('due_short', { date: dmy(o.due_date).slice(0, 5) })}</span>` : ''}
    ${remind ? `<span class="waiting">⏰ ${t('ready_since', { ago: daysAgo(waited) })}${o.reminded_at ? ' · ' + t('last_reminder', { ago: daysAgo(Math.max(0, Math.round((Date.parse(day()) - Date.parse(new Date(o.reminded_at).toLocaleDateString('en-CA'))) / 86400000))) }) : ''}</span>` : ''}
    ${cancelled ? `<p class="cancel-info">${esc(t('cancelled_info', { date: new Date(o.cancelled_at).toLocaleDateString('en-GB'), reason: o.cancel_reason }))}${+o.paid > 0 ? ' · ' + t('cancelled_kept', { amount: money(+o.paid) }) : ''}</p>` : ''}
    ${visitView(o)}
    ${notesView(o)}
    ${actions ? `<div class="actions">${actions}</div>` : ''}
    ${o.status === 'delivered' && o.customer_phone && shop.shops.review_url ? `<a class="review" target="_blank" rel="noopener" href="${esc(waCustomer(o.customer_phone, () => t('review_message', { shop: shop.shops.name, link: shop.shops.review_url })))}">⭐ ${t('review_ask')}</a>` : ''}
    <div class="details">
      ${cancelled || !o.customer_phone ? '' : contactRow(o.customer_phone, text, remind ? o.id : 0, linkTail(o))}
      <div class="sum"><span dir="ltr">${esc(o.customer_phone)}</span><span>${new Date(o.created_at).toLocaleDateString('en-GB')}</span></div>
      <span>${o.items.map(x => esc(itemLine(x))).join('<br>')}</span>
      ${cancelled || !sewing(o.items) ? '' : `<div id="sizes${o.id}">${opened.has(o.id) ? sizesBox(o.customer_phone) : ''}</div>`}
      <div id="photos${o.id}" class="photos">${photosView(o)}</div>
      ${piecesLine(o.items) ? `<b>${piecesLine(o.items)}</b>` : ''}
      <div class="sum"><span>${t('total')}</span><b>${money(+o.total)}</b></div>
      ${open ? `<label>${t('due_date')}: <select onchange="if (this.value) change(${o.id},{due_date:this.value})">${dueOptions(o.due_date)}</select></label>` : ''}
      ${open && rest > 0 ? `<div class="pay">${paying === o.id ? '' : amountBox(o.id, rest)}<select id="m${o.id}" aria-label="${t('pay_method')}"><option value="cash">${t('cash')}</option><option value="cliq">${t('cliq')}</option></select><button class="alt" onclick="receivePart(${o.id})">${t('receive_rest')}</button></div>
      <button class="alt" onclick="change(${o.id},{status:'delivered'})">${t('deliver_debt')}</button>` : ''}
      ${open ? `<button class="alt" onclick="editNotes(${o.id})">${t('edit_notes')}</button>` : ''}${notesEditor(o)}
      ${editBox(o)}
      ${backButton(o)}${fixPaidBox(o)}
      ${!open && o.customer_phone && can('eraseCustomer') ? `<button class="alt danger" onclick="eraseCustomer(${o.id},this)">${t('erase_customer')}</button>` : ''}
      ${!cancelled && o.customer_phone ? `<a target="_blank" rel="noopener" href="${esc(receiptLink(o))}">${t(o.edited_at ? 'send_new_receipt' : 'send_receipt')}</a><a href="${esc(receiptSms(o))}">${t(o.edited_at ? 'send_new_sms' : 'send_sms')}</a>` : ''}
      ${open ? `<a target="_blank" rel="noopener" href="${esc(trackLink(o.track))}">🔗 ${t('track_open')}</a>` : ''}
      ${historyView(o)}
      ${cancelBox(o)}
    </div></div>`;
}
async function markReminded(id) {
  const o = orders.find(x => x.id === id), at = new Date().toISOString();
  const { error } = await db.from('orders').update({ reminded_at: at }).eq('id', id);
  if (error || !o) return;
  o.reminded_at = at;
  setTimeout(list, 500); // بعد أن يفتح الهاتف واتساب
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
  const vars = { id: o?.number, amount: money('paid' in patch ? round(patch.paid - o.paid) : rest), method: patch.pay_method ? t(patch.pay_method) : '' };
  if ('paid' in patch) return t('confirm_rest', vars);
  if (delivering) return t(rest > 0 ? 'confirm_deliver_debt' : 'confirm_deliver', vars);
  return '';
}
async function change(id, patch, confirmed = false) {
  const question = !confirmed && confirmText(id, patch);
  if (question && !confirm(question)) return;
  say('');
  // المبلغ يُحسب مما نراه: إن قبض جهاز آخر في هذه الأثناء لا نكتب فوقه
  let query = db.from('orders').update(patch).eq('id', id);
  if ('paid' in patch) query = query.eq('paid', orders.find(x => x.id === id).paid);
  const { data, error } = await query.select('number').maybeSingle();
  if (error) return fail('fail_save_change', error);
  if (!data) { await load(); say(t('err_changed')); return; }
  if (patch.status === 'delivered') say(t('delivered_done', { id: data.number }));
  load();
  return true;
}

/* ===== الأسعار ===== */
// أصناف شائعة ليست في قائمة المحل: لمسة تضيف الاسم، والمحل يكتب سعره
const COMMON = { 'ملابس': ['جينز', 'بلوزة', 'شماغ', 'ربطة عنق', 'شرشف', 'ستارة', 'مخدة'], 'كنب': ['كرسي', 'فرشة سرير مفرد', 'فرشة سرير مزدوج'],
  'سيارات': ['غسيل خارجي فقط', 'غسيل داخلي فقط', 'غسيل محرك', 'تلميع', 'غسيل باص'],
  'خياطة': ['تقصير تنورة', 'تقصير عباءة', 'تقصير ستارة', 'تضييق قميص', 'تضييق فستان', 'توسيع بنطلون', 'تغيير بطانة جاكيت'] };
/* قائمة الأسعار: قسم واحد في كل مرة، وفي الملابس خدمة واحدة. تظهر القطع التي لها سعر في هذه الخدمة فقط */
let showEnglish = false, priceCat = 'ملابس', priceSvc = 'wash', addingItem = false, renaming = false, justAdded = new Set();
const priceKey = () => priceCat === CLOTHES && priceSvc !== 'wash' ? priceSvc : 'price';
let priceSew = 'fix';
const shownInList = x => x.cat === priceCat && (priceCat !== SEWING || isMake(x) === (priceSew === 'make') || justAdded.has(x)) && (priceCat !== CLOTHES || x[priceKey()] > 0 || justAdded.has(x));
// من شاشة الطلب الجديد: يفتح أسعار القسم نفسه مع قائمة الإضافة
function addFromOrder() { priceCat = cat; priceSvc = service; priceSew = sewTab; view('prices'); addingItem = true; editor(); scrollTo(0, 0); }
function openMakePrices() { priceCat = SEWING; priceSew = 'make'; view('prices'); fillReady(); }
function openPriceList(service) { priceCat = CLOTHES; priceSvc = service; view('prices'); }
function pricePage(change) { change(); addingItem = renaming = false; justAdded = new Set(); editor(); }
function suggest(name) {
  let x = draft.items.find(y => y.cat === priceCat && y.name.trim() === name);
  if (!x) draft.items.push(x = { name, price: 0, cat: priceCat });
  justAdded.add(x); addingItem = false; editor(); focusItem(x);
}
function addItem() { const x = { name: priceCat === SEWING && priceSew === 'make' ? 'تفصيل ' : '', price: 0, cat: priceCat }; draft.items.push(x); justAdded.add(x); addingItem = false; renaming = true; editor(); focusItem(x); }
function focusItem(x) { const box = $('item' + draft.items.indexOf(x)); box.scrollIntoView({ block: 'center' }); box.querySelector('input').focus(); }
function removeItem(i) {
  const x = draft.items[i];
  if (x.name.trim() && !confirm(t('confirm_item_delete', { name: x.name }))) return;
  draft.items.splice(i, 1); editor();
}
// القائمة الجاهزة: تضيف الناقص فقط، ولا تغيّر سعراً كتبه المحل
const readyItems = () => DEFAULTS.items.filter(x => x.cat === priceCat && (priceCat === CLOTHES || (priceCat === SEWING && isMake(x) === (priceSew === 'make'))));
function fillReady() {
  for (const ready of readyItems()) {
    const mine = draft.items.find(y => y.cat === priceCat && y.name.trim() === ready.name);
    if (!mine) draft.items.push({ ...ready });
    else for (const k of ['price', ...EXTRA]) if (!(mine[k] > 0) && ready[k] > 0) mine[k] = ready[k];
  }
  addingItem = false; editor(); say(t('ready_added'));
}
function editor() {
  $('pricestep').hidden = !samplePrices; $('pricestep').textContent = t('prices_step');
  const sections = sectionsOf(draft), services = offered(draft);
  if (!sections.includes(priceCat)) priceCat = sections[0];
  if (!services.includes(priceSvc)) priceSvc = services[0];
  const clothes = priceCat === CLOTHES, key = priceKey();
  const box = (value, label, set) => `<input type="number" min="0" step="any" inputmode="decimal" aria-label="${label}" placeholder="—" value="${value}" oninput="${set}=+this.value">`;
  const tabs = sections.length < 2 ? '' : `<div class="tabs" style="grid-template-columns:repeat(${sections.length},1fr)">${sections.map(c => `<button type="button" class="${c === priceCat ? 'on' : ''}" onclick="pricePage(()=>priceCat='${c}')"><i>${CAT_ICONS[c]}</i>${catName(c)}</button>`).join('')}</div>`;
  if (priceCat === CARPETS) {
    $('editor').innerHTML = tabs + `<div class="price-list"><div class="price-row"><b>${t('rate_label')}</b>${box(draft.rate || '', t('rate'), 'draft.rate')}</div></div>
      <b>${t('sizes_label')}</b><div class="price-grid">${draft.sizes.map(([l, w], i) => `<div class="price-card size">${box(l || '', t('length'), `draft.sizes[${i}][0]`)}<span>×</span>${box(w || '', t('width'), `draft.sizes[${i}][1]`)}<button class="x" aria-label="${t('delete')}" onclick="draft.sizes.splice(${i},1);editor()">✕</button></div>`).join('')}</div>
      <button class="alt" onclick="draft.sizes.push([0,0]);editor()">${t('new_size')}</button>`;
    return;
  }
  const list = draft.items.map((x, i) => [x, i]).filter(([x]) => shownInList(x));
  const known = [...draft.items.filter(x => x.cat === priceCat && !shownInList(x)).map(x => x.name), ...DEFAULTS.items.filter(x => x.cat === priceCat).map(x => x.name), ...(COMMON[priceCat] || [])].filter(name => priceCat !== SEWING || isMake({ name, cat: SEWING }) === (priceSew === 'make'));
  const missing = [...new Set(known)].filter(name => name && !list.some(([x]) => x.name.trim() === name));
  const readyLeft = readyItems().some(r => !draft.items.some(y => y.cat === priceCat && y.name.trim() === r.name));
  $('editor').innerHTML = tabs
    + (priceCat === SEWING ? `<div class="tabs service" style="grid-template-columns:repeat(2,1fr)">${['fix', 'make'].map(k => `<button type="button" class="${k === priceSew ? 'on' : ''}" onclick="pricePage(()=>priceSew='${k}')">${t('sew_' + k)}</button>`).join('')}</div>${priceSew === 'make' ? `<p class="hint">${t('make_price_hint')}</p>` : ''}` : '')
    + (clothes && services.length > 1 ? `<div class="tabs service" style="grid-template-columns:repeat(${services.length},1fr)">${services.map(k => `<button type="button" class="${k === priceSvc ? 'on' : ''}" onclick="pricePage(()=>priceSvc='${k}')">${t('svc_' + k)}</button>`).join('')}</div>` : '')
    + (!list.length ? `<p class="hint">${t('no_items_yet')}</p>`
      : renaming ? `<div class="price-list">${list.map(([x, i]) => `<div class="price-row" id="item${i}"><input aria-label="${t('edit_item_name')}" placeholder="${t('edit_item_name')}" maxlength="40" value="${esc(x.name)}" oninput="draft.items[${i}].name=this.value">${box(x[key] || '', t('edit_price'), `draft.items[${i}].${key}`)}<button class="x" aria-label="${t('delete')}" onclick="removeItem(${i})">✕</button>${showEnglish ? `<input class="en" dir="ltr" maxlength="40" aria-label="${t('en_name')}" placeholder="${esc(ITEM_EN[x.name] || t('en_name'))}" value="${esc(x.en || '')}" oninput="draft.items[${i}].en=this.value">` : ''}</div>`).join('')}</div>`
      : `<div class="price-grid">${list.map(([x, i]) => `<label class="price-card" id="item${i}"><span>${esc(itemName(x.name))}</span>${box(x[key] || '', itemName(x.name), `draft.items[${i}].${key}`)}</label>`).join('')}</div>`)
    + (readyLeft ? `<button class="outline" onclick="fillReady()">✨ ${t(clothes ? 'ready_list' : priceSew === 'make' ? 'ready_make' : 'ready_fix')}</button>` : '')
    + (addingItem ? `<div class="panel"><b>${t('choose_item')}</b><div class="chips">${missing.map(name => `<button type="button" class="chip" onclick="suggest(this.dataset.name)" data-name="${esc(name)}">+ ${esc(itemName(name))}</button>`).join('')}</div><button class="alt" onclick="addItem()">${t('other_item')}</button></div>`
      : `<div class="pay"><button class="alt" onclick="${missing.length ? 'addingItem=true;editor()' : 'addItem()'}">${t('add_item')}</button>${list.length ? `<button class="alt" aria-pressed="${renaming}" onclick="renaming=!renaming;editor()">${t(renaming ? 'done_editing' : 'edit_names')}</button>` : ''}</div>`)
    + (renaming ? `<button class="link" aria-pressed="${showEnglish}" onclick="showEnglish=!showEnglish;editor()">🌐 ${t('en_names')}</button>` : '');
}
$('saveprices').onclick = async () => {
  say('');
  draft.items = draft.items.filter(x => x.name.trim() || x.price > 0 || EXTRA.some(k => x[k] > 0)); // سطر فارغ تُرك
  draft.items.forEach(x => { x.name = x.name.trim(); x.price = round(x.price); x.en = (x.en || '').trim(); if (!x.en) delete x.en; for (const k of EXTRA) { x[k] = x.cat === CLOTHES ? round(x[k] || 0) : 0; if (!(x[k] > 0)) delete x[k]; } });
  const bad = draft.items.find(x => !x.name || !(x.price > 0 || EXTRA.some(k => x[k] > 0)));
  if (bad) { priceCat = bad.cat; priceSew = isMake(bad) ? 'make' : 'fix'; justAdded.add(bad); renaming = !bad.name; editor(); return say(bad.name ? t('need_price_for', { name: bad.name }) : t('need_item_data')); }
  if (!(draft.rate > 0) || draft.sizes.some(([l, w]) => !(l > 0 && w > 0))) { priceCat = CARPETS; editor(); return say(t(draft.rate > 0 ? 'need_size_data' : 'need_rate')); }
  delete draft.sample; // صارت أسعار المحل
  const first = samplePrices;
  $('saveprices').disabled = true;
  try {
    const { error } = await db.from('catalogs').upsert({ shop_id: shop.shop_id, data: draft, updated_at: new Date().toISOString() }).select('shop_id').single();
    if (error) fail('fail_save_prices', error);
    else { samplePrices = false; keepPicked(() => useCatalog(draft)); draft = structuredClone(catalog); addingItem = renaming = false; justAdded = new Set(); if (first) { view('new'); scrollTo(0, 0); } else editor(); say(t(first ? 'ready_to_go' : 'prices_saved')); }
  } catch (e) { say(t('offline')); }
  $('saveprices').disabled = false;
};

/* ===== المالية: للمالك فقط. بطاقات مختصرة، وكل واحدة تفتح نافذتها ===== */
const PERIODS = ['today', 'month', 'all'];
const EXPENSE_CATS = ['rent', 'salaries', 'supplies', 'utilities', 'maintenance', 'transport', 'other'];
let period = 'today', finWindow = null, finForm = null, fin, finExpenses = [], finPeople = [], finLatest = 0;
const periodStart = () => period === 'today' ? shopToday() : period === 'month' ? shopToday().slice(0, 8) + '01' : '2000-01-01';
const sum = values => round(values.reduce((a, v) => a + +v, 0));
async function finance() {
  const mine = ++finLatest;
  if (!fin) $('financeview').textContent = t('loading');
  const from = periodStart();
  const results = await Promise.all([
    db.rpc('finance', { period }),
    db.from('expenses').select('*').eq('shop_id', shop.shop_id).gte('spent_on', from).order('spent_on', { ascending: false }).order('id', { ascending: false }).limit(200),
    db.rpc('collections', { period })
  ]);
  if (mine !== finLatest) return;
  const error = results.find(r => r.error)?.error;
  if (error) { fin = null; $('financeview').textContent = ''; return fail('fail_finance', error); }
  [fin, finExpenses, finPeople] = results.map(r => r.data);
  drawFinance();
}
function setPeriod(p) { period = p; finForm = null; finance(); }
function openWindow(name) { if (name === 'report') openReport(); finWindow = name; finForm = paying = null; say(''); drawFinance(); scrollTo(0, 0); }
// رأس كل شاشة داخلية: سهم رجوع يبقى ظاهراً فوق أثناء النزول
const winHead = (title, back) => `<div class="win-head"><button type="button" class="back" aria-label="${t('back')}" onclick="${back}"></button><h2>${title}</h2></div>`;
const finRow = (label, value, cls = '') => `<div class="sum row ${cls}${value.startsWith('-') ? ' bad' : ''}"><span>${label}</span><b dir="auto">${value}</b></div>`;
const periodTabs = () => `<div class="tabs periods">${PERIODS.map(p => `<button class="${p === period ? 'on' : 'alt'}" onclick="setPeriod('${p}')">${t('period_' + p)}</button>`).join('')}</div>`;
const revenueTotal = () => sum(Object.values(fin.revenue));
const expensesTotal = () => round(+fin.cash_expenses + +fin.cliq_expenses);
const debtsTotal = () => sum(fin.debts.map(d => d.rest));
function drawFinance() {
  if (!fin) return;
  const tile = (name, icon, value) => `<button class="tile" onclick="openWindow('${name}')"><span>${icon} ${t('win_' + name)}</span><b>${value}</b></button>`;
  $('financeview').innerHTML = !finWindow
    ? periodTabs() + collectedPanel()
      + (!can('recordMoney') ? '' : `<button onclick="openWindow('expenses');openForm('expense')">${t('new_expense')}</button>`)
      + `<div class="tiles">${tile('box', '💵', money(cashLeft()))}${tile('debts', '⏳', money(debtsTotal()))}${tile('expenses', '🧾', money(expensesTotal()))}${tile('revenue', '📈', money(revenueTotal()))}</div>`
      + sectionsDonut()
      + `<div class="stats"><span>${t('fin_today_orders')}: <b>${fin.today_orders}</b></span><span class="${fin.late ? 'bad' : ''}">${t('fin_late')}: <b>${fin.late}</b></span></div>`
      + menuButton('📊', t('win_report'), t('report_note'), "openWindow('report')")
      + (period === 'today' ? `<a class="wa" target="_blank" rel="noopener" href="${esc('https://wa.me/?text=' + encodeURIComponent(dayText()))}">${t('day_send')}</a>` : '')
    : `${winHead(t('win_' + finWindow), 'openWindow(null)')}`
      + (finWindow === 'debts' || finWindow === 'report' ? '' : periodTabs())
      + { box: boxWindow, revenue: revenueWindow, expenses: expensesWindow, debts: debtsWindow, report: reportWindow }[finWindow]();
}
/* ===== تقرير الشهر وملف Excel: للمالك ===== */
let report = null, reportMonth = '', exportFile = null;
const monthName = first => new Date(first + 'T12:00').toLocaleDateString(LANG === 'ar' ? 'ar-JO-u-nu-latn' : 'en-GB', { month: 'long', year: 'numeric' });
function openReport() { reportMonth = shopToday().slice(0, 8) + '01'; loadReport(); }
async function loadReport() {
  report = exportFile = null; const month = reportMonth;
  const { data, error } = await db.rpc('month_report', { first_day: month });
  if (month !== reportMonth) return;
  if (error) return fail('fail_finance', error);
  report = data; if (finWindow === 'report') drawFinance();
}
function moveReport(by) { const [y, m] = reportMonth.split('-').map(Number); reportMonth = new Date(Date.UTC(y, m - 1 + by, 1)).toISOString().slice(0, 10); report = null; drawFinance(); loadReport(); }
function reportWindow() {
  const now = reportMonth.slice(0, 7) === shopToday().slice(0, 7);
  const head = `<div class="month"><button class="alt" aria-label="${t('month_before')}" onclick="moveReport(-1)">‹</button><b>${monthName(reportMonth)}</b><button class="alt" aria-label="${t('month_after')}" ${now ? 'disabled' : ''} onclick="moveReport(1)">›</button></div>`;
  if (!report) return head + `<p class="hint">${t('loading')}</p>`;
  const r = report, got = round(+r.cash + +r.cliq), spent = sum(Object.values(r.expenses)), net = round(got - spent);
  const change = +r.before > 0 ? Math.round((r.sales - r.before) / r.before * 100) : null;
  return head + `<div class="panel big"><span>${t('report_net')}</span><b dir="auto">${money(net)}</b><small>${t('report_net_hint')}</small></div>
    <div class="panel">${finRow(t('report_orders'), String(r.orders))}${finRow(t('report_sales'), money(+r.sales))}${change === null ? '' : finRow(t('report_change'), `${change > 0 ? '+' : ''}${change}%`)}${finRow(t('report_unpaid'), money(+r.unpaid))}${r.cancelled ? finRow(t('report_cancelled'), String(r.cancelled)) : ''}</div>
    <div class="panel"><small>${t('report_got')}</small>${finRow(t('cash'), money(+r.cash))}${finRow(t('cliq'), money(+r.cliq))}${finRow(t('total'), money(got), 'total')}</div>
    ${Object.keys(r.sections).length ? `<div class="panel"><small>${t('report_sections')}</small>${Object.entries(r.sections).sort((a, b) => b[1] - a[1]).map(([c, v]) => finRow(CATEGORIES[c] ? catName(c) : t('cat_other'), money(+v))).join('')}</div>` : ''}
    ${spent ? `<div class="panel"><small>${t('win_expenses')}</small>${Object.entries(r.expenses).sort((a, b) => b[1] - a[1]).map(([c, v]) => finRow(t('exp_' + c), money(+v))).join('')}${finRow(t('total'), money(spent), 'total')}</div>` : ''}
    ${r.people.length > 1 ? `<div class="panel"><small>${t('report_people')}</small>${r.people.map(p => finRow(p.me ? t('you') : esc(personName(p.name) || t('unknown_person')), `${p.orders} · ${money(+p.sales)}`)).join('')}</div>` : ''}
    <a class="wa" target="_blank" rel="noopener" href="${esc('https://wa.me/?text=' + encodeURIComponent(reportText(r, got, spent, net)))}">${t('report_share')}</a>
    ${exportFile ? `<a class="wa mail" href="${exportFile.url}" download="${exportFile.name}" onclick="return saveExport(event)">⬇️ ${t('export_save', { n: exportFile.count })}</a>` : `<button class="alt" onclick="makeExport(this)">📄 ${t('export_make')}</button>`}
    <p class="hint">${t('export_hint')}</p>`;
}
const reportText = (r, got, spent, net) => inArabic(() => [shop.shops.name, `${t('win_report')}: ${monthName(reportMonth)}`, `${t('report_orders')}: ${r.orders}`, `${t('report_sales')}: ${money(+r.sales)}`, `${t('report_got')}: ${money(got)}`, `${t('win_expenses')}: ${money(spent)}`, `${t('report_net')}: ${money(net)}`, `${t('report_unpaid')}: ${money(+r.unpaid)}`].join('\n'));
/* ملف xlsx بسيط: ملفات XML داخل zip بلا ضغط. النصوص نصوص، فلا تتحول إلى معادلات ولا يضيع صفر الهاتف */
const CRC = Array.from({ length: 256 }, (_, n) => { for (let k = 0; k < 8; k++) n = n & 1 ? 0xEDB88320 ^ (n >>> 1) : n >>> 1; return n >>> 0; });
const crc32 = bytes => { let c = 0xFFFFFFFF; for (const b of bytes) c = CRC[(c ^ b) & 255] ^ (c >>> 8); return (c ^ 0xFFFFFFFF) >>> 0; };
function zip(files) {
  const enc = new TextEncoder(), parts = [], index = [];
  let at = 0, indexSize = 0;
  const bytes = fields => { const out = []; for (const [size, v] of fields) for (let i = 0; i < size; i++) out.push(Math.floor(v / 2 ** (8 * i)) & 255); return new Uint8Array(out); };
  for (const [name, text] of files) {
    const n = enc.encode(name), d = enc.encode(text);
    const common = [[2, 20], [2, 0x800], [2, 0], [2, 0], [2, 0x21], [4, crc32(d)], [4, d.length], [4, d.length], [2, n.length], [2, 0]];
    const head = bytes([[4, 0x04034b50], ...common]);
    parts.push(head, n, d);
    const entry = bytes([[4, 0x02014b50], [2, 20], ...common, [2, 0], [2, 0], [2, 0], [4, 0], [4, at]]);
    index.push(entry, n); indexSize += entry.length + n.length;
    at += head.length + n.length + d.length;
  }
  return [...parts, ...index, bytes([[4, 0x06054b50], [2, 0], [2, 0], [2, files.length], [2, files.length], [4, indexSize], [4, at], [2, 0]])];
}
const XLSX = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
function sheetFile(rows, widths) {
  const ns = 'http://schemas.openxmlformats.org/', x = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';
  const text = v => String(v ?? '').replace(/[^\t\n\r\u0020-\uD7FF\uE000-\uFFFD\u{10000}-\u{10FFFF}]/gu, '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  const cell = (v, bold) => typeof v === 'number' ? `<c><v>${v}</v></c>` : `<c t="inlineStr"${bold ? ' s="1"' : ''}><is><t xml:space="preserve">${text(v)}</t></is></c>`;
  return new Blob(zip([
    ['[Content_Types].xml', `${x}<Types xmlns="${ns}package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="${XLSX}.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/></Types>`],
    ['_rels/.rels', `${x}<Relationships xmlns="${ns}package/2006/relationships"><Relationship Id="r1" Type="${ns}officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>`],
    ['xl/workbook.xml', `${x}<workbook xmlns="${ns}spreadsheetml/2006/main" xmlns:r="${ns}officeDocument/2006/relationships"><sheets><sheet name="${text(t('orders_sheet'))}" sheetId="1" r:id="r1"/></sheets></workbook>`],
    ['xl/_rels/workbook.xml.rels', `${x}<Relationships xmlns="${ns}package/2006/relationships"><Relationship Id="r1" Type="${ns}officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="r2" Type="${ns}officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>`],
    ['xl/styles.xml', `${x}<styleSheet xmlns="${ns}spreadsheetml/2006/main"><fonts count="2"><font><sz val="11"/><name val="Arial"/></font><font><b/><sz val="11"/><name val="Arial"/></font></fonts><fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills><borders count="1"><border/></borders><cellStyleXfs count="1"><xf/></cellStyleXfs><cellXfs count="2"><xf xfId="0"/><xf xfId="0" fontId="1" applyFont="1"/></cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>`],
    ['xl/worksheets/sheet1.xml', `${x}<worksheet xmlns="${ns}spreadsheetml/2006/main"><sheetViews><sheetView workbookViewId="0"${LANG === 'ar' ? ' rightToLeft="1"' : ''}/></sheetViews><cols>${widths.map((w, i) => `<col min="${i + 1}" max="${i + 1}" width="${w}" customWidth="1"/>`).join('')}</cols><sheetData>${rows.map((row, i) => `<row>${row.map(v => cell(v, !i)).join('')}</row>`).join('')}</sheetData></worksheet>`]
  ]), { type: XLSX });
}
async function makeExport(btn) {
  btn.disabled = true; say(t('export_working'));
  const [y, m] = reportMonth.split('-').map(Number), next = new Date(Date.UTC(y, m, 1)).toISOString().slice(0, 10), month = reportMonth;
  const at = d => new Date(d + 'T00:00:00' + REGION.utcOffset).toISOString(), rows = [];
  try {
    for (let from = 0; ; from += 1000) {
      const { data, error } = await db.from('orders').select('number, created_at, customer_name, customer_phone, plate, items, discount, total, paid, pay_method, status, due_date').eq('shop_id', shop.shop_id).gte('created_at', at(month)).lt('created_at', at(next)).order('id').range(from, from + 999);
      if (error) { btn.disabled = false; return fail('fail_orders', error); }
      rows.push(...data);
      if (data.length < 1000) break;
    }
    const head = ['order_word', 'expense_date', 'customer_name', 'phone_label', 'plate', 'items_label', 'discount', 'total', 'paid_label', 'remaining', 'pay_method', 'status_word'].map(k => t(k));
    const lines = rows.map(o => [o.number, dateIn(o.created_at), realName(o), o.customer_phone && localPhone(intl(o.customer_phone)), o.plate, o.items.map(itemLine).join(' + '), +o.discount, +o.total, +o.paid, o.status === 'cancelled' ? 0 : round(o.total - o.paid), +o.paid > 0 ? t(o.pay_method) : '', t('status_' + o.status)]);
    const blob = sheetFile([head, ...lines], [10, 12, 20, 14, 12, 45, 9, 10, 10, 10, 13, 12]);
    if (exportFile) URL.revokeObjectURL(exportFile.url);
    exportFile = { url: URL.createObjectURL(blob), blob, name: `mahalli-${month.slice(0, 7)}.xlsx`, count: rows.length };
    say(t('export_ready')); drawFinance();
  } catch (e) { btn.disabled = false; say(t('offline')); }
}
// على الهاتف نفتح قائمة المشاركة (واتساب، البريد، الملفات)، وعلى الكمبيوتر تنزيل عادي
function saveExport(event) {
  const file = new File([exportFile.blob], exportFile.name, { type: XLSX });
  if (!matchMedia('(pointer: coarse)').matches || !navigator.canShare?.({ files: [file] })) return true;
  event.preventDefault(); navigator.share({ files: [file] }).catch(() => {});
  return false;
}
// ما قُبض فعلاً، لا قيمة الطلبات. ومعه الصافي بعد المصاريف
const collected = () => round(+fin.cash_in + +fin.cliq_in);
function collectedPanel() {
  const spent = expensesTotal();
  return `<div class="panel big"><span>${t('collected_' + period)}</span><b dir="auto">${money(collected())}</b><small>${t('cash')} ${money(+fin.cash_in)} · ${t('cliq')} ${money(+fin.cliq_in)}</small>${spent ? `<small class="after">${t('after_expenses', { amount: money(round(collected() - spent)) })}</small>` : ''}</div>`;
}
const dayText = () => inArabic(() => [shop.shops.name, `${t('day_title')} ${dmy(shopToday())}`, `${t('fin_today_orders')}: ${fin.today_orders}`, `${t('collected_today')}: ${money(collected())} (${t('cash')} ${money(+fin.cash_in)}، ${t('cliq')} ${money(+fin.cliq_in)})`,
  `${t('win_expenses')}: ${money(expensesTotal())}`, `${t('box_now')}: ${money(cashLeft())}`, `${t('win_debts')}: ${money(debtsTotal())}`].join('\n'));
// النقد الذي يجب أن يكون مع المحل من شغل الفترة. بلا رصيد بداية: نحسب ما سُجّل في التطبيق فقط
const cashLeft = () => round(+fin.cash_in - +fin.cash_expenses);
function boxWindow() {
  const name = t('period_' + period);
  return `<div class="panel big"><span>${t('box_now')}</span><b dir="auto">${money(cashLeft())}</b><small>${t('box_hint')}</small></div>`
    + `<div class="panel"><small>${t('box_movement', { period: name })}</small>${finRow(t('from_orders'), money(+fin.cash_in))}${finRow(t('expenses_row'), money(-fin.cash_expenses))}${finRow(t('net'), money(cashLeft()), 'total')}</div>`
    + `<div class="panel"><small>${t('box_cliq', { period: name })}</small>${finRow(t('from_orders'), money(+fin.cliq_in))}${finRow(t('expenses_row'), money(-fin.cliq_expenses))}${finRow(t('net'), money(round(fin.cliq_in - fin.cliq_expenses)), 'total')}</div>`
    + peoplePanel();
}
// سطر لكل شخص: النقد وكليك (الترجيعات مطروحة)
function peoplePanel() {
  if (!finPeople.length) return '';
  const name = p => {
    if (p.me) return t('you');
    const short = p.email ? esc(personName(p.email).split('@')[0]) : t('unknown_person');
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
    <div class="sum"><small>${dmy(x.spent_on)} · ${t(x.method)}${x.note ? ' · ' + esc(x.note) : ''}</small>${x.voided_at || finForm || !can('voidExpense') ? '' : `<button class="link" onclick="openForm('void',${x.id})">${t('void_expense')}</button>`}</div>
    ${x.voided_at ? `<small class="bad">${esc(t('voided', { reason: x.void_reason }))}</small>` : ''}${finForm?.type === 'void' && finForm.id === x.id ? voidForm() : ''}</div>`).join('');
  return `<div class="panel big"><span>${t('win_expenses')}</span><b>${money(expensesTotal())}</b></div>`
    + (!can('recordMoney') ? '' : finForm?.type === 'expense' ? moneyForm() : `<button onclick="openForm('expense')">${t('new_expense')}</button>`)
    + (rows || `<p class="hint">${t('no_records')}</p>`);
}
function debtsWindow() {
  const rows = fin.debts.map(d => `<div class="entry"><div class="sum"><b>#${d.number} ${esc(d.name)}</b><b>${money(+d.rest)}</b></div>
    <small>${dmy(d.date)}</small>
    <div class="actions">${paying === d.id
      ? `<b class="how">${t('how_paid')} ${amountBox(d.id, +d.rest)}</b><button class="main" onclick="payDebt(${d.id},'cash')">${t('cash')}</button><button class="main cliq" onclick="payDebt(${d.id},'cliq')">${t('cliq')}</button><button class="alt icon" aria-label="${t('cancel')}" onclick="paying=null;drawFinance()">✕</button>`
      : `<button class="main" onclick="paying=${d.id};drawFinance()">${t('collect')}</button>`}</div>${!d.phone ? '' : contactRow(d.phone, inArabic(() => t('delivered_message', { shop: shop.shops.name, id: d.number }) + t('ready_rest', { amount: money(+d.rest) })))}</div>`).join('');
  return `<div class="panel big"><span>${t('debts_delivered')}</span><b>${money(debtsTotal())}</b></div>`
    + (rows || `<p class="hint">${t('no_debts')}</p>`)
    + `<div class="panel">${finRow(t('debts_active'), money(+fin.active_owed))}<button class="alt" onclick="filter='active';view('orders')">${t('show_active')}</button></div>`;
}
async function payDebt(id, method) {
  const d = fin.debts.find(x => x.id === id), amount = readAmount(id, +d.rest);
  if (!amount) return;
  paying = null; say('');
  const { data, error } = await db.from('orders').update({ paid: round(d.total - d.rest + amount), pay_method: method }).eq('id', id).eq('paid', round(d.total - d.rest)).select('id').maybeSingle();
  if (error) { drawFinance(); return fail('fail_save_change', error); }
  if (!data) { await finance(); return say(t('err_changed')); }
  finance();
}
// نموذج واحد مفتوح في كل مرة، وتُحفظ قيمه حتى لا تضيع عند إعادة الرسم
function openForm(type, id) { finForm = { type, id, amount: '', note: '', category: 'supplies', method: 'cash', date: shopToday() }; say(''); drawFinance(); }
function closeForm() { finForm = null; drawFinance(); }
const formInput = (key, attrs) => `<input ${attrs} value="${esc(finForm[key])}" oninput="finForm.${key}=this.value">`;
const formSelect = (key, label, options) => `<label>${label}<select onchange="finForm.${key}=this.value">${options.map(([v, text]) => `<option value="${v}"${finForm[key] === v ? ' selected' : ''}>${text}</option>`).join('')}</select></label>`;
function moneyForm() {
  return `<div class="panel form">
    <label>${t('amount_input')}${formInput('amount', 'type="number" min="0" step="0.25" inputmode="decimal"')}</label>
    <div class="row2">${formSelect('category', t('expense_category'), EXPENSE_CATS.map(c => [c, t('exp_' + c)]))}${formSelect('method', t('pay_method'), [['cash', t('cash')], ['cliq', t('cliq')]])}</div>
    <label>${t('expense_date')}${formInput('date', `type="date" max="${shopToday()}"`)}</label>
    ${formInput('note', `maxlength="300" aria-label="${t('short_note')}" placeholder="${t('short_note')}"`)}
    <div class="pay"><button id="finsave" onclick="saveMoney()">${t('save')}</button><button class="alt" onclick="closeForm()">${t('cancel')}</button></div></div>`;
}
const voidForm = () => `<div class="cancel-box">${formInput('note', `maxlength="300" aria-label="${t('cancel_reason')}" placeholder="${t('cancel_reason')}"`)}
  <div class="pay"><button class="danger" onclick="voidExpense()">${t('confirm_cancel')}</button><button class="alt" onclick="closeForm()">${t('keep_order')}</button></div></div>`;
async function saveMoney() {
  const f = finForm, amount = round(+f.amount), note = f.note.trim();
  say('');
  if (!(amount > 0)) return say(t('need_amount'));
  if (!f.date || f.date > shopToday()) return say(t('need_amount'));
  $('finsave').disabled = true; // حتى لا تُسجَّل مرتين
  const { error } = await db.from('expenses').insert({ shop_id: shop.shop_id, amount, category: f.category, method: f.method, note, spent_on: f.date });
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
const MESSAGE_VARS = { receipt: ['shop', 'id', 'name', 'items', 'total', 'paid', 'rest', 'due', 'link'], ready: ['shop', 'id'] };
const SAMPLE = () => inArabic(() => ({ shop: shop.shops.name, id: 12, name: t('sample_name'), items: t('sample_items'), total: money(5), paid: money(2), rest: money(3), due: dmy(day(2)), link: appUrl + 't/' }));
const toLabels = text => text.replace(/\{(\w+)\}/g, (m, k) => MESSAGE_VARS.receipt.includes(k) ? `[${t('var_' + k)}]` : m);
const fromLabels = text => MESSAGE_VARS.receipt.reduce((s, k) => s.replaceAll(`[${t('var_' + k)}]`, `{${k}}`), text);
const originalText = kind => STRINGS.ar[kind === 'ready' ? 'ready_message' : kind];
let settingsPage = null; // null: قائمة الأزرار
const group = key => `<h3 class="group">${t(key)}</h3>`;
const menuButton = (icon, title, note, action) => `<button type="button" class="menu" onclick="${action}"><i aria-hidden="true">${icon}</i><span>${title}${note ? `<small>${note}</small>` : ''}</span></button>`;
function openSettings(page) { if (currentView !== 'settings') view('settings'); settingsPage = page; numbers = null; say(''); settings(); scrollTo(0, 0); if (page === 'invite' || page === 'sub') loadReferral(); }
function settings() {
  const s = shop.shops, owner = can('shopSettings');
  if (!owner && settingsPage !== 'password' && settingsPage !== 'mylog') settingsPage = null;
  const box = kind => `<div class="panel form"><small>${t('msg_hint')}</small>
    <div class="chips">${MESSAGE_VARS[kind].map(k => `<button type="button" class="chip" onclick="addVar('${kind}','${k}')">+ ${t('var_' + k)}</button>`).join('')}</div>
    <textarea id="msg-${kind}" rows="${kind === 'receipt' ? 9 : 3}" maxlength="900" aria-label="${t('msg_' + kind)}" oninput="previewMessage('${kind}')">${esc(toLabels(s.messages?.[kind] || originalText(kind)))}</textarea>
    <small>${t('msg_preview')}</small><p id="pre-${kind}" class="bubble"></p>
    <button type="button" class="alt" onclick="resetMessage('${kind}')">${t('msg_reset')}</button></div>
    <button onclick="saveSettings(this)">${t('save')}</button>`;
  const pages = {
    shop: () => `<div class="panel form">
      <label>${t('shop_name')}<input id="setname" maxlength="60" value="${esc(s.name)}"></label>
      <label>${t('owner_name')}<input id="setowner" maxlength="60" value="${esc(s.owner_name)}"></label>
      <label>${t('owner_phone')}<input id="setphone" type="tel" dir="ltr" value="${esc(s.phone)}"></label></div>
      <button onclick="saveSettings(this)">${t('save')}</button>`,
    receipt: () => box('receipt'), ready: () => box('ready'), sub: subscribePage, attend: attendPage, fees: feesPage, invite: invitePage, link: linkPage, links: linksPage, points: pointsPage, sections: () => `<div class="panel setup">${sectionPicker(false)}</div>`, mylog: () => '<div id="mylog" class="stack"></div>',
    help: () => `<div class="panel form"><b>${t('help_ask')}</b><small>${t('help_hint')}</small><a class="wa" target="_blank" rel="noopener" href="${esc(contactLink(() => t('help_message', { shop: s.name, version: APP_VERSION })))}">${t(contact.whatsapp ? 'help_whatsapp' : 'help_email')}</a></div><p class="hint">${t('help_reload')}</p><button class="alt" onclick="reloadApp()">${t('help_reload_button')}</button>`,
    password: () => `<div class="panel form"><label>${t('new_password')}<input id="mypass" type="password" dir="ltr" autocomplete="new-password"></label>
      <label>${t('repeat_password')}<input id="mypass2" type="password" dir="ltr" autocomplete="new-password"></label></div>
      <button onclick="savePassword(this)">${t('save')}</button>`
  };
  const titles = { help: 'help_title', link: 'page_title', links: 'links_title', points: 'points_title', invite: 'ref_title', fees: 'fees_title', sections: 'sections_title', shop: 'shop_info', receipt: 'msg_receipt', ready: 'msg_ready', sub: 'subscription', password: 'change_password', attend: 'attend_title', mylog: 'my_log' };
  $('settingsview').innerHTML = settingsPage ? winHead(t(titles[settingsPage]), 'openSettings(null)') + pages[settingsPage]()
    : `<h2>${t('nav_settings')}</h2>` + (owner ? group('group_shop')
      + menuButton('🏪', t('shop_info'), t('shop_info_note'), "openSettings('shop')")
      + menuButton('🏷️', t('nav_prices'), t('menu_prices'), "view('prices')")
      + menuButton('👥', t('nav_staff'), t('menu_staff'), "view('staff')")
      + menuButton('🧺', t('sections_title'), sectionsOf(catalog).map(catName).join(LANG === 'ar' ? '، ' : ', '), "picks=null;openSettings('sections')")
      + menuButton('⚡', t('fees_title'), t('fees_note'), "openSettings('fees')")
      + menuButton('🕘', t('attend_title'), t(s.attendance ? 'attend_on' : 'attend_off'), "openSettings('attend')")
      + group('group_customers')
      + menuButton('📥', t('page_title'), t(s.page_open ? 'page_on' : 'page_note'), "openSettings('link')")
      + menuButton('🎟️', t('points_title'), t(s.points_on ? 'points_now' : 'points_note'), "pointsForm=null;openSettings('points')")
      + menuButton('⭐', t('links_title'), t('links_note'), "openSettings('links')")
      + menuButton('🧾', t('msg_receipt'), t('msg_receipt_note'), "openSettings('receipt')")
      + menuButton('✅', t('msg_ready'), t('msg_ready_note'), "openSettings('ready')")
      + group('group_account')
      + menuButton('💳', t('subscription'), daysText(), "openSettings('sub')")
      + menuButton('🎁', t('ref_title'), t('ref_note_menu'), "openSettings('invite')")
      + menuButton('💬', t('help_title'), t('help_note'), "openSettings('help')") : (can('editPrices') ? menuButton('🏷️', t('nav_prices'), t('menu_prices'), "view('prices')") : '') + (s.attendance ? menuButton('🕘', t('my_log'), '', "openSettings('mylog')") : ''))
      + menuButton('🔑', t('change_password'), '', "openSettings('password')")
      + group('group_app')
      + menuButton(isLight() ? '🌙' : '☀️', t(isLight() ? 'theme_navy' : 'theme_light'), t(isLight() ? 'theme_navy_note' : 'theme_light_note'), 'toggleTheme()')
      + menuButton('🌐', LANG === 'ar' ? 'English' : 'العربية', t('lang_note'), "$('lang').click()")
      + menuButton('🚪', t('logout_short'), '', "$('logout').click()");
  if (settingsPage === 'receipt' || settingsPage === 'ready') previewMessage(settingsPage);
  if (settingsPage === 'mylog') openLog('mylog');
}
async function savePassword(btn) {
  const password = $('mypass').value;
  say('');
  if (password.length < 8) return say(t('password_short'));
  if (password !== $('mypass2').value) return say(t('password_mismatch'));
  btn.disabled = true;
  try {
    const { error } = await db.auth.updateUser({ password });
    if (error) fail('fail_save_change', error); else { openSettings(null); say(t('password_changed')); }
  } catch (e) { say(t('offline')); }
  btn.disabled = false;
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
// كل صفحة تحفظ ما فيها، والباقي يبقى كما هو
async function saveSettings(btn) {
  const s = shop.shops, messages = { receipt: s.messages?.receipt || null, ready: s.messages?.ready || null };
  let saved = { name: s.name, owner_name: s.owner_name, phone: s.phone };
  say('');
  if (settingsPage === 'shop') {
    const phone = digits($('setphone').value);
    saved = { name: $('setname').value.trim(), owner_name: $('setowner').value.trim(), phone: phone ? intl(phone) : '' };
    if (!saved.name) return say(t('need_shop_name'));
    if (phone && !validPhone(phone)) return say(t('need_phone'));
  } else {
    // النص الأصلي لا يُحفظ، حتى تصل المحل أي تحسينات عليه لاحقاً
    const text = fromLabels($('msg-' + settingsPage).value).trim();
    messages[settingsPage] = !text || text === originalText(settingsPage).trim() ? null : text;
  }
  btn.disabled = true;
  try {
    const { error } = await db.rpc('save_shop', { new_name: saved.name, new_owner: saved.owner_name, new_phone: saved.phone, new_receipt: messages.receipt, new_ready: messages.ready });
    if (error) fail('fail_save_change', error);
    else { Object.assign(s, saved, { messages }); $('title').textContent = s.name; openSettings(null); say(t('settings_saved')); }
  } catch (e) { say(t('offline')); }
  btn.disabled = false;
}

/* ===== الإشعارات: طلبات الموظفين للمالك، وأخبار التطبيق للجميع، وأيام الاشتراك ===== */
let notes = { unread: 0, rows: [] };
function drawBadge() {
  const count = notes.unread;
  $('badge').hidden = !count; $('badge').textContent = count > 9 ? '9+' : count;
  // الرقم الأحمر على أيقونة التطبيق
  try { (count ? navigator.setAppBadge?.(count) : navigator.clearAppBadge?.())?.catch(() => {}); } catch (e) { /* غير مدعوم */ }
}
async function loadNotes() {
  if (!shop || document.hidden) return;
  try {
    const { data, error } = await db.rpc('my_notifications');
    if (error || !data) return;
    notes = data; drawBadge();
    if (currentView === 'notes' && !$('home').hidden) drawNotes();
    if (currentView === 'orders' && !$('home').hidden) loadRequests();
  } catch (e) { /* نحاول بعد دقيقة */ }
}
async function openNotes() {
  drawNotes(); await loadNotes();
  const last = notes.rows[0]?.id;
  if (notes.unread && last) await db.rpc('notifications_read', { up_to: last });
  notes.unread = 0; drawBadge(); // تبقى علامة "جديد" على الشاشة حتى يغادرها
}
function drawNotes() {
  const when = at => new Date(at).toLocaleString('en-GB', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit', timeZone: REGION.timeZone });
  $('notesview').innerHTML = `<h2>${t('nav_notes')}</h2>`
    + (shop.role === 'owner' && shop.days <= 3000 ? `<div class="note-row${shop.days <= 3 ? ' warn' : ''}"><i aria-hidden="true">⏳</i><span>${daysText()}</span><button class="link" onclick="openSettings('sub')">${t(shop.shops.plan === 'trial' ? 'subscribe' : 'renew')}</button></div>` : '')
    + pushRow()
    + (notes.rows.map(n => n.topic
      ? `<button type="button" class="note-row${n.unread ? ' new' : ''}" onclick="${n.about ? `openShopNote('${n.about}')` : `openSettings('sub')`}"><i aria-hidden="true">${{ new_shop: '🏪', shop_error: '🛠️' }[n.topic] || '💳'}</i><span><b>${t('note_' + n.topic, { shop: esc(n.title) })}</b>${n.topic === 'new_shop' ? esc(n.body) : n.topic === 'shop_error' ? t('note_open_details') : t('note_active_until', { date: esc(n.title) })}</span><small>${when(n.at)}</small></button>`
      : n.move
      ? `<button type="button" class="note-row${n.unread ? ' new' : ''}" onclick="view('staff');openLog('stafflog')"><i aria-hidden="true">${n.move === 'in' ? '🟢' : '⚪'}</i><span><b>${t(n.move === 'in' ? 'note_in' : 'note_out', { name: esc(n.actor ? personName(n.actor) : t('unknown_person')) })}</b></span><small>${when(n.at)}</small></button>`
      : n.request
      ? `<button type="button" class="note-row${n.unread ? ' new' : ''}" onclick="$('search').value='';filter='active';view('orders')"><i aria-hidden="true">📥</i><span><b>${t('note_request', { name: esc(n.person) })}</b>${CATEGORIES[n.section] ? catName(n.section) : ''}</span><small>${when(n.at)}</small></button>`
      : n.gift
      ? `<button type="button" class="note-row${n.unread ? ' new' : ''}" onclick="openSettings('invite')"><i aria-hidden="true">🎁</i><span><b>${t('note_gift')}</b>${n.gift === 'inviter' ? t('note_gift_inviter', { shop: esc(n.title) }) : t('note_gift_invited')}</span><small>${when(n.at)}</small></button>`
      : n.days !== null && n.days !== undefined
      ? `<button type="button" class="note-row${n.unread ? ' new' : ''}" onclick="openSettings('sub')"><i aria-hidden="true">⏳</i><span>${n.days === 0 ? t('days_last') : n.days === 1 ? t('note_tomorrow') : t('note_days', { days: n.days })}</span><small>${when(n.at)}</small></button>`
      : n.number
      ? `<button type="button" class="note-row${n.unread ? ' new' : ''}" onclick="openOrder(${n.number})"><i aria-hidden="true">🧾</i><span><b>${t('note_order', { id: n.number, name: esc(n.actor ? personName(n.actor) : t('unknown_person')) })}</b>${esc(customerName(n.customer))} · ${money(+n.total)}</span><small>${when(n.at)}</small></button>`
      : `<div class="note-row${n.unread ? ' new' : ''}"><i aria-hidden="true">📣</i><span><b>${esc(n.title)}</b>${esc(n.body)}</span><small>${when(n.at)}</small></div>`).join('')
      || `<p class="hint">${t(shop.role === 'owner' ? 'no_notes' : 'no_notes_staff')}</p>`);
}
async function openShopNote(sid) {
  show('admin'); await openAdmin('shops');
  if (shopList.some(x => x.shop_id === sid)) openAdmin('shop', sid);
}
function openOrder(number) { $('search').value = '#' + number; view('orders'); }
/* ===== إشعارات الهاتف: تصل والتطبيق مغلق ===== */
const canPush = 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
const isApple = /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const installed = navigator.standalone === true || matchMedia('(display-mode: standalone)').matches;
let pushOn = false;
const saveSubscription = sub => { const { endpoint, keys } = sub.toJSON(); return db.rpc('save_push', { new_endpoint: endpoint, new_p256dh: keys.p256dh, new_auth: keys.auth }); };
// عند فتح التطبيق: إذا كانت مفعّلة على هذا الجهاز نربطها بالحساب الحالي
async function checkPush() {
  pushOn = false;
  try {
    if (canPush && Notification.permission === 'granted') {
      const sub = await (await navigator.serviceWorker.getRegistration())?.pushManager.getSubscription();
      if (sub) pushOn = !(await saveSubscription(sub)).error;
    }
  } catch (e) { /* يبقى الزر ظاهراً */ }
  if (currentView === 'notes') drawNotes();
  drawStarter();
}
function pushRow() {
  if (pushOn) return `<div class="note-row"><i aria-hidden="true">📲</i><span>${t('push_is_on')}</span><button class="link" onclick="stopPush()">${t('push_stop')}</button></div>`;
  if (!canPush) return `<div class="note-row"><i aria-hidden="true">📲</i><span>${t(isApple && !installed ? 'push_install' : 'push_unsupported')}</span></div>`;
  if (Notification.permission === 'denied') return `<div class="note-row"><i aria-hidden="true">🔕</i><span>${t(isApple ? 'push_denied_apple' : 'push_denied')}</span></div>`;
  return `<div class="panel"><b>📲 ${t('push_title')}</b><span>${t(shop.role === 'owner' ? 'push_why' : 'push_why_staff')}</span><button onclick="startPush(this)">${t('push_start')}</button></div>`;
}
async function startPush(btn) {
  say(''); btn.disabled = true;
  try {
    // طلب الإذن أولاً: الآيفون يقبله فقط مباشرة بعد اللمس
    if (await Notification.requestPermission() !== 'granted') return drawNotes();
    const { data, error } = await db.functions.invoke('push', { body: { action: 'key' } });
    if (error || !data?.key) throw error || new Error('server_error');
    await navigator.serviceWorker.register('sw.js');
    const worker = await navigator.serviceWorker.ready;
    const key = Uint8Array.from(atob(data.key.replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0));
    const sub = await worker.pushManager.getSubscription() || await worker.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key });
    const saved = await saveSubscription(sub);
    if (saved.error) throw saved.error;
    pushOn = true; drawNotes(); drawStarter();
    const test = await db.functions.invoke('push', { body: { action: 'test' } });
    say(t(test.data?.sent ? 'push_tested' : 'push_test_failed'));
  } catch (e) { drawNotes(); fail('push_failed', e); }
}
// نوقفها على هذا الجهاز وحده. تُستعمل عند الخروج أيضاً، حتى لا تصل طلبات المحل لمن بعده
async function dropPush() {
  try {
    const sub = canPush && await (await navigator.serviceWorker.getRegistration())?.pushManager.getSubscription();
    if (sub) { await db.rpc('remove_push', { old_endpoint: sub.endpoint }); await sub.unsubscribe(); }
  } catch (e) { /* الخروج لا يتوقف بسببها */ }
  pushOn = false;
}
async function stopPush() { say(''); await dropPush(); drawNotes(); say(t('push_stopped')); }
// لمس الإشعار يفتح الطلب نفسه
function openFromNote(number) { if (!shop || $('home').hidden) return; number ? openOrder(number) : view('notes'); loadNotes(); }
if (canPush) navigator.serviceWorker.addEventListener('message', event => { if (event.data?.note) openFromNote(event.data.number); });
let noteInLink = startHash.match(/^#note(?:-(\d+))?$/);

setInterval(loadNotes, 60000);
document.addEventListener('visibilitychange', loadNotes);

/* ===== اشتراكات غسيل السيارات: كل محل يحدد سعره وعدد غسلاته. الدفعة تُسجَّل في القاعدة طلباً مُسلَّماً، فتدخل المالية ===== */
let memberList = [], memberForm = null, memberOpen = null, memberSearch = '', memberTab = 'active', memberPay = null;
const memberDays = m => Math.round((Date.parse(m.ends_on) - Date.parse(shopToday())) / 86400000);
const liveMember = m => !m.stopped && memberDays(m) >= 0;
const needsRenewal = m => !m.stopped && (memberDays(m) <= 3 || m.remaining === 0);
const washedToday = m => m.visits.length > 0 && dateIn(m.visits[0]) === shopToday();
const memberName = m => whoIs({ plate: m.plate, customer_name: m.name || m.plate });
const memberLeft = m => m.remaining === null ? t('no_limit') : t('washes_left', { n: m.remaining });
const owedBy = m => sum(m.owed.map(o => o.rest));
async function loadMembers() {
  if (!sectionsOf(catalog).includes(CARS)) return;
  const { data, error } = await db.rpc('memberships_list');
  if (error) return error;
  memberList = data || []; drawCar();
}
async function members() {
  $('membersview').textContent = t('loading');
  const error = await loadMembers();
  if (error) { $('membersview').textContent = ''; return fail('error', error); }
  drawMembers();
}
function drawMembers() {
  const head = winHead(t(memberForm ? memberForm.id ? 'edit_member' : 'new_member' : 'members_title'), memberForm ? 'memberForm=null;drawMembers()' : "view('new')");
  if (memberForm) { $('membersview').innerHTML = head + memberEditor(); return; }
  const renew = memberList.filter(needsRenewal).length, tabs = ['active', 'renew', 'stopped'];
  $('membersview').innerHTML = head + `<button onclick="openMemberForm()">+ ${t('new_member')}</button>`
    + (memberList.length ? `<input type="search" id="membersearch" placeholder="${t('member_search')}" aria-label="${t('member_search')}" value="${esc(memberSearch)}" oninput="memberSearch=this.value;drawMemberRows()">
    <div class="tabs three">${tabs.map(k => `<button type="button" class="${k === memberTab ? 'on' : ''}" onclick="memberTab='${k}';drawMembers()">${t('members_' + k)}${k === 'renew' && renew ? `<b class="count">${renew}</b>` : ''}</button>`).join('')}</div>` : `<p class="hint">${t('members_empty')}</p>`)
    + '<div id="memberrows" class="stack"></div>';
  drawMemberRows();
}
function drawMemberRows() {
  const key = plateKey(memberSearch), term = memberSearch.trim();
  const match = m => !term || (key.length > 0 && plateKey(m.plate).includes(key)) || new RegExp(loose(term), 'i').test(m.name) || (digits(term).length > 3 && m.mobile.includes(phoneCore(digits(term))));
  const inTab = m => term || (memberTab === 'active' ? liveMember(m) : memberTab === 'renew' ? needsRenewal(m) : m.stopped);
  // من لم تُغسل سيارته اليوم أولاً، ثم الأقدم غسلة
  const rows = memberList.filter(m => inTab(m) && match(m)).sort((a, b) => (washedToday(a) || a.remaining === 0) - (washedToday(b) || b.remaining === 0) || (Date.parse(a.visits[0] || 0) || 0) - (Date.parse(b.visits[0] || 0) || 0));
  $('memberrows').innerHTML = rows.map(memberCard).join('') || (memberList.length ? `<p class="hint">${t('no_results')}</p>` : '');
}
function memberCard(m) {
  const live = liveMember(m), done = washedToday(m), owed = owedBy(m), open = memberOpen === m.id, days = memberDays(m);
  const state = m.stopped ? t('members_stopped') : days < 0 ? t('member_over') : t('until_date', { date: shortDate(m.ends_on) });
  const paying = memberPay?.id === m.id ? `<div class="actions"><b>${t('how_paid', { amount: (memberPay.kind === 'renew' ? +m.price : owed).toFixed(REGION.decimals) })}</b><button class="main" onclick="payMember('cash')">${t('cash')}</button><button class="main cliq" onclick="payMember('cliq')">${t('cliq')}</button>${memberPay.kind === 'renew' ? `<button class="alt" onclick="payMember(null)">${t('pay_later')}</button>` : ''}<button class="alt icon" aria-label="${t('cancel')}" onclick="memberPay=null;drawMemberRows()">✕</button></div>` : '';
  const main = live && m.remaining !== 0
    ? done ? `<div class="sum"><b class="done">✅ ${t('washed_today')}</b><button class="link" onclick="undoWash(${m.id})">${t('undo')}</button></div>` : `<button onclick="washMember(${m.id},this)">🧽 ${t('log_wash')}</button>`
    : `<button onclick="memberPay={id:${m.id},kind:'renew'};drawMemberRows()">🔄 ${t('renew')} · ${money(+m.price)}</button>`;
  const text = inArabic(() => { const car = m.plate || m.name; return !live || m.remaining === 0 ? t('member_msg_renew', { shop: shop.shops.name, car, price: money(+m.price) }) : t(done ? 'member_msg_wash' : 'member_msg_info', { shop: shop.shops.name, car, left: memberLeft(m), date: dmy(m.ends_on) }) + (owed > 0 ? t('ready_rest', { amount: money(owed) }) : ''); });
  return `<div class="panel member${done ? ' washed' : ''}"><div class="sum"><button type="button" class="who" aria-expanded="${open}" onclick="memberOpen=${open ? 'null' : m.id};drawMemberRows()">${memberName(m)}</button><b>${memberLeft(m)}</b></div>
    <div class="sum"><small class="${days <= 3 || m.stopped ? 'bad' : ''}">${state}</small>${owed > 0 ? `<b class="bad">${t('member_owes', { amount: money(owed) })}</b>` : ''}</div>
    ${m.note ? `<small class="member-note">📍 ${esc(m.note)}</small>` : ''}
    ${paying || main}
    ${owed > 0 && !paying ? `<button class="alt" onclick="memberPay={id:${m.id},kind:'debt'};drawMemberRows()">${t('collect')} ${money(owed)}</button>` : ''}
    ${m.mobile ? contactRow(m.mobile, text) : ''}
    ${!open ? '' : `<div class="stack"><span>${t('member_terms', { price: money(+m.price), washes: m.washes === null ? t('no_limit') : t('washes_n', { n: m.washes }), period: t('period_' + m.months) })}</span>
      <span>${t('last_washes')} ${m.visits.length ? m.visits.slice(0, 10).map(at => shortDate(dateIn(at))).join(LANG === 'ar' ? '، ' : ', ') : '—'}</span>
      ${live && m.remaining !== 0 ? `<button class="alt" onclick="memberPay={id:${m.id},kind:'renew'};drawMemberRows()">🔄 ${t('renew_early')}</button>` : ''}
      ${can('manageMembers') ? `<div class="pay"><button class="alt" onclick="openMemberForm(${m.id})">${t('edit')}</button>${m.stopped ? '' : `<button class="alt danger" onclick="stopMember(${m.id})">${t('stop_member')}</button>`}</div>` : ''}</div>`}</div>`;
}
const memberById = id => memberList.find(m => m.id === id);
async function memberAct(fn, args, done) {
  say('');
  try {
    const { data, error } = await db.rpc(fn, args);
    if (error) return fail('error', error);
    memberPay = null; await loadMembers();
    if (currentView === 'members') drawMembers();
    say(done(data)); return true;
  } catch (e) { say(t('offline')); }
}
const washText = left => left === null ? t('wash_logged') : t('wash_logged_left', { n: left });
function washMember(id, btn) { btn.disabled = true; memberAct('membership_wash', { mid: id }, washText).then(ok => { if (!ok) btn.disabled = false; }); }
async function washFromOrder(id) { if (await memberAct('membership_wash', { mid: id }, washText)) { $('cplate').value = ''; clearCustomer(); } }
function undoWash(id) { if (confirm(t('confirm_undo_wash'))) memberAct('undo_wash', { mid: id }, () => t('wash_undone')); }
function stopMember(id) { if (confirm(t('confirm_stop_member', { name: memberById(id).plate || memberById(id).name }))) memberAct('stop_membership', { mid: id }, () => t('member_stopped')); }
// method = null: التجديد دين
async function payMember(method) {
  const { id, kind } = memberPay, m = memberById(id);
  if (kind === 'renew') return memberAct('renew_membership', { mid: id, paid_now: !!method, method: method || 'cash' }, until => t('member_renewed', { date: dmy(until) }));
  memberPay = null; say('');
  for (const o of m.owed) {
    const { error } = await db.from('orders').update({ paid: +o.total, pay_method: method }).eq('id', o.id).select('id').single();
    if (error) { await members(); return fail('fail_save_change', error); }
  }
  await members(); say(t('member_paid'));
}
function openMemberForm(id) {
  const m = memberById(id);
  memberForm = m ? { id, name: m.name, mobile: m.mobile, plate: m.plate, price: +m.price, washes: m.washes || '', months: m.months, note: m.note, left: m.remaining ?? '' }
    : { id: null, name: '', mobile: '', plate: '', price: '', washes: '', months: 1, note: '', pay: 'cash' };
  say(''); drawMembers(); scrollTo(0, 0);
}
function memberEditor() {
  const f = memberForm, box = (key, attrs) => `<input ${attrs} value="${esc(f[key])}" oninput="memberForm.${key}=this.value">`;
  const pick = (key, options) => `<select onchange="memberForm.${key}=this.value">${options.map(([v, text]) => `<option value="${v}"${String(f[key]) === String(v) ? ' selected' : ''}>${text}</option>`).join('')}</select>`;
  return `<div class="panel form"><label>${t('plate')}${box('plate', 'dir="ltr" inputmode="tel" maxlength="15"')}</label>
    <label>${t('name_optional')}${box('name', 'maxlength="100"')}</label><label>${t('phone_optional')}${box('mobile', `type="tel" dir="ltr" placeholder="${TEXT_VARS.phoneExample}"`)}</label>
    <div class="row2"><label>${t('member_price')}${box('price', 'type="number" min="0" step="0.5" inputmode="decimal"')}</label><label>${t('member_period')}${pick('months', [1, 3, 6, 12].map(m => [m, t('period_' + m)]))}</label></div>
    <label>${t('member_washes')}${box('washes', `type="number" min="1" step="1" inputmode="numeric" placeholder="${t('no_limit')}"`)}</label>
    ${f.id && f.left !== '' ? `<label>${t('member_left_now')}${box('left', 'type="number" min="0" step="1" inputmode="numeric"')}</label>` : ''}
    <label>${t('member_note')}${box('note', `maxlength="300" placeholder="${t('member_note_example')}"`)}</label>
    ${f.id ? `<small>${t('member_edit_hint')}</small>` : `<label>${t('member_payment')}${pick('pay', [['cash', t('paid_cash')], ['cliq', t('paid_cliq')], ['later', t('pay_later')]])}</label>`}</div>
    <button onclick="saveMember(this)">${t('save')}</button>`;
}
async function saveMember(btn) {
  const f = memberForm, plate = cleanPlate(f.plate), name = f.name.trim(), mobile = digits(f.mobile);
  const price = round(+f.price), washes = String(f.washes).trim() === '' ? null : Math.round(+f.washes);
  say('');
  if (!plate && !name) return say(t('need_plate'));
  if (mobile && !validPhone(mobile)) return say(t('need_phone'));
  if (String(f.price).trim() === '' || !(price >= 0)) return say(t('need_member_price'));
  if (washes !== null && !(washes >= 1)) return say(t('need_washes'));
  btn.disabled = true;
  const info = { new_name: name, new_mobile: mobile ? intl(mobile) : '', new_plate: plate, new_price: price, new_washes: washes, new_months: +f.months, new_note: f.note.trim() };
  const form = memberForm; memberForm = null;
  const ok = f.id ? await memberAct('edit_membership', { mid: f.id, ...info, new_remaining: washes === null || String(f.left).trim() === '' ? null : Math.max(0, Math.round(+f.left)) }, () => t('settings_saved'))
    : await memberAct('add_membership', { ...info, paid_now: f.pay !== 'later', method: f.pay === 'cliq' ? 'cliq' : 'cash' }, () => t('member_added'));
  if (!ok) { memberForm = form; btn.disabled = false; }
}

/* ===== الموظفون ===== */
let staff = [];
async function staffList() {
  $('staff').textContent = t('loading');
  const { data, error } = await db.rpc('list_staff');
  if (error) { $('staff').textContent = ''; return fail('fail_staff', error); }
  staff = data;
  drawStaff();
}
function drawStaff() {
  $('attlink').innerHTML = shop.shops.attendance ? menuButton('🕘', t('log_title'), t('log_note'), "openLog('stafflog')") : menuButton('🕘', t('attend_title'), t('attend_offer'), "openSettings('attend')");
  $('staff').innerHTML = staff.map((m, i) => `<div class="panel"><div class="sum"><b>${esc(m.name || loginName(m.email))}</b>${m.name ? `<small dir="ltr">${esc(loginName(m.email))}</small>` : ''}</div>${permsBox(m, i)}<div class="pay">${isPhoneLogin(m.email) ? `<button class="alt" onclick="resetStaff(${i},this)">${t('new_pass_button')}</button>` : ''}<button class="alt danger" onclick="removeStaff(${i})">${t('remove')}</button></div><p id="staffpass${i}" class="bubble" hidden></p></div>`).join('') || t('no_staff');
}
// صلاحيات كل موظف: مطوية، ويظهر المسموح باختصار
let permsOpen = null;
function permsBox(m, i) {
  const open = permsOpen === m.user_id, given = Object.keys(STAFF_PERMS).filter(k => m.perms?.includes(k));
  return `<button type="button" class="link perms-toggle" aria-expanded="${open}" onclick="permsOpen=${open ? 'null' : `staff[${i}].user_id`};drawStaff()">🔐 ${t('perms_title')}: ${given.length ? given.map(k => t('perm_short_' + k)).join(LANG === 'ar' ? '، ' : ', ') : t('perms_basic')}</button>`
    + (!open ? '' : `<div class="perms">${Object.keys(STAFF_PERMS).map(k => `<label class="switch"><span><b>${t('perm_' + k)}</b><small>${t('perm_note_' + k)}</small></span><input type="checkbox" role="switch" ${given.includes(k) ? 'checked' : ''} onchange="setPerm(${i},'${k}',this)"></label>`).join('')}<small>${t('perms_hint')}</small></div>`);
}
async function setPerm(i, k, box) {
  const m = staff[i], now = new Set(m.perms || []);
  box.checked ? now.add(k) : now.delete(k);
  say(''); document.querySelectorAll('.perms input').forEach(x => x.disabled = true);
  try {
    const { error } = await db.rpc('set_staff_perms', { staff_id: m.user_id, new_perms: [...now] });
    if (error) { drawStaff(); return fail('fail_save_change', error); }
    m.perms = [...now]; drawStaff(); say(t('settings_saved'));
  } catch (e) { drawStaff(); say(t('offline')); }
}
async function removeStaff(i) {
  say('');
  if (!confirm(t('confirm_remove', { email: staff[i].name || loginName(staff[i].email) }))) return;
  const { error } = await db.rpc('remove_staff', { staff_id: staff[i].user_id });
  if (error) return fail('fail_remove', error);
  staffList();
}
// كلمة مرور مؤقتة لمن نسيها: تظهر مرة واحدة، والموظف يغيّرها من الإعدادات
async function resetFor(userId, name, boxId, btn) {
  if (!confirm(t('confirm_new_pass', { name }))) return;
  say(''); btn.disabled = true;
  try {
    const { data, error } = await accounts({ action: 'reset', user: userId });
    if (error) fail('error', error);
    else { $(boxId).hidden = false; $(boxId).innerHTML = `${t('new_pass_is')} <b dir="ltr" class="code">${esc(data.password)}</b>`; }
  } catch (e) { say(t('offline')); }
  btn.disabled = false;
}
const resetStaff = (i, btn) => resetFor(staff[i].user_id, staff[i].name || loginName(staff[i].email), 'staffpass' + i, btn);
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

/* ===== دوام الموظفين: الموقع يُقرأ لحظة الضغط فقط، والقاعدة تحسب البُعد ولا تحفظ الموقع ===== */
const timeOf = at => new Date(at).toLocaleTimeString(LANG === 'ar' ? 'ar-u-nu-latn' : 'en-US', { hour: 'numeric', minute: '2-digit', timeZone: REGION.timeZone });
const dateIn = at => new Date(at).toLocaleDateString('en-CA', { timeZone: REGION.timeZone });
const clockIn24 = at => new Date(at).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', timeZone: REGION.timeZone });
const minutesOf = r => r.left_at ? Math.round((Date.parse(r.left_at) - Date.parse(r.arrived_at)) / 60000) : 0;
const hoursText = m => t('hours', { h: `${Math.floor(m / 60)}:${String(m % 60).padStart(2, '0')}` });
const stillIn = r => !r.left_at && Date.now() - Date.parse(r.arrived_at) < 16 * 3600000;
const getPlace = () => new Promise((done, stop) => {
  if (!navigator.geolocation) return stop(new Error('no_place'));
  navigator.geolocation.getCurrentPosition(p => done(p.coords), e => stop(new Error(e.code === 1 ? 'place_denied' : 'no_place')), { enableHighAccuracy: true, timeout: 20000, maximumAge: 0 });
});
let clockRow = null;
async function loadClock() {
  const on = shop.role === 'staff' && shop.shops.attendance && !shop.expired;
  $('clockbar').hidden = true;
  if (!on) return;
  const months = [shopToday()];
  if (shopToday().endsWith('-01')) months.push(day(-1)); // دوام ليلي بدأ في الشهر الماضي
  const found = await Promise.all(months.map(first_day => db.rpc('attendance_log', { first_day })));
  if (found.some(r => r.error)) return;
  clockRow = found.flatMap(r => r.data || []).find(stillIn) || null;
  $('clockbar').hidden = false;
  $('clockbar').className = clockRow ? 'in' : '';
  $('clockbar').innerHTML = `<span><b>${clockRow ? t('you_arrived', { time: timeOf(clockRow.arrived_at) }) : t('not_arrived')}</b><small>${t('place_note')}</small></span><button type="button" onclick="clockNow('${clockRow ? 'out' : 'in'}',this)">${t(clockRow ? 'i_left' : 'i_arrived')}</button>`;
}
async function clockNow(direction, btn) {
  if (direction === 'out' && !confirm(t('confirm_left'))) return;
  btn.disabled = true; say(t('reading_place'));
  try {
    const place = await getPlace();
    const { error } = await db.rpc('clock', { direction, at_lat: place.latitude, at_lng: place.longitude, accuracy: place.accuracy });
    if (error) throw error;
    await loadClock(); say(t(direction === 'in' ? 'arrived_done' : 'left_done', { time: timeOf(new Date()) }));
  } catch (e) {
    const far = /too_far (\d+)/.exec(e.message);
    say(far ? t('err_too_far', { m: far[1] }) : errText(e));
    if (/already_in|not_in/.test(e.message)) loadClock();
  }
  btn.disabled = false;
}
// إعداد الميزة: المالك يحفظ موقع المحل وهو فيه
function attendPage() {
  const s = shop.shops;
  return `<div class="panel"><span>${t('attend_what')}</span><small>${t('attend_privacy')}</small></div>`
    + (!s.attendance ? `<p class="hint">${t('attend_be_there')}</p><button onclick="savePlace(this)">📍 ${t('attend_start')}</button>`
      : `<div class="panel form"><b>✅ ${t('attend_on')}</b><a target="_blank" rel="noopener" href="https://www.google.com/maps?q=${s.lat},${s.lng}">📍 ${t('see_place')}</a>
        <label>${t('radius_label')}<select onchange="setAttend(true, shop.shops, +this.value)">${[100, 200, 500].map(m => `<option value="${m}"${m === s.radius ? ' selected' : ''}>${t('meters', { m })}</option>`).join('')}</select></label>
        <button class="alt" onclick="savePlace(this)">${t('place_again')}</button><button class="alt danger" onclick="stopAttend()">${t('attend_stop')}</button></div>`);
}
async function setAttend(enabled, place, radius) {
  say('');
  try {
    const { error } = await db.rpc('set_attendance', { enabled, new_lat: place.lat, new_lng: place.lng, new_radius: radius });
    if (error) return fail('fail_save_change', error);
    Object.assign(shop.shops, { attendance: enabled, lat: place.lat, lng: place.lng, radius });
    settings(); say(t(enabled ? 'attend_saved' : 'attend_stopped'));
  } catch (e) { say(t('offline')); }
}
async function savePlace(btn) {
  btn.disabled = true; say(t('reading_place'));
  try {
    const place = await getPlace();
    if (place.accuracy > 100) say(t('place_weak', { m: Math.round(place.accuracy) }));
    else await setAttend(true, { lat: place.latitude, lng: place.longitude }, shop.shops.radius || 200);
  } catch (e) { say(errText(e)); }
  btn.disabled = false;
}
function stopAttend() { if (confirm(t('confirm_attend_stop'))) setAttend(false, shop.shops, shop.shops.radius); }

/* سجل الدوام: للمالك كل الموظفين، وللموظف دوامه وحده */
let logRows = [], logMonth = '', logBox = 'stafflog', logOpen = new Set(), logForm = null;
function closeLog() { $('stafflog').hidden = true; $('staffmain').hidden = false; }
function openLog(box) {
  logBox = box; logMonth = shopToday().slice(0, 8) + '01'; logForm = null; logOpen = new Set();
  if (box === 'stafflog') { $('stafflog').hidden = false; $('staffmain').hidden = true; scrollTo(0, 0); }
  loadLog();
}
async function loadLog() {
  $(logBox).textContent = t('loading');
  const { data, error } = await db.rpc('attendance_log', { first_day: logMonth });
  if (!$(logBox)) return;
  if (error) { $(logBox).textContent = ''; return fail('error', error); }
  logRows = data || []; drawLog();
}
function moveMonth(by) {
  const [y, m] = logMonth.split('-').map(Number), d = new Date(Date.UTC(y, m - 1 + by, 1));
  logMonth = d.toISOString().slice(0, 10); logForm = null; loadLog();
}
function drawLog() {
  const owner = logBox === 'stafflog', now = logMonth.slice(0, 7) === shopToday().slice(0, 7);
  const month = new Date(logMonth + 'T12:00').toLocaleDateString(LANG === 'ar' ? 'ar-JO-u-nu-latn' : 'en-GB', { month: 'long', year: 'numeric' });
  const people = [...new Set(logRows.map(r => r.user_id || r.person))].map(key => {
    const rows = logRows.filter(r => (r.user_id || r.person) === key);
    return { key, name: personName(rows[0].person), rows, inside: rows.some(stillIn), days: new Set(rows.map(r => dateIn(r.arrived_at))).size, minutes: rows.reduce((a, r) => a + minutesOf(r), 0) };
  });
  const row = r => logForm?.id === r.id ? logEditor() : `<div class="log-row"><span><b>${shortDate(dateIn(r.arrived_at))}</b><small>${timeOf(r.arrived_at)} ${LANG === 'ar' ? '←' : '→'} ${r.left_at ? timeOf(r.left_at) : t(stillIn(r) ? 'still_in' : 'forgot_out')}${r.edited ? ' · ' + t('edited_tag') : ''}</small></span><b>${r.left_at ? hoursText(minutesOf(r)) : ''}</b>${owner ? `<button class="link" onclick="editLog(${r.id})">${t('edit')}</button>` : ''}</div>`;
  $(logBox).innerHTML = (owner ? winHead(t('log_title'), 'closeLog()') : '')
    + `<div class="month"><button class="alt" aria-label="${t('month_before')}" onclick="moveMonth(-1)">‹</button><b>${month}</b><button class="alt" aria-label="${t('month_after')}" ${now ? 'disabled' : ''} onclick="moveMonth(1)">›</button></div>`
    + (people.map((p, i) => `<div class="panel"><button type="button" class="person-head" aria-expanded="${!owner || logOpen.has(p.key)}" onclick="toggleLog(${i})"><span>${p.inside ? '🟢 ' : ''}${esc(p.name)}<small>${p.inside ? t('inside_now') + ' · ' : ''}${t('days_count', { n: p.days })}</small></span><b>${hoursText(p.minutes)}</b></button>${!owner || logOpen.has(p.key) ? p.rows.map(row).join('') : ''}</div>`).join('') || `<p class="hint">${t('no_log')}</p>`)
    + (!owner ? '' : logForm && !logForm.id ? logEditor() : staff.length ? `<button class="alt" onclick="editLog(null)">+ ${t('add_shift')}</button>` : '');
  logPeople = people;
}
let logPeople = [];
function toggleLog(i) { if (logBox === 'stafflog') { flip(logOpen, logPeople[i].key); drawLog(); } }
function editLog(id) {
  const r = logRows.find(x => x.id === id);
  logForm = r ? { id, date: dateIn(r.arrived_at), from: clockIn24(r.arrived_at), to: r.left_at ? clockIn24(r.left_at) : '' } : { id: null, staff: staff[0]?.user_id, date: shopToday(), from: '09:00', to: '17:00' };
  say(''); drawLog();
}
function logEditor() {
  const f = logForm, box = (key, type) => `<input type="${type}" value="${f[key]}" oninput="logForm.${key}=this.value"${type === 'date' ? ` max="${shopToday()}"` : ''}>`;
  return `<div class="fix-box">${f.id ? '' : `<b>${t('add_shift')}</b><label>${t('staff_one')}<select onchange="logForm.staff=this.value">${staff.map(m => `<option value="${m.user_id}"${m.user_id === f.staff ? ' selected' : ''}>${esc(m.name || loginName(m.email))}</option>`).join('')}</select></label>`}
    <label>${t('expense_date')}${box('date', 'date')}</label><div class="row2"><label>${t('arrival')}${box('from', 'time')}</label><label>${t('leaving')}${box('to', 'time')}</label></div>
    <div class="pay"><button onclick="saveLog(this)">${t('save')}</button><button class="alt" onclick="logForm=null;drawLog()">${t('cancel')}</button>${f.id ? `<button class="alt danger" onclick="deleteLog(${f.id})">${t('delete')}</button>` : ''}</div></div>`;
}
async function saveLog(btn) {
  const f = logForm, at = (date, time) => new Date(`${date}T${time}:00${REGION.utcOffset}`);
  say('');
  if (!f.date || !f.from) return say(t('err_times'));
  const arrived = at(f.date, f.from), left = f.to ? at(f.date, f.to) : null;
  if (left && left <= arrived) left.setTime(left.getTime() + 86400000); // دوام ينتهي بعد منتصف الليل
  btn.disabled = true;
  const { error } = await db.rpc('fix_attendance', { row_id: f.id, staff: f.staff || null, new_arrived: arrived.toISOString(), new_left: left && left.toISOString() });
  if (error) { btn.disabled = false; return fail('fail_save_change', error); }
  logForm = null; await loadLog(); say(t('log_saved'));
}
async function deleteLog(id) {
  if (!confirm(t('confirm_log_delete'))) return;
  const { error } = await db.rpc('delete_attendance', { row_id: id });
  if (error) return fail('fail_save_change', error);
  logForm = null; loadLog();
}

/* ===== الرئيسية: ملخص اليوم وآخر الطلبات. المبالغ لمن يملك صلاحية المالية فقط ===== */
const ICONS = { wallet: '<rect x="3" y="6" width="18" height="13" rx="3"/><path d="M3 10h18M16 15h2"/>', clock: '<circle cx="12" cy="12" r="8.5"/><path d="M12 7.5V12l3 2"/>', check: '<circle cx="12" cy="12" r="8.5"/><path d="m8.5 12.3 2.4 2.4 4.6-5"/>', alert: '<path d="M12 4 2.8 19.5h18.4z"/><path d="M12 10v4M12 16.8v.2"/>', truck: '<path d="M3 6h11v10H3zM14 10h4l3 3v3h-7z"/><circle cx="7.5" cy="17.5" r="1.8"/><circle cx="17" cy="17.5" r="1.8"/>', search: '<circle cx="11" cy="11" r="6.5"/><path d="m16 16 4.5 4.5"/>', tag: '<path d="M3.5 12.5 12 4h7.5v7.5L11 20z"/><circle cx="15.5" cy="8.5" r="1.2"/>', people: '<circle cx="9" cy="8.5" r="3.2"/><path d="M3 19.5c0-3.3 2.7-5.5 6-5.5s6 2.200 6 5.500M16 5.700a3.200 3.200 0 0 1 0 5.600M17.500 14.300c2.200.7 3.500 2.600 3.500 5.200"/>', inbox: '<path d="M4 13 6.500 5h11L20 13v6H4z"/><path d="M4 13h4.500l1.500 2.500h4l1.500-2.500H20"/>' };
const icon = name => `<svg class="ic" viewBox="0 0 24 24" aria-hidden="true">${ICONS[name]}</svg>`;
let dash = null, dashLatest = 0;
async function loadDash() {
  const mine = ++dashLatest, orders = columns => db.from('orders').select(columns).eq('shop_id', shop.shop_id);
  drawDash(); loadRequests();
  try {
    const [active, recent, money] = await Promise.all([
      orders('id, status, due_date, tags').in('status', ['received', 'ready']).order('id', { ascending: false }).limit(1000),
      orders('id, number, customer_name, plate, items, total, paid, status').neq('status', 'cancelled').order('id', { ascending: false }).limit(4),
      can('viewFinance') ? db.rpc('finance', { period: 'today' }) : null]);
    if (mine !== dashLatest) return;
    const error = active.error || recent.error || money?.error;
    if (error) return fail('fail_orders', error);
    dash = { active: active.data || [], recent: recent.data || [], money: money?.data || null };
    if (currentView === 'dash') drawDash();
  } catch (e) { say(t('offline')); }
}
function goOrders(which, visits = false) { $('search').value = ''; filter = which; onlyVisits = visits; view('orders'); }
function goFinance(name) { period = 'today'; view('finance'); if (name) finWindow = name; }
function drawDash() {
  const d = dash, n = value => d ? value() : '…', count = test => d.active.filter(test).length;
  const tile = (color, name, label, value, note, go) => `<button type="button" class="dash-tile" onclick="${go}"><span>${label}<i class="dot ${color}">${icon(name)}</i></span><b>${value}</b><small>${note}</small></button>`;
  const late = d ? count(o => o.status === 'received' && o.due_date && o.due_date < day()) : 0, rich = can('viewFinance');
  const debts = () => sum((d.money?.debts || []).map(x => x.rest));
  $('dash').innerHTML = `<div class="dash-head"><h2>${t('dash_title')}</h2><small>${new Date().toLocaleDateString(LANG === 'ar' ? 'ar-JO-u-nu-latn' : 'en-GB', { weekday: 'long', day: 'numeric', month: 'long' })}</small></div>
    <div class="dash-tiles">${rich ? tile('blue', 'wallet', t('collected_today'), n(() => money(round(+(d.money?.cash_in || 0) + +(d.money?.cliq_in || 0)))), t('dash_cash_cliq'), 'goFinance()') : ''}
      ${tile('amber', 'clock', t('status_received'), n(() => count(o => o.status === 'received')), late ? `<span class="bad">${t('dash_late', { n: late })}</span>` : t('dash_now'), "goOrders('active')")}
      ${tile('green', 'check', t('status_ready'), n(() => count(o => o.status === 'ready')), t('dash_waiting'), "goOrders('ready')")}
      ${rich ? tile('rose', 'alert', t('win_debts'), n(() => money(debts())), t('dash_debts'), "goFinance('debts')")
        : tile('rose', 'alert', t('fin_late'), n(() => late), t('dash_past_due'), "goOrders('active')") + tile('blue', 'truck', t('dash_visits'), n(() => count(o => (o.tags || []).includes('delivery') && o.due_date === day())), t('due_today'), "goOrders('active', true)")}</div>
    ${requests.length ? `<button type="button" class="dash-req" onclick="goOrders('active')">📥 ${t('requests_title', { n: requests.length })}</button>` : ''}
    <div class="quick-acts"><button type="button" class="quick-act" onclick="goOrders('active');$('search').focus()">${icon('search')}${t('dash_search')}</button>${can('editPrices') ? `<button type="button" class="quick-act" onclick="view('prices')">${icon('tag')}${t('nav_prices')}</button>` : ''}${can('manageStaff') ? `<button type="button" class="quick-act" onclick="view('staff')">${icon('people')}${t('nav_staff')}</button>` : ''}</div>
    <div class="dash-head"><h2>${t('dash_recent')}</h2><button type="button" class="link" onclick="goOrders('active')">${t('dash_all')}</button></div>
    ${!d ? `<p class="hint">${t('loading')}</p>` : d.recent.map(o => { const rest = round(o.total - o.paid); return `<button type="button" class="recent" onclick="openOrder(${o.number})"><span class="sum"><b>#${o.number} ${whoIs(o)}</b><em class="tag state-${o.status}">${t('status_' + o.status)}</em></span>
      <span class="sum"><small>${esc(o.items.map(x => lineName(x) + (+x.qty === 1 ? '' : ' ×' + x.qty)).join(LANG === 'ar' ? '، ' : ', '))}</small><b>${rest > 0 ? t('dash_rest', { amount: money(rest) }) : t('dash_paid')}</b></span></button>`; }).join('') || `<p class="hint">${t('no_orders')}</p>`}`;
}
/* شكل التطبيق: كحلي أو فاتح. محفوظ على هذا الجهاز */
const isLight = () => document.documentElement.dataset.theme === 'light';
function toggleTheme() {
  const light = !isLight();
  if (light) document.documentElement.dataset.theme = 'light'; else delete document.documentElement.dataset.theme;
  document.querySelector('[name=theme-color]').content = light ? '#dff3fe' : '#070e1a';
  try { localStorage.setItem('theme', light ? 'light' : 'navy'); } catch (e) { /* لهذه الجلسة فقط */ }
  settings();
}
/* الدخل حسب القسم: حلقة مع الأسماء والمبالغ بجانبها. لون كل قسم ثابت */
const SECTION_COLORS = { 'ملابس': 1, 'سجاد': 2, 'كنب': 3, 'سيارات': 4, 'خياطة': 5, other: 6 };
function sectionsDonut() {
  const all = Object.keys(SECTION_COLORS).map(c => [c, +fin.revenue[c] || 0]).filter(([, v]) => v > 0), total = sum(all.map(([, v]) => v));
  if (all.length < 2) return '';
  const name = c => c === 'other' ? t('cat_other') : catName(c), gap = 1.6; let at = 0;
  const arcs = all.map(([c, v]) => { const size = v / total * 100, arc = `<circle cx="21" cy="21" r="15.9155" fill="none" stroke="var(--c${SECTION_COLORS[c]})" stroke-width="5" stroke-dasharray="${Math.max(.6, size - gap)} 100" stroke-dashoffset="${-at}"><title>${name(c)}: ${money(v)}</title></circle>`; at += size; return arc; }).join('');
  return `<div class="panel"><b>${t('donut_title')}</b><div class="donut"><svg viewBox="0 0 42 42" role="img" aria-label="${t('donut_title')}"><g transform="rotate(-90 21 21)">${arcs}</g></svg><ul>${all.map(([c, v]) => `<li><i style="background:var(--c${SECTION_COLORS[c]})"></i><span>${name(c)}</span><b>${money(v)}</b></li>`).join('')}</ul></div></div>`;
}

/* ===== إدارة المحلات: قائمة أزرار، وكل زر يفتح صفحته ===== */
let shopList = [], adminPage = null, adminShop = null, adminForm = null, adminFilter = 'all', adminSearch = '', income = null, news = [], appErrors = [];
let adminFrom = null;
const typedNotes = {}; // ملاحظة لم تُحفظ بعد
const ADMIN_TITLES = { shops: 'admin_shops', income: 'income_title', news: 'news_title', contact: 'contact_title', errors: 'errors_title' };
async function openAdmin(page = null, sid = null) {
  if (page === 'shop' && adminPage !== 'shop') adminFrom = adminPage === 'shops' ? 'shops' : null; // زر الرجوع يعيده إلى حيث كان
  adminPage = page; adminShop = sid; adminForm = null; say(''); scrollTo(0, 0);
  if (page !== 'shop') $('adminbody').textContent = t('loading');
  try {
    const jobs = { null: [loadShops, loadIncome], shops: [loadShops], income: [loadIncome], news: [loadNews], contact: [loadContact], errors: [loadErrors] }[page] || [];
    await Promise.all(jobs.map(job => job()));
  } catch (e) { $('adminbody').textContent = ''; return fail('fail_shops', e); }
  if (adminPage === page) drawAdmin();
}
const ask = async (fn, args) => { const { data, error } = await db.rpc(fn, args); if (error) throw error; return data; };
async function loadShops() { shopList = await ask('admin_list'); }
async function loadIncome() { income = await ask('admin_income'); }
async function loadNews() { news = await ask('admin_news'); }
async function loadErrors() { appErrors = await ask('admin_errors'); }
$('back').onclick = () => { if (adminPage === 'shop') openAdmin(adminFrom); else if (adminPage) openAdmin(); else { say(''); refresh(); } };
const daysLeft = x => x.active_until ? Math.round((Date.parse(x.active_until) - Date.parse(shopToday())) / 86400000) : null;
const shopKind = x => daysLeft(x) === null || daysLeft(x) < 0 ? 'ended' : x.plan === 'trial' ? 'trials' : 'paid';
function shopStatus(x) {
  const left = daysLeft(x);
  if (left === null) return t('shop_stopped');
  if (left < 0) return t('shop_expired', { date: dmy(x.active_until) });
  return (x.plan === 'trial' ? t('plan_trial') : t('admin_paid')) + ' · ' + (left > 3000 ? t('days_forever') : t('days_left_short', { days: left }));
}
function drawAdmin() {
  const x = shopList.find(s => s.shop_id === adminShop);
  $('admintitle').textContent = adminPage === 'shop' ? x.name : t(ADMIN_TITLES[adminPage] || 'admin_button');
  $('adminbody').innerHTML = { null: adminMenu, shops: adminShops, shop: () => adminShopPage(x), income: incomePage, news: newsPage, contact: contactPage, errors: errorsPage }[adminPage]();
  if (adminPage === 'shops') drawShopRows();
}
/* من يحتاج متابعة اليوم: سبب واحد لكل محل، الأهم أولاً. يختفي ثلاثة أيام بعد التواصل معه */
const daysSince = d => Math.round((Date.parse(shopToday()) - Date.parse(d)) / 86400000);
function followReason(x) {
  const left = daysLeft(x);
  if (x.mine || left === null || (x.contacted_on && daysSince(x.contacted_on) < 3)) return null;
  const quiet = x.last_order ? daysSince(x.last_order) : 0, age = daysSince(x.created);
  if (+x.errors) return ['error', {}];
  if (left < 0) return left >= -30 ? ['over', { date: dmy(x.active_until) }] : null;
  if (left <= 3) return ['soon', { date: dmy(x.active_until) }];
  if (!+x.order_count) return age < 1 ? ['new', {}] : ['empty', { date: dmy(x.created) }];
  return quiet >= 4 ? ['quiet', { date: dmy(x.last_order) }] : null;
}
function followList() {
  const order = ['error', 'over', 'soon', 'new', 'empty', 'quiet'], rows = shopList.map(x => [x, followReason(x)]).filter(([, why]) => why).sort((a, b) => order.indexOf(a[1][0]) - order.indexOf(b[1][0]));
  return `<div class="panel follow"><b>📌 ${t('follow_title')}${rows.length ? ` (${rows.length})` : ''}</b>${rows.map(([x, [why, vars]]) => {
    const text = inArabic(() => t({ over: 'admin_msg_over', soon: 'admin_msg_soon' }[why] || 'follow_msg_' + why, { name: x.owner_name, shop: x.name, date: dmy(x.active_until) }));
    return `<div class="follow-row"><button type="button" class="who" onclick="openAdmin('shop','${x.shop_id}')"><b>${esc(x.name)}</b><small>${t('follow_' + why, vars)}</small></button>${x.phone ? `<a class="quick" target="_blank" rel="noopener" aria-label="${t('whatsapp')}" href="${esc(wa(x.phone, text))}" onclick="setTimeout(()=>contacted('${x.shop_id}'),500)">💬</a>` : ''}<button type="button" class="alt" onclick="contacted('${x.shop_id}')">${t('follow_done')}</button></div>`;
  }).join('') || `<small>${t('follow_none')}</small>`}</div>`;
}
async function contacted(sid) {
  try { await ask('admin_contacted', { sid }); shopList.find(x => x.shop_id === sid).contacted_on = shopToday(); if (adminPage === null) drawAdmin(); }
  catch (e) { fail('fail_save_change', e); }
}
function saveShopNote(btn) {
  const x = shopList.find(s => s.shop_id === adminShop);
  adminAct(btn, async () => { await ask('admin_save_note', { sid: adminShop, new_note: $('shopnote').value }); delete typedNotes[x.shop_id]; return t('note_saved'); }, reloadShop);
}
function errorsPage() {
  return `<p class="hint">${t('errors_hint')}</p>` + (appErrors.map(e => `<div class="entry"><div class="sum"><b>${esc(e.shop)}</b><small>${new Date(e.last_at).toLocaleString('en-GB', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit', timeZone: REGION.timeZone })}</small></div>
      <code dir="ltr">${esc(e.message)}</code><small dir="ltr">${esc([e.place, 'v' + e.version, e.device].filter(Boolean).join(' · '))}</small>
      <div class="sum"><small>${t('errors_hits', { n: e.hits })}</small><button class="link" onclick="clearError(${e.id},this)">${t('errors_clear')}</button></div></div>`).join('') || `<p class="hint">${t('errors_none')}</p>`);
}
function clearError(id, btn) { adminAct(btn, async () => { await ask('admin_clear_error', { row_id: id }); return ''; }, () => openAdmin('errors')); }
function adminMenu() {
  const count = kind => shopList.filter(x => shopKind(x) === kind).length;
  return `<div class="counts">${['paid', 'trials', 'ended'].map(k => `<button type="button" class="${k}" onclick="adminFilter='${k}';openAdmin('shops')"><b>${count(k)}</b>${t('admin_' + k)}</button>`).join('')}</div>` + followList()
    + menuButton('🏪', t('admin_shops'), t('admin_shops_note', { count: shopList.length }), "adminFilter='all';openAdmin('shops')")
    + menuButton('💰', t('income_title'), t('income_month') + ': ' + money(+income.month), "openAdmin('income')")
    + menuButton('📣', t('news_title'), t('news_note'), "openAdmin('news')")
    + menuButton('📱', t('contact_title'), t('contact_note'), "openAdmin('contact')")
    + menuButton('🛠️', t('errors_title'), shopList.some(x => +x.errors) ? t('errors_count', { n: sum(shopList.map(x => +x.errors || 0)) }) : t('errors_none'), "openAdmin('errors')");
}
const adminShops = () => `<input type="search" id="shopsearch" placeholder="${t('admin_search')}" aria-label="${t('admin_search')}" value="${esc(adminSearch)}" oninput="adminSearch=this.value;drawShopRows()">
  <div class="tabs">${['all', 'paid', 'trials', 'ended'].map(k => `<button type="button" class="${k === adminFilter ? 'on' : ''}" onclick="adminFilter='${k}';drawAdmin()">${t('admin_' + k)}</button>`).join('')}</div><div id="shops"></div>`;
function drawShopRows() {
  const term = adminSearch.trim(), num = digits(term);
  const match = x => !term || new RegExp(loose(term), 'i').test(x.name + ' ' + x.owner_name + ' ' + (x.owner_email || '')) || (num.length > 2 && (x.phone + ' ' + x.owner_email).includes(phoneCore(num)));
  $('shops').innerHTML = shopList.filter(x => (adminFilter === 'all' || shopKind(x) === adminFilter) && match(x)).map(x => `<button type="button" class="menu shop" onclick="openAdmin('shop','${x.shop_id}')">
    <span>${esc(x.name)}<small>👤 ${esc(x.owner_name || t('no_name'))}</small></span><em class="${shopKind(x)}${shopKind(x) !== 'ended' && daysLeft(x) <= 5 ? ' soon' : ''}">${shopStatus(x)}</em></button>`).join('') || `<p class="hint">${t('no_shops')}</p>`;
}
function adminShopPage(x) {
  const left = daysLeft(x), note = left !== null && left < 0 ? 'admin_msg_over' : left !== null && left <= 5 ? 'admin_msg_soon' : 'admin_msg_hello';
  const form = adminForm, forever = left > 3000;
  return `<div class="panel"><div class="sum"><b>${t('subscription')}</b><em class="${shopKind(x)}">${shopStatus(x)}</em></div>
      ${x.active_until && !forever ? finRow(t('ends_on'), dmy(x.active_until)) : ''}
      ${forever ? '' : `<span>${t('extend_label')}</span><div class="tabs three">${[1, 3, 12].map(m => `<button type="button" class="${form?.months === m ? 'on' : ''}" onclick="adminForm={months:${m}};drawAdmin()">${t('period_' + m)}</button>`).join('')}</div>`}
      ${form?.months ? `<div class="fix-box"><label>${t('income_amount')}<input id="amount" type="number" min="0" step="0.5" value="${MONTH_PRICE * form.months}"></label><small>${t('income_hint')}</small>${x.invited_by && !x.gift_given ? `<small class="gift-note">${t('admin_gift', { shop: esc(x.invited_by) })}</small>` : ''}
        <button onclick="adminExtend(this)">${t('extend_confirm', { period: t('period_' + form.months) })}</button></div>` : ''}</div>
    <div class="panel">${finRow(t('owner_name'), esc(x.owner_name || t('no_name')))}${x.phone ? finRow(t('phone_label'), `<bdi dir="ltr">${esc(localPhone(x.phone))}</bdi>`) : ''}
      ${finRow(t('login_account'), `<bdi dir="ltr" class="long">${esc(loginName(x.owner_email))}</bdi>`)}${finRow(t('joined_on'), dmy(x.created))}${x.invited_by ? finRow(t('invited_by'), esc(x.invited_by) + (x.gift_given ? ' 🎁' : '')) : ''}${+x.invited_count ? finRow(t('invited_count'), String(x.invited_count)) : ''}${finRow(t('staff_count'), String(x.staff_count))}${finRow(t('orders_count'), String(x.order_count))}${x.last_order ? finRow(t('last_order'), dmy(x.last_order)) : ''}
      ${x.phone ? contactRow(x.phone, inArabic(() => t(note, { name: x.owner_name, shop: x.name, date: x.active_until ? dmy(x.active_until) : '' }))) : ''}${+x.errors ? `<button class="alt" onclick="openAdmin('errors')">🛠️ ${t('errors_count', { n: x.errors })}</button>` : ''}</div>
    <div class="panel form"><label>${t('shop_note')}<textarea id="shopnote" rows="3" maxlength="1000" placeholder="${t('shop_note_hint')}" oninput="typedNotes['${x.shop_id}']=this.value">${esc(typedNotes[x.shop_id] ?? x.note ?? '')}</textarea></label><button class="alt" onclick="saveShopNote(this)">${t('save')}</button></div>
    ${x.mine ? `<p class="hint">${t('my_shop')}</p>` : `<div class="panel">
      ${isPhoneLogin(x.owner_email) ? `<button class="alt" onclick="resetFor('${x.owner_id}',shopList.find(s=>s.shop_id===adminShop).name,'ownerpass',this)">${t('new_pass_button')}</button><p id="ownerpass" class="bubble" hidden></p>` : ''}
      ${x.active_until && left >= 0 ? `<button class="alt" onclick="adminStop()">${t('stop_shop')}</button>` : ''}
      ${form?.remove ? `<div class="cancel-box"><b>${t('delete_warning', { orders: x.order_count })}</b><label>${t('delete_type_name', { name: esc(x.name) })}<input id="delname" maxlength="60" autocomplete="off"></label>
        <div class="pay"><button class="danger" onclick="adminDelete(this)">${t('delete_forever')}</button><button class="alt" onclick="adminForm=null;drawAdmin()">${t('keep_order')}</button></div></div>`
        : `<button class="alt danger" onclick="adminForm={remove:true};drawAdmin()">${t('delete_shop')}</button>`}</div>`}`;
}
async function adminAct(btn, action, done) {
  say(''); btn.disabled = true; // حتى لا تُنفَّذ ضغطتان متتاليتان مرتين
  try { const text = await action(); await done(); say(text); }
  catch (e) { btn.disabled = false; fail('fail_save_change', e); }
}
const reloadShop = async () => { await loadShops(); adminForm = null; drawAdmin(); };
function adminExtend(btn) {
  const raw = $('amount').value, amount = round(+raw);
  if (raw === '' || !(amount >= 0)) return say(t('need_amount'));
  adminAct(btn, async () => t('extend_done', { date: dmy(await ask('admin_extend', { sid: adminShop, months: adminForm.months, new_plan: 'plus', amount })) }), reloadShop);
}
function adminStop() {
  const x = shopList.find(s => s.shop_id === adminShop);
  if (!confirm(t('confirm_stop', { shop: x.name, email: loginName(x.owner_email) }))) return;
  adminAct({}, async () => { await ask('admin_stop', { sid: adminShop }); return t('shop_was_stopped'); }, reloadShop);
}
function adminDelete(btn) {
  const x = shopList.find(s => s.shop_id === adminShop), name = $('delname').value.trim();
  if (name !== x.name.trim()) return say(t('err_name_mismatch'));
  adminAct(btn, async () => {
    const { error } = await accounts({ action: 'delete_shop', shop: adminShop, name });
    if (error) throw error;
    return t('shop_deleted', { shop: x.name });
  }, () => openAdmin('shops'));
}
function incomePage() {
  return `<div class="panel big"><span>${t('income_month')}</span><b>${money(+income.month)}</b><small>${t('income_total')}: ${money(+income.total)}</small></div>`
    + (income.rows.map(r => `<div class="entry${r.voided ? ' voided' : ''}"><div class="sum"><b>${esc(r.shop_name)}</b><b>${money(+r.amount)}</b></div>
      <div class="sum"><small>${dmy(r.day)} · ${t('period_' + r.months)}</small>${r.voided ? `<small class="bad">${t('income_voided')}</small>` : `<button class="link" onclick="voidIncome(${r.id},this)">${t('income_void')}</button>`}</div></div>`).join('') || `<p class="hint">${t('income_none')}</p>`);
}
function voidIncome(id, btn) {
  if (confirm(t('confirm_void_income'))) adminAct(btn, async () => { await ask('admin_void_income', { row_id: id }); return ''; }, () => openAdmin('income'));
}
function newsPage() {
  return `<div class="panel form"><small>${t('news_hint')}</small><label>${t('news_subject')}<input id="newstitle" maxlength="80"></label><label>${t('news_body')}<textarea id="newsbody" rows="4" maxlength="500"></textarea></label>
    <button onclick="sendNews(this)">${t('news_send')}</button></div>`
    + news.map(n => `<div class="entry"><div class="sum"><b>${esc(n.title)}</b><button class="link" onclick="deleteNews(${n.id},this)">${t('delete')}</button></div><span class="pre">${esc(n.body)}</span><small>${new Date(n.at).toLocaleDateString('en-GB')}</small></div>`).join('');
}
function sendNews(btn) {
  const title = $('newstitle').value.trim(), body = $('newsbody').value.trim();
  if (!title) return say(t('need_title'));
  if (confirm(t('confirm_news', { title }))) adminAct(btn, async () => { await ask('admin_send_news', { news_title: title, news_body: body }); return t('news_sent'); }, () => openAdmin('news'));
}
function deleteNews(id, btn) {
  if (confirm(t('confirm_news_delete'))) adminAct(btn, async () => { await ask('admin_delete_news', { row_id: id }); return ''; }, () => openAdmin('news'));
}
const contactPage = () => `<div class="panel form"><small>${t('contact_hint')}</small><label>${t('contact_whatsapp')}<input id="setwa" type="tel" dir="ltr" autocomplete="off" value="${esc(contact.whatsapp)}"></label>
  <label>${t('contact_cliq')}<input id="setcliq" dir="ltr" maxlength="40" autocomplete="off" value="${esc(contact.cliq)}"></label><button onclick="saveContact(this)">${t('save')}</button></div>`;
function saveContact(btn) {
  const phone = digits($('setwa').value), cliq = $('setcliq').value.trim();
  if (phone && !validPhone(phone)) return say(t('need_phone'));
  adminAct(btn, async () => { await ask('admin_set_contact', { new_whatsapp: phone ? intl(phone) : '', new_cliq: cliq }); return t('contact_saved'); }, () => openAdmin());
}

/* ===== زر Enter و"التالي" في كيبورد الهاتف: ينتقل للخانة التالية ولا يحفظ ===== */
const fields = () => [...document.querySelectorAll('section:not([hidden]) :is(input, select)')].filter(el => el.offsetParent && !el.disabled);
function nextOnEnter(event) {
  const el = event.target;
  if (event.key !== 'Enter' || event.isComposing || !el.matches('input, select')) return;
  event.preventDefault();
  if (el.id === 'pass') return $('login').click(); // الاستثناء: الدخول والتسجيل
  if (el.id === 'supass') return $('signup').click();
  if (el.id === 'search') { clearTimeout(timer); el.blur(); return load(); }
  const index = fields().indexOf(el);
  el.blur(); // قد يعيد رسم الأصناف بعد تغيير الكمية، لذلك نبحث عن الخانة من جديد
  const next = fields()[index + 1];
  if (next) { next.focus(); if (next.type === 'number') next.select(); }
}
document.addEventListener('keydown', nextOnEnter);
// يحدد شكل زر الإدخال في كيبورد الهاتف
document.addEventListener('focusin', ({ target: el }) => {
  if (el.matches('input')) el.enterKeyHint = el.id === 'pass' || el.id === 'supass' ? 'go' : el.id === 'search' ? 'search' : fields().at(-1) === el ? 'done' : 'next';
});

/* ===== التحديث: التطبيق المثبّت قد يبقى مفتوحاً أياماً على نسخة قديمة ===== */
let updateChecked = Date.now();
const reloadApp = () => location.replace(appUrl + '?r=' + Date.now());
// لا نعيد التحميل وحدنا إلا إذا لم يكن المستخدم في منتصف عمل
const idle = () => !$('auth').hidden ? [...document.querySelectorAll('#auth input')].every(el => !el.value)
  : !$('home').hidden && currentView === 'dash' ? true : !$('home').hidden && currentView === 'new' && !bill().items.length && !newPhotos.length && $('sent').hidden && !['cname', 'cphone', 'cplate', 'note', 'disc', 'paid', 'address'].some(id => $(id).value);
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
for (const name of Object.keys(VIEWS)) if ($('nav' + name)) $('nav' + name).onclick = () => view(name);
document.querySelectorAll('.adm').forEach(b => b.onclick = () => { show('admin'); openAdmin(); });
$('logout').onclick = () => { if (confirm(t('confirm_logout'))) run($('logout'), async () => { await dropPush(); const out = await db.auth.signOut(); if (!out.error) { clearPoints(); emptyForm(); hideReceipt(); } return out; }); };
document.querySelectorAll('.out').forEach(b => b.onclick = () => run(b, () => db.auth.signOut()));
translatePage();
drawAuth();
resetDue();
drawTags();
drawNewPhotos();
useCatalog(DEFAULTS);
// عند الخروج (حتى من تبويب آخر) نعيد تحميل الصفحة حتى لا تبقى بيانات الحساب السابق
db.auth.onAuthStateChange(event => {
  if (event === 'SIGNED_OUT') location.reload();
  if (event === 'PASSWORD_RECOVERY') { recovering = true; show('recover'); }
});
if (/^#signup(=|$)/.test(startHash)) {
  const code = startHash.match(/^#signup=([A-Z0-9]{6})$/i);
  if (code) { refCode.set(code[1].toUpperCase()); drawAuth(); }
  authView(true); history.replaceState(null, '', location.pathname); } // رابط صفحة التعريف
if (startHash.includes('error_code=')) say(t('link_expired'));
refresh();
