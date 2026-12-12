// Motor de calculo do Orca3D (sem dependencias; funciona no navegador e no Node)
(function (root) {
  'use strict';

  const DEFAULTS = {
    filPreco: 100,        // R$ pagos no lote de filamento (PLA R$100/kg)
    filRolos: 1,          // quantos rolos no lote
    filGramasRolo: 1000,  // gramas por rolo
    impPreco: 2500,       // R$ da impressora
    impVidaHoras: 4000,   // horas de vida util comercial estimada (3.000 a 5.000 h)
    manutHora: 0.15,      // R$/h de manutencao (bico, PEI, graxa, correias)
    kwhPorHora: 0.15,     // consumo medio real da Bambu A1 em PLA com mesa aquecida (~150W)
    tarifaKwh: 0.95,      // R$/kWh da conta de luz
    falhaPct: 10,         // % de impressoes que falham
    valorHora: 20,        // R$/h do seu trabalho (modelagem, preparo, acabamento, atendimento)
    preparoMin: 15,       // minutos padrao de preparo/retirada/atendimento por orcamento
    lucroPct: 100,        // % de lucro sobre o custo
    taxaPlataforma: 0,    // % cobrada por Shopee/Mercado Livre etc. (canal personalizado)
    taxaFixa: 0,          // R$ taxa fixa por pedido no marketplace (canal personalizado)
    minimo: 15,           // pedido minimo em R$
    arredondar: 0.5,      // arredonda o preco para cima neste passo (0 = nao arredonda)
    investimento: 2700,   // impressora + primeiro filamento, para o painel de retorno
    nomeNegocio: '',
    chavePix: '(35) 99899-3135',
    validadeDias: 7,
  };

  // Consumo medio real na Bambu Lab A1 por material (mesa aquecida + hotend)
  const FILAMENT_PRESETS = {
    PLA:  { nome: 'PLA',  kwhPorHora: 0.15, precoKgPadrao: 100.00 },
    PETG: { nome: 'PETG', kwhPorHora: 0.18, precoKgPadrao: 95.00 },
    ABS:  { nome: 'ABS',  kwhPorHora: 0.22, precoKgPadrao: 110.00 },
    TPU:  { nome: 'TPU',  kwhPorHora: 0.13, precoKgPadrao: 130.00 },
  };

  // Canais de venda rapidos (taxas reais Brasil 2026 - alinhado com Orcamento 3D)
  const CHANNELS = {
    direto:      { nome: 'Direto', taxaPlataforma: 0, taxaFixa: 0 },
    shopee:      { nome: 'Shopee', taxaPlataforma: 20, taxaFixa: 4 },
    ml_classico: { nome: 'ML Clássico', taxaPlataforma: 13, taxaFixa: 6.5 },
    ml:          { nome: 'ML Premium+Frete', taxaPlataforma: 16.5, taxaFixa: 14.45 },
    hotmart:     { nome: 'Hotmart', taxaPlataforma: 9.9, taxaFixa: 1 },
    custom:      { nome: 'Personalizado', taxaPlataforma: null, taxaFixa: null },
  };

  // Cupons iniciais (editaveis em Ajustes)
  const DEFAULT_COUPONS = [
    { codigo: 'PIX5', tipo: 'pct', valor: 5 },
    { codigo: 'BEMVINDO10', tipo: 'pct', valor: 10 },
    { codigo: 'PROMO15', tipo: 'pct', valor: 15 },
    { codigo: 'VIP20', tipo: 'pct', valor: 20 },
  ];

  function parseNum(v) {
    if (typeof v === 'number') return isFinite(v) && v > 0 ? v : 0;
    let s = String(v == null ? '' : v).trim().replace(/[^\d.,-]/g, '');
    if (!s) return 0;
    if (s.includes(',')) s = s.replace(/\./g, '').replace(',', '.');
    const n = parseFloat(s);
    return isFinite(n) && n > 0 ? n : 0;
  }

  function fmtBRL(n) {
    const neg = Number(n) < 0;
    const abs = Math.abs(Number(n) || 0);
    return (neg ? '-R$ ' : 'R$ ') + abs.toFixed(2).replace('.', ',').replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  }

  function findCoupon(code, list) {
    const clean = String(code || '').trim().toUpperCase();
    if (!clean) return null;
    const arr = Array.isArray(list) ? list : DEFAULT_COUPONS;
    return arr.find(c => String(c.codigo || '').trim().toUpperCase() === clean) || null;
  }

  // Referencia de preco praticado no mercado brasileiro (FDM PLA/PETG)
  function marketBenchmark(gramas, horas, qtd, preco) {
    const g = parseNum(gramas), h = parseNum(horas), q = Math.max(1, Math.round(parseNum(qtd) || 1));
    if (!g || !h) return null;
    const baixo = Math.round(Math.max(15, g * 0.25 + h * 5.0) * q);
    const medio = Math.round(Math.max(22, g * 0.40 + h * 8.0) * q);
    const alto  = Math.round(Math.max(32, g * 0.65 + h * 12.0) * q);
    let status = 'competitivo', label = 'Preço competitivo', dica = 'Justo para o cliente e dentro do padrão de mercado BR.';
    if (preco < baixo * 0.92) {
      status = 'baixo';
      label = 'Abaixo do mercado';
      dica = 'Você pode estar cobrando barato demais — há margem para subir o lucro.';
    } else if (preco > alto * 1.05) {
      status = 'alto';
      label = 'Acima da média';
      dica = 'Ok para peças exclusivas, acabamento especial ou venda em marketplace.';
    }
    return { baixo, medio, alto, status, label, dica };
  }

  function calcQuote(job, cfg) {
    const c = Object.assign({}, DEFAULTS, cfg || {});
    const ch = CHANNELS[job.canal];
    const taxaPct = ch && ch.taxaPlataforma != null ? ch.taxaPlataforma : parseNum(c.taxaPlataforma);
    const taxaFixaUnit = ch && ch.taxaFixa != null ? ch.taxaFixa : parseNum(c.taxaFixa);

    const gramas = parseNum(job.gramas), horas = parseNum(job.horas);
    const qtd = Math.max(1, Math.round(parseNum(job.qtd) || 1));
    const precoKgJob = parseNum(job.precoKg);
    const precoGrama = precoKgJob > 0
      ? precoKgJob / 1000
      : parseNum(c.filPreco) / Math.max(1, parseNum(c.filRolos) * parseNum(c.filGramasRolo));
    const matPreset = job.material && FILAMENT_PRESETS[job.material];
    const kwhHora = parseNum(job.kwhPorHora) || (matPreset ? matPreset.kwhPorHora : parseNum(c.kwhPorHora));
    const maqHora = parseNum(c.impPreco) / Math.max(1, parseNum(c.impVidaHoras)) + parseNum(c.manutHora);
    const falha = Math.min(parseNum(c.falhaPct), 90) / 100;

    const fil = gramas * precoGrama * qtd;
    const ene = horas * kwhHora * parseNum(c.tarifaKwh) * qtd;
    const maq = horas * maqHora * qtd;
    const resFalha = (fil + ene + maq) * (1 / (1 - falha) - 1);
    const trab = parseNum(job.horasTrabalho) * parseNum(c.valorHora);
    const extras = parseNum(job.extras);

    const itens = [
      { nome: 'Filamento' + (job.material ? ' (' + job.material + ')' : ''), valor: fil },
      { nome: 'Energia', valor: ene },
      { nome: 'Desgaste da impressora', valor: maq },
      { nome: 'Reserva p/ falhas', valor: resFalha },
      { nome: 'Seu trabalho', valor: trab },
      { nome: 'Extras / embalagem', valor: extras },
    ];
    const custo = itens.reduce((s, i) => s + i.valor, 0);
    const taxa = Math.min(taxaPct, 90) / 100;
    const taxaFixa = taxaFixaUnit > 0 ? taxaFixaUnit : 0;
    let precoCalc = (custo * (1 + parseNum(c.lucroPct) / 100) + taxaFixa) / (1 - taxa);
    const passo = parseNum(c.arredondar);
    if (passo) precoCalc = Math.ceil(precoCalc / passo - 1e-9) * passo;
    const minimo = parseNum(c.minimo);
    const minimoAplicado = precoCalc < minimo;
    if (minimoAplicado) precoCalc = minimo;
    precoCalc = Math.round(precoCalc * 100) / 100;

    // Cupom de desconto
    const cupom = job.cupomObj || null;
    let desconto = 0;
    if (cupom && precoCalc > 0) {
      if (cupom.tipo === 'fixo') desconto = Math.min(precoCalc, parseNum(cupom.valor));
      else desconto = precoCalc * Math.min(90, parseNum(cupom.valor)) / 100;
      desconto = Math.round(desconto * 100) / 100;
    }

    let preco = Math.max(0, Math.round((precoCalc - desconto) * 100) / 100);
    const manual = parseNum(job.precoManual);
    const precoEditado = manual > 0;
    if (precoEditado) {
      preco = Math.round(manual * 100) / 100;
      if (cupom) desconto = Math.max(0, Math.round((precoCalc - preco) * 100) / 100);
    }

    const taxaValor = Math.round((preco * taxa + (preco > 0 ? taxaFixa : 0)) * 100) / 100;
    const lucro = preco - taxaValor - custo;
    const ganhoTotal = lucro + trab;
    const mercado = marketBenchmark(gramas, horas, qtd, preco);
    return {
      itens, custo, preco, precoCalc, precoEditado, desconto, cupom,
      precoUnit: preco / qtd, taxaValor, taxaPct, taxaFixa, lucro, ganhoTotal,
      margem: preco ? lucro / preco : 0, minimoAplicado: minimoAplicado && !precoEditado && !desconto,
      qtd, gramas, horas, mercado,
    };
  }

  const api = { DEFAULTS, FILAMENT_PRESETS, CHANNELS, DEFAULT_COUPONS, parseNum, fmtBRL, findCoupon, marketBenchmark, calcQuote };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.Calc = api;
})(this);
