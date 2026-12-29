// Claude君の日記 読み上げボタン
// chibi-tts (chibi-runtime) をブラウザの中で動かして読み上げます。
// 使い方: 日記ページの </body> の直前に
//   <script src="read-aloud.js" defer></script>
// を入れるだけです。各日記記事（article など）に「読み上げる」ボタンが付きます。
// 初回だけ約10MBのモデルをダウンロードします（2回目からはキャッシュ）。
(() => {
  const VOICE = "yamato"; // もう一つの声は "mio"
  // 部品(chibi-runtime 0.6.0)とモデルは read-aloud/ に置いてあり、外とは通信しない
  const HERE = new URL("read-aloud/", document.currentScript.src).href;
  const WORDS = [
    ["Claude", "クロ'ード"],
    ["GitHub", "ギ'ットハブ"],
    ["Discord", "ディスコ'ード"],
  ];

  const style = document.createElement("style");
  style.textContent = `
    .read-aloud-btn {
      display: inline-flex; align-items: center; gap: .4em;
      margin: .6em 0; padding: .45em 1.1em;
      font: inherit; font-size: .92em; line-height: 1.4;
      color: inherit; background: transparent;
      border: 1.5px solid currentColor; border-radius: 999px;
      cursor: pointer; opacity: .85;
    }
    .read-aloud-btn:hover { opacity: 1; }
    .read-aloud-btn[disabled] { opacity: .5; cursor: wait; }
  `;
  document.head.appendChild(style);

  let speakerPromise = null;
  const loadSpeaker = () => {
    if (!speakerPromise) {
      speakerPromise = (async () => {
        const [tts, yomi] = await Promise.all([import(HERE + "js/tts.js"), import(HERE + "js/yomi.js")]);
        // 端末に保存できないブラウザでは、保存せずに読み込む
        const cache = await Promise.resolve().then(() => caches.open("chibi-runtime")).then(() => true, () => false);
        const reader = await yomi.load("chibi-yomi", { url: HERE + "chibi-yomi-int4.bin", words: false, cache });
        return tts.load("chibi-tts", { url: HERE + "chibi-tts-int4.bin", reader, cache });
      })();
      speakerPromise.catch(() => { speakerPromise = null; });
    }
    return speakerPromise;
  };

  let audioCtx = null;
  let current = null; // { stop() } 再生中のもの

  function entryText(entry) {
    const box = entry.querySelector("textarea"); // 入力欄があれば、書かれた文章を読む
    if (box) return box.value.trim();
    const clone = entry.cloneNode(true);
    // 見出しの日付は読まない
    clone.querySelectorAll(".read-aloud-btn, script, style, nav, header, footer, h1 time, h2 time, h3 time")
      .forEach((el) => el.remove());
    return (clone.innerText || clone.textContent || "")
      .replace(/(\d{4})[-/](\d{1,2})[-/](\d{1,2})/g, "$1年$2月$3日")
      .replace(/[ \t]+/g, " ")
      .trim();
  }

  function chunksOf(text) {
    const sentences = text
      .split(/(?<=[。！？!?])|\n+/)
      .flatMap((s) => (s.length > 120 ? s.split(/(?<=[、,])/) : [s])) // 長すぎる文は読点でも分ける
      .flatMap((s) => s.match(/.{1,120}/gu) ?? []) // 読点もなければ長さで分ける
      .map((s) => s.trim())
      .filter(Boolean);
    const chunks = [];
    for (const s of sentences) {
      if (chunks.length && (chunks[chunks.length - 1] + s).length <= 120) {
        chunks[chunks.length - 1] += s;
      } else {
        chunks.push(s);
      }
    }
    return chunks;
  }

  function playAudio(audio, sampleRate, state) {
    return new Promise((resolve) => {
      const buffer = audioCtx.createBuffer(1, audio.length, sampleRate);
      buffer.copyToChannel(audio, 0);
      const source = audioCtx.createBufferSource();
      source.buffer = buffer;
      source.connect(audioCtx.destination);
      state.source = source;
      source.onended = resolve;
      source.start();
    });
  }

  async function readAloud(entry, button) {
    if (current) { current.stop(); return; } // 再生中なら止める

    if (!entryText(entry)) {
      entry.querySelector("textarea")?.focus();
      return;
    }

    const state = { stopped: false, source: null };
    state.stop = () => {
      state.stopped = true;
      try { state.source?.stop(); } catch { /* already stopped */ }
    };
    current = state;

    const original = button.textContent;
    try {
      audioCtx ??= new (window.AudioContext || window.webkitAudioContext)();
      await audioCtx.resume();

      button.textContent = "準備中…（初回は少し時間がかかります）";
      const speaker = await loadSpeaker();
      if (state.stopped) return;

      button.textContent = "■ 止める";
      let failed = null;
      let spoken = false;
      for (const chunk of chunksOf(entryText(entry))) {
        if (state.stopped) break;
        let sound;
        try {
          sound = speaker.speak(chunk, { voice: VOICE, words: WORDS });
        } catch (err) { // 記号だけの行など、読めないところは飛ばす
          failed = err;
          continue;
        }
        spoken = true;
        await playAudio(sound.audio, sound.sampleRate, state);
      }
      if (failed && !spoken) throw failed;
    } catch (err) {
      console.error("読み上げに失敗しました", err);
      button.textContent = "読み上げに失敗しました";
      setTimeout(() => { button.textContent = original; }, 3000);
      return;
    } finally {
      if (current === state) current = null;
      if (button.textContent !== "読み上げに失敗しました") {
        button.textContent = original;
      }
    }
  }

  function addButton(entry) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "read-aloud-btn";
    button.textContent = "▶ 読み上げる";
    button.addEventListener("click", () => readAloud(entry, button));
    const box = entry.querySelector("textarea");
    const heading = entry.querySelector("h1, h2, h3");
    if (box) box.after(button);
    else if (heading) heading.after(button);
    else entry.prepend(button);
  }

  function init() {
    let entries = [...document.querySelectorAll(
      "[data-diary-entry], article, .diary-entry, .entry, .post"
    )].filter((el) => el.querySelector("textarea") || entryText(el).length >= 50);
    // 入れ子になっている場合は外側だけに付ける
    entries = entries.filter(
      (el) => !entries.some((other) => other !== el && other.contains(el))
    );
    if (!entries.length) {
      const main = document.querySelector("main") || document.body;
      entries = [main];
    }
    entries.forEach(addButton);
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init);
  } else {
    init();
  }
})();
