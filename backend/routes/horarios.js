// Disponibilidade (rotativos) e escala fixa (ex.: administrativo seg-sex).
//
// São os "horários possíveis" de cada funcionário:
//   disponibilidade = dias/turnos em que o rotativo PODE trabalhar;
//   escala fixa     = dias/turnos em que o fixo SEMPRE trabalha.
// Nos dois casos, o PUT SUBSTITUI tudo do funcionário de uma vez (a tela
// manda a grade inteira). Funcionário e turnos precisam ser da empresa de
// quem está logado — e do mesmo setor, senão a escala mistura setores.
const router = require('express').Router();
const db = require('../db');
const { registrarAuditoria } = require('../auditoria');
const { funcionarioDaEmpresa, turnoDaEmpresa } = require('../auth');
const { idValido, inteiroEntre } = require('../seguranca');

/**
 * Cria o par de rotas (ler e substituir) para uma das duas tabelas.
 * O nome da tabela entra direto no SQL, então ele NUNCA pode vir de quem
 * chamou: só os dois valores fixos do fim deste arquivo são aceitos.
 */
function criarRotas(tabela) {
  if (!['disponibilidade', 'escala_fixa'].includes(tabela)) {
    throw new Error(`Tabela de horários desconhecida: ${tabela}`);
  }
  const r = require('express').Router();

  // GET /api/horarios/<tipo>/:funcionario_id — grade atual do funcionário.
  r.get('/:funcionario_id', async (req, res) => {
    if (!await funcionarioDaEmpresa(req.params.funcionario_id, req.usuario.empresa_id)) {
      return res.status(404).json({ erro: 'Funcionário não encontrado' });
    }
    const [rows] = await db.query(
      `SELECT x.*, t.nome AS turno
       FROM ${tabela} x JOIN turno t ON t.id = x.turno_id
       WHERE x.funcionario_id = ? ORDER BY x.dia_semana, t.hora_inicio`,
      [req.params.funcionario_id]
    );
    res.json(rows);
  });

  // PUT /api/horarios/<tipo>/:funcionario_id — substitui a grade inteira.
  // Corpo: { "itens": [ { "dia_semana": 1, "turno_id": 2 }, ... ] }
  // dia_semana: 0 = domingo ... 6 = sábado. Lista vazia limpa a grade.
  r.put('/:funcionario_id', async (req, res) => {
    const brutos = req.body.itens;
    if (!Array.isArray(brutos)) return res.status(400).json({ erro: 'itens deve ser uma lista' });
    if (brutos.length > 200) return res.status(400).json({ erro: 'itens tem itens demais (máximo 200)' });
    // Limpa e valida item a item; repetidos (mesmo dia + turno) contam uma vez.
    const itens = [];
    const vistos = new Set();
    for (const bruto of brutos) {
      const dia_semana = inteiroEntre(bruto?.dia_semana, 0, 6);
      const turno_id = idValido(bruto?.turno_id);
      if (dia_semana === null || !turno_id) {
        return res.status(400).json({ erro: 'Cada item precisa de dia_semana (0 a 6) e turno_id válidos' });
      }
      const chave = `${dia_semana}:${turno_id}`;
      if (!vistos.has(chave)) { vistos.add(chave); itens.push({ dia_semana, turno_id }); }
    }
    const funcionario = await funcionarioDaEmpresa(req.params.funcionario_id, req.usuario.empresa_id);
    if (!funcionario) return res.status(404).json({ erro: 'Funcionário não encontrado' });
    for (const i of itens) {
      const turno = await turnoDaEmpresa(i.turno_id, req.usuario.empresa_id);
      if (!turno || turno.setor_id !== funcionario.setor_id) {
        return res.status(404).json({ erro: 'Turno não encontrado neste setor' });
      }
    }

    const conn = await db.getConnection();
    try {
      await conn.beginTransaction();
      await conn.query(`DELETE FROM ${tabela} WHERE funcionario_id = ?`, [funcionario.id]);
      for (const i of itens) {
        await conn.query(
          `INSERT INTO ${tabela} (funcionario_id, dia_semana, turno_id) VALUES (?, ?, ?)`,
          [funcionario.id, i.dia_semana, i.turno_id]
        );
      }
      await conn.commit();
      await registrarAuditoria(req, {
        acao: tabela === 'escala_fixa' ? 'escala_fixa_atualizada' : 'disponibilidade_atualizada',
        entidade: 'funcionario', entidade_id: funcionario.id,
        detalhes: { nome: funcionario.nome, itens: itens.length },
      });
      res.json({ ok: true });
    } catch (e) {
      await conn.rollback();
      console.error(e);
      res.status(500).json({ erro: 'Não foi possível salvar os horários. Tente de novo.' });
    } finally {
      conn.release();
    }
  });

  return r;
}

// Os dois endereços que a tela usa (mesma lógica, tabelas diferentes):
router.use('/disponibilidade', criarRotas('disponibilidade'));
router.use('/escala-fixa', criarRotas('escala_fixa'));

module.exports = router;
