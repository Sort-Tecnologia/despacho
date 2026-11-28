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
