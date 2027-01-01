// "احكي الطلب": يحوّل كلام الموظف إلى طلب، على الجهاز نفسه وبلا أي خدمة مدفوعة.
// القاعدة: لا نخمّن. ما لم يُفهم يرجع في unknown، وما نقص يرجع في missing، والموظف يراجع ثم يحفظ.
const readOrder = (() => {
  const norm = s => String(s).replace(/[\u064B-\u0652\u0640]/g, '').replace(/[أإآ]/g, 'ا').replace(/ى/g, 'ي').replace(/ة/g, 'ه').replace(/ؤ/g, 'و').replace(/ئ/g, 'ي').replace(/ء/g, '')
    .replace(/[٠-٩]/g, c => c.charCodeAt(0) - 1632).replace(/٫/g, '.').toLowerCase();
  const WORDS = { 1: 'واحد واحده وحده', 2: 'اثنين اثنان اتنين ثنين تنين ثنتين تنتين اثنتين', 3: 'ثلاثه ثلاث تلاته تلات تلت ثلث', 4: 'اربعه اربع', 5: 'خمسه خمس', 6: 'سته ست', 7: 'سبعه سبع', 8: 'ثمانيه ثماني ثمان تمانيه تمنيه تمن تمان', 9: 'تسعه تسع', 10: 'عشره عشر' };
  const NUM = Object.fromEntries(Object.entries(WORDS).flatMap(([n, w]) => w.split(' ').map(x => [x, +n])));
  const DAYS = { 'احد': 0, 'اثنين': 1, 'اتنين': 1, 'تنين': 1, 'ثلاثا': 2, 'تلاتا': 2, 'اربعا': 3, 'خميس': 4, 'جمعه': 5, 'سبت': 6 };
  const PLURAL = { 'قمصان': 'قميص', 'بناطيل': 'بنطلون', 'بناطلين': 'بنطلون', 'بنطال': 'بنطلون', 'مقاعد': 'مقعد', 'فساتين': 'فستان', 'جاكيتات': 'جاكيت', 'عبي': 'عبايه', 'عباه': 'عبايه', 'عبايات': 'عبايه', 'بطاطين': 'بطانيه', 'حرامات': 'بطانيه', 'معاطف': 'معطف', 'تيشيرتات': 'تيشيرت' };
  const CARPET = /^(سجاد|سجاده|سجادات|سجاجيد|موكيت|موكيتات|زوليه|زوالي|بساط|بسط|حصيره)$/, CARPET2 = /^(سجادتين|موكيتين|زوليتين|بساطين|حصيرتين)$/;
  const FILL = new Set('سجل سجلي سجللي اكتب اكتبلي عندك عندي عنده عندها عندهم معه معها معاه بده بدها بدو بدهم جاب جابت جابلي جايب طلب طلبيه جديد زبون زبونه باسم اسمه اسمها اسم رقم رقمه رقمها تلفون تلفونه تلفونها هاتف هاتفه موبايل موبايله تسليم موعد استلام يستلم تستلم يستلمهم تستلمهم ياخذهم تاخذهم ياهم اياهم ياها اياها بدنا جاهز جاهزه جاهزين يوم ايام في فيها فيه فيهم من مع الي ان و يا لو سمحت مقاس مقاسها مقاسه قياس قياسها طول طولها عرض عرضها متر امتار كبيره صغيره وسط كل عدد قطعه قطع حبه حبات غسيل يعني بس كمان وكمان ثاني ثانيه تاني تانيه او هاي هاد هذا هذه هذول تبع هم هي هو'.split(' '));
  const SPLIT = new Set('سجل اكتب عندك عندي عنده عندها معه معها معاه بده بدها بدو جاب جابت جايب رقمه رقمها رقم تلفونه تلفونها تلفون هاتفه هاتف موبايله تسليم موعد يوم سجاد كنب سياره مستعجل توصيل بعد'.split(' '));
  const bare = w => w.length > 3 && /^و/.test(w) && w !== 'واحد' && w !== 'واحده' && w !== 'وحده' && w !== 'وسط' ? w.slice(1) : w;
  const noAl = w => w.replace(/^لل(?=..)/, '').replace(/^ال(?=..)/, '');
  const plain = w => noAl(bare(w));
  const number = w => /^\d+(\.\d+)?$/.test(w) ? +w : NUM[w] ?? NUM[plain(w)] ?? null;
  const stem = w => { const x = plain(w); return PLURAL[x] || x; };
  // كم قطعة تعني الكلمة مقارنة باسم الصنف: قميص 1، قميصين 2، قمصان (يسبقها العدد)
  function same(word, name) {
    const x = plain(word), base = name.replace(/ه$/, '');
    if (x === name || PLURAL[x] === name) return 1;
    if (x === name + 'ين' || x === base + 'تين') return 2;
    return x === name + 'ات' || x === base + 'ات' ? 1 : 0;
  }
  return function (text, items = [], today = new Date()) {
    const out = { name: '', phone: '', due: null, carpets: [], items: [], tags: [], note: '', missing: [], unknown: [] };
    let s = norm(String(text).replace(/(^|\s)على(?=\s)/g, '$1 ')).replace(/(?<!\d)(?:(?:\+|00)?962|0)?[ -]?7[ -]?[789](?:[ -]?\d){7}(?!\d)/, p => { out.phone = '0' + p.replace(/\D/g, '').slice(-9); return ' , '; });
    s = s.replace(/(\d)\s*[×x*\/]\s*(?=\d)/g, '$1 في ').replace(/(^|\s)(و?)ب\s*(?=\d)/g, '$1$2 في ').replace(/(\d)([\u0621-\u064A])/g, '$1 $2').replace(/([\u0621-\u064A])(\d)/g, '$1 $2').replace(/(\d),(\d)/g, '$1.$2').replace(/[،؛,;\n]|\.(?!\d)/g, ' , ').replace(/[^\u0621-\u064Aa-z0-9., ]/g, ' ');
    // الكلمات الأصلية للاسم والملاحظة كما كُتبت
    const raw = Object.fromEntries(String(text).split(/[\s،,.؛]+/).filter(Boolean).map(w => [norm(w), w]));
    const w = s.split(/\s+/).filter(Boolean), used = w.map(x => x === ','), at = [];
    const take = (i, n = 1) => { for (let k = 0; k < n; k++) used[i + k] = true; };
    // رقم قياس يبدأ من الموضع i: "ثلاثة"، "3 متر ونص"، "مترين"
    function measure(i) {
      let x = bare(w[i] || ''), v = x === 'متر' ? 1 : x === 'مترين' ? 2 : number(x), n = 1;
      if (v === null) return null;
      if (/^(متر|امتار)$/.test(w[i + n] || '') && x !== 'متر') n++;
      if (/^ونصف?$/.test(w[i + n] || '')) { v += 0.5; n++; } else if (w[i + n] === 'و' && /^نصف?$/.test(w[i + n + 1] || '')) { v += 0.5; n += 2; }
      else if (w[i + n] === 'وربع') { v += 0.25; n++; } else if (w[i + n] === 'الا' && w[i + n + 1] === 'ربع') { v -= 0.25; n += 2; }
      if (/^(متر|امتار)$/.test(w[i + n] || '') && x !== 'متر' && x !== 'مترين') n++;
      return { v, n };
    }
    function size(i) {
      const a = measure(i); if (!a) return null;
      let j = i + a.n, b = null;
      if (w[j] === 'في' || w[j] === 'ب' || w[j] === 'ضرب') b = measure(++j);
      else if (/^ب./.test(w[j] || '')) { const keep = w[j]; w[j] = keep.slice(1); b = measure(j); w[j] = keep; }
      if (!b || /^(دينار|دنانير|ليره|ليرات|نيره|نيرات|قرش|قروش)/.test(w[j + b.n] || '')) return null;
      const cm = a.v >= 50 && b.v >= 50 ? 100 : 1;
      return { l: a.v / cm, w: b.v / cm, n: j + b.n - i };
    }
    // 1) القياسات أولاً، ثم الأيام، ثم الأصناف
    for (let i = 0; i < w.length; i++) { const z = size(i); if (z) { at[i] = { size: z }; take(i, z.n); i += z.n - 1; } }
    for (let i = 0; i < w.length; i++) {
      if (used[i]) continue;
      const x = w[i], d = plain(x).replace(/^ل(?=يوم$)/, '');
      if (x === 'بعد' || x === 'وبعد') {
        const nx = w[i + 1] || '', n = /^(بكرا|بكره)$/.test(nx) ? 2 : nx === 'يومين' ? 2 : nx === 'اسبوع' ? 7 : nx === 'اسبوعين' ? 14 : /^(ايام|يوم)$/.test(w[i + 2] || '') ? number(nx) : null;
        if (n !== null) { out.due = n; take(i, /^(ايام|يوم)$/.test(w[i + 2] || '') && number(nx) !== null ? 3 : 2); }
      } else if (/^(اليوم|الليله)$/.test(bare(x))) { out.due = 0; take(i); }
      else if (/^ل?(بكرا|بكره|غدا)$/.test(bare(x))) { out.due = 1; take(i); }
      else if (d in DAYS && (/^(و?ال|لل)/.test(x) || /^(ل?يوم)$/.test(plain(w[i - 1] || ''))) && !at[i + 1]?.size) { out.due = (DAYS[d] - today.getDay() + 7) % 7 || 7; take(i); }
    }
    for (let i = 0; i < w.length; i++) {
      if (used[i]) continue;
      const x = plain(w[i]);
      if (/^(مستعجل|مستعجله|مستعجلين|ضروري)$/.test(x)) { out.tags.push('urgent'); take(i); }
      else if (/^(توصيل|نوصلهم|نوصلها|وصلوها|وصلوهم|توصلوها)$/.test(x)) { out.tags.push('delivery'); take(i); }
      else if (/^(بقعه|بقع|لطخه)$/.test(x)) {
        out.tags.push('stain'); const more = w[i + 1] && !used[i + 1] && !FILL.has(plain(w[i + 1])) && number(w[i + 1]) === null && !/^و/.test(w[i + 1]) ? 1 : 0;
        out.note = [w[i], ...(more ? [w[i + 1]] : [])].map(k => raw[k] || k).join(' ').replace(/^و(?=بقع)/, ''); take(i, 1 + more);
      } else if (CARPET.test(x) || CARPET2.test(x)) { at[i] = { carpet: CARPET2.test(x) ? 2 : 0, one: /^(سجاده|موكيت|زوليه|بساط|حصيره)$/.test(x) }; take(i); }
    }
    // أصناف المحل: كل كلمات الاسم المميزة يجب أن تُقال، والأطول يفوز
    const names = items.map((name, id) => ({ id, parts: norm(name).split(/\s+/).map(p => number(p) ?? stem(p)).filter(p => p !== 'غسيل' && p !== 'كنب' || norm(name).split(/\s+/).length === 1) })).sort((a, b) => b.parts.length - a.parts.length);
    for (let i = 0; i < w.length; i++) {
      if (used[i]) continue;
      for (const { id, parts } of names) {
        const first = typeof parts[0] === 'string' && same(w[i], parts[0]); if (!first) continue;
        let j = i + 1, ok = true;
        for (const p of parts.slice(1)) { if (!used[j] && w[j] && (typeof p === 'number' ? number(w[j]) === p : same(w[j], p))) j++; else { ok = false; break; } }
        if (!ok) continue;
        if (plain(w[j] || '') === 'كنب' && !used[j]) j++;
        const before = i && !used[i - 1] ? number(w[i - 1]) : null;
        out.items.push({ id, qty: first === 2 ? 2 : before || 1 }); if (before) take(i - 1); take(i, j - i); at[i] = { other: true }; break;
      }
    }
    // 2) السجاد: كل مجموعة فيها عدد وقياسات
    const groups = []; let g = null;
    for (let i = 0; i < w.length; i++) {
      const a = at[i]; if (!a) continue;
      if (a.other) { g = null; continue; }
      if ('carpet' in a) {
        const before = i && !used[i - 1] ? number(w[i - 1]) : null; if (before) take(i - 1);
        const count = before || a.carpet || (a.one ? 1 : 0);
        // "3 بـ4 سجادتين": القياس قبل الكلمة
        if (g && !g.named) { g.named = true; g.count = count; } else groups.push(g = { named: true, count, sizes: [] });
      } else {
        if (!g) groups.push(g = { named: false, count: 0, sizes: [] });
        const before = i && !used[i - 1] ? number(w[i - 1]) : null; if (before) take(i - 1);
        const k = i + a.size.n, after = w[k] === 'عدد' ? number(w[k + 1] || '') : null; if (after) take(k, 2);
        g.sizes.push({ l: a.size.l, w: a.size.w, qty: before || after || 0 });
      }
    }
    for (const { count, sizes } of groups) {
      if (!sizes.length) { out.missing.push('size'); continue; }
      const open = sizes.filter(z => !z.qty), said = sizes.reduce((n, z) => n + z.qty, 0);
      if (open.length === 1) open[0].qty = Math.max(1, count - said); else open.forEach(z => z.qty = 1);
      if (count > 1 && sizes.reduce((n, z) => n + z.qty, 0) !== count) out.missing.push('count');
      for (const z of sizes) z.l > 0.2 && z.w > 0.2 && z.l <= 30 && z.w <= 30 ? out.carpets.push(z) : out.missing.push('size');
    }
    // 3) الاسم: "أبو/أم ..."، أو بعد "باسم"، أو أول الكلام
    const stop = i => i >= w.length || used[i] || SPLIT.has(plain(w[i])) || SPLIT.has(w[i]) || number(w[i]) !== null;
    const grab = (i, max) => { let n = 0; while (n < max && !stop(i + n)) n++; return n; };
    let k = w.findIndex((x, i) => !used[i] && /^[لو]?(ابو|ابوي|ام|الحج|حج|الحجه|استاذ|دكتور)$/.test(x) && !stop(i + 1)), n = 0;
    if (k >= 0) n = 1 + grab(k + 1, /حج|استاذ|دكتور/.test(w[k]) && /^(ابو|ام)$/.test(w[k + 1]) ? 3 : 2);
    else {
      k = (w.findIndex(x => /^(باسم|اسمه|اسمها|اسم)$/.test(x)) + 1) || (w.findIndex(x => /^(زبون|الزبون|الزبونه)$/.test(x)) + 1);
      if (k) n = grab(k, 3); else { while (k < w.length && !used[k] && FILL.has(plain(w[k]))) k++; n = grab(k, 3); while (n && FILL.has(plain(w[k + n - 1]))) n--; }
    }
    if (n) { out.name = w.slice(k, k + n).map(x => raw[x] || x).join(' ').replace(/^[لو](?=[أا](بو|م) )/, ''); take(k, n); }
    out.unknown = w.filter((x, i) => !used[i] && !FILL.has(plain(x)) && !FILL.has(x)).map(x => raw[x] || x);
    out.tags = [...new Set(out.tags)]; out.missing = [...new Set(out.missing)];
    return out;
  };
})();
