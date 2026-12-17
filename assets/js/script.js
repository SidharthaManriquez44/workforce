let analysis = null, requestId = 0;
let bankAnalysis = null, bankRequestId = 0, currentView = 'overview';
const page = window.location;
const staticPreview = page.protocol === 'file:' || (
    ['localhost', '127.0.0.1', '[::1]'].includes(page.hostname)
    && page.pathname.endsWith('/index.html')
    && (page.port === '63342' || new URLSearchParams(page.search).has('_ijt'))
);
const $ = id => document.getElementById(id), esc = s => String(s ?? 'N/D').replace(/[&<>"']/g, c => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;'
}[c]));
const labels = {
    activa: 'Activa verificada',
    cerrada: 'Cerrada',
    no_verificable: 'No verificable',
    completa: 'Completa',
    parcial: 'Parcial',
    bloqueada: 'Bloqueada',
    pendiente: 'Pendiente'
};
const titles = {
    overview: 'Mercado laboral tecnológico',
    records: 'Registro y evidencia de vacantes',
    banks: 'Vacantes tecnológicas en bancos de México',
    weekly: 'Cortes semanales de seguimiento',
    history: 'Historial de observaciones propias',
    simulator: 'Simulador de publicaciones',
    method: 'Metodología y calidad del dato'
};

function navigate(view) {
    currentView = view;
    document.querySelectorAll('.view').forEach(x => x.classList.toggle('active', x.id === view));
    document.querySelectorAll('.nav').forEach(x => x.classList.toggle('active', x.dataset.view === view));
    $('pagetitle').textContent = titles[view];
    $('filters').hidden = !['overview', 'records', 'weekly', 'history', 'simulator'].includes(view);
    $('export').textContent = view === 'banks' ? '↓ Exportar requisiciones' : '↓ Exportar anuncios';
    if (view === 'banks' && !staticPreview) refreshBanks();
}

document.querySelectorAll('.nav').forEach(b => b.onclick = () => navigate(b.dataset.view));

function filters() {
    return Object.fromEntries(['platform', 'family', 'market', 'seniority', 'modality', 'from', 'to'].map(k => [k, $(k).value]));
}

async function get(path) {
    const r = await fetch(path);
    if (!r.headers.get('content-type')?.startsWith('application/json')) {
        throw Error('La API de Workforce no respondió con datos (HTTP ' + r.status + ').');
    }
    const data = await r.json();
    if (!r.ok) throw Error(data.error || 'No se pudo leer el panel.');
    return data;
}

function table(rows) {
    return '<article class="card tablecard"><div class="tablehead sectionhead"><div><h2 class="smalltitle">Registro de observaciones</h2><p class="caption">' + rows.length + ' anuncios · última evidencia disponible para el rango</p></div><span class="tag gray">Trazable</span></div><div class="tablewrap"><table><thead><tr><th>Empresa / puesto</th><th>Plataforma</th><th>Ubicación / modalidad</th><th>Seniority</th><th>Publicación original</th><th>Estado</th><th>Evidencia</th></tr></thead><tbody>' + (rows.length ? rows.map(r => '<tr><td><b>' + esc(r.title) + '</b><small>' + esc(r.company) + '</small></td><td>' + esc(r.platform) + '</td><td>' + esc(r.location) + '<small>' + esc(r.modality) + ' · ' + esc(r.market) + '</small></td><td>' + esc(r.seniority) + '</td><td>' + esc(r.first_published || r.publication_raw) + '<small>' + esc(r.publication_precision) + '</small></td><td><span class="tag ' + (r.status === 'activa' ? '' : 'amber') + '">' + esc(labels[r.status]) + '</span></td><td><button class="rowbutton evidence" data-key="' + esc(r.platform + ':' + r.platform_id) + '">Ver evidencia ↗</button></td></tr>').join('') : '<tr><td colspan="7" class="empty">Sin registros para estos filtros. Esto no demuestra ausencia de vacantes.</td></tr>') + '</tbody></table></div></article>';
}

function renderTables() {
    if (!analysis) return;
    const query = $('search').value.toLowerCase();
    const status = $('status').value;
    const channel = $('recruitmentChannel').value;
    const rows = analysis.rows.filter(record => (!status || record.status === status)
        && (!channel || (channel === 'publisher'
            ? record.recruitment?.publisher_type === 'consultoria' || record.recruitment?.channel === 'consultoria'
            : (record.recruitment?.channel ?? 'sin_verificar') === channel))
        && [record.company, record.title, ...record.technologies].join(' ').toLowerCase().includes(query));
    $('fulltable').innerHTML = table(rows);
    $('previewtable').innerHTML = table(analysis.rows.slice(0, 5));
    document.querySelectorAll('.evidence').forEach(b => b.onclick = () => showDetail(b.dataset.key));
}

function showDetail(key) {
    const r = analysis.rows.find(r => r.platform + ':' + r.platform_id === key);
    const fields = {
        'Empresa anunciante': r.company,
        'Anunciante consultoría': r.recruitment?.publisher_type === 'consultoria'
            || r.recruitment?.channel === 'consultoria' ? 'Documentado' : 'Sin verificar',
        'Canal de contratación': r.recruitment?.channel === 'consultoria' ? 'Consultoría'
            : r.recruitment?.channel === 'directa' ? 'Directa' : 'Sin verificar',
        'Banco documentado': r.recruitment?.bank_employer
            ? analysis.bank_summary?.coverage.find(c => c.employer === r.recruitment.bank_employer)?.name : null,
        'ID corporativo documentado': r.recruitment?.bank_requisition_id,
        'Evidencia del canal': r.recruitment?.evidence,
        Puesto: r.title,
        Plataforma: r.platform,
        'ID del anuncio': r.platform_id,
        'Primera observación': r.first_observed,
        'Última observación': r.observed_at,
        'Publicación original': r.first_published,
        'Fecha como aparece': r.publication_raw,
        'Precisión de fecha': r.publication_precision,
        'Evidencia de publicación': r.publication_evidence,
        'Evidencia de republicación': r.repost_evidence,
        Seniority: r.seniority,
        'Base del seniority': r.seniority_basis,
        Ubicación: r.location,
        Mercado: r.market,
        Modalidad: r.modality,
        Tecnologías: r.technologies.join(', ') || 'No informadas',
        Estado: labels[r.status],
        'Motivo de vigencia pendiente': r.verification_reason,
        'Intento directo': r.verification_attempted == null ? null : r.verification_attempted ? 'Sí' : 'No',
        Evento: r.event,
        Evidencia: r.evidence,
        'Caché de fuente': r.source_cached_at,
        'Grupo de oportunidad': r.canonical_id || 'Pendiente de deduplicación entre plataformas',
        'Justificación de grupo': r.dedup_evidence
    };
    const links = [
        ['Fuente original', r.url, 'Abrir anuncio'],
        ['Fuente de evidencia', r.evidence_url, 'Consultar fuente'],
        ['Fuente del canal', r.recruitment?.evidence_url, 'Consultar evidencia de contratación'],
        ['Postulación', r.application_url, 'Ver enlace de postulación']
    ];
    $('detailbody').innerHTML = Object.entries(fields).map(([name, value]) =>
        `<dt>${esc(name)}</dt><dd>${esc(value)}</dd>`
    ).join('') + links.filter(([, url]) => url).map(([name, url, label]) =>
        `<dt>${esc(name)}</dt><dd><a target="_blank" rel="noopener noreferrer"
         href="${esc(url)}">${esc(label)} ↗</a></dd>`
    ).join('');
    $('detail').showModal();
}

$('closeDetail').onclick = () => $('detail').close();

const fmt = (value, digits = 0) => value == null ? 'N/D' : value.toLocaleString('es-MX', {
    maximumFractionDigits: digits, minimumFractionDigits: digits
});
const shortDay = value => value.slice(8) + '/' + value.slice(5, 7) + '/' + value.slice(2, 4);
const cutDate = new Intl.DateTimeFormat('es-MX', {dateStyle: 'medium', timeZone: 'UTC'});
const dateText = value => cutDate.format(new Date(value + 'T00:00:00Z'));
const observedWithCoverage = (count, complete) => count || (complete ? 0 : null);

function chart(id, items, title, digits = 0, maximum = null) {
    const top = maximum ?? Math.max(1, ...items.map(item => item[1] ?? 0));
    const height = 14 + items.length * 30;
    $(id).innerHTML = items.length ? `<svg viewBox="0 0 460 ${height}" role="img" aria-label="${esc(title)}">
        ${items.map(([label, value, missing = 'N/D'], i) => {
            const y = 7 + i * 30;
            const shown = value == null ? missing : fmt(value, digits);
            const width = value == null ? 0 : 220 * value / top;
            return `<g><title>${esc(label)} · ${shown}</title>
                <text x="4" y="${y + 15}" fill="#53635f" font-size="12">${esc(label)}</text>
                <rect x="169" y="${y}" width="220" height="19" rx="3" fill="#eaf0ef"/>
                <rect x="169" y="${y}" width="${width}" height="19" rx="3" fill="#0b9eb8"/>
                <text x="401" y="${y + 15}" fill="#173d36" font-size="12">${shown}</text></g>`;
        }).join('')}</svg>` : '<div class="empty">Sin datos en el periodo.</div>';
}

function periodLabel(week) {
    return shortDay(week.start) + ' – ' + shortDay(week.end);
}

function searchReconciliation(coverage) {
    const results = coverage.search_results;
    if (!Array.isArray(results) || !results.length) return '';
    return `<details class="search-results"><summary>Ver ${fmt(results.length)} resultados conciliados</summary>
        <ol>${results.map(r => `<li><b>${esc(r.title)}</b><br>
            ${esc(r.company)} · ${esc(r.publication_raw)} · ID ${esc(r.platform_id)}<br>
            ${r.in_scope ? 'En el estudio' : 'Fuera del estudio'} · ${esc(r.scope_reason)}</li>`).join('')}
        </ol></details>`;
}

function renderCategoryInventories(inventories) {
    const container = $('categoryInventories');
    container.hidden = !inventories.length;
    $('inventoryDetails').innerHTML = inventories.map(c => {
        const inventory = c.category_inventory;
        const results = inventory.results;
        return `<div class="sectionhead"><div><h2>Inventario general de TI · ${esc(c.platform)}</h2>
            <p>${esc(inventory.name)} · ${esc(inventory.date_window)}</p></div></div>
            <p><strong>${fmt(c.reported_count)}</strong> resultados reportados · ${fmt(results.length)} IDs conciliados ·
            ${fmt(c.pages_reviewed.length)} páginas revisadas.</p>
            <p class="caption">El recuento registra resultados visibles de la categoría. La primera publicación y la vigencia se verifican por ficha.</p>
            <details class="search-results"><summary>Ver ${fmt(results.length)} fichas de TI</summary>
                <ol>${results.map(r => `<li>${esc(r.platform_id)} · ${esc(r.publication_raw)} · página ${esc(r.page)}
                    ${/^https?:\/\//i.test(r.url) ? `<a href="${esc(r.url)}" target="_blank" rel="noopener">Abrir en ${esc(c.platform)}</a>` : ''}</li>`).join('')}
                </ol></details>`;
    }).join('');
}

function sourceChart(id, rows, emptyMessage = 'Sin fuentes para el periodo.', digits = 0, scale = null) {
    const maximum = scale ?? Math.max(1, ...rows.map(row => row.count ?? 0));
    $(id).innerHTML = rows.length ? `<ul>${rows.map(({name, count, retrospective = 0}) => {
        const observed = ((count ?? 0) - retrospective) / maximum * 100;
        const archive = retrospective / maximum * 100;
        const title = retrospective ? ` · ${fmt(retrospective)} con evidencia retrospectiva` : '';
        return `<li title="${esc(name)} · ${fmt(count, digits)}${title}">
            <span>${esc(name)}</span><span class="source-track" aria-hidden="true">
                <span class="source-fill" style="width:${observed}%"></span>
                <span class="source-fill retrospective" style="width:${archive}%"></span>
            </span><strong>${fmt(count, digits)}</strong></li>`;
    }).join('')}</ul>` : `<div class="empty">${esc(emptyMessage)}</div>`;
}

function auditRow(source, name, detail) {
    const tag = source.status === 'completa' ? '' : source.status === 'pendiente' ? 'gray' : 'amber';
    return `<div class="covrow"><b>${esc(name)}</b><span class="tag ${tag}">${esc(labels[source.status])}</span>
        <div class="reason">${esc(source.reason)}<br>${source.date ? dateText(source.date) : 'Sin captura'}${detail}</div></div>`;
}

function renderSourceCharts(data) {
    const banks = data.bank_summary;
    const bankSources = [...(banks?.coverage ?? [])].sort((a, b) =>
        b.observed - a.observed || Number(Boolean(b.date)) - Number(Boolean(a.date)));
    sourceChart('platformchart', data.coverage.map(c => ({
        name: c.platform,
        count: observedWithCoverage(data.distribution.platform[c.platform], c.status === 'completa')
    })));
    sourceChart('bankchart', bankSources.map(c => ({
        name: c.name,
        count: observedWithCoverage(c.observed, c.status === 'completa'),
        retrospective: c.retrospective
    })));
    $('bankLegend').hidden = !banks?.observed;
    const lastBankCapture = banks?.latest_capture_date ?? banks?.latest_date;
    $('bankChartNote').textContent = lastBankCapture
        ? `${fmt(banks.observed)} requisiciones únicas · ${fmt(bankSources.filter(c => c.date).length)} bancos con corte · último ${dateText(lastBankCapture)}`
        : 'Sin cortes bancarios en el periodo.';
    $('coverage').innerHTML = data.coverage.map(c => auditRow(c, c.platform, searchReconciliation(c))).join('');
    $('bankOverviewCoverage').innerHTML = bankSources.map(c => auditRow(c, c.name,
        `<br>Activas verificadas en el corte · ${fmt(c.verified_open)}<br>${bankLink(c.source_urls[0], 'Consultar fuente oficial')}`
    )).join('') || '<p class="caption">Sin información de portales bancarios.</p>';
}

function renderObservationHistory(data) {
    const showBanks = $('historySource').value === 'banks';
    const bankDays = new Map((data.bank_summary?.daily ?? []).map(day => [day.date, day.observed]));
    $('historySeriesNote').textContent = showBanks
        ? 'IDs ATS por fecha de captura, incluidas revalidaciones y evidencia retrospectiva'
        : 'Anuncios de bolsas de trabajo por fecha de captura, con sus revalidaciones';
    const scrollTop = $('serieschart').scrollTop;
    sourceChart('serieschart', data.series.slice().reverse().map(day => ({
        name: shortDay(day.date),
        count: showBanks ? bankDays.get(day.date) : day.observed
    })), 'Sin datos en el periodo.');
    $('serieschart').scrollTop = scrollTop;
}

function renderEvidenceNotes({metrics, series}) {
    const last = series.find(day => day.date === metrics.last_day);
    const previous = series.filter(day => day.active > 0).pop();
    let active = 'Sin captura en el periodo';
    if (last) {
        active = shortDay(last.date) + ' · ';
        if (metrics.active != null) {
            active += 'Subconjunto verificado';
        } else if (last.observed) {
            active += fmt(last.observed) + ' sin vigencia verificada';
        } else {
            active += 'Sin registros elegibles para verificar';
        }
    }
    if (metrics.active == null && previous) {
        active += ' · Última verificación con activas el ' + shortDay(previous.date) + ' (' + fmt(previous.active) + ')';
    }
    $('activeNote').textContent = active;
    let publication = metrics.new == null
        ? 'Sin publicaciones nuevas confirmadas para México en el periodo'
        : 'Fecha original documentada en el periodo';
    if (last?.first_seen != null) {
        publication += ' · ' + fmt(last.first_seen) + ' IDs vistos por primera vez el ' + shortDay(last.date);
    }
    $('newNote').textContent = publication;
}

function render(data) {
    const m = data.metrics;
    $('mobserved').textContent = fmt(observedWithCoverage(m.observed, m.coverage_complete === m.coverage_total));
    $('mactive').textContent = fmt(m.active);
    $('mnew').textContent = fmt(m.new);
    renderEvidenceNotes(data);
    $('mcoverage').textContent = m.coverage_complete + ' / ' + m.coverage_total;
    renderSourceCharts(data);
    $('dedupnote').textContent = m.dedup_pending + ' anuncios sin vínculo entre plataformas · '
        + m.reposts + ' republicaciones confirmadas · ' + m.pending_market + ' de elegibilidad pendiente.';
    renderCategoryInventories(data.category_inventories ?? []);
    $('weeklyrows').innerHTML = data.weekly.map(w => `<tr>
        <td>${esc(w.start)} — ${esc(w.end)}</td><td>${fmt(w.captures)}</td>
        <td>${w.valid_days} / ${w.elapsed_days}</td><td>${fmt(w.new)}</td>
        <td>${fmt(w.daily_mean, 2)}</td><td>${w.coverage_pct == null ? 'N/D' : fmt(w.coverage_pct, 1) + ' %'}</td>
        <td><span class="tag ${w.daily_mean === null ? 'amber' : ''}">${w.elapsed_days === 0
            ? 'Pendiente' : w.daily_mean === null ? 'Cobertura o fechas insuficientes' : 'Periodo observado'}</span></td></tr>`).join('');
    chart('familychart', Object.entries(data.distribution.family), 'Anuncios por especialidad');
    renderObservationHistory(data);
    const weeks = data.weekly.slice().reverse();
    sourceChart('weeklycoverage', weeks.map(w => ({name: periodLabel(w), count: w.coverage_pct})), 'Sin cortes.', 1, 100);
    sourceChart('weeklymean', weeks.map(w => ({name: periodLabel(w), count: w.daily_mean})), 'Sin cortes.', 2);
    renderTables();
}

function bankLink(address, text) {
    return /^https?:\/\//i.test(address)
        ? `<a href="${esc(address)}" target="_blank" rel="noopener">${esc(text)}</a>` : '';
}

function renderBankRows() {
    if (!bankAnalysis) return;
    const names = Object.fromEntries(bankAnalysis.coverage.map(c => [c.employer, c.name]));
    const query = $('bankSearch').value.trim().toLowerCase();
    const rows = bankAnalysis.rows.filter(r => `${r.title} ${r.requisition_id}`.toLowerCase().includes(query));
    $('bankRows').innerHTML = rows.map(r => `<tr>
        <td><b>${esc(r.title)}</b><small>${esc(names[r.employer])} · ${esc(r.seniority)}</small></td>
        <td>${esc(r.requisition_id)}</td><td>${esc(r.family)}<small>${esc(r.location)}</small></td>
        <td>Primera observación ${esc(r.first_seen)}<small>Última observación ${esc(r.observed_date)}<br>
        Publicación ${esc(r.first_published)}<br>Límite de postulación ${esc(r.application_deadline)}
        ${r.header_deadline ? `<br>Límite en encabezado ${esc(r.header_deadline)}` : ''}</small></td>
        <td><span class="tag ${r.status === 'activa' ? '' : 'amber'}">${esc(labels[r.status])}</span>
        <details class="search-results"><summary>${r.evidence_type === 'retrospectiva'
            ? 'Evidencia retrospectiva' : 'Evidencia del corte'}</summary>
            <p>${esc(r.evidence)}</p>${bankLink(r.url, 'Ver ficha oficial')}
        </details></td></tr>`).join('') || '<tr><td colspan="5" class="empty">Sin requisiciones registradas para estos filtros.</td></tr>';
}

async function refreshBanks() {
    const current = ++bankRequestId;
    const status = $('bankStatus');
    status.classList.remove('error');
    status.textContent = 'Consultando portales bancarios registrados…';
    try {
        const params = new URLSearchParams({employer: $('bankEmployer').value,
            from: $('bankFrom').value, to: $('bankTo').value});
        const data = await get('/api/banks?' + params);
        if (current !== bankRequestId) return;
        bankAnalysis = data;
        const lastBankCapture = data.latest_capture_date ?? data.latest_date;
        status.textContent = lastBankCapture
            ? `${fmt(data.observed)} IDs ATS únicos en el periodo · ${fmt(data.retrospective)} retrospectivos · último corte ${lastBankCapture}`
            : 'Sin cortes bancarios en el rango seleccionado.';
        $('bankCoverage').innerHTML = data.coverage.map(c => `<tr>
            <td><b>${esc(c.name)}</b></td><td>${esc(c.date)}</td>
            <td><span class="tag ${c.status === 'completa' ? '' : 'amber'}">${esc(labels[c.status])}</span>
                <small>${esc(c.reason)} · ${bankLink(c.source_urls[0], 'Portal oficial')}</small></td>
            <td>${fmt(observedWithCoverage(c.observed, c.status === 'completa'))}</td><td>${fmt(c.verified_open)}</td></tr>`).join('');
        const channels = data.recruitment;
        $('bankRecruitmentNote').textContent = channels
            ? `${fmt(channels.consultancies_without_bank)} oportunidades vía consultoría sin banco identificado en las bolsas de trabajo del periodo.`
            : '';
        $('bankRecruitment').innerHTML = (channels?.banks ?? []).map(bank => `<tr>
            <td><b>${esc(bank.name)}</b></td><td>${fmt(bank.portal)}</td>
            <td>${fmt(bank.consultancies)}</td><td>${fmt(bank.both)}</td></tr>`).join('')
            || '<tr><td colspan="4" class="empty">Sin evidencia de canales para este rango.</td></tr>';
        renderBankRows();
    } catch (error) {
        if (current !== bankRequestId) return;
        bankAnalysis = null;
        $('bankCoverage').innerHTML = '';
        $('bankRows').innerHTML = '';
        $('bankRecruitment').innerHTML = '';
        $('bankRecruitmentNote').textContent = '';
        status.textContent = error.message;
        status.classList.add('error');
    }
}

function renderHistory(data) {
    const days = data.series.slice().reverse();
    for (const [id, field] of Object.entries({
        firsthistory: 'first_seen', unverifiedhistory: 'unverified',
        activehistory: 'active', newhistory: 'documented_new'
    })) {
        sourceChart(id, days.map(day => ({name: shortDay(day.date), count: day[field]})), 'Sin capturas.');
    }
    $('reviews').className = data.reviews.length ? '' : 'empty';
    $('reviews').innerHTML = data.reviews.length ? data.reviews.map(r =>
        `<div class="review"><b>${esc(r.period_start)} — ${esc(r.period_end)}</b>
         <p>${esc(r.summary)}</p>${r.banks?.cuts ? `<p>Portales bancarios · ${fmt(r.banks.observed)} IDs observados · ${fmt(r.banks.retrospective)} retrospectivos.</p>` : ''}
         <button class="btn weekly-download" data-id="${esc(r.id)}">Descargar corte</button></div>`
    ).join('') : 'Sin informes semanales todavía.';
    document.querySelectorAll('.weekly-download').forEach(button => {
        button.onclick = () => download(data.reviews.find(r => r.id === button.dataset.id),
            button.dataset.id + '.json');
    });
    const selected = $('meanSource').value;
    const means = data.weekly.filter(w => w.daily_mean != null);
    $('meanSource').innerHTML = '<option value="">Seleccione un corte</option>'
        + means.map(w => `<option value="${w.end}">${periodLabel(w)} · ${fmt(w.daily_mean, 2)} por día</option>`).join('');
    if (means.some(w => w.end === selected)) $('meanSource').value = selected;
    $('useMean').disabled = !$('meanSource').value;
    if (!means.length) {
        $('simSourceNote').textContent = 'Aún no hay un promedio observado con cobertura válida.';
    } else if (!$('current').value) {
        $('simSourceNote').textContent = '';
    }
}

async function refresh() {
    updateCalendar();
    const current = ++requestId;
    try {
        $('refresh').disabled = true;
        const query = new URLSearchParams(filters());
        const data = await get('/api/dashboard?' + query);
        if (current !== requestId) return;
        analysis = data;
        render(data);
        renderHistory(data);
        if (currentView === 'banks') await refreshBanks();
        const lastBankCapture = data.bank_summary?.latest_capture_date ?? data.bank_summary?.latest_date;
        const latest = [data.metrics.last_day, lastBankCapture].filter(Boolean).sort().pop();
        $('lastupdate').textContent = latest
            ? 'Última captura del periodo · ' + dateText(latest)
            : 'Sin capturas en el periodo';
        $('loading').textContent = 'Consultado a las ' + new Date().toLocaleTimeString('es-MX', {
            timeZone: 'America/Mexico_City'
        }) + ' · Ciudad de México';
        $('loading').classList.remove('error');
    } catch (error) {
        if (current !== requestId) return;
        if (!analysis) $('lastupdate').textContent = 'Sin conexión con la API';
        $('loading').textContent = 'No se pudo actualizar. ' + error.message;
        $('loading').classList.add('error');
    } finally {
        if (current === requestId) $('refresh').disabled = false;
    }
}

function download(data, name, type = 'application/json') {
    const blob = new Blob([typeof data === 'string' ? data : JSON.stringify(data, null, 2)], {type});
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = name;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

$('export').onclick = () => {
    if (currentView === 'banks') {
        if (bankAnalysis) download(bankAnalysis, 'corte-vacantes-bancarias.json');
        return;
    }
    if (!analysis) return;
    const rows = analysis.rows;
    if (!rows.length) return download([], 'vacantes-filtradas.json');
    const fields = Object.keys(rows[0]);
    const cell = x => {
        const value = Array.isArray(x) ? x.join(' | ') : x && typeof x === 'object' ? JSON.stringify(x) : x ?? '';
        return '"' + String(value).replace(/^([=+@-])/, '\t$1').replaceAll('"', '""') + '"';
    };
    download('\ufeff' + [fields.map(cell).join(','), ...rows.map(r => fields.map(k => cell(r[k])).join(','))].join('\r\n'), 'vacantes-filtradas.csv', 'text/csv;charset=utf-8')
};
$('rawexport').onclick = async () => {
    try {
        download(await get('/api/state'), 'historial-vacantes.json');
    } catch (error) {
        $('loading').textContent = error.message;
    }
};

async function upload(input, endpoint, status, button) {
    const files = Array.from($(input).files);
    if (!files.length) {
        $(status).textContent = 'Seleccione un archivo JSON.';
        return;
    }
    button.disabled = true;
    $(status).textContent = 'Validando archivos…';
    const results = [];
    let saved = false;
    for (const file of files) {
        try {
            const payload = JSON.parse(await file.text());
            const response = await fetch(endpoint, {
                method: 'POST',
                headers: {'content-type': 'application/json'},
                body: JSON.stringify(payload)
            });
            const data = await response.json();
            if (!response.ok) throw Error(data.error || 'El contrato requiere un objeto JSON válido.');
            const count = data.persisted_records ?? payload.records?.length;
            const evidence = count == null ? '' : ` · ${payload.date} · ${fmt(count)} registros`;
            results.push(`${file.name} · ${data.idempotent ? 'Ya estaba guardado' : 'Guardado'}${evidence}`);
            saved = true;
        } catch (error) {
            results.push(`${file.name} · ${error.message}`);
        }
    }
    $(status).replaceChildren(...results.map(result => {
        const row = document.createElement('div');
        row.textContent = result;
        return row;
    }));
    if (saved) await refresh();
    button.disabled = false;
}

$('importRun').onclick = event => upload('runfile', '/api/runs', 'importstatus', event.currentTarget);
$('importBank').onclick = event => upload('bankFile', '/api/banks', 'bankImportStatus', event.currentTarget);
$('historySource').onchange = () => { if (analysis) renderObservationHistory(analysis); };
$('openBankPanel').onclick = () => {
    $('bankFrom').value = $('from').value;
    $('bankTo').value = $('to').value;
    $('bankEmployer').value = '';
    $('bankSearch').value = '';
    navigate('banks');
    $('pagetitle').focus();
};
['bankEmployer', 'bankFrom', 'bankTo'].forEach(id => $(id).onchange = () => {
    if (!staticPreview) refreshBanks();
});
$('bankSearch').oninput = renderBankRows;
$('refresh').onclick = refresh;
['platform', 'family', 'market', 'seniority', 'modality', 'from', 'to'].forEach(id => $(id).onchange = refresh);
$('search').oninput = renderTables;
$('status').onchange = renderTables;
$('recruitmentChannel').onchange = renderTables;

const mexicoDate = new Intl.DateTimeFormat('sv-SE', {
    timeZone: 'America/Mexico_City', year: 'numeric', month: '2-digit', day: '2-digit'
});
const horizon = $('simEnd').max;
function updateCalendar() {
    const localToday = mexicoDate.format(new Date());
    const today = localToday > horizon ? horizon : localToday;
    for (const id of ['from', 'to', 'bankFrom', 'bankTo']) {
        const field = $(id);
        if ((id === 'to' || id === 'bankTo') && field.value === field.max) field.value = today;
        field.max = today;
    }
    return today;
}
const today = updateCalendar();
$('to').value = $('bankTo').value = $('simStart').value = today;
const dayMs = 86400000;
const monthEnd = new Date(Date.parse(today) + 29 * dayMs).toISOString().slice(0, 10);
$('simEnd').value = monthEnd > horizon ? horizon : monthEnd;
$('until2030').onclick = () => {
    $('simEnd').value = horizon;
    sim();
};

function sim() {
    const start = $('simStart').value, end = $('simEnd').value;
    const d = (Date.parse(end) - Date.parse(start)) / dayMs + 1;
    const inRange = start >= $('simStart').min && end <= horizon && d > 0;
    const a = Number($('previous').value), b = Number($('current').value);
    const valid = inRange && $('previous').value !== '' && $('current').value !== ''
        && Number.isFinite(a) && Number.isFinite(b) && a >= 0 && b >= 0;
    $('dayslabel').textContent = inRange ? fmt(d) + (d === 1 ? ' día' : ' días')
        : 'Revise las fechas del escenario';
    $('variation').textContent = valid && a > 0 ? ((b / a - 1) * 100).toLocaleString('es-MX', {
        minimumFractionDigits: 1,
        maximumFractionDigits: 1
    }) + ' %' : 'N/D';
    $('simprevious').textContent = valid ? (a * d).toLocaleString('es-MX') : 'N/D';
    $('simcurrent').textContent = valid ? (b * d).toLocaleString('es-MX') : 'N/D';
    $('simirr').textContent = valid && a > 0 ? (b / a).toFixed(2) : 'N/D';
    if (!inRange) return $('dayslabel').textContent;
    if (!valid) return 'Indique los dos promedios diarios para generar un escenario.';
    return 'Escenario hipotético del ' + start + ' al ' + end + '. Tasa anterior ' + a + '/día, actual ' + b + '/día, ' + d + ' días. Variación ' + $('variation').textContent + '. Publicaciones proyectadas ' + $('simprevious').textContent + ' frente a ' + $('simcurrent').textContent + '. No representa una medición histórica.';
}

['previous', 'current', 'simStart', 'simEnd'].forEach(id => $(id).oninput = sim);
$('copy').onclick = async () => {
    try {
        await navigator.clipboard.writeText(sim());
        $('copy').textContent = '✓ Resultados copiados';
        setTimeout(() => $('copy').textContent = '▢ Copiar resultados', 2200)
    } catch {
        $('copy').textContent = 'No fue posible copiar; puede seleccionar los valores.'
    }
};
sim();
$('meanSource').onchange = () => $('useMean').disabled = !$('meanSource').value;
$('useMean').onclick = () => {
    const week = analysis?.weekly.find(w => w.end === $('meanSource').value);
    if (!week || week.daily_mean == null) return;
    $('current').value = week.daily_mean;
    $('simSourceNote').textContent = 'Promedio observado del ' + periodLabel(week)
        + ' · ' + week.valid_days + ' días válidos.';
    sim();
};

async function loadProtocol() {
    try {
        const protocol = await get('/api/protocol');
        $('platform').append(...protocol.platforms.map(name => new Option(name, name)));
        $('bankEmployer').append(...Object.entries(protocol.bank_panel?.employers ?? {}).map(
            ([id, bank]) => new Option(bank.name, id)
        ));
        $('queries').innerHTML = Object.entries(protocol.families).map(([k, v]) =>
            '<p><b>' + esc(k) + ':</b> ' + v.map(esc).join(' · ') + '</p>').join('');
        $('rules').innerHTML = protocol.rules.map(r => '<li>' + esc(r) + '</li>').join('');
    } catch (error) {
        $('queries').textContent = error.message;
    }
}

if (staticPreview) {
    const link = document.createElement('a');
    link.href = 'http://127.0.0.1:8000/';
    link.textContent = 'abra el panel de Workforce';
    $('lastupdate').textContent = 'Vista previa estática';
    $('loading').replaceChildren(
        'La vista previa no tiene acceso a PostgreSQL. Inicie Docker Compose y ',
        link,
        ' en el puerto configurado en WORKFORCE_PORT (8000 por defecto).'
    );
    ['refresh', 'export', 'importRun', 'importBank', 'rawexport'].forEach(id => {
        $(id).disabled = true;
    });
} else {
    refresh();
    loadProtocol();
    setInterval(() => {
        if (!document.hidden && !$('refresh').disabled) refresh();
    }, 60000);
}
