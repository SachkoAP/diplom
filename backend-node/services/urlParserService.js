// Сервис для парсинга URL и извлечения текста
const axios = require('axios');
const { JSDOM } = require('jsdom');
const { Readability } = require('@mozilla/readability');

class UrlParserService {
  async parseUrl(url) {
    try {
      console.log(`Парсинг URL: ${url}`);
      
      // Загружаем HTML страницы
      const response = await axios.get(url, {
        timeout: 10000,
        headers: {
          'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/91.0.4472.124 Safari/537.36'
        }
      });
      
      // Парсим HTML
      const dom = new JSDOM(response.data, { url });
      const reader = new Readability(dom.window.document);
      const article = reader.parse();
      
      if (!article) {
        throw new Error('Не удалось извлечь текст из страницы');
      }
      
      // Формируем результат
      return {
        title: article.title || this.getTitleFromUrl(url),
        content: this.cleanText(article.textContent),
        url: url
      };
      
    } catch (error) {
      console.error('Ошибка парсинга URL:', error.message);
      throw new Error(`Не удалось загрузить страницу: ${error.message}`);
    }
  }
  
  getTitleFromUrl(url) {
    try {
      const urlObj = new URL(url);
      const path = urlObj.pathname;
      const parts = path.split('/').filter(p => p);
      return parts[parts.length - 1] || urlObj.hostname;
    } catch {
      return 'Документ из URL';
    }
  }
  
  cleanText(text) {
    if (!text) return '';
    
    return text
      // Убираем лишние пробелы
      .replace(/\s+/g, ' ')
      // Убираем пробелы в начале и конце строк
      .split('\n')
      .map(line => line.trim())
      .filter(line => line.length > 0)
      .join('\n\n')
      .trim();
  }
}

module.exports = UrlParserService;
