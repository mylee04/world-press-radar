"""Exercise the installed model and a private, ephemeral loopback socket."""
from http.client import HTTPConnection
from pathlib import Path
import json
import sys
import threading
import unittest

from service import Encoder, Handler, HOST, HTTPServer, MAX_BODY, MODEL, np

ROOT = Path.home() / "srv/world-press-radar/foreign-embeddings"


class ServiceTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.server = HTTPServer((HOST, 0), Handler)
        cls.server.encoder = Encoder(ROOT)
        cls.thread = threading.Thread(target=cls.server.serve_forever, daemon=True)
        cls.thread.start()

    @classmethod
    def tearDownClass(cls):
        cls.server.shutdown()
        cls.thread.join()
        cls.server.server_close()

    def request(self, status, payload=None, **headers):
        with self.subTest(status=status, headers=headers):
            client = HTTPConnection(*self.server.server_address, timeout=8)
            try:
                if payload is None:
                    client.request("GET", "/health", headers=headers)
                else:
                    headers.setdefault("Content-Type", "application/json")
                    client.request("POST", "/embed", json.dumps(payload), headers=headers)
                response = client.getresponse()
                self.assertEqual(response.status, status)
                self.assertIsNone(response.getheader("Access-Control-Allow-Origin"))
                self.assertEqual(response.getheader("Cache-Control"), "no-store")
                return json.loads(response.read())
            finally:
                client.close()

    def test_protocol(self):
        self.assertEqual(self.request(200)["model"], MODEL)
        self.request(403, Host="not-local.invalid")
        self.request(403, {"texts": ["sample"]}, Origin="https://not-local.invalid")
        self.request(415, {"texts": ["sample"]}, **{"Content-Type": "text/plain"})
        self.request(413, {"texts": ["sample"]}, **{"Content-Length": str(MAX_BODY + 1)})
        for bad in [[], [" "], [None], ["x" * 4097], ["x"] * 65, ["\ud800"]]:
            self.request(400, {"texts": bad})

    def test_cross_language_examples(self):
        texts = [
            "서울시 대중교통 정책",
            "South Korea’s capital introduces a new unlimited public transport pass",
            "首爾推出無限搭乘大眾運輸月票",
            "韓国の首都で地下鉄の乗り放題パスを導入",
            "Seoul BBQ opens a new restaurant in Brooklyn",
            "K-pop singer born in Seoul announces US tour",
            "Paris expands public transport passes",
            "서울 관광지 안전사고",
            "Tourists injured after an accident in the South Korean capital",
        ]
        result = self.request(200, {"texts": texts})
        self.assertEqual(result["model"], MODEL)
        vectors = np.asarray(result["vectors"])
        self.assertEqual(vectors.shape, (len(texts), 384))
        np.testing.assert_allclose(np.linalg.norm(vectors, axis=1), 1, atol=1e-5)
        dots = vectors @ vectors.T
        self.assertGreater(dots[0, 1:4].min(), dots[0, 4:7].max() + 0.1)
        self.assertGreater(dots[7, 8], dots[0, 8] + 0.1)
        print("Synthetic transit cosine scores", dots[0, 1:7].round(3))
        print("Synthetic safety cosine score", dots[7, 8].round(3))

    def test_batch_order(self):
        texts = ["Public transportation", "Korean tourist industry"] * 9
        result = self.request(200, {"texts": texts})
        vectors = np.asarray(result["vectors"])
        self.assertEqual(vectors.shape, (18, 384))
        self.assertGreater(vectors[16] @ vectors[0], .98)
        self.assertGreater(vectors[17] @ vectors[1], .98)


if __name__ == "__main__":
    if len(sys.argv) == 2:
        ROOT = Path(sys.argv.pop())
    unittest.main()
