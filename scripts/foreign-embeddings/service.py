"""Small loopback-only sentence encoder for the foreign press monitor."""
import json
import os
from http.server import BaseHTTPRequestHandler, HTTPServer
from pathlib import Path

import numpy as np
import onnxruntime as ort
from tokenizers import Tokenizer

HOST = "127.0.0.1"
PORT = 4197
MODEL = "paraphrase-multilingual-MiniLM-L12-v2-q8@2c4055b1"
MAX_BODY = 1 << 20
MAX_TEXTS = 64
MAX_CHARS = 4096


class Encoder:
    def __init__(self, directory):
        self.tokenizer = Tokenizer.from_file(str(directory / "tokenizer.json"))
        self.tokenizer.enable_truncation(max_length=128)
        self.tokenizer.enable_padding(pad_id=1, pad_token="<pad>")
        options = ort.SessionOptions()
        options.intra_op_num_threads = 2
        options.inter_op_num_threads = 1
        self.session = ort.InferenceSession(
            str(directory / "model_quantized.onnx"),
            sess_options=options,
            providers=["CPUExecutionProvider"],
        )

    def encode(self, texts):
        vectors = []
        for start in range(0, len(texts), 16):
            items = self.tokenizer.encode_batch(texts[start:start + 16])
            mask = np.asarray([item.attention_mask for item in items], dtype=np.int64)
            feed = {
                "input_ids": np.asarray([item.ids for item in items], dtype=np.int64),
                "attention_mask": mask,
                "token_type_ids": np.zeros_like(mask),
            }
            states, = self.session.run(["last_hidden_state"], feed)
            weights = mask[..., None].astype(np.float32)
            pooled = (states * weights).sum(axis=1) / weights.sum(axis=1)
            norms = np.linalg.norm(pooled, axis=1, keepdims=True)
            if np.any(norms == 0) or not np.isfinite(norms).all():
                raise ValueError("Invalid embedding")
            vectors.extend((pooled / norms).tolist())
        return vectors


def parse_texts(body):
    payload = json.loads(body.decode("utf-8"))
    if not isinstance(payload, dict) or payload.keys() != {"texts"}:
        raise ValueError
    texts = payload["texts"]
    if not isinstance(texts, list) or not 1 <= len(texts) <= MAX_TEXTS:
        raise ValueError
    for text in texts:
        if not isinstance(text, str) or not text.strip() or len(text) > MAX_CHARS:
            raise ValueError
        text.encode("utf-8")  # Reject unpaired surrogate escapes.
    return texts


class Handler(BaseHTTPRequestHandler):
    timeout = 5

    def log_message(self, *args):
        # Request lines may contain sensitive input. Do not log any of them.
        pass

    def reply(self, status, payload):
        data = json.dumps(payload, allow_nan=False, separators=(",", ":")).encode()
        self.send_response(status)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(data)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(data)

    def allowed(self):
        own_host = "%s:%d" % self.server.server_address
        if self.headers.get_all("Host") != [own_host] or "Origin" in self.headers:
            self.reply(403, {"error": "local_only"})
            return False
        return True

    def do_GET(self):
        if not self.allowed():
            return
        if self.path != "/health":
            return self.reply(404, {"error": "unknown_route"})
        self.reply(200, {"status": "ok", "model": MODEL, "dimensions": 384})

    def do_POST(self):
        if not self.allowed():
            return
        if self.path != "/embed":
            return self.reply(404, {"error": "unknown_route"})
        if self.headers.get_all("Content-Type") != ["application/json"]:
            return self.reply(415, {"error": "application_json_required"})
        lengths = self.headers.get_all("Content-Length", [])
        if len(lengths) != 1 or not lengths[0].isdecimal() or "Transfer-Encoding" in self.headers:
            return self.reply(400, {"error": "invalid_length"})
        if len(lengths[0]) > 7 or int(lengths[0]) > MAX_BODY:
            return self.reply(413, {"error": "request_too_large"})
        try:
            body = self.rfile.read(int(lengths[0]))
            if len(body) != int(lengths[0]):
                raise ValueError
            texts = parse_texts(body)
        except (ValueError, RecursionError, OSError):
            return self.reply(400, {"error": "invalid_texts"})
        try:
            vectors = self.server.encoder.encode(texts)
        except Exception:
            return self.reply(503, {"error": "embedding_unavailable"})
        self.reply(200, {"model": MODEL, "vectors": vectors})


if __name__ == "__main__":
    os.environ["TOKENIZERS_PARALLELISM"] = "false"
    model = Encoder(Path(__file__).resolve().parent)
    model.encode(["서울"])
    with HTTPServer((HOST, PORT), Handler) as server:
        server.encoder = model
        server.serve_forever()
