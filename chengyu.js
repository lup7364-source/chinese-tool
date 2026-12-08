// 成語 in the new pasted format:
//   一、成語：…   二、簡單解釋   三、成語故事   四、相似成語及其意思   五、使用例句
// Loaded AFTER app.js. It plugs into the existing 成語 screen: the old formats keep working,
// and a phrase saved in the new format gets one tab per section.
(() => {
  const isV2 = raw => /^\s*[一1]\s*[、.．]\s*成語\s*[:：]/m.test(raw);
  const isV2Phrase = p => !!p && p.layout === "v2";

  /* ==PARSER== */
  function parsePhraseV2(raw) {
    const clean = s => String(s).replace(/\*\*/g, "").replace(/^#+\s*/, "").trim();
    const lines = raw.replace(/\r/g, "").split("\n").map(clean);
    const sec = { phrase: [], explain: [], story: [], similar: [], examples: [] };
    let key = null;
    const HEAD = /^[一二三四五六七八九十]\s*[、.．]\s*(.*)$/;

    for (const line of lines) {
      const m = line.match(HEAD);
      let next = null;
      if (m) {
        const t = m[1];
        if (/成語\s*[:：]/.test(t) || /^成語\s*$/.test(t)) next = "phrase";
        else if (/相似/.test(t)) next = "similar";
        else if (/例句|造句/.test(t)) next = "examples";
        else if (/故事/.test(t)) next = "story";
        else if (/解釋|釋義/.test(t)) next = "explain";
      }
      if (next) {
        key = next;
        if (next === "phrase") {
          const after = m[1].split(/[:：]/).slice(1).join("：").trim();
          if (after) sec.phrase.push(after);
        }
        continue;
      }
      if (key && line) sec[key].push(line);   // anything else is content of the current section
    }

    const phrase = (sec.phrase[0] || "").replace(/[【】\[\]「」『』“”"']/g, "").replace(/\s+/g, "");
    if (!phrase) throw new Error("找不到成語，請確認第一行是「一、成語：…」。");

    const NUM = /^\d+\s*[.、．)）]\s*(.+)$/;

    const similar = [];
    for (const l of sec.similar) {
      const m = l.match(NUM);
      if (m) {
        const body = m[1];
        const mm = body.match(/^(.+?)\s*[:：]\s*(.*)$/);
        if (mm) similar.push({ word: mm[1].trim(), meaning: mm[2].trim() });
        else {
          const sp = body.match(/^(\S+)\s+(.*)$/);
          similar.push(sp ? { word: sp[1], meaning: sp[2] } : { word: body, meaning: "" });
        }
      } else if (similar.length) {
        similar[similar.length - 1].meaning += l;   // the meaning continues on the next line
      }
    }

    const examples = [];
    for (const l of sec.examples) {
      const m = l.match(NUM);
      if (m) examples.push({ zh: m[1].trim(), note: "" });
      else if (examples.length) examples[examples.length - 1].note += l;   // the explanation of the sentence
    }
    if (!examples.length && sec.examples.length) {
      // no numbers: sentence, explanation, sentence, explanation...
      for (let i = 0; i < sec.examples.length; i += 2) {
        examples.push({ zh: sec.examples[i], note: sec.examples[i + 1] || "" });
      }
    }

    return {
      layout: "v2",
      phrase,
      pinyin: typeof pinyinPro !== "undefined" ? pinyinPro.pinyin(phrase, { toneType: "symbol" }) : "",
      pos: "",
      example: examples.length ? examples[0].zh : "",
      explanation_zh: sec.explain.join(""),
      explanation_en: "",
      story: sec.story.join("\n"),     // one line per paragraph
      vocab: [],
      similar,
      examples
    };
  }
  /* ==END PARSER== */

  /* ==VIEWS== */
  // One tab per section, in the same order and with the same numbering as the pasted format
  const similarItems = p => (p.similar || []).map((s, i) => `
    <div class="item">
      <div class="row"><div class="zh"><span class="num">${i + 1}.</span> ${annotate(s.word)}</div>${speakBtn(escHTML(s.word))}</div>
      ${s.meaning ? `<div class="meaning2">${annotate(s.meaning)}</div>` : ""}
    </div>`).join("");

  const exampleItems = p => (p.examples || []).map((e, i) => `
    <div class="item">
      <div class="row"><div class="zh"><span class="num">${i + 1}.</span> ${annotate(e.zh)}</div>${speakBtn(escHTML(e.zh))}</div>
      ${e.note ? `<div class="meaning2 py">${annotate(e.note)}</div>` : ""}
    </div>`).join("");

  const explainItem = p => `<div class="item"><div class="zh article-p">${annotate(p.explanation_zh)}</div></div>`;

  const V2 = {
    v2info: p => `<h2>一、成語</h2>
      <div class="hero">
        <div class="hanzi" style="font-size:64px">${escHTML(p.phrase)}</div>
        <div class="py big">${escHTML(p.pinyin || "")}</div>
        <div class="listen">${speakBtn(escHTML(p.phrase))}<span>發音</span></div>
      </div>`,
    v2explain: p => `<h2>二、簡單解釋</h2>
      <button class="btn ghost" data-say="${escHTML(p.explanation_zh)}">朗讀</button>
      ${legendHTML()}
      <div style="margin-top:14px">${explainItem(p)}</div>`,
    v2story: p => `<h2>三、成語故事</h2>
      <button class="btn ghost" data-say="${escHTML(p.story)}">朗讀全文</button>
      ${legendHTML()}
      <div style="margin-top:14px">${storyParts(p).map(zhRowA).join("")}</div>`,
    v2similar: p => `<h2>四、相似成語及其意思</h2>${legendHTML()}${similarItems(p)}`,
    v2examples: p => `<h2>五、使用例句</h2>${legendHTML()}${exampleItems(p)}`,
    v2summary: p => {
      const block = (t, h) => h ? `<section class="blk"><h3>${t}</h3>${h}</section>` : "";
      return `<h2>總結</h2>
        <div class="hero small">
          <div class="hanzi">${escHTML(p.phrase)}</div>
          <div class="py big">${escHTML(p.pinyin || "")}</div>
          ${speakBtn(escHTML(p.phrase))}
        </div>
        ${legendHTML()}
        ${block("二、簡單解釋", p.explanation_zh && explainItem(p))}
        ${block("三、成語故事", storyParts(p).map(zhRowA).join(""))}
        ${block("四、相似成語及其意思", similarItems(p))}
        ${block("五、使用例句", exampleItems(p))}`;
    }
  };

  function v2Steps(p) {
    const s = [{ id: "v2info", title: "成語" }, { id: "speak", title: "口說" }];
    if (p.explanation_zh) s.push({ id: "v2explain", title: "簡單解釋" });
    if (p.story) s.push({ id: "v2story", title: "成語故事" });
    if ((p.similar || []).length) s.push({ id: "v2similar", title: "相似成語" });
    if ((p.examples || []).length) s.push({ id: "v2examples", title: "使用例句" });
    s.push({ id: "v2summary", title: "總結" }, { id: "confirm", title: "確認" });
    return s;
  }
  /* ==END VIEWS== */

  // ---- plug the new layout into the existing 成語 screen ----
  const basePSteps = pSteps;
  pSteps = p => (isV2Phrase(p) ? v2Steps(p) : basePSteps(p));

  const basePhraseSection = phraseSection;
  phraseSection = (id, p, title) => (V2[id] ? V2[id](p) : basePhraseSection(id, p, title));

  /* =====================================================================
     ADMIN: paste -> editable form -> save
     ===================================================================== */
  const baseParsePhrase = parsePhrase;
  parsePhrase = raw => (isV2(raw) ? parsePhraseV2(raw) : baseParsePhrase(raw));

  const rowV2 = (kind, n, a, b) => `
    <div class="v2row" data-kind="${kind}">
      <span class="vnum">${n}</span>
      <input class="v2-a" value="${escHTML(a)}" placeholder="${kind === "similar" ? "成語" : "例句"}">
      <input class="v2-b" value="${escHTML(b)}" placeholder="${kind === "similar" ? "意思" : "說明"}">
      <small class="err vrow-err"></small>
    </div>`;

  function formV2HTML(p) {
    const f = (id, label, val, area, rows) => `<label class="lbl">${label}</label>` +
      (area ? `<textarea id="${id}" rows="${rows}">${escHTML(val)}</textarea>` : `<input id="${id}" value="${escHTML(val)}">`) +
      `<small class="err" data-err="${id}"></small>`;
    const sim = (p.similar || []).map((x, i) => rowV2("similar", i + 1, x.word || "", x.meaning || "")).join("");
    const exs = (p.examples || []).map((x, i) => rowV2("examples", i + 1, x.zh || "", x.note || "")).join("");
    return f("pf2_phrase", "一、成語", p.phrase || "")
      + f("pf2_pinyin", "拼音（已自動產生，請檢查）", p.pinyin || "")
      + f("pf2_zh", "二、簡單解釋", p.explanation_zh || "", true, 4)
      + f("pf2_story", "三、成語故事（每一段一行）", p.story || "", true, 8)
      + `<label class="lbl">四、相似成語及其意思（不要的列把兩格清空）</label>
         <div id="v2similar">${sim}</div>
         <button class="btn ghost" data-v2add="similar">＋ 新增一列</button>`
      + `<label class="lbl">五、使用例句（句子＋說明）</label>
         <div id="v2examples">${exs}</div>
         <button class="btn ghost" data-v2add="examples">＋ 新增一列</button>`;
  }

  const basePhraseFormHTML = phraseFormHTML;
  phraseFormHTML = p => (isV2Phrase(p) ? formV2HTML(p) : basePhraseFormHTML(p));

  const rowsOf = kind => [...document.querySelectorAll(`#pForm .v2row[data-kind="${kind}"]`)];

  function readV2() {
    const val = id => $(id).value.trim();
    const pairs = kind => rowsOf(kind)
      .map(r => [r.querySelector(".v2-a").value.trim(), r.querySelector(".v2-b").value.trim()])
      .filter(([a, b]) => a || b);
    const similar = pairs("similar").map(([word, meaning]) => ({ word, meaning }));
    const examples = pairs("examples").map(([zh, note]) => ({ zh, note }));
    return {
      layout: "v2",
      phrase: val("pf2_phrase"), pinyin: val("pf2_pinyin"), pos: "",
      example: examples.length ? examples[0].zh : "",
      explanation_zh: val("pf2_zh"), explanation_en: "",
      story: val("pf2_story").split("\n").map(x => x.trim()).filter(Boolean).join("\n"),
      vocab: [], similar, examples
    };
  }

  function validateV2() {
    let bad = 0;
    const flag = (el, msg) => { el.classList.toggle("bad", !!msg); if (msg) bad++; };
    [
      ["pf2_phrase", v => !v ? "請填寫成語" : !hasZh(v) ? "成語裡至少要有一個中文字" : ""],
      ["pf2_pinyin", v => !v ? "請填寫拼音" : !isPinyin(v) ? "拼音只能有英文字母和聲調符號" : ""],
      ["pf2_zh", v => v ? "" : "請填寫簡單解釋"]
    ].forEach(([id, rule]) => {
      const el = $(id), msg = rule(el.value.trim());
      flag(el, msg);
      const e = document.querySelector(`[data-err="${id}"]`);
      if (e) e.textContent = msg;
    });
    // a row left completely empty is ignored; a half-filled row is an error
    document.querySelectorAll("#pForm .v2row").forEach(r => {
      const a = r.querySelector(".v2-a"), b = r.querySelector(".v2-b");
      const empty = !a.value.trim() && !b.value.trim();
      const ma = empty || a.value.trim() ? "" : "缺少內容";
      const mb = empty || b.value.trim() ? "" : "缺少內容";
      flag(a, ma); flag(b, mb);
      r.querySelector(".vrow-err").textContent = [ma && "第一格缺少內容", mb && "第二格缺少內容"].filter(Boolean).join("；");
    });
    $("pStatus").textContent = bad
      ? `❌ 有 ${bad} 個地方要修正（紅色欄位）。修好後紅色會自動消失。`
      : "✅ 沒有發現問題，可以按「儲存成語」。";
    return bad;
  }

  const baseReadForm = readPhraseForm;
  readPhraseForm = () => ($("pf2_phrase") ? readV2() : baseReadForm());
  const baseValidate = validatePhraseForm;
  validatePhraseForm = () => ($("pf2_phrase") ? validateV2() : baseValidate());

  // editing a phrase that was saved in the new layout
  const baseStartEdit = startEditPhrase;
  startEditPhrase = async function () {
    const p = curPhrase;
    if (!isV2Phrase(p)) return baseStartEdit();
    editingPhrase = p.code;
    setAdmin(true);
    await refreshAdmin();
    $("pHead").textContent = "編輯成語";
    $("praw").value = "";
    $("pForm").innerHTML = formV2HTML(p);
    $("pSaveBtn").textContent = "儲存修改";
    $("pSaveBtn").hidden = false;
    $("pCancelBtn").hidden = false;
    validatePhraseForm();
    $("pStatus").textContent = `正在編輯「${p.phrase}」。` + $("pStatus").textContent;
    $("phraseBox").scrollIntoView({ behavior: "smooth", block: "start" });
  };

  document.addEventListener("click", e => {
    const b = e.target.closest("[data-v2add]");
    if (!b) return;
    const kind = b.dataset.v2add;
    const box = $("v2" + kind);
    if (!box) return;
    box.insertAdjacentHTML("beforeend", rowV2(kind, box.querySelectorAll(".v2row").length + 1, "", ""));
    box.lastElementChild.querySelector(".v2-a").focus();
  });

  $("praw").placeholder =
    "貼上成語內容。新格式：一、成語：… 二、簡單解釋 三、成語故事 四、相似成語及其意思 五、使用例句（舊格式也可以）";
})();