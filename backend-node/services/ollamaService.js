// Сервис для работы с Ollama (нативно асинхронный!)
const { Ollama } = require('ollama');

class OllamaService {
  constructor(config) {
    this.llmModel = config.DEFAULT_LLM_MODEL;
    this.embeddingModel = config.DEFAULT_EMBEDDING_MODEL;
    this.systemPrompt = config.DEFAULT_SYSTEM_PROMPT;
    this.options = config.OLLAMA_OPTIONS;
    
    this.client = new Ollama({
      host: config.OLLAMA_BASE_URL
    });
  }
  
  /**
   * Генерация ответа от LLM (полностью асинхронно!)
   */
  async generateResponse(messages, options = {}) {
    try {
      const response = await this.client.chat({
        model: this.llmModel,
        messages: messages,
        options: { ...this.options, ...options }
      });
      
      return response.message.content;
    } catch (error) {
      console.error('Ошибка генерации ответа:', error);
      return `Извините, произошла ошибка при генерации ответа: ${error.message}`;
    }
  }
  
  /**
   * Генерация ответа с оценкой уверенности
   */
  async generateWithConfidence(question) {
    const prompt = `Ответь на вопрос и оцени свою уверенность в ответе.

Вопрос: ${question}

Формат ответа (только JSON, без дополнительного текста):
{
    "answer": "твой ответ на вопрос",
    "confidence": 0.0-1.0,
    "needs_search": true/false
}

Где:
- answer: твой ответ
- confidence: уверенность от 0 (не уверен) до 1 (полностью уверен)
- needs_search: true если нужен поиск в базе знаний, false если можешь ответить сам`;

    try {
      const response = await this.client.chat({
        model: this.llmModel,
        messages: [
          { role: 'system', content: this.systemPrompt },
          { role: 'user', content: prompt }
        ],
        format: 'json'
      });
      
      const result = JSON.parse(response.message.content);
      return {
        answer: result.answer || '',
        confidence: parseFloat(result.confidence) || 0.5,
        needs_search: result.needs_search || false
      };
    } catch (error) {
      console.error('Ошибка оценки уверенности:', error);
      return {
        answer: '',
        confidence: 0.0,
        needs_search: true
      };
    }
  }
  
  /**
   * Создание эмбеддинга текста (асинхронно!)
   */
  async createEmbedding(text) {
    try {
      const response = await this.client.embeddings({
        model: this.embeddingModel,
        prompt: text
      });
      
      return response.embedding;
    } catch (error) {
      console.error('Ошибка создания эмбеддинга:', error);
      return null;
    }
  }
  
  /**
   * Генерация темы для сессии
   */
  async generateTitle(question) {
    const prompt = `Создай краткую тему (максимум 5 слов) для этого вопроса. Ответь только темой, без дополнительного текста.

Вопрос: ${question}

Тема:`;

    try {
      const response = await this.client.chat({
        model: this.llmModel,
        messages: [{ role: 'user', content: prompt }],
        options: { temperature: 0.7 }
      });
      
      const title = response.message.content.trim();
      return title.length > 50 ? title.substring(0, 50) : title;
    } catch (error) {
      console.error('Ошибка генерации темы:', error);
      return question.length > 30 ? question.substring(0, 30) + '...' : question;
    }
  }
  
  /**
   * Получение списка доступных моделей
   */
  async listModels() {
    try {
      const response = await this.client.list();
      const llmModels = [];
      const embeddingModels = [];
      
      response.models.forEach(model => {
        const name = model.name;
        if (name.toLowerCase().includes('embed')) {
          embeddingModels.push(name);
        } else {
          llmModels.push(name);
        }
      });
      
      return {
        llm_models: llmModels,
        embedding_models: embeddingModels.length > 0 ? embeddingModels : ['nomic-embed-text']
      };
    } catch (error) {
      console.error('Ошибка получения списка моделей:', error);
      return {
        llm_models: [this.llmModel],
        embedding_models: [this.embeddingModel]
      };
    }
  }
  
  /**
   * Обновление используемых моделей
   */
  updateModels(llmModel, embeddingModel) {
    if (llmModel) {
      this.llmModel = llmModel;
    }
    if (embeddingModel) {
      this.embeddingModel = embeddingModel;
    }
  }
}

module.exports = OllamaService;
