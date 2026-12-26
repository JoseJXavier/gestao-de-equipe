// Compatibilidade de cargo/habilidade para cobertura, substituição e troca.
// Cargo e habilidades são texto livre no cadastro; a comparação ignora
// maiúsculas, acentos e espaços repetidos.

/**
 * Deixa o texto comparável: sem acento, minúsculo, espaços arrumados.
 * Assim "Eletricista", "eletricista " e "ELETRICISTA" são a mesma coisa.
 */
function normalizar(texto) {
  return String(texto || '')
    .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .trim().toLowerCase().replace(/\s+/g, ' ');
}

/**
 * Habilidades como lista limpa. No cadastro é texto separado por vírgula
 * (ex.: "NR-10, Painéis"); aqui vira ["nr-10", "paineis"].
 */
function listaHabilidades(valor) {
  if (Array.isArray(valor)) return valor.map(normalizar).filter(Boolean);
  return String(valor || '').split(/[,;|]/).map(normalizar).filter(Boolean);
}

/** Conjunto de habilidades da pessoa, pronto para consultar com .has(). */
function habilidadesDe(pessoa) {
  return new Set(listaHabilidades(pessoa?.habilidades));
}

/**
 * A pessoa atende um requisito de cobertura { cargo, habilidade }?
 * Cargo também pode ser atendido se estiver listado como habilidade
 * (ex.: mecânico que também é eletricista habilitado).
 */
function atendeRequisito(pessoa, requisito = {}) {
  const cargo = normalizar(requisito.cargo);
  const habilidade = normalizar(requisito.habilidade);
  if (cargo && normalizar(pessoa?.cargo) !== cargo && !habilidadesDe(pessoa).has(cargo)) return false;
  if (habilidade && !habilidadesDe(pessoa).has(habilidade)) return false;
  return true;
}

/**
 * Problemas para o substituto exercer a função do ausente: precisa do
 * mesmo cargo (quando o ausente tem cargo) e de todas as habilidades dele.
 * Devolve a lista de problemas em português (vazia = pode cobrir).
 */
function problemasCompatibilidade(ausente, substituto) {
  const p = [];
  const cargoAusente = normalizar(ausente?.cargo);
  if (cargoAusente && normalizar(substituto?.cargo) !== cargoAusente
      && !habilidadesDe(substituto).has(cargoAusente)) {
    p.push(`${substituto.nome} é ${substituto.cargo || 'sem cargo cadastrado'} e não cobre o cargo ${ausente.cargo} de ${ausente.nome}`);
  }
  const faltando = listaHabilidades(ausente?.habilidades)
    .filter((h) => !habilidadesDe(substituto).has(h));
  if (faltando.length) {
    p.push(`${substituto.nome} não tem a(s) habilidade(s) exigida(s) para cobrir ${ausente.nome}: ${faltando.join(', ')}`);
  }
  return p;
}

module.exports = { normalizar, listaHabilidades, habilidadesDe, atendeRequisito, problemasCompatibilidade };
