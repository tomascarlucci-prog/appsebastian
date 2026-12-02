const STORAGE_KEY = 'gestor_tarjetas_data_v3';

const ESTADO_INICIAL = {
  cuentas: [
    { id: 'provincia', nombre: 'Banco Provincia', tipo: 'credito', limite: 500000 },
    { id: 'hipotecario', nombre: 'Banco Hipotecario', tipo: 'credito', limite: 500000 },
    { id: 'frances', nombre: 'BBVA Francés', tipo: 'credito', limite: 500000 },
    { id: 'mercadopago', nombre: 'Mercado Pago', tipo: 'billetera', saldo: 0 },
    { id: 'efectivo', nombre: 'Efectivo', tipo: 'billetera', saldo: 0 }
  ],
  movimientos: [],
  ultimoBackup: null
};

const NOMBRES_MESES = [
  'Enero', 'Febrero', 'Marzo', 'Abril', 'Mayo', 'Junio',
  'Julio', 'Agosto', 'Septiembre', 'Octubre', 'Noviembre', 'Diciembre'
];

function clonarInicial() {
  return JSON.parse(JSON.stringify(ESTADO_INICIAL));
}

function generarId() {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `${Date.now()}-${Math.random().toString(36).slice(2, 9)}`;
}

// Fecha local YYYY-MM-DD (sin desfase horario UTC)
function obtenerFechaISOLocal(fechaObj = new Date()) {
  const anio = fechaObj.getFullYear();
  const mes = String(fechaObj.getMonth() + 1).padStart(2, '0');
  const dia = String(fechaObj.getDate()).padStart(2, '0');
  return `${anio}-${mes}-${dia}`;
}

function desplazarFechaISO(isoStr, dias) {
  const partes = (isoStr || obtenerFechaISOLocal()).split('-').map(Number);
  const fecha = new Date(partes[0], partes[1] - 1, partes[2]);
  fecha.setDate(fecha.getDate() + dias);
  return obtenerFechaISOLocal(fecha);
}

function sumarMesesISO(isoStr, mesesASumar) {
  const partes = (isoStr || obtenerFechaISOLocal()).split('-').map(Number);
  const anioBase = partes[0];
  const mesBase = partes[1] - 1;
  const fecha = new Date(anioBase, mesBase + mesesASumar, 1);
  const anio = fecha.getFullYear();
  const mes = String(fecha.getMonth() + 1).padStart(2, '0');
  return `${anio}-${mes}`;
}

function formatearFechaLegible(isoStr) {
  const partes = String(isoStr || '').split('-');
  if (partes.length !== 3) return isoStr;
  const legible = `${partes[2]}/${partes[1]}/${partes[0]}`;
  return isoStr === obtenerFechaISOLocal() ? `${legible} (Hoy)` : legible;
}

function formatearMesLegible(mesISO) {
  const partes = String(mesISO || '').split('-');
  if (partes.length !== 2) return mesISO;
  const mesIdx = parseInt(partes[1], 10) - 1;
  const nombre = NOMBRES_MESES[mesIdx] || partes[1];
  const mesActualISO = obtenerFechaISOLocal().slice(0, 7);
  return mesISO === mesActualISO ? `${nombre} ${partes[0]} (Actual)` : `${nombre} ${partes[0]}`;
}

// Devuelve fecha y hora exacta en formato uniforme (DD/MM/AAAA HH:MM hs)
function obtenerFechaHoraActual() {
  const ahora = new Date();
  const dia = String(ahora.getDate()).padStart(2, '0');
  const mes = String(ahora.getMonth() + 1).padStart(2, '0');
  const anio = ahora.getFullYear();
  const horas = String(ahora.getHours()).padStart(2, '0');
  const minutos = String(ahora.getMinutes()).padStart(2, '0');
  return `${dia}/${mes}/${anio} ${horas}:${minutos} hs`;
}

// Extrae YYYY-MM-DD tanto de registros nuevos como de los cargados anteriormente
function extraerFechaISO(mov) {
  if (mov && typeof mov.fechaISO === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(mov.fechaISO)) {
    return mov.fechaISO;
  }
  if (mov && typeof mov.fecha === 'string') {
    const match = mov.fecha.match(/^(\d{2})\/(\d{2})\/(\d{4})/);
    if (match) {
      return `${match[3]}-${match[2]}-${match[1]}`;
    }
  }
  return '';
}

function extraerHora(mov) {
  if (mov && typeof mov.fecha === 'string') {
    const match = mov.fecha.match(/(\d{2}:\d{2}\s*hs)/);
    if (match) return match[1];
  }
  return '';
}

// Parsea montos argentinos ("15000,50", "15.000,50", "15000.50")
function parseMonto(valorRaw) {
  if (typeof valorRaw === 'number') return Number.isFinite(valorRaw) ? Math.round(valorRaw * 100) / 100 : NaN;
  const limpio = String(valorRaw || '').trim().replace(/\s+/g, '');
  if (!limpio) return NaN;

  let normalizado = limpio;
  if (limpio.includes('.') && limpio.includes(',')) {
    normalizado = limpio.replace(/\./g, '').replace(',', '.');
  } else if (limpio.includes(',')) {
    normalizado = limpio.replace(',', '.');
  }

  const num = Number(normalizado);
  return Number.isFinite(num) ? Math.round(num * 100) / 100 : NaN;
}

function validarYSanearEstado(raw) {
  if (!raw || typeof raw !== 'object' || !Array.isArray(raw.cuentas)) {
    return null;
  }

  const cuentasSaneadas = raw.cuentas
    .filter((c) => c && typeof c.id === 'string' && typeof c.nombre === 'string' && (c.tipo === 'credito' || c.tipo === 'billetera'))
    .map((c) => {
      if (c.tipo === 'credito') {
        const lim = Number(c.limite);
        return { id: c.id, nombre: c.nombre.slice(0, 40), tipo: 'credito', limite: Number.isFinite(lim) && lim >= 0 ? lim : 0 };
      }
      const sal = Number(c.saldo);
      return { id: c.id, nombre: c.nombre.slice(0, 40), tipo: 'billetera', saldo: Number.isFinite(sal) && sal >= 0 ? sal : 0 };
    });

  if (cuentasSaneadas.length === 0) return null;

  const idsValidos = new Set(cuentasSaneadas.map((c) => c.id));
  const movsSaneados = Array.isArray(raw.movimientos)
    ? raw.movimientos
        .filter((m) => m && idsValidos.has(m.cuentaId) && (m.tipo === 'gasto' || m.tipo === 'ingreso') && Number.isFinite(Number(m.monto)) && Number(m.monto) > 0)
        .map((m) => {
          const totales = Math.max(1, parseInt(m.cuotasTotales, 10) || 1);
          const pagas = Math.min(totales, Math.max(0, parseInt(m.cuotasPagas, 10) || 0));
          const montoSaneado = Math.round(Number(m.monto) * 100) / 100;
          const descRaw = Number(m.descontado);
          const fechaTexto = typeof m.fecha === 'string' ? m.fecha : obtenerFechaHoraActual();
          return {
            id: typeof m.id === 'string' ? m.id : generarId(),
            cuentaId: m.cuentaId,
            tipo: m.tipo,
            descripcion: String(m.descripcion || 'Movimiento').slice(0, 80),
            monto: montoSaneado,
            descontado: Number.isFinite(descRaw) && descRaw >= 0 ? Math.round(descRaw * 100) / 100 : montoSaneado,
            cuotasTotales: totales,
            cuotasPagas: pagas,
            archivado: Boolean(m.archivado),
            fecha: fechaTexto,
            fechaISO: extraerFechaISO({ fechaISO: m.fechaISO, fecha: fechaTexto }) || obtenerFechaISOLocal()
          };
        })
    : [];

  return {
    cuentas: cuentasSaneadas,
    movimientos: movsSaneados,
    ultimoBackup: typeof raw.ultimoBackup === 'string' ? raw.ultimoBackup : null
  };
}

function cargarEstado() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return clonarInicial();
    return validarYSanearEstado(JSON.parse(raw)) || clonarInicial();
  } catch {
    return clonarInicial();
  }
}

let estado = cargarEstado();

function guardarEstado() {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(estado));
  } catch (err) {
    alert('No se pudo guardar en la memoria del teléfono. Verificá que no estés en Navegación Privada.');
    console.error(err);
  }
  renderizar();
}

function escaparHTML(str) {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#039;');
}

function formatoPesos(valor) {
  return new Intl.NumberFormat('es-AR', {
    style: 'currency',
    currency: 'ARS',
    maximumFractionDigits: 0
  }).format(Math.round(valor));
}

function calcularConsumidoTarjeta(cuentaId) {
  const total = estado.movimientos
    .filter((m) => m.cuentaId === cuentaId && m.tipo === 'gasto')
    .reduce((acc, m) => {
      const cuotasRestantes = Math.max(0, m.cuotasTotales - m.cuotasPagas);
      const saldoPendiente = (m.monto * cuotasRestantes) / m.cuotasTotales;
      return acc + saldoPendiente;
    }, 0);
  return Math.round(total * 100) / 100;
}

function calcularCuotaMensualTarjeta(cuentaId) {
  const totalMes = estado.movimientos
    .filter((m) => m.cuentaId === cuentaId && m.tipo === 'gasto' && m.cuotasPagas < m.cuotasTotales)
    .reduce((acc, m) => acc + m.monto / m.cuotasTotales, 0);
  return Math.round(totalMes * 100) / 100;
}

function calcularGastadoBilletera(cuentaId) {
  const total = estado.movimientos
    .filter((m) => m.cuentaId === cuentaId && m.tipo === 'gasto' && !m.archivado)
    .reduce((acc, m) => acc + m.monto, 0);
  return Math.round(total * 100) / 100;
}

function renderizarGastosDiarios() {
  const inputFecha = document.getElementById('filtroFechaDiaria');
  const etiquetaFecha = document.getElementById('etiquetaFechaDiaria');
  const totalEl = document.getElementById('totalGastoDiario');
  const listaDiaria = document.getElementById('listaGastosDiarios');

  if (!inputFecha.value) {
    inputFecha.value = obtenerFechaISOLocal();
  }
  const fechaElegida = inputFecha.value;

  const gastosDelDia = estado.movimientos.filter(
    (m) => m.tipo === 'gasto' && extraerFechaISO(m) === fechaElegida
  );

  const totalDia = gastosDelDia.reduce((acc, m) => acc + m.monto, 0);

  etiquetaFecha.textContent = `Total ${formatearFechaLegible(fechaElegida)}`;
  totalEl.textContent = formatoPesos(totalDia);
  listaDiaria.innerHTML = '';

  if (gastosDelDia.length === 0) {
    listaDiaria.innerHTML = '<p class="hint">No hay gastos registrados en esta fecha.</p>';
    return;
  }

  gastosDelDia.forEach((m) => {
    const cuenta = estado.cuentas.find((c) => c.id === m.cuentaId);
    const esCredito = cuenta && cuenta.tipo === 'credito';
    const hora = extraerHora(m);

    const partesDetalle = [cuenta ? cuenta.nombre : ''];
    if (esCredito && m.cuotasTotales > 1) {
      partesDetalle.push(`${m.cuotasTotales} cuotas de ${formatoPesos(m.monto / m.cuotasTotales)}`);
    }
    if (hora) {
      partesDetalle.push(hora);
    }

    const item = document.createElement('div');
    item.className = 'mov-item';
    item.innerHTML = `
      <div class="mov-info">
        <strong>${escaparHTML(m.descripcion)}</strong>
        <small>${escaparHTML(partesDetalle.filter(Boolean).join(' · '))}</small>
      </div>
      <span class="diario-monto">${formatoPesos(m.monto)}</span>
    `;
    listaDiaria.appendChild(item);
  });
}

function renderizarResumenMensual() {
  const lista = document.getElementById('listaResumenMensual');
  const filtroMesSelect = document.getElementById('filtroMesResumen');
  if (!lista || !filtroMesSelect) return;

  const mesSeleccionadoPrevio = filtroMesSelect.value || 'todos';
  lista.innerHTML = '';

  if (estado.movimientos.length === 0) {
    filtroMesSelect.innerHTML = '<option value="todos">Todos los meses</option>';
    lista.innerHTML = '<p class="hint">Todavía no hay movimientos para armar resúmenes mensuales.</p>';
    return;
  }

  // Mapa mesClave ("YYYY-MM") -> { gastos: Map, ingresos: Map }
  const mesesMap = new Map();

  function asegurarMes(mesClave) {
    if (!mesesMap.has(mesClave)) {
      mesesMap.set(mesClave, {
        gastos: new Map(),
        ingresos: new Map()
      });
    }
    return mesesMap.get(mesClave);
  }

  estado.movimientos.forEach((m) => {
    const cuenta = estado.cuentas.find((c) => c.id === m.cuentaId);
    if (!cuenta) return;

    const fechaBase = extraerFechaISO(m) || obtenerFechaISOLocal();

    if (cuenta.tipo === 'credito' && m.tipo === 'gasto') {
      const valorCuota = m.monto / m.cuotasTotales;
      for (let i = 0; i < m.cuotasTotales; i++) {
        const mesCuota = sumarMesesISO(fechaBase, i);
        const datosMes = asegurarMes(mesCuota);
        const previo = datosMes.gastos.get(cuenta.id) || 0;
        datosMes.gastos.set(cuenta.id, previo + valorCuota);
      }
    } else if (m.tipo === 'gasto') {
      const mesClave = fechaBase.slice(0, 7);
      const datosMes = asegurarMes(mesClave);
      const previo = datosMes.gastos.get(cuenta.id) || 0;
      datosMes.gastos.set(cuenta.id, previo + m.monto);
    } else if (m.tipo === 'ingreso') {
      const mesClave = fechaBase.slice(0, 7);
      const datosMes = asegurarMes(mesClave);
      const previo = datosMes.ingresos.get(cuenta.id) || 0;
      datosMes.ingresos.set(cuenta.id, previo + m.monto);
    }
  });

  // Ordena del mes más reciente/futuro al más antiguo
  const mesesOrdenados = Array.from(mesesMap.keys()).sort((a, b) => b.localeCompare(a));

  filtroMesSelect.innerHTML = '<option value="todos">Todos los meses</option>';
  mesesOrdenados.forEach((mesClave) => {
    const opt = document.createElement('option');
    opt.value = mesClave;
    opt.textContent = formatearMesLegible(mesClave);
    filtroMesSelect.appendChild(opt);
  });

  if (mesSeleccionadoPrevio === 'todos' || mesesOrdenados.includes(mesSeleccionadoPrevio)) {
    filtroMesSelect.value = mesSeleccionadoPrevio;
  } else {
    filtroMesSelect.value = 'todos';
  }

  const mesesAVisualizar =
    filtroMesSelect.value === 'todos'
      ? mesesOrdenados
      : mesesOrdenados.filter((m) => m === filtroMesSelect.value);

  mesesAVisualizar.forEach((mesClave) => {
    const datosMes = mesesMap.get(mesClave);
    let totalGastosMes = 0;
    datosMes.gastos.forEach((val) => {
      totalGastosMes += val;
    });

    const filasHTML = estado.cuentas
      .map((c) => {
        const gastoCuenta = datosMes.gastos.get(c.id) || 0;
        const ingresoCuenta = datosMes.ingresos.get(c.id) || 0;

        const ingresoBadge =
          c.tipo === 'billetera' && ingresoCuenta > 0
            ? `<span class="mes-ingreso-tag">+${formatoPesos(ingresoCuenta)} ing.</span>`
            : '';

        return `
          <div class="mes-cuenta-fila">
            <span class="mes-cuenta-nombre">${escaparHTML(c.nombre)}</span>
            <div class="mes-cuenta-montos">
              ${ingresoBadge}
              <span>${formatoPesos(gastoCuenta)}</span>
            </div>
          </div>
        `;
      })
      .join('');

    const bloque = document.createElement('div');
    bloque.className = 'mes-bloque';
    bloque.innerHTML = `
      <div class="mes-titulo">
        <strong>${escaparHTML(formatearMesLegible(mesClave))}</strong>
        <span class="mes-total">Total mes: ${formatoPesos(totalGastosMes)}</span>
      </div>
      <div class="mes-cuentas">
        ${filasHTML}
      </div>
    `;
    lista.appendChild(bloque);
  });
}

function renderizar() {
  const listaCuentas = document.getElementById('listaCuentas');
  const cuentaSelect = document.getElementById('cuentaSelect');
  const filtroCuenta = document.getElementById('filtroCuenta');
  const listaMovimientos = document.getElementById('listaMovimientos');
  const infoBackup = document.getElementById('infoBackup');

  const seleccionPrevia = cuentaSelect.value;
  const filtroPrevio = filtroCuenta.value || 'todas';

  listaCuentas.innerHTML = '';
  cuentaSelect.innerHTML = '';
  filtroCuenta.innerHTML = '<option value="todas">Todas las cuentas</option>';

  let totalLiquido = 0;
  let totalCuotasMes = 0;

  estado.cuentas.forEach((c) => {
    const opt = document.createElement('option');
    opt.value = c.id;
    opt.textContent = c.nombre;
    cuentaSelect.appendChild(opt);

    const optFiltro = document.createElement('option');
    optFiltro.value = c.id;
    optFiltro.textContent = c.nombre;
    filtroCuenta.appendChild(optFiltro);

    const card = document.createElement('div');
    card.className = 'cuenta-item';

    if (c.tipo === 'credito') {
      const consumido = calcularConsumidoTarjeta(c.id);
      const cuotaMes = calcularCuotaMensualTarjeta(c.id);
      totalCuotasMes += cuotaMes;

      const disponible = Math.max(0, c.limite - consumido);
      const porcentajeUso = c.limite > 0 ? Math.min(100, (consumido / c.limite) * 100) : (consumido > 0 ? 100 : 0);
      const colorBarra =
        porcentajeUso > 85 ? 'var(--danger)' : porcentajeUso > 60 ? 'var(--warning)' : 'var(--primary)';

      card.innerHTML = `
        <div class="cuenta-header">
          <span class="cuenta-nombre">${escaparHTML(c.nombre)}</span>
          <div class="cuenta-badge-group">
            <span class="cuenta-badge">Límite ${formatoPesos(c.limite)}</span>
            <button type="button" class="btn-icon" data-action="editar-limite" data-id="${escaparHTML(c.id)}" title="Editar límite">✏️</button>
          </div>
        </div>
        <div class="cuenta-montos">
          <span>Ocupado: <strong>${formatoPesos(consumido)}</strong></span>
          <span class="disponible-valor">Disp: ${formatoPesos(disponible)}</span>
        </div>
        <div class="progress-bg">
          <div class="progress-fill" style="width: ${porcentajeUso}%; background-color: ${colorBarra};"></div>
        </div>
        <div class="cuenta-footer">
          <span>Cuota este mes: <strong>${formatoPesos(cuotaMes)}</strong></span>
          ${cuotaMes > 0 ? `<button type="button" class="btn-mini" data-action="pagar-mes" data-id="${escaparHTML(c.id)}">✅ Pagar mes</button>` : '<span>Sin cuotas pendientes</span>'}
        </div>
      `;
    } else {
      totalLiquido += c.saldo;
      const gastado = calcularGastadoBilletera(c.id);
      const totalFondo = c.saldo + gastado;
      const porcentajeUso = totalFondo > 0 ? Math.min(100, (gastado / totalFondo) * 100) : 0;
      const colorBarra =
        porcentajeUso > 85 ? 'var(--danger)' : porcentajeUso > 60 ? 'var(--warning)' : 'var(--primary)';

      card.innerHTML = `
        <div class="cuenta-header">
          <span class="cuenta-nombre">${escaparHTML(c.nombre)}</span>
          <div class="cuenta-badge-group">
            <span class="cuenta-badge">Saldo Disponible</span>
            <button type="button" class="btn-icon" data-action="editar-limite" data-id="${escaparHTML(c.id)}" title="Ajustar saldo">✏️</button>
          </div>
        </div>
        <div class="cuenta-montos">
          <span>Ocupado: <strong>${formatoPesos(gastado)}</strong></span>
          <span class="disponible-valor">Disp: ${formatoPesos(c.saldo)}</span>
        </div>
        <div class="progress-bg">
          <div class="progress-fill" style="width: ${porcentajeUso}%; background-color: ${colorBarra};"></div>
        </div>
        ${gastado > 0 ? `
        <div class="cuenta-footer">
          <span>Gastos acumulados</span>
          <button type="button" class="btn-mini" data-action="reiniciar-billetera" data-id="${escaparHTML(c.id)}">🔄 Reiniciar gasto</button>
        </div>` : ''}
      `;
    }

    listaCuentas.appendChild(card);
  });

  document.getElementById('totalLiquido').textContent = formatoPesos(totalLiquido);
  document.getElementById('totalCuotasMes').textContent = formatoPesos(totalCuotasMes);
  infoBackup.textContent = estado.ultimoBackup ? `Último: ${estado.ultimoBackup}` : 'Sin backups aún';

  if (seleccionPrevia && estado.cuentas.some((c) => c.id === seleccionPrevia)) {
    cuentaSelect.value = seleccionPrevia;
  }
  filtroCuenta.value = filtroPrevio;

  actualizarOpcionesFormulario();
  renderizarGastosDiarios();
  renderizarResumenMensual();

  listaMovimientos.innerHTML = '';
  const filtrados = estado.movimientos
    .filter((m) => filtroPrevio === 'todas' || m.cuentaId === filtroPrevio)
    .slice()
    .reverse();

  if (filtrados.length === 0) {
    listaMovimientos.innerHTML = '<p class="hint">No hay movimientos para mostrar.</p>';
    return;
  }

  filtrados.forEach((m) => {
    const cuenta = estado.cuentas.find((c) => c.id === m.cuentaId);
    const div = document.createElement('div');
    div.className = 'mov-item';

    const esCredito = cuenta && cuenta.tipo === 'credito' && m.tipo === 'gasto';
    const saldado = esCredito && m.cuotasPagas >= m.cuotasTotales;
    const cicloArchivado = !esCredito && m.tipo === 'gasto' && m.archivado;
    const valorCuota = m.monto / m.cuotasTotales;
    const detalle = esCredito
      ? `Cuotas: ${m.cuotasPagas}/${m.cuotasTotales} (${formatoPesos(valorCuota)}/mes) · ${escaparHTML(m.fecha)}`
      : `${m.tipo === 'ingreso' ? 'Ingreso' : 'Gasto'} · ${escaparHTML(m.fecha)}`;

    div.innerHTML = `
      <div class="mov-info">
        <strong>${escaparHTML(m.descripcion)} · ${formatoPesos(m.monto)}</strong>
        <small>${cuenta ? escaparHTML(cuenta.nombre) : ''} · ${detalle}</small>
        ${saldado ? '<span class="badge-saldado">✓ Completado</span>' : ''}
        ${cicloArchivado ? '<span class="badge-saldado">✓ Ciclo reiniciado</span>' : ''}
      </div>
      <div class="mov-acciones">
        ${esCredito && !saldado ? `<button type="button" class="btn-mini" data-action="pagar-cuota" data-id="${escaparHTML(m.id)}">+1 Cuota</button>` : ''}
        <button type="button" class="btn-mini btn-del" data-action="borrar-mov" data-id="${escaparHTML(m.id)}">Borrar</button>
      </div>
    `;
    listaMovimientos.appendChild(div);
  });
}

function actualizarOpcionesFormulario() {
  const cuentaId = document.getElementById('cuentaSelect').value;
  const tipoSelect = document.getElementById('tipoOperacion');
  const valorPrevio = tipoSelect.value;
  const cuenta = estado.cuentas.find((c) => c.id === cuentaId);
  if (!cuenta) return;

  if (cuenta.tipo === 'credito') {
    tipoSelect.innerHTML = `
      <option value="gasto">Gasto / Compra en cuotas</option>
      <option value="limite">Configurar límite de la tarjeta</option>
    `;
  } else {
    tipoSelect.innerHTML = `
      <option value="gasto">Gasto / Salida de dinero</option>
      <option value="ingreso">Ingreso de dinero</option>
      <option value="limite">Configurar saldo actual</option>
    `;
  }

  if ([...tipoSelect.options].some((o) => o.value === valorPrevio)) {
    tipoSelect.value = valorPrevio;
  }

  actualizarCamposVisibles();
}

function actualizarCamposVisibles() {
  const cuentaId = document.getElementById('cuentaSelect').value;
  const tipoOp = document.getElementById('tipoOperacion').value;
  const cuenta = estado.cuentas.find((c) => c.id === cuentaId);
  if (!cuenta) return;

  const grupoCuotas = document.getElementById('grupoCuotas');
  const descInput = document.getElementById('descripcion');
  const labelDesc = document.getElementById('labelDescripcion');
  const labelMonto = document.getElementById('labelMonto');

  const esGastoCredito = cuenta.tipo === 'credito' && tipoOp === 'gasto';
  grupoCuotas.style.display = esGastoCredito ? 'block' : 'none';

  if (tipoOp === 'limite') {
    labelDesc.style.display = 'none';
    descInput.style.display = 'none';
    descInput.required = false;
    labelMonto.textContent = cuenta.tipo === 'credito' ? 'Nuevo límite total ($)' : 'Saldo actual real ($)';
  } else {
    labelDesc.style.display = 'block';
    descInput.style.display = 'block';
    descInput.required = true;
    labelMonto.textContent = 'Monto total ($)';
  }
}

// Acordeón Resumen Mensual y selector de mes
document.getElementById('btnToggleResumenMensual').addEventListener('click', () => {
  const btn = document.getElementById('btnToggleResumenMensual');
  const body = document.getElementById('contenedorResumenMensual');
  const abierto = btn.getAttribute('aria-expanded') === 'true';
  btn.setAttribute('aria-expanded', String(!abierto));
  body.style.display = abierto ? 'none' : 'block';
});

document.getElementById('filtroMesResumen').addEventListener('change', renderizarResumenMensual);

// Controles del calendario diario
document.getElementById('filtroFechaDiaria').addEventListener('change', renderizarGastosDiarios);

document.getElementById('btnHoy').addEventListener('click', () => {
  document.getElementById('filtroFechaDiaria').value = obtenerFechaISOLocal();
  renderizarGastosDiarios();
});

document.getElementById('btnDiaAnterior').addEventListener('click', () => {
  const input = document.getElementById('filtroFechaDiaria');
  input.value = desplazarFechaISO(input.value, -1);
  renderizarGastosDiarios();
});

document.getElementById('btnDiaSiguiente').addEventListener('click', () => {
  const input = document.getElementById('filtroFechaDiaria');
  input.value = desplazarFechaISO(input.value, 1);
  renderizarGastosDiarios();
});

// Delegación de eventos en tarjetas
document.getElementById('listaCuentas').addEventListener('click', (e) => {
  const btn = e.target.closest('[data-action]');
  if (!btn) return;
  const { action, id } = btn.dataset;
  const cuenta = estado.cuentas.find((c) => c.id === id);
  if (!cuenta) return;

  if (action === 'editar-limite') {
    const actual = cuenta.tipo === 'credito' ? cuenta.limite : cuenta.saldo;
    const etiqueta = cuenta.tipo === 'credito' ? `Nuevo límite total para ${cuenta.nombre}:` : `Nuevo saldo disponible para ${cuenta.nombre}:`;
    const entrada = prompt(etiqueta, String(actual));
    if (entrada === null) return;
    const nuevoValor = parseMonto(entrada);
    if (!Number.isFinite(nuevoValor) || nuevoValor < 0) {
      alert('Ingresá un monto válido mayor o igual a 0.');
      return;
    }
    if (cuenta.tipo === 'credito') cuenta.limite = nuevoValor;
    else cuenta.saldo = nuevoValor;
    guardarEstado();
  }

  if (action === 'pagar-mes') {
    const cuotaMes = calcularCuotaMensualTarjeta(id);
    if (cuotaMes <= 0) return;
    const ok = confirm(`¿Marcar como pagado el resumen de ${cuenta.nombre} por ${formatoPesos(cuotaMes)}? Esto liberará ese cupo.`);
    if (!ok) return;

    estado.movimientos.forEach((m) => {
      if (m.cuentaId === id && m.tipo === 'gasto' && m.cuotasPagas < m.cuotasTotales) {
        m.cuotasPagas += 1;
      }
    });
    guardarEstado();
  }

  if (action === 'reiniciar-billetera') {
    const gastado = calcularGastadoBilletera(id);
    if (gastado <= 0) return;
    const ok = confirm(`¿Reiniciar el contador "Ocupado" de ${cuenta.nombre} a $0? Tu saldo disponible (${formatoPesos(cuenta.saldo)}) no se modifica.`);
    if (!ok) return;

    estado.movimientos.forEach((m) => {
      if (m.cuentaId === id && m.tipo === 'gasto') {
        m.archivado = true;
      }
    });
    guardarEstado();
  }
});

// Delegación de eventos en movimientos
document.getElementById('listaMovimientos').addEventListener('click', (e) => {
  const btn = e.target.closest('[data-action]');
  if (!btn) return;
  const { action, id } = btn.dataset;

  if (action === 'pagar-cuota') {
    const mov = estado.movimientos.find((m) => m.id === id);
    if (mov && mov.cuotasPagas < mov.cuotasTotales) {
      mov.cuotasPagas += 1;
      guardarEstado();
    }
  }

  if (action === 'borrar-mov') {
    const idx = estado.movimientos.findIndex((m) => m.id === id);
    if (idx === -1) return;

    const mov = estado.movimientos[idx];
    const cuenta = estado.cuentas.find((c) => c.id === mov.cuentaId);
    if (cuenta && cuenta.tipo === 'billetera') {
      const aRestaurar = Number.isFinite(mov.descontado) ? mov.descontado : mov.monto;
      if (mov.tipo === 'gasto' && !mov.archivado) {
        cuenta.saldo = Math.round((cuenta.saldo + aRestaurar) * 100) / 100;
      }
      if (mov.tipo === 'ingreso') {
        cuenta.saldo = Math.max(0, Math.round((cuenta.saldo - mov.monto) * 100) / 100);
      }
    }
    estado.movimientos.splice(idx, 1);
    guardarEstado();
  }
});

document.getElementById('cuentaSelect').addEventListener('change', actualizarOpcionesFormulario);
document.getElementById('tipoOperacion').addEventListener('change', actualizarCamposVisibles);
document.getElementById('filtroCuenta').addEventListener('change', renderizar);

document.getElementById('formMovimiento').addEventListener('submit', (e) => {
  e.preventDefault();
  const cuentaId = document.getElementById('cuentaSelect').value;
  const tipo = document.getElementById('tipoOperacion').value;
  const descripcionInput = document.getElementById('descripcion');
  const montoInput = document.getElementById('monto');

  const descripcion = descripcionInput.value.trim();
  const monto = parseMonto(montoInput.value);
  const cuotasTotales = parseInt(document.getElementById('cuotas').value, 10) || 1;

  const cuenta = estado.cuentas.find((c) => c.id === cuentaId);
  if (!cuenta) return;

  if (!Number.isFinite(monto) || (tipo === 'limite' ? monto < 0 : monto <= 0)) {
    alert('Ingresá un monto válido.');
    montoInput.focus();
    return;
  }

  if (tipo !== 'limite' && !descripcion) {
    alert('Ingresá una descripción breve del movimiento.');
    descripcionInput.focus();
    return;
  }

  const hoyISO = obtenerFechaISOLocal();

  if (tipo === 'limite') {
    if (cuenta.tipo === 'credito') cuenta.limite = monto;
    else cuenta.saldo = monto;
  } else if (tipo === 'ingreso' && cuenta.tipo === 'billetera') {
    cuenta.saldo = Math.round((cuenta.saldo + monto) * 100) / 100;
    estado.movimientos.push({
      id: generarId(),
      cuentaId,
      tipo: 'ingreso',
      descripcion,
      monto,
      descontado: 0,
      cuotasTotales: 1,
      cuotasPagas: 1,
      archivado: false,
      fecha: obtenerFechaHoraActual(),
      fechaISO: hoyISO
    });
    const filtroMesSelect = document.getElementById('filtroMesResumen');
    if (filtroMesSelect && filtroMesSelect.value !== 'todos') {
      filtroMesSelect.value = hoyISO.slice(0, 7);
    }
  } else if (tipo === 'gasto') {
    let descontado = monto;
    if (cuenta.tipo === 'billetera') {
      if (monto > cuenta.saldo) {
        const seguir = confirm(`El gasto (${formatoPesos(monto)}) supera tu saldo disponible en ${cuenta.nombre} (${formatoPesos(cuenta.saldo)}). ¿Querés registrarlo igual dejando el disponible en $0?`);
        if (!seguir) return;
      }
      descontado = Math.min(cuenta.saldo, monto);
      cuenta.saldo = Math.max(0, Math.round((cuenta.saldo - descontado) * 100) / 100);
    }
    estado.movimientos.push({
      id: generarId(),
      cuentaId,
      tipo: 'gasto',
      descripcion,
      monto,
      descontado,
      cuotasTotales: cuenta.tipo === 'credito' ? cuotasTotales : 1,
      cuotasPagas: 0,
      archivado: false,
      fecha: obtenerFechaHoraActual(),
      fechaISO: hoyISO
    });
    document.getElementById('filtroFechaDiaria').value = hoyISO;
    const filtroMesSelect = document.getElementById('filtroMesResumen');
    if (filtroMesSelect && filtroMesSelect.value !== 'todos') {
      filtroMesSelect.value = hoyISO.slice(0, 7);
    }
  }

  descripcionInput.value = '';
  montoInput.value = '';
  guardarEstado();
});

// Exportar Backup JSON (con Web Share API nativa para iPhone Standalone)
document.getElementById('btnExportar').addEventListener('click', async () => {
  const fecha = obtenerFechaISOLocal();
  const nombreArchivo = `respaldo-saldos-${fecha}.json`;
  const respaldoPrevio = estado.ultimoBackup;

  estado.ultimoBackup = obtenerFechaHoraActual();
  const dataStr = JSON.stringify(estado, null, 2);

  try {
    const file = new File([dataStr], nombreArchivo, { type: 'application/json' });
    if (navigator.canShare && navigator.canShare({ files: [file] })) {
      await navigator.share({
        files: [file],
        title: 'Respaldo Mis Saldos'
      });
      guardarEstado();
      return;
    }
  } catch (err) {
    if (err && err.name === 'AbortError') {
      estado.ultimoBackup = respaldoPrevio;
      return;
    }
  }

  // Fallback escritorio / Android
  guardarEstado();
  const blob = new Blob([dataStr], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = nombreArchivo;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
});

// Importar Backup JSON
document.getElementById('inputImportar').addEventListener('change', (e) => {
  const file = e.target.files[0];
  if (!file) return;

  const reader = new FileReader();
  reader.onload = (event) => {
    try {
      const saneado = validarYSanearEstado(JSON.parse(event.target.result));
      if (saneado) {
        estado = saneado;
        if (!estado.ultimoBackup) {
          estado.ultimoBackup = obtenerFechaHoraActual();
        }
        guardarEstado();
        alert('Backup restaurado correctamente.');
      } else {
        alert('El archivo elegido no corresponde a un respaldo válido de esta app.');
      }
    } catch {
      alert('No se pudo leer el archivo. Asegurate de elegir el archivo .json exportado.');
    } finally {
      e.target.value = '';
    }
  };
  reader.readAsText(file);
});

// Botón Instalar App (Android + guía Safari iPhone)
let deferredPrompt = null;
const btnInstalar = document.getElementById('btnInstalar');
const isIos = /iphone|ipad|ipod/.test(window.navigator.userAgent.toLowerCase());
const isInStandaloneMode =
  ('standalone' in window.navigator && window.navigator.standalone) ||
  window.matchMedia('(display-mode: standalone)').matches;

if (isIos && !isInStandaloneMode) {
  btnInstalar.style.display = 'inline-block';
}

window.addEventListener('beforeinstallprompt', (e) => {
  e.preventDefault();
  deferredPrompt = e;
  btnInstalar.style.display = 'inline-block';
});

btnInstalar.addEventListener('click', async () => {
  if (isIos) {
    document.getElementById('modalIos').style.display = 'flex';
    return;
  }
  if (deferredPrompt) {
    deferredPrompt.prompt();
    await deferredPrompt.userChoice;
    deferredPrompt = null;
    btnInstalar.style.display = 'none';
  }
});

document.getElementById('cerrarModalIos').addEventListener('click', () => {
  document.getElementById('modalIos').style.display = 'none';
});

// Solicitar almacenamiento duradero y registrar Service Worker
if (navigator.storage && typeof navigator.storage.persist === 'function') {
  navigator.storage.persist().catch(() => {});
}

if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('./sw.js').catch((err) => console.error('SW error:', err));
  });
}

renderizar();