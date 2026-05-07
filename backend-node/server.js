// RAG Консультант - Node.js Backend с постоянным хранилищем
const express = require('express');
const cors = require('cors');
const path = require('path');
const multer = require('multer');
const nodemailer = require('nodemailer');

const config = require('./config');
const OllamaService = require('./services/ollamaService');
const VectorDbService = require('./services/vectorDbService');
const DatabaseService = require('./services/databaseService');
const UrlParserService = require('./services/urlParserService');
const FileParserService = require('./services/fileParserService');
const QualityService = require('./services/qualityService');
const AnalyticsService = require('./services/analyticsService');

const app = express();

// 12 пастельных цветов из палитры Excel (Accent 40% и 60%)
const EXCEL_PASTEL_COLORS = [
  '#BDD7EE', '#FCE4D6', '#E2EFDA', '#FFF2CC',
  '#E2D9F3', '#DEEAF1', '#F8CBAD', '#C6EFCE',
  '#FFEB9C', '#D6DCE4', '#FCE4EC', '#D1F2EB'
];

// Настройка multer для загрузки файлов
const upload = multer({ 
  storage: multer.memoryStorage(),
  limits: { fileSize: 50 * 1024 * 1024 } // 50MB макс
});

// Middleware
app.use(cors({ origin: config.CORS_ORIGINS }));
app.use(express.json({ limit: '50mb' }));
app.use(express.urlencoded({ limit: '50mb', extended: true }));
app.use('/static', express.static(path.join(__dirname, '..', 'frontend')));
app.use('/frontend2', express.static(path.join(__dirname, '..', 'frontend2')));
app.use(express.static(path.join(__dirname, '..', 'frontend2')));

// Обработка ошибки PayloadTooLarge
app.use((err, req, res, next) => {
  if (err.type === 'entity.too.large') {
    console.error(`❌ PayloadTooLargeError: ${err.message}`);
    return res.status(413).json({ 
      error: 'Слишком большой размер данных. Максимальный размер: 50 МБ.' 
    });
  }
  next(err);
});

// Инициализация сервисов
const ollamaService = new OllamaService(config);
const vectorDbService = new VectorDbService();
const databaseService = new DatabaseService(config.DATA_DIR);
const urlParserService = new UrlParserService();
const fileParserService = new FileParserService();
const qualityService = new QualityService();
const analyticsService = new AnalyticsService(config.DATA_DIR);

// Пользователь
let currentUser = null;

// In-memory хранилища
const documents = new Map();

// Глобальные настройки
let appSettings = {
  llm_model: config.DEFAULT_LLM_MODEL,
  embedding_model: config.DEFAULT_EMBEDDING_MODEL,
  system_prompt: config.DEFAULT_SYSTEM_PROMPT,
  chunk_size: config.CHUNK_SIZE,
  chunk_overlap: config.CHUNK_OVERLAP,
  top_k_results: config.TOP_K_RESULTS,
  similarity_threshold_high: config.SIMILARITY_THRESHOLD_HIGH,
  similarity_threshold_medium: config.SIMILARITY_THRESHOLD_MEDIUM,
  confidence_threshold: config.CONFIDENCE_THRESHOLD,
  // Email настройки для обращений в поддержку
  smtp_host: 'smtp.mail.ru',
  smtp_port: 465,
  smtp_secure: true,
  smtp_user: '',
  smtp_password: '',
  support_email_to: 'gk.aledar@mail.ru'
};

// Инициализация при запуске
async function initializeServer() {
  // Инициализируем SQLite
  databaseService.init();
  
  // Подключаем DatabaseService к VectorDbService
  vectorDbService.setDatabaseService(databaseService);
  
  // Загружаем эмбеддинги из SQLite в кэш VectorDbService
  vectorDbService.loadFromDatabase();
  
  await analyticsService.init();
  
  currentUser = databaseService.getOrCreateUser();
  console.log(`👤 Current user: ${currentUser.id}`);
  
  // Загружаем сохраненные настройки из SQLite
  const savedSettings = databaseService.loadAllSettings();
  if (savedSettings && Object.keys(savedSettings).length > 0) {
    appSettings = { ...appSettings, ...savedSettings };
    ollamaService.updateModels(appSettings.llm_model, appSettings.embedding_model);
    console.log('✅ Settings loaded from SQLite');
  }
  
  // Загружаем документы из SQLite
  const savedDocuments = databaseService.loadDocuments();
  if (savedDocuments && savedDocuments.length > 0) {
    savedDocuments.forEach(doc => documents.set(doc.id, doc));
    console.log(`✅ Loaded ${savedDocuments.length} documents from SQLite`);
  }
  
  // Диагностика: сколько эмбеддингов в БД
  const embeddingsCount = databaseService.getEmbeddingsCount();
  console.log(`📊 Vector DB: ${embeddingsCount} embeddings in SQLite`);
}

// Вспомогательные функции
function chunkText(text, chunkSize = 800, overlap = 200) {
  const chunks = [];
  let start = 0;
  
  while (start < text.length) {
    const end = Math.min(start + chunkSize, text.length);
    chunks.push(text.substring(start, end));
    start = end - overlap;
    
    if (start >= text.length - overlap) break;
  }
  
  return chunks;
}

// ============= CLIENT API =============

app.get('/', (req, res) => {
  res.sendFile(path.join(__dirname, '..', 'frontend2', 'client.html'));
});

app.get('/admin', (req, res) => {
    res.sendFile(path.join(__dirname, '..', 'frontend', 'admin.html'));
});

app.get('/quality-analytics', (req, res) => {
    res.sendFile(path.join(__dirname, '..', 'frontend', 'quality-analytics.html'));
});

// ============= STANDALONE PAGES (со встроенными CSS и JS) =============

// Клиентская страница (новый интерфейс frontend2)
// При доступе через 1С-прокси инжектируем <base> с реальным IP Node.js сервера,
// чтобы браузер грузил assets/css/js напрямую с Node.js, а не через 1С.
app.get('/standalone/client', (req, res) => {
  try {
    const fs = require('fs');
    let html = fs.readFileSync(path.join(__dirname, '..', 'frontend2', 'client.html'), 'utf8');

    // Определяем базовый URL Node.js сервера для браузера.
    // Приоритет: 1) config.EXTERNAL_SERVER_URL, 2) авто-определение по сокету (может дать 127.0.0.1 за прокси!)
    let baseUrl;
    if (config.EXTERNAL_SERVER_URL) {
      baseUrl = config.EXTERNAL_SERVER_URL.replace(/\/$/, '') + '/';
    } else {
      const rawIp = req.socket.localAddress || '127.0.0.1';
      const serverIp = rawIp.replace(/^::ffff:/, ''); // убираем IPv6-prefix
      baseUrl = `http://${serverIp}:${config.PORT}/`;
      console.warn(`⚠️  EXTERNAL_SERVER_URL не задан! baseUrl = ${baseUrl} — браузер может не найти assets. Задайте EXTERNAL_SERVER_URL в config.js`);
    }

    // 1. <base> — все относительные URLs (assets/, js/) → Node.js сервер
    html = html.replace('<head>', `<head>\n    <base href="${baseUrl}">`);

    // 2. API_BASE_URL для client.js — запросы к /api/... тоже на Node.js
    html = html.replace(
      '<!-- Client JS -->',
      `<script>window.API_BASE_URL = '${baseUrl.slice(0, -1)}';</script>\n    <!-- Client JS -->`
    );

    // Запрет кэширования — браузер и прокси всегда получают свежую версию
    res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
    res.setHeader('Pragma', 'no-cache');
    res.setHeader('Expires', '0');
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.send(html);
  } catch (error) {
    console.error('Ошибка генерации standalone client:', error);
    // Fallback — отдаём файл напрямую
    res.sendFile(path.join(__dirname, '..', 'frontend2', 'client.html'));
  }
});

// Админка со встроенными стилями и скриптами
app.get('/standalone/admin', (req, res) => {
  try {
    const fs = require('fs');
    
    let html = fs.readFileSync(path.join(__dirname, '..', 'frontend', 'admin.html'), 'utf8');
    const css = fs.readFileSync(path.join(__dirname, '..', 'frontend', 'css', 'admin.css'), 'utf8');
    const js = fs.readFileSync(path.join(__dirname, '..', 'frontend', 'js', 'admin.js'), 'utf8');
    
    // Встраиваем CSS
    html = html.replace(
      /<link rel="stylesheet" type="text\/css" href="\/static\/css\/admin\.css">/g,
      `<style>\n${css}\n</style>`
    );
    
    // Добавляем polyfill для btoa/atob с поддержкой кириллицы (для админки)
    const polyfillScript = `
// Polyfill для btoa/atob с поддержкой Unicode (кириллицы)
(function() {
  function utf8_to_b64(str) {
    try {
      return btoa(unescape(encodeURIComponent(str)));
    } catch (e) {
      console.warn('btoa Unicode fallback failed:', e);
      return '';
    }
  }
  
  function b64_to_utf8(str) {
    try {
      return decodeURIComponent(escape(atob(str)));
    } catch (e) {
      console.warn('atob Unicode fallback failed:', e);
      return '';
    }
  }
  
  // Перехватываем оригинальные функции
  if (typeof window !== 'undefined') {
    window.btoaUnicode = utf8_to_b64;
    window.atobUnicode = b64_to_utf8;
    
    // Заменяем стандартные функции на Unicode-совместимые
    const originalBtoa = window.btoa;
    const originalAtob = window.atob;
    
    window.btoa = function(str) {
      try {
        return originalBtoa(str);
      } catch (e) {
        console.warn('btoa Latin1 failed, using Unicode:', e.message);
        return utf8_to_b64(str);
      }
    };
    
    window.atob = function(str) {
      try {
        return originalAtob(str);
      } catch (e) {
        console.warn('atob failed, using Unicode fallback:', e.message);
        return b64_to_utf8(str);
      }
    };
    
    // Дополнительные исправления для 1С
    // Замена потенциально проблемных методов
    if (typeof TextEncoder === 'undefined') {
      window.TextEncoder = function() {
        this.encode = function(str) {
          const utf8 = [];
          for (let i = 0; i < str.length; i++) {
            const code = str.charCodeAt(i);
            if (code < 0x80) {
              utf8.push(code);
            } else if (code < 0x800) {
              utf8.push(0xc0 | (code >> 6), 0x80 | (code & 0x3f));
            } else {
              utf8.push(0xe0 | (code >> 12), 0x80 | ((code >> 6) & 0x3f), 0x80 | (code & 0x3f));
            }
          }
          return new Uint8Array(utf8);
        };
      };
    }
    
    // Исправление для проблемных String методы с кириллицей
    if (!String.prototype.padStart) {
      String.prototype.padStart = function(targetLength, padString) {
        targetLength = Math.floor(targetLength) || 0;
        if (targetLength < this.length) return String(this);
        padString = padString ? String(padString) : ' ';
        const pad = targetLength - this.length;
        return padString.repeat(Math.ceil(pad / padString.length)).slice(0, pad) + String(this);
      };
    }
  }
})();

// Polyfill для кодирования URL с кириллицей  
if (typeof encodeURIComponent !== 'undefined') {
  window.encodeRussian = function(str) {
    try {
      return encodeURIComponent(str).replace(/%20/g, '+');
    } catch (e) {
      console.warn('encodeURIComponent failed:', e);
      return str;
    }
  };
}

// Console fallback для старых браузеров 1С
if (typeof console === 'undefined') {
  window.console = {
    log: function() {},
    warn: function() {},
    error: function() {},
    info: function() {},
    debug: function() {}
  };
}
`;

    // Встраиваем JS с polyfill
    html = html.replace(
      /<script src="\/static\/js\/admin\.js"><\/script>/g,
      `<script>\n${polyfillScript}\n${js}\n</script>`
    );
    
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.send(html);
    
  } catch (error) {
    console.error('Ошибка генерации standalone admin:', error);
    res.status(500).send('Ошибка генерации страницы');
  }
});

// Проверка сессии
app.post('/api/auth/check-session', async (req, res) => {
  try {
    const { session_id, type = 'client' } = req.body;
    
    if (!currentUser) {
      return res.status(500).json({ error: 'User not initialized' });
    }
    
    const result = databaseService.checkSession(currentUser.id, session_id, type);
    res.json(result);
  } catch (error) {
    console.error('Ошибка проверки сессии:', error);
    res.status(500).json({ error: error.message });
  }
});

// Отправка сообщения
app.post('/api/chat/message', async (req, res) => {
  try {
    const { message, request_id, session_id } = req.body;
    
    if (!currentUser) {
      return res.status(500).json({ error: 'User not initialized' });
    }
    
    // Обновляем активность сессии
    databaseService.updateSessionActivity(session_id);
    
    let request;
    
    // Если есть request_id - загружаем существующий запрос
    if (request_id) {
      request = databaseService.loadRequest(currentUser.id, request_id);
    } else {
      // Создаем новый запрос БЕЗ темы (тема появится после первого ответа AI)
      const existingRequests = databaseService.loadAllRequests(currentUser.id);
      const colorIndex = existingRequests.length % EXCEL_PASTEL_COLORS.length;
      request = {
        id: require('uuid').v4(),
        user_id: currentUser.id,
        title: null,  // Тема будет присвоена позже
        color: EXCEL_PASTEL_COLORS[colorIndex],
        created_at: Date.now(),
        messages: []
      };
    }
    
    // Добавляем сообщение пользователя
    const userMessage = {
      id: require('uuid').v4(),
      role: 'user',
      content: message,
      timestamp: Date.now()
    };
    request.messages.push(userMessage);
    
    // Формируем историю
    const history = request.messages.slice(-10).map(m => ({
      role: m.role,
      content: m.content
    }));
    
    // Поиск в векторной БД
    const queryEmbedding = await ollamaService.createEmbedding(message);
    const searchResults = queryEmbedding ? 
      await vectorDbService.search(queryEmbedding, appSettings.top_k_results) : [];
    
    const maxSimilarity = searchResults.length > 0 ? searchResults[0].score : 0;
    
    let answer;
    let usedRag = false;
    
    // Умная маршрутизация
    let context = '';
    if (maxSimilarity > appSettings.similarity_threshold_high) {
      // Высокая релевантность - используем RAG
      context = searchResults.slice(0, 3).map((r, i) => 
        `[Документ ${i + 1}]\n${r.document}`
      ).join('\n\n');
      
      const ragPrompt = `Используя предоставленный контекст, ответь на вопрос пользователя.

Контекст из базы знаний:
${context}

Правила:
1. Отвечай на основе предоставленного контекста
2. Если контекст не содержит полного ответа, скажи об этом
3. Не выдумывай информацию
4. Отвечай четко и по существу

Вопрос: ${message}

Ответ:`;

      answer = await ollamaService.generateResponse([
        { role: 'system', content: appSettings.system_prompt },
        { role: 'user', content: ragPrompt }
      ]);
      usedRag = true;
    } else {
      // Прямой ответ
      answer = await ollamaService.generateResponse([
        { role: 'system', content: appSettings.system_prompt },
        ...history
      ]);
    }
    
    // ===== НОВОЕ: Оценка качества ответа =====
    const qualityEvaluation = qualityService.evaluateMessage(
      answer,
      context,
      maxSimilarity,
      usedRag,
      request.messages
    );
    
    // Добавляем ответ ассистента с метриками качества
    const assistantMessage = {
      id: require('uuid').v4(),
      role: 'assistant',
      content: answer,
      timestamp: Date.now(),
      quality_metrics: qualityEvaluation.quality_metrics,
      needs_escalation: qualityEvaluation.needs_escalation,
      escalation_reason: qualityEvaluation.escalation_reason
    };
    request.messages.push(assistantMessage);
    
    // Добавляем в статистику
    await analyticsService.addMessage({
      quality_metrics: qualityEvaluation.quality_metrics,
      used_rag: usedRag,
      search_results: searchResults,
      question: message
    });
    
    // Если требуется эскалация
    if (qualityEvaluation.needs_escalation) {
      await analyticsService.addEscalation(
        qualityEvaluation.escalation_reason,
        qualityEvaluation.escalation_severity,
        qualityEvaluation.quality_metrics
      );
    }
    
    // Генерируем тему после первого ответа (если темы еще нет)
    if (!request.title && request.messages.length === 2) {
      // Генерируем тему на основе первого вопроса пользователя
      request.title = await ollamaService.generateTitle(message);
    }
    
    // СОХРАНЯЕМ В ФАЙЛ (real-time!)
    databaseService.saveRequest(currentUser.id, request);
    
    res.json({
      request_id: request.id,
      title: request.title,
      color: request.color,
      user_message: userMessage,
      assistant_message: assistantMessage,
      used_rag: usedRag,
      similarity_score: maxSimilarity
    });
    
  } catch (error) {
    console.error('Ошибка отправки сообщения:', error);
    res.status(500).json({ error: error.message });
  }
});

// Получение списка запросов
app.get('/api/chat/sessions', async (req, res) => {
  try {
    if (!currentUser) {
      return res.status(500).json({ error: 'User not initialized' });
    }
    
    const requests = databaseService.loadAllRequests(currentUser.id);
    
    // Сортируем по дате (старые сначала — для стабильного fallback-индекса)
    const sorted = [...requests].sort((a, b) => a.created_at - b.created_at);
    
    const sessions = sorted.map((r, index) => ({
      id: r.id,
      title: r.title || 'Без темы',
      created_at: r.created_at,
      // color сохранён в задаче; для старых задач — fallback по индексу
      color: r.color || EXCEL_PASTEL_COLORS[index % EXCEL_PASTEL_COLORS.length],
      support_requested: r.support_requested || false,
      last_message: r.messages[r.messages.length - 1]?.content || ''
    }));
    
    res.json(sessions);
  } catch (error) {
    console.error('Ошибка загрузки запросов:', error);
    res.status(500).json({ error: error.message });
  }
});

// Получение истории запроса
app.get('/api/chat/history/:request_id', async (req, res) => {
  try {
    if (!currentUser) {
      return res.status(500).json({ error: 'User not initialized' });
    }
    
    const request = databaseService.loadRequest(currentUser.id, req.params.request_id);
    res.json(request.messages);
  } catch (error) {
    console.error('Ошибка загрузки истории:', error);
    res.status(404).json({ error: 'Запрос не найден' });
  }
});

// Удаление запроса
app.delete('/api/chat/session/:request_id', async (req, res) => {
  try {
    if (!currentUser) {
      return res.status(500).json({ error: 'User not initialized' });
    }
    
    databaseService.deleteRequest(currentUser.id, req.params.request_id);
    res.json({ success: true });
  } catch (error) {
    console.error('Ошибка удаления запроса:', error);
    res.status(500).json({ error: error.message });
  }
});

// ============= SUPPORT API =============

// Создание обращения в поддержку
app.post('/api/support/create-request', async (req, res) => {
  try {
    const { subject, message, request_id, session_id } = req.body;
    
    if (!subject || !message) {
      return res.status(400).json({ error: 'Subject and message are required' });
    }
    
    // Сохраняем флаг support_requested в задаче
    if (request_id && currentUser) {
      try {
        const supportedRequest = databaseService.loadRequest(currentUser.id, request_id);
        supportedRequest.support_requested = true;
        databaseService.saveRequest(currentUser.id, supportedRequest);
      } catch(e) {
        console.warn('Could not save support_requested flag:', e.message);
      }
    }

    // Проверяем настройки email
    if (!appSettings.smtp_user || !appSettings.smtp_password) {
      // Если настройки не заданы - сохраняем в файл
      const fs = require('fs').promises;
      const emailContent = `
От: RAG Консультант
Кому: ${appSettings.support_email_to || 'gk.aledar@mail.ru'}
Тема: [RAG Support] ${subject}
Дата: ${new Date().toLocaleString('ru-RU')}

${message}

---
Request ID: ${request_id}
Session ID: ${session_id}
`;
      
      const emailFile = path.join(config.DATA_DIR, 'support-emails.txt');
      await fs.appendFile(emailFile, '\n' + '='.repeat(80) + '\n' + emailContent);
      
      console.log(`⚠️ Email settings not configured. Request saved to file: ${subject}`);
      return res.json({ success: true, message: 'Support request saved (email not configured)' });
    }
    
    // Настройка SMTP транспорта из настроек
    const transporter = nodemailer.createTransporter({
      host: appSettings.smtp_host,
      port: appSettings.smtp_port,
      secure: appSettings.smtp_secure,
      auth: {
        user: appSettings.smtp_user,
        pass: appSettings.smtp_password
      }
    });
    
    // Формируем письмо
    const mailOptions = {
      from: `RAG Консультант <${appSettings.smtp_user}>`,
      to: appSettings.support_email_to,
      subject: `[RAG Support] ${subject}`,
      text: `Обращение из RAG Консультанта\n\nТема: ${subject}\n\n${message}\n\n---\nRequest ID: ${request_id}\nSession ID: ${session_id}`
    };
    
    // Отправляем email
    await transporter.sendMail(mailOptions);
    
    console.log(`✅ Support request sent via email: ${subject}`);
    res.json({ success: true, message: 'Support request sent successfully' });
    
  } catch (error) {
    console.error('Ошибка отправки обращения в поддержку:', error);
    res.status(500).json({ error: error.message });
  }
});

// ============= QUALITY & ANALYTICS API =============

// Оценка сообщения пользователем
app.post('/api/chat/rate-message', async (req, res) => {
  try {
    const { request_id, message_id, rating } = req.body;
    
    if (!currentUser) {
      return res.status(500).json({ error: 'User not initialized' });
    }
    
    if (!rating || !['positive', 'negative'].includes(rating)) {
      return res.status(400).json({ error: 'Invalid rating. Must be "positive" or "negative"' });
    }
    
    // Загружаем запрос
    const request = databaseService.loadRequest(currentUser.id, request_id);
    
    // Находим сообщение
    const message = request.messages.find(m => m.id === message_id);
    if (!message || message.role !== 'assistant') {
      return res.status(404).json({ error: 'Message not found or not an assistant message' });
    }
    
    // Обновляем метрики с учётом оценки пользователя
    if (message.quality_metrics) {
      const updatedEvaluation = qualityService.updateMetricsWithUserRating(
        message.quality_metrics,
        rating
      );
      
      message.quality_metrics = updatedEvaluation.quality_metrics;
      message.needs_escalation = updatedEvaluation.needs_escalation;
      message.escalation_reason = updatedEvaluation.escalation_reason;
      
      // Сохраняем обновлённый запрос
      databaseService.saveRequest(currentUser.id, request);
      
      // Обновляем статистику
      await analyticsService.addUserRating(
        message_id,
        rating,
        message.quality_metrics
      );
      
      // Если после оценки требуется эскалация
      if (updatedEvaluation.needs_escalation && rating === 'negative') {
        await analyticsService.addEscalation(
          updatedEvaluation.escalation_reason,
          updatedEvaluation.escalation_severity,
          message.quality_metrics
        );
      }
      
      res.json({
        success: true,
        needs_escalation: updatedEvaluation.needs_escalation,
        escalation_reason: updatedEvaluation.escalation_reason,
        quality_metrics: message.quality_metrics
      });
    } else {
      return res.status(400).json({ error: 'Message has no quality metrics' });
    }
    
  } catch (error) {
    console.error('Ошибка оценки сообщения:', error);
    res.status(500).json({ error: error.message });
  }
});

// ============= ADMIN API (без изменений) =============

app.get('/api/admin/settings', (req, res) => {
  res.json(appSettings);
});

app.put('/api/admin/settings', async (req, res) => {
  try {
    appSettings = { ...appSettings, ...req.body };
    ollamaService.updateModels(appSettings.llm_model, appSettings.embedding_model);
    
    // СОХРАНЯЕМ В ФАЙЛ!
    databaseService.saveSettings(appSettings);
    
    res.json({ success: true, message: 'Настройки сохранены' });
  } catch (error) {
    console.error('Ошибка сохранения настроек:', error);
    res.status(500).json({ error: error.message });
  }
});

app.get('/api/admin/models', async (req, res) => {
  try {
    const models = await ollamaService.listModels();
    res.json(models);
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// Создание документа (БЕЗ индексации - статус "Черновик")
app.post('/api/admin/documents', async (req, res) => {
  try {
    const { title, content, folder = '/', file_type = 'text' } = req.body;
    const { v4: uuidv4 } = require('uuid');
    
    const doc = {
      id: uuidv4(),
      title,
      content,
      folder,
      file_type,
      status: 'draft', // Черновик
      created_at: Date.now()
    };
    
    documents.set(doc.id, doc);
    databaseService.saveDocuments(documents);
    res.json(doc);
    
  } catch (error) {
    console.error('Ошибка создания документа:', error);
    res.status(500).json({ error: error.message });
  }
});

// Удаление из векторной БД (unindex)
app.post('/api/admin/documents/:doc_id/unindex', async (req, res) => {
  try {
    const docId = req.params.doc_id;
    const doc = documents.get(docId);
    
    if (!doc) {
      return res.status(404).json({ error: 'Документ не найден' });
    }
    
    // Удаляем чанки из векторной БД
    for (let i = 0; i < 100; i++) {
      await vectorDbService.deleteDocument(`${docId}_chunk_${i}`);
    }
    
    // Меняем статус на черновик
    doc.status = 'draft';
    documents.set(docId, doc);
    databaseService.saveDocuments(documents);
    
    res.json({ success: true, message: 'Документ удален из векторной БД' });
    
  } catch (error) {
    console.error('Ошибка удаления из БД:', error);
    res.status(500).json({ error: error.message });
  }
});

// Индексация документа
app.post('/api/admin/documents/:doc_id/index', async (req, res) => {
  try {
    const docId = req.params.doc_id;
    const doc = documents.get(docId);
    
    if (!doc) {
      return res.status(404).json({ error: 'Документ не найден' });
    }
    
    // Устанавливаем статус "Индексируется"
    doc.status = 'indexing';
    documents.set(docId, doc);
    
    // Индексация В ФОНЕ
    setImmediate(async () => {
      try {
        const chunks = chunkText(doc.content, appSettings.chunk_size, appSettings.chunk_overlap);
        console.log(`Индексация документа ${docId}: ${chunks.length} чанков`);
        
        for (let i = 0; i < chunks.length; i++) {
          const chunkId = `${docId}_chunk_${i}`;
          const embedding = await ollamaService.createEmbedding(chunks[i]);
          
          if (embedding) {
            await vectorDbService.addDocument(chunkId, chunks[i], embedding, {
              parent_doc_id: docId,
              chunk_index: i,
              total_chunks: chunks.length,
              title: doc.title,
              folder: doc.folder
            });
          }
        }
        
        // Обновляем статус на "Загружен"
        doc.status = 'indexed';
        documents.set(docId, doc);
        databaseService.saveDocuments(documents);
        console.log(`Документ ${docId} успешно проиндексирован`);
        
      } catch (error) {
        console.error(`Ошибка индексации документа ${docId}:`, error);
        doc.status = 'error';
        documents.set(docId, doc);
        databaseService.saveDocuments(documents);
      }
    });
    
    // СРАЗУ возвращаем ответ со статусом "Индексируется"
    res.json(doc);
    
  } catch (error) {
    console.error('Ошибка индексации документа:', error);
    res.status(500).json({ error: error.message });
  }
});

// Обновление документа
app.put('/api/admin/documents/:doc_id', async (req, res) => {
  try {
    const docId = req.params.doc_id;
    const doc = documents.get(docId);
    
    if (!doc) {
      return res.status(404).json({ error: 'Документ не найден' });
    }
    
    const { title, content } = req.body;
    doc.title = title || doc.title;
    doc.content = content || doc.content;
    doc.updated_at = Date.now();
    
    documents.set(docId, doc);
    databaseService.saveDocuments(documents);
    res.json(doc);
    
  } catch (error) {
    console.error('Ошибка обновления документа:', error);
    res.status(500).json({ error: error.message });
  }
});

// Получение документов
app.get('/api/admin/documents', (req, res) => {
  const tree = { name: 'root', path: '/', documents: [], children: {} };
  
  for (const doc of documents.values()) {
    tree.documents.push(doc);
  }
  
  res.json(tree);
});

// Удаление документа
app.delete('/api/admin/documents/:doc_id', async (req, res) => {
  try {
    const docId = req.params.doc_id;
    
    // Удаляем чанки из векторной БД
    for (let i = 0; i < 100; i++) {
      await vectorDbService.deleteDocument(`${docId}_chunk_${i}`);
    }
    
    documents.delete(docId);
    databaseService.saveDocuments(documents);
    res.json({ success: true });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// Парсинг URL
app.post('/api/admin/parse-url', async (req, res) => {
  try {
    const { url } = req.body;
    
    if (!url) {
      return res.status(400).json({ error: 'URL не указан' });
    }
    
    const parsed = await urlParserService.parseUrl(url);
    res.json(parsed);
    
  } catch (error) {
    console.error('Ошибка парсинга URL:', error);
    res.status(500).json({ error: error.message });
  }
});

// Получить поддерживаемые форматы файлов
app.get('/api/admin/supported-formats', (req, res) => {
  try {
    const formats = fileParserService.getSupportedFormats();
    res.json(formats);
  } catch (error) {
    console.error('Ошибка получения форматов:', error);
    res.status(500).json({ error: error.message });
  }
});

// Парсинг файла
app.post('/api/admin/parse-file', upload.single('file'), async (req, res) => {
  try {
    if (!req.file) {
      return res.status(400).json({ error: 'Файл не предоставлен' });
    }
    
    const filename = req.file.originalname;
    const content = req.file.buffer.toString('utf-8');
    
    // Проверяем формат
    if (!fileParserService.isFormatSupported(filename)) {
      const formats = fileParserService.getSupportedFormats();
      return res.status(400).json({ 
        error: `Формат файла не поддерживается. Поддерживаемые форматы: ${formats.formats.join(', ')}` 
      });
    }
    
    // Парсим файл
    const parsed = await fileParserService.parseFile(filename, content);
    res.json(parsed);
    
  } catch (error) {
    console.error('Ошибка парсинга файла:', error);
    res.status(500).json({ error: error.message });
  }
});

app.post('/api/admin/folders', async (req, res) => {
  res.json({ success: true, folder: req.body.folder_path });
});

app.get('/api/admin/stats', async (req, res) => {
  try {
    const vectordbStats = await vectorDbService.getStats();
    const storageStats = currentUser ? databaseService.getStats(currentUser.id) : {};
    
    res.json({
      documents: documents.size,
      sessions: storageStats.total_requests || 0,
      vectordb: vectordbStats
    });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// Получение статистики качества
app.get('/api/admin/quality-stats', async (req, res) => {
  try {
    const stats = analyticsService.getStats();
    res.json(stats);
  } catch (error) {
    console.error('Ошибка получения статистики качества:', error);
    res.status(500).json({ error: error.message });
  }
});

// Получение аналитики для админ-панели
app.get('/api/admin/quality-analytics', async (req, res) => {
  try {
    const analytics = analyticsService.getAnalytics();
    res.json(analytics);
  } catch (error) {
    console.error('Ошибка получения аналитики:', error);
    res.status(500).json({ error: error.message });
  }
});

// Полная очистка баз данных
app.post('/api/admin/clear-all', async (req, res) => {
  try {
    // Очищаем in-memory
    documents.clear();
    
    // Очищаем кэш векторной БД
    await vectorDbService.clear();
    
    res.json({ 
      success: true, 
      message: 'Все базы данных очищены. Перезапустите сервер для корректной работы.' 
    });
    
  } catch (error) {
    console.error('Ошибка очистки БД:', error);
    res.status(500).json({ error: error.message });
  }
});

// Запуск сервера
initializeServer().then(() => {
  app.listen(config.PORT, config.HOST, () => {
    console.log(`🚀 RAG Консультант запущен на http://localhost:${config.PORT}`);
    console.log(`📊 Админка: http://localhost:${config.PORT}/admin`);
    console.log(`💬 Ollama: ${config.OLLAMA_BASE_URL}`);
    console.log(`🧠 LLM: ${config.DEFAULT_LLM_MODEL}`);
    console.log(`🔤 Embedding: ${config.DEFAULT_EMBEDDING_MODEL}`);
  });
});
