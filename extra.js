// Dashboard + exam. Loaded AFTER app.js (it reuses sb, $, escHTML, fetchAll, isMatch, SR, ...).
(() => {
  const TZ = "Asia/Taipei";
  const EXAM_SIZE = 25;
  const SQL_HINT = "（如果是新功能，請先在 Supabase 執行 exam.sql）";

  /* ---------- Hook the two new screens into setScreen ---------- */
  const baseSetScreen = setScreen;
  setScreen = function (name) {
    stopExam();
    baseSetScreen(name);
    if (name === "dashboard") openDashboard();
    if (name === "exam") openExam();
    if (name === "weekly") openWeekly();
    if (name === "home") refreshDue();
  };

  /* =====================================================================
     DASHBOARD
     ===================================================================== */
  const dkey = v => new Date(v).toLocaleDateString("sv-SE", { timeZone: TZ });   // YYYY-MM-DD in Taipei
  const addDays = (key, n) => {
    const d = new Date(key + "T00:00:00Z");
    d.setUTCDate(d.getUTCDate() + n);
    return d.toISOString().slice(0, 10);
  };
  const weekStart = key => addDays(key, -((new Date(key + "T00:00:00Z").getUTCDay() + 6) % 7));   // Monday
  const monthKey = key => key.slice(0, 7);
  const prevMonth = (mk, n) => {
    let [y, m] = mk.split("-").map(Number);
    m -= n;
    while (m < 1) { m += 12; y--; }
    return y + "-" + String(m).padStart(2, "0");
  };
  const md = key => key.slice(5).replace("-", "/");
  const WD = "日一二三四五六";

  function buckets(view, today) {
    if (view === "day") {
      return Array.from({ length: 7 }, (_, i) => {
        const k = addDays(today, i - 6);
        return { id: k, label: md(k) + "\n(" + WD[new Date(k + "T00:00:00Z").getUTCDay()] + ")" };
      });
    }
    if (view === "week") {
      const ws = weekStart(today);
      return Array.from({ length: 8 }, (_, i) => {
        const k = addDays(ws, (i - 7) * 7);
        return { id: k, label: md(k) };
      });
    }
    const mk = monthKey(today);
    return Array.from({ length: 6 }, (_, i) => {
      const k = prevMonth(mk, 5 - i);
      return { id: k, label: Number(k.slice(5)) + "月" };
    });
  }
  const bucketId = (view, k) => view === "day" ? k : view === "week" ? weekStart(k) : monthKey(k);

  async function countRows(table, filter) {
    const { count, error } = await filter(sb.from(table).select("code", { count: "exact", head: true }));
    if (error) throw error;
    return count || 0;
  }

  let dash = null;
  let dashView = "day";

  async function openDashboard() {
    const box = $("dashboard");
    box.textContent = "載入中…";
    try {
      const [log, exams, wDone, wTodo, pDone] = await Promise.all([
        fetchAll("review_log", "kind,reviewed_at"),
        sb.from("exam_results").select("taken_at,total,passed").order("taken_at", { ascending: false }).limit(5),
        countRows("words", q => q.eq("source", "main").not("reviewed_at", "is", null)),
        countRows("words", q => q.eq("source", "main").is("reviewed_at", null)),
        countRows("phrases", q => q.not("reviewed_at", "is", null))
      ]);
      if (exams.error) throw exams.error;
      dash = { log: log.map(r => ({ kind: r.kind, k: dkey(r.reviewed_at) })), exams: exams.data, wDone, wTodo, pDone };
    } catch (err) {
      box.innerHTML = `<h2>儀表板</h2><p class="body">無法載入：${escHTML(err.message)}</p><p class="py">${SQL_HINT}</p>`;
      return;
    }
    drawDashboard();
  }

  function drawDashboard() {
    const today = taipeiDate();
    const { log, exams, wDone, wTodo, pDone } = dash;
    const inRange = pick => log.filter(r => pick(r.k)).length;
    const nToday = inRange(k => k === today);
    const nWeek = inRange(k => weekStart(k) === weekStart(today));
    const nMonth = inRange(k => monthKey(k) === monthKey(today));

    const bks = buckets(dashView, today);
    const data = new Map(bks.map(b => [b.id, { word: 0, phrase: 0 }]));
    log.forEach(r => { const b = data.get(bucketId(dashView, r.k)); if (b) b[r.kind]++; });
    const max = Math.max(1, ...[...data.values()].map(v => v.word + v.phrase));

    const bars = bks.map(b => {
      const v = data.get(b.id), tot = v.word + v.phrase;
      const h = tot ? Math.max(6, Math.round(130 * tot / max)) : 3;
      return `<div class="bar-col">
        <div class="bar-num">${tot || ""}</div>
        <div class="bar-stack" style="height:${h}px">
          ${v.word ? `<div class="seg-w" style="flex:${v.word}"></div>` : ""}
          ${v.phrase ? `<div class="seg-p" style="flex:${v.phrase}"></div>` : ""}
        </div>
        <div class="bar-lbl">${escHTML(b.label)}</div>
      </div>`;
    }).join("");

    const exRows = exams.length ? exams.map(e => `
      <div class="rs-row"><span>${escHTML(dkey(e.taken_at))}</span><strong>${e.passed} / ${e.total}</strong></div>`).join("")
      : `<p class="py">還沒有考試紀錄。</p>`;

    $("dashboard").innerHTML = `
      <h2>儀表板</h2>
      <div class="stats">
        <div class="stat"><b>${nToday}</b><small>今天</small></div>
        <div class="stat"><b>${nWeek}</b><small>本週</small></div>
        <div class="stat"><b>${nMonth}</b><small>本月</small></div>
      </div>
      <p class="py">這裡計算的是你「確認複習完成」的單字和成語。</p>

      <div class="subtabs">
        <button class="subtab ${dashView === "day" ? "active" : ""}" data-dv="day">每日</button>
        <button class="subtab ${dashView === "week" ? "active" : ""}" data-dv="week">每週</button>
        <button class="subtab ${dashView === "month" ? "active" : ""}" data-dv="month">每月</button>
      </div>
      <div class="bars">${bars}</div>
      <p class="legend2"><i class="dot-w"></i>單字　<i class="dot-p"></i>成語</p>

      <div class="stats">
        <div class="stat"><b>${wDone}</b><small>已學單字</small></div>
        <div class="stat"><b>${pDone}</b><small>已學成語</small></div>
        <div class="stat"><b>${wTodo}</b><small>待複習單字</small></div>
      </div>

      <section class="blk"><h3>最近的考試</h3>${exRows}</section>`;
  }

  /* =====================================================================
     EXAM
     ===================================================================== */
  let pool = [];
  let ex = null;            // { items, i, res, spoke }
  let exRec = null;
  let exListening = false;

  function stopExam() {
    if (exRec) { try { exRec.abort(); } catch (e) { /* ignore */ } }
    exRec = null;
    exListening = false;
  }

  const shuffle = arr => {
    const a = [...arr];
    for (let i = a.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [a[i], a[j]] = [a[j], a[i]];
    }
    return a;
  };

  async function openExam() {
    ex = null;
    const box = $("exam");
    box.textContent = "載入中…";
    try {
      const { data, error } = await sb.from("words").select("code,hanzi,pinyin,meaning").eq("source", "main").not("reviewed_at", "is", null);
      if (error) throw error;
      pool = data;
    } catch (err) {
      box.textContent = "無法載入考試：" + err.message;
      return;
    }
    drawExamStart();
  }

  function drawExamStart() {
    const n = Math.min(EXAM_SIZE, pool.length);
    $("exam").innerHTML = pool.length
      ? `<h2>考試</h2>
         <p class="body">從你學過的單字裡隨機抽 ${n} 題${pool.length < EXAM_SIZE ? `（目前只學過 ${pool.length} 個）` : ""}。</p>
         <p class="py">每一題會出現一個字：請在輸入欄打出這個字，並按麥克風唸出來。兩項都對才算通過；沒通過的字會放回「待複習」。</p>
         <div class="finish"><button class="btn primary" data-ex-start="1">開始考試</button></div>`
      : `<h2>考試</h2><p class="body">你還沒有學過的單字。先去「單字」複習並確認幾個字，再回來考試。</p>`;
  }

  function startExam() {
    ex = { items: shuffle(pool).slice(0, EXAM_SIZE), i: 0, res: [], spoke: false };
    drawQuestion();
  }

  function drawQuestion() {
    const q = ex.items[ex.i];
    const last = ex.i === ex.items.length - 1;
    $("exam").innerHTML = `
      <h2>考試</h2>
      <p class="py">第 ${ex.i + 1} / ${ex.items.length} 題</p>
      <div class="exbar"><i style="width:${Math.round(100 * ex.i / ex.items.length)}%"></i></div>
      <div class="hero">
        <div class="hanzi" style="font-size:${q.hanzi.length > 2 ? 64 : 104}px">${escHTML(q.hanzi)}</div>
        <div class="exmean">${escHTML(q.meaning || "")}</div>
      </div>
      <input id="exInput" lang="zh-TW" autocomplete="off" autocapitalize="off" spellcheck="false" placeholder="在這裡輸入這個字">
      <div class="finish">
        <button id="exMic" class="mic" aria-label="麥克風">${MIC}</button>
        <p id="exMsg">按下麥克風，唸出這個字</p>
        <p id="exHeard" class="py"></p>
        <button class="btn ghost" data-ex-manual="1">麥克風不準？改用手動輸入</button>
        <div id="exManualBox" hidden>
          <input id="exManualIn" lang="zh-TW" autocomplete="off" autocapitalize="off" spellcheck="false" placeholder="輸入這個字（發音確認）">
          <button class="btn primary" data-ex-manual-ok="1">確認</button>
          <p id="exManualMsg" class="py"></p>
        </div>
      </div>
      <div class="finish"><button class="btn primary" data-ex-next="1">${last ? "完成考試" : "下一題"}</button></div>`;
    $("exInput").focus();
  }

  function setExMic(state, msg, heard) {
    const b = $("exMic");
    if (!b) return;
    b.className = "mic " + state;
    $("exMsg").textContent = msg;
    if (heard !== undefined) $("exHeard").textContent = heard;
  }

  function exListen() {
    if (!ex) return;
    // Second click while listening: stop and evaluate what was heard
    if (exListening) {
      try { if (exRec) exRec.stop(); } catch (e) { /* already stopped */ }
      return;
    }
    if (!SR) { setExMic("bad", "這個瀏覽器不支援語音辨識。請改用 Chrome（Android）或 Safari（iPhone）。"); return; }
    const q = ex.items[ex.i];
    const myIndex = ex.i;
    const rec = new SR();
    exRec = rec;
    rec.lang = "zh-TW";
    rec.interimResults = false;
    rec.continuous = false;
    rec.maxAlternatives = 5;
    let got = false;
    exListening = true;
    setExMic("listening", "請說話…（說完再按一次麥克風結束）", "");

    rec.onresult = e => {
      got = true;
      if (!ex || ex.i !== myIndex) return;
      const alts = Array.from(e.results[0]).map(r => r.transcript);
      if (isMatch(alts, q.hanzi)) { ex.spoke = true; setExMic("ok", "發音通過", heardText(alts)); }
      else setExMic("bad", "再試一次", heardText(alts));
    };
    rec.onerror = e => {
      got = true;
      if (!ex || ex.i !== myIndex || e.error === "aborted") return;
      setExMic("bad",
        e.error === "not-allowed" || e.error === "service-not-allowed" ? "請允許使用麥克風，然後再試一次。" :
        e.error === "no-speech" ? "沒有聽到聲音，再試一次。" :
        "辨識失敗（" + e.error + "），再試一次。");
    };
    rec.onend = () => {
      exListening = false;
      if (!got && ex && ex.i === myIndex) setExMic("bad", "沒有聽到聲音，再試一次。");
    };
    try { rec.start(); }
    catch (err) { exListening = false; setExMic("bad", "無法啟動麥克風，再試一次。"); }
  }

  const clean = s => String(s || "").normalize("NFC").replace(/\s/g, "");

  function exNext() {
    if (!ex) return;
    stopExam();
    const q = ex.items[ex.i];
    const typedOK = clean($("exInput").value) === clean(q.hanzi);
    ex.res.push({ q, typedOK, spokeOK: ex.spoke });
    ex.i++;
    ex.spoke = false;
    if (ex.i < ex.items.length) drawQuestion(); else finishExam();
  }

  async function finishExam() {
    const res = ex.res;
    const passed = res.filter(r => r.typedOK && r.spokeOK);
    const failed = res.filter(r => !(r.typedOK && r.spokeOK));

    const failedRows = failed.map(r => `
      <div class="item">
        <div class="row"><div class="zh">${escHTML(r.q.hanzi)}</div>${speakBtn(escHTML(r.q.hanzi))}</div>
        <div class="py">${escHTML(r.q.pinyin || "")}</div>
        <div>${escHTML(r.q.meaning || "")}</div>
        <div class="py">${r.typedOK ? "" : "✗ 書寫　"}${r.spokeOK ? "" : "✗ 發音"}</div>
      </div>`).join("");

    $("exam").innerHTML = `
      <h2>考試結果</h2>
      <div class="rs-score">${passed.length} / ${res.length}</div>
      <p class="py" id="exSave" style="text-align:center">儲存中…</p>
      ${failed.length ? `<section class="blk"><h3>沒通過的字（已放回「待複習」）</h3>${failedRows}</section>`
                      : `<p class="body" style="text-align:center">全部通過！</p>`}
      <div class="finish"><button class="btn primary" data-ex-again="1">再考一次</button></div>`;

    try {
      const { error } = await sb.rpc("save_exam", {
        p_total: res.length,
        p_passed: passed.length,
        p_failed: failed.map(r => r.q.code),
        p_passed_codes: passed.map(r => r.q.code)
      });
      if (error) throw error;
      $("exSave").textContent = failed.length ? "結果已儲存。" : "結果已儲存。";
      await afterReviewChange();
    } catch (err) {
      const el = $("exSave");
      if (el) el.textContent = "❌ 無法儲存：" + err.message + SQL_HINT;
    }
  }

  // Fallback when the recognizer hears a different character with the same sound
  function exManualCheck() {
    if (!ex) return;
    const q = ex.items[ex.i];
    if (clean($("exManualIn").value) && clean($("exManualIn").value) === clean(q.hanzi)) {
      ex.spoke = true;
      setExMic("ok", "發音通過（手動確認）", "");
      $("exManualMsg").textContent = "✓ 已確認。";
    } else {
      $("exManualMsg").textContent = "不對，再試一次。";
      $("exManualIn").value = "";
      $("exManualIn").focus();
    }
  }

  /* =====================================================================
     WEEKLY REVIEW: reviewed words come back after 7 days
     ===================================================================== */
  const DAY = 86400000;
  const SQL_HINT_W = "（如果是新功能，請先在 Supabase 執行 weekly.sql）";

  // After reviews change: refresh the red marks and, if the vocabulary screen was
  // empty (everything finished), load a word that went back to the pile
  async function afterReviewChange() {
    lexPromise = null;
    if (!word) {
      try {
        const w = await loadCurrent();
        if (w) { word = w; step = 0; stageMsg = ""; $("tabs").hidden = false; $("stepbar").hidden = false; }
      } catch (e) { /* the vocabulary screen will retry on reload */ }
    }
  }

  // Reviewed words whose last review (or recall) was 7+ days ago, oldest first
  async function fetchDue() {
    const { data, error } = await sb.from("words")
      .select("code,hanzi,pinyin,meaning,reviewed_at,recalled_at")
      .eq("source", "main")
      .not("reviewed_at", "is", null);
    if (error) throw error;
    const cutoff = Date.now() - 7 * DAY;
    return data
      .map(w => ({ ...w, last: Math.max(+new Date(w.reviewed_at), w.recalled_at ? +new Date(w.recalled_at) : 0) }))
      .filter(w => w.last <= cutoff)
      .sort((a, b) => a.last - b.last);
  }

  async function refreshDue() {
    const box = $("dueBox");
    if (!box) return;
    try {
      const due = await fetchDue();
      box.innerHTML = due.length
        ? `<button class="due-banner" data-go="weekly"><b>${due.length}</b> 個單字該複習了<small>超過一週沒有複習，你應該已經認得它們</small></button>`
        : "";
    } catch (e) { box.innerHTML = ""; }
  }

  let wk = null;   // { items, total, meanings, i, phase, opts, sel, result, yes, no, busy }
  // phase: "ask" (記得 / 忘了) -> "test" (write the character + choose the meaning) -> "reveal"

  async function openWeekly() {
    wk = null;
    const box = $("weekly");
    box.textContent = "載入中…";
    try {
      const [due, all] = await Promise.all([fetchDue(), fetchAll("words", "code,meaning")]);
      wk = {
        items: due.slice(0, EXAM_SIZE), total: due.length, meanings: all,
        i: 0, phase: "ask", opts: [], sel: -1, result: null, yes: 0, no: 0, busy: false
      };
    } catch (err) {
      box.innerHTML = `<h2>每週複習</h2><p class="body">無法載入：${escHTML(err.message)}</p><p class="py">${SQL_HINT_W}</p>`;
      return;
    }
    if (!wk.items.length) {
      box.innerHTML = `<h2>每週複習</h2><p class="body">目前沒有需要複習的單字，太棒了！</p>`;
      return;
    }
    drawWeekly();
  }

  // The true meaning + up to 3 meanings taken from OTHER words, shuffled
  function makeOptions(w) {
    const norm = s => String(s || "").trim().toLowerCase();
    const right = String(w.meaning || "").trim();
    const seen = new Set([norm(right)]);
    const wrong = [];
    for (const m of shuffle(wk.meanings.filter(x => x.code !== w.code))) {
      const t = String(m.meaning || "").trim();
      if (t && !seen.has(norm(t))) { seen.add(norm(t)); wrong.push(t); }
      if (wrong.length === 3) break;
    }
    return shuffle([right, ...wrong]);
  }

  function drawWeekly() {
    const w = wk.items[wk.i];
    let body;
    if (wk.phase === "ask") {
      body = `<p class="py" style="text-align:center">你還記得這個字嗎？</p>
        <div class="wk-actions">
          <button class="btn wk-bad" data-wk-no="1">忘了</button>
          <button class="btn primary" data-wk-yes="1">記得</button>
        </div>`;
    } else if (wk.phase === "test") {
      body = `<input id="wkInput" lang="zh-TW" autocomplete="off" autocapitalize="off" spellcheck="false" placeholder="在這裡輸入這個字">
        <p class="py" style="margin:12px 0 0">選出正確的意思：</p>
        ${wk.opts.map((o, i) => `<button class="option ${wk.sel === i ? "sel" : ""}" data-wk-opt="${i}">${escHTML(o)}</button>`).join("")}
        <div class="finish"><button class="btn primary" data-wk-check="1">確認</button></div>`;
    } else {
      const r = wk.result;
      const detail = r.forgot
        ? "沒關係，這個字已放回「待複習」。"
        : `${r.typedOK ? "✓" : "✗"} 書寫　${r.meaningOK ? "✓" : "✗"} 意思　—　${r.pass ? "通過！" : "沒通過，已放回「待複習」。"}`;
      body = `<p class="body" style="text-align:center;font-weight:500">${detail}</p>
        <div class="py big" style="text-align:center;margin-top:12px">${escHTML(w.pinyin || "")}</div>
        <div class="note"><small>意思</small><p>${escHTML(w.meaning || "")}</p></div>
        <div style="text-align:center;margin-top:12px">${speakBtn(escHTML(w.hanzi))}</div>
        <div class="finish"><button class="btn primary" data-wk-next="1">${wk.i === wk.items.length - 1 ? "完成" : "下一題"}</button></div>`;
    }
    $("weekly").innerHTML = `
      <h2>每週複習</h2>
      <p class="py">第 ${wk.i + 1} / ${wk.items.length} 題${wk.total > wk.items.length ? `（共 ${wk.total} 個，這次先複習 ${wk.items.length} 個）` : ""}</p>
      <div class="exbar"><i style="width:${Math.round(100 * wk.i / wk.items.length)}%"></i></div>
      <div class="hero">
        <div class="hanzi" style="font-size:${w.hanzi.length > 2 ? 64 : 104}px">${escHTML(w.hanzi)}</div>
        <span class="due-tag">超過一週沒複習了，你應該認得它</span>
      </div>
      ${body}
      <p id="wkMsg" class="py" style="text-align:center"></p>`;
  }

  // 記得: only now the writing + meaning test appears
  function wkStartTest() {
    if (!wk || wk.phase !== "ask") return;
    wk.opts = makeOptions(wk.items[wk.i]);
    wk.sel = -1;
    wk.phase = "test";
    drawWeekly();
    const el = $("wkInput");
    if (el) el.focus();
  }

  // Saves the result (pass = renew the date, otherwise back to the "to review" pile)
  async function wkFinishItem(pass, info) {
    if (!wk || wk.busy) return;
    wk.busy = true;
    const w = wk.items[wk.i];
    const { error } = await sb.rpc("recall_word", { p_code: w.code, p_ok: pass });
    wk.busy = false;
    if (error) {
      const m = $("wkMsg");
      if (m) m.textContent = "❌ 無法儲存：" + error.message + SQL_HINT_W;
      return;
    }
    if (pass) wk.yes++; else wk.no++;
    wk.result = { pass, ...info };
    wk.phase = "reveal";
    drawWeekly();
  }

  function wkForgot() {
    if (!wk || wk.phase !== "ask") return;
    wkFinishItem(false, { forgot: true });
  }

  function wkCheck() {
    if (!wk || wk.phase !== "test") return;
    const w = wk.items[wk.i];
    const typed = $("wkInput").value;
    const msg = $("wkMsg");
    if (!clean(typed)) { msg.textContent = "請先輸入這個字。"; return; }
    if (wk.sel < 0) { msg.textContent = "請選一個意思。"; return; }
    const typedOK = clean(typed) === clean(w.hanzi);
    const meaningOK = wk.opts[wk.sel] === String(w.meaning || "").trim();
    wkFinishItem(typedOK && meaningOK, { typedOK, meaningOK });
  }

  function wkNext() {
    if (!wk || wk.phase !== "reveal") return;
    wk.i++;
    wk.phase = "ask";
    wk.sel = -1;
    wk.result = null;
    if (wk.i < wk.items.length) drawWeekly(); else finishWeekly();
  }

  async function finishWeekly() {
    await afterReviewChange();
    const left = wk.total - wk.items.length;
    $("weekly").innerHTML = `
      <h2>每週複習完成</h2>
      <div class="rs-score">${wk.yes} / ${wk.items.length}</div>
      <p class="py" style="text-align:center">通過 ${wk.yes} 個；沒通過 ${wk.no} 個${wk.no ? "（已放回「待複習」）" : ""}。</p>
      ${left > 0 ? `<div class="finish"><button class="btn primary" data-go="weekly">繼續複習剩下的 ${left} 個</button></div>` : ""}`;
  }

  /* ---------- Events ---------- */
  document.addEventListener("click", e => {
    if (e.target.closest("[data-wk-yes]")) { wkStartTest(); return; }
    if (e.target.closest("[data-wk-no]")) { wkForgot(); return; }
    if (e.target.closest("[data-wk-check]")) { wkCheck(); return; }
    if (e.target.closest("[data-wk-next]")) { wkNext(); return; }
    const wo = e.target.closest("[data-wk-opt]");
    if (wo && wk) {
      wk.sel = Number(wo.dataset.wkOpt);
      document.querySelectorAll("[data-wk-opt]").forEach(b => b.classList.toggle("sel", b === wo));
      return;
    }
    if (e.target.closest("[data-ex-manual]")) {
      const b = $("exManualBox");
      b.hidden = !b.hidden;
      if (!b.hidden) $("exManualIn").focus();
      return;
    }
    if (e.target.closest("[data-ex-manual-ok]")) { exManualCheck(); return; }
    const dv = e.target.closest("[data-dv]");
    if (dv) { dashView = dv.dataset.dv; drawDashboard(); return; }
    if (e.target.closest("[data-ex-start]")) { startExam(); return; }
    if (e.target.closest("[data-ex-next]")) { exNext(); return; }
    if (e.target.closest("[data-ex-again]")) { openExam(); return; }
    if (e.target.closest("#exMic")) { exListen(); return; }
  });

  document.addEventListener("keydown", e => {
    if (e.key !== "Enter" || e.isComposing) return;
    if (e.target.id === "exInput") exNext();
    if (e.target.id === "exManualIn") exManualCheck();
    if (e.target.id === "wkInput") wkCheck();
    if (e.target.id === "aurl") fetchArticleFromUrl();
  });

  /* =====================================================================
     ARTICLE FROM A URL (uses the Supabase Edge Function "fetch-article")
     The text arrives in the same editable form used for pasted articles, so it
     works as the preview: nothing is saved until you press "儲存文章".
     ===================================================================== */
  const aFetchBtn = $("aFetchBtn");
  async function fetchArticleFromUrl() {
    const status = $("aStatus");
    if (editingArticle) { status.textContent = "正在編輯文章，請先按「取消編輯」。"; return; }
    const url = $("aurl").value.trim();
    if (!/^https?:\/\/\S+$/i.test(url)) { status.textContent = "❌ 請貼上完整的網址（以 https:// 開頭）。"; return; }

    aFetchBtn.disabled = true;
    status.textContent = "擷取中…（可能需要幾秒鐘）";
    try {
      const { data, error } = await sb.functions.invoke("fetch-article", { body: { url } });
      if (error) {
        let msg = error.message || "未知錯誤";
        try { const j = await error.context.json(); if (j && j.error) msg = j.error; } catch (e) { /* no JSON body */ }
        if (/not found|404|Failed to send/i.test(msg)) msg += "（請確認已在 Supabase 部署 fetch-article 函式）";
        throw new Error(msg);
      }
      if (!data || data.error) throw new Error((data && data.error) || "沒有收到內容");

      // The site is in Simplified Chinese: convert to Traditional like the rest of the app
      const paras = (data.paragraphs || []).map(p => tw(p));
      $("aForm").innerHTML = articleFormHTML({ title: tw(data.title || ""), body: paras.join("\n") });
      $("aSaveBtn").hidden = false;
      const bad = validateArticleForm();
      status.textContent += `　以上是擷取到的預覽（${data.chars} 個中文字，已轉成繁體）。可以直接修改，確認後按「儲存文章」。`;
      if (!bad) $("aForm").scrollIntoView({ behavior: "smooth", block: "start" });
    } catch (err) {
      $("aForm").innerHTML = "";
      $("aSaveBtn").hidden = true;
      status.textContent = "❌ " + err.message;
    } finally {
      aFetchBtn.disabled = false;
    }
  }
  if (aFetchBtn) aFetchBtn.onclick = fetchArticleFromUrl;

  refreshDue();   // the app starts on the home screen
})();