from fastapi import FastAPI

app = FastAPI(
    title="Clarivo API",
    description="AI-powered requirement clarification platform",
    version="1.0.0"
)


@app.get("/")
def home():
    return {
        "message": "Welcome to Clarivo API",
        "status": "running"
    }


@app.get("/health")
def health_check():
    return {
        "status": "healthy"
    }
