// Mudança de horário permanente: quem pode passar para outro turno
// (ex.: da manhã para a tarde) sem quebrar a cobertura do setor.
//
// A análise e a aplicação ficam em services/mudancaHorario.js; aqui é só o
// endereço HTTP, a validação básica e o isolamento da empresa.
const router = require('express').Router();
const { carregar } = require('../services/escalaEfetiva');
const { analisarMudanca, aplicarMudanca } = require('../services/mudancaHorario');
const { registrarAuditoria } = require('../auditoria');
const { setorDaEmpresa, funcionarioDaEmpresa, turnoDaEmpresa } = require('../auth');
const { intervaloDatas, dataValida } = require('../services/validacao');
const { idValido, responderErro } = require('../seguranca');

/** Período válido para analisar (datas reais, até 12 semanas)? */
const periodoOk = (inicio, fim) => dataValida(inicio) && dataValida(fim)
  && fim >= inicio && intervaloDatas(inicio, fim).length <= 84;

// GET /api/mudanca-horario?setor_id=1&turno_id=2&inicio=&fim= — quadro de
// funcionários para mudar para aquele turno: "livres" podem mudar sem
// alterar a escala de ninguém; os demais vêm com alertas/realocações.
router.get('/', async (req, res) => {
  const setor_id = idValido(req.query.setor_id);
  const turno_id = idValido(req.query.turno_id);
  const { inicio, fim } = req.query;
  if (!setor_id || !turno_id || !periodoOk(inicio, fim)) {
    return res.status(400).json({ erro: 'Informe setor_id, turno_id, inicio e fim válidos (período de até 12 semanas)' });
  }
  if (!await setorDaEmpresa(setor_id, req.usuario.empresa_id)) {
    return res.status(404).json({ erro: 'Setor não encontrado' });
  }
  const turno = await turnoDaEmpresa(turno_id, req.usuario.empresa_id);
  if (!turno || turno.setor_id !== setor_id) {
    return res.status(404).json({ erro: 'Turno não encontrado neste setor' });
  }
  try {
    const ctx = await carregar(setor_id, inicio, fim);
    res.json(analisarMudanca(ctx, turno_id, inicio, fim));
  } catch (e) {
    responderErro(res, e);
  }
});

// POST /api/mudanca-horario/aplicar — aplica a mudança de uma pessoa.
// Corpo: { funcionario_id, turno_id, inicio, fim, confirmar_realocacao? }
router.post('/aplicar', async (req, res) => {
  const funcionario_id = idValido(req.body.funcionario_id);
  const turno_id = idValido(req.body.turno_id);
  const { inicio, fim, confirmar_realocacao } = req.body;
  if (!funcionario_id || !turno_id || !periodoOk(inicio, fim)) {
    return res.status(400).json({ erro: 'Informe funcionario_id, turno_id, inicio e fim válidos (período de até 12 semanas)' });
  }
  const f = await funcionarioDaEmpresa(funcionario_id, req.usuario.empresa_id);
  if (!f) return res.status(404).json({ erro: 'Funcionário não encontrado' });
  const turno = await turnoDaEmpresa(turno_id, req.usuario.empresa_id);
  if (!turno || turno.setor_id !== f.setor_id) {
    return res.status(404).json({ erro: 'Turno não encontrado neste setor' });
  }
  try {
    const ctx = await carregar(f.setor_id, inicio, fim);
    const resultado = await aplicarMudanca(ctx, {
      funcionario_id, turno_id, confirmar_realocacao: confirmar_realocacao === true, inicio, fim,
    });
    await registrarAuditoria(req, {
      acao: 'mudanca_horario_aplicada', entidade: 'funcionario', entidade_id: funcionario_id,
      detalhes: { nome: f.nome, turno_id, inicio, fim, realocados: resultado.realocados },
    });
    res.json(resultado);
  } catch (e) {
    responderErro(res, e);
  }
});

module.exports = router;
