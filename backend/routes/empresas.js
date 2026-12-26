// Empresa de quem está logado.
//
// Não existe "listar empresas" nem "criar empresa" por aqui: cada conta
// pertence a uma empresa só, criada junto com o cadastro do primeiro
// usuário (POST /api/auth/registrar). Isso é parte do isolamento entre
// empresas: ninguém enxerga nem mexe na empresa dos outros.
const router = require('express').Router();
const db = require('../db');

// GET /api/empresas — devolve só a empresa de quem está logado (lista de 1).
router.get('/', async (req, res) => {
  const [rows] = await db.query('SELECT * FROM empresa WHERE id = ?', [req.usuario.empresa_id]);
  res.json(rows);
});

// POST /api/empresas — recusado de propósito (ver cabeçalho do arquivo).
router.post('/', async (req, res) => {
  res.status(403).json({ erro: 'Para criar outra empresa, saia e crie uma nova conta na tela de login.' });
});

module.exports = router;
