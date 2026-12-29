
import json

from ai.ollama_service import generate_ai_response
from ai.analysis_prompt import build_analysis_prompt
from ai.evidence_validator import validate_evidence


REQUIRED_FIELDS = [
    "confirmed",
    "unclear",
    "missing",
    "questions",
    "deliverables",
    "readiness",
    "draft_brief"
]

ALLOWED_READINESS = {
    "ready_for_discussion",
    "clarification_required",
    "not_ready_for_commitment"
}


def validate_analysis_structure(analysis: dict) -> dict:
    """Validate the structure and basic data types of AI output."""

    for field in REQUIRED_FIELDS:
        if field not in analysis:
            raise RuntimeError(
                f"AI response is missing the '{field}' field."
            )

    for field in (
        "confirmed",
        "unclear",
        "missing",
        "questions",
        "deliverables"
    ):
        if not isinstance(analysis[field], list):
            raise RuntimeError(
                f"AI response field '{field}' must be a list."
            )

    if not isinstance(analysis["readiness"], dict):
        raise RuntimeError("Readiness must be an object.")

    if not isinstance(analysis["draft_brief"], dict):
        raise RuntimeError("Draft brief must be an object.")

    return analysis


def filter_questions(analysis: dict) -> None:
    """Keep questions related to actual identified requirements."""

    valid_requirements = set()

    for section in ("confirmed", "unclear", "missing"):
        for item in analysis[section]:
            requirement = item.get("requirement")

            if isinstance(requirement, str) and requirement.strip():
                valid_requirements.add(requirement.strip().casefold())

    analysis["questions"] = [
        question
        for question in analysis["questions"]
        if (
            isinstance(question, dict)
            and isinstance(question.get("question"), str)
            and question["question"].strip()
            and isinstance(question.get("related_requirement"), str)
            and question["related_requirement"].strip().casefold()
            in valid_requirements
            and question.get("priority") in ("high", "medium", "low")
        )
    ]


def calculate_readiness(analysis: dict) -> None:
    """Calculate readiness from validated analysis, not AI opinion."""

    confirmed = analysis["confirmed"]
    unclear = analysis["unclear"]
    missing = analysis["missing"]

    if not confirmed:
        status = "not_ready_for_commitment"
        reason = "No confirmed project requirements have been established."

    elif unclear or missing:
        status = "clarification_required"
        reason = (
            "Some project requirements remain unclear or missing "
            "and need clarification before commitment."
        )

    else:
        status = "ready_for_discussion"
        reason = "All identified requirements have been confirmed."

    analysis["readiness"] = {
        "status": status,
        "reason": reason
    }


def analyze_client_message(client_message: str) -> dict:
    """Analyze a client message using the local AI model."""

    if not isinstance(client_message, str) or not client_message.strip():
        raise ValueError("Client message cannot be empty.")

    prompt = build_analysis_prompt(client_message)
    raw_response = generate_ai_response(prompt)

    try:
        analysis = json.loads(raw_response)
    except json.JSONDecodeError as error:
        raise RuntimeError(
            "AI returned invalid JSON. Please try again."
        ) from error

    if not isinstance(analysis, dict):
        raise RuntimeError("AI response must be a JSON object.")

    validate_analysis_structure(analysis)

    analysis = validate_evidence(analysis, client_message)

    filter_questions(analysis)
    calculate_readiness(analysis)

    return analysis
