const express = require('express');
const db = require('../db/database');
const { requireAdmin } = require('../middleware/auth');
const { notFound } = require('../utils/http-responses');

const router = express.Router();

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
