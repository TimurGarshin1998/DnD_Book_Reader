const textFileEl = document.getElementById("textFile");
const imgFilesEl = document.getElementById("imgFiles");
const leftPageEl = document.getElementById("leftPage");
const rightPageEl = document.getElementById("rightPage");
const measureBoxEl = document.getElementById("measureBox");
const pageInfoEl = document.getElementById("pageInfo");
const prevBtn = document.getElementById("prevBtn");
const nextBtn = document.getElementById("nextBtn");
const repaginateBtn = document.getElementById("repaginateBtn");
const fontSelectEl = document.getElementById("fontSelect");
const exportBtn = document.getElementById("exportBtn");

let rawText = "";
let tokens = [];         // токены контента (параграфы и картинки)
let pages = [];          // массив страниц (каждая — массив токенов)
let spreadIndex = 0;     // индекс разворота (2 страницы)
const imageMap = new Map(); // filename -> objectURL

// --- утилиты ---
function escapeHtml(s) {
  return s
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;");
}

// Простейший разбор текста:
// - пустая строка = новый параграф
// - [[img:filename.png]] = вставка картинки
let bgDataUrl = null;

async function loadBackground() {
  const res = await fetch("./assets/book-bg.jpg");
  const blob = await res.blob();
  bgDataUrl = await blobToDataUrl(blob);
}

function blobToDataUrl(blob){
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(r.result);
    r.onerror = reject;
    r.readAsDataURL(blob);
  });
}

function parseToTokens(text) {
  const lines = text.replaceAll("\r\n", "\n").split("\n");
  const out = [];
  let buf = [];

  const flushParagraph = () => {
    const paragraph = buf.join(" ").trim();
    buf = [];
    if (paragraph.length) out.push({ type: "p", text: paragraph });
  };

  for (const line of lines) {
    const trimmed = line.trim();

    // картинка отдельной строкой
    const imgMatch = trimmed.match(/^\[\[img:(.+?)\]\]$/i);
    if (imgMatch) {
      flushParagraph();
      out.push({ type: "img", name: imgMatch[1].trim() });
      continue;
    }

    if (!trimmed) {
      flushParagraph();
      continue;
    }

    buf.push(trimmed);
  }
  flushParagraph();
  return out;
}

function tokenToHtml(token) {
  if (token.type === "p") {
    return `<p>${escapeHtml(token.text)}</p>`;
  }
  if (token.type === "img") {
    const url = imageMap.get(token.name);
    if (!url) {
      return `<p><em>[Картинка не найдена: ${escapeHtml(token.name)}]</em></p>`;
    }
    return `<img alt="${escapeHtml(token.name)}" src="${url}" />`;
  }
  return "";
}

function renderPage(targetEl, pageTokens) {
  targetEl.innerHTML = pageTokens.map(tokenToHtml).join("");
}

function setFont() {
  const v = fontSelectEl.value;
  const family = v === "preciosareg" ? `"Preciosa", serif` : `"Preciosa Valeria", serif`;
  leftPageEl.style.fontFamily = family;
  rightPageEl.style.fontFamily = family;
  measureBoxEl.style.fontFamily = family;
}

// Проверка, “влезло ли” содержимое в measureBox
function fits(html) {
  measureBoxEl.innerHTML = html;
  // важно: measureBoxEl имеет overflow:hidden и фиксированную высоту
  return measureBoxEl.scrollHeight <= measureBoxEl.clientHeight;
}

/**
 * Пагинация:
 * Берём токены (параграфы/картинки) и набиваем страницу до заполнения.
 * Для большого параграфа — режем по словам (бинарным поиском).
 */
function paginate(allTokens) {
  pages = [];
  let i = 0;

  while (i < allTokens.length) {
    const page = [];
    let html = "";

    while (i < allTokens.length) {
      const t = allTokens[i];

      // пробуем целиком добавить токен
      const trialHtml = html + tokenToHtml(t);

      if (fits(trialHtml)) {
        page.push(t);
        html = trialHtml;
        i++;
        continue;
      }

      // если не влазит и это параграф — попробуем порезать
      if (t.type === "p") {
        const words = t.text.split(/\s+/).filter(Boolean);
        if (words.length <= 1) {
          // совсем не лезет — сдвигаемся, чтобы не зациклиться
          // (обычно не случится при адекватных отступах/размере шрифта)
          i++;
          break;
        }

        // бинарным поиском ищем максимум слов, который влезает
        let lo = 1, hi = words.length, best = 0;
        while (lo <= hi) {
          const mid = Math.floor((lo + hi) / 2);
          const part = words.slice(0, mid).join(" ");
          const partHtml = html + tokenToHtml({ type:"p", text: part });

          if (fits(partHtml)) {
            best = mid;
            lo = mid + 1;
          } else {
            hi = mid - 1;
          }
        }

        if (best === 0) {
          // не влезло даже одно слово — значит параметры слишком жёсткие
          // всё равно двинемся дальше
          i++;
          break;
        }

        const head = words.slice(0, best).join(" ");
        const tail = words.slice(best).join(" ");

        page.push({ type:"p", text: head });
        html = html + tokenToHtml({ type:"p", text: head });

        // текущий токен заменяем на остаток и продолжаем на новой странице
        allTokens[i] = { type:"p", text: tail };
        break;
      }

      // если это картинка и не лезет — просто переносим на следующую страницу
      break;
    }

    pages.push(page);
  }
}

function renderSpread() {
  // каждый разворот = 2 страницы
  const leftIndex = spreadIndex * 2;
  const rightIndex = leftIndex + 1;

  const left = pages[leftIndex] ?? [];
  const right = pages[rightIndex] ?? [];

  renderPage(leftPageEl, left);
  renderPage(rightPageEl, right);

  const totalSpreads = Math.max(1, Math.ceil(pages.length / 2));
  pageInfoEl.textContent = `Разворот ${Math.min(spreadIndex + 1, totalSpreads)} / ${totalSpreads}`;

  prevBtn.disabled = spreadIndex <= 0;
  nextBtn.disabled = spreadIndex >= totalSpreads - 1;
}

function rebuild() {
  setFont();
  tokens = parseToTokens(rawText);
  // paginate мутирует массив токенов при разрезании параграфов — копируем
  const tokenCopy = tokens.map(t => ({...t}));
  paginate(tokenCopy);
  spreadIndex = 0;
  renderSpread();
}

// --- события ---
textFileEl.addEventListener("change", async () => {
  const file = textFileEl.files?.[0];
  if (!file) return;

  rawText = await file.text();
  rebuild();
});

imgFilesEl.addEventListener("change", async () => {
  const files = [...(imgFilesEl.files ?? [])];

  for (const f of files) {
    const dataUrl = await fileToDataUrl(f);
    imageMap.set(f.name, dataUrl); // ВАЖНО: теперь это base64
  }

  if (rawText.trim()) rebuild();
});

function fileToDataUrl(file){
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(r.result);
    r.onerror = reject;
    r.readAsDataURL(file);
  });
}

fontSelectEl.addEventListener("change", () => {
  if (rawText.trim()) rebuild();
});

repaginateBtn.addEventListener("click", () => {
  if (rawText.trim()) rebuild();
});

prevBtn.addEventListener("click", () => {
  spreadIndex = Math.max(0, spreadIndex - 1);
  renderSpread();
});

nextBtn.addEventListener("click", () => {
  const totalSpreads = Math.max(1, Math.ceil(pages.length / 2));
  spreadIndex = Math.min(totalSpreads - 1, spreadIndex + 1);
  renderSpread();
});
function generateExportHtml() {
  const family = fontSelectEl.value === "preciosareg"
    ? `"Preciosa", serif`
    : `"Preciosa Valeria", serif`;

  let pagesHtml = "";

  pages.forEach((pageTokens, index) => {
    const html = pageTokens.map(tokenToHtml).join("");

    pagesHtml += `
      <div class="page">
        <div class="page-content">
          ${html}
        </div>
      </div>
    `;
  });

  return `
<!doctype html>
<html>
<head>
<meta charset="utf-8"/>
<title>D&D Book</title>
<style>
body{
  margin:0;
  background:#111;
  display:flex;
  flex-wrap:wrap;
  justify-content:center;
  gap:20px;
  padding:30px;
}

.page{
  width:480px;
  height:640px;
  background:url("./assets/book-bg.jpg");
  background-size:cover;
  padding:90px 110px 70px;
  box-sizing:border-box;
}

.page-content{
  height:100%;
  overflow:hidden;
  font-family:${family};
  font-size:22px;
  line-height:1.25;
  color:#2b1e13;
}

.page-content img{
  max-width:100%;
  display:block;
  margin:10px auto;
}
</style>
</head>
<body>
${pagesHtml}
</body>
</html>
`;
}
exportBtn.addEventListener("click", () => {
  if (!pages.length) return;

  const html = generateExportHtml();
  const blob = new Blob([html], { type: "text/html" });
  const url = URL.createObjectURL(blob);

  const a = document.createElement("a");
  a.href = url;
  a.download = "dnd-book.html";
  a.click();

  URL.revokeObjectURL(url);
});
const exportPdfBtn = document.getElementById("exportPdfBtn");

exportPdfBtn.addEventListener("click", async () => {
  if (!pages.length) return;

  if (!bgDataUrl) {
    await loadBackground();
  }

  exportAsPdf();
});

function exportAsPdf(){
  const family = fontSelectEl.value === "preciosareg"
    ? `"Preciosa", serif`
    : `"Preciosa Valeria", serif`;

  // Собираем все страницы по одной (не разворотами) — так PDF получится ровным.
  const pagesHtml = pages.map((pageTokens, idx) => {
    const content = pageTokens.map(tokenToHtml).join("");

    return `
      <section class="print-page">
        <img class="bg" src="${bgDataUrl}" alt="bg"/>
        <div class="content" style="font-family:${family}">
          ${content}
        </div>
      </section>
    `;
  }).join("");

  const html = `
<!doctype html>
<html lang="ru">
<head>
<meta charset="utf-8"/>
<title>D&D Book PDF</title>
<style>
  /* Печать */
  @page {
    size: A4;
    margin: 0;
  }
  body{
    margin:0;
    background:#fff;
  }

  .print-page{
    position: relative;
    width: 210mm;
    height: 297mm;
    page-break-after: always;
    overflow:hidden;
  }

  /* Фон как <img> — печатается надёжнее, чем background */
  .bg{
    position:absolute;
    inset:0;
    width:100%;
    height:100%;
    object-fit: cover;
  }

  /* Контент поверх фона */
  .content{
    position:absolute;
    left:0; top:0; right:0; bottom:0;

    /* эти отступы подгоняй под свой фон */
    padding: 35mm 28mm 25mm 28mm;

    box-sizing:border-box;
    color:#2b1e13;
    font-size: 16pt;
    line-height: 1.25;
    overflow:hidden;
  }

  .content p{ margin: 0 0 10px; }
  .content img{
    max-width: 100%;
    height:auto;
    display:block;
    margin:10px auto;
    border-radius: 6px;
  }

  /* Важно: в окне печати не показываем скролл */
  @media screen {
    body{ background:#111; }
    .print-page{ margin: 12px auto; box-shadow: 0 20px 60px rgba(0,0,0,.35); }
  }
</style>
</head>
<body>
${pagesHtml}
<script>
  // Автозапуск печати
  window.onload = () => {
    window.focus();
    window.print();
  };
</script>
</body>
</html>
  `;

  const w = window.open("", "_blank");
  w.document.open();
  w.document.write(html);
  w.document.close();
}

// стартовый вид
setFont();
loadBackground();
pageInfoEl.textContent = "Загрузи текст, чтобы собрать книгу";