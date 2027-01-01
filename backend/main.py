
from fastapi import FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware

from schemas import AnalyzeRequest
from services.analysis_service import analyze_client_message

app = FastAPI(
    title="Clarivo API",
    description="AI-powered requirement clarification platform",
    version="1.0.0"
)

# Allow Harsh's frontend to communicate with the backend
app.add_middleware(
    CORSMiddleware,
    allow_origins=[
        "http://localhost:5173",
        "http://127.0.0.1:5173"
    ],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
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


@app.post("/api/analyze")
def analyze_request(request: AnalyzeRequest):
    try:
        analysis = analyze_client_message(request.client_message)

        return {
            "status": "success",
            "analysis": analysis
        }

    except (RuntimeError, ValueError) as error:
        raise HTTPException(
            status_code=500,
            detail=str(error)
        ) from error
