import { ModalViewer } from "./viewer3d.js";

const COUNT_API = "https://countapi.mileshilliard.com/api/v1";
const LS_LIKED = "em3d_liked_v2";
const LS_RATED = "em3d_rated_v2";
const LS_STATS = "em3d_stats_cache_v2";

const state = {
  catalog: null,
  tab: "all", // all | montaveis | liked | store
  category: "Todos",
  search: "",
  activeProduct: null,
  selectedColor: null,
  likedSet: new Set(JSON.parse(localStorage.getItem(LS_LIKED) || "[]")),
  ratedMap: JSON.parse(localStorage.getItem(LS_RATED) || "{}"),
  stats: JSON.parse(localStorage.getItem(LS_STATS) || "{}"), // id -> { likes, rsum, rcnt }
};

const els = {
  storeName: document.getElementById("store-name"),
  viewCatalog: document.getElementById("view-catalog"),
  viewStore: document.getElementById("view-store"),
  searchInput: document.getElementById("search-input"),
  categoryTabs: document.getElementById("category-tabs"),
  resultsCount: document.getElementById("results-count"),
  grid: document.getElementById("catalog-grid"),
  btnHeroMontaveis: document.getElementById("btn-hero-montaveis"),
  modal: document.getElementById("product-modal"),
  modalCategory: document.getElementById("modal-category"),
  modalTitle: document.getElementById("modal-title"),
  modalDesc: document.getElementById("modal-desc"),
  modalHeight: document.getElementById("modal-height"),
  modalPartsCount: document.getElementById("modal-parts-count"),
  modalPrice: document.getElementById("modal-price"),
  modalLikeBtn: document.getElementById("modal-like-btn"),
  modalLikeText: document.getElementById("modal-like-text"),
  modalLikeCount: document.getElementById("modal-like-count"),
  modalStars: document.getElementById("modal-stars"),
  modalRatingSummary: document.getElementById("modal-rating-summary"),
  assemblyHud: document.getElementById("assembly-hud"),
  asmStepLabel: document.getElementById("asm-step-label"),
  asmProgress: document.getElementById("asm-progress"),
  asmTip: document.getElementById("asm-tip"),
  asmSlider: document.getElementById("asm-explode-slider"),
  btnAsmNext: document.getElementById("btn-asm-next"),
  btnAsmAll: document.getElementById("btn-asm-all"),
  btnAsmExplode: document.getElementById("btn-asm-explode"),
  partsSection: document.getElementById("parts-section"),
  partsList: document.getElementById("parts-list"),
  colorPicker: document.getElementById("color-picker"),
  colorSwatches: document.getElementById("color-swatches"),
  selectedColorName: document.getElementById("selected-color-name"),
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

let toastTimer = null;
function showToast(msg) {
  els.toast.textContent = msg;
  els.toast.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => (els.toast.hidden = true), 3400);
}

// ---------- Shared Cloud Likes & Ratings (CountAPI + localStorage cache) ----------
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
  if (state.activeProduct && state.activeProduct.id === id) renderModalSocial(id);
}

async function toggleLike(id, ev) {
  if (ev) ev.stopPropagation();
  const st = getStat(id);
  const already = state.likedSet.has(id);
  if (already) {
    state.likedSet.delete(id);
    st.likes = Math.max(0, st.likes - 1);
    showToast("Curtida removida dos favoritos.");
  } else {
    state.likedSet.add(id);
    st.likes += 1;
    showToast("♥ Peça curtida! Todos podem ver sua curtida.");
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
    showToast(`Você já avaliou esta peça com ${state.ratedMap[id]}★!`);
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
  showToast(`Obrigado! Avaliação ${stars}★ publicada.`);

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

  const myRating = state.ratedMap[id] || 0;
  const avg = st.rcnt > 0 ? st.rsum / st.rcnt : 0;
  els.modalStars.innerHTML = "";
  for (let i = 1; i <= 5; i++) {
    const b = document.createElement("button");
    b.type = "button";
    b.className = "star-btn" + (i <= (myRating || Math.round(avg)) ? " filled" : "");
    b.textContent = "★";
    b.title = `Avaliar com ${i} estrela(s)`;
    b.onclick = () => rateProduct(id, i);
    els.modalStars.appendChild(b);
  }
  els.modalRatingSummary.textContent =
    st.rcnt > 0
      ? `Nota média ${avg.toFixed(1)}★ (${st.rcnt} avaliação${st.rcnt > 1 ? "ões" : ""}) • ${st.likes} curtida${st.likes === 1 ? "" : "s"}`
      : "Toque nas estrelas acima para avaliar esta peça!";
}

// ---------- Catalog Rendering ----------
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

function renderGrid() {
  const items = getFilteredProducts();
  els.resultsCount.textContent = `${items.length} peça${items.length === 1 ? "" : "s"} disponível${items.length === 1 ? "" : "eis"}`;
  els.grid.innerHTML = "";

  if (!items.length) {
    els.grid.innerHTML = `<div class="info-card" style="grid-column:1/-1;text-align:center;">Nenhuma peça encontrada neste filtro.</div>`;
    return;
  }

  for (const p of items) {
    const st = getStat(p.id);
    const imgSrc = p.render_capa || p.render_animado || (p.fotos && p.fotos[0]) || "";
    const card = document.createElement("article");
    card.className = "product-card";
    card.dataset.id = p.id;
    card.innerHTML = `
      <div class="card-media">
        ${imgSrc ? `<img src="${imgSrc}" alt="${p.nome}" loading="lazy" />` : `<div style="color:#64748b;font-weight:700;">3D</div>`}
        ${p.montavel ? `<span class="badge-montavel">⚡ Montável (${p.pecas.length} pçs)</span>` : ""}
        <button type="button" class="card-like-btn ${state.likedSet.has(p.id) ? "liked" : ""}" aria-label="Curtir">
          ♥ <span class="like-num">${st.likes}</span>
        </button>
        <span class="badge-3d">↻ 3D</span>
      </div>
      <div class="card-body">
        <span class="card-cat">${p.categoria}</span>
        <h3 class="card-title">${p.nome}</h3>
        <div class="card-meta">
          <span class="card-price">${formatBRL(p.preco)}</span>
          <span class="card-rating">${st.rcnt > 0 ? `★ ${(st.rsum / st.rcnt).toFixed(1)}` : "★ Novo"}</span>
        </div>
      </div>
    `;
    card.querySelector(".card-like-btn").addEventListener("click", (e) => toggleLike(p.id, e));
    card.addEventListener("click", () => openProductModal(p));
    els.grid.appendChild(card);
  }
}

// ---------- Interactive 3D Modal & Assembly Manual ----------
modalViewer.onAssemblyChange = ({ total, done, nextIdx, avgExplode, parts }) => {
  if (!total) return;
  els.asmProgress.textContent = `${done}/${total}`;
  els.asmSlider.value = String(Math.round(avgExplode * 100));
  if (nextIdx >= 0) {
    const nxt = parts[nextIdx].meta;
    els.asmStepLabel.textContent = `Passo ${nxt.passo}/${total} • ${nxt.nome} (${nxt.cor})`;
    els.asmTip.textContent = nxt.dica;
    els.btnAsmNext.textContent = nxt.rosca ? "🔩 Rosquear Próxima" : "⚡ Encaixar Próxima";
  } else {
    els.asmStepLabel.textContent = "🎉 Montagem 100% Concluída!";
    els.asmTip.textContent = "Gire o colecionável em 360° ou toque em Explodir para montar de novo!";
    els.btnAsmNext.textContent = "💥 Desmontar Novamente";
  }

  // Update interactive parts checklist
  els.partsList.innerHTML = "";
  parts.forEach((p, idx) => {
    const isDone = p.target <= 0.05;
    const row = document.createElement("div");
    row.className = "part-item" + (isDone ? " done" : idx === nextIdx ? " active" : "");
    row.innerHTML = `
      <div class="part-left">
        <span class="part-dot" style="background:${p.meta.hex}"></span>
        <span><strong>${p.meta.passo}.</strong> ${p.meta.nome} <small style="color:#98a2b8">(${p.meta.cor})</small></span>
      </div>
      <span>${isDone ? "✓ Encaixada" : "Toque p/ encaixar"}</span>
    `;
    row.onclick = () => modalViewer.togglePart(idx);
    els.partsList.appendChild(row);
  });
};

function openProductModal(p) {
  state.activeProduct = p;
  els.modal.hidden = false;
  document.body.style.overflow = "hidden";

  els.modalCategory.textContent = p.categoria;
  els.modalTitle.textContent = p.nome;
  els.modalDesc.textContent = p.descricao || "";
  els.modalHeight.textContent = `${Math.round(p.altura_mm || 95)} mm`;
  els.modalPartsCount.textContent = p.montavel ? `${p.pecas.length} peças` : "Peça única";
  els.modalPrice.textContent = formatBRL(p.preco);

  els.assemblyHud.hidden = !p.montavel;
  els.partsSection.hidden = !p.montavel;
  els.colorPicker.hidden = Boolean(p.montavel);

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
  els.modal.hidden = true;
  document.body.style.overflow = "";
  modalViewer.close();
  state.activeProduct = null;
}

window.fecharModalVoltar = () => {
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
  const detalhe = p.montavel ? `Edição Montável 20 cm (${p.pecas.length} peças coloridas)` : `Cor: ${state.selectedColor?.nome || "A combinar"}`;
  const msg = `Olá @${handle}! Vi no App Catálogo 3D e quero encomendar: ${p.nome} | ${detalhe} | Valor: ${formatBRL(p.preco)}`;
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
els.modalLikeBtn.addEventListener("click", () => state.activeProduct && toggleLike(state.activeProduct.id));
els.modalIgOrder.addEventListener("click", orderActiveOnInstagram);
els.btnToggleSpin.addEventListener("click", () => {
  modalViewer.autoSpin = !modalViewer.autoSpin;
  els.btnToggleSpin.textContent = modalViewer.autoSpin ? "⏸ Girar" : "▶ Girar";
});
els.btnResetCam.addEventListener("click", () => modalViewer.resetCamera());
els.asmSlider.addEventListener("input", (e) => modalViewer.setExplodeFactor(Number(e.target.value) / 100));
els.btnAsmNext.addEventListener("click", () => modalViewer.assembleNext());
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

// ---------- Boot ----------
async function init() {
  if ("serviceWorker" in navigator && location.protocol.startsWith("http") && !location.hostname.endsWith(".local")) {
    navigator.serviceWorker.register("./sw.js").catch(() => {});
  }
  const res = await fetch("./data/catalogo.json");
  state.catalog = await res.json();
  els.storeName.textContent = state.catalog.loja_nome || "Engenheiro Maker 3D";
  renderCategoryTabs();
  renderGrid();

  // Sync top visible products' live likes/ratings from cloud in background
  const top = (state.catalog.produtos || []).slice(0, 18);
  top.forEach((p, idx) => setTimeout(() => syncProductStats(p.id), idx * 120));
}

init();
