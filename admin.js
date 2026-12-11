const LS_CATALOG_DRAFT = "em3d_admin_catalog_draft_v2";
const LS_SNAPSHOTS = "em3d_admin_snapshots_v1";
const LS_GH_TOKEN = "em3d_admin_gh_token_v1";
const LS_ORCA_STORE = "em3d_orca_admin_v1";
const LS_ADMIN_AUTH = "em3d_admin_auth_v21";
const LS_ADMIN_CREDS = "em3d_admin_creds_v21";

const DEFAULT_ADMIN_USER = "watson";
const DEFAULT_ADMIN_PASS = "123456";

const GH_REPO = "watson9898/catalogo-engenheiro-maker-3d";
const GH_FILE = "data/catalogo.json";
const REMOTE_CATALOG_URL = `https://raw.githubusercontent.com/${GH_REPO}/main/${GH_FILE}`;
const CLIENT_URL = `https://watson9898.github.io/catalogo-engenheiro-maker-3d/`;

const Calc = window.Calc;
const Parse3D = window.Parse;
const PdfGen = window.PdfGen;

let catalog = null;
let editingIndex = -1;
let editorPriceLocked = false;
let histFilter = "todos";

let qState = {
  material: "PLA",
  canal: "direto",
  fotoDataUrl: null,
  stlParsed: null,
  stlFileName: "",
  lastRes: null,
};

const $ = (id) => document.getElementById(id);

// ---------- Store (Config + History + ROI) ----------
function loadStore() {
  const defCfg = {
    ...Calc.DEFAULTS,
    filPreco: 100,
    filRolos: 1,
    filGramasRolo: 1000,
    lucroPct: 100,
    minimo: 15,
    embalagemPadrao: 0,
    investimento: 2700,
    chavePix: "(35) 99899-3135",
  };
  try {
    const raw = JSON.parse(localStorage.getItem(LS_ORCA_STORE) || "{}");
    return {
      cfg: { ...defCfg, ...(raw.cfg || {}) },
      precosKg: { PLA: 100, PETG: 95, ABS: 110, TPU: 130, ...(raw.precosKg || {}) },
      hist: Array.isArray(raw.hist) ? raw.hist : [],
      cupons: Array.isArray(raw.cupons) ? raw.cupons : Calc.DEFAULT_COUPONS.map((c) => ({ ...c })),
    };
  } catch (_) {
    return {
      cfg: defCfg,
      precosKg: { PLA: 100, PETG: 95, ABS: 110, TPU: 130 },
      hist: [],
      cupons: Calc.DEFAULT_COUPONS.map((c) => ({ ...c })),
    };
  }
}

let store = loadStore();
function saveStore() {
  localStorage.setItem(LS_ORCA_STORE, JSON.stringify(store));
}

let toastTimer = null;
function showToast(msg) {
  const el = $("toast");
  el.textContent = msg;
  el.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => (el.hidden = true), 3400);
}

// ---------- Formula Helper (Bambu Lab A1) ----------
function calcBambuA1({ gramas, horas, material = "PLA", precoKg, extras, lucroPct }) {
  const kgPrice = Number(precoKg) > 0 ? Number(precoKg) : store.precosKg[material] || 100;
  const prepMin = Number(store.cfg.preparoMin || 15);
  const ext = extras !== undefined && extras !== "" ? Number(extras) : Number(store.cfg.embalagemPadrao ?? 0);
  const lucro = lucroPct !== undefined && lucroPct !== "" ? Number(lucroPct) : Number(store.cfg.lucroPct ?? 100);

  return Calc.calcQuote(
    {
      gramas: Number(gramas) || 0,
      horas: Number(horas) || 0,
      qtd: 1,
      material,
      precoKg: kgPrice,
      horasTrabalho: prepMin / 60,
      extras: Math.max(0, ext),
      canal: "direto",
    },
    { ...store.cfg, lucroPct: Math.max(0, lucro) }
  );
}

// ---------- Auto-Backup Snapshots ----------
function saveDraftAndSnapshot(label = "Edição automática") {
  localStorage.setItem(LS_CATALOG_DRAFT, JSON.stringify(catalog));
  const snaps = JSON.parse(localStorage.getItem(LS_SNAPSHOTS) || "[]");
  snaps.unshift({
    ts: new Date().toLocaleString("pt-BR"),
    label,
    count: (catalog.produtos || []).length,
    data: JSON.stringify(catalog),
  });
  localStorage.setItem(LS_SNAPSHOTS, JSON.stringify(snaps.slice(0, 10)));
  renderSnapshots();
}

function renderSnapshots() {
  const list = $("snap-list");
  const snaps = JSON.parse(localStorage.getItem(LS_SNAPSHOTS) || "[]");
  if (!snaps.length) {
    list.innerHTML = `<div style="color:var(--ink-muted);font-size:0.8rem;">Nenhum backup automático ainda.</div>`;
    return;
  }
  list.innerHTML = "";
  snaps.forEach((s) => {
    const row = document.createElement("div");
    row.className = "snap-row";
    row.innerHTML = `
      <div><strong>${s.label}</strong><br/><span style="color:var(--ink-muted);font-size:0.72rem;">${s.ts} • ${s.count} peças</span></div>
      <button type="button" class="btn-sm">Restaurar</button>
    `;
    row.querySelector("button").onclick = () => {
      if (!confirm(`Restaurar backup de ${s.ts}?`)) return;
      catalog = JSON.parse(s.data);
      localStorage.setItem(LS_CATALOG_DRAFT, JSON.stringify(catalog));
      renderProducts();
      showToast("Backup restaurado com sucesso!");
    };
    list.appendChild(row);
  });
}

function exportBackupJson() {
  const blob = new Blob([JSON.stringify(catalog, null, 2)], { type: "application/json" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = `catalogo_backup_${new Date().toISOString().slice(0, 10)}.json`;
  a.click();
  URL.revokeObjectURL(a.href);
  showToast("Backup JSON baixado!");
}

// ---------- GitHub Sync & Publish ----------
async function syncFromCloud(silent = false) {
  try {
    if (!silent) showToast("Buscando catálogo atualizado na nuvem...");
    const res = await fetch(`${REMOTE_CATALOG_URL}?t=${Date.now()}`, { cache: "no-store" });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const remote = await res.json();
    if (!remote || !Array.isArray(remote.produtos)) throw new Error("JSON inválido");
    catalog = remote;
    saveDraftAndSnapshot("Sincronizado da nuvem");
    renderProducts();
    renderPrices();
    if (!silent) showToast(`✓ Sincronizado (${catalog.produtos.length} peças)!`);
    return true;
  } catch (err) {
    if (!silent) showToast("Falha ao sincronizar: " + err.message);
    return false;
  }
}

async function publishToGitHub() {
  const token = (localStorage.getItem(LS_GH_TOKEN) || "").trim();
  if (!token) {
    showToast("Cole seu GitHub Token na aba Ajustes para publicar!");
    switchAdminTab("settings");
    $("gh-token")?.focus();
    return;
  }
  showToast("Publicando catálogo para os clientes...");
  try {
    const apiUrl = `https://api.github.com/repos/${GH_REPO}/contents/${GH_FILE}`;
    const getRes = await fetch(apiUrl, {
      headers: { Authorization: `Bearer ${token}`, Accept: "application/vnd.github+json" },
    });
    if (!getRes.ok) throw new Error(`Falha ao ler repositório (${getRes.status})`);
    const meta = await getRes.json();
    const jsonStr = JSON.stringify(catalog, null, 2);
    const bytes = new TextEncoder().encode(jsonStr);
    let bin = "";
    for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
    const b64 = btoa(bin);

    const putRes = await fetch(apiUrl, {
      method: "PUT",
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: "application/vnd.github+json",
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        message: "chore(admin): atualiza catalogo e precos pelo painel admin",
        content: b64,
        sha: meta.sha,
      }),
    });
    if (!putRes.ok) throw new Error(`Erro ao publicar (${putRes.status})`);
    showToast("🚀 Publicado! Os clientes já verão os novos preços!");
  } catch (err) {
    showToast("Erro ao publicar: " + err.message);
  }
}

// ---------- Products List & Editor ----------
function formatDimsText(p) {
  if (Array.isArray(p.dimensoes_mm) && p.dimensoes_mm.length === 3) {
    const [w, d, h] = p.dimensoes_mm.map((v) => (Number(v) / 10).toFixed(1).replace(".", ","));
    return `${w}×${d}×${h} cm`;
  }
  if (p.altura_mm) {
    return `${(Number(p.altura_mm) / 10).toFixed(1).replace(".", ",")} cm alt.`;
  }
  return "";
}

function renderProducts() {
  const q = ($("admin-search").value || "").trim().toLowerCase();
  const list = $("admin-list");
  list.innerHTML = "";
  const items = catalog?.produtos || [];
  $("admin-status").textContent = `${items.length} peças no catálogo • Bambu Lab A1 (PLA R$${store.precosKg.PLA}/kg)`;

  items.forEach((p, idx) => {
    if (q && !`${p.nome} ${p.categoria}`.toLowerCase().includes(q)) return;
    const row = document.createElement("div");
    row.className = "admin-item";
    const dims = formatDimsText(p);
    const thumb = p.render_capa || (Array.isArray(p.fotos) && p.fotos[0]) || "";
    row.innerHTML = `
      ${thumb ? `<img class="admin-thumb" src="${thumb}" alt="" loading="lazy" />` : `<div class="admin-thumb" style="display:grid;place-items:center;font-size:1.1rem;">📦</div>`}
      <div class="admin-item-info">
        <strong>${p.nome}</strong>
        <span>${p.categoria}${dims ? ` • ${dims}` : ""}</span>
        <span>${p.peso_g || 0}g • ${p.horas_est || 0}h • <b style="color:#4ade80">${Calc.fmtBRL(p.preco || 0)}</b></span>
      </div>
      <div class="admin-item-actions">
        <button type="button" class="btn-sm" data-act="quote" title="Abrir no Orçamento 3D">🧮</button>
        <button type="button" class="btn-sm primary" data-act="edit">Editar</button>
      </div>
    `;
    row.querySelector('[data-act="edit"]').onclick = () => openEditor(idx);
    row.querySelector('[data-act="quote"]').onclick = () => sendProductToQuote(p);
    list.appendChild(row);
  });
}

function sendProductToQuote(p) {
  switchAdminTab("quote");
  $("q-peca").value = p.nome || "";
  $("q-gramas").value = p.peso_g || "";
  const hTotal = Number(p.horas_est || 0);
  const hh = Math.floor(hTotal);
  const mm = Math.round((hTotal - hh) * 60);
  $("q-hh").value = hh || "";
  $("q-mm").value = mm || "";
  if (Array.isArray(p.dimensoes_mm) && p.dimensoes_mm.length === 3) {
    $("q-dim-l").value = (Number(p.dimensoes_mm[0]) / 10).toFixed(1);
    $("q-dim-p").value = (Number(p.dimensoes_mm[1]) / 10).toFixed(1);
    $("q-dim-a").value = (Number(p.dimensoes_mm[2]) / 10).toFixed(1);
  } else if (p.altura_mm) {
    $("q-dim-a").value = (Number(p.altura_mm) / 10).toFixed(1);
  }
  const thumb = p.render_capa || (Array.isArray(p.fotos) && p.fotos[0]) || null;
  if (thumb) setQuotePhoto(thumb, "Foto do catálogo");
  $("q-preco-manual").value = p.preco ? Number(p.preco).toFixed(2).replace(".", ",") : "";
  updateQuoteCalc();
  showToast("Peça carregada no Orçamento 3D!");
}

function parsePriceInput(value) {
  let s = String(value || "").trim();
  if (s.includes(",")) s = s.replace(/\./g, "").replace(",", ".");
  return Number(s);
}

function renderPrices() {
  const q = ($("price-search").value || "").trim().toLowerCase();
  const list = $("price-list");
  list.innerHTML = "";
  const items = catalog?.produtos || [];
  items.forEach((p, idx) => {
    if (q && !`${p.nome} ${p.categoria}`.toLowerCase().includes(q)) return;
    const row = document.createElement("div");
    row.className = "price-row";
    row.innerHTML = `
      <div class="price-row-info">
        <strong>${p.nome}</strong>
        <span>${p.categoria} • ${p.peso_g || 0}g / ${p.horas_est || 0}h</span>
      </div>
    `;
    const input = document.createElement("input");
    input.className = "price-input";
    input.type = "text";
    input.inputMode = "decimal";
    input.value = Number(p.preco || 0).toFixed(2).replace(".", ",");
    input.dataset.idx = String(idx);
    row.appendChild(input);
    list.appendChild(row);
  });
  if (!list.children.length) {
    list.innerHTML = `<div style="color:var(--ink-muted);font-size:0.8rem;">Nenhuma peça encontrada.</div>`;
  }
}

function savePrices() {
  if (!catalog) return;
  let invalid = 0;
  let changed = 0;
  document.querySelectorAll("#price-list .price-input").forEach((input) => {
    const idx = Number(input.dataset.idx);
    const value = parsePriceInput(input.value);
    if (!(value > 0)) {
      invalid++;
      input.classList.add("invalid");
      return;
    }
    input.classList.remove("invalid");
    const p = catalog.produtos[idx];
    if (p && Math.abs(Number(p.preco || 0) - value) > 1e-9) {
      p.preco = Math.round(value * 100) / 100;
      changed++;
    }
  });
  if (invalid) {
    showToast(`${invalid} preço(s) inválido(s). Corrija os campos em vermelho.`);
    return;
  }
  if (changed) saveDraftAndSnapshot("Preços atualizados (editor rápido)");
  renderProducts();
  renderPrices();
  showToast(changed ? `✓ ${changed} preço(s) salvos! Clique em Publicar p/ Clientes.` : "Nenhuma alteração de preço.");
}

function recalcAllCatalogPrices() {
  if (!catalog) return;
  if (!confirm(`Recalcular todos os preços na fórmula Bambu Lab A1 (PLA R$${store.precosKg.PLA}/kg + 100% lucro)?`)) return;
  catalog.produtos.forEach((p) => {
    const r = calcBambuA1({
      gramas: p.peso_g || 40,
      horas: p.horas_est || 2,
      material: p.material || "PLA",
      isMontavel: Boolean(p.montavel),
    });
    p.preco = r.preco;
  });
  saveDraftAndSnapshot("Recálculo em lote (100% lucro)");
  renderProducts();
  renderPrices();
  showToast("Todos os preços recalculados com 100% de lucro!");
}

// ---------- Editor Sheet (Peça + Cálculo Bambu Lab A1) ----------
function updateEditorCalc(applySuggested = false) {
  const gramas = Number($("ed-peso").value) || 0;
  const horas = Number($("ed-horas").value) || 0;
  const material = $("ed-mat").value || "PLA";
  const precoKg = Number($("ed-preco-kg").value) || 100;
  const extras = Number($("ed-extras").value) || 0;
  const lucroPct = Number($("ed-lucro-pct").value) || 0;
  const isMontavel = $("ed-montavel").checked;

  const res = calcBambuA1({ gramas, horas, material, precoKg, extras, lucroPct, isMontavel });
  $("ed-calc-custo").textContent = Calc.fmtBRL(res.custo);
  $("ed-calc-sugerido").textContent = Calc.fmtBRL(res.precoCalc);

  if (applySuggested || !editorPriceLocked) {
    $("ed-preco").value = res.precoCalc.toFixed(2);
  }

  const finalPrice = Number($("ed-preco").value) || 0;
  const realProfit = finalPrice - res.custo;
  const realPct = res.custo > 0 ? Math.round((realProfit / res.custo) * 100) : 0;
  const elReal = $("ed-lucro-real");
  elReal.style.color = realProfit >= 0 ? "#4ade80" : "#fca5a5";
  elReal.textContent = `No preço escolhido (${Calc.fmtBRL(finalPrice)}): lucro líquido de ${Calc.fmtBRL(realProfit)} (${realPct}% sobre o custo)`;
}

function openEditor(idx) {
  editingIndex = idx;
  const isNew = idx < 0;
  editorPriceLocked = !isNew;
  const p = isNew
    ? {
        id: `peca-${Date.now()}`,
        nome: "",
        categoria: "Colecionáveis Harry Potter",
        peso_g: 50,
        horas_est: 2.0,
        altura_mm: 100,
        dimensoes_mm: [80, 80, 100],
        material: "PLA",
        preco: 0,
        descricao: "",
        montavel: false,
        destaque: false,
      }
    : catalog.produtos[idx];

  $("editor-heading").textContent = isNew ? "Nova Peça no Catálogo" : "Editar Peça";
  $("ed-file-info").textContent = "Preenche peso, tempo e tamanho (L×P×A) sozinho";
  $("ed-nome").value = p.nome || "";
  $("ed-cat").value = p.categoria || "Colecionáveis Harry Potter";
  $("ed-mat").value = p.material || "PLA";
  $("ed-preco-kg").value = store.precosKg[p.material || "PLA"] || 100;

  if (Array.isArray(p.dimensoes_mm) && p.dimensoes_mm.length === 3) {
    $("ed-largura").value = (Number(p.dimensoes_mm[0]) / 10).toFixed(1);
    $("ed-prof").value = (Number(p.dimensoes_mm[1]) / 10).toFixed(1);
    $("ed-altura-cm").value = (Number(p.dimensoes_mm[2]) / 10).toFixed(1);
  } else {
    $("ed-largura").value = "";
    $("ed-prof").value = "";
    $("ed-altura-cm").value = p.altura_mm ? (Number(p.altura_mm) / 10).toFixed(1) : "10.0";
  }

  $("ed-peso").value = p.peso_g ?? 50;
  $("ed-horas").value = p.horas_est ?? 2.0;
  $("ed-extras").value = store.cfg.embalagemPadrao ?? 6;
  $("ed-lucro-pct").value = store.cfg.lucroPct ?? 100;
  $("ed-preco").value = p.preco || "";
  $("ed-destaque").checked = Boolean(p.destaque);
  $("ed-montavel").checked = Boolean(p.montavel);
  $("ed-desc").value = p.descricao || "";
  $("btn-ed-delete").hidden = isNew;
  $("editor-sheet").hidden = false;
  updateEditorCalc(isNew);
}

function closeEditor() {
  $("editor-sheet").hidden = true;
}

// ---------- Orçamento 3D Tab ----------
function setQuotePhoto(dataUrl, label = "Imagem pronta para o PDF") {
  qState.fotoDataUrl = dataUrl || null;
  const thumb = $("q-foto-thumb");
  if (qState.fotoDataUrl) {
    thumb.innerHTML = `<img src="${qState.fotoDataUrl}" alt="Peça" />`;
    $("q-foto-tx").textContent = label;
    $("q-foto-rem").hidden = false;
  } else {
    thumb.innerHTML = `<span>Sem foto</span>`;
    $("q-foto-tx").textContent = "Automática do .3MF ou escolha da galeria";
    $("q-foto-rem").hidden = true;
  }
}

function updateQuoteCalc() {
  const hh = Number($("q-hh").value) || 0;
  const mm = Number($("q-mm").value) || 0;
  const horas = hh + mm / 60;
  const gramas = Calc.parseNum($("q-gramas").value);
  const qtd = Math.max(1, Math.round(Calc.parseNum($("q-qtd").value) || 1));
  const prepMin = Calc.parseNum($("q-trab").value);
  const extras = Calc.parseNum($("q-extras").value);
  const precoKg = Calc.parseNum($("q-preco-kg").value) || store.precosKg[qState.material] || 100;
  const lucroPct = Number($("q-lucro").value);
  const cupomObj = Calc.findCoupon($("q-cupom").value, store.cupons);
  const manual = Calc.parseNum($("q-preco-manual").value);

  $("q-lucro-tx").textContent = `${lucroPct}%`;
  const mPct = lucroPct > 0 ? Math.round((lucroPct / (100 + lucroPct)) * 100) : 0;
  $("q-margem-tx").textContent = `(margem ${mPct}%)`;

  const res = Calc.calcQuote(
    {
      gramas,
      horas,
      qtd,
      material: qState.material,
      precoKg,
      horasTrabalho: prepMin / 60,
      extras,
      canal: qState.canal,
      cupomObj,
      precoManual: manual,
    },
    { ...store.cfg, lucroPct }
  );
  qState.lastRes = { ...res, gramas, horas, qtd, precoKg };

  $("q-res-preco").textContent = Calc.fmtBRL(res.preco);
  $("q-res-unit").textContent = qtd > 1 ? `${Calc.fmtBRL(res.preco / qtd)} por unidade` : "";
  $("q-res-lucro").textContent = Calc.fmtBRL(res.lucro);
  $("q-res-lucro").style.color = res.lucro >= 0 ? "#4ade80" : "#fca5a5";
  const pctReal = res.custo > 0 ? Math.round((res.lucro / res.custo) * 100) : 0;
  $("q-res-ganho").textContent = res.custo > 0 ? `${pctReal}% sobre custo` : "";
  $("q-res-custo").textContent = Calc.fmtBRL(res.custo);

  const itensEl = $("q-res-itens");
  itensEl.innerHTML = res.itens
    .map((i) => `<div class="cost-line"><span>${i.nome}</span><b>${Calc.fmtBRL(i.valor)}</b></div>`)
    .join("");

  const merc = Calc.marketBenchmark(gramas, horas, qtd, res.preco);
  const mEl = $("q-mercado");
  if (merc) {
    mEl.hidden = false;
    mEl.innerHTML = `<b style="color:#fff;">${merc.label}</b> (faixa BR: ${Calc.fmtBRL(merc.baixo)} a ${Calc.fmtBRL(merc.alto)}) — ${merc.dica}`;
  } else {
    mEl.hidden = true;
  }
}

async function handle3DFile(file, target = "quote") {
  if (!file || !Parse3D) return;
  const infoEl = target === "quote" ? $("q-file-info") : $("ed-file-info");
  infoEl.textContent = "Lendo arquivo 3D...";
  try {
    const infill = target === "quote" ? Number($("q-infill").value) || 15 : 15;
    const mat = target === "quote" ? qState.material : $("ed-mat").value || "PLA";
    const parsed = await Parse3D.readPrintFile(file, { infillPct: infill, material: mat });
    const baseName = file.name.replace(/\.(gcode\.3mf|3mf|stl|gcode)$/i, "").replace(/[_-]+/g, " ").trim();
    const dims = parsed.dim || parsed.dimensoes;
    const previewUrl = parsed.previewDataUrl || parsed.preview;
    const isStl = parsed.origem === "stl" || parsed.isStl;

    if (target === "quote") {
      qState.stlParsed = parsed;
      qState.stlFileName = file.name;
      if (parsed.gramas) $("q-gramas").value = parsed.gramas.toFixed(1);
      if (parsed.horas) {
        const hh = Math.floor(parsed.horas);
        const mm = Math.round((parsed.horas - hh) * 60);
        $("q-hh").value = hh;
        $("q-mm").value = mm;
      }
      if (dims) {
        $("q-dim-l").value = (dims.x / 10).toFixed(1);
        $("q-dim-p").value = (dims.y / 10).toFixed(1);
        $("q-dim-a").value = (dims.z / 10).toFixed(1);
        $("q-stl-dim").value = `${(dims.x / 10).toFixed(1)}×${(dims.y / 10).toFixed(1)}×${(dims.z / 10).toFixed(1)} cm`;
      }
      $("q-stl-opts").hidden = !isStl;
      if (!$("q-peca").value.trim()) $("q-peca").value = baseName;
      if (previewUrl) setQuotePhoto(previewUrl, "Prévia extraída do arquivo");
      infoEl.textContent = `✓ ${file.name} (${parsed.gramas?.toFixed(1) || 0}g • ${parsed.horas?.toFixed(1) || 0}h)`;
      updateQuoteCalc();
    } else {
      if (parsed.gramas) $("ed-peso").value = parsed.gramas.toFixed(1);
      if (parsed.horas) $("ed-horas").value = parsed.horas.toFixed(2);
      if (dims) {
        $("ed-largura").value = (dims.x / 10).toFixed(1);
        $("ed-prof").value = (dims.y / 10).toFixed(1);
        $("ed-altura-cm").value = (dims.z / 10).toFixed(1);
      }
      if (!$("ed-nome").value.trim()) $("ed-nome").value = baseName;
      infoEl.textContent = `✓ ${file.name} (${parsed.gramas?.toFixed(1) || 0}g • ${parsed.horas?.toFixed(1) || 0}h)`;
      editorPriceLocked = false;
      updateEditorCalc(true);
    }
    showToast("Arquivo 3D lido com sucesso!");
  } catch (err) {
    infoEl.textContent = err.message || "Erro ao ler arquivo 3D";
    showToast(err.message || "Erro ao ler arquivo");
  }
}

function buildQuoteText() {
  const peca = $("q-peca").value.trim() || "Peça 3D Personalizada";
  const cli = $("q-cliente").value.trim();
  const qtd = Math.max(1, Math.round(Calc.parseNum($("q-qtd").value) || 1));
  const prazo = $("q-prazo").value || "3";
  const pix = store.cfg.chavePix || "(35) 99899-3135";
  const l = $("q-dim-l").value, p = $("q-dim-p").value, a = $("q-dim-a").value;
  const dims = l && p && a ? `\n📏 Tamanho: ${l} × ${p} × ${a} cm` : "";
  const preco = qState.lastRes ? Calc.fmtBRL(qState.lastRes.preco) : "R$ 0,00";

  return `${cli ? `Olá, ${cli}! ` : ""}Segue o orçamento da sua impressão 3D (*Engenheiro Maker 3D*):

📦 *Peça:* ${peca} (${qtd}x)
🧵 *Material:* ${qState.material}${dims}
⏱ *Prazo:* ${prazo} dia(s) útil(eis)
💰 *Valor:* *${preco}*
🔑 *Pix:* ${pix}

Qualquer dúvida, estou à disposição!`;
}

async function generateQuotePdf() {
  if (!PdfGen) return showToast("Gerador de PDF indisponível.");
  const peca = $("q-peca").value.trim() || "Peça 3D Personalizada";
  const cli = $("q-cliente").value.trim() || "Cliente";
  const res = qState.lastRes || { preco: 0, qtd: 1 };
  const l = $("q-dim-l").value, p = $("q-dim-p").value, a = $("q-dim-a").value;
  const dimensoes = l && p && a ? `${l} × ${p} × ${a} cm` : "";

  const canvas = document.createElement("canvas");
  canvas.width = 1240;
  canvas.height = 1754;
  const ctx = canvas.getContext("2d");
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, canvas.width, canvas.height);

  ctx.fillStyle = "#0f172a";
  ctx.fillRect(0, 0, canvas.width, 210);
  ctx.fillStyle = "#ff6b2b";
  ctx.font = "bold 46px sans-serif";
  ctx.fillText("ENGENHEIRO MAKER 3D", 70, 95);
  ctx.fillStyle = "#cbd5e1";
  ctx.font = "28px sans-serif";
  ctx.fillText("Orçamento de Impressão 3D • @EngenheiroMaker3D", 70, 148);

  let y = 290;
  ctx.fillStyle = "#0f172a";
  ctx.font = "bold 36px sans-serif";
  ctx.fillText(`Cliente: ${cli}`, 70, y);
  y += 55;
  ctx.font = "32px sans-serif";
  ctx.fillText(`Peça: ${peca} (${res.qtd || 1}x)`, 70, y);
  y += 48;
  ctx.fillText(`Material: ${qState.material}`, 70, y);
  if (dimensoes) {
    y += 48;
    ctx.fillText(`Dimensões: ${dimensoes}`, 70, y);
  }
  y += 48;
  ctx.fillText(`Prazo de produção: ${$("q-prazo").value || 3} dia(s)`, 70, y);

  if (qState.fotoDataUrl) {
    try {
      const img = await new Promise((resolve, reject) => {
        const im = new Image();
        im.onload = () => resolve(im);
        im.onerror = reject;
        im.src = qState.fotoDataUrl;
      });
      const boxW = 540, boxH = 540;
      const scale = Math.min(boxW / img.width, boxH / img.height);
      const dw = img.width * scale, dh = img.height * scale;
      ctx.drawImage(img, 70, y + 40, dw, dh);
      y += dh + 80;
    } catch (_) {
      y += 40;
    }
  } else {
    y += 60;
  }

  ctx.fillStyle = "#f8fafc";
  ctx.fillRect(70, y, 1100, 190);
  ctx.strokeStyle = "#ff6b2b";
  ctx.lineWidth = 4;
  ctx.strokeRect(70, y, 1100, 190);
  ctx.fillStyle = "#0f172a";
  ctx.font = "bold 54px sans-serif";
  ctx.fillText(`Valor Total: ${Calc.fmtBRL(res.preco)}`, 110, y + 85);
  ctx.font = "30px sans-serif";
  ctx.fillStyle = "#475569";
  ctx.fillText(`Chave Pix: ${store.cfg.chavePix || "(35) 99899-3135"}`, 110, y + 145);

  const bytes = PdfGen.canvasToPdfBytes(canvas);
  const blob = new Blob([bytes], { type: "application/pdf" });
  const aEl = document.createElement("a");
  aEl.href = URL.createObjectURL(blob);
  aEl.download = `Orcamento_${peca.replace(/[^a-z0-9]/gi, "_")}.pdf`;
  aEl.click();
  URL.revokeObjectURL(aEl.href);
  showToast("PDF do orçamento gerado!");
}

function saveQuoteToHistory() {
  if (!qState.lastRes) updateQuoteCalc();
  const r = qState.lastRes;
  const item = {
    id: `q-${Date.now()}`,
    ts: new Date().toLocaleString("pt-BR"),
    peca: $("q-peca").value.trim() || "Peça 3D",
    cliente: $("q-cliente").value.trim() || "Cliente",
    material: qState.material,
    gramas: r.gramas || 0,
    horas: r.horas || 0,
    preco: r.preco || 0,
    custo: r.custo || 0,
    lucro: r.lucro || 0,
    vendido: false,
  };
  store.hist.unshift(item);
  saveStore();
  renderHistory();
  showToast("Orçamento salvo no Histórico!");
}

function saveQuoteToCatalog() {
  if (!qState.lastRes) updateQuoteCalc();
  const nome = $("q-peca").value.trim();
  if (!nome) {
    showToast("Digite o nome da peça antes de salvar no catálogo.");
    $("q-peca").focus();
    return;
  }
  const r = qState.lastRes;
  const l = (Number($("q-dim-l").value) || 8) * 10;
  const p = (Number($("q-dim-p").value) || 8) * 10;
  const a = (Number($("q-dim-a").value) || 10) * 10;

  const newProd = {
    id: `peca-${Date.now()}`,
    nome,
    categoria: "Personalizados & Presentes",
    material: qState.material,
    peso_g: Math.round((r.gramas || 0) * 10) / 10,
    horas_est: Math.round((r.horas || 0) * 100) / 100,
    altura_mm: a,
    dimensoes_mm: [l, p, a],
    preco: r.preco || 15,
    descricao: `Peça em ${qState.material} (${(l / 10).toFixed(1)}×${(p / 10).toFixed(1)}×${(a / 10).toFixed(1)} cm).`,
    montavel: false,
    modelo_3d: "",
    fotos: qState.fotoDataUrl && qState.fotoDataUrl.startsWith("http") ? [qState.fotoDataUrl] : [],
  };
  catalog.produtos.unshift(newProd);
  saveDraftAndSnapshot(`Orçamento → Catálogo: ${nome.slice(0, 24)}`);
  renderProducts();
  showToast("Peça adicionada ao Catálogo! Clique em Publicar p/ Clientes.");
}

// ---------- History & ROI ----------
function renderHistory() {
  const invest = Number(store.cfg.investimento) || 2700;
  const sold = store.hist.filter((h) => h.vendido);
  const recovered = sold.reduce((s, h) => s + (Number(h.lucro) || 0), 0);
  const pct = Math.min(100, Math.round((recovered / Math.max(1, invest)) * 100));

  $("roi-val").textContent = Calc.fmtBRL(recovered);
  $("roi-tot").textContent = Calc.fmtBRL(invest);
  $("roi-bar").style.width = `${pct}%`;
  $("roi-tx").textContent = `${sold.length} venda(s) confirmada(s) • ${pct}% do investimento recuperado`;

  const list = $("hist-list");
  const filtered = store.hist.filter((h) => {
    if (histFilter === "vendido") return h.vendido;
    if (histFilter === "pendente") return !h.vendido;
    return true;
  });

  if (!filtered.length) {
    list.innerHTML = `<div style="color:var(--ink-muted);font-size:0.82rem;padding:12px 0;">Nenhum orçamento neste filtro ainda.</div>`;
    return;
  }

  list.innerHTML = "";
  filtered.forEach((h) => {
    const row = document.createElement("div");
    row.className = "hist-item";
    row.innerHTML = `
      <div class="hist-top">
        <div>
          <strong style="font-size:0.88rem;">${h.peca}</strong>
          <div style="font-size:0.74rem;color:var(--ink-muted);">${h.cliente} • ${h.ts} • ${h.material} (${h.gramas}g)</div>
        </div>
        <span class="${h.vendido ? "badge-sold" : "badge-pend"}">${h.vendido ? "✓ Vendido" : "Pendente"}</span>
      </div>
      <div style="display:flex;justify-content:space-between;align-items:center;font-size:0.82rem;">
        <span>Venda: <b style="color:#fff;">${Calc.fmtBRL(h.preco)}</b> • Lucro: <b style="color:#4ade80;">${Calc.fmtBRL(h.lucro)}</b></span>
        <div style="display:flex;gap:6px;">
          <button type="button" class="btn-sm ${h.vendido ? "" : "green"}" data-act="toggle">${h.vendido ? "Desmarcar" : "✓ Vendido"}</button>
          <button type="button" class="btn-sm danger" data-act="del">🗑</button>
        </div>
      </div>
    `;
    row.querySelector('[data-act="toggle"]').onclick = () => {
      h.vendido = !h.vendido;
      saveStore();
      renderHistory();
    };
    row.querySelector('[data-act="del"]').onclick = () => {
      store.hist = store.hist.filter((x) => x.id !== h.id);
      saveStore();
      renderHistory();
    };
    list.appendChild(row);
  });
}

// ---------- Settings ----------
function loadSettingsUI() {
  $("gh-token").value = localStorage.getItem(LS_GH_TOKEN) || "";
  $("cfg-pla-kg").value = store.precosKg.PLA ?? 100;
  $("cfg-lucro-pct").value = store.cfg.lucroPct ?? 100;
  $("cfg-emb").value = store.cfg.embalagemPadrao ?? 6;
  $("cfg-hora-trab").value = store.cfg.valorHora ?? 20;
  $("cfg-kwh").value = store.cfg.tarifaKwh ?? 0.95;
  $("cfg-falha").value = store.cfg.falhaPct ?? 10;
  $("cfg-imp-preco").value = store.cfg.impPreco ?? 2500;
  $("cfg-invest").value = store.cfg.investimento ?? 2700;
  $("cfg-pix").value = store.cfg.chavePix ?? "(35) 99899-3135";
  $("cfg-min").value = store.cfg.minimo ?? 15;
}

function saveSettingsFromUI() {
  const pla = Calc.parseNum($("cfg-pla-kg").value) || 100;
  store.precosKg.PLA = pla;
  store.cfg.filPreco = pla;
  store.cfg.filRolos = 1;
  store.cfg.filGramasRolo = 1000;
  store.cfg.lucroPct = Number($("cfg-lucro-pct").value) || 100;
  store.cfg.embalagemPadrao = Calc.parseNum($("cfg-emb").value);
  store.cfg.valorHora = Calc.parseNum($("cfg-hora-trab").value) || 20;
  store.cfg.tarifaKwh = Calc.parseNum($("cfg-kwh").value) || 0.95;
  store.cfg.falhaPct = Number($("cfg-falha").value) || 10;
  store.cfg.impPreco = Calc.parseNum($("cfg-imp-preco").value) || 2500;
  store.cfg.investimento = Calc.parseNum($("cfg-invest").value) || 2700;
  store.cfg.chavePix = $("cfg-pix").value.trim() || "(35) 99899-3135";
  store.cfg.minimo = Calc.parseNum($("cfg-min").value) || 15;
  saveStore();
  $("q-preco-kg").value = pla.toFixed(2).replace(".", ",");
  $("q-lucro").value = store.cfg.lucroPct;
  updateQuoteCalc();
  renderHistory();
  showToast("Configurações da Bambu Lab A1 salvas!");
}

// ---------- Navigation & Boot ----------
function switchAdminTab(tab) {
  document.querySelectorAll(".dock-btn").forEach((b) => b.classList.toggle("active", b.dataset.atab === tab));
  $("tab-products").hidden = tab !== "products";
  $("tab-quote").hidden = tab !== "quote";
  $("tab-prices").hidden = tab !== "prices";
  $("tab-history").hidden = tab !== "history";
  $("tab-settings").hidden = tab !== "settings";
  if (tab === "prices") renderPrices();
  if (tab === "history") renderHistory();
  if (tab === "quote") updateQuoteCalc();
}

async function bootAdmin() {
  loadSettingsUI();

  const draft = localStorage.getItem(LS_CATALOG_DRAFT);
  if (draft) {
    try {
      catalog = JSON.parse(draft);
    } catch (_) {}
  }
  if (!catalog) {
    try {
      const res = await fetch("./data/catalogo.json");
      catalog = await res.json();
      saveDraftAndSnapshot("Catálogo inicial carregado");
    } catch (_) {
      catalog = { loja_nome: "Engenheiro Maker 3D", produtos: [] };
    }
  }

  renderProducts();
  renderSnapshots();
  renderHistory();
  updateQuoteCalc();
}

// ---------- Event Listeners ----------
document.querySelectorAll(".dock-btn").forEach((b) =>
  b.addEventListener("click", () => switchAdminTab(b.dataset.atab))
);

$("admin-search").addEventListener("input", renderProducts);
$("btn-new-product").onclick = () => openEditor(-1);
$("btn-recalc-all").onclick = recalcAllCatalogPrices;
$("btn-sync-cloud").onclick = () => syncFromCloud(false);
$("btn-publish-gh").onclick = publishToGitHub;

$("price-search").addEventListener("input", renderPrices);
$("btn-save-prices").onclick = savePrices;
$("btn-recalc-prices").onclick = recalcAllCatalogPrices;
$("btn-publish-prices").onclick = publishToGitHub;

$("btn-close-editor").onclick = closeEditor;
$("editor-scrim").onclick = closeEditor;
$("ed-file").addEventListener("change", (e) => handle3DFile(e.target.files?.[0], "editor"));

["ed-peso", "ed-horas", "ed-mat", "ed-preco-kg", "ed-extras", "ed-lucro-pct", "ed-montavel"].forEach((id) => {
  $(id).addEventListener("input", () => updateEditorCalc(false));
  $(id).addEventListener("change", () => {
    if (id === "ed-mat") $("ed-preco-kg").value = store.precosKg[$("ed-mat").value] || 100;
    updateEditorCalc(false);
  });
});

$("ed-preco").addEventListener("input", () => {
  editorPriceLocked = true;
  updateEditorCalc(false);
});

$("btn-ed-calc").onclick = () => {
  editorPriceLocked = false;
  updateEditorCalc(true);
  showToast("Preço sugerido (100% lucro) aplicado!");
};

$("editor-form").addEventListener("submit", (e) => {
  e.preventDefault();
  const lCm = Number($("ed-largura").value) || 0;
  const pCm = Number($("ed-prof").value) || 0;
  const aCm = Number($("ed-altura-cm").value) || 10;

  const data = {
    nome: $("ed-nome").value.trim(),
    categoria: $("ed-cat").value.trim() || "Personalizados & Presentes",
    material: $("ed-mat").value || "PLA",
    peso_g: Number($("ed-peso").value) || 0,
    horas_est: Number($("ed-horas").value) || 0,
    altura_mm: Math.round(aCm * 10),
    dimensoes_mm: lCm > 0 && pCm > 0 ? [Math.round(lCm * 10), Math.round(pCm * 10), Math.round(aCm * 10)] : undefined,
    preco: Number($("ed-preco").value) || 15,
    destaque: $("ed-destaque").checked,
    montavel: $("ed-montavel").checked,
    descricao: $("ed-desc").value.trim(),
  };
  if (!data.dimensoes_mm) delete data.dimensoes_mm;

  if (editingIndex < 0) {
    catalog.produtos.unshift({ id: `peca-${Date.now()}`, modelo_3d: "", fotos: [], ...data });
    saveDraftAndSnapshot(`Adicionou: ${data.nome.slice(0, 28)}`);
  } else {
    Object.assign(catalog.produtos[editingIndex], data);
    saveDraftAndSnapshot(`Editou: ${data.nome.slice(0, 28)}`);
  }
  closeEditor();
  renderProducts();
  showToast("Peça salva! Clique em Publicar p/ Clientes para atualizar a loja.");
});

$("btn-ed-delete").onclick = () => {
  if (editingIndex < 0) return;
  const p = catalog.produtos[editingIndex];
  if (!confirm(`Excluir "${p.nome}" do catálogo?`)) return;
  catalog.produtos.splice(editingIndex, 1);
  saveDraftAndSnapshot(`Excluiu: ${p.nome.slice(0, 28)}`);
  closeEditor();
  renderProducts();
  showToast("Peça excluída (restaurável na aba Ajustes).");
};

// Quote tab events
$("q-file").addEventListener("change", (e) => handle3DFile(e.target.files?.[0], "quote"));
$("q-infill").addEventListener("change", () => {
  const f = $("q-file").files?.[0];
  if (f) handle3DFile(f, "quote");
});
$("q-foto-input").addEventListener("change", (e) => {
  const f = e.target.files?.[0];
  if (!f) return;
  const r = new FileReader();
  r.onload = () => setQuotePhoto(String(r.result), f.name);
  r.readAsDataURL(f);
});
$("q-foto-rem").onclick = () => setQuotePhoto(null);

$("q-mat-chips").querySelectorAll(".chip-btn").forEach((btn) => {
  btn.onclick = () => {
    $("q-mat-chips").querySelectorAll(".chip-btn").forEach((b) => b.classList.remove("on"));
    btn.classList.add("on");
    qState.material = btn.dataset.mat;
    $("q-preco-kg").value = (store.precosKg[qState.material] || 100).toFixed(2).replace(".", ",");
    updateQuoteCalc();
  };
});

$("q-canal-chips").querySelectorAll(".chip-btn").forEach((btn) => {
  btn.onclick = () => {
    $("q-canal-chips").querySelectorAll(".chip-btn").forEach((b) => b.classList.remove("on"));
    btn.classList.add("on");
    qState.canal = btn.dataset.ch;
    updateQuoteCalc();
  };
});

["q-preco-kg", "q-gramas", "q-hh", "q-mm", "q-qtd", "q-trab", "q-extras", "q-cupom", "q-lucro", "q-preco-manual"].forEach(
  (id) => {
    $(id).addEventListener("input", updateQuoteCalc);
  }
);

$("q-btn-reset-preco").onclick = () => {
  $("q-preco-manual").value = "";
  updateQuoteCalc();
};

$("q-btn-pdf").onclick = generateQuotePdf;
$("q-btn-zap").onclick = () => {
  const fone = ($("q-fone").value || "").replace(/\D/g, "");
  const msg = encodeURIComponent(buildQuoteText());
  const url = fone ? `https://wa.me/55${fone}?text=${msg}` : `https://wa.me/?text=${msg}`;
  window.open(url, "_blank");
};
$("q-btn-copy").onclick = async () => {
  try {
    await navigator.clipboard.writeText(buildQuoteText());
    showToast("Texto do orçamento copiado!");
  } catch (_) {}
};
$("q-btn-save-hist").onclick = saveQuoteToHistory;
$("q-btn-save-cat").onclick = saveQuoteToCatalog;
$("q-btn-clear").onclick = () => {
  ["q-gramas", "q-hh", "q-mm", "q-dim-l", "q-dim-p", "q-dim-a", "q-peca", "q-cliente", "q-fone", "q-cupom", "q-preco-manual"].forEach(
    (id) => ($(id).value = "")
  );
  $("q-qtd").value = "1";
  $("q-trab").value = String(store.cfg.preparoMin || 15);
  $("q-extras").value = String(store.cfg.embalagemPadrao ?? 6);
  $("q-stl-opts").hidden = true;
  $("q-file-info").textContent = "Preenche peso, tempo, tamanho (L×P×A) e foto automaticamente";
  setQuotePhoto(null);
  updateQuoteCalc();
};

// History filters
$("hist-filters").querySelectorAll(".chip-btn").forEach((btn) => {
  btn.onclick = () => {
    $("hist-filters").querySelectorAll(".chip-btn").forEach((b) => b.classList.remove("on"));
    btn.classList.add("on");
    histFilter = btn.dataset.f;
    renderHistory();
  };
});

// Settings & Backup
$("btn-save-token").onclick = () => {
  localStorage.setItem(LS_GH_TOKEN, $("gh-token").value.trim());
  showToast("Token salvo neste aparelho!");
};
$("btn-publish-gh-2").onclick = publishToGitHub;
$("btn-save-cfg").onclick = saveSettingsFromUI;
$("btn-export-json").onclick = exportBackupJson;
$("btn-copy-client-link").onclick = async () => {
  try {
    await navigator.clipboard.writeText(CLIENT_URL);
    showToast("Link dos clientes copiado!");
  } catch (_) {}
};

$("input-import-json").addEventListener("change", (e) => {
  const file = e.target.files?.[0];
  if (!file) return;
  const reader = new FileReader();
  reader.onload = () => {
    try {
      const parsed = JSON.parse(String(reader.result));
      if (!Array.isArray(parsed.produtos)) throw new Error("Arquivo inválido");
      catalog = parsed;
      saveDraftAndSnapshot("Restaurado de arquivo JSON");
      renderProducts();
      showToast(`Backup importado (${catalog.produtos.length} peças)!`);
    } catch (err) {
      showToast("Erro ao importar: " + err.message);
    }
  };
  reader.readAsText(file);
});

// ---------- Auth Gate (watson / 123456) ----------
function getAdminCreds() {
  try {
    const raw = JSON.parse(localStorage.getItem(LS_ADMIN_CREDS) || "null");
    if (raw && raw.user && raw.pass) return raw;
  } catch (_) {}
  return { user: DEFAULT_ADMIN_USER, pass: DEFAULT_ADMIN_PASS };
}

function isAdminLoggedIn() {
  return sessionStorage.getItem(LS_ADMIN_AUTH) === "ok" || localStorage.getItem(LS_ADMIN_AUTH) === "ok";
}

function unlockAdminUI() {
  const loginEl = $("login-screen");
  const appEl = $("admin-app");
  if (loginEl) loginEl.hidden = true;
  if (appEl) appEl.hidden = false;
  bootAdmin();
}

function lockAdminUI() {
  sessionStorage.removeItem(LS_ADMIN_AUTH);
  localStorage.removeItem(LS_ADMIN_AUTH);
  const loginEl = $("login-screen");
  const appEl = $("admin-app");
  if (appEl) appEl.hidden = true;
  if (loginEl) loginEl.hidden = false;
  if ($("login-pass")) $("login-pass").value = "";
}

function initAdminAuth() {
  const form = $("login-form");
  const errEl = $("login-err");
  if (form) {
    form.addEventListener("submit", (e) => {
      e.preventDefault();
      const creds = getAdminCreds();
      const typedUser = ($("login-user")?.value || "").trim().toLowerCase();
      const typedPass = ($("login-pass")?.value || "").trim();
      const validUsers = [creds.user.toLowerCase(), "watson", "watson vitor", "watson lopes"];
      if (validUsers.includes(typedUser) && typedPass === creds.pass) {
        if (errEl) errEl.hidden = true;
        sessionStorage.setItem(LS_ADMIN_AUTH, "ok");
        if ($("login-remember")?.checked) {
          localStorage.setItem(LS_ADMIN_AUTH, "ok");
        }
        unlockAdminUI();
      } else {
        if (errEl) {
          errEl.textContent = "Usuário ou senha incorretos. Use seu nome (watson) e senha 123456.";
          errEl.hidden = false;
        }
      }
    });
  }
  const forgotBtn = $("btn-forgot-pass");
  if (forgotBtn) {
    forgotBtn.onclick = () => {
      if (!confirm("Redefinir acesso para o padrão (usuário: watson / senha: 123456)?")) return;
      localStorage.removeItem(LS_ADMIN_CREDS);
      if ($("login-user")) $("login-user").value = DEFAULT_ADMIN_USER;
      if ($("login-pass")) $("login-pass").value = "";
      showToast("Acesso redefinido: watson / 123456");
    };
  }
  const logoutBtn = $("btn-admin-logout");
  if (logoutBtn) {
    logoutBtn.onclick = () => {
      lockAdminUI();
      showToast("Sessão encerrada.");
    };
  }

  if (isAdminLoggedIn()) {
    unlockAdminUI();
  } else {
    lockAdminUI();
  }
}

initAdminAuth();
