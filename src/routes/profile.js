const express = require('express');
const db = require('../db/database');
const { requireAuth } = require('../middleware/auth');

const router = express.Router();
const getUser = db.prepare(`
  SELECT id, name, email, phone, role, created_at
  FROM users WHERE id = ?
`);
const updateUser = db.prepare(`
  UPDATE users SET name = ?, email = ?, phone = ? WHERE id = ?
`);
const getUserStartups = db.prepare(`
  SELECT id, title, short_description, price_kzt, status, rejection_note, created_at, updated_at
  FROM startups WHERE user_id = ? ORDER BY created_at DESC, id DESC
`);

function getStatusMessage(query) {
  if (query.created === '1') return 'Стартап модерацияға жіберілді.';
  if (query.updated === '1') return 'Стартап жаңартылып, қайтадан модерацияға жіберілді.';
  if (query.saved === '1') return 'Профиль сақталды.';
  return null;
}

function cleanPhone(value) {
  return value.replace(/[\s().-]/g, '');
}

router.get('/profile', requireAuth, (req, res) => {
  const user = getUser.get(req.session.user.id);
  if (!user) {
    return req.session.destroy(() => res.redirect('/login'));
  }

  res.render('profile/index', {
    pageTitle: 'Жеке кабинет', user, error: null,
    startups: getUserStartups.all(user.id),
    message: getStatusMessage(req.query),
  });
});

router.post('/profile', requireAuth, (req, res) => {
  const user = getUser.get(req.session.user.id);
  if (!user) return res.redirect('/login');

  const values = {
    ...user,
    name: String(req.body.name || '').trim(),
    email: String(req.body.email || '').trim().toLowerCase() || null,
    phone: cleanPhone(String(req.body.phone || '').trim()) || null,
  };
  let error = null;

  if (values.name.length < 2 || values.name.length > 100) {
    error = 'Атыңыз 2 мен 100 таңба аралығында болуы керек.';
  } else if (!values.email && !values.phone) {
    error = 'Email немесе телефон нөмірінің кемінде біреуін қалдырыңыз.';
  } else if (values.email && (values.email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(values.email))) {
    error = 'Email мекенжайын дұрыс енгізіңіз.';
  } else if (values.phone && !/^\+?[0-9]{7,15}$/.test(values.phone)) {
    error = 'Телефон нөмірін ел кодымен, тек сандармен енгізіңіз.';
  } else if (values.email && db.prepare('SELECT id FROM users WHERE email = ? AND id <> ?').get(values.email, user.id)) {
    error = 'Бұл email басқа аккаунтта тіркелген.';
  } else if (values.phone && db.prepare('SELECT id FROM users WHERE phone = ? AND id <> ?').get(values.phone, user.id)) {
    error = 'Бұл телефон нөмірі басқа аккаунтта тіркелген.';
  }

  if (error) {
    return res.status(400).render('profile/index', {
      pageTitle: 'Жеке кабинет', user: values, startups: getUserStartups.all(user.id), error, message: null,
    });
  }

  try {
    updateUser.run(values.name, values.email, values.phone, user.id);
  } catch (updateError) {
    if (updateError.code === 'SQLITE_CONSTRAINT_UNIQUE') {
      return res.status(400).render('profile/index', {
        pageTitle: 'Жеке кабинет', user: values, startups: getUserStartups.all(user.id),
        error: 'Бұл email немесе телефон нөмірі басқа аккаунтта тіркелген.',
        message: null,
      });
    }
    throw updateError;
  }

  req.session.user.name = values.name;
  res.redirect('/profile?saved=1');
});

module.exports = router;
