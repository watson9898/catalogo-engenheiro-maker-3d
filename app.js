import { ModalViewer } from "./viewer3d.js";

const state = {
  catalog: null,
  category: "Todos",
  search: "",
  activeProduct: null,
  selectedColor: null,
};

const els = {
  storeName: document.getElementById("store-name"),
  headerIgLink: document.getElementById("header-ig-link"),
  headerIgHandle: document.getElementById("header-ig-handle"),
  searchInput: document.getElementById("search-input"),
  categoryTabs: document.getElementById("category-tabs"),
  resultsCount: document.getElementById("results-count"),
  grid: document.getElementById("catalog-grid"),
  modal: document.getElementById("product-modal"),
  modalCategory: document.getElementById("modal-category"),
  modalTitle: document.getElementById("modal-title"),
  modalHeight: document.getElementById("modal-height"),
  modalPrice: document.getElementById("modal-price"),
  colorSwatches: document.getElementById("color-swatches"),
  selectedColorName: document.getElementById("selected-color-name"),
  modalIgOrder: document.getElementById("modal-ig-order"),
  orderPreviewBox: document.getElementById("order-preview-box"),
  orderPreviewText: document.getElementById("order-preview-text"),
  btnToggleSpin: document.getElementById("btn-toggle-spin"),
  btnResetCam: document.getElementById("btn-reset-cam"),
  toast: document.getElementById("toast"),
};

const modalViewer = new ModalViewer(
  document.getElementById("modal-3d-canvas"),
  document.getElementById("modal-3d-loader")
);

function formatBRL(value) {
  return Number(value).toLocaleString("pt-BR", {
    style: "currency",
    currency: "BRL",
  });
}

let toastTimer = null;
function showToast(msg) {
  els.toast.textContent = msg;
  els.toast.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    els.toast.hidden = true;
  }, 4200);
}

async function copyTextSafe(text) {
  try {
    if (navigator.clipboard && window.isSecureContext) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch (_) {}
  try {
    const ta = document.createElement("textarea");
    ta.value = text;
    ta.style.position = "fixed";
    ta.style.opacity = "0";
    document.body.appendChild(ta);
    ta.focus();
    ta.select();
    const ok = document.execCommand("copy");
    document.body.removeChild(ta);
    return ok;
  } catch (_) {
    return false;
  }
}

async function orderOnInstagram(produto, corNome) {
  const handle = state.catalog?.instagram_handle || "EngenheiroMaker3D";
  const cor = corNome || "A combinar";
  const msg = `Olá @${handle}! Quero encomendar a peça 3D: ${produto.nome} | Cor: ${cor} | Valor: ${formatBRL(produto.preco)}`;

  await copyTextSafe(msg);

  if (state.activeProduct && state.activeProduct.id === produto.id) {
    els.orderPreviewText.value = msg;
    els.orderPreviewBox.hidden = false;
  }

  showToast("Pedido copiado! Abrindo Direct — basta colar e enviar.");

  const dmUrl = `https://ig.me/m/${encodeURIComponent(handle)}`;
  setTimeout(() => {
    window.open(dmUrl, "_blank", "noopener,noreferrer");
  }, 350);
}

function getFilteredProducts() {
  const list = state.catalog?.produtos || [];
  const q = state.search.trim().toLowerCase();
  return list.filter((p) => {
    const matchCat = state.category === "Todos" || p.categoria === state.category;
    const matchQ =
      !q ||
      p.nome.toLowerCase().includes(q) ||
      p.categoria.toLowerCase().includes(q) ||
      (p.descricao || "").toLowerCase().includes(q);
    return matchCat && matchQ;
  });
}

function renderCategories() {
  const cats = ["Todos", ...new Set((state.catalog?.produtos || []).map((p) => p.categoria))];
  els.categoryTabs.innerHTML = "";
  for (const cat of cats) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "cat-btn" + (state.category === cat ? " active" : "");
    btn.textContent = cat;
    btn.addEventListener("click", () => {
      state.category = cat;
      renderCategories();
      renderGrid();
    });
    els.categoryTabs.appendChild(btn);
  }
}

function renderGrid() {
  const produtos = getFilteredProducts();
  els.resultsCount.textContent =
    produtos.length === 1 ? "1 peça disponível" : `${produtos.length} peças disponíveis`;

  els.grid.innerHTML = "";

  if (produtos.length === 0) {
    els.grid.innerHTML =
      '<p style="color:#9aa3b2;grid-column:1/-1;padding:32px 0;text-align:center;">Nenhuma peça encontrada com esse filtro.</p>';
    return;
  }

  produtos.forEach((produto) => {
    const card = document.createElement("article");
    card.className = "product-card";
    const renderSrc = produto.render_animado || produto.render_capa || "";

    card.innerHTML = `
      <div class="card-viewport-wrap" data-open>
        <img class="card-viewport" src="${renderSrc}" alt="${produto.nome}" loading="lazy" decoding="async" />
        <div class="card-badges">
          ${produto.destaque ? '<span class="chip chip-featured">Destaque</span>' : "<span></span>"}
          <span class="chip">360° 3D</span>
        </div>
      </div>
      <div class="card-body">
        <span class="card-cat">${produto.categoria}</span>
        <h3 class="card-title" data-open>${produto.nome}</h3>
        <div class="card-footer">
          <span class="card-price">${formatBRL(produto.preco)}</span>
          <div class="card-actions">
            <button type="button" class="btn-ig-icon" data-order title="Pedir no Direct do Instagram" aria-label="Pedir ${produto.nome} no Direct do Instagram">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                <rect x="2" y="2" width="20" height="20" rx="5" ry="5"></rect>
                <path d="M16 11.37A4 4 0 1 1 12.63 8 4 4 0 0 1 16 11.37z"></path>
                <line x1="17.5" y1="6.5" x2="17.51" y2="6.5"></line>
              </svg>
            </button>
          </div>
        </div>
      </div>
    `;

    card.querySelectorAll("[data-open]").forEach((el) => {
      el.addEventListener("click", () => openModal(produto));
    });

    card.querySelector("[data-order]").addEventListener("click", (e) => {
      e.stopPropagation();
      orderOnInstagram(produto, state.selectedColor?.nome || "Preto Fosco");
    });

    els.grid.appendChild(card);
  });
}

function openModal(produto) {
  state.activeProduct = produto;
  els.orderPreviewBox.hidden = true;

  els.modalCategory.textContent = produto.categoria;
  els.modalTitle.textContent = produto.nome;
  els.modalHeight.textContent = `${Math.round(produto.altura_mm || 95)} mm`;
  els.modalPrice.textContent = formatBRL(produto.preco);

  els.modal.hidden = false;
  document.body.style.overflow = "hidden";

  const colorHex = state.selectedColor?.hex || "#d5dae4";
  modalViewer.open(produto.modelo_3d, colorHex);
}

function closeModal() {
  els.modal.hidden = true;
  document.body.style.overflow = "";
  modalViewer.close();
  state.activeProduct = null;
}

function renderColorSwatches() {
  const cores = state.catalog?.cores_padrao || [{ nome: "Preto Fosco", hex: "#23262e" }];
  state.selectedColor = cores[0];
  els.selectedColorName.textContent = state.selectedColor.nome;
  els.colorSwatches.innerHTML = "";

  cores.forEach((cor, idx) => {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "swatch" + (idx === 0 ? " active" : "");
    btn.style.backgroundColor = cor.hex;
    btn.title = cor.nome;
    btn.setAttribute("aria-label", cor.nome);
    btn.addEventListener("click", () => {
      state.selectedColor = cor;
      els.selectedColorName.textContent = cor.nome;
      els.colorSwatches.querySelectorAll(".swatch").forEach((s) => s.classList.remove("active"));
      btn.classList.add("active");
      modalViewer.setColor(cor.hex);
    });
    els.colorSwatches.appendChild(btn);
  });
}

async function init() {
  try {
    const res = await fetch(`data/catalogo.json?v=${Date.now()}`);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    state.catalog = await res.json();

    const handle = state.catalog.instagram_handle || "EngenheiroMaker3D";
    els.storeName.textContent = state.catalog.loja_nome || "Engenheiro Maker 3D";
    els.headerIgHandle.textContent = `@${handle}`;
    els.headerIgLink.href = `https://ig.me/m/${encodeURIComponent(handle)}`;
    els.modalIgOrder.querySelector("span").textContent = `Pedir no Direct (@${handle})`;

    renderColorSwatches();
    renderCategories();
    renderGrid();
  } catch (err) {
    els.resultsCount.textContent = "Erro ao carregar catálogo. Abra pelo ABRIR_PREVIEW_LOCAL.bat.";
    console.error(err);
  }
}

// Events
els.searchInput.addEventListener("input", (e) => {
  state.search = e.target.value;
  renderGrid();
});

document.querySelectorAll("[data-close-modal]").forEach((el) => {
  el.addEventListener("click", closeModal);
});

document.addEventListener("keydown", (e) => {
  if (e.key === "Escape" && !els.modal.hidden) closeModal();
});

els.btnToggleSpin.addEventListener("click", () => {
  const spinning = modalViewer.toggleSpin();
  els.btnToggleSpin.textContent = spinning ? "⏸ Girar" : "▶ Girar";
});

els.btnResetCam.addEventListener("click", () => modalViewer.resetCamera());

els.modalIgOrder.addEventListener("click", () => {
  if (state.activeProduct) {
    orderOnInstagram(state.activeProduct, state.selectedColor?.nome);
  }
});

init();
