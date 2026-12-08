// Texto: normalização de nomes e leitura de CSV.

/** "Dr. José  Cleanto" → "JOSE CLEANTO". Serve de chave para não cadastrar a mesma pessoa ou local duas vezes. */
export function chave(s) {
  return String(s ?? '')
    .normalize('NFD').replace(/[̀-ͯ]/g, '')
    .toUpperCase()
    .replace(/[^A-Z0-9 ]/g, ' ')
    .replace(/\b(DR|DRA)\b/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Lê CSV com `;` ou `,`, aspas e quebras de linha dentro de aspas. Devolve objetos pelo cabeçalho normalizado. */
export function lerCsv(texto) {
  const t = String(texto ?? '').replace(/^﻿/, '');
  const primeira = t.split(/\r?\n/, 1)[0] ?? '';
  const sep = (primeira.match(/;/g)?.length ?? 0) >= (primeira.match(/,/g)?.length ?? 0) ? ';' : ',';
  const linhas = [];
  let campo = '', linha = [], aspas = false;
  for (let i = 0; i < t.length; i++) {
    const c = t[i];
    if (aspas) {
      if (c === '"' && t[i + 1] === '"') { campo += '"'; i++; }
      else if (c === '"') aspas = false;
      else campo += c;
    } else if (c === '"') aspas = true;
    else if (c === sep) { linha.push(campo); campo = ''; }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && t[i + 1] === '\n') i++;
      linha.push(campo); campo = '';
      if (linha.some((v) => v.trim() !== '')) linhas.push(linha);
      linha = [];
    } else campo += c;
  }
  linha.push(campo);
  if (linha.some((v) => v.trim() !== '')) linhas.push(linha);
  if (!linhas.length) return [];
  const cab = linhas[0].map((h) => chave(h).toLowerCase().replace(/ /g, '_'));
  return linhas.slice(1).map((l) => Object.fromEntries(cab.map((h, i) => [h, (l[i] ?? '').trim()])));
}

/**
 * Monta um CSV que o Excel em português abre direto: `;` entre os campos, marca de UTF-8 no começo e quebra de
 * linha do Windows. Campo que começa com `=`, `+`, `-` ou `@` ganha um apóstrofo, para a planilha não o tratar
 * como fórmula.
 */
export function escreverCsv(cabecalho, linhas) {
  const campo = (v) => {
    let s = v == null ? '' : String(v);
    if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
    return /[";\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  return '﻿' + [cabecalho, ...linhas].map((l) => l.map(campo).join(';')).join('\r\n') + '\r\n';
}

/**
 * Coordenada de uma linha da planilha. Aceita `lat` + `lng` (ou latitude/longitude/lon) em colunas separadas, ou
 * uma coluna só (`coordenadas`, `coordenada`, `ponto`, `localizacao`, `gps`, `mapa`, `link`) com os dois números do
 * jeito que o Google Maps copia ("-7.2306, -35.8811"), com vírgula decimal ("-7,2306; -35,8811") ou um link do
 * Maps com "@-7.23,-35.88" ou "q=-7.23,-35.88". Devolve { lat, lng }, { invalida: true } ou null (nada preenchido).
 * Latitude e longitude trocadas são desvirada quando o par só faz sentido ao contrário no Brasil.
 */
export function lerCoordenada(l) {
  const num = (v) => { const t = String(v ?? '').trim().replace(',', '.'); return t === '' ? NaN : Number(t); };
  const COLUNA_UNICA = ['coordenadas', 'coordenada', 'ponto', 'localizacao', 'gps', 'mapa', 'link', 'lat_lng', 'latlng', 'lat_long', 'latitude_longitude'];
  let lat = num(l.lat ?? l.latitude), lng = num(l.lng ?? l.lon ?? l.long ?? l.longitude);
  const temSeparada = String(l.lat ?? l.latitude ?? '').trim() !== '' || String(l.lng ?? l.lon ?? l.long ?? l.longitude ?? '').trim() !== '';
  if (!temSeparada) {
    const texto = COLUNA_UNICA.map((c) => String(l[c] ?? '').trim()).find(Boolean);
    if (!texto) return null;
    // números com pelo menos 3 casas decimais: separa "-7,2306, -35,8811" sem confundir a vírgula entre os dois
    const nums = [...texto.matchAll(/-?\d{1,3}[.,]\d{3,}/g)].map((m) => Number(m[0].replace(',', '.')));
    if (nums.length < 2) return { invalida: true };
    [lat, lng] = nums;
  }
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return { invalida: true };
  const noBrasil = (a, o) => a >= -34 && a <= 6 && o >= -74 && o <= -28;
  if (!noBrasil(lat, lng) && noBrasil(lng, lat)) [lat, lng] = [lng, lat];
  if (Math.abs(lat) > 90 || Math.abs(lng) > 180 || (lat === 0 && lng === 0)) return { invalida: true };
  return { lat, lng };
}
