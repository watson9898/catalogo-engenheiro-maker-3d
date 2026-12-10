const LS_PASS_HASH = "em3d_admin_pass_hash_v1";
const LS_SESSION = "em3d_admin_session_v1";
const LS_CATALOG_DRAFT = "em3d_admin_catalog_draft_v1";
const LS_SNAPSHOTS = "em3d_admin_snapshots_v1";
const LS_GH_TOKEN = "em3d_admin_gh_token_v1";

const DEFAULT_USER = "admin";
const DEFAULT_PASS = "maker3d2026";
const GH_REPO = "watson9898/catalogo-engenheiro-maker-3d";
const GH_FILE = "data/catalogo.json";

let catalog = null;
let editingIndex = -1;

const $ = (id) => document.getElementById(id);

let toastTimer = null;
function showToast(msg) {
  const el = $("toast");
  el.textContent = msg;
  el.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => (el.hidden = true), 3400);
}

function sha256Fallback(input) {
  if (typeof TextEncoder !== "undefined") {
    const bytes = new TextEncoder().encode(input);
    let s = "";
    for (let i = 0; i < bytes.length; i++) s += String.fromCharCode(bytes[i]);
    input = s;
  } else if (/[^\x00-\x7f]/.test(input)) {
    input = unescape(encodeURIComponent(input));
  }
  function rr(v, a) { return (v >>> a) | (v << (32 - a)); }
  let result = "";
  const words = [];
  const bitLen = input.length * 8;
  const hash = [];
  const k = [];
  let pc = 0;
  const composite = {};
  for (let cand = 2; pc < 64; cand++) {
    if (!composite[cand]) {
      for (let i = 0; i < 313; i += cand) composite[i] = cand;
      hash[pc] = (Math.pow(cand, 0.5) * 4294967296) | 0;
      k[pc++] = (Math.pow(cand, 1 / 3) * 4294967296) | 0;
    }
  }
  let ascii = input + "\x80";
  while (ascii.length % 64 - 56) ascii += "\x00";
  for (let i = 0; i < ascii.length; i++) {
    const c = ascii.charCodeAt(i);
    if (c >> 8) return "";
    words[i >> 2] |= c << (((3 - i) % 4) * 8);
  }
  words[words.length] = (bitLen / 4294967296) | 0;
  words[words.length] = bitLen | 0;
  let state = hash;
  for (let j = 0; j < words.length; ) {
    const w = words.slice(j, (j += 16));
    const old = state;
    state = state.slice(0, 8);
    for (let i = 0; i < 64; i++) {
      const w15 = w[i - 15];
      const w2 = w[i - 2];
      const a = state[0];
      const e = state[4];
      const t1 =
        state[7] +
        (rr(e, 6) ^ rr(e, 11) ^ rr(e, 25)) +
        ((e & state[5]) ^ (~e & state[6])) +
        k[i] +
        (w[i] =
          i < 16
            ? w[i]
            : (w[i - 16] +
                (rr(w15, 7) ^ rr(w15, 18) ^ (w15 >>> 3)) +
                w[i - 7] +
                (rr(w2, 17) ^ rr(w2, 19) ^ (w2 >>> 10))) |
              0);
      const t2 =
        (rr(a, 2) ^ rr(a, 13) ^ rr(a, 22)) +
        ((a & state[1]) ^ (a & state[2]) ^ (state[1] & state[2]));
      state = [(t1 + t2) | 0].concat(state);
      state[4] = (state[4] + t1) | 0;
    }
    for (let i = 0; i < 8; i++) state[i] = (state[i] + old[i]) | 0;
  }
  for (let i = 0; i < 8; i++) {
    for (let j = 3; j + 1; j--) {
      const b = (state[i] >> (j * 8)) & 255;
      result += (b < 16 ? "0" : "") + b.toString(16);
    }
  }
  return result;
}

async function sha256(str) {
  if (typeof crypto !== "undefined" && crypto.subtle) {
    const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(str));
    return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
  }
  return sha256Fallback(str);
}

function calcPrecoOficial(gramas, horas, isMontavel = false) {
  const g = Math.max(0, Number(gramas) || 0);
  const h = Math.max(0, Number(horas) || 0);
  const prep = isMontavel ? 25 : 15;
  const fil = g * 0.10;                     // PLA R$ 100/kg
  const ene = h * 0.15 * 0.95;              // Energia Bambu A1
  const maq = h * (2500 / 4000 + 0.15);     // Desgaste + manutencao
  const falha = (fil + ene + maq) * (1 / 0.9 - 1);
  const trab = (prep / 60) * 20;
  const emb = 6.0;                          // Embalagem R$ 6,00
  const custo = fil + ene + maq + falha + trab + emb;
  const preco = Math.ceil((custo * 2.0) / 0.5 - 1e-9) * 0.5;
  return Math.max(15, Math.round(preco * 100) / 100);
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
  snaps.forEach((s, idx) => {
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
  const dt = new Date().toISOString().slice(0, 10);
  a.download = `catalogo_backup_${dt}.json`;
  a.click();
  URL.revokeObjectURL(a.href);
  showToast("Backup JSON baixado!");
}

async function publishToGitHub() {
  const token = (localStorage.getItem(LS_GH_TOKEN) || "").trim();
  if (!token) {
    showToast("Configure seu GitHub Token na aba Backup primeiro!");
    switchAdminTab("backup");
    return;
  }
  showToast("Publicando catálogo para todos os clientes...");
  try {
    const apiUrl = `https://api.github.com/repos/${GH_REPO}/contents/${GH_FILE}`;
    const getRes = await fetch(apiUrl, { headers: { Authorization: `Bearer ${token}`, Accept: "application/vnd.github+json" } });
    if (!getRes.ok) throw new Error(`Falha ao ler repositório (${getRes.status})`);
    const meta = await getRes.json();
    const jsonStr = JSON.stringify(catalog, null, 2);
    const b64 = btoa(unescape(encodeURIComponent(jsonStr)));
    const putRes = await fetch(apiUrl, {
      method: "PUT",
      headers: { Authorization: `Bearer ${token}`, Accept: "application/vnd.github+json", "Content-Type": "application/json" },
      body: JSON.stringify({
        message: "chore(admin): atualiza catalogo 3D pelo painel admin",
        content: b64,
        sha: meta.sha,
      }),
    });
    if (!putRes.ok) throw new Error(`Erro ao publicar (${putRes.status})`);
    showToast("🚀 Publicado! Em ~30s todos os clientes verão as novidades!");
  } catch (err) {
    showToast("Erro ao publicar: " + err.message);
  }
}

// ---------- Products List & Editor ----------
function renderProducts() {
  const q = ($("admin-search").value || "").trim().toLowerCase();
  const list = $("admin-list");
  list.innerHTML = "";
  const items = catalog?.produtos || [];
  $("admin-status").textContent = `${items.length} peças no catálogo • Backup automático ativo`;

  items.forEach((p, idx) => {
    if (q && !(`${p.nome} ${p.categoria}`.toLowerCase().includes(q))) return;
    const row = document.createElement("div");
    row.className = "admin-item";
    row.innerHTML = `
      <div class="admin-item-info">
        <strong>${p.nome}</strong>
        <span>${p.categoria} • ~${p.peso_g || 0}g / ${p.horas_est || 0}h • <b style="color:var(--green)">R$ ${Number(p.preco || 0).toFixed(2).replace(".", ",")}</b></span>
      </div>
      <div class="admin-item-actions">
        <button type="button" class="btn-sm primary">Editar</button>
      </div>
    `;
    row.querySelector("button").onclick = () => openEditor(idx);
    list.appendChild(row);
  });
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
    if (q && !(`${p.nome} ${p.categoria}`.toLowerCase().includes(q))) return;
    const row = document.createElement("div");
    row.className = "price-row";
    row.innerHTML = `
      <div class="price-row-info">
        <strong>${p.nome}</strong>
        <span>${p.categoria} • ~${p.peso_g || 0}g / ${p.horas_est || 0}h</span>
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
  showToast(changed ? `✓ ${changed} preço(s) atualizados!` : "Nenhuma alteração de preço.");
}

function recalcPrices() {
  if (!catalog) return;
  if (!confirm("Recalcular todos os preços na fórmula PLA R$100/kg + R$6 emb. + 100% lucro?")) return;
  catalog.produtos.forEach((p) => {
    p.preco = calcPrecoOficial(p.peso_g || 40, p.horas_est || 2, Boolean(p.montavel));
  });
  saveDraftAndSnapshot("Recálculo em lote (preços)");
  renderProducts();
  renderPrices();
  showToast("Todos os preços recalculados!");
}

function openEditor(idx) {
  editingIndex = idx;
  const isNew = idx < 0;
  const p = isNew
    ? { id: `peca-${Date.now()}`, nome: "", categoria: "Colecionáveis Harry Potter", peso_g: 50, horas_est: 2.0, altura_mm: 100, preco: 35.0, descricao: "", montavel: false, modelo_3d: "" }
    : catalog.produtos[idx];
  $("editor-heading").textContent = isNew ? "Nova Peça no Catálogo" : "Editar Peça";
  $("ed-nome").value = p.nome || "";
  $("ed-cat").value = p.categoria || "Colecionáveis Harry Potter";
  $("ed-peso").value = p.peso_g ?? 50;
  $("ed-horas").value = p.horas_est ?? 2.0;
  $("ed-altura").value = p.altura_mm ?? 100;
  $("ed-preco").value = p.preco ?? 35.0;
  $("ed-desc").value = p.descricao || "";
  $("btn-ed-delete").hidden = isNew;
  $("editor-sheet").hidden = false;
}

function closeEditor() {
  $("editor-sheet").hidden = true;
}

function switchAdminTab(tab) {
  document.querySelectorAll(".dock-btn").forEach((b) => b.classList.toggle("active", b.dataset.atab === tab));
  $("tab-products").hidden = tab !== "products";
  $("tab-prices").hidden = tab !== "prices";
  $("tab-backup").hidden = tab !== "backup";
  $("tab-security").hidden = tab !== "security";
  if (tab === "prices") renderPrices();
}

// ---------- Auth & Boot ----------
async function ensurePasswordHash() {
  let h = localStorage.getItem(LS_PASS_HASH);
  if (!h) {
    h = await sha256(DEFAULT_PASS);
    localStorage.setItem(LS_PASS_HASH, h);
  }
  return h;
}

async function bootAdmin() {
  $("login-screen").hidden = true;
  $("admin-app").hidden = false;
  $("gh-token").value = localStorage.getItem(LS_GH_TOKEN) || "";

  const draft = localStorage.getItem(LS_CATALOG_DRAFT);
  if (draft) {
    try {
      catalog = JSON.parse(draft);
    } catch (_) {}
  }
  if (!catalog) {
    const res = await fetch("./data/catalogo.json");
    catalog = await res.json();
    saveDraftAndSnapshot("Cópia inicial carregada");
  }
  renderProducts();
  renderSnapshots();
}

$("login-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  const user = $("login-user").value.trim().toLowerCase();
  const passHash = await sha256($("login-pass").value.trim());
  const storedHash = await ensurePasswordHash();
  if (user === DEFAULT_USER && passHash === storedHash) {
    localStorage.setItem(LS_SESSION, "ok");
    $("login-err").hidden = true;
    bootAdmin();
  } else {
    $("login-err").hidden = false;
  }
});

$("btn-reset-pass").onclick = () => {
  if (!confirm("Redefinir a senha do Admin para o padrão (maker3d2026)? Suas edições de preço não são afetadas.")) return;
  localStorage.removeItem(LS_PASS_HASH);
  localStorage.removeItem(LS_SESSION);
  $("login-err").hidden = true;
  $("login-pass").value = "";
  $("login-pass").focus();
  showToast("Senha redefinida! Entre com admin / maker3d2026.");
};

$("btn-logout").onclick = () => {
  localStorage.removeItem(LS_SESSION);
  location.reload();
};

$("admin-search").addEventListener("input", renderProducts);
$("btn-new-product").onclick = () => openEditor(-1);
$("price-search").addEventListener("input", renderPrices);
$("btn-save-prices").onclick = savePrices;
$("btn-recalc-prices").onclick = recalcPrices;
$("btn-publish-prices").onclick = publishToGitHub;
$("btn-close-editor").onclick = closeEditor;
$("editor-scrim").onclick = closeEditor;
$("btn-quick-backup").onclick = () => {
  saveDraftAndSnapshot("Backup manual");
  exportBackupJson();
};
$("btn-export-json").onclick = exportBackupJson;
$("btn-publish-gh").onclick = publishToGitHub;
$("btn-publish-gh-2").onclick = publishToGitHub;

$("btn-save-token").onclick = () => {
  localStorage.setItem(LS_GH_TOKEN, $("gh-token").value.trim());
  showToast("Token salvo com segurança neste aparelho!");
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

$("btn-recalc-all").onclick = () => {
  if (!confirm("Recalcular todos os preços na fórmula PLA R$100/kg + R$6 emb. + 100% lucro?")) return;
  catalog.produtos.forEach((p) => {
    p.preco = calcPrecoOficial(p.peso_g || 40, p.horas_est || 2, Boolean(p.montavel));
  });
  saveDraftAndSnapshot("Recálculo em lote");
  renderProducts();
  showToast("Todos os preços recalculados!");
};

$("btn-ed-calc").onclick = () => {
  const isMont = editingIndex >= 0 && catalog.produtos[editingIndex]?.montavel;
  $("ed-preco").value = calcPrecoOficial($("ed-peso").value, $("ed-horas").value, isMont);
  showToast("Preço calculado na sua fórmula!");
};

$("editor-form").addEventListener("submit", (e) => {
  e.preventDefault();
  const data = {
    nome: $("ed-nome").value.trim(),
    categoria: $("ed-cat").value,
    peso_g: Number($("ed-peso").value) || 0,
    horas_est: Number($("ed-horas").value) || 0,
    altura_mm: Number($("ed-altura").value) || 100,
    preco: Number($("ed-preco").value) || 15,
    descricao: $("ed-desc").value.trim(),
  };
  if (editingIndex < 0) {
    catalog.produtos.unshift({ id: `peca-${Date.now()}`, montavel: false, modelo_3d: "", fotos: [], ...data });
    saveDraftAndSnapshot(`Adicionou: ${data.nome.slice(0, 28)}`);
  } else {
    Object.assign(catalog.produtos[editingIndex], data);
    saveDraftAndSnapshot(`Editou: ${data.nome.slice(0, 28)}`);
  }
  closeEditor();
  renderProducts();
  showToast("Peça salva + backup automático criado!");
});

$("btn-ed-delete").onclick = () => {
  if (editingIndex < 0) return;
  const p = catalog.produtos[editingIndex];
  if (!confirm(`Excluir "${p.nome}" do catálogo?`)) return;
  catalog.produtos.splice(editingIndex, 1);
  saveDraftAndSnapshot(`Excluiu: ${p.nome.slice(0, 28)}`);
  closeEditor();
  renderProducts();
  showToast("Peça excluída (você pode restaurar na aba Backup).");
};

$("btn-change-pass").onclick = async () => {
  const np = $("new-pass").value.trim();
  if (np.length < 4) {
    showToast("Use pelo menos 4 caracteres.");
    return;
  }
  localStorage.setItem(LS_PASS_HASH, await sha256(np));
  $("new-pass").value = "";
  showToast("Senha alterada com sucesso!");
};

$("btn-copy-client-link").onclick = async () => {
  try {
    await navigator.clipboard.writeText("https://watson9898.github.io/catalogo-engenheiro-maker-3d/");
    showToast("Link dos clientes copiado!");
  } catch (_) {}
};

document.querySelectorAll(".dock-btn").forEach((b) => b.addEventListener("click", () => switchAdminTab(b.dataset.atab)));

ensurePasswordHash().then(() => {
  if (localStorage.getItem(LS_SESSION) === "ok") bootAdmin();
});
