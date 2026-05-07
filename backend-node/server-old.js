// RAG Консультант - Node.js Backend (полностью асинхронный!)
const express = require('express');
const cors = require('cors');
const path = require('path');
const fs = require('fs').promises;
const { v4: uuidv4 } = require('uuid');

const config = require('./config');
const OllamaService = require('./services/ollamaService');
const VectorDbService = require('./services/vectorDbService');
const StorageService = require('./services/storageService');

const app = express();

// Middleware
app.use(cors({ origin: config.CORS_ORIGINS }));
app.use(express.json());
app.use('/static', express.static(path.join(__dirname, '..', 'frontend')));

// Инициализация сервисов
const ollamaService = new OllamaService(config);
const vectorDbService = new VectorDbService();
const storageService = new StorageService(config.DATA_DIR);

// In-memory хранилища (упрощенные)
const chats = new Map();
const documents = new Map();

// Пользователь и сессии
let currentUser = null;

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
  confidence_threshold: config.CONFIDENCE_THRESHOLD
};

// ============= ВСПОМОГАТЕЛЬНЫЕ ФУНКЦИИ =============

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
  res.sendFile(path.join(__dirname, '..', 'frontend', 'client.html'));
});

app.get('/admin', (req, res) => {
  res.sendFile(path.join(__dirname, '..', 'frontend', 'admin.html'));
});

// Отправка сообщения (АСИНХРОННО!)
app.post('/api/chat/message', async (req, res) => {
  try {
    const { message, session_id } = req.body;
    
    // Получаем или создаем сессию
    let session;
    if (session_id && chats.has(session_id)) {
      session = chats.get(session_id);
    } else {
      const title = await ollamaService.generateTitle(message);
      session = {
        id: uuidv4(),
        title,
        messages: [],
        created_at: Date.now()
      };
      chats.set(session.id, session);
    }
    
    // Добавляем сообщение пользователя
    const userMessage = {
      id: uuidv4(),
      role: 'user',
      content: message,
      timestamp: Date.now()
    };
    session.messages.push(userMessage);
    
    // Формируем историю
    const history = session.messages.slice(-10).map(m => ({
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
    if (maxSimilarity > appSettings.similarity_threshold_high) {
      // Высокая релевантность - используем RAG
      const context = searchResults.slice(0, 3).map((r, i) => 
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
    
    // Добавляем ответ ассистента
    const assistantMessage = {
      id: uuidv4(),
      role: 'assistant',
      content: answer,
      timestamp: Date.now()
    };
    session.messages.push(assistantMessage);
    
    res.json({
      session_id: session.id,
      title: session.title,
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

// Получение списка сессий
app.get('/api/chat/sessions', (req, res) => {
  const sessions = Array.from(chats.values()).map(s => ({
    id: s.id,
    title: s.title,
    created_at: s.created_at,
    last_message: s.messages[s.messages.length - 1]?.content || ''
  }));
  res.json(sessions);
});

// Получение истории сессии
app.get('/api/chat/history/:session_id', (req, res) => {
  const session = chats.get(req.params.session_id);
  if (!session) {
    return res.status(404).json({ error: 'Сессия не найдена' });
  }
  res.json(session.messages);
});

// Удаление сессии
app.delete('/api/chat/session/:session_id', (req, res) => {
  chats.delete(req.params.session_id);
  res.json({ success: true });
});

// ============= ADMIN API =============

// Получение настроек
app.get('/api/admin/settings', (req, res) => {
  res.json(appSettings);
});

// Обновление настроек
app.put('/api/admin/settings', (req, res) => {
  appSettings = { ...appSettings, ...req.body };
  ollamaService.updateModels(appSettings.llm_model, appSettings.embedding_model);
  res.json({ success: true, message: 'Настройки обновлены' });
});

// Получение моделей
app.get('/api/admin/models', async (req, res) => {
  try {
    const models = await ollamaService.listModels();
    res.json(models);
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// Создание документа (АСИНХРОННО - не зависает!)
app.post('/api/admin/documents', async (req, res) => {
  try {
    const { title, content, folder = '/', file_type = 'text' } = req.body;
    
    const doc = {
      id: uuidv4(),
      title,
      content,
      folder,
      file_type,
      created_at: Date.now()
    };
    
    documents.set(doc.id, doc);
    
    // Индексация В ФОНЕ (не блокирует ответ!)
    setImmediate(async () => {
      try {
        const chunks = chunkText(content, appSettings.chunk_size, appSettings.chunk_overlap);
        console.log(`Индексация документа ${doc.id}: ${chunks.length} чанков`);
        
        for (let i = 0; i < chunks.length; i++) {
          const chunkId = `${doc.id}_chunk_${i}`;
          const embedding = await ollamaService.createEmbedding(chunks[i]);
          
          if (embedding) {
            await vectorDbService.addDocument(chunkId, chunks[i], embedding, {
              parent_doc_id: doc.id,
              chunk_index: i,
              total_chunks: chunks.length,
              title: doc.title,
              folder: doc.folder
            });
          }
        }
        console.log(`Документ ${doc.id} успешно проиндексирован`);
      } catch (error) {
        console.error(`Ошибка индексации документа ${doc.id}:`, error);
      }
    });
    
    // СРАЗУ возвращаем ответ!
    res.json(doc);
    
  } catch (error) {
    console.error('Ошибка создания документа:', error);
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
    res.json({ success: true });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// Создание папки
app.post('/api/admin/folders', async (req, res) => {
  try {
    const { folder_path } = req.body;
    console.log('Создание папки:', folder_path);
    // Папки создаются автоматически при добавлении документов
    // Просто возвращаем успех
    res.json({ success: true, folder: folder_path });
  } catch (error) {
    console.error('Ошибка создания папки:', error);
    res.status(500).json({ error: error.message });
  }
});

// Статистика
app.get('/api/admin/stats', async (req, res) => {
  const vectordbStats = await vectorDbService.getStats();
  res.json({
    documents: documents.size,
    sessions: chats.size,
    vectordb: vectordbStats
  });
});

// Запуск сервера
app.listen(config.PORT, config.HOST, () => {
  console.log(`🚀 RAG Консультант запущен на http://localhost:${config.PORT}`);
  console.log(`📊 Админка: http://localhost:${config.PORT}/admin`);
  console.log(`💬 Ollama: ${config.OLLAMA_BASE_URL}`);
  console.log(`🧠 LLM: ${config.DEFAULT_LLM_MODEL}`);
  console.log(`🔤 Embedding: ${config.DEFAULT_EMBEDDING_MODEL}`);
});
