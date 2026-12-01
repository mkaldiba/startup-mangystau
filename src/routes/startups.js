const express = require('express');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const multer = require('multer');
const db = require('../db/database');
const { requireAuth } = require('../middleware/auth');
const categories = require('../constants/startup-categories');
const { notFound } = require('../utils/http-responses');

const router = express.Router();
const projectRoot = path.join(__dirname, '..', '..');
const coverDirectory = path.join(projectRoot, 'uploads', 'startups', 'covers');
const documentDirectory = path.join(projectRoot, 'uploads', 'startups', 'documents');
fs.mkdirSync(coverDirectory, { recursive: true });
fs.mkdirSync(documentDirectory, { recursive: true });

const allowedFiles = {
  cover: {
    '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg',
    '.png': 'image/png', '.webp': 'image/webp',
  },
  document: { '.pdf': 'application/pdf' },
};

const storage = multer.diskStorage({
  destination(req, file, callback) {
    callback(null, file.fieldname === 'cover' ? coverDirectory : documentDirectory);
  },
  filename(req, file, callback) {
    callback(null, `${crypto.randomUUID()}${path.extname(file.originalname).toLowerCase()}`);
  },
});

const upload = multer({
  storage,
  limits: { fileSize: 10 * 1024 * 1024, files: 2, fields: 12, fieldSize: 40 * 1024, fieldNameSize: 50 },
  fileFilter(req, file, callback) {
    const extension = path.extname(file.originalname).toLowerCase();
    const expectedMime = allowedFiles[file.fieldname]?.[extension];
    if (!expectedMime || file.mimetype !== expectedMime) {
      return callback(new Error('Жүктелетін файлдың түрі рұқсат етілмеген.'));
    }
    callback(null, true);
  },
});

function uploadedFiles(req) {
  return Object.values(req.files || {}).flat();
}

function removeFiles(files) {
  for (const file of files) {
    fs.promises.unlink(file.path).catch((error) => {
      if (error.code !== 'ENOENT') console.error('Жүктелген уақытша файлды өшіру мүмкін болмады:', error);
    });
  }
}

function parseUploads(req, res, next) {
  upload.fields([
    { name: 'cover', maxCount: 1 },
    { name: 'document', maxCount: 1 },
  ])(req, res, (error) => {
    if (!error) return next();

    removeFiles(uploadedFiles(req));
    req.uploadError = error instanceof multer.MulterError
      ? 'Файлды жүктеу шегінен асты немесе рұқсат етілген өрістерге сәйкес емес.'
      : error.message;
    next();
  });
}

function hasExpectedSignature(file, type) {
  const descriptor = fs.openSync(file.path, 'r');
  const header = Buffer.alloc(12);
  let bytesRead;
  try {
    bytesRead = fs.readSync(descriptor, header, 0, header.length, 0);
  } finally {
    fs.closeSync(descriptor);
  }

  if (type === 'cover') {
    return (header[0] === 0xff && header[1] === 0xd8 && header[2] === 0xff)
      || header.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))
      || (header.toString('ascii', 0, 4) === 'RIFF' && header.toString('ascii', 8, 12) === 'WEBP');
  }

  return bytesRead >= 5 && header.toString('ascii', 0, 5) === '%PDF-';
}

function getFormValues(body = {}) {
  return {
    title: String(body.title || '').trim(),
    short_description: String(body.short_description || '').trim(),
    description: String(body.description || '').trim(),
    category: String(body.category || ''),
    price_kzt: String(body.price_kzt ?? ''),
  };
}

function validateStartup(values, files, existingStartup = null) {
  if (values.title.length < 3 || values.title.length > 120) return 'Жоба атауы 3 пен 120 таңба аралығында болуы керек.';
  if (values.short_description.length < 10 || values.short_description.length > 300) return 'Қысқаша сипаттама 10 бен 300 таңба аралығында болуы керек.';
  if (values.description.length < 20 || values.description.length > 10000) return 'Толық сипаттама 20 мен 10 000 таңба аралығында болуы керек.';
  if (!categories.includes(values.category)) return 'Тізімнен жобаның санатын таңдаңыз.';

  const price = Number(values.price_kzt);
  if (!/^\d+$/.test(values.price_kzt) || !Number.isSafeInteger(price) || price < 0) {
    return 'Бағасын бүтін теңгемен, нөлден бастап енгізіңіз.';
  }

  const cover = files.find((file) => file.fieldname === 'cover');
  const document = files.find((file) => file.fieldname === 'document');
  if (!cover && !existingStartup) return 'Жобаның мұқаба суретін жүктеңіз.';
  if (cover && cover.size > 5 * 1024 * 1024) return 'Мұқаба суретінің көлемі 5 МБ-тан аспауы керек.';
  if (cover && !hasExpectedSignature(cover, 'cover')) return 'Мұқаба файлының ішкі форматы сәйкес емес.';
  if (document && !hasExpectedSignature(document, 'document')) return 'Құжат PDF форматында болуы керек.';
  return null;
}

function renderForm(res, startup, error, status = 400) {
  return res.status(status).render('startups/form', {
    pageTitle: startup.id ? 'Стартапты өңдеу' : 'Стартап қосу',
    startup,
    categories,
    error,
  });
}

function findOwnedStartup(id, userId) {
  if (!Number.isSafeInteger(id) || id < 1) return undefined;
  return db.prepare('SELECT * FROM startups WHERE id = ? AND user_id = ?').get(id, userId);
}

function getFileRecord(id) {
  if (!Number.isSafeInteger(id) || id < 1) return undefined;
  return db.prepare('SELECT id, user_id, status, cover_path, document_path FROM startups WHERE id = ?').get(id);
}

function sendProtectedFile(req, res, next, field, directory, asDownload) {
  const startup = getFileRecord(Number(req.params.id));
  if (!startup || !startup[field]) return notFound(res);

  const isOwner = req.session.user?.id === startup.user_id;
  const isAdmin = req.session.user?.role === 'admin';
  if (startup.status !== 'approved' && !isOwner && !isAdmin) return notFound(res);

  const filename = path.basename(startup[field]);
  const filePath = path.join(directory, filename);
  if (asDownload) return res.download(filePath, (error) => error && next(error));
  return res.sendFile(filePath, (error) => error && next(error));
}

router.get('/startups/new', requireAuth, (req, res) => {
  renderForm(res, getFormValues(), null, 200);
});

router.post('/startups', requireAuth, parseUploads, (req, res, next) => {
  const values = getFormValues(req.body);
  const files = uploadedFiles(req);
  const error = req.uploadError || validateStartup(values, files);
  if (error) {
    removeFiles(files);
    return renderForm(res, values, error);
  }

  const cover = files.find((file) => file.fieldname === 'cover');
  const document = files.find((file) => file.fieldname === 'document');
  try {
    db.prepare(`
      INSERT INTO startups (user_id, title, short_description, description, category, price_kzt, cover_path, document_path)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      req.session.user.id, values.title, values.short_description, values.description,
      values.category, Number(values.price_kzt), cover.filename, document?.filename || null,
    );
    res.redirect('/profile?created=1');
  } catch (insertError) {
    removeFiles(files);
    next(insertError);
  }
});

router.get('/startups/:id/edit', requireAuth, (req, res) => {
  const startup = findOwnedStartup(Number(req.params.id), req.session.user.id);
  if (!startup) return notFound(res);
  renderForm(res, startup, null, 200);
});

router.post('/startups/:id/edit', requireAuth, parseUploads, (req, res, next) => {
  const startup = findOwnedStartup(Number(req.params.id), req.session.user.id);
  const files = uploadedFiles(req);
  if (!startup) {
    removeFiles(files);
    return notFound(res);
  }

  const values = { ...startup, ...getFormValues(req.body), id: startup.id };
  const error = req.uploadError || validateStartup(values, files, startup);
  if (error) {
    removeFiles(files);
    return renderForm(res, values, error);
  }

  const cover = files.find((file) => file.fieldname === 'cover');
  const document = files.find((file) => file.fieldname === 'document');
  const nextCover = cover?.filename || startup.cover_path;
  const nextDocument = document?.filename || startup.document_path;
  try {
    const result = db.prepare(`
      UPDATE startups
      SET title = ?, short_description = ?, description = ?, category = ?, price_kzt = ?,
          cover_path = ?, document_path = ?, status = 'pending', rejection_note = NULL,
          updated_at = CURRENT_TIMESTAMP
      WHERE id = ? AND user_id = ?
    `).run(
      values.title, values.short_description, values.description, values.category,
      Number(values.price_kzt), nextCover, nextDocument, startup.id, req.session.user.id,
    );
    if (!result.changes) {
      removeFiles(files);
      return notFound(res);
    }
    if (cover && startup.cover_path) removeFiles([{ path: path.join(coverDirectory, startup.cover_path) }]);
    if (document && startup.document_path) removeFiles([{ path: path.join(documentDirectory, startup.document_path) }]);
    res.redirect('/profile?updated=1');
  } catch (updateError) {
    removeFiles(files);
    next(updateError);
  }
});

router.get('/startups/:id/cover', (req, res, next) => {
  sendProtectedFile(req, res, next, 'cover_path', coverDirectory, false);
});

router.get('/startups/:id/document', requireAuth, (req, res, next) => {
  const startup = getFileRecord(Number(req.params.id));
  if (!startup || (req.session.user.id !== startup.user_id && req.session.user.role !== 'admin')) {
    return notFound(res);
  }
  sendProtectedFile(req, res, next, 'document_path', documentDirectory, true);
});

module.exports = router;
