// Auditoria: quem fez o quê, quando, em qual empresa.
// É best-effort de propósito: se a tabela ainda não existir (migração não
// rodada) ou a gravação falhar, a ação principal não é derrubada por isso.
const db = require('./db');

/**
 * Grava uma linha na auditoria: quem (usuário), o quê (ação), onde
 * (entidade/id), detalhes em JSON e o IP. Nunca grava senha nem token.
 * Se falhar, só registra no log — a ação principal continua valendo.
 */
async function registrarAuditoria(req, { acao, entidade = null, entidade_id = null, detalhes = null } = {}) {
  try {
    const u = req?.usuario;
    if (!u?.empresa_id || !acao) return;
    await db.query(
      `INSERT INTO auditoria
         (empresa_id, usuario_id, usuario_nome, usuario_email, acao, entidade, entidade_id, detalhes, ip)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        u.empresa_id, u.id || null, u.nome || null, u.email || null, acao,
        entidade, entidade_id == null ? null : String(entidade_id),
        detalhes == null ? null : JSON.stringify(detalhes).slice(0, 4000),
        // req.ip já resolve o proxy quando TRUST_PROXY=1; ler o cabeçalho
        // x-forwarded-for direto permitiria forjar o IP na auditoria.
        req.ip || null,
      ]);
  } catch (e) {
    console.error('Falha ao gravar auditoria:', e.message);
  }
}

module.exports = { registrarAuditoria };
