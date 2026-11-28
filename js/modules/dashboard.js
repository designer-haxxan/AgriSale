// Dashboard: today's figures computed from transaction records, quick actions, alerts.
import * as idb from '../db/idb.js';
import * as UI from '../core/ui.js';
import { esc, fmtNum, fmtQty, fmtTime, today, round2 } from '../core/utils.js';
import { money, expiryBadge, expiryDays } from '../core/views.js';
import { pref, getSettings } from '../core/settings.js';
import { t } from '../core/i18n.js';
import { buildHeroField, countUp } from '../core/fx.js';
import * as Auth from '../services/auth.js';
import * as Catalog from '../services/catalog.js';
import * as Posting from '../services/posting.js';

const $ = window.jQuery;

export async function todayFigures(date = today()) {
  const r = IDBKeyRange.only(date);
  const [sales, purchases, sret, pret, vouchers, entries, accounts] = await idb.read(['sales', 'purchases', 'saleReturns', 'purchaseReturns', 'vouchers', 'entries', 'accounts'], (t) => Promise.all([
    t.getAllByIndex('sales', 'date', r), t.getAllByIndex('purchases', 'date', r), t.getAllByIndex('saleReturns', 'date', r),
    t.getAllByIndex('purchaseReturns', 'date', r), t.getAllByIndex('vouchers', 'date', r), t.getAllByIndex('entries', 'date', r), t.getAll('accounts'),
  ]));
  const live = (x) => x.filter((d) => d.status !== 'void');
  const cashIds = new Set(accounts.filter((a) => ['cash', 'bank'].includes(a.type)).map((a) => a.id));
  const cashEntries = entries.filter((e) => cashIds.has(e.accountId) && e.refType !== 'opening' && e.refType !== 'transfer');
  const s = live(sales); const p = live(purchases);
  // Returns are dated when they are processed (even for an older sale) and reduce that day's totals.
  const saleReturns = round2(live(sret).reduce((a, d) => a + d.total, 0));
  const purchaseReturns = round2(live(pret).reduce((a, d) => a + d.total, 0));
  const grossSales = round2(s.reduce((a, d) => a + d.total, 0));
  const grossPurchases = round2(p.reduce((a, d) => a + d.total, 0));
  return {
    sales: round2(grossSales - saleReturns), grossSales, salesCount: s.length,
    purchases: round2(grossPurchases - purchaseReturns), grossPurchases, purchasesCount: p.length,
    saleReturns, purchaseReturns,
    cashIn: round2(cashEntries.reduce((a, e) => a + e.debit, 0)),
    cashOut: round2(cashEntries.reduce((a, e) => a + e.credit, 0)),
    txCount: s.length + p.length + live(sret).length + live(pret).length + live(vouchers).length,
    recent: s.sort((a, b) => b.createdAt.localeCompare(a.createdAt)).slice(0, 6),
  };
}

export default {
  async render(el) {
    this.destroy();
    const $el = $(el);
    const u = Auth.user();
    const [f, bal, aging] = await Promise.all([todayFigures(), Posting.allBalances(), Posting.customerAging()]);
    let overdue = 0; let overdueCount = 0;
    for (const a of aging.values()) if (a.overdue > 0.004) { overdue += a.overdue; overdueCount++; }
    const nearDays = Number(getSettings().nearExpiryDays || 0);
    const expBatches = Catalog.allBatches().filter((b) => b.qty > 0 && b.expiry && expiryDays(b.expiry) <= nearDays).sort((a, b) => a.expiry.localeCompare(b.expiry));
    const expiredN = expBatches.filter((b) => expiryDays(b.expiry) < 0).length;
    let rec = 0; let pay = 0;
    for (const [id, b] of bal) { if (id.startsWith('C:') && b.balance > 0) rec += b.balance; if (id.startsWith('S:') && b.balance < 0) pay -= b.balance; }
    const prods = Catalog.allProducts().filter((p) => p.active && p.trackStock !== false);
    const stockValue = prods.reduce((s, p) => s + Math.max(0, p.stock) * (p.purchasePrice || 0), 0);
    const low = prods.filter((p) => p.stock <= (p.minStock || 0)).sort((a, b) => a.stock - b.stock);
    const lastBackup = pref.get('lastBackupAt');
    const backupDays = lastBackup ? Math.floor((Date.now() - new Date(lastBackup)) / 86400000) : null;
    const stat = (label, value, icon, color, href = null) => `<div class="col-6 col-md-4 col-xl-3"><${href ? `a href="${href}"` : 'div'} class="card stat-card h-100 text-decoration-none"><div class="card-body py-2 px-3">
      <div class="d-flex justify-content-between"><div class="stat-label">${label}</div><i class="bi bi-${icon} text-${color}"></i></div><div class="stat-value money">${value}</div></div></${href ? 'a' : 'div'}></div>`;
    const qa = (href, icon, label, perm) => (!perm || Auth.can(perm)) ? `<div class="col-6 col-md-3"><a class="quick-action" href="${href}"><i class="bi bi-${icon}"></i>${label}</a></div>` : '';
    $el.html(`
      <div class="hero">
        <div class="hero-hi">${new Date().toLocaleDateString(getSettings().language === 'ur' ? 'ur-PK-u-nu-latn' : undefined, { weekday: 'long', day: 'numeric', month: 'long' })}</div>
        <h1>${new Date().getHours() < 12 ? t('goodMorning') : new Date().getHours() < 17 ? t('goodAfternoon') : t('goodEvening')}, ${esc(u.name.split(' ')[0])} 🌾</h1>
        <div class="hero-sub">${t('todaysSales')}</div>
        <div class="hero-sales money">${money(f.sales)}</div>
        <div class="hero-sub">${f.salesCount} ${t('bills')} · ${t('cashIn')} ${money(f.cashIn)}${f.saleReturns ? ` · ${t('returns')} −${money(f.saleReturns)}` : ''}</div>
        <div class="hero-pills">
          <a class="hero-pill ${overdue ? 'bad' : ''}" href="#/whatsapp/reminders"><i class="bi bi-bell"></i>${overdue ? `${overdueCount} ${t('overdue')} · ${money(overdue)}` : t('noOverdueCredit')}</a>
          <a class="hero-pill ${expiredN ? 'bad' : expBatches.length ? 'warn' : ''}" href="#/expiry"><i class="bi bi-hourglass-split"></i>${expiredN ? `${expiredN} ${t('expired')}` : expBatches.length ? `${expBatches.length} ${t('expiringSoon')}` : t('noExpiryAlerts')}</a>
          <a class="hero-pill ${low.length ? 'warn' : ''}" href="#/stock"><i class="bi bi-box-seam"></i>${low.length ? `${low.length} ${t('lowStock')}` : t('stockHealthy')}</a>
        </div>
        <svg class="hero-field" aria-hidden="true"></svg>
      </div>
      ${!navigator.onLine ? `<div class="alert alert-secondary py-2 small"><i class="bi bi-wifi-off me-1"></i>${t('youAreOffline')}</div>` : ''}
      ${Auth.can('backup.export') && (backupDays === null || backupDays >= 7) ? `<div class="alert alert-warning py-2 small d-flex align-items-center gap-2"><i class="bi bi-exclamation-triangle"></i><div class="flex-grow-1">${backupDays === null ? t('noBackupMade') : `${t('lastBackupWas')} ${backupDays} ${t('daysAgo')}`} ${t('yourDataOnly')}</div><a class="btn btn-sm btn-warning" href="#/backup">${t('backUp')}</a></div>` : ''}
      <div class="row qa-grid mb-3">
        ${qa('#/stock', 'box-seam', t('stock'), 'product.manage')}${qa('#/vouchers', 'receipt-cutoff', t('expenses'), 'voucher.create')}
        ${qa('#/purchases', 'bag', `${t('bills')} (${f.purchasesCount})`, 'purchase.manage')}${qa('#/pos', 'cart-plus', t('newSale'), 'sale.create')}
        ${qa('#/vouchers', 'cash-coin', t('cashBook'), 'voucher.create')}${qa('#/customers', 'people', t('customers'))}
        ${qa('#/whatsapp', 'whatsapp', t('whatsapp'))}${qa('#/reports', 'bar-chart-line', t('reports'), 'reports.view')}
      </div>
      ${expiredN ? `<div class="alert alert-danger py-2 small d-flex align-items-center gap-2"><i class="bi bi-exclamation-octagon"></i><div class="flex-grow-1">${expiredN} ${t('batchesExpiredWarning')}</div><a class="btn btn-sm btn-danger" href="#/expiry?f=expired">${t('review')}</a></div>` : ''}
      <h2 class="h6 text-body-secondary">${t('today')}</h2>
      <div class="row g-2 mb-3">
        ${stat(t('sales_label'), money(f.sales), 'receipt', 'primary', '#/sales')}
        ${Auth.can('purchase.manage') ? stat(t('purchases_label'), money(f.purchases), 'bag', 'secondary', '#/purchases') : ''}
        ${stat(t('cashReceived'), money(f.cashIn), 'arrow-down-circle', 'success', Auth.can('voucher.create') ? '#/vouchers' : null)}
        ${stat(t('cashPaid'), money(f.cashOut), 'arrow-up-circle', 'danger', Auth.can('voucher.create') ? '#/vouchers' : null)}
        ${stat(t('transactions'), f.txCount, 'activity', 'info')}
        ${f.saleReturns ? stat(t('sales_label') + ' ' + t('returns'), money(f.saleReturns), 'arrow-return-left', 'warning', '#/returns') : ''}
      </div>
      <h2 class="h6 text-body-secondary">${t('overall')}</h2>
      <div class="row g-2 mb-3">
        ${stat(t('receivables'), money(rec), 'person-down', 'warning', Auth.can('reports.view') ? '#/reports/receivables' : '#/customers')}
        ${Auth.can('purchase.manage') ? stat(t('payables'), money(pay), 'truck', 'danger', Auth.can('reports.view') ? '#/reports/payables' : null) : ''}
        ${stat(t('stockValue'), money(stockValue), 'boxes', 'primary', '#/stock')}
        ${stat(t('lowStockItems'), low.length, 'exclamation-triangle', low.length ? 'danger' : 'success', '#/stock')}
        ${stat(t('overdueCredit'), `${money(overdue)} <span class="small text-body-secondary">(${overdueCount})</span>`, 'bell', overdue ? 'danger' : 'success', '#/whatsapp/reminders')}
        ${stat(t('expiredBatches'), expiredN, 'x-octagon', expiredN ? 'danger' : 'success', '#/expiry?f=expired')}
        ${stat(`${t('expiringDays')} ${nearDays} ${t('days')}`, expBatches.length - expiredN, 'hourglass-split', expBatches.length - expiredN ? 'warning' : 'success', '#/expiry')}
      </div>
      <div class="row g-3">
        <div class="col-md-6"><h2 class="h6 text-body-secondary">${t('recentSales')}</h2><div class="list-card">${f.recent.map((s) => `<a class="list-row" href="#/sales/${encodeURIComponent(s.id)}"><div class="main"><div class="title">${esc(s.number)}</div><div class="sub">${esc(s.customerName)} · ${fmtTime(s.createdAt)}</div></div><div class="end fw-semibold money">${fmtNum(s.total)}</div></a>`).join('') || UI.emptyState(t('noSalesYet'), 'receipt')}</div></div>
        <div class="col-md-6"><h2 class="h6 text-body-secondary">${t('expiringSoonLabel')} <span class="small fw-normal">— ${t('soldFirstAutomatically')}</span></h2><div class="list-card">${expBatches.slice(0, 6).map((b) => { const p = Catalog.product(b.productId); return p ? `<a class="list-row" href="#/stock/${encodeURIComponent(p.id)}"><div class="main"><div class="title">${esc(p.name)}</div><div class="sub">${t('batch')} ${esc(b.batchNo)} · ${fmtQty(b.qty)} ${esc(p.unit)}</div></div><div class="end">${expiryBadge(b.expiry, { short: true })}</div></a>` : ''; }).join('') || UI.emptyState(`${t('nothingExpires')} ${nearDays} ${t('days')}`, 'check-circle')}</div></div>
        <div class="col-md-6"><h2 class="h6 text-body-secondary">${t('lowStockLabel')}</h2><div class="list-card">${low.slice(0, 6).map((p) => `<a class="list-row" href="#/stock/${encodeURIComponent(p.id)}"><div class="main"><div class="title">${esc(p.name)}</div><div class="sub">${t('min')} ${fmtQty(p.minStock || 0)}</div></div><div class="end"><span class="badge ${p.stock <= 0 ? 'text-bg-danger' : 'text-bg-warning'}">${fmtQty(p.stock)} ${esc(p.unit)}</span></div></a>`).join('') || UI.emptyState(t('allStockLevels'), 'check-circle')}</div></div>
      </div>`);
    buildHeroField($el.find('.hero-field')[0]);
    countUp($el[0]);
    const refresh = () => { if (location.hash === '' || location.hash.startsWith('#/dashboard')) this.render(el); };
    this._h = refresh;
    document.addEventListener('data:changed', refresh);
  },
  destroy() { if (this._h) document.removeEventListener('data:changed', this._h); this._h = null; },
};
