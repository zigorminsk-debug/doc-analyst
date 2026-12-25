/* eslint-disable no-unused-vars */
(function () {
  'use strict';

  const $ = (id) => document.getElementById(id);

  const POINTS_META = [
    { id: 'supplier', title: 'Поставщик' },
    { id: 'buyer', title: 'Покупатель' },
    { id: 'number', title: 'Номер договора' },
    { id: 'date', title: 'Дата договора' },
    { id: 'subject', title: 'Предмет договора' },
    { id: 'validity', title: 'Срок действия' },
    { id: 'start_date', title: 'Начало действия' },
    { id: 'end_date', title: 'Окончание действия' },
    { id: 'amount', title: 'Сумма договора' },
    { id: 'payment', title: 'Условия оплаты' },
    { id: 'penalties', title: 'Ответственность / штрафы' }
  ];

  const state = {
    folderPath: null,
    documents: [],
    scanInfo: null,
    primaryPath: null,
    selectedPoints: new Set(),
    analysis: null,
    compare: { enabled: false, aPath: null, bPath: null, result: null },
    journal: { sources: true, addenda: true, compare: true },
    search: '',
    registryOpen: false,
    registrySort: { col: 'name', dir: 1 },
    previewOpen: false,
    previewDocPath: null,
    previewRole: null,
    registryValidityFilter: 'all',
    updateState: { kind: null, version: null, percent: null },
    toastTimer: null
  };

  const ICON_FILE = '<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><path d="M14 2v6h6"/></svg>';
  const ICON_EYE = '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M1.5 12S5 5.5 12 5.5 22.5 12 22.5 12 19 18.5 12 18.5 1.5 12 1.5 12z"/><circle cx="12" cy="12" r="3.2"/></svg>';

  // ---------- helpers ----------
  function esc(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function fmtBytes(n) {
    if (n === null || n === undefined || isNaN(n)) return '—';
    if (n < 1024) return n + ' Б';
    if (n < 1024 * 1024) return (n / 1024).toFixed(1) + ' КБ';
    return (n / (1024 * 1024)).toFixed(1) + ' МБ';
  }

  function fmtMtime(ms) {
    if (!ms) return '—';
    try { return new Date(ms).toLocaleDateString('ru-RU', { day: '2-digit', month: '2-digit', year: 'numeric' }); } catch (e) { return '—'; }
  }

  function typeLabel(t) {
    return t === 'договор' ? 'Договор' : t === 'допсоглашение' ? 'Дополнительное соглашение' : t === 'документ' ? 'Документ' : 'Документ';
  }

  function badgeHtml(t, extraClass) {
    const cls = t === 'договор' ? 'badge badge-contract' : t === 'допсоглашение' ? 'badge badge-addendum' : 'badge badge-doc';
    const text = t === 'договор' ? 'Договор' : t === 'допсоглашение' ? 'ДС' : 'Документ';
    return `<span class="${cls} ${extraClass || ''}">${text}</span>`;
  }

  function plural(n, one, few, many) {
    const m = Math.abs(n) % 100;
    const d = m % 10;
    if (m > 10 && m < 20) return many;
    if (d > 1 && d < 5) return few;
    if (d === 1) return one;
    return many;
  }

  function primaryDoc() {
    return state.documents.find(d => d.path === state.primaryPath) || state.documents[0] || null;
  }

  function otherDocs() {
    return state.documents.filter(d => d.path !== state.primaryPath);
  }

  // ---------- registry table ----------
  const VALIDITY_STATUS = {
    expired: { label: 'Истёк', cls: 'expired' },
    expiring: { label: 'Истечёт', cls: 'expiring' },
    active: { label: 'Активен', cls: 'active' },
    none: { label: 'Без срока', cls: 'none' }
  };

  function validityStatusOf(d) {
    const end = d && d.fields && d.fields.end_date;
    if (!end) return { id: 'none', end: null };
    const endTs = parseRuDate(end);
    if (endTs === null) return { id: 'none', end: null };
    const now = new Date();
    const today = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
    if (endTs < today) return { id: 'expired', end: end };
    const daysLeft = Math.round((endTs - today) / 86400000);
    if (daysLeft <= 30) return { id: 'expiring', end: end };
    return { id: 'active', end: end };
  }

  function validityStatusLabel(id) {
    return (VALIDITY_STATUS[id] || VALIDITY_STATUS.none).label;
  }

  const REGISTRY_COLS = {
    validity_status: { title: 'Срок', kind: 'date', get: d => (d.fields && d.fields.end_date) || '' },
    name: { title: 'Документ', kind: 'text', get: d => d.name || '' },
    type: { title: 'Тип', kind: 'text', get: d => d.type || '' },
    supplier: { title: 'Поставщик', kind: 'text', get: d => (d.fields && d.fields.supplier) || '' },
    buyer: { title: 'Покупатель', kind: 'text', get: d => (d.fields && d.fields.buyer) || '' },
    number: { title: 'Номер договора', kind: 'text', get: d => (d.fields && d.fields.number) || '' },
    date: { title: 'Дата договора', kind: 'date', get: d => (d.fields && d.fields.date) || '' },
    subject: { title: 'Предмет', kind: 'text', get: d => (d.fields && d.fields.subject) || '' },
    validity: { title: 'Срок действия', kind: 'text', get: d => (d.fields && d.fields.validity) || '' },
    start_date: { title: 'Начало', kind: 'date', get: d => (d.fields && d.fields.start_date) || '' },
    end_date: { title: 'Окончание', kind: 'date', get: d => (d.fields && d.fields.end_date) || '' },
    amount: { title: 'Сумма', kind: 'amount', get: d => (d.fields && d.fields.amount) || '' },
    payment: { title: 'Условия оплаты', kind: 'text', get: d => (d.fields && d.fields.payment) || '' },
    penalties: { title: 'Штрафы', kind: 'text', get: d => (d.fields && d.fields.penalties) || '' }
  };

  function parseRuDate(s) {
    const m = String(s || '').match(/(\d{1,2})\.(\d{1,2})\.(\d{4})/);
    if (!m) return null;
    const d = new Date(+m[3], +m[2] - 1, +m[1]);
    return isNaN(d.getTime()) ? null : d.getTime();
  }

  function parseAmount(s) {
    const digits = String(s || '').replace(/[^\d]/g, '');
    return digits ? Number(digits) : null;
  }

  function registryCols() {
    const pts = POINTS_META.filter(p => state.selectedPoints.has(p.id)).map(p => p.id);
    pts.forEach(id => {
      if (!REGISTRY_COLS[id]) REGISTRY_COLS[id] = { title: id, kind: 'text', get: () => '' };
    });
    return ['name', 'type', 'validity_status', ...pts];
  }

  function registryValidityCounts() {
    const counts = { all: state.documents.length, active: 0, expiring: 0, expired: 0, none: 0 };
    for (const d of state.documents) {
      const st = validityStatusOf(d);
      counts[st.id] = (counts[st.id] || 0) + 1;
    }
    return counts;
  }

  function validityStatusCell(d) {
    const st = validityStatusOf(d);
    const meta = VALIDITY_STATUS[st.id] || VALIDITY_STATUS.none;
    const title = st.end ? `${meta.label} · конец: ${st.end}` : 'Срок не извлечён';
    return `<td class="col-validity_status" title="${esc(title)}"><span class="status-chip status-${meta.cls}">${esc(meta.label)}</span></td>`;
  }

  function renderValidityFilterChips(counts) {
    const box = $('registry-validity-filter');
    if (!box) return;
    const chips = [
      { id: 'all', label: 'Все', n: counts.all },
      { id: 'active', label: 'Активные', n: counts.active },
      { id: 'expiring', label: 'Истекают ≤30д', n: counts.expiring },
      { id: 'expired', label: 'Истекли', n: counts.expired },
      { id: 'none', label: 'Без срока', n: counts.none }
    ];
    const vf = state.registryValidityFilter || 'all';
    box.innerHTML = chips.map(c => `
      <button type="button" class="registry-chip${vf === c.id ? ' active' : ''}" data-validity-filter="${c.id}">
        ${esc(c.label)} <span class="registry-chip-count">${c.n}</span>
      </button>`).join('');
    box.querySelectorAll('button[data-validity-filter]').forEach(btn => {
      btn.addEventListener('click', () => {
        state.registryValidityFilter = btn.dataset.validityFilter;
        renderRegistryTable();
      });
    });
  }

  function registrySortedRows() {
    const q = String(state.search || '').trim().toLowerCase();
    let rows = state.documents.filter(d => !q || d.name.toLowerCase().includes(q) || d.relPath.toLowerCase().includes(q));
    const vf = state.registryValidityFilter || 'all';
    if (vf !== 'all') {
      rows = rows.filter(d => validityStatusOf(d).id === vf);
    }
    const { col, dir } = state.registrySort;
    if (!col || !REGISTRY_COLS[col]) return rows;
    const meta = REGISTRY_COLS[col];
    return rows.slice().sort((a, b) => {
      const av = meta.get(a); const bv = meta.get(b);
      const aEmpty = av === null || av === undefined || String(av).trim() === '';
      const bEmpty = bv === null || bv === undefined || String(bv).trim() === '';
      if (aEmpty && bEmpty) return 0;
      if (aEmpty) return 1;
      if (bEmpty) return -1;
      let cmp;
      if (meta.kind === 'date') {
        const at = parseRuDate(av); const bt = parseRuDate(bv);
        if (at === null && bt === null) cmp = 0;
        else if (at === null) cmp = 1;
        else if (bt === null) cmp = -1;
        else cmp = at - bt;
      } else if (meta.kind === 'amount') {
        const an = parseAmount(av); const bn = parseAmount(bv);
        if (an === null && bn === null) cmp = 0;
        else if (an === null) cmp = 1;
        else if (bn === null) cmp = -1;
        else cmp = an - bn;
      } else {
        cmp = String(av).localeCompare(String(bv), 'ru', { numeric: true, sensitivity: 'base' });
      }
      return cmp * dir;
    });
  }

  function sortArrow(colId) {
    if (state.registrySort.col !== colId) return '';
    return state.registrySort.dir === 1 ? '▲' : '▼';
  }

  function renderRegistryTable() {
    const backdrop = $('registry-backdrop');
    if (!backdrop) return;
    if (!state.registryOpen) { backdrop.hidden = true; return; }
    backdrop.hidden = false;

    const q = String(state.search || '').trim();
    const rows = registrySortedRows();
    const cols = registryCols();
    const counts = registryValidityCounts();
    const hiddenCount = rows.length === 0 ? 0 : state.documents.length - rows.length;

    const meta = $('registry-meta');
    if (meta) {
      const sel = POINTS_META.filter(p => state.selectedPoints.has(p.id));
      meta.textContent = `${rows.length} ${plural(rows.length, 'документ', 'документа', 'документов')}` +
        (q ? ` (фильтр: «${q}»)` : '') +
        (sel.length ? ` · показаны параметры: ${sel.map(p => p.title.toLowerCase()).join(', ')}` : ' · выберите пункты анализа в «Пунктах анализа» для отображения колонок');
    }

    const searchNote = $('registry-search-note');
    if (searchNote) searchNote.textContent = hiddenCount > 0 ? `скрыто фильтром: ${hiddenCount}` : '';

    renderValidityFilterChips(counts);

    const head = $('registry-head');
    if (head) {
      head.innerHTML = `<tr>${cols.map(c => `<th class="col-${c}"><button type="button" class="registry-sort-btn" data-col="${c}"><span class="sort-label">${esc(REGISTRY_COLS[c].title)}</span><span class="sort-arrow">${sortArrow(c)}</span></button></th>`).join('')}</tr>`;
    }

    const tbody = $('registry-rows');
    if (tbody) {
      if (!rows.length) {
        tbody.innerHTML = `<tr><td colspan="${cols.length}" class="registry-muted" style="text-align:center;padding:26px">${q ? 'По фильтру ничего не найдено' : 'Нет документов'}</td></tr>`;
      } else {
        tbody.innerHTML = rows.map((d) => {
          const isPrimary = d.path === state.primaryPath;
          const status = d._status || 'cached';
          const statusHtml = status === 'new'
            ? '<span class="doc-status new registry-status">новый</span>'
            : status === 'changed'
              ? '<span class="doc-status changed registry-status">изменён</span>'
              : '';
          const nameCell = `<td class="col-name"><span class="registry-name">${statusHtml}${esc(d.name)}</span></td>`;
          const typeCell = `<td class="col-type">${badgeHtml(d.type)}</td>`;
          const cells = cols.slice(3).map(c => {
            const v = (d.fields && c !== 'name' && c !== 'type') ? (REGISTRY_COLS[c] ? REGISTRY_COLS[c].get(d) : '') : '';
            const isRole = c === 'supplier' || c === 'buyer';
            const attr = isRole ? ` data-cell="role" data-role="${c}"` : '';
            const cls = `col-${c} registry-cell-trunc${isRole ? ' counterparty-cell' : ''}`;
            return `<td class="${cls}"${attr} title="${esc(REGISTRY_COLS[c].title)}">${v ? (isRole ? '<span class="counterparty-name">' + esc(v) + '</span>' : esc(v)) : '<span class="registry-muted">—</span>'}</td>`;
          }).join('');
          const statusCell = validityStatusCell(d);
          return `<tr data-path="${esc(d.path)}" class="${isPrimary ? 'row-primary' : ''}" title="${esc(d.relPath)}">${nameCell}${typeCell}${statusCell}${cells}</tr>`;
        }).join('');
      }
    }

    const foot = $('registry-foot-text');
    if (foot) {
      const { col, dir } = state.registrySort;
      foot.textContent = rows.length
        ? `Сортировка: ${REGISTRY_COLS[col] ? REGISTRY_COLS[col].title : col} (${dir === 1 ? 'по возрастанию' : 'по убыванию'}) · клик по заголовку — сменить сортировку`
        : '';
    }

    const btn = $('btn-registry');
    const badge = $('btn-registry-count');
    if (btn) btn.disabled = !state.documents.length;
    if (badge) badge.textContent = String(state.documents.length);
  }

  function toggleRegistry(open) {
    state.registryOpen = open === undefined ? !state.registryOpen : open;
    renderRegistryTable();
  }

  function sortRegistryBy(colId) {
    if (state.registrySort.col === colId) {
      state.registrySort.dir = state.registrySort.dir === 1 ? -1 : 1;
    } else {
      state.registrySort = { col: colId, dir: 1 };
    }
    renderRegistryTable();
  }

  // ---------- status bar ----------
  function setStatus({ stage, text, percent, detail, indeterminate }) {
    const bar = $('status-bar');
    if (!bar) return;
    const dot = $('status-dot');
    const txt = $('status-text');
    const fill = $('status-fill');
    const percentEl = $('status-percent');
    const detailEl = $('status-detail');
    if (dot) dot.className = 'status-dot ' + (stage === 'done' ? 'done' : stage === 'error' ? 'error' : stage === 'idle' ? 'idle' : 'busy');
    if (txt) txt.textContent = text || 'Готов';
    if (fill) {
      fill.className = 'status-fill' + (stage === 'done' ? ' done' : stage === 'error' ? ' error' : indeterminate ? ' indeterminate' : '');
      fill.style.width = indeterminate ? '' : `${percent === null || percent === undefined ? 0 : Math.max(0, Math.min(100, percent))}%`;
    }
    if (percentEl) percentEl.textContent = stage === 'done' || stage === 'error' ? '' : (percent === null || percent === undefined ? '' : `${Math.round(percent)}%`);
    if (detailEl) detailEl.textContent = detail || '';
  }

  let notifyTimer = null;
  function notify(message) {
    setStatus({ stage: 'idle', text: message, percent: null, detail: '' });
    if (notifyTimer) clearTimeout(notifyTimer);
    notifyTimer = setTimeout(() => setIdleStatus(), 4500);
  }

  function setIdleStatus() {
    setStatus({ stage: 'idle', text: 'Готов', percent: null, detail: '' });
  }

  function statusFromScanInfo() {
    const info = state.scanInfo;
    if (!info || !info.total) return '';
    const parts = [];
    if (info.reused) parts.push(`${info.reused} из кэша`);
    if (info.newCount) parts.push(`${info.newCount} новых`);
    if (info.changedCount) parts.push(`${info.changedCount} изменено`);
    if (info.removedCount) parts.push(`${info.removedCount} удалено`);
    return parts.length ? parts.join(' · ') : `${info.total} ${plural(info.total, 'файл', 'файла', 'файлов')} · без изменений`;
  }

  function handleProgress(p) {
    if (!p) return;
    if (p.stage === 'scanning' || p.stage === 'reading') {
      const total = p.total || 0;
      const cur = p.current || 0;
      const percent = total ? (cur / total) * 100 : null;
      setStatus({
        stage: 'working',
        text: p.message || 'Выполняется…',
        percent: total && cur ? percent : null,
        indeterminate: !total,
        detail: total ? `${cur}/${total}` : ''
      });
    } else if (p.stage === 'analyzing') {
      setStatus({ stage: 'working', text: p.message || 'Анализ…', indeterminate: true, percent: null, detail: '' });
    } else if (p.stage === 'done') {
      const text = p.message || 'Готово';
      setStatus({ stage: 'done', text, percent: 100, detail: statusFromScanInfo() });
    } else if (p.stage === 'error') {
      setStatus({ stage: 'error', text: p.message || 'Ошибка', percent: 0, detail: '' });
    }
  }

  // ---------- right-side preview ----------
  function closePreview() {
    state.previewOpen = false;
    state.previewDocPath = null;
    state.previewRole = null;
    const backdrop = $('preview-backdrop');
    if (backdrop) backdrop.hidden = true;
  }

  function openPreview(doc, role) {
    if (!doc) return;
    state.previewDocPath = doc.path;
    state.previewRole = role || 'supplier';
    state.previewOpen = true;
    renderPreview();
  }

  function relatedDocsForRole(role, value) {
    const q = String(value || '').trim();
    if (!q) return [];
    const norm = s => String(s || '').trim().toLowerCase().replace(/«|»/g, '');
    return state.documents
      .filter(d => norm((d.fields && d.fields[role]) || '') === norm(q))
      .slice()
      .sort((a, b) => a.name.localeCompare(b.name, 'ru'));
  }

  function renderPreview() {
    const backdrop = $('preview-backdrop');
    if (!backdrop) return;
    const doc = state.documents.find(d => d.path === state.previewDocPath);
    if (!doc) { closePreview(); return; }
    backdrop.hidden = false;

    const fields = doc.fields || {};
    const role = state.previewRole === 'buyer' ? 'buyer' : 'supplier';
    const roleValue = String(fields[role] || '').trim() || String(fields.counterparty || '').trim();
    const roleLabel = role === 'buyer' ? 'покупателя' : 'поставщика';
    const related = relatedDocsForRole(role, roleValue);

    $('preview-title').textContent = roleValue || doc.name;
    $('preview-sub').textContent = roleValue
      ? `Документы ${roleLabel} «${roleValue}» · ${related.length}`
      : 'Просмотр документа';

    const fieldRows = POINTS_META
      .filter(p => fields[p.id] && String(fields[p.id]).trim())
      .map(p => `
        <div class="preview-field">
          <span class="preview-field-label">${esc(p.title)}</span>
          <span class="preview-field-value">${esc(fields[p.id])}</span>
        </div>
      `).join('');

    const text = doc.text && String(doc.text).trim()
      ? (String(doc.text).trim().length > 500 ? String(doc.text).trim().slice(0, 500) + '…' : String(doc.text).trim())
      : '';
    const textHtml = doc.readError
      ? `<div class="modal-error">${esc(doc.readError)}</div>`
      : (text ? `<pre class="preview-text">${esc(text)}</pre>` : '');

    const relatedHtml = related.length
      ? `
        <div class="preview-related">
          <div class="preview-related-head">Документы с этим ${role === 'buyer' ? 'покупателем' : 'поставщиком'} (${related.length})</div>
          <div class="preview-related-list">
            ${related.map(d => `
              <div class="preview-related-item" data-path="${esc(d.path)}" title="Открыть документ">
                <span class="preview-related-item-name">${esc(d.name)}</span>
                <span class="preview-related-meta">${esc(d.fields && d.fields.number ? '№ ' + d.fields.number : (d.fields && d.fields.date ? d.fields.date : ''))}</span>
              </div>
            `).join('')}
          </div>
        </div>
      `
      : (roleValue ? `
        <div class="preview-related">
          <div class="preview-related-empty">Других документов с этим ${role === 'buyer' ? 'покупателем' : 'поставщиком'} не найдено</div>
        </div>
      ` : '');

    $('preview-body').innerHTML = `
      <div class="preview-doc-card">
        <div class="preview-doc-badges">${badgeHtml(doc.type)}</div>
        <div class="preview-doc-name">${esc(doc.name)}</div>
        <div class="preview-doc-meta">${esc(doc.relPath || doc.name)} · ${esc(fmtMtime(doc.mtime))}</div>
        <div class="preview-fields">${fieldRows || '<div class="muted tiny">Поля не найдены в тексте документа.</div>'}</div>
        <button id="preview-open" class="btn btn-primary preview-open-btn">Открыть документ целиком</button>
      </div>
      ${textHtml ? `<div class="preview-related"><div class="preview-related-head">Текст документа (фрагмент)</div>${textHtml}</div>` : ''}
      ${relatedHtml}
    `;
    const openBtn = $('preview-open');
    if (openBtn) {
      openBtn.addEventListener('click', () => {
        const path = state.previewDocPath;
        if (path) openDocModal(path);
      });
    }
    const relatedList = $('preview-body');
    relatedList.querySelectorAll('.preview-related-item').forEach(item => {
      item.addEventListener('click', () => {
        const path = item.dataset.path;
        if (path) openDocModal(path);
      });
    });
  }

  // ---------- update toast ----------
  function updateModalHtml(payload) {
    const toast = $('update-toast');
    const title = $('update-toast-title');
    const msg = $('update-toast-msg');
    const actions = $('update-toast-actions');
    if (!toast) return;

    if (payload.kind === 'available' || payload.kind === 'downloading' || payload.kind === 'downloaded' || payload.kind === 'error') {
      state.updateState = { kind: payload.kind, version: payload.version || state.updateState.version, percent: payload.percent ?? null };
    }

    if (payload.kind === 'available') {
      const v = payload.version || state.updateState.version;
      title.textContent = 'Доступна новая версия';
      msg.textContent = `Доступна версия ${v || 'новее'}. Скачать и установить сейчас?`;
      actions.innerHTML = `<button id="update-later" class="btn btn-ghost">Позже</button><button id="update-download" class="btn btn-warn">Обновить</button>`;
      toast.hidden = false;
      toast.style.display = '';
    } else if (payload.kind === 'downloading') {
      const v = payload.version || state.updateState.version;
      const pct = typeof payload.percent === 'number' ? Math.round(payload.percent) : null;
      title.textContent = 'Загрузка обновления…';
      msg.textContent = [v, pct !== null ? `${pct}%` : null].filter(Boolean).join(' · ');
      actions.innerHTML = `<button id="update-later" class="btn btn-ghost">Скрыть</button>`;
      toast.hidden = false;
      toast.style.display = '';
    } else if (payload.kind === 'downloaded') {
      const v = payload.version || state.updateState.version;
      title.textContent = 'Обновление загружено';
      msg.textContent = `Версия ${v || ''} готова к установке. Перезапустить и установить?`;
      actions.innerHTML = `<button id="update-later" class="btn btn-ghost">Позже</button><button id="update-install" class="btn btn-primary">Установить</button>`;
      toast.hidden = false;
      toast.style.display = '';
    } else if (payload.kind === 'error') {
      title.textContent = 'Не удалось проверить обновления';
      msg.textContent = payload.message || 'Либо нет новой версии, либо сеть недоступна.';
      actions.innerHTML = `<button id="update-later" class="btn btn-ghost">Закрыть</button>`;
      toast.hidden = false;
      toast.style.display = '';
    } else if (payload.kind === 'checking' && payload.manual) {
      title.textContent = 'Проверка обновлений…';
      msg.textContent = 'Ищем новую версию программы…';
      actions.innerHTML = '';
      toast.hidden = false;
      toast.style.display = '';
    } else if (payload.kind === 'not-available' && payload.manual) {
      const build = window._build || {};
      title.textContent = 'У вас последняя версия';
      msg.textContent = `Текущая версия: v${build.version || ''}`;
      actions.innerHTML = `<button id="update-later" class="btn btn-ghost">Закрыть</button>`;
      toast.hidden = false;
      toast.style.display = '';
      clearTimeout(state.toastTimer);
      state.toastTimer = setTimeout(() => hideUpdateToast(), 5000);
    } else if (payload.kind === 'not-available' || payload.kind === 'checking') {
      // silent checks should not disrupt an active update flow
      const active = state.updateState.kind === 'downloading' || state.updateState.kind === 'downloaded';
      if (!active) {
        toast.hidden = true;
        toast.style.display = 'none';
      }
      return;
    }

    const later = $('update-later');
    if (later) later.addEventListener('click', () => {
      hideUpdateToast();
    });
    const downloadBtn = $('update-download');
    if (downloadBtn) downloadBtn.addEventListener('click', async () => {
      downloadBtn.disabled = true;
      downloadBtn.textContent = 'Загружаем…';
      if (window.api && typeof window.api.updateDownload === 'function') {
        await window.api.updateDownload();
      }
    });
    const installBtn = $('update-install');
    if (installBtn) installBtn.addEventListener('click', async () => {
      installBtn.disabled = true;
      installBtn.textContent = 'Устанавливаем…';
      if (window.api && typeof window.api.updateInstall === 'function') {
        await window.api.updateInstall();
      }
    });
  }

  function hideUpdateToast() {
    const toast = $('update-toast');
    if (toast) toast.hidden = true;
    state.updateState = { kind: null, version: null, percent: null };
    clearTimeout(state.toastTimer);
  }

  function bindUpdateEvents() {
    if (window.api && typeof window.api.onUpdateEvent === 'function') {
      window.api.onUpdateEvent((payload) => {
        if (!payload) return;
        updateModalHtml(payload);
      });
    }
  }

  // ---------- init ----------
  async function init() {
    bindEvents();
    bindExternalLinks();
    if (window.api && typeof window.api.onProgress === 'function') {
      window.api.onProgress((payload) => handleProgress(payload));
    }
    bindUpdateEvents();
    await refreshAppInfo();
    setIdleStatus();
  }

  function renderScanInfo() {
    const box = $('scan-info');
    if (!box) return;
    const info = state.scanInfo;
    if (!info || !info.total) { box.innerHTML = ''; return; }
    const parts = [];
    if (info.reused) parts.push(`<span class="scan-chip">${info.reused} из кэша</span>`);
    if (info.newCount) parts.push(`<span class="scan-chip new">${info.newCount} новых</span>`);
    if (info.changedCount) parts.push(`<span class="scan-chip changed">${info.changedCount} изменено</span>`);
    if (info.removedCount) parts.push(`<span class="scan-chip removed">${info.removedCount} удалено</span>`);
    box.innerHTML = parts.length
      ? parts.join('')
      : `<span class="scan-chip">${info.total} файлов · без изменений</span>`;
  }

  async function refreshAppInfo() {
    try {
      const info = await window.api.getAppInfo();
      window._build = info || {};
      const badge = $('build-badge');
      if (info && info.buildNumber && info.buildNumber > 0) {
        badge.textContent = `Сборка №${info.buildNumber} · v${info.version}`;
      } else {
        badge.textContent = `Дев. сборка · v${info ? info.version : ''}`;
      }
      const banner = $('dev-banner');
      if (banner) banner.hidden = !(info && info.licenseState === 'disabled');
      const about = $('about-build');
      if (about) {
        about.textContent = info
          ? (info.buildNumber > 0 ? `Сборка №${info.buildNumber} · v${info.version}` : `Дев. версия v${info.version}`)
          : '';
      }
      const checkBtn = $('btn-check-updates');
      if (checkBtn && info) {
        const packaged = info.packaged === true || info.buildNumber > 0;
        checkBtn.disabled = !packaged;
        checkBtn.title = packaged ? 'Проверка наличия новой версии программы' : 'Проверка обновлений доступна в собранной версии';
      }
    } catch (e) {
      const badge = $('build-badge');
      if (badge) badge.textContent = '';
    }
  }

  function bindExternalLinks() {
    document.addEventListener('click', (e) => {
      const anchor = e.target.closest('a[href]');
      if (!anchor) return;
      const url = anchor.getAttribute('href');
      if (!url) return;
      if (/^(https:|tel:|mailto:)/i.test(url)) {
        e.preventDefault();
        window.api.openExternal(url);
      }
    });
  }

  function bindEvents() {
    $('btn-pick').addEventListener('click', pickFolder);
    $('btn-pick-hero').addEventListener('click', pickFolder);
    $('btn-open-folder').addEventListener('click', async () => {
      if (state.folderPath) await window.api.openFolder(state.folderPath);
    });
    $('btn-registry').addEventListener('click', () => toggleRegistry());
    $('btn-export-pdf').addEventListener('click', exportJournalPdf);
    $('btn-registry-export').addEventListener('click', exportRegistryPdf);
    const checkBtn = $('btn-check-updates');
    if (checkBtn) {
      checkBtn.addEventListener('click', async () => {
        if (checkBtn.disabled) return;
        checkBtn.disabled = true;
        checkBtn.textContent = 'Проверка…';
        try {
          if (window.api && typeof window.api.updateCheck === 'function') {
            await window.api.updateCheck();
          }
        } catch (e) { /* ignore */ }
        setTimeout(() => {
          checkBtn.disabled = false;
          checkBtn.textContent = 'Проверить обновления';
        }, 6000);
      });
    }
    $('registry-close').addEventListener('click', () => toggleRegistry(false));
    $('preview-close').addEventListener('click', () => closePreview());
    $('preview-backdrop').addEventListener('click', (e) => { if (e.target === $('preview-backdrop')) closePreview(); });
    $('registry-backdrop').addEventListener('click', (e) => { if (e.target === $('registry-backdrop')) toggleRegistry(false); });
    $('registry-head').addEventListener('click', (e) => {
      const btn = e.target.closest('.registry-sort-btn');
      if (btn) sortRegistryBy(btn.dataset.col);
    });
    $('registry-rows').addEventListener('click', (e) => {
      const tr = e.target.closest('tr[data-path]');
      if (!tr) return;
      const cell = e.target.closest('[data-cell="role"]');
      if (cell) {
        const doc = state.documents.find(d => d.path === tr.dataset.path);
        if (doc) openPreview(doc, cell.dataset.role);
        return;
      }
      openDocModal(tr.dataset.path);
    });
    $('btn-clear-cache').addEventListener('click', async () => {
      if (!state.folderPath) return;
      await window.api.clearCache(state.folderPath);
      await loadFolder(state.folderPath);
    });
    $('docs-search').addEventListener('input', (e) => { state.search = e.target.value; renderDocsList(); renderRegistryTable(); });
    $('docs-list').addEventListener('click', onDocListClick);
    $('primary-select').addEventListener('change', onPrimaryChange);

    $('points-list').addEventListener('change', onPointChange);
    $('btn-run').addEventListener('click', () => runAnalysis(true));
    $('btn-clear').addEventListener('click', clearSelection);
    $('btn-select-all') && $('btn-select-all').addEventListener('click', selectAll);

    $('chk-compare').addEventListener('change', onCompareToggle);
    $('j-sources').addEventListener('change', (e) => { state.journal.sources = e.target.checked; renderJournal(); });
    $('j-addenda').addEventListener('change', (e) => { state.journal.addenda = e.target.checked; renderJournal(); });
    $('j-compare').addEventListener('change', (e) => { state.journal.compare = e.target.checked; renderJournal(); });
    $('btn-print').addEventListener('click', () => window.print());

    $('btn-compare').addEventListener('click', () => runCompare());
    $('compare-a').addEventListener('change', () => { state.compare.aPath = $('compare-a').value; runCompare(); });
    $('compare-b').addEventListener('change', () => { state.compare.bPath = $('compare-b').value; runCompare(); });

    $('modal-close').addEventListener('click', closeModal);
    $('modal-backdrop').addEventListener('click', (e) => { if (e.target === $('modal-backdrop')) closeModal(); });
    $('modal-open-in-os').addEventListener('click', async () => {
      if (state.openedPath) await window.api.openDocument(state.openedPath);
    });
    document.addEventListener('keydown', (e) => {
      if (e.key !== 'Escape') return;
      if (state.previewOpen) closePreview();
      else if (state.registryOpen) toggleRegistry(false);
      else closeModal();
    });

    $('journal-view').addEventListener('click', onJournalClick);
  }

  // ---------- folder ----------
  async function pickFolder() {
    try {
      const folder = await window.api.pickFolder();
      if (folder) await loadFolder(folder);
    } catch (e) {
      console.error(e);
    }
  }

  async function loadFolder(folderPath) {
    closePreview();
    hideUpdateToast();
    state.folderPath = folderPath;
    state.analysis = null;
    state.compare = { enabled: state.compare.enabled, aPath: null, bPath: null, result: null };
    setStatus({ stage: 'working', text: 'Сканирование папки…', indeterminate: true, percent: null, detail: '' });

    const result = await window.api.scanFolder(folderPath);
    if (!result) return;
    state.search = '';
    $('docs-search').value = '';
    state.documents = result.documents || [];
    state.scanInfo = result.scanInfo || null;
    state.documents.forEach((d, i) => { d._index = i; });

    $('folder-path').textContent = folderPath;
    $('folder-path').classList.add('has-path');
    $('btn-open-folder').disabled = false;
    $('btn-clear-cache').disabled = false;
    renderScanInfo();

    if (!state.documents.length) {
      $('welcome').hidden = true;
      $('content').hidden = false;
      $('empty-content').hidden = false;
      $('analysis-card').hidden = true;
      $('registry-card').hidden = true;
      $('journal-section').hidden = true;
      $('compare-section').hidden = true;
      $('primary-card').hidden = true;
      $('docs-count').textContent = '0';
      $('topbar-sub').textContent = 'Папка пуста';
      { const b = $('folder-summary'); if (b) b.hidden = true; }
      { const c = $('completeness-line'); if (c) c.textContent = ''; }
      { const ch = $('changes-section'); if (ch) ch.hidden = true; }
      $('docs-list').innerHTML = '';
      $('btn-open-folder').disabled = true;
      $('btn-clear-cache').disabled = true;
      $('scan-info').innerHTML = '';
      state.registryOpen = false;
      renderRegistryTable();
      setStatus({ stage: 'done', text: 'Готово', percent: 100, detail: 'В папке нет документов' });
      return;
    }
    setStatus({ stage: 'done', text: 'Сканирование завершено', percent: 100, detail: statusFromScanInfo() });

    $('empty-content').hidden = true;
    $('welcome').hidden = true;
    $('content').hidden = false;
    $('primary-card').hidden = false;
    $('analysis-card').hidden = false;
    $('registry-card').hidden = false;
    $('journal-section').hidden = false;

    const first = state.documents[0];
    state.primaryPath = first.path;
    const fields = first.fields || {};
    state.selectedPoints = new Set(POINTS_META.filter(p => fields[p.id]).map(p => p.id));

    renderAll();
    runAnalysis(false);
  }

  function clearSelection() {
    state.selectedPoints = new Set();
    state.analysis = null;
    renderChecklist();
    renderRegistry();
    renderJournal();
    renderRegistryTable();
  }

  function selectAll() {
    state.selectedPoints = new Set(POINTS_META.map(p => p.id));
    renderChecklist();
    renderJournal();
    renderRegistryTable();
  }

  function onPointChange(e) {
    const input = e.target.closest('input[data-point]');
    if (!input) return;
    const id = input.dataset.point;
    if (input.checked) state.selectedPoints.add(id);
    else state.selectedPoints.delete(id);
    const label = input.closest('.point-item');
    if (label) label.classList.toggle('checked', input.checked);
    renderAnalysisButton();
    renderRegistryTable();
    runAnalysis(false);
  }

  function onPrimaryChange(e) {
    state.primaryPath = e.target.value;
    const doc = primaryDoc();
    if (doc) {
      const fields = doc.fields || {};
      state.selectedPoints = new Set(POINTS_META.filter(p => fields[p.id]).map(p => p.id));
      state.analysis = null;
    }
    renderAll(false);
    runAnalysis(false);
  }

  async function runAnalysis(userInitiated) {
    const doc = primaryDoc();
    if (!doc) return;
    if (!state.selectedPoints.size) {
      state.analysis = null;
      renderRegistry();
      renderJournal();
      return;
    }
    $('btn-run').disabled = true;
    $('btn-run').textContent = 'Анализируем…';
    setStatus({ stage: 'working', text: 'Анализ документа…', indeterminate: true, percent: null, detail: '' });
    try {
      const result = await window.api.runAnalysis({
        folderPath: state.folderPath,
        primaryPath: state.primaryPath,
        pointIds: Array.from(state.selectedPoints)
      });
      state.analysis = result;
    } catch (e) {
      console.error(e);
      state.analysis = null;
    } finally {
      $('btn-run').disabled = false;
      $('btn-run').textContent = 'Провести анализ';
    }
    setStatus({ stage: 'done', text: 'Анализ завершен', percent: 100, detail: state.analysis ? `${state.analysis.stats ? state.analysis.stats.selectedPoints : 0} ${plural(state.analysis.stats ? state.analysis.stats.selectedPoints : 0, 'пункт', 'пункта', 'пунктов')} в реестре` : '' });
    renderRegistry();
    renderJournal();
  }

  // ---------- rendering ----------
  function renderAll(reRenderChecklist) {
    if (reRenderChecklist !== false) renderChecklist();
    renderDocsList();
    renderRegistryTable();
    renderPrimarySelect();
    renderPrimaryMeta();
    renderRegistry();
    renderJournal();
    renderCompareControls();
    renderCompare();
    renderTopbar();
    renderDocsCount();
    renderFolderSummary();
    renderCompleteness();
    renderChanges();
  }

  function renderTopbar() {
    const docs = state.documents;
    const addCount = docs.filter(d => d.type === 'допсоглашение').length;
    const contractCount = docs.filter(d => d.type === 'договор').length;
    const total = docs.length;
    $('topbar-sub').textContent = `${total} ${plural(total, 'документ', 'документа', 'документов')} · ${contractCount} ${plural(contractCount, 'договор', 'договора', 'договоров')} · ${addCount} ${plural(addCount, 'допсоглашение', 'допсоглашения', 'допсоглашений')}`;
  }

  function renderPrimarySelect() {
    const sel = $('primary-select');
    sel.innerHTML = state.documents.map(d =>
      `<option value="${esc(d.path)}" ${d.path === state.primaryPath ? 'selected' : ''}>${esc(d.name)}</option>`
    ).join('');
    if (state.primaryPath) sel.value = state.primaryPath;
  }

  function renderPrimaryMeta() {
    const doc = primaryDoc();
    if (!doc) return;
    const meta = doc.fields || {};
    const type = doc.type || 'Документ';
    $('primary-meta').textContent = [
      typeLabel(type),
      meta.counterparty || null,
      meta.number ? '№ ' + meta.number : null,
      meta.date ? 'от ' + meta.date : null
    ].filter(Boolean).join(' · ');
  }

  function renderDocsCount() {
    $('docs-count').textContent = String(state.documents.length);
    const btn = $('btn-registry');
    const badge = $('btn-registry-count');
    if (btn) btn.disabled = !state.documents.length;
    if (badge) badge.textContent = String(state.documents.length);
  }

  function renderDocsList() {
    const box = $('docs-list');
    const q = String(state.search || '').trim().toLowerCase();
    const filtered = state.documents.filter(d => !q || d.name.toLowerCase().includes(q) || d.relPath.toLowerCase().includes(q));
    if (!filtered.length) {
      box.innerHTML = '<div class="muted tiny" style="padding:10px 4px">Документы не найдены</div>';
      return;
    }
    box.innerHTML = filtered.map(d => {
      const status = d._status || 'cached';
      const statusHtml = status === 'new'
        ? '<span class="doc-status new">новый</span>'
        : status === 'changed'
          ? '<span class="doc-status changed">изменён</span>'
          : '';
      return `
      <div class="doc-item ${d.path === state.primaryPath ? 'is-primary' : ''}" data-path="${esc(d.path)}" title="Сделать главным: ${esc(d.name)}">
        <span class="doc-item-main">
          <div class="doc-item-name">${statusHtml}${esc(d.name)}</div>
          <div class="doc-item-meta">${badgeHtml(d.type)} ${esc((d.fields && d.fields.counterparty) || '')}</div>
        </span>
        <span class="doc-item-actions">
          <button class="doc-icon-btn" data-action="view" title="Открыть документ">${ICON_EYE}</button>
        </span>
      </div>
    `;
    }).join('');
  }

  function onDocListClick(e) {
    const btn = e.target.closest('[data-action="view"]');
    const item = e.target.closest('.doc-item');
    if (btn && item) {
      e.stopPropagation();
      openDocModal(item.dataset.path);
      return;
    }
    if (item && item.dataset.path) {
      state.primaryPath = item.dataset.path;
      const doc = primaryDoc();
      const fields = doc.fields || {};
      state.selectedPoints = new Set(POINTS_META.filter(p => fields[p.id]).map(p => p.id));
      state.analysis = null;
      renderAll(false);
      runAnalysis(false);
    }
  }

  function renderChecklist() {
    const doc = primaryDoc();
    const fields = doc ? (doc.fields || {}) : {};
    $('checklist-hint').textContent = doc
      ? `Главный документ: «${doc.name}». Отметьте пункты для анализа — найденные пункты отмечены по умолчанию.`
      : '';
    $('points-list').innerHTML = POINTS_META.map(p => {
      const value = fields[p.id] || null;
      const checked = state.selectedPoints.has(p.id);
      const found = !!value;
      return `
        <label class="point-item ${checked ? 'checked' : ''} ${found ? '' : 'not-found'}" title="${esc(p.title)}">
          <input type="checkbox" data-point="${p.id}" ${checked ? 'checked' : ''}>
          <span class="point-item-body">
            <span class="point-item-title"><span class="point-found-dot ${found ? '' : 'missing'}"></span>${p.title}</span>
            <span class="point-item-value ${found ? '' : 'value-missing'}">${found ? esc(value.length > 140 ? value.slice(0, 139) + '…' : value) : 'Не найдено в документе'}</span>
          </span>
        </label>
      `;
    }).join('');
    renderAnalysisButton();
  }

  function renderAnalysisButton() {
    const has = state.selectedPoints.size > 0;
    const btn = $('btn-run');
    btn.disabled = !has;
    btn.title = has ? '' : 'Выберите хотя бы один пункт анализа';
  }

  function renderRegistry() {
    const box = $('registry-body');
    const analysis = state.analysis;
    if (!analysis || !analysis.analysis) {
      box.innerHTML = '<div class="registry-empty">Пока нет результатов. Выберите пункты и нажмите «Провести анализ».</div>';
      $('registry-info').textContent = '';
      return;
    }
    if (!analysis.analysis.length) {
      box.innerHTML = '<div class="registry-empty">Выберите пункты анализа, чтобы сформировать реестр.</div>';
      $('registry-info').textContent = '';
      return;
    }
    $('registry-info').textContent = `${analysis.stats ? analysis.stats.matchedAddenda : 0} допсоглашений · ${analysis.analysis.length} пунктов`;
    const addendaFound = (analysis.addenda && analysis.addenda.length) || 0;

    box.innerHTML = analysis.analysis.map(row => {
      const final = row.final || { text: '—', changed: false, note: '' };
      const docName = analysis.primaryName;
      const addendaRows = (row.addenda || []).filter(r => true); // all addenda rows
      const addendaHtml = addendaRows.length
        ? addendaRows.map(r => `
            <div class="addenda-entry ${r.value ? '' : 'no-change'}">
              <span class="addenda-name">${esc(r.docName)}</span>
              <span class="addenda-value">${r.value ? esc(r.value) : 'не изменялось'}</span>
              <span class="addenda-reason">${r.reason ? 'по ' + esc(r.reason) : ''}</span>
            </div>`).join('')
        : `<div class="addenda-entry no-change">
             <span class="addenda-name">Допсоглашения</span>
             <span class="addenda-value">не найдено для контрагента «${esc(primaryDoc() ? (primaryDoc().fields.counterparty || '—') : '—')}»</span>
           </div>`;

      return `
        <div class="registry-row ${row.changed ? 'changed' : ''}">
          <div class="registry-point">
            <h3>${esc(row.title)}</h3>
            <span class="found-state ${row.found ? 'found' : 'missing'}">${row.found ? '✓ найдено в документе' : 'не найдено'}</span>
          </div>
          <div class="registry-detail">
            <div class="main-value ${row.main ? '' : 'empty'}">
              <span class="label-inline">Основное значение · ${esc(docName)}</span>
              ${row.main ? esc(row.main) : 'не найдено'}
            </div>
            <div class="addenda-block">
              <span class="addenda-name">По допсоглашениям</span>
              ${addendaHtml}
            </div>
            <div class="registry-final-row">
              <div class="registry-final-line">
                <span class="registry-final-label">Итоговое значение</span>
                <span class="registry-final-value ${final.changed ? 'changed' : ''}">${esc(final.text)}</span>
              </div>
              ${final.note ? `<div class="registry-final-note">${esc(final.note)}</div>` : ''}
            </div>
          </div>
        </div>
      `;
    }).join('');
  }

  function formatMoney(n) {
    if (!Number.isFinite(n)) return '—';
    return Math.round(n).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ' ');
  }

  function folderSummaryData() {
    const docs = state.documents || [];
    let contracts = 0, addenda = 0;
    const status = { active: 0, expiring: 0, expired: 0, none: 0 };
    let totalAmount = 0;
    let amountCount = 0;
    const suppliers = new Set();
    const buyers = new Set();
    for (const d of docs) {
      if (d.type === 'допсоглашение') addenda++;
      else contracts++;
      const st = validityStatusOf(d);
      status[st.id] = (status[st.id] || 0) + 1;
      const fields = d.fields || {};
      const amt = parseAmount(fields.amount);
      if (amt !== null) { totalAmount += amt; amountCount++; }
      if (fields.supplier) suppliers.add(fields.supplier);
      if (fields.buyer) buyers.add(fields.buyer);
    }
    return { total: docs.length, contracts, addenda, status, totalAmount, amountCount, supplierCount: suppliers.size, buyerCount: buyers.size };
  }

  function renderChanges() {
    const box = $('changes-section');
    const log = $('changes-log');
    if (!box || !log) return;
    const entries = [];
    for (const d of state.documents || []) {
      if (!d.changes || !d.changes.length) continue;
      for (const ch of d.changes) entries.push({ docName: d.name, ch });
    }
    if (!entries.length) { box.hidden = true; log.innerHTML = ''; return; }
    box.hidden = false;
    log.innerHTML = entries.map(({ docName, ch }) => {
      const from = ch.from ? `<span class="ch-from">${esc(ch.from)}</span>` : '<span class="muted tiny">—</span>';
      const to = ch.to ? `<span class="ch-to">${esc(ch.to)}</span>` : '<span class="muted tiny">—</span>';
      return `<li class="ch-entry"><span class="ch-doc" title="${esc(docName)}">${esc(docName)}</span><span class="ch-field">${esc(ch.title)}:</span>${from} → ${to}</li>`;
    }).join('');
  }

  function renderFolderSummary() {
    const box = $('folder-summary');
    if (!box) return;
    if (!state.documents || !state.documents.length) { box.hidden = true; return; }
    const data = folderSummaryData();
    const parts = [];
    parts.push(`<span class="folder-stat"><b>${data.total}</b><span class="folder-stat-label">${plural(data.total, 'документ', 'документа', 'документов')}</span></span>`);
    if (data.addenda) parts.push(`<span class="folder-stat"><b>${data.addenda}</b><span class="folder-stat-label">${plural(data.addenda, 'допсоглашение', 'допсоглашения', 'допсоглашений')}</span></span>`);
    if (data.amountCount) parts.push(`<span class="folder-stat"><b>${formatMoney(data.totalAmount)}</b><span class="folder-stat-label">сумма · ${data.amountCount} ${plural(data.amountCount, 'документ', 'документа', 'документов')}</span></span>`);
    if (data.supplierCount) parts.push(`<span class="folder-stat"><b>${data.supplierCount}</b><span class="folder-stat-label">${plural(data.supplierCount, 'поставщик', 'поставщика', 'поставщиков')}</span></span>`);
    if (data.buyerCount) parts.push(`<span class="folder-stat"><b>${data.buyerCount}</b><span class="folder-stat-label">${plural(data.buyerCount, 'покупатель', 'покупателя', 'покупателей')}</span></span>`);
    const chip = (id, label) => data.status[id] ? `<span class="folder-status-chip ${id}">${label} · ${data.status[id]}</span>` : '';
    parts.push(`<span class="folder-sep">|</span>`);
    parts.push(chip('active', 'Активны'));
    parts.push(chip('expiring', 'Истекают'));
    parts.push(chip('expired', 'Истекли'));
    parts.push(chip('none', 'Без срока'));
    box.innerHTML = parts.join(' ');
    box.hidden = false;
  }

  function renderCompleteness() {
    const line = $('completeness-line');
    const doc = primaryDoc();
    if (!line || !doc) { if (line) line.textContent = ''; return; }
    const fields = doc.fields || {};
    const found = POINTS_META.filter(p => fields[p.id]).length;
    const total = POINTS_META.length;
    const pct = total ? Math.round(found / total * 100) : 0;
    line.innerHTML = `Полнота извлечения полей для главного документа: <b>${found}/${total}</b> (${pct}%)`;
  }

  // ---------- PDF export ----------
  function sanitizeFilename(s, fallback) {
    const t = String(s || '').trim().replace(/[\/\\?*:<>|"'\n\r]+/g, '-').replace(/\s+/g, ' ').replace(/^-+|-+$/g, '');
    return t || fallback || 'export';
  }

  async function exportJournalPdf() {
    const journalView = $('journal-view');
    if (!journalView || !state.analysis || !journalView.innerHTML.trim()) {
      notify('Журнал ещё не заполнен — сначала проведите анализ');
      return;
    }
    const btn = $('btn-export-pdf');
    const orig = btn ? btn.textContent : '';
    if (btn) { btn.disabled = true; btn.textContent = 'Экспортируем…'; }
    try {
      const html = journalView.innerHTML;
      const analysis = state.analysis;
      const folder = analysis && analysis.folderPath ? String(analysis.folderPath).split(/[\/]/).pop() : 'Журнал анализа';
      const suggestedName = sanitizeFilename(`Журнал анализа - ${folder}`, 'Журнал анализа') + '.pdf';
      const result = await window.api.exportPdf({ html, title: 'Журнал анализа', suggestedName });
      if (result && result.ok) {
        notify('PDF сохранён: ' + result.path);
      } else if (result && result.error) {
        notify(result.error);
      }
    } catch (e) {
      notify('Экспорт PDF не выполнен: ' + (e && e.message ? e.message : String(e)));
    } finally {
      if (btn) { btn.disabled = false; btn.innerHTML = orig; }
    }
  }

  async function exportRegistryPdf() {
    const rows = registrySortedRows();
    if (!rows.length) {
      notify('Нет документов для экспорта');
      return;
    }
    const btn = $('btn-registry-export');
    const orig = btn ? btn.textContent : '';
    if (btn) { btn.disabled = true; btn.textContent = 'Экспортируем…'; }
    try {
      const cols = registryCols();
      const counts = registryValidityCounts();
      const gen = new Date().toLocaleString('ru-RU');
      const headerCols = cols.filter(c => c !== 'name' && c !== 'type');
      const rowsHtml = rows.map(d => {
        const st = validityStatusOf(d);
        const stMeta = VALIDITY_STATUS[st.id] || VALIDITY_STATUS.none;
        const cells = cols.map(c => {
          if (c === 'name') return `<td class="clamp"><b>${esc(d.name)}</b>${d.type ? ` <span class="muted tiny">· ${esc(d.type)}</span>` : ''}</td>`;
          if (c === 'type') return `<td>${esc(d.type || '')}</td>`;
          if (c === 'validity_status') {
            return `<td class="exp-status ${esc(stMeta.cls)}">${esc(stMeta.label)}${st.end ? `<br><span class="muted tiny">${esc(st.end)}</span>` : ''}</td>`;
          }
          const v = REGISTRY_COLS[c] ? REGISTRY_COLS[c].get(d) : '';
          return `<td class="clamp">${v ? esc(v) : '<span class="muted">—</span>'}</td>`;
        }).join('');
        return `<tr>${cells}</tr>`;
      }).join('');
      const html = `
        <h1 class="export-registry-title">Реестр документов</h1>
        <p class="export-registry-sub"><b>${esc(state.folderPath || '—')}</b><br>${rows.length} ${plural(rows.length, 'документ', 'документа', 'документов')} · Активных: ${counts.active} · Истекают: ${counts.expiring} · Истекли: ${counts.expired} · Без срока: ${counts.none}</p>
        <table class="export-registry-table">
          <thead><tr><th>Документ</th>${headerCols.map(c => `<th>${esc(REGISTRY_COLS[c].title)}</th>`).join('')}</tr></thead>
          <tbody>${rowsHtml}</tbody>
        </table>
        <p class="export-foot">Сформирован: ${esc(gen)}</p>`;
      const folder = state.folderPath ? String(state.folderPath).split(/[\/]/).pop() : 'Реестр';
      const suggestedName = sanitizeFilename(`Реестр - ${folder}`, 'Реестр') + '.pdf';
      const result = await window.api.exportPdf({ html, title: 'Реестр документов', suggestedName });
      if (result && result.ok) {
        notify('PDF сохранён: ' + result.path);
      } else if (result && result.error) {
        notify(result.error);
      }
    } catch (e) {
      notify('Экспорт PDF не выполнен: ' + (e && e.message ? e.message : String(e)));
    } finally {
      if (btn) { btn.disabled = false; btn.innerHTML = orig; }
    }
  }

  // ---------- journal ----------
  function journalHtml(analysis, compareResult) {
    const primary = primaryDoc();
    const docs = analysis.documentsMeta || [];
    const build = window._build || {};
    const generated = analysis.generatedAt ? new Date(analysis.generatedAt).toLocaleString('ru-RU') : '—';
    const addendaMap = new Map((analysis.addenda || []).map(a => [a.name, a.reason]));
    const primaryFieldData = primary ? (primary.fields || {}) : {};

    const docsRows = docs.map((d, i) => `
      <tr>
        <td>${i + 1}</td>
        <td class="journal-doc-name">${esc(d.name)} ${d.isPrimary ? '<span class="journal-final"> (основное)</span>' : ''}</td>
        <td>${badgeHtml(d.type)}</td>
        <td>${d.supplier ? esc(d.supplier) : '<span class="journal-muted">—</span>'}</td>
        <td>${d.buyer ? esc(d.buyer) : '<span class="journal-muted">—</span>'}</td>
        <td>${fmtBytes(d.size)}</td>
        <td>${d.matchedAddendum ? '<span class="journal-final">ДС найдено</span>' : '<span class="journal-muted">—</span>'}</td>
      </tr>
    `).join('');

    const registryRows = analysis.analysis.map(row => {
      const src = `${analysis.primaryName}`;
      const addendaCell = (row.addenda || []).map(r => `
        <div class="journal-value" style="margin-bottom:5px">
          <span class="journal-addenda-badge">${esc(r.docName)}</span>
          <span>${r.value ? esc(r.value) : 'не изменялось'}</span>
        </div>
      `).join('') || '<span class="journal-muted">Допсоглашений не найдено</span>';
      const finalDisplay = `
        <div class="journal-final-note">${row.final.note ? esc(row.final.note) : ''}</div>
        <div class="journal-final ${row.final.changed ? 'changed' : ''}">${esc(row.final.text)}</div>
      `;
      const addendaTaken = state.journal.addenda;
      const srcTaken = state.journal.sources;
      return `
        <tr class="journal-row-source" data-path="${esc(analysis.primaryPath || '')}">
          <td class="journal-value"><b>${esc(row.title)}</b>${srcTaken ? `<div class="journal-source">Источник: ${esc(src)}</div>` : ''}</td>
          <td class="journal-value">${row.main ? esc(row.main) : '<span class="journal-muted">не найдено</span>'}</td>
          ${addendaTaken ? `<td class="journal-value journal-addenda-cell">${addendaCell}</td>` : ''}
          <td class="journal-value">${finalDisplay}</td>
        </tr>
      `;
    }).join('');

    const registryEmpty = !analysis.analysis || !analysis.analysis.length
      ? '<tr><td colspan="4" class="journal-muted" style="padding:12px">Нет выбранных пунктов — таблица анализа пуста.</td></tr>'
      : null;
    const registryBody = registryEmpty || registryRows;

    const addendaSection = (analysis.addenda || []).length
      ? `
        <section class="journal-section">
          <h3>Дополнительные соглашения</h3>
          <ul class="journal-addenda-list">
            ${(analysis.addenda || []).map(a => `
              <li class="journal-row-source" data-path="${esc(a.path || '')}">
                <div class="j-name">${esc(a.name)}</div>
                <div class="j-meta">сопоставлен по: ${esc(a.reason || 'нд')}</div>
              </li>
            `).join('')}
          </ul>
        </section>
      `
      : '';

    const compareSection = journalCompareHtml(compareResult);

    return `
      <div class="journal-inner">
        <header class="journal-head">
          <img src="../assets/icon.png" alt="" class="journal-logo">
          <div>
            <h1 class="journal-title">Журнал анализа документов</h1>
            <p class="journal-subtitle">Папка: ${esc(analysis.folderPath || '—')}</p>
            <div class="journal-meta">
              <div><span class="k">Дата анализа:</span><span class="v">${esc(generated)}</span></div>
              <div><span class="k">Главный документ:</span><span class="v">${esc(analysis.primaryName || '—')}</span></div>
              <div><span class="k">Всего документов:</span><span class="v">${analysis.stats ? analysis.stats.total : 0}</span></div>
              <div><span class="k">Договоров / ДС:</span><span class="v">${analysis.stats ? analysis.stats.contracts : 0} / ${analysis.stats ? analysis.stats.matchedAddenda : 0}</span></div>
              <div><span class="k">Поставщик:</span><span class="v">${esc(primaryFieldData.supplier || primaryFieldData.counterparty || '—')}</span></div>
              <div><span class="k">Покупатель:</span><span class="v">${esc(primaryFieldData.buyer || '—')}</span></div>
              <div><span class="k">Сборка:</span><span class="v">${build.buildNumber > 0 ? '№' + build.buildNumber : 'dev'} · v${build.version || ''}</span></div>
            </div>
          </div>
        </header>

        <section class="journal-section">
          <h3>Документы</h3>
          <table class="journal-table">
            <thead>
              <tr><th>#</th><th>Наименование</th><th>Тип</th><th>Поставщик</th><th>Покупатель</th><th>Размер</th><th>Статус</th></tr>
            </thead>
            <tbody>${docsRows}</tbody>
          </table>
        </section>

        <section class="journal-section">
          <h3>Реестр анализа</h3>
          <table class="journal-table ${state.journal.addenda ? '' : 'journal-no-addenda'}">
            <thead>
              <tr>${state.journal.addenda ? '<th>Пункт</th><th>Основное значение</th><th>По допсоглашениям</th>' : '<th>Пункт</th><th>Основное значение</th>'}<th>Итоговое значение</th></tr>
            </thead>
            <tbody>${registryBody}</tbody>
          </table>
        </section>

        ${addendaSection}
        ${compareSection}

        <footer class="journal-foot">
          <div class="journal-sign">
            <div>Подготовил(а): ______________________</div>
            <div class="line"></div>
            <div>Дата: ____________________</div>
          </div>
          <div class="journal-sign">
            <div>Проверил(а): ______________________</div>
            <div class="line"></div>
            <div>Дата: ____________________</div>
          </div>
        </footer>
      </div>
    `;
  }

  function journalCompareHtml(result) {
    if (!state.journal.compare || !state.compare.enabled || !result) return '';
    const fields = result.fields || [];
    const changed = fields.filter(f => f.changed);
    const rows = changed.map(f => `
      <tr>
        <td><b>${esc(f.title)}</b></td>
        <td>${f.a ? esc(f.a) : '<span class="journal-muted">не найдено</span>'}</td>
        <td>${f.b ? esc(f.b) : '<span class="journal-muted">не найдено</span>'}</td>
      </tr>
    `).join('');
    return `
      <section class="journal-section">
        <h3>Сравнение документов</h3>
        <p class="journal-muted">A: <b>${esc(result.aName)}</b> · B: <b>${esc(result.bName)}</b><br>
          Расхождений в полях: ${changed.length} · Строк различия: +${result.diff.counts.add} / −${result.diff.counts.del}</p>
        ${changed.length ? `
        <table class="journal-table">
          <thead><tr><th>Пункт</th><th>A</th><th>B</th></tr></thead>
          <tbody>${rows}</tbody>
        </table>
        ` : '<p class="journal-muted">Документы совпадают по всем пунктам.</p>'}
      </section>
    `;
  }

  function renderJournal() {
    const view = $('journal-view');
    if (!state.analysis) {
      view.innerHTML = '<div class="journal-empty">Журнал будет сформирован после анализа.</div>';
      return;
    }
    $('j-sources').checked = state.journal.sources;
    $('j-addenda').checked = state.journal.addenda;
    $('j-compare').checked = state.journal.compare;
    view.innerHTML = journalHtml(state.analysis, state.compare.result);
    view.classList.toggle('no-addenda', !state.journal.addenda);
  }

  function onJournalClick(e) {
    const el = e.target.closest('.journal-row-source');
    if (!el) return;
    const path = el.dataset.path;
    if (path) openDocModal(path);
  }

  // ---------- compare ----------
  function renderCompareControls() {
    const selA = $('compare-a');
    const selB = $('compare-b');
    const docs = state.documents;
    const options = docs.map(d => `<option value="${esc(d.path)}">${esc(d.name)}</option>`).join('');
    selA.innerHTML = options;
    selB.innerHTML = options;
    if (docs.length >= 2) {
      state.compare.aPath = state.compare.aPath || state.primaryPath || docs[0].path;
      state.compare.bPath = state.compare.bPath || (docs.find(d => d.path !== state.compare.aPath) || docs[1]).path;
      selA.value = state.compare.aPath;
      selB.value = state.compare.bPath;
    } else if (docs.length === 1) {
      state.compare.aPath = docs[0].path;
      state.compare.bPath = docs[0].path;
      selA.value = docs[0].path;
      selB.value = docs[0].path;
    }
  }

  async function runCompare() {
    if (!state.documents.length) return;
    const a = state.compare.aPath || state.primaryPath;
    const b = state.compare.bPath;
    if (!a || !b || a === b) return;
    if ($('compare-a').value) { state.compare.aPath = $('compare-a').value; }
    if ($('compare-b').value) { state.compare.bPath = $('compare-b').value; }
    $('btn-compare').disabled = true;
    $('btn-compare').textContent = 'Сравниваем…';
    setStatus({ stage: 'working', text: 'Сравнение документов…', indeterminate: true, percent: null, detail: '' });
    try {
      state.compare.result = await window.api.compareDocs({ aPath: state.compare.aPath, bPath: state.compare.bPath });
    } catch (e) {
      console.error(e);
      state.compare.result = null;
    } finally {
      $('btn-compare').disabled = false;
      $('btn-compare').textContent = 'Сравнить';
    }
    if (state.compare.result) {
      const diff = state.compare.result;
      setStatus({ stage: 'done', text: 'Сравнение завершено', percent: 100, detail: `+${diff.diff.counts.add} / −${diff.diff.counts.del} строк · ${diff.changedFields} ${plural(diff.changedFields, 'пункт', 'пункта', 'пунктов')} различаются` });
    }
    renderCompare();
    renderJournal();
  }

  function renderCompare() {
    const box = $('compare-body');
    const r = state.compare.result;
    const section = $('compare-section');
    if (!state.compare.enabled) {
      section.hidden = true;
      return;
    }
    section.hidden = false;
    if (!r) {
      box.innerHTML = '<div class="compare-empty">Выберите два документа и нажмите «Сравнить».</div>';
      return;
    }
    const changed = r.fields.filter(f => f.changed);
    const same = r.fields.filter(f => !f.changed);
    const flatLines = [];
    for (const seg of r.diff.ops) {
      for (const ln of seg.lines) flatLines.push({ type: seg.type, text: ln });
    }
    const maxLines = 400;
    const linesToShow = flatLines.slice(0, maxLines);
    const hidden = flatLines.length - linesToShow.length;

    box.innerHTML = `
      <div class="diff-summary">
        <span class="diff-chip ${r.diff.counts.add ? 'add' : 'eq'}">+${r.diff.counts.add} строк добавлено</span>
        <span class="diff-chip ${r.diff.counts.del ? 'del' : 'eq'}">−${r.diff.counts.del} строк удалено</span>
        <span class="diff-chip eq">${r.diff.counts.eq} неизменных</span>
        <span class="diff-chip eq">${changed.length} / ${r.totalFields} пунктов различаются</span>
      </div>
      <div class="diff-fields">
        ${r.fields.map(f => `
          <div class="diff-field">
            <div class="diff-field-head">
              <h4>${esc(f.title)}</h4>
              <span class="diff-tag ${f.changed ? 'changed' : 'same'}">${f.changed ? 'Изменено' : 'Идентично'}</span>
            </div>
            <div class="diff-field-vals">
              <div class="diff-field-val ${f.changed ? 'changed' : ''} ${f.a ? '' : 'missing'}">
                <span class="tag">A · ${esc(r.aName)}</span>${f.a ? esc(f.a) : 'не найдено'}
              </div>
              <div class="diff-field-val ${f.changed ? 'changed' : ''} ${f.b ? '' : 'missing'}">
                <span class="tag">B · ${esc(r.bName)}</span>${f.b ? esc(f.b) : 'не найдено'}
              </div>
            </div>
          </div>
        `).join('')}
      </div>
      <div class="diff-lines">
        ${linesToShow.map((l, i) => `<div class="diff-line-item ${l.type}"><span class="diff-line-no">${i + 1}</span><span class="diff-line-code">${esc(l.text)}</span></div>`).join('')}
        ${hidden > 0 ? `<div class="compare-note">Показаны первые ${maxLines} строк. Осталось: ${hidden} строк.</div>` : ''}
      </div>
    `;
  }

  function onCompareToggle() {
    state.compare.enabled = $('chk-compare').checked;
    const section = $('compare-section');
    section.hidden = !state.compare.enabled;
    if (state.compare.enabled) {
      renderCompareControls();
      runCompare();
    }
    renderJournal();
  }

  // ---------- modal ----------
  async function openDocModal(path) {
    if (state.previewOpen) closePreview();
    const backdrop = $('modal-backdrop');
    state.openedPath = path;
    backdrop.hidden = false;
    $('modal-title').textContent = 'Загрузка…';
    $('modal-sub').textContent = '';
    $('modal-body').innerHTML = '<div class="muted tiny">Загружаем текст…</div>';
    try {
      const r = await window.api.readDocument(path);
      if (!r) {
        $('modal-title').textContent = 'Ошибка';
        $('modal-body').innerHTML = '<div class="modal-error">Не удалось прочитать документ.</div>';
        return;
      }
      $('modal-title').textContent = r.name || path;
      const t = r.type;
      $('modal-sub').textContent = `${typeLabel(t)} · ${r.relPath || ''}`;
      const bad = r.error;
      const body = r.text && r.text.trim() ? r.text : null;
      $('modal-body').innerHTML = (bad ? `<div class="modal-error">${esc(bad)}</div>` : '') +
        (body
          ? `<pre class="modal-text">${esc(body)}</pre>`
          : (bad ? '' : '<pre class="modal-text empty">Текст документа пуст.</pre>'));
    } catch (e) {
      $('modal-title').textContent = 'Ошибка';
      $('modal-body').innerHTML = `<div class="modal-error">${esc(e.message || e)}</div>`;
    }
  }

  function closeModal() {
    $('modal-backdrop').hidden = true;
    state.openedPath = null;
  }

  // ---------- kickoff ----------
  init();
})();
