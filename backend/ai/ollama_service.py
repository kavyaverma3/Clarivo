
import requests

OLLAMA_URL = "http://localhost:11434/api/generate"
MODEL_NAME = "qwen3:4b"


def generate_ai_response(prompt: str) -> str:
    try:
        response = requests.post(
            OLLAMA_URL,
            json={
                "model": MODEL_NAME,
                "prompt": prompt,
                "stream": False,
                "think": False,
                "format": "json",
                "options": {
                    "temperature": 0.1,
                    "num_ctx": 2048,
                    "num_predict": 900
                }
            },
            timeout=(10, 300)
        )

        response.raise_for_status()

        answer = response.json()["response"]

        if "</think>" in answer:
            answer = answer.rsplit("</think>", 1)[-1].strip()

        if not answer:
            raise RuntimeError("AI returned an empty response.")

        return answer

    except requests.RequestException as error:
        raise RuntimeError(
            f"Could not connect to the local AI model: {error}"
        ) from error
