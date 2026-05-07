// Векторный поиск на основе SQLite
class VectorDbService {
  constructor() {
    this.dbService = null;
    this.embeddingsCache = []; // Кэш для быстрого поиска (загружается из SQLite)
  }

  /**
   * Установка ссылки на DatabaseService
   */
  setDatabaseService(dbService) {
    this.dbService = dbService;
  }

  /**
   * Загрузка всех эмбеддингов из SQLite в кэш
   */
  loadFromDatabase() {
    if (!this.dbService) return;
    this.embeddingsCache = this.dbService.loadAllEmbeddings();
    console.log(`✅ Vector DB loaded: ${this.embeddingsCache.length} embeddings from SQLite`);
  }

  /**
   * Добавление документа в векторную БД
   */
  async addDocument(docId, text, embedding, metadata = {}) {
    if (!this.dbService) return false;

    // Сохраняем в SQLite
    this.dbService.saveEmbedding(
      docId,
      metadata.parent_doc_id || docId,
      metadata.chunk_index || 0,
      text,
      embedding,
      metadata
    );

    // Добавляем в кэш
    this.embeddingsCache.push({
      id: docId,
      docId: metadata.parent_doc_id || docId,
      chunkIndex: metadata.chunk_index || 0,
      text,
      embedding,
      metadata
    });

    return true;
  }

  /**
   * Поиск похожих документов (cosine similarity)
   */
  async search(queryEmbedding, topK = 3) {
    if (!queryEmbedding || this.embeddingsCache.length === 0) {
      return [];
    }

    const results = [];

    // Вычисляем cosine similarity для всех документов в кэше
    for (const doc of this.embeddingsCache) {
      const similarity = this.cosineSimilarity(queryEmbedding, doc.embedding);
      results.push({
        id: doc.id,
        document: doc.text,
        score: similarity,
        metadata: doc.metadata
      });
    }

    // Сортируем по similarity и берем топ-K
    results.sort((a, b) => b.score - a.score);
    return results.slice(0, topK);
  }

  /**
   * Удаление документа
   */
  async deleteDocument(docId) {
    if (!this.dbService) return false;

    // Удаляем из SQLite
    this.dbService.deleteEmbeddingsByDocId(docId);

    // Удаляем из кэша
    this.embeddingsCache = this.embeddingsCache.filter(doc => doc.id !== docId && doc.docId !== docId);

    return true;
  }

  /**
   * Получение статистики
   */
  async getStats() {
    const count = this.dbService ? this.dbService.getEmbeddingsCount() : 0;
    return {
      total_documents: count,
      collection: 'rag_collection'
    };
  }

  /**
   * Cosine similarity между двумя векторами
   */
  cosineSimilarity(vecA, vecB) {
    if (!vecA || !vecB || vecA.length !== vecB.length) {
      return 0;
    }

    let dotProduct = 0;
    let normA = 0;
    let normB = 0;

    for (let i = 0; i < vecA.length; i++) {
      dotProduct += vecA[i] * vecB[i];
      normA += vecA[i] * vecA[i];
      normB += vecB[i] * vecB[i];
    }

    if (normA === 0 || normB === 0) {
      return 0;
    }

    return dotProduct / (Math.sqrt(normA) * Math.sqrt(normB));
  }

  /**
   * Очистка всех документов
   */
  async clear() {
    this.embeddingsCache = [];
  }
}

module.exports = VectorDbService;
