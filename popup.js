'use strict';

/*
 * 纪念币预约 · 信息快填 —— 弹出面板逻辑
 * 只负责把保存的个人信息填入预约表单的输入框，不提交、不碰验证码。
 * 字段顺序参考农行预约页：姓名 → 证件类型(默认身份证) → 证件号码 → 手机号码。
 */

// 文本输入字段（与 content.js 的 FIELD_DEFS 一致）
var FIELDS = [
  { key: 'name',     label: '姓名',     ph: '请输入身份证上的姓名' },
  { key: 'idCard',   label: '身份证号', ph: '18 位身份证号码' },
  { key: 'phone',    label: '手机号',   ph: '接收预约通知的手机号' },
  { key: 'quantity', label: '预约数量', ph: '选填 · 如 10（不超过官方限额）' }
];

var store = { profile: {}, bindings: {} };

document.addEventListener('DOMContentLoaded', init);

function $(s) { return document.querySelector(s); }

async function init() {
  var data = await chrome.storage.local.get(['profile', 'bindings']);
  store.profile = data.profile || {};
  store.bindings = data.bindings || {};
  renderFields();
  renderBindList();
  bindEvents();
  checkSite();
}

function escapeAttr(s) {
  return String(s == null ? '' : s)
    .replace(/&/g, '&amp;').replace(/"/g, '&quot;')
    .replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

function escapeHtml(s) {
  return String(s == null ? '' : s)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

function renderFields() {
  $('#fields').innerHTML = FIELDS.map(function (f) {
    var v = store.profile[f.key] || '';
    return '<div class="field">' +
      '<label for="f-' + f.key + '">' + f.label + '</label>' +
      '<input id="f-' + f.key + '" type="text" value="' + escapeAttr(v) +
      '" placeholder="' + f.ph + '" autocomplete="off" spellcheck="false">' +
      '</div>';
  }).join('');
}

function readForm() {
  var p = {};
  FIELDS.forEach(function (f) {
    p[f.key] = $('#f-' + f.key).value.trim();
  });
  return p;
}

async function save(silent) {
  var p = readForm();
  await chrome.storage.local.set({ profile: p });
  store.profile = p;
  if (!silent) setStatus('信息已保存到本机浏览器，下次打开自动带出', 'ok');
  return p;
}

function setStatus(msg, kind) {
  var el = $('#status');
  el.textContent = msg || '';
  el.className = 'status' + (kind ? ' ' + kind : '');
}

async function getTab() {
  var tabs = await chrome.tabs.query({ active: true, currentWindow: true });
  return tabs && tabs[0];
}

function isAbchina(url) {
  return /abchina\.com\.cn/i.test(url || '');
}

async function checkSite() {
  var tab = await getTab();
  var el = $('#siteState');
  if (!tab || !isAbchina(tab.url)) {
    el.textContent = '未在农行页面';
    el.className = 'site-state off';
    return false;
  }
  try {
    var res = await chrome.tabs.sendMessage(tab.id, { type: 'ping' });
    if (res && res.ok) {
      el.textContent = '页面已就绪';
      el.className = 'site-state on';
      return true;
    }
  } catch (e) {}
  el.textContent = '请刷新预约页';
  el.className = 'site-state off';
  return false;
}

function bindEvents() {
  $('#saveBtn').addEventListener('click', function () { save(false); });
  $('#fillBtn').addEventListener('click', onFill);
  $('#probeBtn').addEventListener('click', onProbe);
  bindListButtons();
}

/*
 * 应急填充：农行页面输入框常没有文字标签，关键词识别会失败。
 * 此时按页面信息输入框的 DOM 顺序，依次填入 姓名 / 证件号 / 手机号。
 * 证件类型是下拉框（select），不在此列；图形/短信验证码会被排除。
 * 通过 executeScript 注入执行，改代码后无需刷新页面，不丢当前进度。
 */
function emergencyFillFunc(args) {
  function vis(el) {
    var s = getComputedStyle(el);
    if (s.display === 'none' || s.visibility === 'hidden' || el.disabled || el.readOnly) return false;
    var r = el.getBoundingClientRect();
    return r.width > 0 && r.height > 0;
  }
  function setVal(el, v) {
    var proto = el.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
    var setter = Object.getOwnPropertyDescriptor(proto, 'value');
    if (setter && setter.set) setter.set.call(el, String(v == null ? '' : v));
    else el.value = v;
    try { el.dispatchEvent(new Event('input', { bubbles: true })); } catch (e) {}
    try { el.dispatchEvent(new Event('change', { bubbles: true })); } catch (e) {}
    try { el.dispatchEvent(new Event('blur', { bubbles: true })); } catch (e) {}
  }
  // 验证码框有明显特征：短长度 / password / 文字提示
  function looksBlocked(inp, text) {
    if (inp.type === 'password') return true;
    var ml = parseInt(inp.getAttribute('maxlength'), 10);
    if (ml && ml <= 6) return true;
    var blockers = ['验证码', '校验码', '短信', '动态码', 'captcha', 'verifycode', 'smscode', '预约数量', '兑换数量', '兑换日期', '选择兑换'];
    return blockers.some(function (w) { return text.indexOf(w) !== -1; });
  }
  var boxes = [];
  var containers = document.querySelectorAll('[class*="information-input"], [class*="informationInput"], [class*="info-input"]');
  Array.prototype.forEach.call(containers, function (c) {
    var inp = c.querySelector('input, textarea');
    if (inp && vis(inp)) {
      var t = (c.textContent || '').toLowerCase();
      boxes.push({ el: inp, text: t, blocked: looksBlocked(inp, t) });
    }
  });
  if (!boxes.length) {
    var all = document.querySelectorAll('input, textarea');
    Array.prototype.forEach.call(all, function (inp) {
      if (!vis(inp)) return;
      if (inp.type && !/^(text|tel|number|)$/.test(inp.type)) return;
      var c = inp.closest('div') || inp.parentElement;
      var t = c ? (c.textContent || '').toLowerCase() : '';
      boxes.push({ el: inp, text: t, blocked: looksBlocked(inp, t) });
    });
  }
  boxes = boxes.filter(function (b) { return !b.blocked; });
  var values = [args.name, args.idCard, args.phone];
  var labels = ['姓名', '身份证号', '手机号'];
  var keys = ['name', 'idCard', 'phone'];
  var results = [];
  for (var i = 0; i < values.length; i++) {
    if (boxes[i] && values[i]) {
      setVal(boxes[i].el, values[i]);
      var hint = (boxes[i].text || '').replace(/\d+\/\d+/g, '').trim().slice(0, 12) || '无标签';
      results.push({ field: keys[i], label: labels[i], ok: true, msg: '第' + (i + 1) + '个框[' + hint + ']' });
    } else {
      results.push({ field: keys[i], label: labels[i], ok: false, msg: '无对应输入框' });
    }
  }
  return { results: results, boxCount: boxes.length };
}

async function onFill() {
  var p = await save(true); // 填充前先落盘
  var required = ['name', 'idCard', 'phone'];
  var missing = required.filter(function (k) { return !p[k]; });
  if (missing.length) {
    setStatus('请先填写必填项：' + missing.map(function (k) {
      var f = FIELDS.filter(function (x) { return x.key === k; })[0];
      return f ? f.label : k;
    }).join('、'), 'err');
    return;
  }
  var tab = await getTab();
  if (!tab || !isAbchina(tab.url)) {
    setStatus('请先打开农行纪念币预约页面（coin.abchina.com.cn）', 'err');
    return;
  }
  setStatus('正在填充…');
  try {
    var res = await chrome.tabs.sendMessage(tab.id, { type: 'fill', data: p });
    var results = (res && res.results) || [];

    // 兜底：姓名/证件/手机号若有没填上的，按页面输入框顺序自动补填
    var textKeys = ['name', 'idCard', 'phone'];
    var textFailed = results.filter(function (r) {
      return textKeys.indexOf(r.field) !== -1 && !r.ok;
    });
    if (textFailed.length) {
      setStatus('关键词未命中，正在按页面顺序补填…');
      try {
        var injected = await chrome.scripting.executeScript({
          target: { tabId: tab.id },
          func: emergencyFillFunc,
          args: [{ name: p.name, idCard: p.idCard, phone: p.phone }]
        });
        var er = injected && injected[0] && injected[0].result;
        if (er && er.results) {
          var byField = {};
          er.results.forEach(function (r) { byField[r.field] = r; });
          results = results.map(function (r) {
            return byField[r.field] && !r.ok ? byField[r.field] : r;
          });
          textKeys.forEach(function (k) {
            if (!results.some(function (r) { return r.field === k; }) && byField[k]) results.push(byField[k]);
          });
        }
      } catch (e) {}
    }

    renderResults(results);
    var ok = results.filter(function (r) { return r.ok; }).length;
    var total = results.length;
    if (ok === total) setStatus('已填充全部 ' + total + ' 个字段，请核对后手动提交', 'ok');
    else setStatus('已填充 ' + ok + '/' + total + '，请核对结果；按序号填的可对照页面确认', 'err');
  } catch (e) {
    setStatus('填充失败：' + e.message + '（先刷新页面重试）', 'err');
  }
}

function renderResults(results) {
  if (!results) return;
  $('#results').innerHTML = results.map(function (r) {
    return '<div class="res ' + (r.ok ? 'ok' : 'bad') + '">' +
      '<span>' + r.label + '</span><span>' + r.msg + '</span></div>';
  }).join('');
}

function renderBindList() {
  $('#bindList').innerHTML = FIELDS.map(function (f) {
    var bound = store.bindings[f.key];
    return '<div class="bind-row">' +
      '<span>' + f.label + '</span>' +
      '<span class="bind-state ' + (bound ? 'yes' : '') + '">' + (bound ? '已绑定' : '自动识别') + '</span>' +
      '<button class="btn btn-mini" data-bind="' + f.key + '">绑定</button>' +
      (bound ? '<button class="btn btn-mini danger" data-unbind="' + f.key + '">清除</button>' : '') +
      '</div>';
  }).join('');
  bindListButtons();
}

function bindListButtons() {
  Array.prototype.forEach.call(document.querySelectorAll('[data-bind]'), function (btn) {
    btn.addEventListener('click', async function () {
      var key = btn.getAttribute('data-bind');
      var f = FIELDS.filter(function (x) { return x.key === key; })[0];
      var tab = await getTab();
      if (!tab || !isAbchina(tab.url)) {
        setStatus('请先打开农行预约页面再绑定', 'err');
        return;
      }
      try {
        await chrome.tabs.sendMessage(tab.id, { type: 'startBind', field: key, label: f.label });
        window.close(); // 关闭弹窗，方便点击页面元素
      } catch (e) {
        setStatus('绑定失败：' + e.message, 'err');
      }
    });
  });
  Array.prototype.forEach.call(document.querySelectorAll('[data-unbind]'), function (btn) {
    btn.addEventListener('click', async function () {
      var key = btn.getAttribute('data-unbind');
      delete store.bindings[key];
      await chrome.storage.local.set({ bindings: store.bindings });
      renderBindList();
    });
  });
}

// 注入到页面执行的探测函数：读取每个输入框的上下文文字，帮助用户认出字段
// 必须自包含（executeScript 会序列化函数体注入，不能引用外部变量）
function probeRichFunc() {
  function vis(el) {
    var s = getComputedStyle(el);
    if (s.display === 'none' || s.visibility === 'hidden' || el.disabled || el.readOnly) return false;
    var r = el.getBoundingClientRect();
    return r.width > 0 && r.height > 0;
  }
  function cssEsc(s) {
    return (window.CSS && CSS.escape) ? CSS.escape(s) : String(s).replace(/([^a-zA-Z0-9_-])/g, '\\$1');
  }
  function selector(el) {
    if (el.id) return '#' + cssEsc(el.id);
    var parts = [], cur = el, depth = 0;
    while (cur && cur !== document.body && depth < 5) {
      var part = cur.tagName.toLowerCase();
      if (cur.id) { part += '#' + cssEsc(cur.id); parts.unshift(part); break; }
      if (cur.className && typeof cur.className === 'string') {
        var cls = cur.className.trim().split(/\s+/).filter(function (c) { return c && !/^(is-|el-)/.test(c); }).slice(0, 2);
        if (cls.length) part += '.' + cls.map(cssEsc).join('.');
      }
      var p = cur.parentElement;
      if (p) {
        var sibs = Array.prototype.filter.call(p.children, function (c) { return c.tagName === cur.tagName; });
        if (sibs.length > 1) part += ':nth-of-type(' + (sibs.indexOf(cur) + 1) + ')';
      }
      parts.unshift(part);
      cur = p;
      depth++;
    }
    return parts.join(' > ') || el.tagName.toLowerCase();
  }
  function ctx(el) {
    var texts = [], cur = el;
    for (var i = 0; i < 4 && cur; i++) {
      cur = cur.parentElement;
      if (!cur) break;
      var t = (cur.textContent || '').replace(/\s+/g, ' ').trim();
      if (t) texts.push(t);
      if (/information-input|form-item|cell|item/.test(cur.className || '')) break;
    }
    var cands = texts.filter(function (t) {
      return t.length > 0 && t.length <= 40 && /[\u4e00-\u9fa5]/.test(t);
    });
    cands.sort(function (a, b) { return a.length - b.length; });
    return cands[0] || texts[0] || '';
  }
  var list = document.querySelectorAll('input, textarea, select');
  return Array.prototype.filter.call(list, vis).map(function (el) {
    return {
      tag: el.tagName.toLowerCase(),
      type: el.getAttribute('type') || '',
      ph: el.getAttribute('placeholder') || '',
      label: ctx(el).slice(0, 60),
      selector: selector(el),
      val: (el.value || '').slice(0, 4)
    };
  });
}

async function onProbe() {
  var tab = await getTab();
  if (!tab || !isAbchina(tab.url)) {
    $('#probeList').textContent = '请先打开农行预约页面';
    return;
  }
  var list = [];
  try {
    var injected = await chrome.scripting.executeScript({ target: { tabId: tab.id }, func: probeRichFunc });
    if (injected && injected[0] && injected[0].result) list = injected[0].result;
  } catch (e) {}
  if (!list.length) {
    try {
      var res = await chrome.tabs.sendMessage(tab.id, { type: 'probe' });
      if (res && res.fields) {
        list = res.fields.map(function (f) {
          return { tag: f.tag, type: f.type, label: f.label, selector: f.selector, ph: '', val: '' };
        });
      }
    } catch (e) {}
  }
  if (!list.length) {
    $('#probeList').textContent = '探测失败：页面脚本未响应，请关闭面板后重新打开再试';
    return;
  }
  var quickTargets = [
    { key: 'name',     label: '姓名' },
    { key: 'idCard',   label: '证件' },
    { key: 'phone',    label: '手机' },
    { key: 'quantity', label: '数量' }
  ];
  $('#probeList').innerHTML =
    '<div class="probe-hint">看下方文字认出框，点按钮即绑定（无需刷新页面）：</div>' +
    list.map(function (f, i) {
      var sel = escapeAttr(f.selector);
      var btns = quickTargets.map(function (t) {
        return '<button class="btn btn-mini" data-qbind="' + t.key + '" data-sel="' + sel + '">' + t.label + '</button>';
      }).join('');
      var desc = escapeHtml(f.label || f.ph || '（无标签）');
      var valTag = f.val ? ' <span class="probe-val">当前:' + escapeHtml(f.val) + '…</span>' : '';
      return '<div class="probe probe-row">' +
        '<div class="probe-info"><span class="probe-idx">' + (i + 1) + '</span> ' +
        '<b>' + f.tag + (f.type ? '[' + f.type + ']' : '') + '</b> ' + desc + valTag +
        ' <code>' + escapeHtml(f.selector) + '</code></div>' +
        '<div class="probe-btns">' + btns + '</div>' +
        '</div>';
    }).join('');
  bindQuickBindButtons();
}

// 探测结果里的快捷绑定：把某个输入框直接绑定到字段，运行时生效，无需刷新页面
function bindQuickBindButtons() {
  Array.prototype.forEach.call(document.querySelectorAll('[data-qbind]'), function (btn) {
    btn.addEventListener('click', async function () {
      var field = btn.getAttribute('data-qbind');
      var selector = btn.getAttribute('data-sel');
      if (!field || !selector) return;
      store.bindings[field] = selector;
      await chrome.storage.local.set({ bindings: store.bindings });
      renderBindList();
      setStatus('已把该输入框绑定到「' + field + '」，点顶部「一键填充」即可', 'ok');
    });
  });
}
