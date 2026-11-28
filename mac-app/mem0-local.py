"""Local storage of explicit follow-up preferences using the Mem0 OSS API."""
import hashlib
import json
import os
import sys
from pathlib import Path

os.environ["MEM0_TELEMETRY"] = "false"
os.environ["POSTHOG_DISABLED"] = "true"
os.environ["OPENAI_API_KEY"] = "local-unused"
os.environ["OPENAI_BASE_URL"] = "http://127.0.0.1:1/v1"

from mem0 import Memory
from mem0.embeddings.base import EmbeddingBase

DIMENSIONS = 128
ACCOUNT = "local-owner"


class LocalEmbedding(EmbeddingBase):
    """A deterministic representation for user-defined categories and wording."""

    def embed(self, text, memory_action=None):
        vector = [0.0] * DIMENSIONS
        value = str(text)
        for i in range(len(value)):
            digest = hashlib.blake2s(value[i:i+2].encode(), digest_size=4).digest()
            vector[int.from_bytes(digest, "big") % DIMENSIONS] += 1
        length = sum(x * x for x in vector) ** 0.5 or 1
        return [x / length for x in vector]


def rank_plan(request):
    from river import linear_model

    models = {}
    examples = {}
    for item in request["feedback"]:
        group = (item["stage"], item["result"])
        model = models.setdefault(group, linear_model.LogisticRegression())
        model.learn_one({"action_" + item["actionId"]: 1}, item["accepted"])
        examples[group] = examples.get(group, 0) + 1
    scores = []
    for row in request["rows"]:
        group = (row["stage"], row["result"])
        if examples.get(group, 0) < 3 or len(row["options"]) < 2:
            scores.append({"choice": 0, "score": 0.5})
            continue
        model = models[group]
        probabilities = [model.predict_proba_one({"action_" + action: 1}).get(True, 0.5)
                         for action in row["options"]]
        choice = max(range(len(probabilities)), key=probabilities.__getitem__)
        scores.append({"choice": choice, "score": probabilities[choice]})
    return scores


def execute(root, request):
    if request["op"] == "rank-plan":
        return rank_plan(request)
    root.mkdir(parents=True, exist_ok=True)
    memory = Memory.from_config({
        "llm": {"provider": "openai", "config": {
            "api_key": "local-unused", "openai_base_url": "http://127.0.0.1:1/v1"}},
        "embedder": {"provider": "openai", "config": {
            "api_key": "local-unused", "openai_base_url": "http://127.0.0.1:1/v1", "embedding_dims": DIMENSIONS}},
        "vector_store": {"provider": "qdrant", "config": {
            "collection_name": "yantai_preferences", "path": str(root / "vectors"),
            "embedding_model_dims": DIMENSIONS, "on_disk": True}},
        "history_db_path": str(root / "history.sqlite"),
    })
    memory.embedding_model = LocalEmbedding()
    records = memory.get_all(filters={"user_id": ACCOUNT}, top_k=200)["results"]
    op = request["op"]
    if op == "list":
        return [dict(id=row["id"], **row["metadata"]) for row in records if row.get("metadata")]
    if op == "clear":
        memory.reset()
        return {}
    if op == "remove":
        if any(row["id"] == request["id"] for row in records):
            memory.delete(request["id"])
        return {}
    def matching(query):
        stage, result = query["stage"], query["result"]
        project = query.get("projectId")
        matches = [row for row in records if (row.get("metadata") or {}).get("stage") == stage
                   and (row.get("metadata") or {}).get("result") == result]
        return matches, [row for row in matches if row["metadata"].get("projectId") == project]

    def read(query):
        matches, scoped = matching(query)
        candidates = scoped or [row for row in matches if not row["metadata"].get("projectId")]
        latest = max(candidates, key=lambda row: row.get("created_at") or row.get("createdAt") or "", default=None)
        if not latest:
            return {}
        return {"action": latest["metadata"]["action"],
                "source": "project" if latest["metadata"].get("projectId") else "general"}

    if op == "read":
        return read(request)
    if op == "read-many":
        return [read(query) for query in request["queries"]]
    stage, result = request["stage"], request["result"]
    project = request.get("projectId")
    _, scoped = matching(request)
    matches = scoped
    action = request["action"]
    if any(row["metadata"]["action"] == action for row in matches):
        return {}
    if len(records) >= 180 and not matches:
        raise ValueError("跟进偏好已达到上限，请先删除旧偏好")
    memory.add([{"role": "user", "content": f"{stage} / {result} / {action}"}], user_id=ACCOUNT,
               metadata={"stage": stage, "result": result, "action": action, **({"projectId": project} if project else {})}, infer=False)
    for row in matches:
        memory.delete(row["id"])
    return {}


if __name__ == "__main__":
    try:
        print(json.dumps({"ok": True, "value": execute(Path(sys.argv[1]), json.load(sys.stdin))}, ensure_ascii=False))
    except Exception as error:
        print(json.dumps({"ok": False, "error": str(error)}, ensure_ascii=False))
