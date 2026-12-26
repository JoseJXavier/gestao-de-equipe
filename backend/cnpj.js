// CNPJ: normalização, formatação e conferência dos dígitos verificadores.
//
// Guardamos no banco já formatado (00.000.000/0001-00) e único por empresa:
// é ele que impede cadastrar a mesma empresa duas vezes. As funções são
// puras (não acessam o banco) e têm teste em tests/seguranca.test.js.

/** Tira tudo que não é número: "11.222.333/0001-81" vira "11222333000181". */
function somenteDigitos(valor) {
  return String(valor || '').replace(/\D/g, '');
}

/** Formata 14 dígitos como 00.000.000/0001-00; devolve null se não tiver 14. */
function formatarCnpj(valor) {
  const d = somenteDigitos(valor);
  if (d.length !== 14) return null;
  return `${d.slice(0, 2)}.${d.slice(2, 5)}.${d.slice(5, 8)}/${d.slice(8, 12)}-${d.slice(12)}`;
}

/**
 * Calcula um dígito verificador do CNPJ: multiplica cada dígito pelo peso
 * da posição, soma tudo e tira o resto da divisão por 11.
 */
function digitoVerificador(digitos, pesos) {
  const soma = pesos.reduce((total, peso, i) => total + Number(digitos[i]) * peso, 0);
  const resto = soma % 11;
  return resto < 2 ? 0 : 11 - resto;
}

/**
 * O CNPJ é válido de verdade? Confere o tamanho, barra sequências repetidas
 * (00.000.000/0000-00 etc.) e recalcula os dois dígitos verificadores.
 * Isso pega erro de digitação; não confirma se a empresa existe na Receita.
 */
function cnpjValido(valor) {
  const d = somenteDigitos(valor);
  if (d.length !== 14) return false;
  if (/^(\d)\1{13}$/.test(d)) return false; // 00.000.000/0000-00, 11.111... etc.
  const primeiro = digitoVerificador(d, [5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2]);
  if (primeiro !== Number(d[12])) return false;
  const segundo = digitoVerificador(d, [6, 5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2]);
  return segundo === Number(d[13]);
}

module.exports = { somenteDigitos, formatarCnpj, cnpjValido };
