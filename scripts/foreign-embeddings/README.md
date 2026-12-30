# Local multilingual embeddings

This CPU-only component compares monitoring topics with headlines and short excerpts. The model runs on the API host. It receives no publisher credentials and makes no network calls to a model provider.

## Install on the monitoring host

Use Python 3.12 with uv, curl and shasum. From the repository root, run the following commands.

```sh
scripts/foreign-embeddings/install.sh
"$HOME/srv/world-press-radar/foreign-embeddings/run.sh"
```

The installer requires a fresh destination. To stage a new release, pass an unused absolute directory as the first argument to install.sh. Use its run.sh as the launcher after testing. The installer downloads pinned weights and tokenizer files, verifies both SHA-256 values and runs the smoke tests. The two model files total approximately 135 MB. The Python environment requires additional space. Keep these files outside Git.

The [base model](https://huggingface.co/sentence-transformers/paraphrase-multilingual-MiniLM-L12-v2) is listed under Apache 2.0. The [quantized ONNX conversion](https://huggingface.co/Xenova/paraphrase-multilingual-MiniLM-L12-v2/tree/2c4055b12046f11709e9df2c122e59ffbdc2f900) is pinned to commit 2c4055b12046f11709e9df2c122e59ffbdc2f900. The model identifier changes when the model or its normalization changes. Recompute cached vectors after a change.

## Local API

- GET http://127.0.0.1:4197/health returns the model identifier, readiness and dimensionality.
- POST http://127.0.0.1:4197/embed with Content-Type exactly application/json takes a JSON object with one texts array. The service accepts 1 to 64 nonblank texts of up to 4,096 characters each. The total request must fit in 1 MiB.
- The response contains model and vectors in request order. Each vector has 384 components and unit length. The dot product is cosine similarity.
- The tokenizer truncates at 128 tokens. Put the headline before the excerpt. The service uses attention-masked mean pooling. Quantization can cause small differences across batches.
- Keep this listener on a trusted local host and out of the public proxy. Any local process can call it. It rejects foreign Host headers and requests with an Origin. The server does not persist or log input texts.

## Validation

Run the tests without interrupting an existing service. They bind a separate ephemeral loopback port.

```sh
"$HOME/srv/world-press-radar/foreign-embeddings/venv/bin/python" -B scripts/foreign-embeddings/test_service.py
```

The included examples check relative ranking, input bounds, normalized vectors and request order. A similarity value is not a probability. Choose review thresholds using independently labeled customer examples by language and track missed relevant stories as well as false matches.
