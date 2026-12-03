const express = require('express');
const bcrypt = require('bcryptjs');
const db = require('../db/database');
const { requireAdmin } = require('../middleware/auth');
const { notFound } = require('../utils/http-responses');

const router = express.Router();
const findUserByEmail = db.prepare('SELECT * FROM users WHERE email = ?');

function renderAdminLogin(res, email = '', error = null, status = 200) {
  return res.status(status).render('admin/login', {
    pageTitle: 'Әкімші ретінде кіру', email, error,
  });
}

router.get('/admin/login', (req, res) => {
  if (req.session.user) {
    return res.redirect(req.session.user.role === 'admin' ? '/admin' : '/profile');
  }
  renderAdminLogin(res);
});

router.post('/admin/login', async (req, res, next) => {
  const email = String(req.body.email || '').trim().toLowerCase();
  const password = String(req.body.password || '');
  const user = findUserByEmail.get(email);
  const passwordMatches = user ? await bcrypt.compare(password, user.password_hash) : false;

  if (!user || user.role !== 'admin' || user.is_active !== 1 || !passwordMatches) {
    return renderAdminLogin(res, email, 'Кіру деректері қате немесе әкімші құқығы жоқ.', 401);
  }

  req.session.regenerate((error) => {
    if (error) return next(error);

    req.session.user = { id: user.id, name: user.name, role: user.role };
    req.session.save((saveError) => {
      if (saveError) return next(saveError);
      res.redirect('/admin');
    });
  });
});

router.get('/admin', requireAdmin, (req, res) => {
  res.render('admin/dashboard', { pageTitle: 'Әкімші панелі' });
});

router.get('/admin/users', requireAdmin, (req, res) => {
  const query = String(req.query.q || '').trim().slice(0, 100);
  const requestedStatus = String(req.query.status || 'all');
  const status = ['all', 'active', 'blocked'].includes(requestedStatus) ? requestedStatus : 'all';
  const needle = query.toLocaleLowerCase('kk');
  let users = db.prepare(`
    SELECT id, name, email, phone, role, is_active, created_at
    FROM users
    ORDER BY CASE role WHEN 'admin' THEN 0 ELSE 1 END, created_at DESC, id DESC
  `).all();

  if (status !== 'all') {
    const active = status === 'active' ? 1 : 0;
    users = users.filter((user) => user.is_active === active);
  }
  if (needle) {
    users = users.filter((user) => [user.name, user.email, user.phone]
      .some((value) => String(value || '').toLocaleLowerCase('kk').includes(needle)));
  }

  const message = req.query.updated === 'blocked'
    ? 'Қолданушы аккаунты бұғатталды.'
    : req.query.updated === 'active'
      ? 'Қолданушы аккаунты қайта ашылды.'
      : null;
  const error = req.query.error === 'admin-protected'
    ? 'Әкімші аккаунтын бұл бөлімде өзгертуге болмайды.'
    : null;

  res.render('admin/users', {
    pageTitle: 'Қолданушыларды басқару', users, filters: { q: query, status }, message, error,
  });
});

router.post('/admin/users/:id/status', requireAdmin, (req, res, next) => {
  const id = Number(req.params.id);
  if (!Number.isSafeInteger(id) || id < 1) return notFound(res);

  const active = req.body.is_active === '1' ? 1 : req.body.is_active === '0' ? 0 : null;
  if (active === null) return notFound(res);

  const user = db.prepare('SELECT id, role FROM users WHERE id = ?').get(id);
  if (!user) return notFound(res);
  if (user.role !== 'user') return res.redirect('/admin/users?error=admin-protected');

  try {
    db.prepare("UPDATE users SET is_active = ? WHERE id = ? AND role = 'user'").run(active, id);
    res.redirect(`/admin/users?updated=${active ? 'active' : 'blocked'}`);
  } catch (error) {
    next(error);
  }
});

router.get('/admin/statistics', requireAdmin, (req, res) => {
  const statistics = db.prepare(`
    SELECT
      (SELECT COUNT(*) FROM users WHERE role = 'user') AS users,
      (SELECT COUNT(*) FROM users WHERE role = 'user' AND is_active = 1) AS active_users,
      (SELECT COUNT(*) FROM users WHERE role = 'user' AND is_active = 0) AS blocked_users,
      (SELECT COUNT(*) FROM startups) AS startups,
      (SELECT COUNT(*) FROM startups WHERE status = 'pending') AS pending_startups,
      (SELECT COUNT(*) FROM startups WHERE status = 'approved') AS approved_startups,
      (SELECT COUNT(*) FROM startups WHERE status = 'rejected') AS rejected_startups,
      (SELECT COUNT(DISTINCT buyer_id) FROM chats) AS chat_buyers,
      (SELECT COUNT(*) FROM chats) AS chats,
      (SELECT COUNT(DISTINCT sender_id) FROM proposals WHERE type = 'purchase') AS purchase_buyers,
      (SELECT COUNT(*) FROM proposals WHERE type = 'purchase') AS purchase_proposals,
      (SELECT COUNT(*) FROM proposals WHERE type = 'investment') AS investment_proposals
  `).get();

  res.render('admin/statistics', { pageTitle: 'Сайт статистикасы', statistics });
});

router.get('/admin/startups', requireAdmin, (req, res) => {
  const startups = db.prepare(`
    SELECT startups.*, users.name AS author_name
    FROM startups
    JOIN users ON users.id = startups.user_id
    WHERE startups.status = 'pending'
    ORDER BY startups.created_at ASC, startups.id ASC
  `).all();

  let message = null;
  if (req.query.reviewed === 'approved') message = 'Жоба мақұлданды.';
  if (req.query.reviewed === 'rejected') message = 'Жоба қабылданбады.';
  const error = req.query.error === 'already-reviewed'
    ? 'Бұл жоба бұрын қаралған немесе табылмады.'
    : null;

  res.render('admin/startups', {
    pageTitle: 'Жобаларды тексеру', startups, message, error,
  });
});

function reviewStartup(status) {
  return (req, res, next) => {
    const id = Number(req.params.id);
    if (!Number.isSafeInteger(id) || id < 1) return notFound(res);

    const note = status === 'rejected'
      ? String(req.body.rejection_note || '').trim().slice(0, 500) || null
      : null;
    try {
      const result = db.prepare(`
        UPDATE startups
        SET status = ?, rejection_note = ?, updated_at = CURRENT_TIMESTAMP
        WHERE id = ? AND status = 'pending'
      `).run(status, note, id);

      if (!result.changes) return res.redirect('/admin/startups?error=already-reviewed');
      res.redirect(`/admin/startups?reviewed=${status}`);
    } catch (error) {
      next(error);
    }
  };
}

router.post('/admin/startups/:id/approve', requireAdmin, reviewStartup('approved'));
router.post('/admin/startups/:id/reject', requireAdmin, reviewStartup('rejected'));

module.exports = router;
