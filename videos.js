// Videos: watch a YouTube video, take notes, collect new words and check them against
// the database. Loaded AFTER app.js and extra.js (reuses sb, $, escHTML, lex, learned,
// loadLexicon, parseWord, speakBtn, ...).
(() => {
  const SQL_HINT = "（如果是新功能，請先在 Supabase 執行 videos.sql）";

  /* ---------- helpers ---------- */
  const fmt = s => {
    s = Math.max(0, Math.floor(s || 0));
    const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), sec = String(s % 60).padStart(2, "0");
    return h ? `${h}:${String(m).padStart(2, "0")}:${sec}` : `${m}:${sec}`;
  };

  // Accepts watch?v=, youtu.be/, /embed/, /shorts/, /live/ and a bare 11-character id
  function ytId(input) {
    const s = String(input || "").trim();
    if (/^[\w-]{11}$/.test(s)) return s;
    try {
      const u = new URL(s);
      const host = u.hostname.replace(/^(www|m|music)\./, "");
      let id = null;
      if (host === "youtu.be") id = u.pathname.slice(1).split("/")[0];
      else if (host === "youtube.com" || host === "youtube-nocookie.com") {
        if (u.pathname === "/watch") id = u.searchParams.get("v");
        else {
          const m = u.pathname.match(/^\/(?:embed|shorts|live|v)\/([\w-]{11})/);
          if (m) id = m[1];
        }
      }
      return id && /^[\w-]{11}$/.test(id) ? id : null;
    } catch (e) { return null; }
  }

  /* ---------- state ---------- */
  let vids = [];            // rows of "videos"
  let vwords = [];          // rows of "video_words"
  let mode = "list";        // "list" or "watch"
  let code = null;          // code of the open video
  let formFor = null;       // word whose "pending to add" form is open
  let player = null;
  let ytReady = null;
  let autosaveTimer = null;
  let noteTimer = null;
  let lastSaved = 0;
  let ended = false;
  let listTab = "unseen";   // which list is open: "unseen" or "seen"
  let listNote = "";        // one-time message shown above the list

  const curVideo = () => vids.find(v => v.code === code);

  /* ---------- hook into screens ---------- */
  const prevSetScreen = setScreen;
  setScreen = function (name) {
    leaveVideo();
    prevSetScreen(name);
    if (name === "videos") openVideos();
  };

  /* ---------- YouTube IFrame API ---------- */
  function loadYT() {
    if (window.YT && window.YT.Player) return Promise.resolve();
    if (ytReady) return ytReady;
    ytReady = new Promise((resolve, reject) => {
      const prev = window.onYouTubeIframeAPIReady;
      window.onYouTubeIframeAPIReady = () => { if (prev) prev(); resolve(); };
      const s = document.createElement("script");
      s.src = "https://www.youtube.com/iframe_api";
      s.onerror = () => { ytReady = null; reject(new Error("無法載入 YouTube 播放器")); };
      document.head.appendChild(s);
    });
    return ytReady;
  }

  /* =====================================================================
     LIST OF VIDEOS
     ===================================================================== */
  function loginHint() {
    return `<h2>影片</h2>
      <p class="body">這個功能需要管理員登入。請到頁面最下方的「管理」登入，再回到這裡。</p>
      <button class="btn primary" data-vd-retry="1">我已登入，重新檢查</button>`;
  }

  async function openVideos() {
    mode = "list"; code = null; formFor = null;
    const box = $("videos");
    box.textContent = "載入中…";
    try {
      const { data: s } = await sb.auth.getSession();
      if (!s.session) { box.innerHTML = loginHint(); return; }
      const [v, w] = await Promise.all([
        sb.from("videos").select("*").order("updated_at", { ascending: false }),
        sb.from("video_words").select("*").order("created_at", { ascending: true })
      ]);
      if (v.error) throw v.error;
      if (w.error) throw w.error;
      vids = v.data; vwords = w.data;
      await loadLexicon();
    } catch (err) {
      box.innerHTML = `<h2>影片</h2><p class="body">無法載入：${escHTML(err.message)}</p><p class="py">${SQL_HINT}</p>`;
      return;
    }
    drawList();
  }

  // Words collected from videos that are NOT in the vocabulary database (one entry per word)
  function pendingList(scope) {
    if (!lexOk) return [];
    const seen = new Set(), out = [];
    vwords.forEach(r => {
      if (scope && r.video_code !== scope) return;
      if (lex.has(r.hanzi) || seen.has(r.hanzi)) return;
      seen.add(r.hanzi);
      out.push(r);
    });
    return out;
  }

  function cardHTML(v) {
    const pos = v.finished ? 0 : (v.position_seconds || 0);
    const dur = v.duration_seconds || 0;
    const pct = v.watched_at || v.finished ? 100 : dur ? Math.min(100, Math.round(100 * pos / dur)) : 0;
    const status = v.watched_at ? `已看完・${new Date(v.watched_at).toLocaleDateString("sv-SE", { timeZone: "Asia/Taipei" })}`
      : v.finished ? "播放完畢" : pos > 0 ? `看到 ${fmt(pos)}${dur ? " / " + fmt(dur) : ""}` : "還沒開始";
    const n = vwords.filter(r => r.video_code === v.code).length;
    const pend = pendingList(v.code).length;
    return `<button class="plist vcard" data-vd-open="${escHTML(v.code)}">
      <span style="flex:1;min-width:0">
        <span class="zh" style="font-size:18px;display:block">${escHTML(v.title || "YouTube 影片（" + v.youtube_id + "）")}</span>
        <span class="py" style="display:block">${status}・${n} 個字</span>
        <span class="vprog"><i style="width:${pct}%"></i></span>
      </span>
      ${pend ? `<span class="due-tag">待新增 ${pend}</span>` : ""}
    </button>`;
  }

  function drawList() {
    const seen = listTab === "seen";
    const shown = vids.filter(v => (seen ? v.watched_at : !v.watched_at));
    if (seen) shown.sort((x, y) => String(y.watched_at).localeCompare(String(x.watched_at)));   // newest first
    const nSeen = vids.filter(v => v.watched_at).length;
    const note = listNote;
    listNote = "";
    $("videos").innerHTML = `
      <h2>影片</h2>
      <label class="lbl">貼上 YouTube 影片網址</label>
      <div class="vadd">
        <input id="vdUrl" type="url" inputmode="url" autocomplete="off" placeholder="https://www.youtube.com/watch?v=...">
        <button class="btn primary" data-vd-add="1">新增</button>
      </div>
      <p id="vdMsg" class="py">${escHTML(note)}</p>
      <div class="subtabs">
        <button class="subtab ${seen ? "" : "active"}" data-vd-tab="unseen">未看完（${vids.length - nSeen}）</button>
        <button class="subtab ${seen ? "active" : ""}" data-vd-tab="seen">已看完（${nSeen}）</button>
      </div>
      <section>${shown.length ? shown.map(cardHTML).join("")
        : `<p class="body">${seen ? "還沒有已看完的影片。" : "沒有未看完的影片。貼上網址新增一部。"}</p>`}</section>
      <section id="vdPending" class="blk"></section>`;
    drawPending();
  }

  async function addVideo() {
    const msg = $("vdMsg");
    const id = ytId($("vdUrl").value);
    if (!id) { msg.textContent = "❌ 這不是有效的 YouTube 網址。"; return; }
    msg.textContent = "新增中…";
    const { data, error } = await sb.from("videos")
      .insert({ youtube_id: id, url: `https://www.youtube.com/watch?v=${id}` }).select().single();
    if (error) {
      msg.textContent = error.code === "23505" || /duplicate/i.test(error.message)
        ? "這部影片已經在清單裡了。" : "❌ " + error.message;
      return;
    }
    vids.unshift(data);
    openWatch(data.code);
  }

  /* =====================================================================
     WATCH VIEW
     ===================================================================== */
  const resumeText = (v, pos) =>
    pos > 5 ? `上次看到 ${fmt(pos)}，播放器已跳到這裡，按播放就能繼續。`
    : v.finished ? "這部影片已經播放完畢，可以重看。" : "還沒開始看。";

  async function openWatch(c) {
    leaveVideo();
    mode = "watch"; code = c; formFor = null;
    const v = curVideo();
    if (!v) return;
    const pos = v.finished ? 0 : (v.position_seconds || 0);
    lastSaved = pos;
    ended = false;

    $("videos").innerHTML = `
      <button class="btn ghost" data-vd-back="1">‹ 影片列表</button>
      <div id="vdTitleBox" class="vtitle">${titleHTML(v)}</div>
      <div class="vplayer"><div id="ytPlayer"></div></div>
      <p id="vdResume" class="py">${escHTML(resumeText(v, pos))}</p>
      <div class="vbar">
        <button class="btn primary" data-vd-pause="1">⏸ 暫停並儲存進度</button>
        ${pos > 5 ? `<button class="btn ghost" data-vd-restart="1">從頭開始</button>` : ""}
        ${v.watched_at
          ? `<button class="btn ghost" data-vd-unwatch="1">↩ 標記為未看完</button>`
          : `<button class="btn vdone" data-vd-watched="1">✓ 標記為已看完</button>`}
        <a class="btn ghost" href="${escHTML(v.url)}" target="_blank" rel="noopener">在 YouTube 開啟</a>
      </div>
      <p id="vdSaved" class="py"></p>

      <section class="blk">
        <h3>筆記</h3>
        <button class="btn ghost" data-vd-stamp="1">＋ 插入目前時間</button>
        <textarea id="vdNotes" rows="8" placeholder="在這裡寫筆記…（會自動儲存）">${escHTML(v.notes || "")}</textarea>
        <p id="vdNoteState" class="py"></p>
      </section>

      <section class="blk">
        <h3>新學的字</h3>
        <p class="py">輸入你在影片裡學到的字，程式會先檢查資料庫裡有沒有。</p>
        <div class="vadd">
          <input id="vdWordIn" lang="zh-TW" autocomplete="off" autocapitalize="off" spellcheck="false" placeholder="輸入字或詞（中文）">
          <button class="btn primary" data-vd-wadd="1">加入</button>
        </div>
        <p id="vdWordMsg" class="py"></p>
        <div id="vdWordList"></div>
      </section>

      <section id="vdPending" class="blk"></section>
      <button class="btn ghost" data-vd-del="1">刪除這部影片</button>`;
    drawWords();
    drawPending();
    window.scrollTo(0, 0);

    try { await loadYT(); }
    catch (err) { const r = $("vdResume"); if (r) r.textContent = "❌ " + err.message; return; }
    if (mode !== "watch" || code !== c || !$("ytPlayer")) return;   // you left while it was loading

    player = new YT.Player("ytPlayer", {
      videoId: v.youtube_id,
      width: "100%",
      height: "100%",
      playerVars: { start: Math.floor(pos), playsinline: 1, rel: 0 },
      events: { onReady: onPlayerReady, onStateChange: onPlayerState, onError: onPlayerError }
    });
  }

  function onPlayerReady() {
    const v = curVideo();
    if (!v || !player) return;
    const patch = {};
    try {
      const d = player.getVideoData && player.getVideoData();
      if (d && d.title && !v.title) {
        patch.title = d.title;
        const h = $("vdTitle"); if (h) h.textContent = d.title;
      }
      const dur = Math.floor(player.getDuration() || 0);
      if (dur > 0 && dur !== v.duration_seconds) patch.duration_seconds = dur;
    } catch (e) { /* the player is not ready for these calls */ }
    if (Object.keys(patch).length) {
      Object.assign(v, patch);
      sb.from("videos").update(patch).eq("code", v.code).then(() => {});
    }
  }

  function onPlayerState(e) {
    const S = window.YT.PlayerState;
    if (e.data === S.PLAYING) {
      ended = false;
      startAutosave();
    } else if (e.data === S.PAUSED) {
      stopAutosave();
      saveProgress(true);
    } else if (e.data === S.ENDED) {
      stopAutosave();
      markFinished();
    }
  }

  function onPlayerError(e) {
    const r = $("vdResume");
    if (!r) return;
    r.textContent = [101, 150].includes(e.data)
      ? "這部影片不允許在其他網站播放。請按「在 YouTube 開啟」。"
      : "這部影片無法播放（可能已被刪除或設為私人）。";
  }

  function startAutosave() {
    stopAutosave();
    autosaveTimer = setInterval(() => saveProgress(false), 10000);   // every 10 seconds while playing
  }
  function stopAutosave() {
    if (autosaveTimer) { clearInterval(autosaveTimer); autosaveTimer = null; }
  }

  // Saves how far you have watched. The time is read BEFORE any waiting, so it is
  // also correct when you leave the screen.
  async function saveProgress(force) {
    const v = curVideo();
    if (!player || !v || ended || typeof player.getCurrentTime !== "function") return;
    const t = Math.floor(player.getCurrentTime() || 0);
    const dur = Math.floor((player.getDuration && player.getDuration()) || 0);
    if (!force && Math.abs(t - lastSaved) < 3) return;
    lastSaved = t;
    const patch = { position_seconds: t, finished: false, updated_at: new Date().toISOString() };
    if (dur > 0) patch.duration_seconds = dur;
    Object.assign(v, patch);
    const { error } = await sb.from("videos").update(patch).eq("code", v.code);
    const el = $("vdSaved");
    if (el) el.textContent = error ? "❌ 無法儲存進度：" + error.message : `✓ 已儲存進度：${fmt(t)}`;
  }

  async function markFinished() {
    const v = curVideo();
    if (!v) return;
    ended = true;
    const patch = { finished: true, position_seconds: 0, updated_at: new Date().toISOString() };
    Object.assign(v, patch);
    await sb.from("videos").update(patch).eq("code", v.code);
    const el = $("vdSaved");
    if (el) el.textContent = "✓ 這部影片播放完畢。看完了就按「標記為已看完」，它會移到「已看完」。";
  }

  async function pauseAndSave() {
    if (!player) return;
    try { player.pauseVideo(); } catch (e) { /* ignore */ }
    if (ended) { const el = $("vdSaved"); if (el) el.textContent = "這部影片已經播放完畢。"; return; }
    await saveProgress(true);
  }

  function restartVideo() {
    if (!player) return;
    ended = false;
    player.seekTo(0, true);
    player.playVideo();
  }

  // Stops timers, saves notes and progress, and removes the player
  function leaveVideo() {
    stopAutosave();
    if (noteTimer) saveNotes();
    if (player) {
      try { saveProgress(true); } catch (e) { /* ignore */ }
      try { player.destroy(); } catch (e) { /* ignore */ }
      player = null;
    }
  }

  /* ---------- title ---------- */
  const titleHTML = v => `<h2 id="vdTitle">${escHTML(v.title || "YouTube 影片")}</h2>
    <button class="btn ghost" data-vd-tedit="1">✎ 編輯標題</button>`;

  function editTitle() {
    const v = curVideo(), box = $("vdTitleBox");
    if (!v || !box) return;
    box.innerHTML = `<input id="vdTitleIn" value="${escHTML(v.title || "")}" placeholder="影片標題" autocomplete="off">
      <div class="vbar">
        <button class="btn primary" data-vd-tsave="1">儲存</button>
        <button class="btn ghost" data-vd-tcancel="1">取消</button>
      </div>
      <small class="err" id="vdTitleErr"></small>`;
    const input = $("vdTitleIn");
    input.focus();
    input.select();
  }

  function cancelTitle() {
    const v = curVideo(), box = $("vdTitleBox");
    if (v && box) box.innerHTML = titleHTML(v);
  }

  async function saveTitle() {
    const v = curVideo(), input = $("vdTitleIn"), err = $("vdTitleErr");
    if (!v || !input) return;
    const title = input.value.trim();
    if (!title) { err.textContent = "標題不能空白。"; return; }
    if (title.length > 200) { err.textContent = "標題太長了（最多 200 字）。"; return; }
    if (title === v.title) { cancelTitle(); return; }
    const { error } = await sb.from("videos").update({ title }).eq("code", v.code);
    if (error) { err.textContent = "❌ " + error.message; return; }
    v.title = title;
    cancelTitle();
  }

  /* ---------- mark as watched / not watched ---------- */
  async function markWatched(flag) {
    const v = curVideo();
    if (!v) return;
    const btn = document.querySelector("[data-vd-watched], [data-vd-unwatch]");
    if (btn) btn.disabled = true;
    const watched_at = flag ? new Date().toISOString() : null;
    const { error } = await sb.from("videos").update({ watched_at }).eq("code", v.code);
    if (error) {
      if (btn) btn.disabled = false;
      const el = $("vdSaved");
      if (el) el.textContent = "❌ 無法儲存：" + error.message + "（如果是新功能，請先在 Supabase 執行 videos-watched.sql）";
      return;
    }
    v.watched_at = watched_at;
    const name = v.title || "這部影片";
    listNote = flag ? `已把「${name}」移到「已看完」。` : `已把「${name}」放回「未看完」。`;
    listTab = "unseen";
    backToList();   // also saves the notes and the progress
  }

  function backToList() {
    leaveVideo();
    mode = "list"; code = null; formFor = null;
    drawList();
    window.scrollTo(0, 0);
  }

  document.addEventListener("visibilitychange", () => {
    if (document.hidden && player) saveProgress(true);
  });

  /* ---------- notes ---------- */
  function onNotesInput() {
    clearTimeout(noteTimer);
    const st = $("vdNoteState"); if (st) st.textContent = "輸入中…";
    noteTimer = setTimeout(saveNotes, 1200);
  }

  async function saveNotes() {
    clearTimeout(noteTimer);
    noteTimer = null;
    const ta = $("vdNotes"), v = curVideo();
    if (!ta || !v) return;
    const notes = ta.value;
    if (notes === v.notes) { const s0 = $("vdNoteState"); if (s0) s0.textContent = ""; return; }
    v.notes = notes;
    const { error } = await sb.from("videos").update({ notes }).eq("code", v.code);
    const st = $("vdNoteState");
    if (st) st.textContent = error ? "❌ 無法儲存筆記：" + error.message : "✓ 筆記已儲存";
  }

  function insertStamp() {
    const ta = $("vdNotes");
    if (!ta) return;
    const t = player && typeof player.getCurrentTime === "function" ? Math.floor(player.getCurrentTime() || 0) : 0;
    const stamp = `[${fmt(t)}] `;
    const start = ta.selectionStart ?? ta.value.length;
    const end = ta.selectionEnd ?? start;
    const before = ta.value.slice(0, start);
    const pre = before && !before.endsWith("\n") ? "\n" : "";
    ta.value = before + pre + stamp + ta.value.slice(end);
    const pos = (before + pre + stamp).length;
    ta.focus();
    ta.setSelectionRange(pos, pos);
    onNotesInput();
  }

  /* ---------- words learned while watching ---------- */
  function drawWords() {
    const box = $("vdWordList");
    if (!box) return;
    const rows = vwords.filter(r => r.video_code === code);
    box.innerHTML = rows.length ? rows.map(r => {
      const info = lexOk ? lex.get(r.hanzi) : null;
      const tag = !lexOk ? ""
        : info ? `<span class="vtag ok">已在資料庫・${learned.has(r.hanzi) ? "已複習" : "待複習"}</span>`
        : `<span class="vtag pend">待新增</span>`;
      const detail = info ? `<div class="py">${escHTML(info.pinyin)}　${escHTML(info.meaning)}</div>` : "";
      const time = r.at_seconds != null ? `<button class="vtime" data-vd-seek="${r.at_seconds}">${fmt(r.at_seconds)}</button>` : "";
      return `<div class="vwrow">
        <div style="flex:1;min-width:0"><div class="zh">${escHTML(r.hanzi)}</div>${detail}</div>
        ${tag}${time}
        <button class="vdel" data-vd-wdel="${r.id}" aria-label="刪除">×</button>
      </div>`;
    }).join("") : `<p class="py">還沒有加入任何字。</p>`;
  }

  async function addWord() {
    const input = $("vdWordIn"), msg = $("vdWordMsg");
    if (!input) return;
    const raw = input.value.trim().replace(/\s+/g, "");
    if (!raw) return;
    if (!hasZh(raw)) { msg.textContent = "❌ 請輸入中文字。"; return; }
    if (vwords.some(r => r.video_code === code && r.hanzi === raw)) {
      msg.textContent = `「${raw}」已經加過了。`;
      input.value = "";
      return;
    }
    msg.textContent = "檢查資料庫中…";
    await loadLexicon();
    if (!lexOk) { msg.textContent = "❌ 目前無法檢查資料庫，請稍後再試。"; return; }

    const at = player && typeof player.getCurrentTime === "function" ? Math.floor(player.getCurrentTime() || 0) : null;
    const { data, error } = await sb.from("video_words")
      .insert({ video_code: code, hanzi: raw, at_seconds: at }).select().single();
    if (error) { msg.textContent = "❌ " + error.message; return; }
    vwords.push(data);
    input.value = "";

    const info = lex.get(raw);
    if (info) {
      let where = "";   // which pile it is in
      const { data: row } = await sb.from("words").select("source").eq("hanzi", raw).maybeSingle();
      if (row) where = row.source === "video" ? "（在「影片單字」）" : "（在「單字」）";
      msg.textContent = `✓「${raw}」已經在資料庫裡${where}：${info.pinyin}　${info.meaning}（${learned.has(raw) ? "你已經複習過了" : "還在待複習"}）`;
      drawWords();
    } else {
      msg.textContent = `「${raw}」不在資料庫裡，已放進「待新增」。請在下面補上資料。`;
      formFor = raw;
      drawWords();
      drawPending();
      const p = $("vdPending");
      if (p) p.scrollIntoView({ behavior: "smooth", block: "start" });
    }
  }

  async function deleteWord(id) {
    const { error } = await sb.from("video_words").delete().eq("id", id);
    if (error) { const m = $("vdWordMsg"); if (m) m.textContent = "❌ " + error.message; return; }
    vwords = vwords.filter(r => String(r.id) !== String(id));
    drawWords();
    drawPending();
  }

  /* =====================================================================
     PENDING TO ADD: same model as the vocabulary words
     ===================================================================== */
  function formHTML(h) {
    const py = typeof pinyinPro !== "undefined" ? pinyinPro.pinyin(h, { toneType: "symbol" }) : "";
    return `<div class="pform">
      <h3>補充「${escHTML(h)}」的資料（會加進「影片單字」）</h3>
      <label class="lbl">單字 Character</label>
      <input value="${escHTML(h)}" readonly>
      <label class="lbl">拼音 Pinyin（已自動填入，請檢查）</label>
      <input id="vf_py" value="${escHTML(py)}" autocomplete="off">
      <label class="lbl">發音 Pronunciation（選填，不填就用單字）</label>
      <input id="vf_pr" autocomplete="off">
      <label class="lbl">意思 Meaning（英文）</label>
      <input id="vf_m" autocomplete="off" placeholder="chat room">
      <label class="lbl">用法 Usage（選填）</label>
      <textarea id="vf_u" rows="2" placeholder="An online space where people type messages to each other."></textarea>
      <label class="lbl">例句 Examples（一行中文，下一行英文；可以有多組）</label>
      <textarea id="vf_ex" rows="6" placeholder="我常常在聊天室認識新朋友。&#10;I often meet new friends in chat rooms."></textarea>
      <label class="lbl">常用表達 Common expressions（每行：中文 — 拼音 — 英文）</label>
      <textarea id="vf_exp" rows="4" placeholder="進入聊天室 — jìnrù liáotiānshì — to enter a chat room"></textarea>
      <small class="err" id="vfErr"></small>
      <div class="vbar">
        <button class="btn primary" data-vd-psave="1">儲存到「影片單字」</button>
        <button class="btn ghost" data-vd-plater="1">稍後再補</button>
      </div>
    </div>`;
  }

  function drawPending() {
    const box = $("vdPending");
    if (!box) return;
    const list = pendingList(mode === "watch" ? code : null);
    if (formFor && !list.some(r => r.hanzi === formFor)) formFor = null;
    if (!list.length) { box.innerHTML = ""; return; }
    box.innerHTML = `
      <h3>待新增（${list.length}）</h3>
      <p class="py">這些字還不在資料庫裡。點一個字，補上資料，就會加進「影片單字」，和你的「單字」分開複習。</p>
      <div class="vchips">${list.map(r =>
        `<button class="vchip ${r.hanzi === formFor ? "active" : ""}" data-vd-fill="${escHTML(r.hanzi)}">${escHTML(r.hanzi)}</button>`).join("")}</div>
      ${formFor ? formHTML(formFor) : ""}`;
  }

  async function savePending() {
    const h = formFor;
    if (!h) return;
    const val = id => $(id).value.trim();
    const err = $("vfErr");
    const raw = [
      "Character", h, "",
      "Pinyin", val("vf_py"), "",
      "Pronunciation", val("vf_pr"), "",
      "Meaning", val("vf_m"), "",
      "Usage", val("vf_u"), "",
      "Examples", val("vf_ex"), "",
      "Common expressions", val("vf_exp")
    ].join("\n");

    let w;
    try { w = parseWord(raw); }
    catch (e) { err.textContent = "❌ " + e.message; return; }

    err.textContent = "儲存中…";
    const origin = vwords.find(r => r.hanzi === h);   // the video this word came from
    const { data, error } = await sb.rpc("add_video_word", { p: w, p_video: origin ? origin.video_code : null });
    if (error) {
      err.textContent = /duplicate key/i.test(error.message) ? "❌ 這個字已經在資料庫裡了。"
        : /not allowed/i.test(error.message) ? "❌ 沒有權限儲存，請確認你已經登入。"
        : "❌ " + error.message;
      return;
    }
    lexPromise = null;           // the new word is now part of the checked database
    await loadLexicon();
    formFor = null;
    const done = `✅ 「${h}」已加入「影片單字」（編號 ${data}）。到首頁的「影片單字」就能複習，不會和「單字」混在一起。`;
    if (mode === "list") { listNote = done; drawList(); }
    else {
      drawWords();
      drawPending();
      const m = $("vdWordMsg");
      if (m) m.textContent = done;
    }
  }

  /* =====================================================================
     EVENTS
     ===================================================================== */
  document.addEventListener("click", e => {
    const t = e.target;
    if (t.closest("[data-vd-retry]")) { openVideos(); return; }
    if (t.closest("[data-vd-add]")) { addVideo(); return; }
    const open = t.closest("[data-vd-open]");
    if (open) { openWatch(open.dataset.vdOpen); return; }
    if (t.closest("[data-vd-back]")) { backToList(); return; }
    const tab = t.closest("[data-vd-tab]");
    if (tab) { listTab = tab.dataset.vdTab; drawList(); return; }
    if (t.closest("[data-vd-watched]")) { markWatched(true); return; }
    if (t.closest("[data-vd-unwatch]")) { markWatched(false); return; }
    if (t.closest("[data-vd-tedit]")) { editTitle(); return; }
    if (t.closest("[data-vd-tsave]")) { saveTitle(); return; }
    if (t.closest("[data-vd-tcancel]")) { cancelTitle(); return; }
    if (t.closest("[data-vd-pause]")) { pauseAndSave(); return; }
    if (t.closest("[data-vd-restart]")) { restartVideo(); return; }
    if (t.closest("[data-vd-stamp]")) { insertStamp(); return; }
    if (t.closest("[data-vd-wadd]")) { addWord(); return; }
    const wdel = t.closest("[data-vd-wdel]");
    if (wdel) { deleteWord(wdel.dataset.vdWdel); return; }
    const seek = t.closest("[data-vd-seek]");
    if (seek) {
      if (player && typeof player.seekTo === "function") {
        ended = false;
        player.seekTo(Number(seek.dataset.vdSeek), true);
        const box = document.querySelector(".vplayer");
        if (box) box.scrollIntoView({ behavior: "smooth", block: "center" });
      }
      return;
    }
    const fill = t.closest("[data-vd-fill]");
    if (fill) {
      formFor = fill.dataset.vdFill;
      drawPending();
      const f = document.querySelector(".pform");
      if (f) f.scrollIntoView({ behavior: "smooth", block: "start" });
      return;
    }
    if (t.closest("[data-vd-psave]")) { savePending(); return; }
    if (t.closest("[data-vd-plater]")) { formFor = null; drawPending(); return; }
    if (t.closest("[data-vd-del]")) {
      const v = curVideo();
      if (v && confirm("要刪除這部影片、它的筆記和記下的字嗎？")) {
        leaveVideo();
        sb.from("videos").delete().eq("code", v.code).then(({ error }) => {
          if (error) { alert("無法刪除：" + error.message); return; }
          vids = vids.filter(x => x.code !== v.code);
          vwords = vwords.filter(r => r.video_code !== v.code);
          mode = "list"; code = null; formFor = null;
          drawList();
        });
      }
    }
  });

  document.addEventListener("input", e => {
    if (e.target.id === "vdNotes") onNotesInput();
  });
  document.addEventListener("focusout", e => {
    if (e.target.id === "vdNotes") saveNotes();
  });

  document.addEventListener("keydown", e => {
    if (e.key === "Escape" && e.target.id === "vdTitleIn") { cancelTitle(); return; }
    if (e.key !== "Enter" || e.isComposing) return;
    if (e.target.id === "vdTitleIn") saveTitle();
    if (e.target.id === "vdUrl") addVideo();
    if (e.target.id === "vdWordIn") addWord();
  });
})();