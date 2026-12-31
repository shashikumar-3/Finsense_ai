import unittest
from Rag_model.news.article_quality import is_news_article


class ArticleQualityTests(unittest.TestCase):
    def test_rejects_quote_pages_and_unsafe_links(self):
        for article in [
            {'headline': 'Infosys Share Price - Live NSE', 'url': 'https://example.com/infosys'},
            {'headline': 'TCS stock', 'url': 'https://example.com/quote/TCS.NS'},
            {'headline': 'TCS signs agreement', 'url': 'javascript:alert(1)'},
        ]:
            with self.subTest(article=article):
                self.assertFalse(is_news_article(article))

    def test_accepts_dated_price_and_company_news(self):
        for title in ['TCS share price rises after quarterly results', 'TCS announces new contract']:
            self.assertTrue(is_news_article({'headline': title, 'url': 'https://example.com/news/tcs'}))
