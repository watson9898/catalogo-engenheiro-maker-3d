import { ModalViewer } from "./viewer3d.js";

const COUNT_API = "https://countapi.mileshilliard.com/api/v1";
const LS_LIKED = "em3d_liked_v2";
const LS_RATED = "em3d_rated_v2";
const LS_STATS = "em3d_stats_cache_v2";

const state = {
  catalog: null,
  tab: "all",
  category: "Todos",
  search: "",
  activeProduct: null,
  selectedColor: null,
  savedScrollY: 0,
  likedSet: new Set(JSON.parse(localStorage.getItem(LS_LIKED) || "[]")),
  ratedMap: JSON.parse(localStorage.getItem(LS_RATED) || "{}"),
  stats: JSON.parse(localStorage.getItem(LS_STATS) || "{}"),
};

const els = {
  storeName: document.getElementById("store-name"),
  viewCatalog: document.getElementById("view-catalog"),
  viewStore: document.getElementById("view-store"),
  bottomDockWrap: document.getElementById("bottom-dock-wrap"),
  searchInput: document.getElementById("search-input"),
  categoryTabs: document.getElementById("category-tabs"),
  resultsCount: document.getElementById("results-count"),
  grid: document.getElementById("catalog-grid"),
  btnHeroMontaveis: document.getElementById("btn-hero-montaveis"),
  modal: document.getElementById("product-modal"),
  modalTitle: document.getElementById("modal-title"),
  studioSubtitle: document.getElementById("studio-subtitle"),
  victoryBanner: document.getElementById("victory-banner"),
  assemblyTray: document.getElementById("assembly-tray"),
  asmStepLabel: document.getElementById("asm-step-label"),
  asmProgress: document.getElementById("asm-progress"),
  asmProgressFill: document.getElementById("asm-progress-fill"),
  asmTip: document.getElementById("asm-tip"),
  partsTrayScroll: document.getElementById("parts-tray-scroll"),
  btnAsmSnap: document.getElementById("btn-asm-snap"),
  btnAsmAll: document.getElementById("btn-asm-all"),
  btnAsmExplode: document.getElementById("btn-asm-explode"),
  singleTray: document.getElementById("single-tray"),
  selectedColorName: document.getElementById("selected-color-name"),
  singlePriceBadge: document.getElementById("single-price-badge"),
  colorSwatches: document.getElementById("color-swatches"),
  btnSingleLike: document.getElementById("btn-single-like"),
  singleLikeNum: document.getElementById("single-like-num"),
  btnSingleDetails: document.getElementById("btn-single-details"),
  btnSingleOrder: document.getElementById("btn-single-order"),
  detailsDrawer: document.getElementById("details-drawer"),
  detailsScrim: document.getElementById("details-scrim"),
  btnOpenDetails: document.getElementById("btn-open-details"),
  btnCloseDetails: document.getElementById("btn-close-details"),
  modalCategory: document.getElementById("modal-category"),
  modalDesc: document.getElementById("modal-desc"),
  modalHeight: document.getElementById("modal-height"),
  modalPartsCount: document.getElementById("modal-parts-count"),
  modalPrice: document.getElementById("modal-price"),
  modalLikeBtn: document.getElementById("modal-like-btn"),
  modalLikeText: document.getElementById("modal-like-text"),
  modalLikeCount: document.getElementById("modal-like-count"),
  modalStars: document.getElementById("modal-stars"),
  modalRatingSummary: document.getElementById("modal-rating-summary"),
  modalIgOrder: document.getElementById("modal-ig-order"),
  btnToggleSpin: document.getElementById("btn-toggle-spin"),
  btnResetCam: document.getElementById("btn-reset-cam"),
  toast: document.getElementById("toast"),
};

const modalViewer = new ModalViewer(
  document.getElementById("modal-3d-canvas"),
  document.getElementById("modal-3d-loader")
);

function formatBRL(v) {
  return Number(v || 0).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
}

function formatSizeCm(p) {
  const h = Number(p.altura_mm || 0) / 10;
  const hStr = Math.abs(h - Math.round(h)) < 0.15 ? `${Math.round(h)} cm` : `${h.toFixed(1).replace(".", ",")} cm`;
  if (Array.isArray(p.dimensoes_mm) && p.dimensoes_mm.length === 3) {
    const [w, d, z] = p.dimensoes_mm.map((v) => (Number(v) / 10).toFixed(1).replace(".", ","));
    return `${hStr} (${w}×${d}×${z} cm)`;
  }
  return hStr;
}

let toastTimer = null;
function showToast(msg) {
  els.toast.textContent = msg;
  els.toast.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => (els.toast.hidden = true), 3000);
}

// ---------- Bulletproof Scroll Lock (iOS Safari + Android WebView) ----------
function lockBackgroundScroll() {
  state.savedScrollY = window.scrollY || document.documentElement.scrollTop || 0;
  document.documentElement.classList.add("studio-locked");
  document.body.classList.add("studio-locked");
  document.body.style.top = `-${state.savedScrollY}px`;
  els.bottomDockWrap.classList.add("hidden-dock");
}

function unlockBackgroundScroll() {
  document.documentElement.classList.remove("studio-locked");
  document.body.classList.remove("studio-locked");
  document.body.style.top = "";
  els.bottomDockWrap.classList.remove("hidden-dock");
  window.scrollTo(0, state.savedScrollY);
}

// ---------- Shared Cloud Likes & Ratings ----------
function keySafe(id) {
  return id.replace(/[^a-zA-Z0-9_-]/g, "_").slice(0, 48);
}
function getStat(id) {
  if (!state.stats[id]) state.stats[id] = { likes: 0, rsum: 0, rcnt: 0 };
  return state.stats[id];
}
function saveStatsCache() {
  localStorage.setItem(LS_STATS, JSON.stringify(state.stats));
}
async function fetchCounter(key) {
  try {
    const r = await fetch(`${COUNT_API}/get/${key}`);
    if (!r.ok) return 0;
    const j = await r.json();
    return Number(j.value || 0);
  } catch (_) {
    return null;
  }
}
async function hitCounter(key, times = 1) {
  let val = null;
  for (let i = 0; i < times; i++) {
    try {
      const r = await fetch(`${COUNT_API}/hit/${key}`);
      if (r.ok) {
        const j = await r.json();
        val = Number(j.value || 0);
      }
    } catch (_) {}
  }
  return val;
}
async function syncProductStats(id) {
  const k = keySafe(id);
  const [likes, rsum, rcnt] = await Promise.all([
    fetchCounter(`em3d_lk_${k}`),
    fetchCounter(`em3d_rs_${k}`),
    fetchCounter(`em3d_rc_${k}`),
  ]);
  const st = getStat(id);
  if (likes !== null) st.likes = Math.max(st.likes, likes);
  if (rsum !== null) st.rsum = Math.max(st.rsum, rsum);
  if (rcnt !== null) st.rcnt = Math.max(st.rcnt, rcnt);
  saveStatsCache();
  updateCardStatsDOM(id);
  if (state.activeProduct?.id === id) renderModalSocial(id);
}

async function toggleLike(id, ev) {
  if (ev) ev.stopPropagation();
  const st = getStat(id);
  if (state.likedSet.has(id)) {
    state.likedSet.delete(id);
    st.likes = Math.max(0, st.likes - 1);
    showToast("Curtida removida.");
  } else {
    state.likedSet.add(id);
    st.likes += 1;
    showToast("♥ Peça curtida!");
    hitCounter(`em3d_lk_${keySafe(id)}`, 1).then((v) => {
      if (v !== null) {
        st.likes = Math.max(st.likes, v);
        saveStatsCache();
        updateCardStatsDOM(id);
        if (state.activeProduct?.id === id) renderModalSocial(id);
      }
    });
  }
  localStorage.setItem(LS_LIKED, JSON.stringify([...state.likedSet]));
  saveStatsCache();
  updateCardStatsDOM(id);
  if (state.activeProduct?.id === id) renderModalSocial(id);
  if (state.tab === "liked") renderGrid();
}

async function rateProduct(id, stars) {
  if (state.ratedMap[id]) {
    showToast(`Você já avaliou com ${state.ratedMap[id]}★!`);
    return;
  }
  state.ratedMap[id] = stars;
  localStorage.setItem(LS_RATED, JSON.stringify(state.ratedMap));
  const st = getStat(id);
  st.rsum += stars;
  st.rcnt += 1;
  saveStatsCache();
  renderModalSocial(id);
  updateCardStatsDOM(id);
  showToast(`Avaliação ${stars}★ enviada!`);

  const k = keySafe(id);
  const [newSum, newCnt] = await Promise.all([
    hitCounter(`em3d_rs_${k}`, stars),
    hitCounter(`em3d_rc_${k}`, 1),
  ]);
  if (newSum !== null) st.rsum = Math.max(st.rsum, newSum);
  if (newCnt !== null) st.rcnt = Math.max(st.rcnt, newCnt);
  saveStatsCache();
  updateCardStatsDOM(id);
  if (state.activeProduct?.id === id) renderModalSocial(id);
}

function updateCardStatsDOM(id) {
  const card = document.querySelector(`.product-card[data-id="${CSS.escape(id)}"]`);
  if (!card) return;
  const st = getStat(id);
  const btn = card.querySelector(".card-like-btn");
  if (btn) {
    btn.classList.toggle("liked", state.likedSet.has(id));
    btn.querySelector(".like-num").textContent = st.likes;
  }
  const rat = card.querySelector(".card-rating");
  if (rat) {
    rat.textContent = st.rcnt > 0 ? `★ ${(st.rsum / st.rcnt).toFixed(1)}` : "★ Novo";
  }
}

function renderModalSocial(id) {
  const st = getStat(id);
  const liked = state.likedSet.has(id);
  els.modalLikeBtn.classList.toggle("liked", liked);
  els.modalLikeText.textContent = liked ? "Curtido" : "Curtir";
  els.modalLikeCount.textContent = st.likes;
  els.singleLikeNum.textContent = st.likes;
  els.btnSingleLike.style.color = liked ? "#ff7ea0" : "#fff";

  const myRating = state.ratedMap[id] || 0;
  const avg = st.rcnt > 0 ? st.rsum / st.rcnt : 0;
  els.modalStars.innerHTML = "";
  for (let i = 1; i <= 5; i++) {
    const b = document.createElement("button");
    b.type = "button";
    b.className = "star-btn" + (i <= (myRating || Math.round(avg)) ? " filled" : "");
    b.textContent = "★";
    b.onclick = () => rateProduct(id, i);
    els.modalStars.appendChild(b);
  }
  els.modalRatingSummary.textContent =
    st.rcnt > 0
      ? `Nota ${avg.toFixed(1)}★ (${st.rcnt} avaliação${st.rcnt > 1 ? "ões" : ""}) • ${st.likes} curtida${st.likes === 1 ? "" : "s"}`
      : "Toque nas estrelas acima para avaliar!";
}

// ---------- Catalog Grid ----------
function getFilteredProducts() {
  const all = state.catalog?.produtos || [];
  const q = state.search.trim().toLowerCase();
  return all.filter((p) => {
    if (state.tab === "montaveis" && !p.montavel) return false;
    if (state.tab === "liked" && !state.likedSet.has(p.id)) return false;
    if (state.tab === "all" && state.category !== "Todos" && p.categoria !== state.category) return false;
    if (q && !(`${p.nome} ${p.categoria} ${p.descricao}`.toLowerCase().includes(q))) return false;
    return true;
  });
}

function renderCategoryTabs() {
  const all = state.catalog?.produtos || [];
  const cats = ["Todos", ...new Set(all.map((p) => p.categoria))];
  els.categoryTabs.innerHTML = "";
  for (const c of cats) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "cat-chip" + (state.category === c ? " active" : "");
    btn.textContent = c;
    btn.onclick = () => {
      state.category = c;
      renderCategoryTabs();
      renderGrid();
    };
    els.categoryTabs.appendChild(btn);
  }
}

const SECTION_META = {
  "Multi-partes 20 cm • Colorido": {
    icon: "🧩",
    sub: "Edição Colecionador 20 cm • cada cor impressa separada, montagem com encaixe e rosca sem cola",
  },
  "Multi-partes 20 cm • Cor Única": {
    icon: "🧩",
    sub: "Edição Colecionador 20 cm montável na cor única que você escolher",
  },
  "Multi-partes Original • Colorido": {
    icon: "🎨",
    sub: "Tamanho original Funko Pop (8,5 a 15 cm) • peças coloridas separadas sem cola",
  },
  "Multi-partes Original • Cor Única": {
    icon: "🧱",
    sub: "Tamanho original Funko Pop (8,5 a 15 cm) • montável em cor única",
  },
  "Peça Única • Colorido": {
    icon: "✨",
    sub: "Peças únicas maciças (20 cm e tamanho original) com pintura e acabamento colorido",
  },
  "Peça Única • Cor Única": {
    icon: "🗿",
    sub: "Peças únicas (20 cm e tamanho original) na cor que você escolher",
  },
  "Colecionáveis Harry Potter": {
    icon: "⚡",
    sub: "Livro Book Nook montado, placas Plataforma 9 ¾, Pomo de Ouro, Patronus e relíquias",
  },
  "Geometria & Ciência": {
    icon: "🔬",
    sub: "Coleção Estudo do Oloide — sólidos matemáticos de rolamento contínuo",
  },
  "Personalizados & Presentes": {
    icon: "🎁",
    sub: "Peças personalizadas sob medida com seu nome ou tema",
  },
  "Utilitários": {
    icon: "💻",
    sub: "Suporte ergonômico para notebook, cases sob medida e acessórios do dia a dia",
  },
};

function createProductCard(p) {
  const st = getStat(p.id);
  const imgSrc = p.render_capa || p.render_animado || (p.fotos && p.fotos[0]) || "";
  const card = document.createElement("article");
  card.className = "product-card";
  card.dataset.id = p.id;
  const modoLabel = p.montavel
    ? `Montável (${p.pecas.length} pçs)`
    : p.cor_modo === "colorido"
    ? "Peça Única • Colorido"
    : "Peça Única";
  card.innerHTML = `
    <div class="card-media">
      ${imgSrc ? `<img src="${imgSrc}" alt="${p.nome}" loading="lazy" />` : `<div style="color:#64748b;font-weight:700;">3D</div>`}
      ${p.montavel ? `<span class="badge-montavel">🎮 Montar (${p.pecas.length} pçs)</span>` : ""}
      <button type="button" class="card-like-btn ${state.likedSet.has(p.id) ? "liked" : ""}" aria-label="Curtir">
        ♥ <span class="like-num">${st.likes}</span>
      </button>
      <span class="badge-3d">↻ 3D</span>
    </div>
    <div class="card-body">
      <span class="card-cat">${p.categoria}</span>
      <h3 class="card-title">${p.nome}</h3>
      <div class="card-size-line">📏 ${formatSizeCm(p)} • ${modoLabel}</div>
      <div class="card-meta">
        <span class="card-price">${formatBRL(p.preco)}</span>
        <span class="card-rating">${st.rcnt > 0 ? `★ ${(st.rsum / st.rcnt).toFixed(1)}` : "★ Novo"}</span>
      </div>
    </div>
  `;
  card.querySelector(".card-like-btn").addEventListener("click", (e) => toggleLike(p.id, e));
  card.addEventListener("click", () => openProductModal(p));
  return card;
}

function renderGrid() {
  const items = getFilteredProducts();
  els.resultsCount.textContent = `${items.length} peça${items.length === 1 ? "" : "s"} disponível${items.length === 1 ? "" : "eis"}`;
  els.grid.innerHTML = "";

  if (!items.length) {
    els.grid.innerHTML = `<div class="info-card" style="text-align:center;">Nenhuma peça encontrada neste filtro.</div>`;
    return;
  }

  // Agrupa por categoria mantendo a ordem oficial das secoes
  const groups = new Map();
  for (const p of items) {
    const cat = p.categoria || "Outros";
    if (!groups.has(cat)) groups.set(cat, []);
    groups.get(cat).push(p);
  }

  for (const [catName, list] of groups.entries()) {
    const meta = SECTION_META[catName] || { icon: "📦", sub: "Peças em impressão 3D de alta definição" };
    const sec = document.createElement("section");
    sec.className = "cat-section";
    sec.innerHTML = `
      <div class="cat-section-header">
        <div>
          <h2 class="cat-section-title">${meta.icon} ${catName}</h2>
          <p class="cat-section-sub">${meta.sub}</p>
        </div>
        <span class="cat-section-count">${list.length} ${list.length === 1 ? "peça" : "peças"}</span>
      </div>
      <div class="catalog-grid"></div>
    `;
    const gridEl = sec.querySelector(".catalog-grid");
    for (const p of list) {
      gridEl.appendChild(createProductCard(p));
    }
    els.grid.appendChild(sec);
  }
}

// ---------- Interactive 3D Assembly Game Loop ----------
modalViewer.onAssemblyChange = ({ total, done, selectedIdx, parts }) => {
  if (!total) return;
  els.asmProgress.textContent = `${done}/${total}`;
  els.asmProgressFill.style.width = `${Math.round((done / total) * 100)}%`;
  els.victoryBanner.hidden = done < total;

  if (done === total) {
    els.asmStepLabel.textContent = "🎉 Colecionável 100% Montado!";
    els.asmTip.textContent = "Gire em 360° ou toque em Resetar para montar de novo!";
    els.btnAsmSnap.textContent = "💥 Jogar de Novo";
  } else if (selectedIdx >= 0 && parts[selectedIdx]) {
    const sel = parts[selectedIdx];
    const isDone = sel.target <= 0.05;
    els.asmStepLabel.textContent = `Peça ${sel.meta.passo}: ${sel.meta.nome}`;
    els.asmTip.textContent = sel.meta.dica;
    els.btnAsmSnap.textContent = isDone
      ? `↩ Soltar ${sel.meta.nome}`
      : sel.meta.rosca
      ? `🔩 Rosquear ${sel.meta.nome}`
      : `⚡ Encaixar ${sel.meta.nome}`;
  } else {
    els.asmStepLabel.textContent = "Selecione uma peça abaixo para encaixar";
    els.btnAsmSnap.textContent = "⚡ Encaixar Próxima";
  }

  // Render horizontal game piece cards
  els.partsTrayScroll.innerHTML = "";
  parts.forEach((p, idx) => {
    const isDone = p.target <= 0.05;
    const isSel = idx === selectedIdx;
    const card = document.createElement("button");
    card.type = "button";
    card.className = "piece-card" + (isDone ? " done" : "") + (isSel ? " selected" : "");
    card.innerHTML = `
      <div class="piece-card-top">
        <span class="part-dot" style="background:${p.meta.hex}"></span>
        <span class="piece-step">${isDone ? "✓ OK" : `#${p.meta.passo}`}</span>
      </div>
      <span class="piece-name">${p.meta.nome}</span>
      <span class="piece-color">${p.meta.cor}</span>
    `;
    card.onclick = () => {
      if (isSel && !isDone) {
        modalViewer.snapPart(idx); // 2nd tap on selected piece snaps it immediately!
      } else {
        modalViewer.selectPart(idx);
      }
    };
    els.partsTrayScroll.appendChild(card);
    if (isSel) {
      card.scrollIntoView({ behavior: "smooth", inline: "center", block: "nearest" });
    }
  });
};

function openProductModal(p) {
  state.activeProduct = p;
  lockBackgroundScroll();
  els.modal.hidden = false;
  els.detailsDrawer.hidden = true;
  els.victoryBanner.hidden = true;

  els.modalTitle.textContent = p.nome;
  els.studioSubtitle.textContent = p.montavel
    ? `Modo Jogo • ${p.pecas.length} peças • ${formatBRL(p.preco)}`
    : `Visualização 360° • ${formatBRL(p.preco)}`;

  els.modalCategory.textContent = p.categoria;
  els.modalDesc.textContent = p.descricao || "";
  els.modalHeight.textContent = formatSizeCm(p);
  els.modalPartsCount.textContent = p.montavel ? `${p.pecas.length} peças` : "Peça única";
  els.modalPrice.textContent = formatBRL(p.preco);
  els.singlePriceBadge.textContent = formatBRL(p.preco);

  els.assemblyTray.hidden = !p.montavel;
  els.singleTray.hidden = Boolean(p.montavel);

  if (!p.montavel) {
    const cores = state.catalog?.cores_padrao || [{ nome: "Preto Fosco", hex: "#23262e" }];
    state.selectedColor = cores[0];
    els.selectedColorName.textContent = state.selectedColor.nome;
    els.colorSwatches.innerHTML = "";
    cores.forEach((c, i) => {
      const sw = document.createElement("button");
      sw.type = "button";
      sw.className = "swatch" + (i === 0 ? " active" : "");
      sw.style.background = c.hex;
      sw.title = c.nome;
      sw.onclick = () => {
        state.selectedColor = c;
        els.selectedColorName.textContent = c.nome;
        els.colorSwatches.querySelectorAll(".swatch").forEach((el) => el.classList.remove("active"));
        sw.classList.add("active");
        modalViewer.setColor(c.hex);
      };
      els.colorSwatches.appendChild(sw);
    });
  }

  renderModalSocial(p.id);
  syncProductStats(p.id);
  modalViewer.open(p, state.selectedColor?.hex || "#23262e");
}

function closeModal() {
  els.detailsDrawer.hidden = true;
  els.modal.hidden = true;
  modalViewer.close();
  state.activeProduct = null;
  unlockBackgroundScroll();
}

window.fecharModalVoltar = () => {
  if (!els.detailsDrawer.hidden) {
    els.detailsDrawer.hidden = true;
    return true;
  }
  if (!els.modal.hidden) {
    closeModal();
    return true;
  }
  return false;
};

async function orderActiveOnInstagram() {
  const p = state.activeProduct;
  if (!p) return;
  const handle = state.catalog?.instagram_handle || "EngenheiroMaker3D";
  const detalhe = p.montavel
    ? `${p.categoria} • Tamanho: ${formatSizeCm(p)} (${p.pecas.length} peças)`
    : `${p.categoria} • Tamanho: ${formatSizeCm(p)} • Cor: ${state.selectedColor?.nome || "A combinar"}`;
  const msg = `Olá @${handle}! Montei no App Catálogo 3D e quero encomendar: ${p.nome} | ${detalhe} | Valor: ${formatBRL(p.preco)}`;
  try {
    await navigator.clipboard.writeText(msg);
  } catch (_) {}
  showToast("Pedido copiado! Abrindo Direct @EngenheiroMaker3D...");
  setTimeout(() => {
    window.open(`https://ig.me/m/${encodeURIComponent(handle)}`, "_blank", "noopener,noreferrer");
  }, 300);
}

// ---------- Wiring ----------
document.querySelectorAll("[data-close-modal]").forEach((el) => el.addEventListener("click", closeModal));
els.btnOpenDetails.addEventListener("click", () => (els.detailsDrawer.hidden = false));
els.btnCloseDetails.addEventListener("click", () => (els.detailsDrawer.hidden = true));
els.detailsScrim.addEventListener("click", () => (els.detailsDrawer.hidden = true));
els.btnSingleDetails.addEventListener("click", () => (els.detailsDrawer.hidden = false));
els.btnSingleLike.addEventListener("click", () => state.activeProduct && toggleLike(state.activeProduct.id));
els.btnSingleOrder.addEventListener("click", orderActiveOnInstagram);
els.modalLikeBtn.addEventListener("click", () => state.activeProduct && toggleLike(state.activeProduct.id));
els.modalIgOrder.addEventListener("click", orderActiveOnInstagram);
els.btnToggleSpin.addEventListener("click", () => {
  modalViewer.autoSpin = !modalViewer.autoSpin;
  els.btnToggleSpin.textContent = modalViewer.autoSpin ? "⏸" : "▶";
});
els.btnResetCam.addEventListener("click", () => modalViewer.resetCamera());
els.btnAsmSnap.addEventListener("click", () => modalViewer.snapSelected());
els.btnAsmAll.addEventListener("click", () => modalViewer.assembleAll());
els.btnAsmExplode.addEventListener("click", () => modalViewer.explodeAll());
els.searchInput.addEventListener("input", (e) => {
  state.search = e.target.value;
  renderGrid();
});
els.btnHeroMontaveis.addEventListener("click", () => switchTab("montaveis"));

function switchTab(tab) {
  state.tab = tab;
  document.querySelectorAll(".dock-btn").forEach((b) => b.classList.toggle("active", b.dataset.tab === tab));
  els.viewStore.hidden = tab !== "store";
  els.viewCatalog.hidden = tab === "store";
  if (tab !== "store") renderGrid();
}
document.querySelectorAll(".dock-btn").forEach((b) => b.addEventListener("click", () => switchTab(b.dataset.tab)));

const REMOTE_CATALOG_URL = "https://raw.githubusercontent.com/watson9898/catalogo-engenheiro-maker-3d/main/data/catalogo.json";
const LS_CLIENT_CATALOG_CACHE = "em3d_client_catalog_cache_v17";

function applyCatalogData(data) {
  if (!data || !Array.isArray(data.produtos)) return;
  state.catalog = data;
  els.storeName.innerHTML = `${state.catalog.loja_nome || "Engenheiro Maker 3D"} <span style="font-size:0.68rem;font-weight:700;padding:2px 7px;border-radius:999px;background:rgba(255,107,43,0.22);color:#ffb28c;vertical-align:middle;">v1.7</span>`;
  renderCategoryTabs();
  renderGrid();
}

async function fetchRemoteCatalog() {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 5000);
  try {
    const res = await fetch(`${REMOTE_CATALOG_URL}?t=${Date.now()}`, {
      cache: "no-store",
      signal: ctrl.signal,
    });
    if (!res.ok) return null;
    const remote = await res.json();
    if (remote && Array.isArray(remote.produtos)) {
      localStorage.setItem(LS_CLIENT_CATALOG_CACHE, JSON.stringify(remote));
      return remote;
    }
  } catch (_) {
    return null;
  } finally {
    clearTimeout(timer);
  }
  return null;
}

// ---------- Boot ----------
async function init() {
  if ("serviceWorker" in navigator && location.protocol.startsWith("http") && !location.hostname.endsWith(".local")) {
    navigator.serviceWorker.register("./sw.js").catch(() => {});
  }

  let initial = null;
  try {
    const cachedStr = localStorage.getItem(LS_CLIENT_CATALOG_CACHE);
    if (cachedStr) {
      const parsed = JSON.parse(cachedStr);
      if (parsed && Array.isArray(parsed.produtos)) initial = parsed;
    }
  } catch (_) {}

  if (!initial) {
    try {
      const res = await fetch("./data/catalogo.json");
      initial = await res.json();
    } catch (_) {}
  }

  if (initial) {
    applyCatalogData(initial);
    const top = (initial.produtos || []).slice(0, 18);
    top.forEach((p, idx) => setTimeout(() => syncProductStats(p.id), idx * 120));
  }

  // Busca atualizacoes publicadas pelo Admin em tempo real (funciona no APK e na Web)
  const remote = await fetchRemoteCatalog();
  if (remote && JSON.stringify(remote) !== JSON.stringify(initial)) {
    applyCatalogData(remote);
  }
}

init();
