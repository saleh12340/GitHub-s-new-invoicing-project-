'use strict';

const $ = id => document.getElementById(id);
const DB_NAME = 'AlazziInvoiceDB';
const DB_VERSION = 2;
const SETTINGS_KEY = 'alazzi_settings_v1';
const LAST_BACKUP_KEY = 'alazzi_last_backup_v1';
const STORES = ['invoices', 'customers', 'suppliers', 'products', 'notes', 'ledger', 'stockMovements'];

const DEFAULT_SETTINGS = {
  storeName: 'فاتورة العزي',
  storeSub: 'نظام إدارة الفواتير والمبيعات',
  storePhone: '',
  storeAddress: '',
  currency: 'ر.س',
  taxRate: 0,
  lowStock: 5,
  receiptFooter: 'شكراً لتعاملكم معنا',
  darkMode: false
};

let db = null;
let currentPage = 'dashboard';
let currentInvoiceId = null;
let currentInvoiceCreatedAt = null;
let currentInvoiceFilter = 'all';
let currentPartyTab = 'customers';
let currentInvTab = 'products';
let currentProductFilter = 'all';
let currentMovementFilter = 'all';
let lineSeq = 0;
let productsCache = [];
let partiesCache = [];
let settings = loadSettings();
let toastTimer = null;

/* ═══════════════ SETTINGS & THEME ═══════════════ */
function loadSettings() {
  try {
    const raw = localStorage.getItem(SETTINGS_KEY);
    if (!raw) return { ...DEFAULT_SETTINGS };
    const parsed = JSON.parse(raw);
    return { ...DEFAULT_SETTINGS, ...parsed };
  } catch (_) {
    return { ...DEFAULT_SETTINGS };
  }
}

function saveSettingsToStorage(next) {
  settings = { ...DEFAULT_SETTINGS, ...next };
  try {
    localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
  } catch (_) {}
  applySettingsUI();
}

function applySettingsUI() {
  const name = settings.storeName || DEFAULT_SETTINGS.storeName;
  const sub = settings.storeSub || DEFAULT_SETTINGS.storeSub;
  $('headerStoreName').textContent = name;
  $('headerStoreSub').textContent = sub;
  document.title = name;

  const isDark = Boolean(settings.darkMode);
  document.body.classList.toggle('dark', isDark);
  $('themeIconMoon').classList.toggle('hidden', isDark);
  $('themeIconSun').classList.toggle('hidden', !isDark);
  if (window.AlazziNative && typeof window.AlazziNative.setDarkMode === 'function') {
    try { window.AlazziNative.setDarkMode(isDark); } catch (_) {}
  }

  // Update settings form fields
  $('setStoreName').value = settings.storeName || '';
  $('setStoreSub').value = settings.storeSub || '';
  $('setStorePhone').value = settings.storePhone || '';
  $('setStoreAddress').value = settings.storeAddress || '';
  $('setCurrency').value = settings.currency || '';
  $('setTaxRate').value = Number(settings.taxRate) || 0;
  $('setLowStock').value = Number(settings.lowStock) || 0;
  $('setReceiptFooter').value = settings.receiptFooter || '';

  calculate();
}

function updateLastBackupLabel() {
  const el = $('lastBackupLabel');
  if (!el) return;
  try {
    const ts = localStorage.getItem(LAST_BACKUP_KEY);
    if (!ts) {
      el.textContent = 'آخر نسخة احتياطية: لم يتم التصدير بعد';
    } else {
      const d = new Date(Number(ts));
      el.textContent = 'آخر نسخة احتياطية: ' + d.toLocaleDateString('ar-EG') + ' ' + d.toLocaleTimeString('ar-EG', { hour: '2-digit', minute: '2-digit' });
    }
  } catch (_) {}
}

/* ═══════════════ HELPERS ═══════════════ */
function safe(s) {
  return String(s ?? '').replace(/[&<>"']/g, c => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  }[c]));
}

function num(n) {
  return new Intl.NumberFormat('en-US', { maximumFractionDigits: 2 }).format(Number(n) || 0);
}

function money(n) {
  const cur = (settings.currency || '').trim();
  return cur ? num(n) + ' ' + cur : num(n);
}

function today() {
  const d = new Date();
  return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
}

function daysAgo(n) {
  const d = new Date();
  d.setDate(d.getDate() - n);
  return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
}

function dayLabel(isoDate) {
  try {
    const d = new Date(isoDate + 'T00:00:00');
    return d.toLocaleDateString('ar-EG', { weekday: 'short' });
  } catch (_) {
    return isoDate.slice(5);
  }
}

function partyKey(kind, name) {
  return kind + ':' + String(name || '').trim().toLocaleLowerCase();
}

function round2(n) {
  return Math.round((Number(n) || 0) * 100) / 100;
}

function say(text, variant = 'info') {
  const el = $('toast');
  el.textContent = text;
  el.className = 'toast screen-only show ' + variant;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    el.classList.remove('show');
  }, 2200);
}

function movementKindLabel(kind) {
  if (kind === 'invoice') return 'فاتورة';
  if (kind === 'invoice_reversal') return 'عكس فاتورة';
  if (kind === 'adjustment') return 'تسوية مخزون';
  return kind || 'حركة';
}

function ledgerKindLabel(kind) {
  if (kind === 'invoice') return 'فاتورة';
  if (kind === 'invoice_reversal') return 'عكس فاتورة';
  if (kind === 'payment') return 'سداد / تحصيل';
  return kind || 'حركة';
}

function emptyState(title, subtitle) {
  return `<div class="empty-state">
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M21 16V8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16z"/><polyline points="3.27 6.96 12 12.01 20.73 6.96"/><line x1="12" y1="22.08" x2="12" y2="12"/></svg>
    <b>${safe(title)}</b>
    <small>${safe(subtitle || '')}</small>
  </div>`;
}

/* ═══════════════ INDEXEDDB ═══════════════ */
function openDB() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const d = req.result;
      for (const name of STORES) {
        if (!d.objectStoreNames.contains(name)) {
          const s = d.createObjectStore(name, { keyPath: 'id', autoIncrement: true });
          s.createIndex('date', 'date', { unique: false });
          if (name === 'ledger') {
            s.createIndex('partyKey', 'partyKey', { unique: false });
            s.createIndex('sourceInvoiceId', 'sourceInvoiceId', { unique: false });
          }
          if (name === 'stockMovements') {
            s.createIndex('productId', 'productId', { unique: false });
          }
        }
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

function tx(store, mode = 'readonly') {
  return db.transaction(store, mode).objectStore(store);
}

function all(store) {
  return new Promise((resolve, reject) => {
    const r = tx(store).getAll();
    r.onsuccess = () => resolve(r.result || []);
    r.onerror = () => reject(r.error);
  });
}

function put(store, obj) {
  return new Promise((resolve, reject) => {
    const r = tx(store, 'readwrite').put(obj);
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  });
}

function add(store, obj) {
  return new Promise((resolve, reject) => {
    const r = tx(store, 'readwrite').add(obj);
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  });
}

function del(store, id) {
  return new Promise((resolve, reject) => {
    const r = tx(store, 'readwrite').delete(id);
    r.onsuccess = () => resolve();
    r.onerror = () => reject(r.error);
  });
}

function clearStore(store) {
  return new Promise((resolve, reject) => {
    const r = tx(store, 'readwrite').clear();
    r.onsuccess = () => resolve();
    r.onerror = () => reject(r.error);
  });
}

/* ═══════════════ MODAL SYSTEM ═══════════════ */
function openModal(title, htmlContent, onBind) {
  $('modalTitle').textContent = title;
  $('modalBody').innerHTML = htmlContent;
  $('modalBackdrop').classList.remove('hidden');
  if (typeof onBind === 'function') onBind($('modalBody'));
}

function closeModal() {
  $('modalBackdrop').classList.add('hidden');
  $('modalBody').innerHTML = '';
}

function isModalOpen() {
  return !$('modalBackdrop').classList.contains('hidden');
}

function confirmDialog(title, message, confirmLabel = 'تأكيد', danger = true) {
  return new Promise(resolve => {
    let resolved = false;
    const finish = val => {
      if (resolved) return;
      resolved = true;
      closeModal();
      resolve(val);
    };
    openModal(title, `
      <p style="margin:2px 0 14px;color:var(--muted);line-height:1.6;">${safe(message)}</p>
      <div class="modal-actions">
        <button type="button" class="btn btn-outline" id="dlgCancel">إلغاء</button>
        <button type="button" class="btn ${danger ? 'btn-danger' : 'btn-primary'}" id="dlgConfirm">${safe(confirmLabel)}</button>
      </div>
    `, body => {
      body.querySelector('#dlgCancel').onclick = () => finish(false);
      body.querySelector('#dlgConfirm').onclick = () => finish(true);
    });
  });
}

$('modalCloseBtn').onclick = closeModal;
$('modalBackdrop').addEventListener('click', e => {
  if (e.target === $('modalBackdrop')) closeModal();
});

/* ═══════════════ NAVIGATION ═══════════════ */
function page(id) {
  if (!$(id)) id = 'dashboard';
  currentPage = id;
  document.querySelectorAll('.page').forEach(x => x.classList.add('hidden'));
  $(id).classList.remove('hidden');
  document.querySelectorAll('.nav-btn').forEach(b => {
    b.classList.toggle('active', b.dataset.page === id);
  });
  window.scrollTo({ top: 0, behavior: 'auto' });

  if (id === 'dashboard') renderDashboard();
  if (id === 'invoice') updatePartyBalanceHint();
  if (id === 'invoices') renderInvoices();
  if (id === 'partiesPage') renderParties();
  if (id === 'inventoryPage') renderInventoryActiveTab();
  if (id === 'settings') renderSettingsStats();
}

document.querySelectorAll('[data-page]').forEach(b => {
  b.addEventListener('click', () => page(b.dataset.page));
});

window.AlazziHandleBack = function () {
  if (isModalOpen()) {
    closeModal();
    return true;
  }
  if (currentPage !== 'dashboard') {
    page('dashboard');
    return true;
  }
  return false;
};

/* ═══════════════ CACHES & DATALISTS ═══════════════ */
async function refreshCaches() {
  const [prods, custs, sups] = await Promise.all([
    all('products'),
    all('customers'),
    all('suppliers')
  ]);
  productsCache = prods;
  partiesCache = [...custs.map(c => ({ ...c, kind: 'customers' })), ...sups.map(s => ({ ...s, kind: 'suppliers' }))];
  $('productOptions').innerHTML = prods.map(x => `<option value="${safe(x.name)}"></option>`).join('');
  updatePartiesDatalist();
}

function updatePartiesDatalist() {
  const type = $('invoiceType').value;
  const preferredKind = type === 'شراء' ? 'suppliers' : 'customers';
  const sorted = [...partiesCache].sort((a, b) => (a.kind === preferredKind ? -1 : 1) - (b.kind === preferredKind ? -1 : 1));
  $('parties').innerHTML = sorted.map(x => `<option value="${safe(x.name)}"></option>`).join('');
}

/* ═══════════════ LEDGER & PARTY HELPERS ═══════════════ */
function buildBalanceMap(ledger) {
  const map = new Map();
  for (const row of ledger) {
    const key = row.partyKey;
    if (!key) continue;
    const prev = map.get(key) || { debit: 0, credit: 0 };
    prev.debit += Number(row.debit) || 0;
    prev.credit += Number(row.credit) || 0;
    map.set(key, prev);
  }
  return map;
}

async function ledgerSummary(kind, name) {
  const key = partyKey(kind, name);
  const rows = (await all('ledger'))
    .filter(x => x.partyKey === key)
    .sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
  const debit = rows.reduce((v, x) => v + (Number(x.debit) || 0), 0);
  const credit = rows.reduce((v, x) => v + (Number(x.credit) || 0), 0);
  return { balance: debit - credit, debit, credit, rows };
}

/* ═══════════════ DASHBOARD ═══════════════ */
async function renderDashboard() {
  const [invoices, ledger, products] = await Promise.all([
    all('invoices'),
    all('ledger'),
    all('products')
  ]);

  const td = today();
  $('dashTodayDate').textContent = new Date().toLocaleDateString('ar-EG', {
    weekday: 'long', day: 'numeric', month: 'short'
  });

  const todaySales = invoices
    .filter(x => x.date === td && x.type !== 'شراء')
    .reduce((s, x) => s + (Number(x.total) || 0), 0);
  const todayPurchases = invoices
    .filter(x => x.date === td && x.type === 'شراء')
    .reduce((s, x) => s + (Number(x.total) || 0), 0);

  // Cash collected today (paid on today's sales + customer payments today)
  const todaySalePaid = invoices
    .filter(x => x.date === td && x.type !== 'شراء')
    .reduce((s, x) => s + (Number(x.paid) || 0), 0);
  const todayCustPayments = ledger
    .filter(x => x.date === td && x.kind === 'payment' && x.partyKind === 'customers')
    .reduce((s, x) => s + (Number(x.credit) || 0), 0);

  // Receivables & Payables from ledger
  const balMap = buildBalanceMap(ledger);
  let receivables = 0;
  let payables = 0;
  for (const [k, v] of balMap.entries()) {
    const net = v.debit - v.credit;
    if (k.startsWith('customers:') && net > 0) receivables += net;
    if (k.startsWith('suppliers:') && net < 0) payables += Math.abs(net);
  }

  $('dashTodaySales').textContent = money(todaySales);
  $('dashTodayPurchases').textContent = money(todayPurchases);
  $('dashTodayCollected').textContent = money(todaySalePaid + todayCustPayments);
  $('dashTotalInvoices').textContent = num(invoices.length);
  $('dashReceivables').textContent = money(receivables);
  $('dashPayables').textContent = money(payables);

  // Low stock banner
  const threshold = Number(settings.lowStock) || 0;
  const lowItems = threshold > 0
    ? products.filter(p => (Number(p.stock) || 0) <= (p.lowStock !== undefined ? Number(p.lowStock) : threshold))
    : [];
  if (lowItems.length > 0) {
    $('lowStockBanner').classList.remove('hidden');
    $('lowStockTitle').textContent = `تنبيه: ${num(lowItems.length)} أصناف منخفضة المخزون`;
    $('lowStockDesc').textContent = lowItems.slice(0, 3).map(p => `${p.name} (${num(p.stock)})`).join(' · ');
  } else {
    $('lowStockBanner').classList.add('hidden');
  }

  // Last 7 days bar chart
  const days = [];
  for (let i = 6; i >= 0; i--) {
    const d = daysAgo(i);
    const sales = invoices.filter(x => x.date === d && x.type !== 'شراء').reduce((s, x) => s + (Number(x.total) || 0), 0);
    const purchases = invoices.filter(x => x.date === d && x.type === 'شراء').reduce((s, x) => s + (Number(x.total) || 0), 0);
    days.push({ date: d, label: dayLabel(d), sales, purchases });
  }
  const maxVal = Math.max(1, ...days.map(x => Math.max(x.sales, x.purchases)));
  $('weeklyChart').innerHTML = days.map(x => {
    const sh = Math.max(x.sales > 0 ? 8 : 3, Math.round((x.sales / maxVal) * 88));
    const ph = Math.max(x.purchases > 0 ? 8 : 3, Math.round((x.purchases / maxVal) * 88));
    return `<div class="chart-col" title="${safe(x.date)} — مبيعات: ${num(x.sales)} | مشتريات: ${num(x.purchases)}">
      <div class="bar-pair">
        <div class="bar sales" style="height:${sh}px"></div>
        <div class="bar purchases" style="height:${ph}px"></div>
      </div>
      <span class="chart-day">${safe(x.label)}</span>
    </div>`;
  }).join('');

  // Recent invoices
  const recent = [...invoices].sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0)).slice(0, 5);
  $('dashRecentInvoices').innerHTML = recent.length
    ? recent.map(inv => {
      const due = Math.max(0, (Number(inv.total) || 0) - (Number(inv.paid) || 0));
      const cls = inv.type === 'شراء' ? 'purchase' : 'sale';
      return `<div class="mini-row" data-open-inv="${inv.id}">
        <div>
          <b>${safe(inv.type)} #${safe(inv.number)} <span class="status-pill ${cls}">${due <= 0.01 ? 'مسددة' : 'آجلة'}</span></b>
          <small>${safe(inv.date)} · ${safe(inv.party || 'عميل نقدي')}</small>
        </div>
        <div class="val">${money(inv.total)}</div>
      </div>`;
    }).join('')
    : emptyState('لا توجد فواتير بعد', 'اضغط على "فاتورة بيع" لإصدار أول فاتورة');

  $('dashRecentInvoices').querySelectorAll('[data-open-inv]').forEach(el => {
    el.onclick = () => loadInvoice(Number(el.dataset.openInv));
  });
}

/* ═══════════════ INVOICE EDITOR ═══════════════ */
function setInvoiceType(type) {
  const normalized = type === 'شراء' ? 'شراء' : 'بيع';
  $('invoiceType').value = normalized;
  $('typeSaleBtn').classList.toggle('active', normalized === 'بيع');
  $('typePurchaseBtn').classList.toggle('active', normalized === 'شراء');
  $('invoicePartyLabel').textContent = normalized === 'شراء' ? 'المورد' : 'العميل';
  updatePartiesDatalist();
  updatePartyBalanceHint();
}

$('typeSaleBtn').onclick = () => setInvoiceType('بيع');
$('typePurchaseBtn').onclick = () => setInvoiceType('شراء');

async function updatePartyBalanceHint() {
  const badge = $('invoicePartyBalanceBadge');
  const name = $('invoiceParty').value.trim();
  if (!name) {
    badge.classList.add('hidden');
    return;
  }
  const kind = $('invoiceType').value === 'شراء' ? 'suppliers' : 'customers';
  const s = await ledgerSummary(kind, name);
  if (Math.abs(s.balance) < 0.01 && s.rows.length === 0) {
    badge.classList.add('hidden');
    return;
  }
  badge.classList.remove('hidden');
  badge.classList.toggle('clear', Math.abs(s.balance) < 0.01);
  badge.textContent = 'الرصيد: ' + money(s.balance);
}

$('invoiceParty').addEventListener('change', updatePartyBalanceHint);
$('invoiceParty').addEventListener('blur', updatePartyBalanceHint);

function findProductByName(name) {
  const needle = String(name || '').trim().toLocaleLowerCase();
  if (!needle) return null;
  return productsCache.find(p => String(p.name || '').trim().toLocaleLowerCase() === needle) || null;
}

function makeLine(item = {}) {
  const card = document.createElement('div');
  card.className = 'line-card';
  card.dataset.key = String(++lineSeq);
  const initQty = item.qty ?? 1;
  const initTotal = item.total ?? 0;
  if (item.unitPrice !== undefined && Number(item.unitPrice) > 0) {
    card.dataset.unitPrice = String(Number(item.unitPrice));
  } else {
    card.dataset.unitPrice = '';
  }

  card.innerHTML = `
    <div class="line-row-grid">
      <input class="line-total" type="number" min="0" step="any" inputmode="decimal" placeholder="0" aria-label="الإجمالي">
      <input class="line-qty" type="number" min="0" step="any" inputmode="decimal" placeholder="1" aria-label="الكمية">
      <input class="line-name" list="productOptions" placeholder="اسم الصنف" autocomplete="off" aria-label="الصنف">
      <button class="line-del-btn" type="button" aria-label="حذف البند">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>
      </button>
    </div>
    <div class="line-meta-stock hidden"></div>
  `;

  const nameEl = card.querySelector('.line-name');
  const qtyEl = card.querySelector('.line-qty');
  const totalEl = card.querySelector('.line-total');
  const stockEl = card.querySelector('.line-meta-stock');

  nameEl.value = item.name || '';
  qtyEl.value = initQty;
  totalEl.value = round2(initTotal);

  const updateStockHint = () => {
    const p = findProductByName(nameEl.value);
    if (!p) {
      stockEl.classList.add('hidden');
      return;
    }
    const low = Number(p.stock) <= (p.lowStock !== undefined ? Number(p.lowStock) : (Number(settings.lowStock) || 0));
    stockEl.classList.remove('hidden');
    stockEl.classList.toggle('low', low);
    stockEl.textContent = `المتوفر: ${num(p.stock)}${p.unit ? ' ' + p.unit : ''}${p.barcode ? ' · ' + p.barcode : ''}`;
  };

  nameEl.addEventListener('change', () => {
    const p = findProductByName(nameEl.value);
    if (p && (!totalEl.value || Number(totalEl.value) === 0)) {
      const price = Number(p.price) || 0;
      card.dataset.unitPrice = price > 0 ? String(price) : '';
      const q = Number(qtyEl.value) || 1;
      totalEl.value = round2(q * price);
    }
    updateStockHint();
    calculate();
  });
  nameEl.addEventListener('input', () => {
    updateStockHint();
    calculate();
  });

  qtyEl.addEventListener('input', () => {
    const unit = Number(card.dataset.unitPrice);
    if (unit > 0) {
      const q = Number(qtyEl.value) || 0;
      totalEl.value = round2(q * unit);
    }
    calculate();
  });

  totalEl.addEventListener('input', () => {
    // Manual total entry clears fixed catalog unit price so future qty tweaks won't overwrite unexpectedly
    card.dataset.unitPrice = '';
    calculate();
  });

  card.querySelector('.line-del-btn').onclick = () => {
    card.remove();
    calculate();
  };

  updateStockHint();
  $('invoiceLines').appendChild(card);
  calculate();
  return card;
}

function getInvoiceLines() {
  return [...$('invoiceLines').querySelectorAll('.line-card')]
    .map(card => {
      const name = card.querySelector('.line-name').value.trim();
      const qty = Number(card.querySelector('.line-qty').value) || 0;
      const total = Number(card.querySelector('.line-total').value) || 0;
      return { name, qty, total };
    })
    .filter(x => x.name || x.total > 0);
}

function getInvoiceTotals() {
  const rows = getInvoiceLines();
  const subtotal = round2(rows.reduce((a, x) => a + x.total, 0));
  const discount = Math.max(0, Math.min(subtotal, Number($('invoiceDiscount').value) || 0));
  const taxRate = Math.max(0, Number(settings.taxRate) || 0);
  const taxable = Math.max(0, subtotal - discount);
  const tax = round2(taxable * (taxRate / 100));
  const total = round2(taxable + tax);
  const paid = Number($('paid').value) || 0;
  const due = round2(total - paid);
  return { rows, subtotal, discount, taxRate, tax, total, paid, due };
}

function calculate() {
  const t = getInvoiceTotals();
  $('subtotal').textContent = money(t.subtotal);
  $('taxLabel').textContent = `الضريبة (${num(t.taxRate)}%)`;
  $('taxAmount').textContent = money(t.tax);
  $('taxRow').classList.toggle('hidden', t.taxRate <= 0 && t.tax <= 0);
  $('total').textContent = money(t.total);
  $('due').textContent = money(t.due);

  const dueRow = $('dueRow');
  dueRow.classList.toggle('has-due', t.due > 0.01);
  dueRow.classList.toggle('settled', t.total > 0 && t.due <= 0.01);
}

$('invoiceDiscount').oninput = calculate;
$('paid').oninput = calculate;
$('payFullBtn').onclick = () => {
  const t = getInvoiceTotals();
  $('paid').value = t.total;
  calculate();
};
$('payZeroBtn').onclick = () => {
  $('paid').value = 0;
  calculate();
};

async function nextNumber() {
  const a = await all('invoices');
  const maxNo = Math.max(0, ...a.map(x => Number(x.number) || 0));
  $('invoiceNo').value = String(maxNo + 1).padStart(4, '0');
}

function resetInvoice(type = 'بيع') {
  currentInvoiceId = null;
  currentInvoiceCreatedAt = null;
  $('invoiceEditBadge').classList.add('hidden');
  $('invoiceNo').value = '';
  $('invoiceDate').value = today();
  setInvoiceType(type);
  $('invoiceParty').value = '';
  $('invoiceDiscount').value = '0';
  $('paid').value = '0';
  $('invoiceNote').value = '';
  $('invoiceLines').innerHTML = '';
  makeLine();
  nextNumber();
  updatePartyBalanceHint();
}

async function scanInvoiceBarcode() {
  const code = $('invoiceBarcode').value.trim();
  $('invoiceBarcode').value = '';
  if (!code) return;
  const products = await all('products');
  productsCache = products;
  const p = products.find(x => String(x.barcode || '').trim() === code);
  if (!p) return say('الباركود غير مسجل؛ أضف الصنف والباركود أولاً', 'error');

  // If product already in lines, increment qty
  const existing = [...$('invoiceLines').querySelectorAll('.line-card')]
    .find(card => card.querySelector('.line-name').value.trim().toLocaleLowerCase() === String(p.name || '').trim().toLocaleLowerCase());

  if (existing) {
    const qEl = existing.querySelector('.line-qty');
    const tEl = existing.querySelector('.line-total');
    const newQty = round2((Number(qEl.value) || 0) + 1);
    const unit = Number(existing.dataset.unitPrice) || Number(p.price) || 0;
    existing.dataset.unitPrice = unit > 0 ? String(unit) : '';
    qEl.value = newQty;
    tEl.value = round2(newQty * unit);
    calculate();
    say(`تمت زيادة كمية ${p.name} إلى ${num(newQty)}`, 'success');
    return;
  }

  let card = [...$('invoiceLines').querySelectorAll('.line-card')]
    .find(c => !c.querySelector('.line-name').value.trim());
  if (!card) card = makeLine();

  const price = Number(p.price) || 0;
  card.dataset.unitPrice = price > 0 ? String(price) : '';
  card.querySelector('.line-name').value = p.name;
  card.querySelector('.line-qty').value = 1;
  card.querySelector('.line-total').value = price;
  card.querySelector('.line-name').dispatchEvent(new Event('input'));
  calculate();
  say('تمت إضافة ' + p.name, 'success');
}

$('scanBarcodeBtn').onclick = scanInvoiceBarcode;
$('invoiceBarcode').addEventListener('keydown', e => {
  if (e.key === 'Enter') {
    e.preventDefault();
    scanInvoiceBarcode();
  }
});

/* ═══════════════ ATOMIC INVOICE COMMIT / DELETE ═══════════════ */
function commitInvoice(inv) {
  return new Promise((resolve, reject) => {
    const names = ['invoices', 'products', 'ledger', 'stockMovements'];
    const t = db.transaction(names, 'readwrite');
    const os = Object.fromEntries(names.map(n => [n, t.objectStore(n)]));
    let remaining = names.length;
    const snapshots = {};
    let resultId = inv.id || null;
    let failure = null;

    const fail = e => {
      failure = e;
      try { t.abort(); } catch (_) {}
    };

    t.oncomplete = () => failure ? reject(failure) : resolve(resultId);
    t.onerror = () => reject(failure || t.error || new Error('invoice_tx_failed'));
    t.onabort = () => reject(failure || t.error || new Error('invoice_tx_aborted'));

    for (const n of names) {
      const q = os[n].getAll();
      q.onsuccess = () => {
        snapshots[n] = q.result || [];
        if (--remaining === 0) apply();
      };
      q.onerror = () => fail(q.error);
    }

    function apply() {
      try {
        const old = resultId ? snapshots.invoices.find(x => x.id === resultId) : null;
        if (old && !inv.createdAt) inv.createdAt = old.createdAt || Date.now();
        const stockById = new Map(snapshots.products.map(p => [p.id, { ...p }]));
        const oldMoves = resultId
          ? snapshots.stockMovements.filter(m => m.sourceInvoiceId === resultId && m.kind === 'invoice' && !m.reversedAt)
          : [];
        const adjustments = [];

        for (const m of oldMoves) {
          const p = stockById.get(m.productId);
          if (p) {
            p.stock = round2((Number(p.stock) || 0) - (Number(m.delta) || 0));
            os.stockMovements.put({ ...m, reversedAt: Date.now() });
            adjustments.push({
              ...m,
              id: undefined,
              delta: -(Number(m.delta) || 0),
              kind: 'invoice_reversal',
              date: inv.date,
              reversesMovementId: m.id,
              createdAt: Date.now()
            });
          }
        }

        const type = inv.type === 'شراء' ? 'شراء' : 'بيع';
        for (const line of inv.lines) {
          const needle = String(line.name || '').trim().toLocaleLowerCase();
          const p = snapshots.products.find(x => String(x.name || '').trim().toLocaleLowerCase() === needle);
          if (!p) continue;
          const live = stockById.get(p.id);
          const delta = (type === 'شراء' ? 1 : -1) * (Number(line.qty) || 0);
          live.stock = round2((Number(live.stock) || 0) + delta);
          adjustments.push({
            productId: p.id,
            productName: p.name,
            delta,
            sourceInvoiceId: resultId,
            kind: 'invoice',
            date: inv.date,
            createdAt: Date.now()
          });
        }

        for (const p of stockById.values()) {
          if ((Number(p.stock) || 0) < 0) {
            const err = new Error('stock_negative');
            err.productName = p.name;
            throw err;
          }
        }

        if (old) {
          for (const x of snapshots.ledger.filter(x => x.sourceInvoiceId === resultId && x.kind === 'invoice' && !x.reversedAt)) {
            os.ledger.put({ ...x, reversedAt: Date.now() });
            os.ledger.add({
              partyKind: x.partyKind,
              partyName: x.partyName,
              partyKey: x.partyKey,
              date: inv.date,
              debit: Number(x.credit) || 0,
              credit: Number(x.debit) || 0,
              kind: 'invoice_reversal',
              sourceInvoiceId: resultId,
              reversesEntryId: x.id,
              note: 'عكس أثر تعديل الفاتورة ' + inv.number,
              createdAt: Date.now()
            });
          }
        }

        const finalize = id => {
          if (inv.party) {
            const kind = type === 'شراء' ? 'suppliers' : 'customers';
            const key = partyKey(kind, inv.party);
            os.ledger.add({
              partyKind: kind,
              partyName: inv.party,
              partyKey: key,
              date: inv.date,
              debit: type === 'شراء' ? 0 : inv.total,
              credit: type === 'شراء' ? inv.total : 0,
              kind: 'invoice',
              sourceInvoiceId: id,
              note: type + ' رقم ' + inv.number,
              createdAt: Date.now()
            });
            if (inv.paid > 0) {
              os.ledger.add({
                partyKind: kind,
                partyName: inv.party,
                partyKey: key,
                date: inv.date,
                debit: type === 'شراء' ? inv.paid : 0,
                credit: type === 'شراء' ? 0 : inv.paid,
                kind: 'invoice',
                sourceInvoiceId: id,
                note: 'المدفوع في الفاتورة رقم ' + inv.number,
                createdAt: Date.now()
              });
            }
          }
          for (const m of adjustments) {
            m.sourceInvoiceId = id;
            os.stockMovements.add(m);
          }
          for (const p of stockById.values()) os.products.put(p);
        };

        if (resultId) {
          os.invoices.put(inv);
          finalize(resultId);
        } else {
          const clean = { ...inv };
          delete clean.id;
          const q = os.invoices.add(clean);
          q.onsuccess = () => {
            resultId = q.result;
            finalize(resultId);
          };
          q.onerror = () => fail(q.error);
        }
      } catch (e) {
        fail(e);
      }
    }
  });
}

function deleteInvoiceWithReversal(id) {
  return new Promise((resolve, reject) => {
    const names = ['invoices', 'products', 'ledger', 'stockMovements'];
    const t = db.transaction(names, 'readwrite');
    const os = Object.fromEntries(names.map(n => [n, t.objectStore(n)]));
    let remaining = names.length;
    const s = {};
    let failure = null;

    const fail = e => {
      failure = e;
      try { t.abort(); } catch (_) {}
    };

    t.oncomplete = () => failure ? reject(failure) : resolve();
    t.onerror = () => reject(failure || t.error);
    t.onabort = () => reject(failure || t.error);

    for (const n of names) {
      const q = os[n].getAll();
      q.onsuccess = () => {
        s[n] = q.result || [];
        if (--remaining === 0) apply();
      };
      q.onerror = () => fail(q.error);
    }

    function apply() {
      try {
        const inv = s.invoices.find(x => x.id === id);
        if (!inv) throw new Error('invoice_missing');
        const products = new Map(s.products.map(p => [p.id, { ...p }]));
        for (const m of s.stockMovements.filter(x => x.sourceInvoiceId === id && x.kind === 'invoice' && !x.reversedAt)) {
          os.stockMovements.put({ ...m, reversedAt: Date.now() });
          const p = products.get(m.productId);
          if (p) p.stock = round2((Number(p.stock) || 0) - (Number(m.delta) || 0));
          os.stockMovements.add({
            ...m,
            id: undefined,
            delta: -(Number(m.delta) || 0),
            kind: 'invoice_reversal',
            date: today(),
            reversesMovementId: m.id,
            createdAt: Date.now()
          });
        }
        for (const p of products.values()) {
          if ((Number(p.stock) || 0) < 0) {
            const err = new Error('stock_negative');
            err.productName = p.name;
            throw err;
          }
          os.products.put(p);
        }
        for (const x of s.ledger.filter(x => x.sourceInvoiceId === id && x.kind === 'invoice' && !x.reversedAt)) {
          os.ledger.put({ ...x, reversedAt: Date.now() });
          os.ledger.add({
            partyKind: x.partyKind,
            partyName: x.partyName,
            partyKey: x.partyKey,
            date: today(),
            debit: Number(x.credit) || 0,
            credit: Number(x.debit) || 0,
            kind: 'invoice_reversal',
            sourceInvoiceId: id,
            reversesEntryId: x.id,
            note: 'عكس أثر حذف الفاتورة ' + inv.number,
            createdAt: Date.now()
          });
        }
        os.invoices.delete(id);
      } catch (e) {
        fail(e);
      }
    }
  });
}

async function saveInvoice() {
  try {
    const t = getInvoiceTotals();
    if (!t.rows.length) return say('أدخل صنفاً واحداً على الأقل', 'error');
    if (t.rows.some(x => !x.name || !Number.isFinite(x.qty) || x.qty <= 0 || !Number.isFinite(x.total) || x.total < 0)) {
      return say('تحقق من اسم الصنف والكمية والإجمالي', 'error');
    }
    if (t.paid < 0 || t.paid > t.total + 0.001) {
      return say('المبلغ المدفوع يجب ألا يتجاوز إجمالي الفاتورة', 'error');
    }
    const inv = {
      id: currentInvoiceId || undefined,
      number: $('invoiceNo').value.trim() || '0001',
      date: $('invoiceDate').value || today(),
      type: $('invoiceType').value,
      party: $('invoiceParty').value.trim(),
      subtotal: t.subtotal,
      discount: t.discount,
      taxRate: t.taxRate,
      tax: t.tax,
      paid: round2(t.paid),
      note: $('invoiceNote').value.trim(),
      lines: t.rows,
      total: t.total,
      updatedAt: Date.now(),
      createdAt: currentInvoiceCreatedAt || Date.now()
    };
    currentInvoiceId = await commitInvoice(inv);
    currentInvoiceCreatedAt = inv.createdAt;
    $('invoiceEditBadge').classList.remove('hidden');
    await refreshCaches();
    await updatePartyBalanceHint();
    say('تم حفظ الفاتورة وترحيل أثرها بنجاح', 'success');
  } catch (e) {
    if (e && e.message === 'stock_negative') {
      say(`لا يمكن الحفظ: رصيد "${e.productName || 'الصنف'}" سيصبح سالباً`, 'error');
    } else {
      say('تعذر حفظ الفاتورة؛ لم تُعتمد التغييرات', 'error');
    }
  }
}

/* ═══════════════ PRINT & SHARE INVOICE ═══════════════ */
function buildInvoiceObjectFromEditor() {
  const t = getInvoiceTotals();
  return {
    number: $('invoiceNo').value.trim() || '0001',
    date: $('invoiceDate').value || today(),
    type: $('invoiceType').value,
    party: $('invoiceParty').value.trim(),
    subtotal: t.subtotal,
    discount: t.discount,
    taxRate: t.taxRate,
    tax: t.tax,
    total: t.total,
    paid: round2(t.paid),
    due: t.due,
    note: $('invoiceNote').value.trim(),
    lines: t.rows
  };
}

function buildPrintReceipt(inv) {
  const rows = (inv.lines || []).map(l => `
    <tr>
      <td>${num(l.total)}</td>
      <td>${num(l.qty)}</td>
      <td>${safe(l.name)}</td>
    </tr>
  `).join('');

  $('printReceipt').innerHTML = `
    <div class="rcp-header">
      <b>${safe(settings.storeName || 'فاتورة العزي')}</b>
      ${settings.storeSub ? `<small>${safe(settings.storeSub)}</small>` : ''}
      ${settings.storePhone ? `<small>هاتف: ${safe(settings.storePhone)}</small>` : ''}
      ${settings.storeAddress ? `<small>${safe(settings.storeAddress)}</small>` : ''}
    </div>
    <div class="rcp-meta"><span>فاتورة ${safe(inv.type)}</span><b>#${safe(inv.number)}</b></div>
    <div class="rcp-meta"><span>التاريخ:</span><span>${safe(inv.date)}</span></div>
    <div class="rcp-meta"><span>${inv.type === 'شراء' ? 'المورد' : 'العميل'}:</span><span>${safe(inv.party || 'نقدي')}</span></div>
    <table class="rcp-table">
      <thead><tr><th>الإجمالي</th><th>الكمية</th><th>الصنف</th></tr></thead>
      <tbody>${rows}</tbody>
    </table>
    <div class="rcp-totals">
      ${inv.discount > 0 || inv.tax > 0 ? `<div class="rcp-tot-row"><span>المجموع الفرعي</span><span>${money(inv.subtotal ?? inv.total)}</span></div>` : ''}
      ${inv.discount > 0 ? `<div class="rcp-tot-row"><span>الخصم</span><span>− ${money(inv.discount)}</span></div>` : ''}
      ${inv.tax > 0 ? `<div class="rcp-tot-row"><span>الضريبة (${num(inv.taxRate || settings.taxRate)}%)</span><span>${money(inv.tax)}</span></div>` : ''}
      <div class="rcp-tot-row grand"><span>الإجمالي</span><span>${money(inv.total)}</span></div>
      <div class="rcp-tot-row"><span>المدفوع</span><span>${money(inv.paid)}</span></div>
      <div class="rcp-tot-row"><span>المتبقي</span><span>${money(Math.max(0, (inv.total || 0) - (inv.paid || 0)))}</span></div>
    </div>
    ${inv.note ? `<div style="margin-top:6px;font-size:10px;">ملاحظات: ${safe(inv.note)}</div>` : ''}
    <div class="rcp-sign">
      <span>توقيع البائع: .............</span>
      <span>توقيع المستلم: .............</span>
    </div>
    <div class="rcp-footer">${safe(settings.receiptFooter || 'شكراً لتعاملكم معنا')}</div>
  `;
}

function formatInvoiceShareText(inv) {
  const lines = [
    `*${settings.storeName || 'فاتورة العزي'}*`,
    `فاتورة ${inv.type} #${inv.number}`,
    `التاريخ: ${inv.date}`,
    `${inv.type === 'شراء' ? 'المورد' : 'العميل'}: ${inv.party || 'نقدي'}`,
    '------------------'
  ];
  for (const l of inv.lines || []) {
    lines.push(`• ${l.name} — الكمية: ${num(l.qty)} | الإجمالي: ${money(l.total)}`);
  }
  lines.push('------------------');
  if (inv.discount > 0) lines.push(`الخصم: ${money(inv.discount)}`);
  if (inv.tax > 0) lines.push(`الضريبة: ${money(inv.tax)}`);
  lines.push(`الإجمالي: ${money(inv.total)}`);
  lines.push(`المدفوع: ${money(inv.paid)}`);
  lines.push(`المتبقي: ${money(Math.max(0, (inv.total || 0) - (inv.paid || 0)))}`);
  if (inv.note) lines.push(`ملاحظات: ${inv.note}`);
  if (settings.receiptFooter) lines.push('\n' + settings.receiptFooter);
  return lines.join('\n');
}

function shareTextUniversal(title, text) {
  if (window.AlazziNative && typeof window.AlazziNative.shareText === 'function') {
    window.AlazziNative.shareText(title, text);
  } else if (navigator.share) {
    navigator.share({ title, text }).catch(() => {});
  } else if (navigator.clipboard) {
    navigator.clipboard.writeText(text).then(() => say('تم نسخ النص للمشاركة', 'success')).catch(() => {});
  }
}

$('addLine').onclick = () => makeLine();
$('saveInvoice').onclick = saveInvoice;
$('resetInvoice').onclick = () => resetInvoice('بيع');
$('printInvoice').onclick = () => {
  const inv = buildInvoiceObjectFromEditor();
  if (!inv.lines.length) return say('أدخل صنفاً واحداً قبل الطباعة', 'error');
  buildPrintReceipt(inv);
  const title = `فاتورة ${inv.number}`;
  if (window.AlazziNative && typeof window.AlazziNative.printInvoiceWithTitle === 'function') {
    window.AlazziNative.printInvoiceWithTitle(title);
  } else if (window.AlazziNative && typeof window.AlazziNative.printInvoice === 'function') {
    window.AlazziNative.printInvoice();
  } else {
    window.print();
  }
};
$('shareInvoiceBtn').onclick = () => {
  const inv = buildInvoiceObjectFromEditor();
  if (!inv.lines.length) return say('أدخل صنفاً واحداً قبل المشاركة', 'error');
  shareTextUniversal(`فاتورة #${inv.number}`, formatInvoiceShareText(inv));
};

/* ═══════════════ INVOICES HISTORY ═══════════════ */
async function renderInvoices() {
  const q = $('invoiceSearch').value.trim().toLowerCase();
  const listAll = (await all('invoices')).sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));

  const filtered = listAll.filter(x => {
    const due = Math.max(0, (Number(x.total) || 0) - (Number(x.paid) || 0));
    if (currentInvoiceFilter === 'sale' && x.type === 'شراء') return false;
    if (currentInvoiceFilter === 'purchase' && x.type !== 'شراء') return false;
    if (currentInvoiceFilter === 'unpaid' && due <= 0.01) return false;
    if (!q) return true;
    const itemText = (x.lines || []).map(l => l.name || '').join(' ');
    return `${x.number} ${x.party || ''} ${itemText} ${x.date || ''}`.toLowerCase().includes(q);
  });

  const sumTotal = filtered.reduce((s, x) => s + (Number(x.total) || 0), 0);
  const sumDue = filtered.reduce((s, x) => s + Math.max(0, (Number(x.total) || 0) - (Number(x.paid) || 0)), 0);
  $('invFilterCount').textContent = num(filtered.length);
  $('invFilterTotal').textContent = money(sumTotal);
  $('invFilterDue').textContent = money(sumDue);

  $('invoiceList').innerHTML = filtered.length
    ? filtered.map(x => {
      const due = Math.max(0, (Number(x.total) || 0) - (Number(x.paid) || 0));
      const typeCls = x.type === 'شراء' ? 'purchase' : 'sale';
      const statusTxt = due <= 0.01 ? 'مسددة' : (Number(x.paid) > 0 ? 'جزئية' : 'آجلة');
      const statusCls = due <= 0.01 ? 'paid' : 'partial';
      return `<div class="record-card">
        <div class="record-row">
          <div class="record-main">
            <div class="record-title">
              <span>${safe(x.type)} #${safe(x.number)}</span>
              <span class="status-pill ${typeCls}">${safe(x.type)}</span>
              <span class="status-pill ${statusCls}">${statusTxt}</span>
            </div>
            <div class="record-sub">${safe(x.date)} · ${safe(x.party || 'نقدي')} · ${num((x.lines || []).length)} بنود</div>
          </div>
          <div class="record-amount">
            <strong>${money(x.total)}</strong>
            ${due > 0.01 ? `<small style="color:var(--danger)">متبقي: ${money(due)}</small>` : '<small style="color:var(--green)">خالص</small>'}
          </div>
        </div>
        <div class="record-actions">
          <button type="button" class="act-primary" data-open="${x.id}">فتح وتعديل</button>
          <button type="button" data-dup="${x.id}">تكرار</button>
          <button type="button" data-share="${x.id}">مشاركة</button>
          <button type="button" class="act-danger" data-delete="${x.id}">حذف</button>
        </div>
      </div>`;
    }).join('')
    : emptyState('لا توجد فواتير مطابقة', 'جرّب تغيير البحث أو الفلتر أو إصدار فاتورة جديدة');

  $('invoiceList').querySelectorAll('[data-open]').forEach(b => b.onclick = () => loadInvoice(Number(b.dataset.open)));
  $('invoiceList').querySelectorAll('[data-dup]').forEach(b => b.onclick = () => duplicateInvoice(Number(b.dataset.dup)));
  $('invoiceList').querySelectorAll('[data-share]').forEach(b => b.onclick = async () => {
    const inv = listAll.find(v => v.id === Number(b.dataset.share));
    if (inv) shareTextUniversal(`فاتورة #${inv.number}`, formatInvoiceShareText(inv));
  });
  $('invoiceList').querySelectorAll('[data-delete]').forEach(b => b.onclick = async () => {
    const ok = await confirmDialog('حذف الفاتورة', 'هل تريد حذف هذه الفاتورة وعكس أثرها المالي والمخزني تلقائياً؟', 'حذف وعكس الأثر', true);
    if (!ok) return;
    try {
      await deleteInvoiceWithReversal(Number(b.dataset.delete));
      await refreshCaches();
      await renderInvoices();
      say('تم حذف الفاتورة وعكس أثرها', 'success');
    } catch (e) {
      say(e && e.message === 'stock_negative' ? `تعذر الحذف: رصيد "${e.productName || 'صنف'}" سيصبح سالباً` : 'تعذر حذف الفاتورة', 'error');
    }
  });
}

async function loadInvoice(id) {
  const x = (await all('invoices')).find(v => v.id === id);
  if (!x) return;
  currentInvoiceId = x.id;
  currentInvoiceCreatedAt = x.createdAt || Date.now();
  $('invoiceEditBadge').classList.remove('hidden');
  $('invoiceNo').value = x.number;
  $('invoiceDate').value = x.date;
  setInvoiceType(x.type);
  $('invoiceParty').value = x.party || '';
  $('invoiceDiscount').value = Number(x.discount) || 0;
  $('paid').value = Number(x.paid) || 0;
  $('invoiceNote').value = x.note || '';
  $('invoiceLines').innerHTML = '';
  (x.lines || []).forEach(makeLine);
  calculate();
  page('invoice');
}

async function duplicateInvoice(id) {
  const x = (await all('invoices')).find(v => v.id === id);
  if (!x) return;
  currentInvoiceId = null;
  currentInvoiceCreatedAt = null;
  $('invoiceEditBadge').classList.add('hidden');
  await nextNumber();
  $('invoiceDate').value = today();
  setInvoiceType(x.type);
  $('invoiceParty').value = x.party || '';
  $('invoiceDiscount').value = Number(x.discount) || 0;
  $('paid').value = 0;
  $('invoiceNote').value = x.note || '';
  $('invoiceLines').innerHTML = '';
  (x.lines || []).forEach(makeLine);
  calculate();
  page('invoice');
  say('تم نسخ الفاتورة — راجعها ثم احفظ', 'info');
}

$('invoiceSearch').oninput = renderInvoices;
$('newInvoiceFromListBtn').onclick = () => { resetInvoice('بيع'); page('invoice'); };
$('invoiceFilters').querySelectorAll('.filter-chip').forEach(btn => {
  btn.onclick = () => {
    currentInvoiceFilter = btn.dataset.filter;
    $('invoiceFilters').querySelectorAll('.filter-chip').forEach(c => c.classList.toggle('active', c === btn));
    renderInvoices();
  };
});

/* ═══════════════ PARTIES (CUSTOMERS & SUPPLIERS) ═══════════════ */
document.querySelectorAll('[data-party-tab]').forEach(btn => {
  btn.onclick = () => {
    currentPartyTab = btn.dataset.partyTab;
    document.querySelectorAll('[data-party-tab]').forEach(b => b.classList.toggle('active', b === btn));
    renderParties();
  };
});

async function renderParties() {
  const kind = currentPartyTab;
  const q = $('partySearch').value.trim().toLowerCase();
  const [list, ledger] = await Promise.all([all(kind), all('ledger')]);
  const balMap = buildBalanceMap(ledger);

  const enriched = list
    .map(p => {
      const b = balMap.get(partyKey(kind, p.name)) || { debit: 0, credit: 0 };
      return { ...p, debit: b.debit, credit: b.credit, balance: b.debit - b.credit };
    })
    .filter(p => !q || `${p.name} ${p.phone || ''}`.toLowerCase().includes(q))
    .sort((a, b) => b.id - a.id);

  const totalBal = enriched.reduce((s, p) => s + (kind === 'customers' ? p.balance : -p.balance), 0);
  $('partyTotalCount').textContent = num(enriched.length);
  $('partyTotalBalance').textContent = money(totalBal);
  $('openPaymentModalBtn').textContent = kind === 'customers' ? 'تحصيل' : 'دفع';

  $('partyList').innerHTML = enriched.length
    ? enriched.map(p => {
      const due = kind === 'customers' ? p.balance : -p.balance;
      const dueColor = due > 0.01 ? 'var(--amber)' : (due < -0.01 ? 'var(--accent)' : 'var(--green)');
      return `<div class="record-card">
        <div class="record-row">
          <div class="record-main">
            <div class="record-title">${safe(p.name)}</div>
            <div class="record-sub">${p.phone ? safe(p.phone) : 'بدون رقم هاتف'}</div>
            <div class="record-sub">مدين: ${money(p.debit)} · دائن: ${money(p.credit)}</div>
          </div>
          <div class="record-amount">
            <strong style="color:${dueColor}">${money(due)}</strong>
            <small>${due > 0.01 ? (kind === 'customers' ? 'مستحق عليه' : 'مستحق له') : 'خالص'}</small>
          </div>
        </div>
        <div class="record-actions">
          <button type="button" class="act-primary" data-stmt="${p.id}">كشف حساب</button>
          <button type="button" class="act-green" data-pay="${p.id}">${kind === 'customers' ? 'تحصيل' : 'دفعة'}</button>
          ${p.phone ? `<a href="tel:${safe(p.phone)}">اتصال</a>` : ''}
          <button type="button" data-edit="${p.id}">تعديل</button>
          <button type="button" class="act-danger" data-del="${p.id}">حذف</button>
        </div>
      </div>`;
    }).join('')
    : emptyState(kind === 'customers' ? 'لا يوجد عملاء' : 'لا يوجد موردون', 'اضغط على "+ إضافة" لتسجيل أول حساب');

  $('partyList').querySelectorAll('[data-stmt]').forEach(b => b.onclick = () => {
    const p = enriched.find(x => x.id === Number(b.dataset.stmt));
    if (p) openStatementModal(kind, p);
  });
  $('partyList').querySelectorAll('[data-pay]').forEach(b => b.onclick = () => {
    const p = enriched.find(x => x.id === Number(b.dataset.pay));
    if (p) openPaymentModal(kind, p.name);
  });
  $('partyList').querySelectorAll('[data-edit]').forEach(b => b.onclick = () => {
    const p = enriched.find(x => x.id === Number(b.dataset.edit));
    if (p) openPartyModal(kind, p);
  });
  $('partyList').querySelectorAll('[data-del]').forEach(b => b.onclick = async () => {
    const ok = await confirmDialog('حذف السجل', 'سيتم حذف البطاقة فقط ولن تُحذف حركاتها المالية في السجل.', 'حذف', true);
    if (!ok) return;
    await del(kind, Number(b.dataset.del));
    await refreshCaches();
    renderParties();
    say('تم حذف السجل', 'success');
  });
}

function openPartyModal(kind, existing = null) {
  const isCust = kind === 'customers';
  const title = existing ? (isCust ? 'تعديل العميل' : 'تعديل المورد') : (isCust ? 'إضافة عميل جديد' : 'إضافة مورد جديد');
  openModal(title, `
    <div class="fields single-col">
      <label>الاسم
        <input id="mPartyName" value="${safe(existing?.name || '')}" placeholder="أدخل الاسم الكامل">
      </label>
      <label>رقم الهاتف
        <input id="mPartyPhone" inputmode="tel" value="${safe(existing?.phone || '')}" placeholder="اختياري">
      </label>
    </div>
    <div class="modal-actions">
      <button type="button" class="btn btn-outline" id="mCancel">إلغاء</button>
      <button type="button" class="btn btn-primary" id="mSave">حفظ</button>
    </div>
  `, body => {
    body.querySelector('#mCancel').onclick = closeModal;
    body.querySelector('#mSave').onclick = async () => {
      const name = body.querySelector('#mPartyName').value.trim();
      const phone = body.querySelector('#mPartyPhone').value.trim();
      if (!name) return say('أدخل الاسم أولاً', 'error');
      if (existing) {
        await put(kind, { ...existing, name, phone });
      } else {
        await add(kind, { name, phone, createdAt: Date.now() });
      }
      await refreshCaches();
      closeModal();
      renderParties();
      say('تم الحفظ بنجاح', 'success');
    };
  });
}

function openPaymentModal(kind = currentPartyTab, defaultName = '') {
  const isCust = kind === 'customers';
  const options = partiesCache.filter(x => x.kind === kind).map(x => `<option value="${safe(x.name)}"></option>`).join('');
  openModal(isCust ? 'تسجيل تحصيل من عميل' : 'تسجيل دفعة لمورد', `
    <div class="fields single-col">
      <label>${isCust ? 'اسم العميل' : 'اسم المورد'}
        <input id="mPayName" list="mPayList" value="${safe(defaultName)}" placeholder="اختر أو اكتب الاسم">
        <datalist id="mPayList">${options}</datalist>
      </label>
      <label>المبلغ
        <input id="mPayAmount" type="number" min="0" step="any" inputmode="decimal" placeholder="0">
      </label>
      <label>البيان / ملاحظة
        <input id="mPayNote" placeholder="سداد / دفعة نقدية">
      </label>
    </div>
    <div class="modal-actions">
      <button type="button" class="btn btn-outline" id="mCancel">إلغاء</button>
      <button type="button" class="btn btn-success" id="mSave">تسجيل</button>
    </div>
  `, body => {
    body.querySelector('#mCancel').onclick = closeModal;
    body.querySelector('#mSave').onclick = async () => {
      const name = body.querySelector('#mPayName').value.trim();
      const amount = Number(body.querySelector('#mPayAmount').value);
      const note = body.querySelector('#mPayNote').value.trim();
      if (!name || !Number.isFinite(amount) || amount <= 0) {
        return say('أدخل الاسم والمبلغ الصحيح', 'error');
      }
      await add('ledger', {
        partyKind: kind,
        partyName: name,
        partyKey: partyKey(kind, name),
        date: today(),
        debit: isCust ? 0 : amount,
        credit: isCust ? amount : 0,
        kind: 'payment',
        note,
        createdAt: Date.now()
      });
      closeModal();
      renderParties();
      if (currentPage === 'dashboard') renderDashboard();
      say('تم تسجيل السداد بنجاح', 'success');
    };
  });
}

async function openStatementModal(kind, party) {
  const s = await ledgerSummary(kind, party.name);
  const rowsHtml = s.rows.length
    ? `<table class="stmt-table">
        <thead><tr><th>التاريخ</th><th>البيان</th><th>مدين</th><th>دائن</th></tr></thead>
        <tbody>
          ${s.rows.map(r => `<tr>
            <td>${safe(r.date)}</td>
            <td>${safe(r.note || ledgerKindLabel(r.kind))}</td>
            <td>${num(r.debit)}</td>
            <td>${num(r.credit)}</td>
          </tr>`).join('')}
        </tbody>
      </table>`
    : emptyState('لا توجد حركات مالية', '');

  openModal(`كشف حساب: ${party.name}`, `
    <div class="stmt-summary">
      <div class="stmt-box"><span>المدين</span><strong>${money(s.debit)}</strong></div>
      <div class="stmt-box"><span>الدائن</span><strong>${money(s.credit)}</strong></div>
      <div class="stmt-box"><span>الرصيد</span><strong>${money(s.balance)}</strong></div>
    </div>
    ${rowsHtml}
    <div class="modal-actions">
      <button type="button" class="btn btn-soft" id="mShareStmt">مشاركة الكشف</button>
      <button type="button" class="btn btn-primary" id="mCloseStmt">إغلاق</button>
    </div>
  `, body => {
    body.querySelector('#mCloseStmt').onclick = closeModal;
    body.querySelector('#mShareStmt').onclick = () => {
      const lines = [
        `*كشف حساب — ${settings.storeName || 'فاتورة العزي'}*`,
        `الاسم: ${party.name}`,
        `إجمالي المدين: ${money(s.debit)}`,
        `إجمالي الدائن: ${money(s.credit)}`,
        `الرصيد الحالي: ${money(s.balance)}`,
        '------------------',
        ...s.rows.slice(0, 30).map(r => `${r.date} | ${r.note || ledgerKindLabel(r.kind)} | م: ${num(r.debit)} / د: ${num(r.credit)}`)
      ];
      shareTextUniversal(`كشف حساب ${party.name}`, lines.join('\n'));
    };
  });
}

$('partySearch').oninput = renderParties;
$('openAddPartyModalBtn').onclick = () => openPartyModal(currentPartyTab);
$('openPaymentModalBtn').onclick = () => openPaymentModal(currentPartyTab);

/* ═══════════════ INVENTORY & NOTES ═══════════════ */
document.querySelectorAll('[data-inv-tab]').forEach(btn => {
  btn.onclick = () => {
    currentInvTab = btn.dataset.invTab;
    document.querySelectorAll('[data-inv-tab]').forEach(b => b.classList.toggle('active', b === btn));
    $('invTabProducts').classList.toggle('hidden', currentInvTab !== 'products');
    $('invTabMovements').classList.toggle('hidden', currentInvTab !== 'movements');
    $('invTabNotes').classList.toggle('hidden', currentInvTab !== 'notes');
    renderInventoryActiveTab();
  };
});

function renderInventoryActiveTab() {
  if (currentInvTab === 'products') renderProducts();
  else if (currentInvTab === 'movements') renderStockMovements();
  else renderNotes();
}

async function renderProducts() {
  const q = $('productSearch').value.trim().toLowerCase();
  const prods = await all('products');
  productsCache = prods;
  const threshold = Number(settings.lowStock) || 0;

  const isLow = p => threshold > 0 && (Number(p.stock) || 0) <= (p.lowStock !== undefined ? Number(p.lowStock) : threshold);
  const lowCount = prods.filter(isLow).length;
  const totalValue = prods.reduce((s, p) => s + ((Number(p.stock) || 0) * (Number(p.price) || 0)), 0);

  $('prodTotalCount').textContent = num(prods.length);
  $('prodLowCount').textContent = num(lowCount);
  $('prodTotalValue').textContent = money(totalValue);

  const filtered = prods
    .filter(p => {
      if (currentProductFilter === 'low' && !isLow(p)) return false;
      if (!q) return true;
      return `${p.name} ${p.barcode || ''} ${p.unit || ''}`.toLowerCase().includes(q);
    })
    .sort((a, b) => b.id - a.id);

  $('productList').innerHTML = filtered.length
    ? filtered.map(p => {
      const low = isLow(p);
      return `<div class="record-card">
        <div class="record-row">
          <div class="record-main">
            <div class="record-title">
              <span>${safe(p.name)}</span>
              ${low ? '<span class="status-pill low">منخفض</span>' : ''}
            </div>
            <div class="record-sub">باركود: ${safe(p.barcode || '—')}${p.unit ? ' · الوحدة: ' + safe(p.unit) : ''}</div>
          </div>
          <div class="record-amount">
            <strong>${money(p.price)}</strong>
            <small style="color:${low ? 'var(--danger)' : 'var(--muted)'}">الرصيد: ${num(p.stock)}</small>
          </div>
        </div>
        <div class="record-actions">
          <button type="button" class="act-primary" data-edit="${p.id}">تعديل</button>
          <button type="button" data-adjust="${p.id}">تسوية مخزون</button>
          <button type="button" class="act-danger" data-del="${p.id}">حذف</button>
        </div>
      </div>`;
    }).join('')
    : emptyState('لا توجد أصناف', 'اضغط على "+ صنف" لإضافة أول منتج مع السعر والباركود');

  $('productList').querySelectorAll('[data-edit]').forEach(b => b.onclick = () => {
    const p = prods.find(x => x.id === Number(b.dataset.edit));
    if (p) openProductModal(p);
  });
  $('productList').querySelectorAll('[data-adjust]').forEach(b => b.onclick = () => {
    const p = prods.find(x => x.id === Number(b.dataset.adjust));
    if (p) openStockAdjustModal(p);
  });
  $('productList').querySelectorAll('[data-del]').forEach(b => b.onclick = async () => {
    const ok = await confirmDialog('حذف الصنف', 'هل أنت متأكد من حذف هذا الصنف من قائمة الأصناف؟', 'حذف', true);
    if (!ok) return;
    await del('products', Number(b.dataset.del));
    await refreshCaches();
    renderProducts();
    say('تم حذف الصنف', 'success');
  });
}

function openProductModal(existing = null) {
  openModal(existing ? 'تعديل الصنف' : 'إضافة صنف جديد', `
    <div class="fields two-col">
      <label class="wide">اسم الصنف
        <input id="mProdName" value="${safe(existing?.name || '')}" placeholder="مثال: سكر أبيض 5 كجم">
      </label>
      <label>الباركود
        <input id="mProdBarcode" value="${safe(existing?.barcode || '')}" placeholder="اختياري">
      </label>
      <label>الوحدة
        <input id="mProdUnit" value="${safe(existing?.unit || '')}" placeholder="حبة / كرتون">
      </label>
      <label>سعر البيع
        <input id="mProdPrice" type="number" min="0" step="any" inputmode="decimal" value="${existing ? Number(existing.price) || 0 : ''}">
      </label>
      <label>${existing ? 'الرصيد الحالي' : 'الرصيد الافتتاحي'}
        <input id="mProdStock" type="number" min="0" step="any" inputmode="decimal" value="${existing ? Number(existing.stock) || 0 : ''}">
      </label>
    </div>
    <div class="modal-actions">
      <button type="button" class="btn btn-outline" id="mCancel">إلغاء</button>
      <button type="button" class="btn btn-primary" id="mSave">حفظ</button>
    </div>
  `, body => {
    body.querySelector('#mCancel').onclick = closeModal;
    body.querySelector('#mSave').onclick = async () => {
      const name = body.querySelector('#mProdName').value.trim();
      const barcode = body.querySelector('#mProdBarcode').value.trim();
      const unit = body.querySelector('#mProdUnit').value.trim();
      const price = Math.max(0, Number(body.querySelector('#mProdPrice').value) || 0);
      const stock = Math.max(0, Number(body.querySelector('#mProdStock').value) || 0);
      if (!name) return say('اكتب اسم الصنف', 'error');

      if (existing) {
        await put('products', { ...existing, name, barcode, unit, price, stock });
      } else {
        await add('products', { name, barcode, unit, price, stock, createdAt: Date.now() });
      }
      await refreshCaches();
      closeModal();
      renderProducts();
      say('تم حفظ الصنف بنجاح', 'success');
    };
  });
}

function openStockAdjustModal(product) {
  openModal(`تسوية مخزون: ${product.name}`, `
    <p class="muted-note">الرصيد الحالي: <b>${num(product.stock)}</b></p>
    <div class="fields single-col">
      <label>نوع الحركة
        <select id="mAdjType">
          <option value="in">إضافة كمية (وارد)</option>
          <option value="out">خصم كمية (صادر / تالف)</option>
        </select>
      </label>
      <label>الكمية
        <input id="mAdjQty" type="number" min="0" step="any" inputmode="decimal" placeholder="1">
      </label>
    </div>
    <div class="modal-actions">
      <button type="button" class="btn btn-outline" id="mCancel">إلغاء</button>
      <button type="button" class="btn btn-primary" id="mSave">اعتماد</button>
    </div>
  `, body => {
    body.querySelector('#mCancel').onclick = closeModal;
    body.querySelector('#mSave').onclick = async () => {
      const kind = body.querySelector('#mAdjType').value;
      const qty = Number(body.querySelector('#mAdjQty').value);
      if (!Number.isFinite(qty) || qty <= 0) return say('أدخل كمية صحيحة', 'error');
      const delta = kind === 'in' ? qty : -qty;
      const nextStock = round2((Number(product.stock) || 0) + delta);
      if (nextStock < 0) return say('الرصيد لا يمكن أن يصبح سالباً', 'error');
      await put('products', { ...product, stock: nextStock });
      await add('stockMovements', {
        productId: product.id,
        productName: product.name,
        delta,
        kind: 'adjustment',
        date: today(),
        createdAt: Date.now()
      });
      await refreshCaches();
      closeModal();
      renderProducts();
      say('تمت تسوية المخزون بنجاح', 'success');
    };
  });
}

$('productSearch').oninput = renderProducts;
$('openAddProductModalBtn').onclick = () => openProductModal();
$('prodFilterAll').onclick = () => {
  currentProductFilter = 'all';
  $('prodFilterAll').classList.add('active');
  $('prodFilterLow').classList.remove('active');
  renderProducts();
};
$('prodFilterLow').onclick = () => {
  currentProductFilter = 'low';
  $('prodFilterLow').classList.add('active');
  $('prodFilterAll').classList.remove('active');
  renderProducts();
};

async function renderStockMovements() {
  const list = (await all('stockMovements')).sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
  const filtered = list.filter(x => {
    if (currentMovementFilter === 'in') return Number(x.delta) > 0;
    if (currentMovementFilter === 'out') return Number(x.delta) < 0 && x.kind !== 'invoice_reversal';
    if (currentMovementFilter === 'reversal') return x.kind === 'invoice_reversal';
    return true;
  });

  $('stockMovementList').innerHTML = filtered.length
    ? filtered.map(x => {
      const pos = Number(x.delta) > 0;
      return `<div class="record-card">
        <div class="record-row">
          <div class="record-main">
            <div class="record-title">${safe(x.productName || 'صنف')}</div>
            <div class="record-sub">${safe(x.date || '')} · ${safe(movementKindLabel(x.kind))}</div>
          </div>
          <div class="record-amount">
            <strong style="color:${pos ? 'var(--green)' : 'var(--danger)'}">${pos ? '+' : ''}${num(x.delta)}</strong>
            <small>${pos ? 'وارد' : 'صادر'}</small>
          </div>
        </div>
      </div>`;
    }).join('')
    : emptyState('لا توجد حركات مخزون', 'تُسجل الحركات تلقائياً عند حفظ الفواتير أو تسوية المخزون');
}

$('movementFilters').querySelectorAll('.filter-chip').forEach(btn => {
  btn.onclick = () => {
    currentMovementFilter = btn.dataset.mfilter;
    $('movementFilters').querySelectorAll('.filter-chip').forEach(c => c.classList.toggle('active', c === btn));
    renderStockMovements();
  };
});

/* ═══════════════ NOTES ═══════════════ */
async function renderNotes() {
  const q = $('noteSearch').value.trim().toLowerCase();
  const list = (await all('notes'))
    .filter(x => !q || `${x.item || ''} ${x.body || ''} ${x.qty || ''}`.toLowerCase().includes(q))
    .sort((a, b) => (Number(a.done ? 1 : 0) - Number(b.done ? 1 : 0)) || (b.id - a.id));

  $('noteList').innerHTML = list.length
    ? list.map(x => `<div class="record-card note-card ${x.done ? 'done' : ''}">
      <div class="record-row">
        <button type="button" class="note-check ${x.done ? 'checked' : ''}" data-toggle="${x.id}" aria-label="تم">
          ${x.done ? '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"><polyline points="20 6 9 17 4 12"/></svg>' : ''}
        </button>
        <div class="record-main">
          <div class="record-title">${x.qty ? `<span class="status-pill sale">${safe(x.qty)}</span>` : ''}<span>${safe(x.item || 'ملاحظة')}</span></div>
          <div class="record-sub">${safe(x.date || '')}${x.body ? ' · ' + safe(x.body) : ''}</div>
        </div>
      </div>
      <div class="record-actions">
        <button type="button" data-edit="${x.id}">تعديل</button>
        <button type="button" class="act-danger" data-del="${x.id}">حذف</button>
      </div>
    </div>`).join('')
    : emptyState('دفتر الملاحظات فارغ', 'دوّن الطلبات والنواقص والتذكيرات هنا');

  $('noteList').querySelectorAll('[data-toggle]').forEach(b => b.onclick = async () => {
    const n = list.find(x => x.id === Number(b.dataset.toggle));
    if (!n) return;
    await put('notes', { ...n, done: !n.done });
    renderNotes();
  });
  $('noteList').querySelectorAll('[data-edit]').forEach(b => b.onclick = () => {
    const n = list.find(x => x.id === Number(b.dataset.edit));
    if (n) openNoteModal(n);
  });
  $('noteList').querySelectorAll('[data-del]').forEach(b => b.onclick = async () => {
    const ok = await confirmDialog('حذف الملاحظة', 'هل تريد حذف هذه الملاحظة؟', 'حذف', true);
    if (!ok) return;
    await del('notes', Number(b.dataset.del));
    renderNotes();
    say('تم حذف الملاحظة', 'success');
  });
}

function openNoteModal(existing = null) {
  openModal(existing ? 'تعديل الملاحظة' : 'ملاحظة / طلب جديد', `
    <div class="fields two-col">
      <label>الكمية
        <input id="mNoteQty" value="${safe(existing?.qty || '')}" placeholder="اختياري">
      </label>
      <label>اسم الصنف / العنوان
        <input id="mNoteName" value="${safe(existing?.item || '')}" placeholder="مثال: طلبية بضاعة">
      </label>
      <label class="wide">التفاصيل
        <textarea id="mNoteBody" rows="3" placeholder="اكتب التفاصيل هنا...">${safe(existing?.body || '')}</textarea>
      </label>
    </div>
    <div class="modal-actions">
      <button type="button" class="btn btn-outline" id="mCancel">إلغاء</button>
      <button type="button" class="btn btn-primary" id="mSave">حفظ</button>
    </div>
  `, body => {
    body.querySelector('#mCancel').onclick = closeModal;
    body.querySelector('#mSave').onclick = async () => {
      const qty = body.querySelector('#mNoteQty').value.trim();
      const item = body.querySelector('#mNoteName').value.trim();
      const noteText = body.querySelector('#mNoteBody').value.trim();
      if (!item && !noteText) return say('اكتب الملاحظة أولاً', 'error');
      if (existing) {
        await put('notes', { ...existing, qty, item, body: noteText });
      } else {
        await add('notes', { qty, item, body: noteText, done: false, date: today(), createdAt: Date.now() });
      }
      closeModal();
      renderNotes();
      say('تم حفظ الملاحظة', 'success');
    };
  });
}

$('noteSearch').oninput = renderNotes;
$('openAddNoteModalBtn').onclick = () => openNoteModal();

/* ═══════════════ SETTINGS & BACKUP ═══════════════ */
async function renderSettingsStats() {
  const [invs, custs, sups, prods] = await Promise.all([
    all('invoices'), all('customers'), all('suppliers'), all('products')
  ]);
  $('statInvoices').textContent = num(invs.length);
  $('statCustomers').textContent = num(custs.length);
  $('statSuppliers').textContent = num(sups.length);
  $('statProducts').textContent = num(prods.length);
  updateLastBackupLabel();
}

$('saveSettingsBtn').onclick = () => {
  saveSettingsToStorage({
    storeName: $('setStoreName').value.trim() || DEFAULT_SETTINGS.storeName,
    storeSub: $('setStoreSub').value.trim() || DEFAULT_SETTINGS.storeSub,
    storePhone: $('setStorePhone').value.trim(),
    storeAddress: $('setStoreAddress').value.trim(),
    currency: $('setCurrency').value.trim() || DEFAULT_SETTINGS.currency,
    taxRate: Math.max(0, Math.min(100, Number($('setTaxRate').value) || 0)),
    lowStock: Math.max(0, Number($('setLowStock').value) || 0),
    receiptFooter: $('setReceiptFooter').value.trim() || DEFAULT_SETTINGS.receiptFooter,
    darkMode: settings.darkMode
  });
  say('تم حفظ الإعدادات', 'success');
};

$('themeToggleBtn').onclick = () => {
  saveSettingsToStorage({ ...settings, darkMode: !settings.darkMode });
};

async function buildBackupJson() {
  const data = {
    schema: 1,
    appVersion: '2.0.0',
    exportedAt: new Date().toISOString(),
    settings
  };
  for (const s of STORES) data[s] = await all(s);
  return JSON.stringify(data, null, 2);
}

window.onAlazziBackupSaved = function (ok, msg) {
  if (ok) {
    try { localStorage.setItem(LAST_BACKUP_KEY, String(Date.now())); } catch (_) {}
    updateLastBackupLabel();
    say(msg || 'تم حفظ النسخة الاحتياطية', 'success');
  } else {
    say(msg || 'تعذر حفظ النسخة الاحتياطية', 'error');
  }
};

$('exportBackup').onclick = async () => {
  const json = await buildBackupJson();
  const filename = 'alazzi-backup-' + today() + '.json';
  if (window.AlazziNative && typeof window.AlazziNative.exportBackup === 'function') {
    window.AlazziNative.exportBackup(filename, json);
    return;
  }
  const blob = new Blob([json], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  window.onAlazziBackupSaved(true, 'تم تصدير النسخة الاحتياطية');
};

$('shareBackupBtn').onclick = async () => {
  const json = await buildBackupJson();
  shareTextUniversal('نسخة احتياطية - فاتورة العزي', json);
};

$('chooseRestore').onclick = () => $('restoreInput').click();
$('restoreInput').onchange = async e => {
  const file = e.target.files[0];
  e.target.value = '';
  if (!file) return;
  try {
    const d = JSON.parse(await file.text());
    if (!d || d.schema !== 1 || !['invoices', 'customers', 'suppliers', 'products', 'notes'].every(s => Array.isArray(d[s]))) {
      throw new Error('invalid_backup');
    }
    for (const s of STORES) if (!Array.isArray(d[s])) d[s] = [];
    for (const s of STORES) {
      for (const item of d[s]) {
        if (!item || typeof item !== 'object' || Array.isArray(item)) throw new Error('invalid_record');
        if (item.id !== undefined && (!Number.isInteger(Number(item.id)) || Number(item.id) < 1)) throw new Error('invalid_id');
      }
    }
    const ok = await confirmDialog(
      'تأكيد الاستعادة',
      `سيتم استبدال بيانات الجهاز بملف النسخة (${num(d.invoices.length)} فاتورة، ${num(d.products.length)} صنف). هل تريد المتابعة؟`,
      'استعادة البيانات',
      false
    );
    if (!ok) return;

    await new Promise((resolve, reject) => {
      const t = db.transaction(STORES, 'readwrite');
      t.oncomplete = resolve;
      t.onerror = () => reject(t.error);
      t.onabort = () => reject(t.error || new Error('restore_aborted'));
      for (const s of STORES) {
        const os = t.objectStore(s);
        os.clear();
        for (const item of d[s]) os.put(item);
      }
    });
    if (d.settings && typeof d.settings === 'object') {
      saveSettingsToStorage({ ...settings, ...d.settings });
    }
    await refreshCaches();
    resetInvoice('بيع');
    renderSettingsStats();
    renderDashboard();
    say('تمت استعادة البيانات بنجاح', 'success');
  } catch (_) {
    say('لم تتم الاستعادة؛ تحقق من صحة ملف النسخة', 'error');
  }
};

$('clearData').onclick = async () => {
  const first = await confirmDialog('حذف جميع البيانات', 'سيتم حذف جميع الفواتير والعملاء والموردين والأصناف والملاحظات نهائياً.', 'متابعة', true);
  if (!first) return;
  const second = await confirmDialog('تأكيد نهائي', 'لا يمكن التراجع عن هذه العملية. يُنصح بحفظ نسخة احتياطية أولاً.', 'نعم، احذف الكل', true);
  if (!second) return;
  for (const s of STORES) await clearStore(s);
  await refreshCaches();
  resetInvoice('بيع');
  renderSettingsStats();
  renderDashboard();
  say('تم حذف جميع البيانات', 'success');
};

/* ═══════════════ QUICK ACTIONS ═══════════════ */
$('quickSaleBtn').onclick = () => { resetInvoice('بيع'); page('invoice'); };
$('quickPurchaseBtn').onclick = () => { resetInvoice('شراء'); page('invoice'); };
$('quickPaymentBtn').onclick = () => openPaymentModal('customers');
$('quickProductBtn').onclick = () => openProductModal();
$('kpiReceivablesCard').onclick = () => {
  currentPartyTab = 'customers';
  document.querySelectorAll('[data-party-tab]').forEach(b => b.classList.toggle('active', b.dataset.partyTab === 'customers'));
  page('partiesPage');
};
$('kpiPayablesCard').onclick = () => {
  currentPartyTab = 'suppliers';
  document.querySelectorAll('[data-party-tab]').forEach(b => b.classList.toggle('active', b.dataset.partyTab === 'suppliers'));
  page('partiesPage');
};
$('viewLowStockBtn').onclick = () => {
  currentInvTab = 'products';
  currentProductFilter = 'low';
  document.querySelectorAll('[data-inv-tab]').forEach(b => b.classList.toggle('active', b.dataset.invTab === 'products'));
  $('invTabProducts').classList.remove('hidden');
  $('invTabMovements').classList.add('hidden');
  $('invTabNotes').classList.add('hidden');
  $('prodFilterLow').classList.add('active');
  $('prodFilterAll').classList.remove('active');
  page('inventoryPage');
};

/* ═══════════════ INIT ═══════════════ */
(async () => {
  applySettingsUI();
  try {
    db = await openDB();
    await refreshCaches();
    resetInvoice('بيع');
    await renderDashboard();
  } catch (_) {
    say('تعذر فتح قاعدة البيانات المحلية', 'error');
  }
})();
