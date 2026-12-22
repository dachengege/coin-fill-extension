/*
 * 纪念币预约 · 信息快填 —— 页面内容脚本
 * 把已保存的个人信息填入预约表单的输入框。
 * 只填表，不自动提交、不触碰验证码。
 */
(function () {
  'use strict';

  if (window.__coinFillInjected) return;
  window.__coinFillInjected = true;

  // 文本输入字段：label 用于展示，keywords 用于匹配页面上的输入框
  var FIELD_DEFS = {
    name:     { label: '姓名',     keywords: ['姓名', '客户姓名', '真实姓名', '客户名称', 'realname', 'custname', 'username', 'name'] },
    idCard:   { label: '身份证号', keywords: ['身份证号', '身份证号码', '身份证', '证件号码', '证件号', '证件编号', 'idcard', 'idcardno', 'certno', 'idno', 'identity'] },
    phone:    { label: '手机号',   keywords: ['手机号码', '手机号', '联系电话', '移动电话', '预留手机', 'mobile', 'telephone', 'phone', 'tel'] },
    quantity: { label: '预约数量', keywords: ['预约数量', '兑换数量', '预约枚数', '数量', 'quantity', 'amount', 'count'] }
  };

  // 命中这些词的元素一律跳过，避免误填验证码 / 密码
  var BLOCK_WORDS = ['验证码', '校验码', '短信码', '动态码', '图形验证', '密码', 'captcha', 'verifycode', 'vcode', 'smscode', 'password', 'passwd'];

  var bindingState = null; // { field, label }
  var banner = null;

  function log() { /* 静默，避免干扰页面 */ }

  /* ---------- 工具函数 ---------- */

  function visible(el) {
    var s = getComputedStyle(el);
    if (s.display === 'none' || s.visibility === 'hidden' || el.disabled || el.readOnly) return false;
    var r = el.getBoundingClientRect();
    return r.width > 0 && r.height > 0;
  }

  function allFields() {
    var list = document.querySelectorAll('input, textarea, select');
    return Array.prototype.filter.call(list, visible);
  }

  function attrText(el) {
    var parts = [];
    ['aria-label', 'placeholder', 'name', 'id', 'title', 'alt'].forEach(function (a) {
      var v = el.getAttribute(a);
      if (v) parts.push(v);
    });
    // 关联的 <label for="...">
    if (el.id && el.labels && el.labels.length) {
      Array.prototype.forEach.call(el.labels, function (l) { parts.push(l.textContent || ''); });
    }
    // 父级 / 兄弟节点的文本（常见于 div + span 结构）
    var p = el.parentElement;
    if (p) {
      parts.push(p.textContent || '');
      var prev = p.previousElementSibling;
      if (prev) parts.push(prev.textContent || '');
    }
    return parts.join(' ');
  }

  function isBlocked(el) {
    var t = attrText(el).toLowerCase();
    return BLOCK_WORDS.some(function (w) { return t.indexOf(w) !== -1; });
  }

  function scoreField(el, keywords) {
    var text = attrText(el).toLowerCase();
    var score = 0;
    keywords.forEach(function (kw, idx) {
      var k = kw.toLowerCase();
      if (text.indexOf(k) === -1) return;
      var weight = Math.max(1, 30 - idx * 2);
      var strong = '';
      if (el.labels && el.labels.length) strong += Array.prototype.map.call(el.labels, function (l) { return l.textContent; }).join(' ');
      strong += ' ' + (el.getAttribute('aria-label') || '');
      if (strong.toLowerCase().indexOf(k) !== -1) score += weight * 3;
      else score += weight;
    });
    return score;
  }

  function findBySelector(selector) {
    try { return document.querySelector(selector); } catch (e) { return null; }
  }

  function locate(field) {
    return new Promise(function (resolve) {
      chrome.storage.local.get(['bindings'], function (data) {
        var bindings = data.bindings || {};
        var custom = bindings[field];
        if (custom) {
          var el = findBySelector(custom);
          if (el && visible(el)) { log('custom hit', field, custom); resolve(el); return; }
        }
        var def = FIELD_DEFS[field];
        if (!def) { resolve(null); return; }
        var best = null, bestScore = 0;
        allFields().forEach(function (el) {
          if (isBlocked(el)) return;
          var sc = scoreField(el, def.keywords);
          if (sc > bestScore) { bestScore = sc; best = el; }
        });
        resolve(bestScore >= 3 ? best : null);
      });
    });
  }

  // 用原生 setter 赋值，触发 Vue / React 能监听到的事件
  function setNative(el, value) {
    var proto = el.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype
              : el.tagName === 'SELECT' ? HTMLSelectElement.prototype
              : HTMLInputElement.prototype;
    var setter = Object.getOwnPropertyDescriptor(proto, 'value');
    var v = String(value == null ? '' : value);
    if (setter && setter.set) setter.set.call(el, v);
    else el.value = v;
    if (el.tagName === 'SELECT') {
      el.dispatchEvent(new Event('change', { bubbles: true }));
    }
    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
    el.dispatchEvent(new Event('blur', { bubbles: true }));
    log('filled', el.tagName, v);
  }

  function fillAll(data) {
    var keys = Object.keys(FIELD_DEFS);
    var results = [];
    var chain = Promise.resolve();
    keys.forEach(function (key) {
      chain = chain.then(function () {
        var value = data[key];
        if (value === undefined || value === null || String(value).trim() === '') {
          results.push({ field: key, label: FIELD_DEFS[key].label, ok: false, msg: '未填写' });
          return;
        }
        return locate(key).then(function (el) {
          if (!el) {
            results.push({ field: key, label: FIELD_DEFS[key].label, ok: false, msg: '未找到输入框，可手动绑定' });
            return;
          }
          try {
            setNative(el, value);
            results.push({ field: key, label: FIELD_DEFS[key].label, ok: true, msg: '已填充' });
          } catch (e) {
            results.push({ field: key, label: FIELD_DEFS[key].label, ok: false, msg: '填充失败' });
          }
        });
      });
    });
    return chain.then(function () { return results; });
  }

  /* ---------- 手动绑定 ---------- */

  function cssEscape(s) {
    if (window.CSS && CSS.escape) return CSS.escape(s);
    return String(s).replace(/([^a-zA-Z0-9_-])/g, '\\$1');
  }

  function makeSelector(el) {
    if (el.id) return '#' + cssEscape(el.id);
    var name = el.getAttribute('name');
    if (name) {
      var same = document.querySelectorAll('[name="' + name.replace(/"/g, '\\"') + '"]');
      if (same.length === 1) return '[name="' + name.replace(/"/g, '\\"') + '"]';
    }
    var ph = el.getAttribute('placeholder');
    if (ph) {
      var phSel = 'input[placeholder="' + ph.replace(/"/g, '\\"') + '"]';
      try { if (document.querySelectorAll(phSel).length === 1) return phSel; } catch (e) {}
    }
    var parts = [];
    var cur = el;
    var depth = 0;
    while (cur && cur !== document.body && depth < 5) {
      var part = cur.tagName.toLowerCase();
      if (cur.id) { part += '#' + cssEscape(cur.id); parts.unshift(part); break; }
      if (cur.className && typeof cur.className === 'string') {
        var cls = cur.className.trim().split(/\s+/).filter(function (c) { return c && !/^(is-|el-)/.test(c); }).slice(0, 2);
        if (cls.length) part += '.' + cls.map(cssEscape).join('.');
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

  function showBanner(text) {
    hideBanner();
    banner = document.createElement('div');
    banner.textContent = text;
    banner.style.cssText = 'position:fixed;top:16px;left:50%;transform:translateX(-50%);z-index:2147483647;' +
      'background:#0a5c36;color:#fff;padding:12px 18px;border-radius:8px;font:14px/1.5 sans-serif;' +
      'box-shadow:0 6px 24px rgba(0,0,0,.28);max-width:86vw;text-align:center;';
    if (document.body) document.body.appendChild(banner);
  }

  function hideBanner() {
    if (banner && banner.parentNode) banner.parentNode.removeChild(banner);
    banner = null;
  }

  function onClickCapture(e) {
    if (!bindingState) return;
    var el = e.target;
    if (!el || !/^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName)) {
      showBanner('请点击输入框或下拉框（按 Esc 取消）');
      return;
    }
    e.preventDefault();
    e.stopPropagation();
    var selector = makeSelector(el);
    var field = bindingState.field;
    var label = bindingState.label;
    chrome.storage.local.get(['bindings'], function (data) {
      var bindings = data.bindings || {};
      bindings[field] = selector;
      chrome.storage.local.set({ bindings: bindings }, function () {
        bindingState = null;
        document.removeEventListener('click', onClickCapture, true);
        document.removeEventListener('keydown', onKeyCapture, true);
        hideBanner();
        showBanner('已绑定「' + label + '」：' + selector);
        setTimeout(hideBanner, 3500);
      });
    });
  }

  function onKeyCapture(e) {
    if (e.key === 'Escape' && bindingState) {
      bindingState = null;
      document.removeEventListener('click', onClickCapture, true);
      document.removeEventListener('keydown', onKeyCapture, true);
      hideBanner();
    }
  }

  function startBind(field, label) {
    if (window !== window.top) return; // 只在主框架绑定
    bindingState = { field: field, label: label };
    document.addEventListener('click', onClickCapture, true);
    document.addEventListener('keydown', onKeyCapture, true);
    showBanner('请点击页面上的「' + label + '」输入框（按 Esc 取消）');
  }

  function probe() {
    return allFields().map(function (el) {
      return {
        tag: el.tagName.toLowerCase(),
        type: el.getAttribute('type') || '',
        label: (attrText(el) || '').trim().replace(/\s+/g, ' ').slice(0, 70),
        selector: makeSelector(el)
      };
    });
  }

  /* ---------- 消息入口 ---------- */

  chrome.runtime.onMessage.addListener(function (msg, sender, sendResponse) {
    if (!msg || !msg.type) return;
    switch (msg.type) {
      case 'ping':
        sendResponse({ ok: true, url: location.href });
        break;
      case 'fill':
        fillAll(msg.data || {}).then(function (results) {
          sendResponse({ results: results });
        });
        return true; // 异步响应
      case 'startBind':
        startBind(msg.field, msg.label);
        sendResponse({ ok: true });
        break;
      case 'probe':
        sendResponse({ fields: probe(), url: location.href });
        break;
      default:
        break;
    }
  });
})();
