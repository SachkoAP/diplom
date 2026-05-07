// Сервис для работы с SQLite
const Database = require('better-sqlite3');
const path = require('path');

class DatabaseService {
  constructor(dataDir) {
    this.dbPath = path.join(dataDir, 'rag.db');
    this.db = null;
  }

  /**
   * Инициализация БД: открытие и создание таблиц
   */
  init() {
    this.db = new Database(this.dbPath);
    
    // Включаем WAL режим для лучшей производительности
    this.db.pragma('journal_mode = WAL');
    
    this.createTables();
    console.log(`✅ SQLite database initialized: ${this.dbPath}`);
  }

  /**
   * Создание таблиц, если они не существуют
   */
  createTables() {
    this.db.exec(`
      -- Эмбеддинги (векторные представления чанков документов)
      CREATE TABLE IF NOT EXISTS embeddings (
        id TEXT PRIMARY KEY,
        doc_id TEXT NOT NULL,
        chunk_index INTEGER NOT NULL,
        text TEXT NOT NULL,
        embedding BLOB NOT NULL,
        metadata TEXT DEFAULT '{}',
        created_at INTEGER NOT NULL
      );

      -- Метаданные документов
      CREATE TABLE IF NOT EXISTS documents (
        id TEXT PRIMARY KEY,
        title TEXT NOT NULL,
        content TEXT NOT NULL,
        folder TEXT DEFAULT '/',
        file_type TEXT DEFAULT 'text',
        status TEXT DEFAULT 'draft',
        created_at INTEGER NOT NULL,
        updated_at INTEGER
      );

      -- Настройки приложения (key-value)
      CREATE TABLE IF NOT EXISTS settings (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL
      );

      -- Пользователи
      CREATE TABLE IF NOT EXISTS users (
        id TEXT PRIMARY KEY,
        created_at INTEGER NOT NULL
      );

      -- Сессии
      CREATE TABLE IF NOT EXISTS sessions (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL,
        type TEXT DEFAULT 'client',
        created_at INTEGER NOT NULL,
        last_activity INTEGER NOT NULL
      );

      -- Запросы/чаты
      CREATE TABLE IF NOT EXISTS requests (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL,
        title TEXT,
        color TEXT,
        support_requested INTEGER DEFAULT 0,
        created_at INTEGER NOT NULL
      );

      -- Сообщения в чатах
      CREATE TABLE IF NOT EXISTS messages (
        id TEXT PRIMARY KEY,
        request_id TEXT NOT NULL,
        role TEXT NOT NULL,
        content TEXT NOT NULL,
        timestamp INTEGER NOT NULL,
        quality_metrics TEXT,
        needs_escalation INTEGER DEFAULT 0,
        escalation_reason TEXT,
        FOREIGN KEY (request_id) REFERENCES requests(id)
      );

      -- Индексы для ускорения поиска
      CREATE INDEX IF NOT EXISTS idx_embeddings_doc_id ON embeddings(doc_id);
      CREATE INDEX IF NOT EXISTS idx_messages_request_id ON messages(request_id);
      CREATE INDEX IF NOT EXISTS idx_requests_user_id ON requests(user_id);
      CREATE INDEX IF NOT EXISTS idx_sessions_user_id ON sessions(user_id);
    `);
  }

  // ============= EMBEDDINGS =============

  /**
   * Сохранение эмбеддинга
   */
  saveEmbedding(id, docId, chunkIndex, text, embedding, metadata = {}) {
    const stmt = this.db.prepare(`
      INSERT OR REPLACE INTO embeddings (id, doc_id, chunk_index, text, embedding, metadata, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `);
    
    stmt.run(
      id,
      docId,
      chunkIndex,
      text,
      Buffer.from(new Float32Array(embedding).buffer),
      JSON.stringify(metadata),
      Date.now()
    );
  }

  /**
   * Загрузка всех эмбеддингов для поиска
   */
  loadAllEmbeddings() {
    const rows = this.db.prepare('SELECT id, doc_id, chunk_index, text, embedding, metadata FROM embeddings').all();
    
    return rows.map(row => ({
      id: row.id,
      docId: row.doc_id,
      chunkIndex: row.chunk_index,
      text: row.text,
      embedding: Array.from(new Float32Array(row.embedding.buffer, row.embedding.byteOffset, row.embedding.byteLength / 4)),
      metadata: JSON.parse(row.metadata || '{}')
    }));
  }

  /**
   * Удаление эмбеддингов по doc_id
   */
  deleteEmbeddingsByDocId(docId) {
    this.db.prepare('DELETE FROM embeddings WHERE doc_id = ?').run(docId);
  }

  /**
   * Получение количества эмбеддингов
   */
  getEmbeddingsCount() {
    const row = this.db.prepare('SELECT COUNT(*) as count FROM embeddings').get();
    return row.count;
  }

  // ============= DOCUMENTS =============

  /**
   * Сохранение всех документов (перезапись)
   */
  saveDocuments(documentsMap) {
    const deleteStmt = this.db.prepare('DELETE FROM documents');
    const insertStmt = this.db.prepare(`
      INSERT OR REPLACE INTO documents (id, title, content, folder, file_type, status, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `);

    const transaction = this.db.transaction((docs) => {
      deleteStmt.run();
      for (const doc of docs) {
        insertStmt.run(
          doc.id,
          doc.title,
          doc.content,
          doc.folder || '/',
          doc.file_type || 'text',
          doc.status || 'draft',
          doc.created_at || Date.now(),
          doc.updated_at || null
        );
      }
    });

    transaction(Array.from(documentsMap.values()));
  }

  /**
   * Загрузка всех документов
   */
  loadDocuments() {
    const rows = this.db.prepare('SELECT * FROM documents').all();
    return rows.map(row => ({
      id: row.id,
      title: row.title,
      content: row.content,
      folder: row.folder,
      file_type: row.file_type,
      status: row.status,
      created_at: row.created_at,
      updated_at: row.updated_at
    }));
  }

  // ============= SETTINGS =============

  /**
   * Сохранение настройки
   */
  saveSetting(key, value) {
    this.db.prepare('INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)').run(key, JSON.stringify(value));
  }

  /**
   * Загрузка настройки
   */
  loadSetting(key) {
    const row = this.db.prepare('SELECT value FROM settings WHERE key = ?').get(key);
    if (row) {
      try {
        return JSON.parse(row.value);
      } catch {
        return row.value;
      }
    }
    return null;
  }

  /**
   * Сохранение всех настроек
   */
  saveSettings(settings) {
    const stmt = this.db.prepare('INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)');
    const transaction = this.db.transaction((entries) => {
      for (const [key, value] of entries) {
        stmt.run(key, JSON.stringify(value));
      }
    });
    transaction(Object.entries(settings));
  }

  /**
   * Загрузка всех настроек
   */
  loadAllSettings() {
    const rows = this.db.prepare('SELECT * FROM settings').all();
    const settings = {};
    for (const row of rows) {
      try {
        settings[row.key] = JSON.parse(row.value);
      } catch {
        settings[row.key] = row.value;
      }
    }
    return settings;
  }

  // ============= USERS =============

  /**
   * Получение или создание пользователя
   */
  getOrCreateUser() {
    let user = this.db.prepare('SELECT * FROM users ORDER BY created_at ASC LIMIT 1').get();
    if (!user) {
      const { v4: uuidv4 } = require('uuid');
      const id = uuidv4();
      this.db.prepare('INSERT INTO users (id, created_at) VALUES (?, ?)').run(id, Date.now());
      user = { id, created_at: Date.now() };
    }
    return user;
  }

  // ============= SESSIONS =============

  /**
   * Проверка сессии
   */
  checkSession(userId, sessionId, type = 'client') {
    if (!sessionId) {
      return { valid: false, needs_new: true };
    }

    const session = this.db.prepare(
      'SELECT * FROM sessions WHERE id = ? AND user_id = ? AND type = ?'
    ).get(sessionId, userId, type);

    if (session) {
      // Обновляем активность
      this.db.prepare('UPDATE sessions SET last_activity = ? WHERE id = ?').run(Date.now(), sessionId);
      return { valid: true, session_id: sessionId };
    }

    // Создаём новую сессию
    const { v4: uuidv4 } = require('uuid');
    const newId = uuidv4();
    this.db.prepare(
      'INSERT INTO sessions (id, user_id, type, created_at, last_activity) VALUES (?, ?, ?, ?, ?)'
    ).run(newId, userId, type, Date.now(), Date.now());

    return { valid: true, session_id: newId, is_new: true };
  }

  /**
   * Обновление активности сессии
   */
  updateSessionActivity(sessionId) {
    if (sessionId) {
      this.db.prepare('UPDATE sessions SET last_activity = ? WHERE id = ?').run(Date.now(), sessionId);
    }
  }

  // ============= REQUESTS (CHATS) =============

  /**
   * Сохранение запроса/чата
   */
  saveRequest(userId, request) {
    // Сохраняем запрос
    this.db.prepare(`
      INSERT OR REPLACE INTO requests (id, user_id, title, color, support_requested, created_at)
      VALUES (?, ?, ?, ?, ?, ?)
    `).run(
      request.id,
      userId,
      request.title || null,
      request.color || null,
      request.support_requested ? 1 : 0,
      request.created_at
    );

    // Сохраняем сообщения
    if (request.messages && request.messages.length > 0) {
      const deleteStmt = this.db.prepare('DELETE FROM messages WHERE request_id = ?');
      const insertStmt = this.db.prepare(`
        INSERT OR REPLACE INTO messages (id, request_id, role, content, timestamp, quality_metrics, needs_escalation, escalation_reason)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      `);

      const transaction = this.db.transaction((messages) => {
        deleteStmt.run(request.id);
        for (const msg of messages) {
          insertStmt.run(
            msg.id,
            request.id,
            msg.role,
            msg.content,
            msg.timestamp,
            msg.quality_metrics ? JSON.stringify(msg.quality_metrics) : null,
            msg.needs_escalation ? 1 : 0,
            msg.escalation_reason || null
          );
        }
      });

      transaction(request.messages);
    }
  }

  /**
   * Загрузка запроса/чата
   */
  loadRequest(userId, requestId) {
    const request = this.db.prepare(
      'SELECT * FROM requests WHERE id = ? AND user_id = ?'
    ).get(requestId, userId);

    if (!request) {
      throw new Error('Запрос не найден');
    }

    const messages = this.db.prepare(
      'SELECT * FROM messages WHERE request_id = ? ORDER BY timestamp ASC'
    ).all(requestId);

    return {
      id: request.id,
      user_id: request.user_id,
      title: request.title,
      color: request.color,
      support_requested: !!request.support_requested,
      created_at: request.created_at,
      messages: messages.map(msg => ({
        id: msg.id,
        role: msg.role,
        content: msg.content,
        timestamp: msg.timestamp,
        quality_metrics: msg.quality_metrics ? JSON.parse(msg.quality_metrics) : undefined,
        needs_escalation: !!msg.needs_escalation,
        escalation_reason: msg.escalation_reason
      }))
    };
  }

  /**
   * Загрузка всех запросов пользователя
   */
  loadAllRequests(userId) {
    const requests = this.db.prepare(
      'SELECT * FROM requests WHERE user_id = ? ORDER BY created_at ASC'
    ).all(userId);

    return requests.map(request => {
      const messages = this.db.prepare(
        'SELECT * FROM messages WHERE request_id = ? ORDER BY timestamp ASC'
      ).all(request.id);

      return {
        id: request.id,
        user_id: request.user_id,
        title: request.title,
        color: request.color,
        support_requested: !!request.support_requested,
        created_at: request.created_at,
        messages: messages.map(msg => ({
          id: msg.id,
          role: msg.role,
          content: msg.content,
          timestamp: msg.timestamp,
          quality_metrics: msg.quality_metrics ? JSON.parse(msg.quality_metrics) : undefined,
          needs_escalation: !!msg.needs_escalation,
          escalation_reason: msg.escalation_reason
        }))
      };
    });
  }

  /**
   * Удаление запроса
   */
  deleteRequest(userId, requestId) {
    this.db.prepare('DELETE FROM messages WHERE request_id = ?').run(requestId);
    this.db.prepare('DELETE FROM requests WHERE id = ? AND user_id = ?').run(requestId, userId);
  }

  /**
   * Получение статистики
   */
  getStats(userId) {
    const totalRequests = this.db.prepare(
      'SELECT COUNT(*) as count FROM requests WHERE user_id = ?'
    ).get(userId);

    const totalMessages = this.db.prepare(
      'SELECT COUNT(*) as count FROM messages m JOIN requests r ON m.request_id = r.id WHERE r.user_id = ?'
    ).get(userId);

    return {
      total_requests: totalRequests.count,
      total_messages: totalMessages.count
    };
  }

  /**
   * Закрытие БД
   */
  close() {
    if (this.db) {
      this.db.close();
      this.db = null;
    }
  }
}

module.exports = DatabaseService;
