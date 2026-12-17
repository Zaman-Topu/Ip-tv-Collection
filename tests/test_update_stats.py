import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))

from update_stats import check_url, next_hls_resource


class FakeContent:
    def __init__(self, body):
        self.body = body

    async def read(self, size):
        return self.body[:size]


class FakeResponse:
    def __init__(self, status, url, content_type, body):
        self.status = status
        self.url = url
        self.headers = {"Content-Type": content_type}
        self.content = FakeContent(body)

    async def __aenter__(self):
        return self

    async def __aexit__(self, exc_type, exc, traceback):
        return False


class FakeSession:
    def __init__(self, responses):
        self.responses = list(responses)
        self.requested_urls = []

    def get(self, url, **kwargs):
        self.requested_urls.append(url)
        return self.responses.pop(0)


class HlsResourceTests(unittest.TestCase):
    def test_extracts_variant_before_media_segment(self):
        master = "#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=1200000\nvariant/index.m3u8\n"
        media = "#EXTM3U\n#EXTINF:6.0,\nsegment001.ts\n"

        self.assertEqual(next_hls_resource(master), ("playlist", "variant/index.m3u8"))
        self.assertEqual(next_hls_resource(media), ("segment", "segment001.ts"))

    def test_extracts_low_latency_part_uri(self):
        manifest = '#EXTM3U\n#EXT-X-PART:DURATION=0.5,URI="part001.m4s"\n'

        self.assertEqual(next_hls_resource(manifest), ("segment", "part001.m4s"))


class CheckUrlTests(unittest.IsolatedAsyncioTestCase):
    async def test_requires_a_media_segment_from_master_playlist(self):
        session = FakeSession([
            FakeResponse(200, "https://streams.example/master.m3u8", "application/vnd.apple.mpegurl",
                         b"\xef\xbb\xbf#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=1200000\nvideo/low.m3u8\n"),
            FakeResponse(200, "https://streams.example/video/low.m3u8", "application/vnd.apple.mpegurl",
                         b"#EXTM3U\n#EXTINF:6.0,\nsegments/first.ts\n"),
            FakeResponse(206, "https://streams.example/video/segments/first.ts", "video/mp2t",
                         b"\x47" + b"\x00" * 187),
        ])

        status = await check_url(session, "https://streams.example/master.m3u8")

        self.assertEqual(status, "active")
        self.assertEqual(len(session.requested_urls), 3)
        self.assertEqual(session.requested_urls[-1], "https://streams.example/video/segments/first.ts")

    async def test_marks_html_login_page_blocked(self):
        session = FakeSession([
            FakeResponse(200, "https://streams.example/live.m3u8", "text/html",
                         b"<html><body>Sign in</body></html>"),
        ])

        self.assertEqual(await check_url(session, "https://streams.example/live.m3u8"), "blocked")

    async def test_marks_empty_hls_playlist_down(self):
        session = FakeSession([
            FakeResponse(200, "https://streams.example/live.m3u8", "application/vnd.apple.mpegurl",
                         b"#EXTM3U\n#EXT-X-ENDLIST\n"),
        ])

        self.assertEqual(await check_url(session, "https://streams.example/live.m3u8"), "down")

    async def test_keeps_isp_classified_streams_out_of_global_probe(self):
        session = FakeSession([])

        self.assertEqual(await check_url(session, "https://tvsen6.aynaott.com/live/index.m3u8"), "isp_bdix")
        self.assertEqual(session.requested_urls, [])


if __name__ == "__main__":
    unittest.main()
