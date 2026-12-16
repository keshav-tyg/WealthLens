from urllib.parse import urlparse

from rag.sources import SEED_SOURCES


def test_sources_are_unique_government_pages():
    urls = [source.url for source in SEED_SOURCES]
    assert len(urls) == len(set(urls))
    for url in urls:
        parsed = urlparse(url)
        assert parsed.scheme == "https"
        assert parsed.hostname.endswith(".gov")
