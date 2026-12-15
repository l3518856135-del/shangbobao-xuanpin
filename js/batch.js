/* 批量体检：一次投入一批商品，复用同一套规则引擎（不改判定逻辑） */
(function () {
  "use strict";

  var panel = document.getElementById("batch");
  var btnOpen = document.getElementById("btn-batch");
  var btnClose = document.getElementById("batch-close");
  var input = document.getElementById("batch-input");
  var btnRun = document.getElementById("batch-run");
  var btnSample = document.getElementById("batch-sample");
  var btnClear = document.getElementById("batch-clear");
  var btnExport = document.getElementById("batch-export");
  var btnPrint = document.getElementById("batch-print");
  var statEl = document.getElementById("batch-stat");
  var resultEl = document.getElementById("batch-result");
  var fileEl = document.getElementById("batch-file");
  var imgEl = document.getElementById("batch-img");
  var histEl = document.getElementById("batch-history");
  var dropEl = document.getElementById("batch-drop");
  var askBtn = document.getElementById("batch-ask");
  var askBox = document.getElementById("batch-askbox");
  var askText = document.getElementById("batch-asktext");
  var askCopy = document.getElementById("batch-askcopy");
  var askClose = document.getElementById("batch-askclose");
  if (!panel || !btnOpen) { return; }

  var LEVEL_ORDER = { RED: 0, YELLOW: 1, GRAY: 2, GREEN: 3 };
  var LOCK_KEY = "shangbobao_profile_v1";
  var LEDGER_KEY = "shangbobao_xuanpin_ledger_v1";
  var RELAY_STORE = "shangbobao_ocr_relay_v1";
  var DEFAULT_RELAY = "https://1561474192-gnj2m9bzxx.ap-guangzhou.tencentscf.com";
  var cfgBox = document.getElementById("batch-cfg");
  var cfgInput = document.getElementById("batch-key");
  var cfgRelay = document.getElementById("batch-relay");
  var cfgSave = document.getElementById("batch-cfg-save");
  var cfgNote = document.getElementById("batch-cfgnote");
  var rows = [];

  var SAMPLES = [
    "烟台苹果 | NC | | 产地直发，当季采摘，脆甜多汁",
    "莱阳梨膏 | YB | SC10637011123456 | 全网最低价，顶级食材，好吃不贵",
    "德州扒鸡 | YB | SC10437140200157 | 传统工艺，开袋即食",
    "章丘大枣 | DL | | 纯天然无添加，能改善睡眠",
    "某保健胶囊 | BJ | | 增强免疫力，降血糖"
  ].join("\n");

  var TYPE_MAP = {
    "NC": "NC", "食用农产品": "NC",
    "YB": "YB", "预包装食品": "YB",
    "BJ": "BJ", "保健食品": "BJ",
    "DL": "DL", "地理标志": "DL"
  };

  function esc(s) {
    return String(s == null ? "" : s)
      .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function parse(text) {
    var out = [];
    String(text || "").split(/\r?\n/).forEach(function (line) {
      var raw = line.trim();
      if (!raw) { return; }
      var parts = raw.split(/[|｜]/).map(function (s) { return s.trim(); });
      var name = parts[0] || "";
      if (!name) { return; }
      /* 类型留空或无法识别时保持空值，交由判定层判「灰·信息不足」，不默认套预包装食品线 */
      var rawType = parts[1] || "";
      var typeKey = rawType.toUpperCase();
      var type = rawType ? (TYPE_MAP[typeKey] || TYPE_MAP[rawType] || "") : "";
      out.push({ name: name, type: type, sc: parts[2] || "", claim: parts[3] || "" });
    });
    return out;
  }

  function run() {
    var list = parse(input.value);
    if (!list.length) {
      statEl.textContent = "没有可解析的行，请按「品名 | 类型 | SC号 | 宣称文案」填写";
      resultEl.hidden = true;
      btnExport.hidden = true;
      btnPrint.hidden = true;
      return;
    }

    rows = list.map(function (it, i) {
      /* 类型未确认：规则线无法套用，直接判灰，避免用错规则线给出错误结论 */
      if (!it.type) {
        return {
          no: i + 1, name: it.name, type: "", sc: it.sc, claim: it.claim,
          level: "GRAY", items: [], missing: ["产品类型（NC/YB/BJ/DL）"]
        };
      }
      var input2 = { __batch: true, type: it.type, productName: it.name, claimText: it.claim };
      if (it.sc) { input2.scNumber = it.sc; }
      var res = window.BatchAPI.judge(input2);
      return {
        no: i + 1, name: it.name, type: it.type, sc: it.sc, claim: it.claim,
        level: res.level, items: res.items, missing: res.missing
      };
    });

    var cnt = { GREEN: 0, YELLOW: 0, RED: 0, GRAY: 0 };
    rows.forEach(function (r) { cnt[r.level] = (cnt[r.level] || 0) + 1; });
    statEl.className = "batch__stat";
    statEl.innerHTML = "共 <b>" + rows.length + "</b> 条 ｜ " +
      '<span class="lv lv--RED">红 ' + cnt.RED + "</span>" +
      '<span class="lv lv--YELLOW">黄 ' + cnt.YELLOW + "</span>" +
      '<span class="lv lv--GRAY">灰 ' + cnt.GRAY + "</span>" +
      '<span class="lv lv--GREEN">绿 ' + cnt.GREEN + "</span>";

    render();
    resultEl.hidden = false;
    btnExport.hidden = false;
    btnPrint.hidden = !rows.some(function (r) { return r.level === "YELLOW" || r.level === "RED"; });
    askBtn.hidden = !rows.some(function (r) { return r.level !== "GREEN"; });
    askBox.hidden = true;
    saveProfiles(rows);
    refreshHistory();
  }

  function render() {
    var sorted = rows.slice().sort(function (a, b) {
      var d = (LEVEL_ORDER[a.level] == null ? 9 : LEVEL_ORDER[a.level]) -
              (LEVEL_ORDER[b.level] == null ? 9 : LEVEL_ORDER[b.level]);
      return d !== 0 ? d : a.no - b.no;
    });

    var html = '<table class="batch__table"><thead><tr>' +
      "<th>#</th><th>品名</th><th>类型</th><th>结论</th><th>命中规则</th><th>缺失资料</th>" +
      "</tr></thead><tbody>";

    sorted.forEach(function (r) {
      var labels = window.BatchAPI.levelLabels;
      var typeLabels = window.BatchAPI.typeLabels;
      var hits = r.items.map(function (it) {
        return '<span class="batch__rule" title="' + esc((it.hints || []).join("；")) + '">' +
          esc(it.id || "") + " " + esc(it.name || "") + "</span>";
      });
      var hitHtml = hits.length ? hits.slice(0, 3).join("") +
        (hits.length > 3 ? '<span class="batch__more">+' + (hits.length - 3) + "</span>" : "")
        : '<span class="batch__none">—</span>';
      var missHtml = r.missing.length
        ? esc(r.missing.slice(0, 3).join("、")) + (r.missing.length > 3 ? " 等 " + r.missing.length + " 项" : "")
        : '<span class="batch__none">—</span>';

      html += "<tr>" +
        "<td>" + r.no + "</td>" +
        '<td class="batch__name">' + esc(r.name) + "</td>" +
        "<td>" + esc(typeLabels[r.type] || r.type || "未确认") + "</td>" +
        '<td><span class="lv lv--' + r.level + '">' + esc(labels[r.level] || r.level) + "</span></td>" +
        "<td>" + hitHtml + "</td>" +
        "<td>" + missHtml + "</td>" +
        "</tr>";
    });

    html += "</tbody></table>";
    resultEl.innerHTML = html;
  }

  function exportCsv() {
    var head = ["序号", "品名", "类型", "SC号", "结论", "命中规则数", "命中规则", "缺失资料", "宣称文案"];
    var lines = [head.join(",")];
    rows.forEach(function (r) {
      var labels = window.BatchAPI.levelLabels;
      var names = r.items.map(function (it) { return (it.id || "") + " " + (it.name || ""); }).join("；");
      var cells = [r.no, r.name, window.BatchAPI.typeLabels[r.type] || r.type || "未确认", r.sc,
        labels[r.level] || r.level, r.items.length, names, r.missing.join("；"), r.claim];
      lines.push(cells.map(function (c) {
        return '"' + String(c == null ? "" : c).replace(/"/g, '""') + '"';
      }).join(","));
    });
    var blob = new Blob(["\ufeff" + lines.join("\r\n")], { type: "text/csv;charset=utf-8" });
    var a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = "批量体检汇总_" + new Date().toISOString().slice(0, 10) + ".csv";
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(function () { URL.revokeObjectURL(a.href); }, 1000);
  }

  function printSheets() {
    var labels = window.BatchAPI.levelLabels;
    var need = rows.filter(function (r) { return r.level === "YELLOW" || r.level === "RED"; });
    if (!need.length) { return; }
    var today = new Date().toISOString().slice(0, 10);
    var body = need.map(function (r) {
      var list = r.items.map(function (it) {
        return "<li><b>" + esc(it.id) + "　" + esc(it.name) + "</b><br/>" +
          "<span class='h'>命中：" + esc((it.hints || []).join("；")) + "</span></li>";
      }).join("");
      return "<section class='sheet'>" +
        "<h2>选品整改单</h2>" +
        "<p class='meta'>编号：BATCH-" + today.replace(/-/g, "") + "-" + String(r.no).padStart(3, "0") +
        "　｜　生成日期：" + today + "　｜　结论：" + esc(labels[r.level]) + "</p>" +
        "<p class='meta'>品名：" + esc(r.name) + "　｜　类型：" + esc(window.BatchAPI.typeLabels[r.type]) +
        (r.sc ? "　｜　SC号：" + esc(r.sc) : "") + "</p>" +
        "<p class='meta'>宣称文案：" + esc(r.claim || "（未填写）") + "</p>" +
        "<h3>需整改项</h3><ul>" + (list || "<li>—</li>") + "</ul>" +
        (r.missing.length ? "<h3>缺失资料</h3><p class='h'>" + esc(r.missing.join("、")) + "</p>" : "") +
        "<p class='sign'>操作人：____________　审核人：____________　日期：____________</p>" +
        "</section>";
    }).join("");

    var w = window.open("", "_blank");
    if (!w) { return; }
    w.document.write(
      "<!doctype html><html lang='zh-CN'><head><meta charset='utf-8'><title>选品整改单</title>" +
      "<style>body{font-family:'Microsoft YaHei',sans-serif;font-size:12pt;color:#111}" +
      ".sheet{page-break-after:always;padding:8mm 4mm}h2{font-size:16pt;margin:0 0 6px}" +
      "h3{font-size:12pt;margin:12px 0 4px}.meta{margin:2px 0;font-size:10.5pt;color:#333}" +
      "ul{margin:4px 0 0 18px;padding:0}li{margin:6px 0}.h{color:#555;font-size:10pt}" +
      ".sign{margin-top:24px;font-size:11pt}@page{size:A4;margin:16mm}</style></head><body>" +
      body + "</body></html>"
    );
    w.document.close();
    w.focus();
    setTimeout(function () { w.print(); }, 300);
  }

  /* ---------- CSV 导入 ---------- */
  function splitLine(line) {
    var out = [], cur = "", q = false;
    var delim = (line.indexOf("\t") > -1 && line.indexOf(",") === -1) ? "\t" : ",";
    for (var i = 0; i < line.length; i++) {
      var c = line.charAt(i);
      if (q) {
        if (c === '"') {
          if (line.charAt(i + 1) === '"') { cur += '"'; i++; } else { q = false; }
        } else { cur += c; }
      } else if (c === '"') { q = true; }
      else if (c === delim) { out.push(cur); cur = ""; }
      else { cur += c; }
    }
    out.push(cur);
    return out.map(function (s) { return s.trim(); });
  }

  function guessCol(headers, keys) {
    for (var i = 0; i < headers.length; i++) {
      var h = headers[i].replace(/\s/g, "").toLowerCase();
      for (var j = 0; j < keys.length; j++) {
        if (h.indexOf(keys[j].toLowerCase()) > -1) { return i; }
      }
    }
    return -1;
  }

  function importText(text) {
    var lines = String(text || "").split(/\r?\n/).filter(function (l) { return l.trim(); });
    if (!lines.length) { return; }
    var first = splitLine(lines[0]);
    var hasHeader = first.length > 1 && /品名|名称|商品|产品|类型|宣称|卖点/.test(lines[0]);
    var idx = { name: 0, type: 1, sc: 2, claim: 3 };
    var body = lines;
    if (hasHeader) {
      idx = {
        name: guessCol(first, ["品名", "商品名称", "名称", "产品", "product"]),
        type: guessCol(first, ["类型", "产品类型", "type"]),
        sc: guessCol(first, ["sc", "许可证", "生产许可"]),
        claim: guessCol(first, ["宣称", "卖点", "话术", "文案", "claim"])
      };
      if (idx.name < 0) { idx.name = 0; }
      body = lines.slice(1);
    }
    var out = body.map(function (line) {
      var c = splitLine(line);
      var name = c[idx.name] || "";
      var type = idx.type > -1 ? (c[idx.type] || "YB") : "YB";
      var sc = idx.sc > -1 ? (c[idx.sc] || "") : "";
      var claim = idx.claim > -1 ? (c[idx.claim] || "") : "";
      return [name, type, sc, claim].join(" | ");
    }).filter(function (s) { return s.split("|")[0].trim(); });
    if (!out.length) { return; }
    input.value = (input.value.trim() ? input.value.trim() + "\n" : "") + out.join("\n");
    statEl.textContent = "已导入 " + out.length + " 行，请核对后点「开始体检」";
  }

  function handleFile(file) {
    if (!file) { return; }
    var reader = new FileReader();
    reader.onload = function () {
      importText(String(reader.result || "").replace(/^\ufeff/, ""));
    };
    reader.readAsText(file, "UTF-8");
  }

  /* ---------- 历史复用 ---------- */
  function loadProfiles() {
    try { return JSON.parse(localStorage.getItem(LOCK_KEY)) || {}; } catch (e) { return {}; }
  }

  function saveProfiles(list) {
    var map = loadProfiles();
    list.forEach(function (r) {
      if (!r.name) { return; }
      map[r.name] = { type: r.type, sc: r.sc, claim: r.claim, t: Date.now() };
    });
    try { localStorage.setItem(LOCK_KEY, JSON.stringify(map)); } catch (e) { /* 配额满则忽略 */ }
  }

  function refreshHistory() {
    var names = {};
    var map = loadProfiles();
    Object.keys(map).forEach(function (n) { names[n] = map[n]; });
    try {
      (JSON.parse(localStorage.getItem(LEDGER_KEY)) || []).forEach(function (it) {
        if (it.product && !names[it.product]) { names[it.product] = { type: it.type || "YB" }; }
      });
    } catch (e) { /* ignore */ }
    var keys = Object.keys(names);
    histEl.hidden = !keys.length;
    if (!keys.length) { return; }
    var html = '<option value="">从历史记录选择商品…</option>';
    keys.slice(-40).reverse().forEach(function (n) {
      var tp = window.BatchAPI.typeLabels[names[n].type] || (names[n].type || "类型未确认");
      html += '<option value="' + esc(n) + '">' + esc(n) + "（" + esc(tp) + "）</option>";
    });
    histEl.innerHTML = html;
  }

  function appendFromHistory(name) {
    if (!name) { return; }
    var p = loadProfiles()[name] || {};
    var line = [name, p.type || "", p.sc || "", p.claim || ""].join(" | ");
    input.value = (input.value.trim() ? input.value.trim() + "\n" : "") + line;
    histEl.value = "";
  }

  /* ---------- 索要话术 ---------- */
  function buildAsk() {
    var need = rows.filter(function (r) { return r.level !== "GREEN"; });
    if (!need.length) { return "本批商品均未检出阻断项，无需额外索要材料。"; }
    var body = need.map(function (r) {
      var items = [];
      if (!r.type) {
        items.push("先确认产品类型（食用农产品 / 预包装食品 / 保健食品 / 地理标志）后再复检");
      } else if (r.type === "YB" || r.type === "BJ") {
        if (!r.sc) { items.push("食品生产许可证 SC 编号（14 位）"); }
        items.push("产品标签完整照片（含配料表、净含量、生产日期、保质期、生产者名称与地址）");
      } else if (r.type === "NC") {
        items.push("承诺达标合格证或产地证明");
        items.push("产品标签或包装照片");
      } else {
        items.push("地理标志使用授权证明");
        items.push("产品标签完整照片");
      }
      r.items.forEach(function (it) {
        if (/COM/.test(it.id || "") && items.indexOf("修改后的直播宣传文案") < 0) {
          items.push("修改后的直播宣传文案");
        }
      });
      return "【" + r.name + "】结论：" + window.BatchAPI.levelLabels[r.level] +
        "\n需补充：" + items.map(function (v, i) { return (i + 1) + ") " + v; }).join("；");
    }).join("\n\n");
    return body + "\n\n补齐后我再走一遍体检，通过即可安排上播。";
  }

  /* ---------- 批量识图 ---------- */
  var KEY_STORE = "shangbobao_zhipu_key_v1";

  function getKey() {
    try { return (localStorage.getItem(KEY_STORE) || "").trim(); } catch (e) { return ""; }
  }

  function getRelayB() {
    try {
      var v = (localStorage.getItem(RELAY_STORE) || "").trim();
      return v || DEFAULT_RELAY;
    } catch (e) { return DEFAULT_RELAY; }
  }

  /* 状态文字用颜色区分：只有"没配密钥/通道失败"这类致命问题才染色，避免噪声 */
  function setStat(text, kind) {
    statEl.textContent = text;
    statEl.className = "batch__stat" + (kind ? " is-" + kind : "");
  }

  function cfgState() {
    var custom = "";
    try { custom = (localStorage.getItem(RELAY_STORE) || "").trim(); } catch (e) { /* ignore */ }
    if (custom) {
      return {
        ok: true,
        txt: getKey() ? "识别通道：自定义中转 + 密钥" : "识别通道：自定义中转（服务端已内置密钥）"
      };
    }
    return { ok: true, txt: "识别通道：已内置默认中转，无需配置即可识图" };
  }

  function syncCfg() {
    if (cfgInput) { cfgInput.value = getKey(); }
    if (cfgRelay) { cfgRelay.value = getRelayB(); }
  }

  function inferType(f) {
    var s = (f.category || "") + " " + (f.productName || "");
    if (/保健/.test(s)) { return "BJ"; }
    if (/地理标志/.test(s)) { return "DL"; }
    /* 加工痕迹优先判为预包装，避免把"苹果醋"错判成食用农产品 */
    if (/汁|饮料|醋|酱|干|粉|罐头|糕点|糖|饼|酥|腊|熏|卤|熟食|真空|礼盒/.test(s)) { return "YB"; }
    if (/食用农产品|初级农产品|生鲜|水果|蔬菜|鲜肉|鲜蛋|活体|苹果|梨|桃|橙|柑橘|柚|葡萄|枣|草莓|西瓜|甜瓜|萝卜|土豆|马铃薯|红薯|玉米|大米|小米|杂粮|木耳|香菇|蘑菇|鸡蛋/.test(s)) { return "NC"; }
    return "YB";
  }

  function readAsDataUrl(file) {
    return new Promise(function (resolve, reject) {
      var r = new FileReader();
      r.onload = function () { resolve(String(r.result || "")); };
      r.onerror = function () { reject(new Error("读取失败")); };
      r.readAsDataURL(file);
    });
  }

  function handleImages(files) {
    var list = Array.prototype.slice.call(files || []);
    if (!list.length) { return; }
    if (list.length > 12) {
      list = list.slice(0, 12);
      statEl.textContent = "一次最多识别 12 张，已取前 12 张。";
    }
    var key = getKey();
    if (!key && !getRelayB()) {
      syncCfg();
      if (cfgBox) { cfgBox.open = true; }
      if (cfgRelay) { cfgRelay.focus(); }
      setStat("未配置识别中转地址，无法识图：请在下方「识别通道」填入中转地址后点保存（与第 2 步共用），或直接手录。", "error");
      return;
    }
    var picked = [], failed = [], types = [], added = 0, i = 0;

    function done() {
      if (added) {
        input.value = (input.value.trim() ? input.value.trim() + "\n" : "") + picked.join("\n");
      }
      if (!added && failed.length) {
        setStat("识别失败 " + failed.length + " 张：" + failed.join("、") +
          "。请检查「识别密钥与中转地址」是否填对、网络是否可达；也可直接手录，不影响判定。", "error");
        return;
      }
      if (!added && !failed.length) {
        setStat("没有读到图片：请重新选择（一次最多 12 张）；若点按钮无反应，换 Chrome / Edge 再试。", "error");
        return;
      }
      var tc = { NC: 0, YB: 0, BJ: 0, DL: 0 };
      types.forEach(function (t) { tc[t] = (tc[t] || 0) + 1; });
      var typeStr = Object.keys(tc).filter(function (k) { return tc[k] > 0; })
        .map(function (k) { return window.BatchAPI.typeLabels[k] + "×" + tc[k]; }).join("、");
      statEl.textContent = "识别完成：新增 " + added + " 行" +
        (typeStr ? "｜类型为自动推断（" + typeStr + "），请核对每行第 2 段；判断不了就把类型清空，会判「灰·信息不足」" : "") +
        (failed.length ? "；失败 " + failed.length + " 张（" + failed.join("、") + "），请手录补齐" : "");
      statEl.className = "batch__stat";
    }

    function next() {
      if (i >= list.length) { done(); return; }
      var f = list[i++];
      statEl.textContent = "正在识别 " + i + "/" + list.length + " …";
      readAsDataUrl(f).then(function (url) {
        return window.BatchAPI.ocr(url, key);
      }).then(function (res) {
        var fld = res.fields || {};
        if (!fld.productName) { failed.push(f.name); return; }
        var tp = inferType(fld);
        types.push(tp);
        picked.push([fld.productName, tp, fld.scNumber || "", ""].join(" | "));
        added++;
      }).catch(function (err) {
        failed.push(f.name + (err && err.message ? "（" + String(err.message).slice(0, 40) + "）" : ""));
      }).then(next);
    }
    next();
  }

  function open() {
    panel.hidden = false;
    syncCfg();
    var s = cfgState();
    if (!s.ok && cfgBox) { cfgBox.open = true; }
    setStat(s.txt, s.ok ? "" : "warn");
    input.focus();
  }
  function close() {
    panel.hidden = true;
  }

  btnOpen.addEventListener("click", open);
  btnClose.addEventListener("click", close);
  panel.addEventListener("click", function (e) { if (e.target === panel) { close(); } });
  document.addEventListener("keydown", function (e) {
    if (e.key === "Escape" && !panel.hidden) { close(); }
  });
  btnRun.addEventListener("click", run);
  btnSample.addEventListener("click", function () { input.value = SAMPLES; });
  btnClear.addEventListener("click", function () {
    input.value = "";
    resultEl.hidden = true;
    statEl.textContent = "";
    btnExport.hidden = true;
    btnPrint.hidden = true;
    rows = [];
  });
  btnExport.addEventListener("click", exportCsv);
  btnPrint.addEventListener("click", printSheets);

  /* CSV 导入 */
  fileEl.addEventListener("change", function () {
    handleFile(fileEl.files && fileEl.files[0]);
    fileEl.value = "";
  });
  imgEl.addEventListener("change", function () {
    handleImages(imgEl.files);
    imgEl.value = "";
  });
  panel.addEventListener("dragover", function (e) {
    e.preventDefault();
    panel.classList.add("is-drag");
  });
  panel.addEventListener("dragleave", function (e) {
    if (e.target === panel) { panel.classList.remove("is-drag"); }
  });
  panel.addEventListener("drop", function (e) {
    e.preventDefault();
    panel.classList.remove("is-drag");
    var f = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0];
    if (f) { handleFile(f); }
  });

  /* 历史复用 */
  histEl.addEventListener("change", function () { appendFromHistory(histEl.value); });

  /* 索要话术 */
  askBtn.addEventListener("click", function () {
    askText.value = buildAsk();
    askBox.hidden = false;
    askText.focus();
    askText.select();
  });
  askClose.addEventListener("click", function () { askBox.hidden = true; });
  askCopy.addEventListener("click", function () {
    var ta = askText;
    ta.select();
    var ok = false;
    try { ok = document.execCommand("copy"); } catch (e) { ok = false; }
    if (!ok && navigator.clipboard) {
      navigator.clipboard.writeText(ta.value).then(function () {
        askCopy.textContent = "已复制";
        setTimeout(function () { askCopy.textContent = "复制全部"; }, 1500);
      });
    } else {
      askCopy.textContent = ok ? "已复制" : "请手动复制";
      setTimeout(function () { askCopy.textContent = "复制全部"; }, 1500);
    }
  });

  /* 批量面板内直接配置识别通道，避免"提示去第 2 步却找不到入口" */
  if (cfgSave) {
    cfgSave.addEventListener("click", function () {
      var k = (cfgInput && cfgInput.value || "").trim();
      var r = (cfgRelay && cfgRelay.value || "").trim();
      try {
        localStorage.setItem(KEY_STORE, k);
        localStorage.setItem(RELAY_STORE, r);
      } catch (e) { /* 配额满则忽略 */ }
      var kEl = document.getElementById("ocr-key");
      if (kEl) { kEl.value = k; }
      var rEl = document.getElementById("ocr-relay");
      if (rEl) { rEl.value = r; }
      var s = cfgState();
      if (cfgNote) { cfgNote.textContent = "已保存到本机浏览器。" + s.txt; }
      setStat(s.txt, s.ok ? "" : "warn");
      /* 让第 2 步的识别状态同步显示，避免"配好了却还写着尚未识别" */
      var st = document.getElementById("ocr-status");
      if (st && s.ok) {
        st.textContent = "已配置中转地址：可直接上传图片识别（服务端已内置密钥）。";
        st.className = "ocr__status ocr__status--ok";
      }
    });
  }

  refreshHistory();
})();
