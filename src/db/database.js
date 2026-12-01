const fs = require('fs');
const path = require('path');
const Database = require('better-sqlite3');

const projectRoot = path.join(__dirname, '..', '..');
const databaseFile = path.resolve(
  projectRoot,
  process.env.DATABASE_FILE || 'data/startup-mangystau.sqlite',
);

fs.mkdirSync(path.dirname(databaseFile), { recursive: true });

const db = new Database(databaseFile);

// Внешние ключи защищают связи между пользователями, проектами и сообщениями.
db.pragma('foreign_keys = ON');
db.pragma('journal_mode = WAL');
db.pragma('busy_timeout = 5000');

const schemaVersion = db.pragma('user_version', { simple: true });

if (schemaVersion > 1) {
  throw new Error(`Версия базы данных ${schemaVersion} новее версии приложения.`);
}

if (schemaVersion === 0) {
  const createSchema = db.transaction(() => {
    db.exec(`
      CREATE TABLE users (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        name TEXT NOT NULL CHECK (length(trim(name)) BETWEEN 2 AND 100),
        email TEXT COLLATE NOCASE UNIQUE,
        phone TEXT UNIQUE,
        password_hash TEXT NOT NULL,
        role TEXT NOT NULL DEFAULT 'user' CHECK (role IN ('user', 'admin')),
        created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
        CHECK (email IS NOT NULL OR phone IS NOT NULL)
      );

      CREATE TABLE startups (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        title TEXT NOT NULL CHECK (length(trim(title)) BETWEEN 3 AND 120),
        short_description TEXT NOT NULL CHECK (length(trim(short_description)) BETWEEN 10 AND 300),
        description TEXT NOT NULL CHECK (length(trim(description)) BETWEEN 20 AND 10000),
        category TEXT NOT NULL CHECK (category IN (
          'IT және бағдарламалау',
          'Туризм',
          'Білім беру',
          'Экология',
          'Логистика',
          'Қызмет көрсету',
          'Өндіріс',
          'Ауыл шаруашылығы',
          'Креативті индустрия',
          'Медицина және әлеуметтік жобалар',
          'Басқа инновациялық жобалар'
        )),
        price_kzt INTEGER NOT NULL DEFAULT 0 CHECK (typeof(price_kzt) = 'integer' AND price_kzt >= 0),
        cover_path TEXT,
        document_path TEXT,
        status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected')),
        rejection_note TEXT,
        views_count INTEGER NOT NULL DEFAULT 0 CHECK (views_count >= 0),
        created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
        updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
      );

      CREATE TABLE chats (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        startup_id INTEGER NOT NULL REFERENCES startups(id) ON DELETE CASCADE,
        buyer_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        seller_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
        CHECK (buyer_id <> seller_id),
        UNIQUE (startup_id, buyer_id, seller_id)
      );

      CREATE TABLE messages (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        chat_id INTEGER NOT NULL REFERENCES chats(id) ON DELETE CASCADE,
        sender_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        body TEXT NOT NULL CHECK (length(trim(body)) BETWEEN 1 AND 5000),
        created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
        read_at TEXT
      );

      CREATE INDEX startups_status_created_idx ON startups(status, created_at DESC);
      CREATE INDEX startups_category_idx ON startups(category);
      CREATE INDEX startups_price_idx ON startups(price_kzt);
      CREATE INDEX startups_views_idx ON startups(views_count DESC);
      CREATE INDEX startups_user_idx ON startups(user_id);
      CREATE INDEX chats_buyer_idx ON chats(buyer_id, created_at DESC);
      CREATE INDEX chats_seller_idx ON chats(seller_id, created_at DESC);
      CREATE INDEX messages_chat_created_idx ON messages(chat_id, created_at);
      CREATE INDEX messages_chat_unread_idx ON messages(chat_id, read_at);

      CREATE TRIGGER chats_seller_must_own_startup
      BEFORE INSERT ON chats
      FOR EACH ROW
      WHEN NOT EXISTS (
        SELECT 1 FROM startups
        WHERE id = NEW.startup_id AND user_id = NEW.seller_id
      )
      BEGIN
        SELECT RAISE(ABORT, 'seller must own the startup');
      END;
    `);

    db.pragma('user_version = 1');
  });

  createSchema();
}

module.exports = db;
