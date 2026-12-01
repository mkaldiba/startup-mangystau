require('dotenv').config();

const bcrypt = require('bcryptjs');
const db = require('../src/db/database');

async function main() {
  const name = String(process.env.ADMIN_NAME || '').trim();
  const email = String(process.env.ADMIN_EMAIL || '').trim().toLowerCase();
  const password = String(process.env.ADMIN_PASSWORD || '');

  if (name.length < 2 || name.length > 100) {
    throw new Error('ADMIN_NAME должен содержать от 2 до 100 символов.');
  }
  if (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    throw new Error('Укажите корректный ADMIN_EMAIL в локальном файле .env.');
  }
  if (password.length < 8 || Buffer.byteLength(password, 'utf8') > 72) {
    throw new Error('ADMIN_PASSWORD должен содержать от 8 до 72 байт.');
  }
  if (db.prepare('SELECT id FROM users WHERE email = ?').get(email)) {
    throw new Error('Пользователь с таким email уже существует; роль автоматически не менялась.');
  }

  const passwordHash = await bcrypt.hash(password, 12);
  db.prepare(`
    INSERT INTO users (name, email, password_hash, role)
    VALUES (?, ?, ?, 'admin')
  `).run(name, email, passwordHash);

  console.log(`Администратор ${email} создан.`);
}

main()
  .catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  })
  .finally(() => db.close());
