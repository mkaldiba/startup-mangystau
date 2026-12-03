const express = require('express');
const bcrypt = require('bcryptjs');
const db = require('../db/database');

const router = express.Router();
const findUserByEmail = db.prepare('SELECT * FROM users WHERE email = ?');
const findUserByPhone = db.prepare('SELECT * FROM users WHERE phone = ?');
const createUser = db.prepare(`
  INSERT INTO users (name, email, phone, password_hash)
  VALUES (@name, @email, @phone, @passwordHash)
`);

function cleanEmail(value) {
  return value.trim().toLowerCase();
}

function cleanPhone(value) {
  return value.replace(/[\s().-]/g, '');
}

function renderRegistration(res, values, error, status = 400) {
  return res.status(status).render('auth/register', {
    pageTitle: 'Тіркелу', values, error,
  });
}

function renderLogin(res, identifier, error, status = 400) {
  return res.status(status).render('auth/login', {
    pageTitle: 'Кіру', identifier, error, message: null,
  });
}

router.get('/register', (req, res) => {
  if (req.session.user) {
    return res.redirect(req.session.user.role === 'admin' ? '/admin' : '/profile');
  }

  renderRegistration(res, { name: '', email: '', phone: '' }, null, 200);
});

router.post('/register', async (req, res, next) => {
  const values = {
    name: String(req.body.name || '').trim(),
    email: String(req.body.email || '').trim(),
    phone: String(req.body.phone || '').trim(),
  };
  const password = String(req.body.password || '');
  const passwordConfirm = String(req.body.passwordConfirm || '');
  const email = values.email ? cleanEmail(values.email) : null;
  const phone = values.phone ? cleanPhone(values.phone) : null;

  if (values.name.length < 2 || values.name.length > 100) {
    return renderRegistration(res, values, 'Атыңыз 2 мен 100 таңба аралығында болуы керек.');
  }
  if (!email && !phone) {
    return renderRegistration(res, values, 'Email немесе телефон нөмірін енгізіңіз.');
  }
  if (email && (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))) {
    return renderRegistration(res, values, 'Email мекенжайын дұрыс енгізіңіз.');
  }
  if (phone && !/^\+?[0-9]{7,15}$/.test(phone)) {
    return renderRegistration(res, values, 'Телефон нөмірін ел кодымен, тек сандармен енгізіңіз.');
  }
  if (password.length < 8 || Buffer.byteLength(password, 'utf8') > 72) {
    return renderRegistration(res, values, 'Құпиясөз 8 таңбадан кем болмауы және 72 байттан аспауы керек.');
  }
  if (password !== passwordConfirm) {
    return renderRegistration(res, values, 'Құпиясөздер сәйкес келмейді.');
  }

  if ((email && findUserByEmail.get(email)) || (phone && findUserByPhone.get(phone))) {
    return renderRegistration(res, values, 'Бұл email немесе телефон нөмірі тіркелген.');
  }

  try {
    const passwordHash = await bcrypt.hash(password, 12);
    createUser.run({ name: values.name, email, phone, passwordHash });
    return res.redirect('/login?registered=1');
  } catch (error) {
    if (error.code === 'SQLITE_CONSTRAINT_UNIQUE') {
      return renderRegistration(res, values, 'Бұл email немесе телефон нөмірі тіркелген.');
    }
    next(error);
  }
});

router.get('/login', (req, res) => {
  if (req.session.user) {
    return res.redirect(req.session.user.role === 'admin' ? '/admin' : '/profile');
  }

  const message = req.query.registered === '1'
    ? 'Тіркелу сәтті аяқталды. Енді аккаунтыңызға кіре аласыз.'
    : null;
  res.render('auth/login', {
    pageTitle: 'Кіру', identifier: '', error: null, message,
  });
});

router.post('/login', async (req, res, next) => {
  const identifier = String(req.body.identifier || '').trim();
  const password = String(req.body.password || '');
  const normalized = identifier.includes('@')
    ? cleanEmail(identifier)
    : cleanPhone(identifier);
  const user = identifier.includes('@')
    ? findUserByEmail.get(normalized)
    : findUserByPhone.get(normalized);

  const passwordMatches = user ? await bcrypt.compare(password, user.password_hash) : false;
  if (!user || !passwordMatches || user.role !== 'user' || user.is_active !== 1) {
    return renderLogin(res, identifier, 'Деректер сәйкес келмейді. Email не телефон мен құпиясөзді тексеріңіз.', 401);
  }

  req.session.regenerate((error) => {
    if (error) return next(error);

    req.session.user = { id: user.id, name: user.name, role: user.role };
    req.session.save((saveError) => {
      if (saveError) return next(saveError);
      res.redirect('/profile');
    });
  });
});

router.post('/logout', (req, res, next) => {
  if (!req.session) return res.redirect('/');

  req.session.destroy((error) => {
    if (error) return next(error);
    res.clearCookie('connect.sid', { httpOnly: true, sameSite: 'lax' });
    res.redirect('/');
  });
});

module.exports = router;
