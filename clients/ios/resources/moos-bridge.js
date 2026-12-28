/*
 * Moss Desk iOS — injected page bridge (runs at documentStart in every frame).
 *
 * Why this exists:
 *  - The web app exports CSV through `new Blob()` + `URL.createObjectURL()` +
 *    `a.download` + `a.click()`. WKWebView cannot save blob: URLs through its
 *    navigation/download machinery, and the site even revokes the object URL
 *    synchronously right after clicking. We capture the Blob at createObjectURL
 *    time and hand its base64 payload to the native shell at click time.
 *  - Regular http(s) download links (`<a download href="...">`, e.g. chat
 *    attachments served inline by /api/files/:id) are routed to a native
 *    NSURLSession download (with the WebView's cookies) so they are saved to
 *    Documents/Downloads and offered through the share sheet.
 *
 * Everything is defensive: any failure falls back to the browser's default
 * behaviour so the site keeps working if the native bridge is unavailable.
 */
(function () {
  'use strict';

  if (window.__MOOS_DESK_NATIVE__) { return; }

  var bridge = window.webkit && window.webkit.messageHandlers && window.webkit.messageHandlers.moosApp;
  window.__MOOS_DESK_NATIVE__ = {
    version: '1.0',
    platform: 'ios',
    hasNativeBridge: !!bridge
  };
  if (!bridge) { return; }

  function post(payload) {
    try { bridge.postMessage(payload); } catch (e) {}
  }

  // blob: URL -> Blob mapping. Bounded so long-lived pages cannot leak forever.
  var blobMap = (typeof Map === 'function') ? new Map() : null;
  var BLOB_MAP_LIMIT = 64;

  function rememberBlob(url, blob) {
    if (!blobMap) { return; }
    try {
      blobMap.set(url, blob);
      if (blobMap.size > BLOB_MAP_LIMIT) {
        var oldest = blobMap.keys().next();
        if (oldest && !oldest.done) { blobMap.delete(oldest.value); }
      }
    } catch (e) {}
  }

  if (window.URL && typeof URL.createObjectURL === 'function') {
    var origCreate = URL.createObjectURL;
    URL.createObjectURL = function (obj) {
      var url = origCreate.apply(URL, arguments);
      if (obj && typeof Blob !== 'undefined' && obj instanceof Blob) {
        rememberBlob(url, obj);
      }
      return url;
    };
    if (typeof URL.revokeObjectURL === 'function') {
      var origRevoke = URL.revokeObjectURL;
      URL.revokeObjectURL = function (url) {
        // Delete the mapping but keep no reference: click handlers grab the Blob synchronously.
        if (blobMap) {
          try { blobMap.delete(url); } catch (e) {}
        }
        return origRevoke.apply(URL, arguments);
      };
    }
  }

  var EXT_BY_MIME = [
    ['csv', '.csv'], ['json', '.json'], ['zip', '.zip'], ['pdf', '.pdf'],
    ['spreadsheetml', '.xlsx'], ['ms-excel', '.xls'], ['wordprocessingml', '.docx'],
    ['msword', '.doc'], ['png', '.png'], ['jpeg', '.jpg'], ['jpg', '.jpg'],
    ['webp', '.webp'], ['gif', '.gif'], ['svg', '.svg'], ['text/plain', '.txt'],
    ['plain', '.txt'], ['html', '.html'], ['octet-stream', '.bin']
  ];

  function extensionForMime(mime) {
    var m = String(mime || '').toLowerCase();
    for (var i = 0; i < EXT_BY_MIME.length; i++) {
      if (m.indexOf(EXT_BY_MIME[i][0]) !== -1) { return EXT_BY_MIME[i][1]; }
    }
    return '';
  }

  function cleanName(name) {
    var n = String(name || '').replace(/[\\/:*?"<>|\u0000-\u001f]+/g, '_').trim();
    if (n === '.' || n === '..') { n = ''; }
    return n;
  }

  function guessFileName(name, mime) {
    var n = cleanName(name);
    if (!n) { n = 'download'; }
    if (n.indexOf('.') === -1) {
      var ext = extensionForMime(mime);
      if (ext) { n += ext; }
    }
    return n;
  }

  function saveBlob(blob, name) {
    var filename = guessFileName(name, blob && blob.type);
    try {
      var reader = new FileReader();
      reader.onload = function () {
        var result = String(reader.result || '');
        var idx = result.indexOf(',');
        var b64 = idx >= 0 ? result.slice(idx + 1) : '';
        if (!b64) {
          post({ action: 'toast', message: '文件内容为空，导出失败' });
          return;
        }
        post({ action: 'saveBase64', filename: filename, mime: (blob && blob.type) || '', base64: b64 });
      };
      reader.onerror = function () {
        post({ action: 'toast', message: '读取导出文件失败，请重试' });
      };
      reader.readAsDataURL(blob);
    } catch (e) {
      post({ action: 'toast', message: '导出失败：' + (e && e.message ? e.message : e) });
    }
  }

  // Returns true when the anchor was handled natively (caller must preventDefault).
  function handleDownloadAnchor(anchor) {
    if (!anchor) { return false; }
    var href = anchor.href || '';
    var name = anchor.getAttribute ? (anchor.getAttribute('download') || '') : '';
    if (/^blob:/i.test(href)) {
      var blob = blobMap ? blobMap.get(href) : null;
      if (blob) {
        saveBlob(blob, name);
        return true;
      }
      return false;
    }
    if (/^https?:/i.test(href)) {
      post({ action: 'download', url: href, filename: name });
      return true;
    }
    return false;
  }

  // Programmatic clicks: `a = document.createElement('a'); a.download = ...; a.click();`
  // (the Analytics CSV export and the site download cards use exactly this).
  if (window.HTMLAnchorElement && HTMLAnchorElement.prototype) {
    var origClick = HTMLAnchorElement.prototype.click;
    HTMLAnchorElement.prototype.click = function () {
      try {
        if (this.hasAttribute && this.hasAttribute('download') && handleDownloadAnchor(this)) {
          return;
        }
      } catch (e) {}
      return origClick.apply(this, arguments);
    };
  }

  // Real user clicks on <a download> (chat attachments, download page CTA).
  document.addEventListener('click', function (ev) {
    if (!ev || ev.defaultPrevented) { return; }
    var t = ev.target;
    var anchor = (t && t.closest) ? t.closest('a[download]') : null;
    if (!anchor) { return; }
    try {
      if (handleDownloadAnchor(anchor)) {
        ev.preventDefault();
      }
    } catch (e) {}
  }, true);

  // Small convenience surface for the page (progressive enhancement only).
  window.moosNative = {
    toast: function (message) { post({ action: 'toast', message: String(message || '') }); },
    copy: function (text) { post({ action: 'copy', text: String(text || '') }); },
    openExternal: function (url) { post({ action: 'openExternal', url: String(url || '') }); },
    shareFile: function (base64, filename, mime) { post({ action: 'saveBase64', filename: String(filename || ''), mime: String(mime || ''), base64: String(base64 || '') }); }
  };
})();
