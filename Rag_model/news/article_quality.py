"""Reject quote/landing pages which RSS search sometimes labels as news."""
import re
from urllib.parse import urlparse

def is_news_article(article):
    title = str(article.get('headline') or '').strip()
    url = str(article.get('url') or '').strip()
    if urlparse(url).scheme not in {'http', 'https'}:
        return False
    # A dated story about a price movement is valid; an evergreen quote page isn't.
    if re.search(r'(?:share|stock)\s+price\s*[-|:]\s*(?:live|today)|(?:live\s+nse|nse/bse\s+live)|stock\s+price\s*&\s*chart|stock price,? news,? quote and history', title, re.I):
        return False
    path = urlparse(url).path.lower()
    if re.search(r'^/(?:quote|quotes)/[^/]+/?$', path):
        return False
    return bool(title)
