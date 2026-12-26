// Escala do setor: gerar, ver a efetiva, balanço, pendências, publicar
// (rascunho x publicada) e exportar para Excel (CSV).
//
// "Escala efetiva" = escala base gerada já com trocas aprovadas,
// substituições e afastamentos aplicados (ver services/escalaEfetiva.js).
// O setor precisa ser da empresa de quem está logado.
const router = require('express').Router();
const db = require('../db');
const { gerar } = require('../services/gerador');
const { carregar, descobertos } = require('../services/escalaEfetiva');
const { intervaloDatas, diaSemana, DIAS_LONGOS, dataValida } = require('../services/validacao');
const { setorDaEmpresa } = require('../auth');
const { registrarAuditoria } = require('../auditoria');
const { texto, idValido, inteiroEntre, responderErro } = require('../seguranca');

/**
 * Lê e valida setor_id + inicio + fim (da URL ou do corpo). Período máximo
 * de 12 semanas: além de ser o que a tela usa, o teto impede pedidos
 * gigantes travando o servidor. Devolve null já tendo respondido o erro.
 */
function periodo(req, res, fonte = req.query) {
  const setor_id = idValido(fonte.setor_id);
  const { inicio, fim } = fonte;
  if (!setor_id || !dataValida(inicio) || !dataValida(fim) || fim < inicio
      || intervaloDatas(inicio, fim).length > 84) {
    res.status(400).json({ erro: 'Informe setor_id, inicio e fim válidos (período de até 12 semanas)' });
    return null;
  }
  return { setor_id, inicio, fim };
}

/** O setor é da empresa de quem chamou? Se não, responde 404 e devolve null. */
async function setorOu404(req, res, setorId) {
  const setor = await setorDaEmpresa(setorId, req.usuario.empresa_id);
  if (!setor) res.status(404).json({ erro: 'Setor não encontrado' });
  return setor;
}

// POST /api/escala/gerar — gera a escala base como RASCUNHO versionado.
// Corpo: { "setor_id": 1, "inicio": "2026-12-21", "semanas": 4 }
// (inicio precisa ser uma segunda-feira)
router.post('/gerar', async (req, res) => {
  const setor_id = idValido(req.body.setor_id);
  const { inicio } = req.body;
  const semanas = inteiroEntre(req.body.semanas, 1, 12);
  if (!setor_id || !dataValida(inicio) || semanas === null) {
    return res.status(400).json({ erro: 'Informe setor_id, inicio (segunda-feira) e semanas (1 a 12)' });
  }
  if (!await setorOu404(req, res, setor_id)) return;
  try {
    const resultado = await gerar({
      setor_id, inicio, semanas, usuario_id: req.usuario.id,
    });
    await registrarAuditoria(req, {
      acao: 'escala_gerada', entidade: 'setor', entidade_id: setor_id,
      detalhes: {
        inicio, fim: resultado.periodo.fim, semanas,
        versao_rascunho: resultado.publicacao?.versao,
        alertas: resultado.alertas.length,
        pontos_atencao: resultado.resumo.filter((r) => r.ponto_de_atencao).length,
      },
    });
    res.json(resultado);
  } catch (e) {
    responderErro(res, e);
  }
});

// GET /api/escala?setor_id=&inicio=&fim= — escala EFETIVA do período,
// uma linha por funcionário/dia (turno_id null = folga).
router.get('/', async (req, res) => {
  const p = periodo(req, res); if (!p) return;
  if (!await setorOu404(req, res, p.setor_id)) return;
  const ctx = await carregar(p.setor_id, p.inicio, p.fim);
  if (!ctx.temEscala) return res.json([]);
  const funcs = [...ctx.funcs.values()].sort((a, b) => a.nome.localeCompare(b.nome, 'pt-BR'));
  const linhas = [];
  for (const f of funcs) {
    for (const d of intervaloDatas(p.inicio, p.fim)) {
      const tid = ctx.turnoDe(f.id, d);
      const feriado = ctx.feriado(d);
      const motivo = ctx.motivoFolga(f.id, d);
      linhas.push({
        funcionario_id: f.id, nome: f.nome, cargo: f.cargo, habilidades: f.habilidades,
        regime: f.regime, data: d,
        turno_id: tid, turno: tid ? ctx.turnos.get(tid).nome : null,
        origem: feriado?.empresa_fechada && !tid
          ? 'feriado'
          : ctx.origem.get(`${f.id}|${d}`) || 'base',
        feriado_nome: feriado ? feriado.nome : null,
        feriado_empresa_fechada: feriado ? Boolean(feriado.empresa_fechada) : false,
        motivo_folga_codigo: motivo ? motivo.codigo : null,
        motivo_folga_detalhe: motivo ? motivo.detalhe : null,
      });
    }
  }
  res.json(linhas);
});

// GET /api/escala/balanco — balanço de trabalho x folga por funcionário
// no período (calculado sobre a escala efetiva, para conferir justiça).
router.get('/balanco', async (req, res) => {
  const p = periodo(req, res); if (!p) return;
  if (!await setorOu404(req, res, p.setor_id)) return;
  const ctx = await carregar(p.setor_id, p.inicio, p.fim);
  if (!ctx.temEscala) return res.json([]);
  const datas = intervaloDatas(p.inicio, p.fim);
  const out = [...ctx.funcs.values()].map((f) => {
    let dias = 0, fins = 0, horas = 0, horasFeriado = 0;
    for (const d of datas) {
      const tid = ctx.turnoDe(f.id, d);
      if (!tid) continue;
      dias++; horas += ctx.turnos.get(tid).duracao;
      if (diaSemana(d) === 0 || diaSemana(d) === 6) fins++;
      if (ctx.feriado(d) && !ctx.feriado(d).empresa_fechada) horasFeriado += ctx.turnos.get(tid).duracao;
    }
    return {
      funcionario_id: f.id, nome: f.nome, cargo: f.cargo, habilidades: f.habilidades,
      regime: f.regime, jornada_semanal: f.jornada_semanal, tipo_escala: f.tipo_escala,
      dias_trabalhados: dias, folgas: datas.length - dias,
      fins_de_semana_trabalhados: fins,
      horas_totais: Math.round(horas * 10) / 10,
      horas_feriado_trabalhado: Math.round(horasFeriado * 10) / 10,
    };
  }).sort((a, b) => a.nome.localeCompare(b.nome, 'pt-BR'));
  res.json(out);
});

// GET /api/escala/pendencias — o que precisa de atenção: turnos/requisitos
// abaixo da cobertura mínima e trocas/substituições que a escala base
// deixou para trás (desatualizadas depois de gerar de novo).
router.get('/pendencias', async (req, res) => {
  const p = periodo(req, res); if (!p) return;
  if (!await setorOu404(req, res, p.setor_id)) return;
  const ctx = await carregar(p.setor_id, p.inicio, p.fim);
  res.json({
    turnos_descobertos: ctx.temEscala ? descobertos(ctx, p.inicio, p.fim) : [],
    ajustes_desatualizados: ctx.desatualizadas,
  });
});

// ---------- rascunho x publicada (snapshot versionado) ----------
// Gerar cria um RASCUNHO; publicar congela uma cópia (snapshot) da escala
// efetiva daquele momento. Assim dá para gerar de novo sem perder a versão
// que a equipe já viu.

/** Todas as versões (rascunhos e publicadas) de um setor/período. */
async function versoesPublicacao(setorId, inicio, fim) {
  const [rows] = await db.query(
    `SELECT p.id, p.status, p.versao, p.observacao,
            DATE_FORMAT(p.criada_em,'%Y-%m-%d %H:%i:%s') AS criada_em,
            DATE_FORMAT(p.publicada_em,'%Y-%m-%d %H:%i:%s') AS publicada_em,
            uc.nome AS criada_por_nome, up.nome AS publicada_por_nome
     FROM escala_publicacao p
     LEFT JOIN usuario uc ON uc.id = p.criada_por
     LEFT JOIN usuario up ON up.id = p.publicada_por
     WHERE p.setor_id = ? AND p.inicio = ? AND p.fim = ?
     ORDER BY p.versao DESC`, [setorId, inicio, fim]);
  return rows;
}

// GET /api/escala/publicacao — rascunho atual, publicada atual e histórico.
router.get('/publicacao', async (req, res) => {
  const p = periodo(req, res); if (!p) return;
  if (!await setorOu404(req, res, p.setor_id)) return;
  const versoes = await versoesPublicacao(p.setor_id, p.inicio, p.fim);
  res.json({
    rascunho: versoes.find((v) => v.status === 'rascunho') || null,
    publicada: versoes.find((v) => v.status === 'publicada') || null,
    versoes,
  });
});

// POST /api/escala/publicar — congela a escala efetiva atual como a versão
// publicada do período (promove o rascunho, se houver).
router.post('/publicar', async (req, res) => {
  const p = periodo(req, res, req.body); if (!p) return;
  const setor = await setorOu404(req, res, p.setor_id); if (!setor) return;
  const ctx = await carregar(p.setor_id, p.inicio, p.fim);
  if (!ctx.temEscala) {
    return res.status(400).json({ erro: 'Gere a escala deste período antes de publicar' });
  }
  const observacao = texto(req.body.observacao, 255) || null;
  const itens = [];
  for (const f of ctx.funcs.values()) {
    for (const d of intervaloDatas(p.inicio, p.fim)) {
      const tid = ctx.turnoDe(f.id, d);
      itens.push([f.id, d, tid, ctx.origem.get(`${f.id}|${d}`) || 'base']);
    }
  }
  const conn = await db.getConnection();
  let publicacao;
  try {
    await conn.beginTransaction();
    const [[rascunho]] = await conn.query(
      `SELECT id, versao FROM escala_publicacao
       WHERE setor_id = ? AND inicio = ? AND fim = ? AND status = 'rascunho'
       ORDER BY versao DESC LIMIT 1 FOR UPDATE`, [p.setor_id, p.inicio, p.fim]);
    let id;
    let versao;
    if (rascunho) {
      id = rascunho.id;
      versao = rascunho.versao;
      await conn.query(
        `UPDATE escala_publicacao
         SET status = 'publicada', observacao = ?, publicada_por = ?, publicada_em = NOW()
         WHERE id = ?`, [observacao, req.usuario.id, id]);
      await conn.query('DELETE FROM escala_publicada_item WHERE publicacao_id = ?', [id]);
    } else {
      const [[ultima]] = await conn.query(
        'SELECT MAX(versao) AS versao FROM escala_publicacao WHERE setor_id = ? AND inicio = ? AND fim = ?',
        [p.setor_id, p.inicio, p.fim]);
      versao = Number(ultima?.versao || 0) + 1;
      const [r] = await conn.query(
        `INSERT INTO escala_publicacao
           (empresa_id, setor_id, inicio, fim, status, versao, observacao, criada_por, publicada_por, publicada_em)
         VALUES (?, ?, ?, ?, 'publicada', ?, ?, ?, ?, NOW())`,
        [req.usuario.empresa_id, p.setor_id, p.inicio, p.fim, versao, observacao,
          req.usuario.id, req.usuario.id]);
      id = r.insertId;
    }
    if (itens.length) {
      await conn.query(
        'INSERT INTO escala_publicada_item (publicacao_id, funcionario_id, data, turno_id, origem) VALUES ?',
        [itens.map(([fid, d, tid, origem]) => [id, fid, d, tid, origem])]);
    }
    await conn.commit();
    publicacao = { id, status: 'publicada', versao, setor: setor.nome, inicio: p.inicio, fim: p.fim };
  } catch (e) {
    await conn.rollback();
    throw e;
  } finally {
    conn.release();
  }
  await registrarAuditoria(req, {
    acao: 'escala_publicada', entidade: 'setor', entidade_id: p.setor_id,
    detalhes: { inicio: p.inicio, fim: p.fim, versao: publicacao.versao, observacao },
  });
  res.json({ ok: true, publicacao });
});

// ---------- exportação Excel (CSV) ----------
/**
 * Prepara uma célula do CSV: aspas quando tem ; ou quebra de linha, e uma
 * aspa simples na frente quando começa com =, +, - ou @ — sem isso, um
 * nome/motivo começando com "=" viraria FÓRMULA ao abrir no Excel
 * (injeção de fórmula em planilha).
 */
const csvCelula = (valor) => {
  let textoCelula = String(valor ?? '');
  if (/^[=+\-@\t\r]/.test(textoCelula)) textoCelula = `'${textoCelula}`;
  return /[";\n\r]/.test(textoCelula) ? `"${textoCelula.replace(/"/g, '""')}"` : textoCelula;
};

// GET /api/escala/exportar.csv — baixa a escala em CSV (abre no Excel).
// ?fonte=publicada exporta a versão congelada; sem isso, a efetiva atual.
router.get('/exportar.csv', async (req, res) => {
  const p = periodo(req, res); if (!p) return;
  const setor = await setorOu404(req, res, p.setor_id); if (!setor) return;
  const fonte = req.query.fonte === 'publicada' ? 'publicada' : 'atual';
  let linhas;

  if (fonte === 'publicada') {
    const [[pub]] = await db.query(
      `SELECT id, versao FROM escala_publicacao
       WHERE setor_id = ? AND inicio = ? AND fim = ? AND status = 'publicada'
       ORDER BY versao DESC LIMIT 1`, [p.setor_id, p.inicio, p.fim]);
    if (!pub) return res.status(404).json({ erro: 'Ainda não há escala publicada neste período' });
    const [rows] = await db.query(
      `SELECT f.nome, f.cargo, f.regime, DATE_FORMAT(i.data,'%Y-%m-%d') AS data,
              t.nome AS turno, TIME_FORMAT(t.hora_inicio,'%H:%i') AS hora_inicio,
              TIME_FORMAT(t.hora_fim,'%H:%i') AS hora_fim, i.origem
       FROM escala_publicada_item i
       JOIN funcionario f ON f.id = i.funcionario_id
       LEFT JOIN turno t ON t.id = i.turno_id
       WHERE i.publicacao_id = ? ORDER BY f.nome, i.data`, [pub.id]);
    linhas = rows.map((r) => ({ ...r, motivo: '' }));
  } else {
    const ctx = await carregar(p.setor_id, p.inicio, p.fim);
    if (!ctx.temEscala) return res.status(404).json({ erro: 'Ainda não há escala gerada neste período' });
    linhas = [];
    for (const f of [...ctx.funcs.values()].sort((a, b) => a.nome.localeCompare(b.nome, 'pt-BR'))) {
      for (const d of intervaloDatas(p.inicio, p.fim)) {
        const tid = ctx.turnoDe(f.id, d);
        const t = tid ? ctx.turnos.get(tid) : null;
        const hora = (h) => `${String(Math.floor(h) % 24).padStart(2, '0')}:${String(Math.round((h % 1) * 60)).padStart(2, '0')}`;
        linhas.push({
          nome: f.nome, cargo: f.cargo, regime: f.regime, data: d,
          turno: t ? t.nome : 'Folga',
          hora_inicio: t ? hora(t.ini) : '', hora_fim: t ? hora(t.fim) : '',
          origem: ctx.origem.get(`${f.id}|${d}`) || 'base',
          motivo: ctx.motivoFolga(f.id, d)?.detalhe || ctx.feriado(d)?.nome || '',
        });
      }
    }
  }

  const cabecalho = ['Funcionário', 'Cargo', 'Regime', 'Data', 'Dia da semana', 'Turno', 'Início', 'Fim', 'Origem', 'Motivo da folga / feriado'];
  const csv = '\uFEFF' + [cabecalho, ...linhas.map((l) => [
    l.nome, l.cargo || '', l.regime || '5x2', l.data.split('-').reverse().join('/'),
    DIAS_LONGOS[diaSemana(l.data)], l.turno || 'Folga', l.hora_inicio || '', l.hora_fim || '',
    l.origem || 'base', l.motivo || '',
  ])].map((linha) => linha.map(csvCelula).join(';')).join('\r\n');
  await registrarAuditoria(req, {
    acao: 'escala_exportada', entidade: 'setor', entidade_id: p.setor_id,
    detalhes: { inicio: p.inicio, fim: p.fim, fonte, linhas: linhas.length },
  });
  const nomeArquivo = `escala-${setor.nome.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, '-')}-${p.inicio}-a-${p.fim}-${fonte}.csv`;
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="${nomeArquivo}"`);
  res.send(csv);
});

module.exports = router;
