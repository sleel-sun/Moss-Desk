package com.moosdesk.cs;

/**
 * 注入到每个页面（onPageFinished）的客户端增强脚本，Web 端无需改动：
 *  1) window.Notification polyfill：把页面内 notify 转成系统通知（经 MossNative.notify）；
 *     注意 Web Push / Service Worker 在 WebView 中不可用，这里只兜底页面内 Notification。
 *  2) 下载拦截：
 *     - <a download href="http(s)://...">（附件、APK 等）→ MossNative.downloadUrl → DownloadManager；
 *     - <a download href="blob:..."> 或程序化 a.click()（如导出 CSV）→ 同步读取 Blob 后分块 base64
 *       经 MossNative.beginBlob/appendBlob/endBlob 存到系统「下载」。
 *  3) 通知权限变化事件 mossdesk:notificationpermission。
 */
public final class ShellScript {
    private ShellScript() {
    }

    public static String js() {
        String s = "";
        s += "(function(){\n";
        s += "  if (window.__mossDeskShellInstalled) return;\n";
        s += "  window.__mossDeskShellInstalled = true;\n";
        s += "  var N = window.MossNative;\n";
        s += "  if (!N) return;\n";
        s += "  window.MossDesk = N;\n";

        // 1) Notification polyfill
        s += "  try {\n";
        s += "    if (!window.Notification) {\n";
        s += "      function MossNotification(title, opts) {\n";
        s += "        opts = opts || {};\n";
        s += "        this.title = String(title == null ? '' : title);\n";
        s += "        this.body = String(opts.body == null ? '' : opts.body);\n";
        s += "        this.tag = opts.tag ? String(opts.tag) : '';\n";
        s += "        this.onclick = null; this.onclose = null; this.onerror = null; this.onshow = null;\n";
        s += "        var self = this;\n";
        s += "        try { N.notify(this.title, this.body, this.tag); } catch (e) {}\n";
        s += "        setTimeout(function(){ try { if (typeof self.onshow === 'function') self.onshow({}); } catch (e) {} }, 0);\n";
        s += "      }\n";
        s += "      try {\n";
        s += "        Object.defineProperty(MossNotification, 'permission', {\n";
        s += "          get: function(){ try { return N.notificationPermission(); } catch (e) { return 'default'; } },\n";
        s += "          configurable: true\n";
        s += "        });\n";
        s += "      } catch (e) { MossNotification.permission = 'default'; }\n";
        s += "      MossNotification.requestPermission = function(cb) {\n";
        s += "        return new Promise(function(resolve) {\n";
        s += "          var settled = false;\n";
        s += "          function done(p) { if (settled) return; settled = true; try { if (typeof cb === 'function') cb(p); } catch (e) {} resolve(p); }\n";
        s += "          var start = MossNotification.permission;\n";
        s += "          if (start === 'granted') { setTimeout(function(){ done('granted'); }, 0); return; }\n";
        s += "          try { N.requestNotificationPermission(); } catch (e) { setTimeout(function(){ done('denied'); }, 0); return; }\n";
        s += "          var tries = 0;\n";
        s += "          var iv = setInterval(function() {\n";
        s += "            tries++;\n";
        s += "            var p = MossNotification.permission;\n";
        s += "            if (p === 'granted') { clearInterval(iv); done('granted'); return; }\n";
        s += "            if (start === 'default' && p === 'denied' && tries >= 4) { clearInterval(iv); done('denied'); return; }\n";
        s += "            if (tries > 200) { clearInterval(iv); done('denied'); }\n";
        s += "          }, 250);\n";
        s += "        });\n";
        s += "      };\n";
        s += "      try { window.Notification = MossNotification; } catch (e) {}\n";
        s += "    }\n";
        s += "  } catch (e) { try { console.warn('[MossDesk] Notification polyfill failed', e); } catch (e2) {} }\n";

        // 2) download helpers
        s += "  function fileNameFromUrl(u, fallback) {\n";
        s += "    try {\n";
        s += "      var x = new URL(u, location.href);\n";
        s += "      if (x.protocol === 'blob:' || x.protocol === 'data:') return fallback || 'download';\n";
        s += "      var seg = x.pathname.split('/').pop() || '';\n";
        s += "      var n = decodeURIComponent(seg).trim();\n";
        s += "      if (n) return n;\n";
        s += "    } catch (e) {}\n";
        s += "    return fallback || 'download';\n";
        s += "  }\n";
        s += "  function extFor(blob) {\n";
        s += "    var m = ((blob && blob.type) || '').toLowerCase();\n";
        s += "    if (m.indexOf('csv') >= 0) return '.csv';\n";
        s += "    if (m.indexOf('json') >= 0) return '.json';\n";
        s += "    if (m.indexOf('markdown') >= 0) return '.md';\n";
        s += "    if (m.indexOf('plain') >= 0) return '.txt';\n";
        s += "    if (m.indexOf('pdf') >= 0) return '.pdf';\n";
        s += "    if (m.indexOf('zip') >= 0) return '.zip';\n";
        s += "    if (m.indexOf('png') >= 0) return '.png';\n";
        s += "    if (m.indexOf('jpeg') >= 0 || m.indexOf('jpg') >= 0) return '.jpg';\n";
        s += "    if (m.indexOf('gif') >= 0) return '.gif';\n";
        s += "    if (m.indexOf('webp') >= 0) return '.webp';\n";
        s += "    return '';\n";
        s += "  }\n";
        s += "  function ensureExt(name, blob) {\n";
        s += "    name = String(name || '').trim() || 'download';\n";
        s += "    if (/\\.[A-Za-z0-9]{1,8}$/.test(name)) return name;\n";
        s += "    return name + extFor(blob);\n";
        s += "  }\n";
        s += "  function toast(msg) { try { N.toast(msg); } catch (e) {} }\n";
        s += "  function saveBlob(blob, name) {\n";
        s += "    if (!blob || !blob.size) { toast('文件为空，无法保存'); return; }\n";
        s += "    if (!N.beginBlob || !N.appendBlob || !N.endBlob) { toast('当前版本不支持保存此文件'); return; }\n";
        s += "    if (blob.size > 160 * 1024 * 1024) { toast('文件超过 160MB，请在电脑端下载'); return; }\n";
        s += "    var nm = ensureExt(name, blob);\n";
        s += "    var id = -1;\n";
        s += "    try { id = N.beginBlob(nm, blob.type || '', blob.size); } catch (e) { id = -1; }\n";
        s += "    if (id < 0) { toast('保存失败：无法创建文件'); return; }\n";
        s += "    var CHUNK = 3 * 1024 * 1024;\n";
        s += "    var offset = 0;\n";
        s += "    function next() {\n";
        s += "      if (offset >= blob.size) { try { N.endBlob(id); } catch (e) {} return; }\n";
        s += "      var end = Math.min(offset + CHUNK, blob.size);\n";
        s += "      var reader = new FileReader();\n";
        s += "      reader.onload = function(e) {\n";
        s += "        var ok = false;\n";
        s += "        try {\n";
        s += "          var r = String((e && e.target && e.target.result) || '');\n";
        s += "          var i = r.indexOf(',');\n";
        s += "          var b64 = i >= 0 ? r.slice(i + 1) : r;\n";
        s += "          ok = !!N.appendBlob(id, b64);\n";
        s += "        } catch (err) { ok = false; }\n";
        s += "        if (!ok) { try { N.abortBlob(id); } catch (e2) {} toast('保存失败，请重试'); return; }\n";
        s += "        offset = end;\n";
        s += "        setTimeout(next, 0);\n";
        s += "      };\n";
        s += "      reader.onerror = function() { try { N.abortBlob(id); } catch (e2) {} toast('读取文件失败'); };\n";
        s += "      reader.readAsDataURL(blob.slice(offset, end));\n";
        s += "    }\n";
        s += "    next();\n";
        s += "  }\n";
        s += "  function blobFromUrlSync(u) {\n";
        s += "    try {\n";
        s += "      var xhr = new XMLHttpRequest();\n";
        s += "      xhr.open('GET', u, false);\n";
        s += "      xhr.responseType = 'blob';\n";
        s += "      xhr.send(null);\n";
        s += "      if ((xhr.status === 0 || xhr.status === 200) && xhr.response && xhr.response.size > 0) return xhr.response;\n";
        s += "    } catch (e) {}\n";
        s += "    return null;\n";
        s += "  }\n";
        s += "  function saveBlobUrlAsync(u, name) {\n";
        s += "    try {\n";
        s += "      fetch(u).then(function(r){ return r.blob(); }).then(function(b){\n";
        s += "        if (b && b.size) saveBlob(b, name); else toast('保存失败：无法读取文件');\n";
        s += "      }).catch(function(){ toast('保存失败：无法读取文件'); });\n";
        s += "    } catch (e) { toast('保存失败：无法读取文件'); }\n";
        s += "  }\n";
        s += "  function handleDownload(a) {\n";
        s += "    if (!a) return false;\n";
        s += "    var raw = a.getAttribute('href') || '';\n";
        s += "    if (!raw || raw.charAt(0) === '#') return false;\n";
        s += "    var abs;\n";
        s += "    try { abs = new URL(raw, location.href).href; } catch (e) { abs = raw; }\n";
        s += "    if (/^https?:/i.test(abs)) {\n";
        s += "      var nm = a.getAttribute('download') || fileNameFromUrl(abs, 'download');\n";
        s += "      try { N.downloadUrl(abs, String(nm), ''); return true; } catch (e) { return false; }\n";
        s += "    }\n";
        s += "    if (/^(blob|data):/i.test(abs)) {\n";
        s += "      var name = a.getAttribute('download') || 'download';\n";
        s += "      var b = blobFromUrlSync(abs);\n";
        s += "      if (b) { saveBlob(b, name); return true; }\n";
        s += "      saveBlobUrlAsync(abs, name);\n";
        s += "      return true;\n";
        s += "    }\n";
        s += "    return false;\n";
        s += "  }\n";
        s += "  window.__mossDeskSaveBlobUrl = function(u, name) {\n";
        s += "    if (!u) return false;\n";
        s += "    var b = blobFromUrlSync(u);\n";
        s += "    if (b) { saveBlob(b, name || 'download'); return true; }\n";
        s += "    saveBlobUrlAsync(u, name || 'download');\n";
        s += "    return true;\n";
        s += "  };\n";
        s += "  try {\n";
        s += "    document.addEventListener('click', function(ev) {\n";
        s += "      if (ev.defaultPrevented) return;\n";
        s += "      var t = ev.target;\n";
        s += "      var a = (t && t.closest) ? t.closest('a[download]') : null;\n";
        s += "      if (!a) return;\n";
        s += "      if (a.getAttribute('data-moss-passthrough') === '1') { a.removeAttribute('data-moss-passthrough'); return; }\n";
        s += "      try { if (handleDownload(a)) ev.preventDefault(); } catch (e) {}\n";
        s += "    }, true);\n";
        s += "  } catch (e) {}\n";
        s += "  try {\n";
        s += "    var origClick = HTMLAnchorElement.prototype.click;\n";
        s += "    HTMLAnchorElement.prototype.click = function() {\n";
        s += "      try {\n";
        s += "        if (this.hasAttribute && this.hasAttribute('download')) {\n";
        s += "          if (this.getAttribute('data-moss-passthrough') === '1') {\n";
        s += "            this.removeAttribute('data-moss-passthrough');\n";
        s += "            return origClick.apply(this, arguments);\n";
        s += "          }\n";
        s += "          try { if (handleDownload(this)) return undefined; } catch (e) {}\n";
        s += "        }\n";
        s += "      } catch (e) {}\n";
        s += "      return origClick.apply(this, arguments);\n";
        s += "    };\n";
        s += "  } catch (e) {}\n";

        // 3) permission change events
        s += "  try {\n";
        s += "    var lastPerm = null;\n";
        s += "    setInterval(function() {\n";
        s += "      try {\n";
        s += "        var p = N.notificationPermission();\n";
        s += "        if (p !== lastPerm) {\n";
        s += "          if (lastPerm !== null) {\n";
        s += "            try { window.dispatchEvent(new CustomEvent('mossdesk:notificationpermission', { detail: p })); } catch (e) {}\n";
        s += "          }\n";
        s += "          lastPerm = p;\n";
        s += "        }\n";
        s += "      } catch (e) {}\n";
        s += "    }, 1500);\n";
        s += "  } catch (e) {}\n";
        s += "})();\n";
        return s;
    }
}
