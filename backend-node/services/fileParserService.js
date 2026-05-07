// Сервис парсинга файлов
const cheerio = require('cheerio');

class FileParserService {
    constructor() {
        // Поддерживаемые форматы
        this.supportedFormats = ['.txt', '.html', '.htm', '.xml'];
    }

    // Получить список поддерживаемых форматов
    getSupportedFormats() {
        return {
            formats: this.supportedFormats,
            accept: this.supportedFormats.join(',')
        };
    }

    // Проверить, поддерживается ли формат
    isFormatSupported(filename) {
        const ext = '.' + filename.split('.').pop().toLowerCase();
        return this.supportedFormats.includes(ext);
    }

    // Парсинг файла
    async parseFile(filename, content) {
        const ext = '.' + filename.split('.').pop().toLowerCase();
        
        if (!this.isFormatSupported(filename)) {
            throw new Error(`Формат ${ext} не поддерживается. Поддерживаемые: ${this.supportedFormats.join(', ')}`);
        }

        let title = filename.replace(/\.[^/.]+$/, ''); // Имя без расширения
        let text = content;

        // HTML/XML парсинг
        if (['.html', '.htm', '.xml'].includes(ext)) {
            try {
                text = this.extractTextFromHTML(content);
            } catch (error) {
                console.error('Ошибка парсинга HTML/XML:', error);
                // Если не получилось - оставляем как есть
            }
        }

        return {
            title,
            content: text,
            format: ext
        };
    }

    // Извлечение текста из HTML/XML (как из URL)
    extractTextFromHTML(html) {
        const $ = cheerio.load(html);
        
        // Удаляем скрипты и стили
        $('script, style, nav, header, footer, aside').remove();
        
        // Извлекаем заголовок
        const title = $('title').text() || $('h1').first().text() || '';
        
        // Извлекаем основной текст
        let text = '';
        
        // Пытаемся найти основной контент
        const mainContent = $('article, main, .content, .post, #content').first();
        if (mainContent.length > 0) {
            text = mainContent.text();
        } else {
            text = $('body').text();
        }
        
        // Очищаем текст
        text = text
            .replace(/\s+/g, ' ')  // Множественные пробелы в один
            .replace(/\n{3,}/g, '\n\n')  // Максимум 2 переноса
            .trim();
        
        return text || html; // Если не удалось - возвращаем исходный текст
    }
}

module.exports = FileParserService;
